'use strict';

const { roundMoney } = require('../utils/money');
const { computePaymentFee, resolveInstallmentCount } = require('../utils/payment-fees');
const { logAudit } = require('./audit-service');
const { ValidationError, getFullSettings } = require('./settings-service');
const { ensureWalkInClient } = require('./clients-service');
const { getOrderById, computeTotals } = require('./os-service');
const { refreshClientTotals } = require('./os-fsm');
const {
  VALID_PAY_METHODS,
  roundQty,
  applyStockChange,
  deductServiceBom,
  ensureOpenCashSession,
  deductOrderBomAndProducts,
  recordOrderPayments
} = require('./os-bom-service');

function listPendingOrdersForPdv(db, { search = '', dominio = '', limit = 30 } = {}) {
  const safeLimit = Math.min(80, Math.max(1, Number(limit || 30)));
  const q = String(search || '').trim();
  const where = [
    'o.ativo = 1',
    "o.status != 'CANCELADA'",
    'o.eh_orcamento = 0',
    'o.saldo_devedor > 0.009'
  ];
  const params = [];

  if (dominio && dominio !== 'ALL') {
    where.push('o.dominio = ?');
    params.push(String(dominio).toUpperCase());
  }
  if (q) {
    const like = `%${q}%`;
    const digits = q.replace(/\D/g, '');
    where.push(
      '(unaccent(o.codigo_os) LIKE unaccent(?) OR unaccent(c.nome) LIKE unaccent(?) OR c.telefone_e164 LIKE ? OR unaccent(COALESCE(o.marca_modelo, \'\')) LIKE unaccent(?))'
    );
    params.push(like, like, digits ? `%${digits}%` : like, like);
  }

  const rows = db.prepare(
    `SELECT o.id, o.codigo_os, o.cliente_id, o.dominio, o.status, o.marca_modelo,
            o.valor_total, o.valor_pago, o.saldo_devedor, o.taxa_entrega,
            o.criado_em, o.pronto_em,
            c.nome AS cliente_nome, c.telefone_e164 AS cliente_telefone
     FROM ordens_servico o
     JOIN clientes c ON c.id = o.cliente_id
     WHERE ${where.join(' AND ')}
     ORDER BY CASE o.status WHEN 'PRONTO' THEN 0 WHEN 'BANCADA' THEN 1 WHEN 'FILA' THEN 2 ELSE 3 END, o.id DESC
     LIMIT ?`
  ).all(...params, safeLimit);

  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const placeholders = ids.map(() => '?').join(',');
  const itemRows = db.prepare(
    `SELECT os_id, descricao, quantidade, valor_total
     FROM os_itens WHERE os_id IN (${placeholders}) AND ativo = 1`
  ).all(...ids);

  const byOs = new Map();
  for (const it of itemRows) {
    if (!byOs.has(it.os_id)) byOs.set(it.os_id, []);
    byOs.get(it.os_id).push(it);
  }

  return rows.map((r) => ({
    ...r,
    itens: byOs.get(r.id) || []
  }));
}

function validateAndNormalizePayments(rawPayments, expectedCap, requireExact = false) {
  if (!Array.isArray(rawPayments) || rawPayments.length === 0) {
    throw new ValidationError('Informe ao menos uma forma de pagamento.');
  }

  const applied = [];
  let totalAplicado = 0;
  let trocoTotal = 0;

  for (const raw of rawPayments) {
    const val = roundMoney(raw.valor || 0);
    if (val <= 0) continue;
    const meio = String(raw.meio_pagamento || 'ESPECIE').toUpperCase();
    if (!VALID_PAY_METHODS.has(meio)) {
      throw new ValidationError(`Meio de pagamento invalido: ${meio}`);
    }

    const rawRecebido = roundMoney(raw.valor_recebido || 0);
    if (meio !== 'ESPECIE' && rawRecebido > val + 0.01) {
      throw new ValidationError(`Troco nao permitido em ${meio}. Apenas ESPECIE aceita valor recebido maior.`);
    }

    const recebido = meio === 'ESPECIE' ? Math.max(val, rawRecebido) : val;
    const troco = meio === 'ESPECIE' && recebido > val ? roundMoney(recebido - val) : 0;

    const parcelas = resolveInstallmentCount({ meio_pagamento: meio, parcelas: raw.parcelas, parcelado: raw.parcelado });
    applied.push({
      meio_pagamento: meio,
      valor: val,
      parcelado: parcelas > 1,
      parcelas,
      valor_recebido: troco > 0 ? recebido : undefined,
      troco
    });
    totalAplicado = roundMoney(totalAplicado + val);
    trocoTotal = roundMoney(trocoTotal + troco);
  }

  if (applied.length === 0 || totalAplicado <= 0) {
    throw new ValidationError('Informe valor de pagamento maior que zero.');
  }
  if (totalAplicado > roundMoney(expectedCap) + 0.01) {
    throw new ValidationError(`Soma dos pagamentos (R$ ${totalAplicado.toFixed(2)}) excede o saldo pendente (R$ ${roundMoney(expectedCap).toFixed(2)}).`);
  }
  if (requireExact && totalAplicado + 0.01 < roundMoney(expectedCap)) {
    throw new ValidationError(`Pagamento insuficiente. Falta R$ ${(roundMoney(expectedCap) - totalAplicado).toFixed(2)}.`);
  }

  return { applied, totalAplicado, trocoTotal };
}

function payOrderFromPdv(db, osId, payload = {}, actor = {}) {
  const os = db.prepare('SELECT * FROM ordens_servico WHERE id = ? AND ativo = 1').get(Number(osId));
  if (!os) {
    const err = new Error('Ordem de servico nao encontrada.');
    err.statusCode = 404;
    throw err;
  }
  if (os.status === 'CANCELADA') {
    throw new ValidationError('Nao e possivel receber pagamento de OS cancelada.');
  }

  const hasDiscountPatch = payload.desconto_tipo !== undefined
    || payload.desconto_valor !== undefined
    || payload.eh_cortesia !== undefined;
  const rawPayments = Array.isArray(payload.pagamentos) ? payload.pagamentos : [];

  let effectiveTotal = roundMoney(os.valor_total);
  let effectiveSaldo = roundMoney(os.saldo_devedor);
  let nextTotals = null;

  if (hasDiscountPatch) {
    const items = db.prepare('SELECT valor_total FROM os_itens WHERE os_id = ? AND ativo = 1').all(os.id);
    const merged = {
      coleta_entrega: Number(os.coleta_entrega) === 1 || Number(os.taxa_entrega) > 0,
      taxa_entrega: os.taxa_entrega,
      desconto_tipo: payload.desconto_tipo !== undefined ? payload.desconto_tipo : os.desconto_tipo,
      desconto_valor: payload.desconto_valor !== undefined ? payload.desconto_valor : os.desconto_valor,
      eh_cortesia: payload.eh_cortesia !== undefined ? payload.eh_cortesia : os.eh_cortesia
    };
    nextTotals = computeTotals(items, merged);
    if (nextTotals.valorTotal + 0.009 < roundMoney(os.valor_pago)) {
      throw new ValidationError('Novo valor com desconto nao pode ser menor que o valor ja pago. Registre estorno antes.');
    }
    effectiveTotal = nextTotals.valorTotal;
    effectiveSaldo = roundMoney(Math.max(0, effectiveTotal - roundMoney(os.valor_pago)));
  } else if (effectiveSaldo <= 0.009) {
    throw new ValidationError(`${os.codigo_os} ja esta totalmente quitada.`);
  }

  let applied = [];
  let totalAplicado = 0;
  let trocoTotal = 0;
  if (rawPayments.length > 0) {
    if (effectiveSaldo <= 0.009) {
      throw new ValidationError(`${os.codigo_os} nao possui saldo pendente apos o desconto/cortesia.`);
    }
    ({ applied, totalAplicado, trocoTotal } = validateAndNormalizePayments(rawPayments, effectiveSaldo, false));
  } else if (!hasDiscountPatch) {
    throw new ValidationError('Informe ao menos uma forma de pagamento.');
  }

  let stockAlerts = [];
  let ledgerIds = [];
  let entregueAgora = false;

  db.transaction(() => {
    const nowSql = db.prepare("SELECT datetime('now', 'localtime') AS ts").get().ts;
    if (nextTotals) {
      db.prepare(
        `UPDATE ordens_servico
         SET subtotal = ROUND(?, 2), desconto_tipo = ?, desconto_valor = ROUND(?, 2),
             eh_cortesia = ?, valor_total = ROUND(?, 2), saldo_devedor = ROUND(?, 2)
         WHERE id = ?`
      ).run(nextTotals.subtotal, nextTotals.descTipo, nextTotals.descInput, nextTotals.ehCortesia, effectiveTotal, effectiveSaldo, os.id);
    }

    if (applied.length > 0 && totalAplicado > 0) {
      const totalUnits = Number(
        db.prepare('SELECT COALESCE(SUM(quantidade), 0) AS q FROM os_itens WHERE os_id = ? AND ativo = 1').get(os.id).q || 0
      );
      const payRes = recordOrderPayments(db, {
        osId: os.id,
        codigoOs: os.codigo_os,
        dominio: os.dominio,
        payments: applied,
        ehCortesia: 0,
        paCount: Number(os.valor_pago || 0) === 0 ? 1 : 0,
        serviceUnitsCount: Number(os.valor_pago || 0) === 0 ? Math.round(totalUnits) : 0,
        taxaEntrega: Number(os.valor_pago || 0) === 0 ? roundMoney(os.taxa_entrega || 0) : 0,
        actor
      });
      ledgerIds = payRes.ledgerIds;
    }

    const novoPago = Math.min(effectiveTotal, roundMoney(roundMoney(os.valor_pago) + totalAplicado));
    const novoSaldo = Math.max(0, roundMoney(effectiveTotal - novoPago));

    if (payload.entregar_agora && novoSaldo <= 0.009 && os.status !== 'ENTREGUE') {
      stockAlerts = deductOrderBomAndProducts(db, os.id, actor).stockAlerts || [];
      entregueAgora = true;
      db.prepare(
        `UPDATE ordens_servico
         SET status = 'ENTREGUE',
             eh_orcamento = 0,
             valor_pago = ROUND(?, 2),
             saldo_devedor = ROUND(?, 2),
             iniciado_bancada_em = COALESCE(iniciado_bancada_em, ?),
             pronto_em = COALESCE(pronto_em, ?),
             entregue_em = COALESCE(entregue_em, ?)
         WHERE id = ?`
      ).run(novoPago, novoSaldo, nowSql, nowSql, nowSql, os.id);
    } else {
      db.prepare(
        'UPDATE ordens_servico SET eh_orcamento = 0, valor_pago = ROUND(?, 2), saldo_devedor = ROUND(?, 2) WHERE id = ?'
      ).run(novoPago, novoSaldo, os.id);
    }

    refreshClientTotals(db, os.cliente_id);

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'PDV',
      acao: 'BAIXA_PENDENCIA_OS',
      entidade: 'ordens_servico',
      entidadeId: os.id,
      resumo: `Financeiro OS ${os.codigo_os}: recebido R$ ${totalAplicado.toFixed(2)} | total R$ ${effectiveTotal.toFixed(2)} (saldo R$ ${novoSaldo.toFixed(2)}${entregueAgora ? ', entregue' : ''})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  const updated = getOrderById(db, os.id);
  return {
    order: updated,
    stockAlerts,
    ledgerIds,
    valor_recebido_aplicado: totalAplicado,
    troco_total: trocoTotal,
    quitada: roundMoney(updated.saldo_devedor) <= 0.009,
    entregue: entregueAgora
  };
}

function resolveSaleItems(db, rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new ValidationError('Adicione ao menos um item na venda de balcao.');
  }
  const items = [];
  let subtotal = 0;
  let totalQty = 0;
  let dominantDomain = 'GERAL';

  for (const raw of rawItems) {
    const qty = roundQty(raw.quantidade || 1);
    if (qty <= 0) throw new ValidationError('Quantidade do item deve ser maior que zero.');
    let itemId = raw.item_id ? Number(raw.item_id) : null;
    let tipo = String(raw.tipo || 'PRODUTO').toUpperCase();
    let dominio = String(raw.dominio || 'OPTICA').toUpperCase();
    let descricao = String(raw.descricao || '').trim();
    let unit = raw.valor_unitario !== undefined ? roundMoney(raw.valor_unitario) : null;

    if (itemId) {
      const cat = db.prepare('SELECT * FROM catalogo_itens WHERE id = ? AND ativo = 1').get(itemId);
      if (!cat) throw new ValidationError('Item de catalogo nao encontrado.');
      tipo = cat.tipo;
      dominio = cat.dominio === 'AMBOS' ? 'OPTICA' : cat.dominio;
      descricao = descricao || cat.nome_tecnico;
      if (unit === null) unit = roundMoney(cat.preco_venda);
    } else {
      if (!descricao) throw new ValidationError('Informe a descricao do item avulso.');
      if (unit === null || unit < 0) throw new ValidationError('Informe um valor unitario valido.');
    }

    if (dominantDomain === 'GERAL' && (dominio === 'OPTICA' || dominio === 'CUTELARIA')) {
      dominantDomain = dominio;
    }

    const lineTotal = roundMoney(unit * qty);
    subtotal = roundMoney(subtotal + lineTotal);
    totalQty += Math.max(1, Math.round(qty));
    items.push({ item_id: itemId, tipo, dominio, descricao, quantidade: qty, valor_unitario: unit, valor_total: lineTotal });
  }

  return { items, subtotal, totalQty, dominantDomain };
}

function recordDirectPdvSale(db, payload = {}, actor = {}) {
  const { items, subtotal, totalQty, dominantDomain } = resolveSaleItems(db, payload.itens);
  const discType = String(payload.desconto_tipo || 'VALOR').toUpperCase();
  const rawDisc = roundMoney(payload.desconto_valor || 0);
  const descontoAplicado = discType === 'PERCENTUAL'
    ? roundMoney(subtotal * Math.min(100, Math.max(0, rawDisc)) / 100)
    : Math.min(subtotal, Math.max(0, rawDisc));
  const total = Math.max(0, roundMoney(subtotal - descontoAplicado));

  const { applied, trocoTotal } = validateAndNormalizePayments(
    total === 0 ? [{ meio_pagamento: 'CORTESIA', valor: 0.01 }] : payload.pagamentos,
    total === 0 ? 0.01 : total,
    total > 0
  );

  let clienteNome = 'Cliente Avulso';
  if (payload.cliente_id) {
    const cl = db.prepare('SELECT nome FROM clientes WHERE id = ? AND ativo = 1').get(Number(payload.cliente_id));
    if (cl) clienteNome = cl.nome;
  } else {
    ensureWalkInClient(db);
  }

  const stockAlerts = [];
  const ledgerIds = [];

  db.transaction(() => {
    const sessao = ensureOpenCashSession(db, actor);
    const fees = getFullSettings(db).card_fees || {};
    const insertLedger = db.prepare(
      `INSERT INTO caixa_ledger (
        caixa_sessao_id, os_id, operador_id, tipo_movimento, categoria_dre,
        dominio, meio_pagamento, valor_bruto, parcelas, taxa_aplicada, valor_liquido, descricao
      ) VALUES (?, NULL, ?, 'VENDA_PDV', 'RECEITA_PDV', ?, ?, ROUND(?, 2), ?, ROUND(?, 2), ROUND(?, 2), ?)`
    );

    const summaryLabel = items.slice(0, 2).map((i) => `${i.quantidade}x ${i.descricao}`).join(', ');
    let sumEsp = 0;
    let sumPix = 0;
    let sumCardBruto = 0;
    let sumCardLiq = 0;

    if (total > 0) {
      for (const pay of applied) {
        const calc = computePaymentFee(fees, {
          meio_pagamento: pay.meio_pagamento,
          parcelado: pay.parcelado,
          parcelas: pay.parcelas,
          valor_bruto: pay.valor
        });
        const trocoNote = pay.troco > 0 ? ` [Rec: ${pay.valor_recebido.toFixed(2)} | Troco: ${pay.troco.toFixed(2)}]` : '';
        const parcNote = pay.meio_pagamento === 'CARTAO_CREDITO' && calc.parcelas > 1 ? ` (${calc.parcelas}x)` : '';
        const desc = `Venda PDV (${clienteNome}): ${summaryLabel}${parcNote}${trocoNote}`.slice(0, 220);
        const info = insertLedger.run(sessao.id, actor.id || null, dominantDomain, pay.meio_pagamento, calc.valor_bruto, calc.parcelas, calc.taxa_aplicada, calc.valor_liquido, desc);
        ledgerIds.push(Number(info.lastInsertRowid));

        if (pay.meio_pagamento === 'ESPECIE') sumEsp = roundMoney(sumEsp + calc.valor_bruto);
        else if (pay.meio_pagamento === 'PIX') sumPix = roundMoney(sumPix + calc.valor_bruto);
        else if (pay.meio_pagamento === 'CARTAO_DEBITO' || pay.meio_pagamento === 'CARTAO_CREDITO') {
          sumCardBruto = roundMoney(sumCardBruto + calc.valor_bruto);
          sumCardLiq = roundMoney(sumCardLiq + calc.valor_liquido);
        }
      }
    }

    db.prepare(
      `UPDATE caixa_sessoes
       SET entradas_especie = ROUND(entradas_especie + ?, 2),
           entradas_pix = ROUND(entradas_pix + ?, 2),
           entradas_cartao_bruto = ROUND(entradas_cartao_bruto + ?, 2),
           entradas_cartao_liquido = ROUND(entradas_cartao_liquido + ?, 2),
           pessoas_atendidas_pa = pessoas_atendidas_pa + 1,
           quantidade_servicos_qnt = quantidade_servicos_qnt + ?
       WHERE id = ?`
    ).run(sumEsp, sumPix, sumCardBruto, sumCardLiq, totalQty, sessao.id);

    for (const it of items) {
      if (!it.item_id) continue;
      db.prepare('UPDATE catalogo_itens SET frequencia_uso = frequencia_uso + 1 WHERE id = ?').run(it.item_id);
      if (it.tipo === 'SERVICO') {
        const r = deductServiceBom(db, it.item_id, it.quantidade, null, 'PDV-BALCAO', actor);
        stockAlerts.push(...r.stockAlerts);
      } else if (it.tipo === 'PRODUTO') {
        const r = applyStockChange(db, {
          itemId: it.item_id,
          osId: null,
          tipoMovimento: 'VENDA_PDV',
          deltaQty: -it.quantidade,
          observacao: `Venda PDV (${clienteNome})`,
          actor
        });
        if (r.alert) stockAlerts.push(r.alert);
      }
    }

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'PDV',
      acao: 'VENDA_BALCAO',
      entidade: 'caixa_ledger',
      entidadeId: ledgerIds.join(',') || '0',
      resumo: `Venda PDV R$ ${total.toFixed(2)} (${clienteNome}): ${summaryLabel}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return {
    venda: {
      cliente_nome: clienteNome,
      subtotal,
      desconto: descontoAplicado,
      total,
      troco_total: trocoTotal,
      itens: items,
      ledgerIds
    },
    stockAlerts
  };
}

module.exports = {
  listPendingOrdersForPdv,
  payOrderFromPdv,
  recordDirectPdvSale
};
