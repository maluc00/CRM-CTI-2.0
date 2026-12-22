'use strict';

const { roundMoney } = require('../utils/money');
const { getFeeRatePct, computePaymentFee } = require('../utils/payment-fees');
const { ValidationError, getFullSettings } = require('./settings-service');

const VALID_PAY_METHODS = new Set(['ESPECIE', 'PIX', 'CARTAO_DEBITO', 'CARTAO_CREDITO', 'CORTESIA']);

function roundQty(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 1000) / 1000;
}

function ensureOpenCashSession(db, actor = {}) {
  const open = db
    .prepare("SELECT * FROM caixa_sessoes WHERE status = 'ABERTO' ORDER BY id DESC LIMIT 1")
    .get();
  if (open) return open;

  const info = db.prepare(
    `INSERT INTO caixa_sessoes (operador_id, status, saldo_inicial_especie, observacoes)
     VALUES (?, 'ABERTO', 0.00, 'Abertura automatica operacional')`
  ).run(actor.id || null);

  return db.prepare('SELECT * FROM caixa_sessoes WHERE id = ?').get(Number(info.lastInsertRowid));
}

function applyStockChange(db, { itemId, osId, tipoMovimento, deltaQty, observacao, actor }) {
  const item = db
    .prepare('SELECT id, nome_tecnico, estoque_atual, estoque_minimo, custo_medio_ponderado, unidade FROM catalogo_itens WHERE id = ? AND ativo = 1')
    .get(Number(itemId));
  if (!item) return { movId: null, alert: null, costDelta: 0 };

  const estAnterior = roundQty(item.estoque_atual);
  const estPosterior = roundQty(estAnterior + deltaQty);
  const cmp = roundMoney(item.custo_medio_ponderado || 0);

  db.prepare('UPDATE catalogo_itens SET estoque_atual = ? WHERE id = ?').run(estPosterior, item.id);
  const mov = db.prepare(
    `INSERT INTO estoque_movimentacoes (
      item_id, os_id, operador_id, tipo_movimento, quantidade, custo_unitario,
      cmp_anterior, cmp_novo, estoque_anterior, estoque_posterior, observacao
    ) VALUES (?, ?, ?, ?, ?, ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ?, ?, ?)`
  ).run(
    item.id,
    osId || null,
    actor?.id || null,
    tipoMovimento,
    roundQty(deltaQty),
    cmp,
    cmp,
    cmp,
    estAnterior,
    estPosterior,
    String(observacao || '').slice(0, 220)
  );

  // Trava Flexivel BOM: nunca bloqueia a bancada, apenas gera alerta visual
  let alert = null;
  if (deltaQty < 0 && estPosterior <= Number(item.estoque_minimo || 0)) {
    alert = {
      item_id: item.id,
      nome: item.nome_tecnico,
      estoque_atual: estPosterior,
      estoque_minimo: Number(item.estoque_minimo || 0),
      unidade: item.unidade || 'UN',
      critico: estPosterior <= 0
    };
  }

  return {
    movId: Number(mov.lastInsertRowid),
    alert,
    costDelta: deltaQty < 0 ? roundMoney(Math.abs(deltaQty) * cmp) : 0
  };
}

function deductServiceBom(db, serviceId, qtyMultiplier, osId, codigoOs, actor) {
  const bomRows = db
    .prepare('SELECT insumo_id, quantidade_consumida FROM ficha_tecnica_bom WHERE servico_id = ? AND ativo = 1')
    .all(Number(serviceId));

  const movements = [];
  const stockAlerts = [];
  let totalBomCost = 0;

  for (const bom of bomRows) {
    const consumeQty = roundQty(Number(bom.quantidade_consumida) * Number(qtyMultiplier));
    if (consumeQty <= 0) continue;
    const res = applyStockChange(db, {
      itemId: bom.insumo_id,
      osId,
      tipoMovimento: 'BAIXA_BOM',
      deltaQty: -consumeQty,
      observacao: `Baixa BOM ${codigoOs}`,
      actor
    });
    if (res.movId) movements.push(res.movId);
    if (res.alert) stockAlerts.push(res.alert);
    totalBomCost = roundMoney(totalBomCost + res.costDelta);
  }
  return { movements, stockAlerts, totalBomCost };
}

function deductOrderBomAndProducts(db, osId, actor = {}) {
  const os = db.prepare('SELECT id, codigo_os, bom_baixado FROM ordens_servico WHERE id = ? AND ativo = 1').get(Number(osId));
  if (!os || os.bom_baixado === 1) {
    return { skipped: true, movements: [], stockAlerts: [], totalBomCost: 0 };
  }

  const lines = db
    .prepare('SELECT id, item_id, combo_id, tipo, quantidade FROM os_itens WHERE os_id = ? AND ativo = 1')
    .all(os.id);

  const movements = [];
  const stockAlerts = [];
  let totalBomCost = 0;

  for (const line of lines) {
    const qty = Number(line.quantidade || 1);
    if ((line.tipo === 'SERVICO' || line.tipo === 'LOTE') && line.item_id) {
      const r = deductServiceBom(db, line.item_id, qty, os.id, os.codigo_os, actor);
      movements.push(...r.movements);
      stockAlerts.push(...r.stockAlerts);
      totalBomCost = roundMoney(totalBomCost + r.totalBomCost);
    } else if (line.tipo === 'PRODUTO' && line.item_id) {
      const r = applyStockChange(db, {
        itemId: line.item_id,
        osId: os.id,
        tipoMovimento: 'VENDA_PDV',
        deltaQty: -qty,
        observacao: `Saida produto ${os.codigo_os}`,
        actor
      });
      if (r.movId) movements.push(r.movId);
      if (r.alert) stockAlerts.push(r.alert);
      totalBomCost = roundMoney(totalBomCost + r.costDelta);
    } else if (line.tipo === 'COMBO' && line.combo_id) {
      const children = db.prepare(
        `SELECT ci.item_id, ci.quantidade, c.tipo
         FROM combos_itens ci
         JOIN catalogo_itens c ON c.id = ci.item_id
         WHERE ci.combo_id = ? AND c.ativo = 1`
      ).all(line.combo_id);

      for (const ch of children) {
        const chQty = roundQty(qty * Number(ch.quantidade || 1));
        if (ch.tipo === 'SERVICO') {
          const r = deductServiceBom(db, ch.item_id, chQty, os.id, os.codigo_os, actor);
          movements.push(...r.movements);
          stockAlerts.push(...r.stockAlerts);
          totalBomCost = roundMoney(totalBomCost + r.totalBomCost);
        } else if (ch.tipo === 'PRODUTO') {
          const r = applyStockChange(db, {
            itemId: ch.item_id,
            osId: os.id,
            tipoMovimento: 'VENDA_PDV',
            deltaQty: -chQty,
            observacao: `Saida combo ${os.codigo_os}`,
            actor
          });
          if (r.movId) movements.push(r.movId);
          if (r.alert) stockAlerts.push(r.alert);
          totalBomCost = roundMoney(totalBomCost + r.costDelta);
        }
      }
    }
  }

  db.prepare('UPDATE ordens_servico SET bom_baixado = 1 WHERE id = ?').run(os.id);
  return { skipped: false, movements, stockAlerts, totalBomCost };
}

function reverseOrderBomAndProducts(db, osId, codigoOs, motivo, actor = {}) {
  const os = db.prepare('SELECT id, bom_baixado FROM ordens_servico WHERE id = ?').get(Number(osId));
  if (!os || os.bom_baixado === 0) return { skipped: true, reversedCount: 0 };

  const drops = db.prepare(
    `SELECT item_id, ROUND(SUM(quantidade), 3) AS saldo_os
     FROM estoque_movimentacoes
     WHERE os_id = ? AND tipo_movimento IN ('BAIXA_BOM', 'VENDA_PDV', 'ESTORNO')
     GROUP BY item_id
     HAVING saldo_os < -0.0001`
  ).all(os.id);

  let reversedCount = 0;
  for (const mov of drops) {
    const returnQty = roundQty(Math.abs(Number(mov.saldo_os)));
    if (returnQty <= 0) continue;
    const res = applyStockChange(db, {
      itemId: mov.item_id,
      osId: os.id,
      tipoMovimento: 'ESTORNO',
      deltaQty: returnQty,
      observacao: `Estorno ${codigoOs}: ${String(motivo || '').slice(0, 120)}`,
      actor
    });
    if (res.movId) reversedCount += 1;
  }

  db.prepare('UPDATE ordens_servico SET bom_baixado = 0 WHERE id = ?').run(os.id);
  return { skipped: false, reversedCount };
}

function computeCardFeeRate(fees, meio, parcelado, parcelas) {
  return getFeeRatePct(fees, { meio_pagamento: meio, parcelado, parcelas });
}

function recordOrderPayments(db, { osId, codigoOs, dominio, payments = [], ehCortesia = 0, paCount = 0, serviceUnitsCount = 0, taxaEntrega = 0, actor = {} }) {
  if (ehCortesia === 1 || !Array.isArray(payments) || payments.length === 0) {
    return { ledgerIds: [] };
  }

  const sessao = ensureOpenCashSession(db, actor);
  const fees = getFullSettings(db).card_fees || {};
  const insertLedger = db.prepare(
    `INSERT INTO caixa_ledger (
      caixa_sessao_id, os_id, operador_id, tipo_movimento, categoria_dre,
      dominio, meio_pagamento, valor_bruto, parcelas, taxa_aplicada, valor_liquido, descricao
    ) VALUES (?, ?, ?, 'ENTRADA_OS', ?, ?, ?, ROUND(?, 2), ?, ROUND(?, 2), ROUND(?, 2), ?)`
  );

  const ledgerIds = [];
  let sumEspecie = 0;
  let sumPix = 0;
  let sumCartaoBruto = 0;
  let sumCartaoLiquido = 0;
  let remainingDeliveryFee = roundMoney(taxaEntrega || 0);

  for (const pay of payments) {
    const valorBruto = roundMoney(pay.valor || 0);
    if (valorBruto <= 0) continue;
    const meio = String(pay.meio_pagamento || 'ESPECIE').toUpperCase();
    if (!VALID_PAY_METHODS.has(meio)) throw new ValidationError(`Meio de pagamento invalido: ${meio}`);

    let changeNote = '';
    if (meio === 'ESPECIE' && Number(pay.troco || 0) > 0) {
      changeNote = ` [Rec: ${roundMoney(pay.valor_recebido || valorBruto).toFixed(2)} | Troco: ${roundMoney(pay.troco).toFixed(2)}]`;
    }

    const delivPortion = remainingDeliveryFee > 0 ? Math.min(valorBruto, remainingDeliveryFee) : 0;
    const servicePortion = roundMoney(valorBruto - delivPortion);
    remainingDeliveryFee = roundMoney(remainingDeliveryFee - delivPortion);

    const splits = [];
    if (servicePortion > 0) {
      splits.push({ cat: 'RECEITA_SERVICO', val: servicePortion, label: `Recebimento ${codigoOs}${changeNote}` });
    }
    if (delivPortion > 0) {
      splits.push({ cat: 'TAXA_ENTREGA', val: delivPortion, label: `Taxa Entrega ${codigoOs}` });
    }

    for (const sp of splits) {
      const calc = computePaymentFee(fees, {
        meio_pagamento: meio,
        parcelado: Boolean(pay.parcelado),
        parcelas: pay.parcelas,
        valor_bruto: sp.val
      });
      const parcNote = meio === 'CARTAO_CREDITO' && calc.parcelas > 1 ? ` (${calc.parcelas}x)` : '';
      const info = insertLedger.run(sessao.id, osId, actor.id || null, sp.cat, dominio || 'OPTICA', meio, calc.valor_bruto, calc.parcelas, calc.taxa_aplicada, calc.valor_liquido, `${sp.label}${parcNote}`);
      ledgerIds.push(Number(info.lastInsertRowid));

      if (meio === 'ESPECIE') sumEspecie = roundMoney(sumEspecie + calc.valor_bruto);
      else if (meio === 'PIX') sumPix = roundMoney(sumPix + calc.valor_bruto);
      else if (meio === 'CARTAO_DEBITO' || meio === 'CARTAO_CREDITO') {
        sumCartaoBruto = roundMoney(sumCartaoBruto + calc.valor_bruto);
        sumCartaoLiquido = roundMoney(sumCartaoLiquido + calc.valor_liquido);
      }
    }
  }

  db.prepare(
    `UPDATE caixa_sessoes
     SET entradas_especie = ROUND(entradas_especie + ?, 2),
         entradas_pix = ROUND(entradas_pix + ?, 2),
         entradas_cartao_bruto = ROUND(entradas_cartao_bruto + ?, 2),
         entradas_cartao_liquido = ROUND(entradas_cartao_liquido + ?, 2),
         pessoas_atendidas_pa = pessoas_atendidas_pa + ?,
         quantidade_servicos_qnt = quantidade_servicos_qnt + ?
     WHERE id = ?`
  ).run(sumEspecie, sumPix, sumCartaoBruto, sumCartaoLiquido, paCount, serviceUnitsCount, sessao.id);

  return { ledgerIds, sessaoId: sessao.id };
}

function reverseOrderLedgerOnCancel(db, osId, codigoOs, motivo, actor = {}) {
  const entries = db.prepare(
    `SELECT * FROM caixa_ledger
     WHERE os_id = ? AND tipo_movimento IN ('ENTRADA_OS', 'VENDA_PDV')
       AND id NOT IN (SELECT COALESCE(ledger_origem_estorno_id, 0) FROM caixa_ledger WHERE ledger_origem_estorno_id IS NOT NULL)`
  ).all(Number(osId));

  if (entries.length === 0) return { reversedCount: 0 };

  const sessao = ensureOpenCashSession(db, actor);
  const insertEstorno = db.prepare(
    `INSERT INTO caixa_ledger (
      caixa_sessao_id, os_id, operador_id, ledger_origem_estorno_id,
      tipo_movimento, categoria_dre, dominio, meio_pagamento,
      valor_bruto, parcelas, taxa_aplicada, valor_liquido, descricao, justificativa_estorno
    ) VALUES (?, ?, ?, ?, 'ESTORNO', ?, ?, ?, ROUND(?, 2), ?, ROUND(?, 2), ROUND(?, 2), ?, ?)`
  );

  let estornoEspecie = 0;
  for (const row of entries) {
    insertEstorno.run(
      sessao.id,
      osId,
      actor.id || null,
      row.id,
      row.categoria_dre,
      row.dominio,
      row.meio_pagamento,
      -Math.abs(row.valor_bruto),
      Number(row.parcelas || 1),
      -Math.abs(row.taxa_aplicada),
      -Math.abs(row.valor_liquido),
      `Estorno ${codigoOs} (#${row.id})`,
      String(motivo || 'Cancelamento de OS').slice(0, 220)
    );
    if (row.meio_pagamento === 'ESPECIE') {
      estornoEspecie = roundMoney(estornoEspecie + Math.abs(row.valor_bruto));
    }
  }

  if (estornoEspecie > 0) {
    db.prepare('UPDATE caixa_sessoes SET saidas_especie = ROUND(saidas_especie + ?, 2) WHERE id = ?')
      .run(estornoEspecie, sessao.id);
  }
  return { reversedCount: entries.length };
}

function refreshClientTotals(db, clientId) {
  const stats = db.prepare(
    `SELECT COUNT(*) AS total_os,
            COALESCE(SUM(valor_pago), 0) AS ltv,
            MAX(COALESCE(entregue_em, criado_em)) AS ultima
     FROM ordens_servico
     WHERE cliente_id = ? AND ativo = 1 AND status != 'CANCELADA' AND eh_garantia = 0`
  ).get(Number(clientId));

  db.prepare(
    `UPDATE clientes
     SET total_os = ?, ltv_acumulado = ROUND(?, 2), ultima_visita_em = ?
     WHERE id = ?`
  ).run(Number(stats?.total_os || 0), roundMoney(stats?.ltv || 0), stats?.ultima || null, Number(clientId));
}

module.exports = {
  VALID_PAY_METHODS,
  roundQty,
  refreshClientTotals,
  applyStockChange,
  deductServiceBom,
  computeCardFeeRate,
  ensureOpenCashSession,
  deductOrderBomAndProducts,
  reverseOrderBomAndProducts,
  recordOrderPayments,
  reverseOrderLedgerOnCancel
};
