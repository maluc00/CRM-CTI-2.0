'use strict';

const { roundMoney } = require('../utils/money');
const { summarizePaymentBreakdown } = require('../utils/payment-breakdown');
const { logAudit } = require('./audit-service');
const { ValidationError } = require('./settings-service');
const { ensureOpenCashSession } = require('./os-bom-service');
const { refreshClientTotals } = require('./os-fsm');

const BRL_DENOMINATIONS = [200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.25, 0.1, 0.05];

function parseJsonSafe(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch (_err) {
    return fallback;
  }
}

function getOpenCashSession(db) {
  return db.prepare("SELECT * FROM caixa_sessoes WHERE status = 'ABERTO' ORDER BY id DESC LIMIT 1").get() || null;
}

function getReconciledIdsSet(db) {
  const row = db.prepare("SELECT valor FROM configuracoes WHERE chave = 'cash_reconciled_ids_json'").get();
  const list = parseJsonSafe(row?.valor, []);
  return new Set(Array.isArray(list) ? list.map(Number) : []);
}

function saveReconciledIdsSet(db, idSet) {
  const arr = Array.from(idSet).filter((n) => Number.isFinite(n) && n > 0);
  db.prepare(
    `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em)
     VALUES ('cash_reconciled_ids_json', ?, 'IDs de lancamentos PIX/Cartao conciliados', datetime('now', 'localtime'))
     ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = datetime('now', 'localtime')`
  ).run(JSON.stringify(arr));
}

function computeSessionMoneyPath(db, session) {
  if (!session) {
    return {
      colunas: {
        gaveta_especie: { saldo_inicial: 0, entradas: 0, saidas: 0, saldo_esperado: 0 },
        pix_app: { entradas_bruto: 0, saidas_pix: 0, total_lancamentos: 0, conciliados_count: 0, pendentes_count: 0 },
        maquininha_cartao: {
          bruto_debito: 0, bruto_credito: 0, bruto_total: 0,
          taxas_total: 0, liquido_total: 0, conciliados_count: 0, pendentes_count: 0
        }
      },
      kpis: {
        receita_bruta_turno: 0,
        receita_liquida_turno: 0,
        pessoas_atendidas_pa: 0,
        quantidade_servicos_qnt: 0,
        ticket_medio_tmd: 0
      },
      lancamentos: []
    };
  }

  const reconciledSet = getReconciledIdsSet(db);
  const rows = db.prepare(
    `SELECT l.*,
            COALESCE(op.nome, 'SISTEMA') AS operador_nome,
            os.codigo_os,
            orig.tipo_movimento AS origem_tipo_movimento
     FROM caixa_ledger l
     LEFT JOIN operadores op ON op.id = l.operador_id
     LEFT JOIN ordens_servico os ON os.id = l.os_id
     LEFT JOIN caixa_ledger orig ON orig.id = l.ledger_origem_estorno_id
     WHERE l.caixa_sessao_id = ?
     ORDER BY l.id DESC`
  ).all(session.id);

  const estornoOrigemSet = new Set(
    rows.map((r) => r.ledger_origem_estorno_id).filter((id) => id !== null && id !== undefined).map(Number)
  );

  const lancamentos = rows.map((r) => ({
    ...r,
    estornado: estornoOrigemSet.has(Number(r.id)),
    conciliado: reconciledSet.has(Number(r.id))
  }));

  const saldoInicial = roundMoney(session.saldo_inicial_especie || 0);
  let espEntradas = 0;
  let espSaidas = 0;
  let pixEntradas = 0;
  let pixSaidas = 0;
  let pixTotal = 0;
  let pixConc = 0;
  let pixPend = 0;
  let cardDebBruto = 0;
  let cardCredBruto = 0;
  let cardTaxas = 0;
  let cardLiq = 0;
  let cardConc = 0;
  let cardPend = 0;
  let receitaBruta = 0;
  let receitaLiq = 0;

  for (const r of lancamentos) {
    const bruto = roundMoney(r.valor_bruto || 0);
    const taxa = roundMoney(r.taxa_aplicada || 0);
    const liq = roundMoney(r.valor_liquido || 0);
    const isDirectRevenue = r.tipo_movimento === 'ENTRADA_OS' || r.tipo_movimento === 'VENDA_PDV';
    const isRevenueReversal = r.tipo_movimento === 'ESTORNO'
      && (!r.origem_tipo_movimento || r.origem_tipo_movimento === 'ENTRADA_OS' || r.origem_tipo_movimento === 'VENDA_PDV');

    if (isDirectRevenue || isRevenueReversal) {
      receitaBruta = roundMoney(receitaBruta + bruto);
      receitaLiq = roundMoney(receitaLiq + liq);
    }

    if (r.meio_pagamento === 'ESPECIE') {
      if (['ENTRADA_OS', 'VENDA_PDV', 'SUPRIMENTO'].includes(r.tipo_movimento)) {
        espEntradas = roundMoney(espEntradas + Math.abs(bruto));
      } else if (['SANGRIA', 'DESPESA_FIXA', 'COMISSAO_PARCEIRO'].includes(r.tipo_movimento)) {
        espSaidas = roundMoney(espSaidas + Math.abs(bruto));
      } else if (r.tipo_movimento === 'ESTORNO') {
        if (bruto > 0) espEntradas = roundMoney(espEntradas + bruto);
        else if (bruto < 0) espSaidas = roundMoney(espSaidas + Math.abs(bruto));
      }
    } else if (r.meio_pagamento === 'PIX') {
      if (isDirectRevenue || isRevenueReversal) {
        pixEntradas = roundMoney(pixEntradas + bruto);
      } else if (['DESPESA_FIXA', 'COMISSAO_PARCEIRO'].includes(r.tipo_movimento)) {
        pixSaidas = roundMoney(pixSaidas + Math.abs(bruto));
      } else if (r.tipo_movimento === 'ESTORNO' && ['DESPESA_FIXA', 'COMISSAO_PARCEIRO'].includes(r.origem_tipo_movimento)) {
        pixSaidas = Math.max(0, roundMoney(pixSaidas - Math.abs(bruto)));
      }
      if (isDirectRevenue && !r.estornado) {
        pixTotal += 1;
        if (r.conciliado) pixConc += 1;
        else pixPend += 1;
      }
    } else if (r.meio_pagamento === 'CARTAO_DEBITO' || r.meio_pagamento === 'CARTAO_CREDITO') {
      if (isDirectRevenue || isRevenueReversal) {
        if (r.meio_pagamento === 'CARTAO_DEBITO') cardDebBruto = roundMoney(cardDebBruto + bruto);
        else cardCredBruto = roundMoney(cardCredBruto + bruto);
        cardTaxas = roundMoney(cardTaxas + taxa);
        cardLiq = roundMoney(cardLiq + liq);
      }
      if (isDirectRevenue && !r.estornado) {
        if (r.conciliado) cardConc += 1;
        else cardPend += 1;
      }
    }
  }

  const pa = Number(session.pessoas_atendidas_pa || 0);
  const qnt = Number(session.quantidade_servicos_qnt || 0);
  const tmd = pa > 0 ? roundMoney(receitaBruta / pa) : 0;
  const breakdown = summarizePaymentBreakdown(lancamentos);

  return {
    colunas: {
      gaveta_especie: {
        saldo_inicial: saldoInicial,
        entradas: espEntradas,
        saidas: espSaidas,
        saldo_esperado: roundMoney(saldoInicial + espEntradas - espSaidas)
      },
      pix_app: {
        entradas_bruto: pixEntradas,
        saidas_pix: pixSaidas,
        taxas_pix: breakdown.by_key.PIX.taxas,
        total_lancamentos: pixTotal,
        conciliados_count: pixConc,
        pendentes_count: pixPend
      },
      maquininha_cartao: {
        bruto_debito: cardDebBruto,
        bruto_credito: cardCredBruto,
        bruto_total: roundMoney(cardDebBruto + cardCredBruto),
        taxas_total: cardTaxas,
        liquido_total: cardLiq,
        conciliados_count: cardConc,
        pendentes_count: cardPend,
        breakdown: {
          debito: breakdown.by_key.DEBITO,
          credito_1x: breakdown.by_key.CREDITO_1X,
          credito_2a5: breakdown.by_key.CREDITO_2A5,
          credito_6mais: breakdown.by_key.CREDITO_6MAIS
        }
      }
    },
    meios_pagamento: breakdown.list,
    kpis: {
      receita_bruta_turno: receitaBruta,
      receita_liquida_turno: receitaLiq,
      pessoas_atendidas_pa: pa,
      quantidade_servicos_qnt: qnt,
      ticket_medio_tmd: tmd
    },
    lancamentos
  };
}

function getCashDashboard(db) {
  const session = getOpenCashSession(db);
  const moneyPath = computeSessionMoneyPath(db, session);
  const pend = db.prepare(
    `SELECT COUNT(*) AS cnt, COALESCE(SUM(saldo_devedor), 0) AS total
     FROM ordens_servico
     WHERE ativo = 1 AND status != 'CANCELADA' AND eh_orcamento = 0 AND saldo_devedor > 0.009`
  ).get();

  return {
    aberto: Boolean(session),
    sessao: session,
    ...moneyPath,
    pendencias_resumo: {
      count: Number(pend?.cnt || 0),
      total_saldo: roundMoney(pend?.total || 0)
    }
  };
}

function openCashShift(db, payload = {}, actor = {}) {
  const saldoInicial = roundMoney(payload.saldo_inicial_especie || 0);
  if (saldoInicial < 0) {
    throw new ValidationError('Saldo inicial nao pode ser negativo.');
  }
  const obs = String(payload.observacoes || 'Abertura de turno').trim().slice(0, 240);

  db.transaction(() => {
    const existing = getOpenCashSession(db);
    if (existing) {
      throw new ValidationError(`Ja existe um caixa aberto (#${existing.id}). Feche o turno atual antes de abrir outro.`);
    }
    const info = db.prepare(
      `INSERT INTO caixa_sessoes (operador_id, status, saldo_inicial_especie, observacoes)
       VALUES (?, 'ABERTO', ROUND(?, 2), ?)`
    ).run(actor.id || null, saldoInicial, obs);

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CAIXA',
      acao: 'ABRIR_CAIXA',
      entidade: 'caixa_sessoes',
      entidadeId: Number(info.lastInsertRowid),
      resumo: `Caixa #${info.lastInsertRowid} aberto com fundo R$ ${saldoInicial.toFixed(2)}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return getCashDashboard(db);
}

function recordCashMovement(db, payload = {}, actor = {}) {
  const tipo = String(payload.tipo_movimento || '').toUpperCase();
  if (tipo !== 'SANGRIA' && tipo !== 'SUPRIMENTO') {
    throw new ValidationError('Tipo de movimentacao deve ser SANGRIA ou SUPRIMENTO.');
  }
  const valor = roundMoney(payload.valor || 0);
  if (valor <= 0) throw new ValidationError('Informe um valor maior que zero.');
  const desc = String(payload.descricao || '').trim();
  if (desc.length < 3) throw new ValidationError('Informe a justificativa/descricao (minimo 3 caracteres).');

  const sessao = getOpenCashSession(db);
  if (!sessao) throw new ValidationError('Abra o caixa antes de registrar sangria ou suprimento.');

  let ledgerId = 0;
  db.transaction(() => {
    const cat = tipo === 'SANGRIA' ? 'SANGRIA_CAIXA' : 'SUPRIMENTO_CAIXA';
    const signedVal = tipo === 'SANGRIA' ? -valor : valor;
    const info = db.prepare(
      `INSERT INTO caixa_ledger (
        caixa_sessao_id, operador_id, tipo_movimento, categoria_dre, dominio,
        meio_pagamento, valor_bruto, taxa_aplicada, valor_liquido, descricao
      ) VALUES (?, ?, ?, ?, 'GERAL', 'ESPECIE', ROUND(?, 2), 0.00, ROUND(?, 2), ?)`
    ).run(sessao.id, actor.id || null, tipo, cat, signedVal, signedVal, `${tipo}: ${desc}`.slice(0, 220));
    ledgerId = Number(info.lastInsertRowid);

    if (tipo === 'SANGRIA') {
      db.prepare('UPDATE caixa_sessoes SET saidas_especie = ROUND(saidas_especie + ?, 2) WHERE id = ?').run(valor, sessao.id);
    } else {
      db.prepare('UPDATE caixa_sessoes SET entradas_especie = ROUND(entradas_especie + ?, 2) WHERE id = ?').run(valor, sessao.id);
    }

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CAIXA',
      acao: tipo,
      entidade: 'caixa_ledger',
      entidadeId: ledgerId,
      resumo: `${tipo} de R$ ${valor.toFixed(2)}: ${desc}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return {
    ledger: db.prepare('SELECT * FROM caixa_ledger WHERE id = ?').get(ledgerId),
    dashboard: getCashDashboard(db)
  };
}

function toggleLedgerReconciled(db, ledgerId, actor = {}) {
  const row = db.prepare('SELECT id, meio_pagamento FROM caixa_ledger WHERE id = ?').get(Number(ledgerId));
  if (!row) {
    const err = new Error('Lancamento nao encontrado.');
    err.statusCode = 404;
    throw err;
  }
  const set = getReconciledIdsSet(db);
  let conciliado = false;
  if (set.has(row.id)) {
    set.delete(row.id);
    conciliado = false;
  } else {
    set.add(row.id);
    conciliado = true;
  }
  saveReconciledIdsSet(db, set);

  logAudit(db, {
    operadorId: actor.id || null,
    operadorNome: actor.nome || 'SISTEMA',
    modulo: 'CAIXA',
    acao: 'CONCILIAR_LANCAMENTO',
    entidade: 'caixa_ledger',
    entidadeId: row.id,
    resumo: `Lancamento #${row.id} (${row.meio_pagamento}) ${conciliado ? 'conciliado' : 'desmarcado'}`,
    ipOrigem: actor.ipOrigem || '127.0.0.1'
  });

  return { id: row.id, conciliado };
}

function reverseLedgerEntry(db, ledgerId, payload = {}, actor = {}) {
  const justificativa = String(payload.justificativa || '').trim();
  if (justificativa.length < 3) {
    throw new ValidationError('Informe justificativa valida (minimo 3 caracteres) para estornar.');
  }

  const original = db.prepare('SELECT * FROM caixa_ledger WHERE id = ?').get(Number(ledgerId));
  if (!original) {
    const err = new Error('Lancamento original nao encontrado.');
    err.statusCode = 404;
    throw err;
  }
  if (original.tipo_movimento === 'ESTORNO') {
    throw new ValidationError('Nao e permitido estornar um registro que ja e um ESTORNO.');
  }

  const already = db
    .prepare('SELECT id FROM caixa_ledger WHERE ledger_origem_estorno_id = ? LIMIT 1')
    .get(original.id);
  if (already) {
    const err = new Error(`Lancamento #${original.id} ja foi estornado pelo registro #${already.id}.`);
    err.statusCode = 409;
    err.code = 'ESTORNO_DUPLICADO';
    throw err;
  }

  let estornoId = 0;
  const revBruto = roundMoney(-Number(original.valor_bruto || 0));
  const revTaxa = roundMoney(-Number(original.taxa_aplicada || 0));
  const revLiq = roundMoney(-Number(original.valor_liquido || 0));
  const isOrigRevenue = original.tipo_movimento === 'ENTRADA_OS' || original.tipo_movimento === 'VENDA_PDV';

  db.transaction(() => {
    const sessao = ensureOpenCashSession(db, actor);
    const info = db.prepare(
      `INSERT INTO caixa_ledger (
        caixa_sessao_id, os_id, operador_id, ledger_origem_estorno_id,
        tipo_movimento, categoria_dre, dominio, meio_pagamento,
        valor_bruto, taxa_aplicada, valor_liquido, descricao, justificativa_estorno
      ) VALUES (?, ?, ?, ?, 'ESTORNO', ?, ?, ?, ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ?, ?)`
    ).run(
      sessao.id,
      original.os_id || null,
      actor.id || null,
      original.id,
      original.categoria_dre,
      original.dominio,
      original.meio_pagamento,
      revBruto,
      revTaxa,
      revLiq,
      `Estorno #${original.id}: ${original.descricao}`.slice(0, 220),
      justificativa.slice(0, 220)
    );
    estornoId = Number(info.lastInsertRowid);

    if (original.meio_pagamento === 'ESPECIE') {
      if (revBruto < 0) {
        db.prepare('UPDATE caixa_sessoes SET saidas_especie = ROUND(saidas_especie + ?, 2) WHERE id = ?')
          .run(Math.abs(revBruto), sessao.id);
      } else if (revBruto > 0) {
        db.prepare('UPDATE caixa_sessoes SET entradas_especie = ROUND(entradas_especie + ?, 2) WHERE id = ?')
          .run(revBruto, sessao.id);
      }
    } else if (original.meio_pagamento === 'PIX' && isOrigRevenue) {
      db.prepare('UPDATE caixa_sessoes SET entradas_pix = ROUND(entradas_pix + ?, 2) WHERE id = ?')
        .run(revBruto, sessao.id);
    } else if ((original.meio_pagamento === 'CARTAO_DEBITO' || original.meio_pagamento === 'CARTAO_CREDITO') && isOrigRevenue) {
      db.prepare(
        'UPDATE caixa_sessoes SET entradas_cartao_bruto = ROUND(entradas_cartao_bruto + ?, 2), entradas_cartao_liquido = ROUND(entradas_cartao_liquido + ?, 2) WHERE id = ?'
      ).run(revBruto, revLiq, sessao.id);
    }

    if (original.os_id) {
      const os = db.prepare('SELECT id, cliente_id, valor_total, codigo_os FROM ordens_servico WHERE id = ?').get(original.os_id);
      if (os) {
        const netRow = db.prepare(
          `SELECT COALESCE(SUM(valor_bruto), 0) AS net_paid
           FROM caixa_ledger
           WHERE os_id = ? AND tipo_movimento IN ('ENTRADA_OS', 'ESTORNO')`
        ).get(os.id);
        const novoPago = Math.max(0, Math.min(roundMoney(os.valor_total), roundMoney(netRow?.net_paid || 0)));
        const novoSaldo = Math.max(0, roundMoney(roundMoney(os.valor_total) - novoPago));
        db.prepare('UPDATE ordens_servico SET valor_pago = ROUND(?, 2), saldo_devedor = ROUND(?, 2) WHERE id = ?')
          .run(novoPago, novoSaldo, os.id);
        refreshClientTotals(db, os.cliente_id);
      }
    }

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CAIXA',
      acao: 'ESTORNO_LEDGER',
      entidade: 'caixa_ledger',
      entidadeId: estornoId,
      resumo: `Estorno #${estornoId} sobre #${original.id} (R$ ${Math.abs(original.valor_bruto).toFixed(2)}): ${justificativa}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return {
    estorno: db.prepare('SELECT * FROM caixa_ledger WHERE id = ?').get(estornoId),
    dashboard: getCashDashboard(db)
  };
}

function sumDenominations(denoms) {
  if (!denoms || typeof denoms !== 'object') return null;
  let total = 0;
  let any = false;
  for (const val of BRL_DENOMINATIONS) {
    const raw = denoms[String(val)];
    if (raw !== undefined && raw !== null && raw !== '') {
      any = true;
      const qty = Math.max(0, Math.floor(Number(raw) || 0));
      total = roundMoney(total + val * qty);
    }
  }
  return any ? total : null;
}

function closeCashShift(db, payload = {}, actor = {}) {
  const sessao = getOpenCashSession(db);
  if (!sessao) throw new ValidationError('Nao ha sessao de caixa aberta para fechar.');

  const fromDenom = sumDenominations(payload.contagem_denominacoes);
  const contadoRaw = fromDenom !== null ? fromDenom : payload.contagem_cega_especie;
  if (contadoRaw === undefined || contadoRaw === null || Number.isNaN(Number(contadoRaw)) || Number(contadoRaw) < 0) {
    throw new ValidationError('Informe a contagem cega da gaveta em dinheiro.');
  }
  const contado = roundMoney(contadoRaw);
  const moneyPath = computeSessionMoneyPath(db, sessao);
  const esperado = moneyPath.colunas.gaveta_especie.saldo_esperado;
  const quebra = roundMoney(contado - esperado);
  const obs = String(payload.observacoes || '').trim();

  if (Math.abs(quebra) >= 0.01 && obs.length < 5) {
    const err = new Error(
      `Diferenca detectada na gaveta (${quebra >= 0 ? 'sobra' : 'quebra'} de R$ ${Math.abs(quebra).toFixed(2)}). Informe justificativa com minimo 5 caracteres.`
    );
    err.statusCode = 409;
    err.code = 'JUSTIFICATIVA_QUEBRA_OBRIGATORIA';
    err.esperado_especie = esperado;
    err.contado_especie = contado;
    err.quebra_sobra = quebra;
    throw err;
  }

  db.transaction(() => {
    db.prepare(
      `UPDATE caixa_sessoes
       SET status = 'FECHADO',
           contagem_cega_especie = ROUND(?, 2),
           conferencia_pix_ok = ?,
           conferencia_cartao_ok = ?,
           quebra_sobra_valor = ROUND(?, 2),
           observacoes = ?,
           fechado_em = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      contado,
      payload.conferencia_pix_ok ? 1 : 0,
      payload.conferencia_cartao_ok ? 1 : 0,
      quebra,
      obs.slice(0, 300),
      sessao.id
    );

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CAIXA',
      acao: 'FECHAR_CAIXA',
      entidade: 'caixa_sessoes',
      entidadeId: sessao.id,
      resumo: `Caixa #${sessao.id} fechado. Esperado R$ ${esperado.toFixed(2)} | Contado R$ ${contado.toFixed(2)} | Quebra R$ ${quebra.toFixed(2)}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return getShiftXray(db, sessao.id);
}

function listClosedShifts(db, { limit = 30 } = {}) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit || 30)));
  return db.prepare(
    `SELECT s.*, COALESCE(op.nome, 'SISTEMA') AS operador_nome
     FROM caixa_sessoes s
     LEFT JOIN operadores op ON op.id = s.operador_id
     ORDER BY s.id DESC
     LIMIT ?`
  ).all(safeLimit);
}

function getShiftXray(db, shiftId) {
  const sessao = db.prepare(
    `SELECT s.*, COALESCE(op.nome, 'SISTEMA') AS operador_nome
     FROM caixa_sessoes s
     LEFT JOIN operadores op ON op.id = s.operador_id
     WHERE s.id = ?`
  ).get(Number(shiftId));
  if (!sessao) {
    const err = new Error('Turno de caixa nao encontrado.');
    err.statusCode = 404;
    throw err;
  }
  return {
    sessao,
    ...computeSessionMoneyPath(db, sessao)
  };
}

module.exports = {
  BRL_DENOMINATIONS,
  getOpenCashSession,
  getCashDashboard,
  openCashShift,
  recordCashMovement,
  toggleLedgerReconciled,
  reverseLedgerEntry,
  closeCashShift,
  listClosedShifts,
  getShiftXray
};
