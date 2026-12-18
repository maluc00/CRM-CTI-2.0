'use strict';

const { roundMoney } = require('../utils/money');
const { normalizeIsoDate } = require('../utils/phone');
const { logAudit } = require('./audit-service');
const { ValidationError } = require('./settings-service');
const { getOpenCashSession } = require('./cash-service');

const PAYABLE_METHODS = new Set(['ESPECIE', 'PIX', 'CARTAO_DEBITO', 'CARTAO_CREDITO']);

function getLocalTodayIso(db) {
  return db.prepare("SELECT date('now', 'localtime') AS today").get().today;
}

function addOneMonthIso(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!m) return isoDate;
  const year = Number(m[1]);
  const month = Number(m[2]); // 1..12
  const day = Number(m[3]);
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const lastDay = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  const safeDay = Math.min(day, lastDay);
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

function listPayables(db, { status = 'ALL' } = {}) {
  const today = getLocalTodayIso(db);
  const st = String(status || 'ALL').toUpperCase();
  const where = ['ativo = 1'];
  const params = [];

  if (st === 'VENCIDAS') {
    where.push("status = 'PENDENTE' AND data_vencimento < ?");
    params.push(today);
  } else if (['PENDENTE', 'PAGO', 'CANCELADO'].includes(st)) {
    where.push('status = ?');
    params.push(st);
  }

  const rows = db.prepare(
    `SELECT * FROM contas_pagar
     WHERE ${where.join(' AND ')}
     ORDER BY CASE status WHEN 'PENDENTE' THEN 0 WHEN 'PAGO' THEN 1 ELSE 2 END, data_vencimento ASC, id DESC`
  ).all(...params);

  return rows.map((r) => ({
    ...r,
    vencida: r.status === 'PENDENTE' && r.data_vencimento < today
  }));
}

function createPayable(db, payload = {}, actor = {}) {
  const descricao = String(payload.descricao || '').trim();
  if (descricao.length < 2) throw new ValidationError('Informe a descricao da conta (min. 2 caracteres).');
  const valor = roundMoney(payload.valor || 0);
  if (valor <= 0) throw new ValidationError('Informe um valor maior que zero.');
  const vencimento = normalizeIsoDate(payload.data_vencimento, 'Data de vencimento');
  if (!vencimento) {
    throw new ValidationError('Data de vencimento inválida. Use DD/MM/AAAA ou AAAA-MM-DD.');
  }
  const categoria = String(payload.categoria || 'DESPESA_FIXA').trim().toUpperCase().slice(0, 40) || 'DESPESA_FIXA';
  const recorrente = payload.recorrente_mensal ? 1 : 0;
  const obs = String(payload.observacao || '').trim().slice(0, 240);

  let id = 0;
  db.transaction(() => {
    const info = db.prepare(
      `INSERT INTO contas_pagar (
        descricao, categoria, valor, data_vencimento, recorrente_mensal, observacao, operador_id
      ) VALUES (?, ?, ROUND(?, 2), ?, ?, ?, ?)`
    ).run(descricao.slice(0, 140), categoria, valor, vencimento, recorrente, obs, actor.id || null);
    id = Number(info.lastInsertRowid);

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'FINANCEIRO',
      acao: 'CRIAR_CONTA_PAGAR',
      entidade: 'contas_pagar',
      entidadeId: id,
      resumo: `Conta a pagar: ${descricao} (R$ ${valor.toFixed(2)} | venc. ${vencimento})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return db.prepare('SELECT * FROM contas_pagar WHERE id = ?').get(id);
}

function updatePayable(db, id, payload = {}, actor = {}) {
  const row = db.prepare('SELECT * FROM contas_pagar WHERE id = ? AND ativo = 1').get(Number(id));
  if (!row) {
    const err = new Error('Conta a pagar nao encontrada.');
    err.statusCode = 404;
    throw err;
  }
  if (row.status !== 'PENDENTE') {
    throw new ValidationError('Somente contas pendentes podem ser editadas.');
  }

  const descricao = payload.descricao !== undefined ? String(payload.descricao).trim() : row.descricao;
  if (descricao.length < 2) throw new ValidationError('Descricao muito curta.');
  const valor = payload.valor !== undefined ? roundMoney(payload.valor) : roundMoney(row.valor);
  if (valor <= 0) throw new ValidationError('Valor deve ser maior que zero.');
  const venc = payload.data_vencimento !== undefined
    ? normalizeIsoDate(payload.data_vencimento, 'Data de vencimento')
    : row.data_vencimento;
  if (!venc) throw new ValidationError('Data de vencimento inválida. Use DD/MM/AAAA ou AAAA-MM-DD.');
  const categoria = payload.categoria !== undefined ? String(payload.categoria).trim().toUpperCase() : row.categoria;
  const recorrente = payload.recorrente_mensal !== undefined ? (payload.recorrente_mensal ? 1 : 0) : row.recorrente_mensal;
  const obs = payload.observacao !== undefined ? String(payload.observacao).trim() : row.observacao;

  db.transaction(() => {
    db.prepare(
      `UPDATE contas_pagar
       SET descricao = ?, categoria = ?, valor = ROUND(?, 2),
           data_vencimento = ?, recorrente_mensal = ?, observacao = ?
       WHERE id = ?`
    ).run(descricao.slice(0, 140), categoria.slice(0, 40), valor, venc, recorrente, obs.slice(0, 240), row.id);

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'FINANCEIRO',
      acao: 'EDITAR_CONTA_PAGAR',
      entidade: 'contas_pagar',
      entidadeId: row.id,
      resumo: `Conta #${row.id} atualizada: ${descricao} (R$ ${valor.toFixed(2)})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return db.prepare('SELECT * FROM contas_pagar WHERE id = ?').get(row.id);
}

function payPayable(db, id, payload = {}, actor = {}) {
  const row = db.prepare('SELECT * FROM contas_pagar WHERE id = ? AND ativo = 1').get(Number(id));
  if (!row) {
    const err = new Error('Conta a pagar nao encontrada.');
    err.statusCode = 404;
    throw err;
  }
  if (row.status !== 'PENDENTE') {
    throw new ValidationError('Esta conta nao esta mais pendente.');
  }

  const meio = String(payload.meio_pagamento || 'PIX').toUpperCase();
  if (!PAYABLE_METHODS.has(meio)) {
    throw new ValidationError(`Meio de pagamento invalido para conta: ${meio}`);
  }
  const today = getLocalTodayIso(db);
  const dataPag = /^\d{4}-\d{2}-\d{2}$/.test(String(payload.data_pagamento || ''))
    ? String(payload.data_pagamento)
    : today;

  let ledgerId = 0;
  let nextRecurrent = null;

  db.transaction(() => {
    const open = getOpenCashSession(db);
    const val = roundMoney(row.valor);
    const ledgerInfo = db.prepare(
      `INSERT INTO caixa_ledger (
        caixa_sessao_id, operador_id, tipo_movimento, categoria_dre, dominio,
        meio_pagamento, valor_bruto, taxa_aplicada, valor_liquido, descricao, data_competencia
      ) VALUES (?, ?, 'DESPESA_FIXA', ?, 'GERAL', ?, ROUND(?, 2), 0.00, ROUND(?, 2), ?, ?)`
    ).run(
      open ? open.id : null,
      actor.id || null,
      row.categoria || 'DESPESA_FIXA',
      meio,
      val,
      val,
      `Pagamento Conta: ${row.descricao}`.slice(0, 220),
      dataPag
    );
    ledgerId = Number(ledgerInfo.lastInsertRowid);

    if (open && meio === 'ESPECIE') {
      db.prepare('UPDATE caixa_sessoes SET saidas_especie = ROUND(saidas_especie + ?, 2) WHERE id = ?')
        .run(val, open.id);
    }

    db.prepare(
      `UPDATE contas_pagar
       SET status = 'PAGO', pago_em = datetime('now', 'localtime'), ledger_id = ?
       WHERE id = ?`
    ).run(ledgerId, row.id);

    if (row.recorrente_mensal === 1) {
      const nextDue = addOneMonthIso(row.data_vencimento);
      const nextInfo = db.prepare(
        `INSERT INTO contas_pagar (
          descricao, categoria, valor, data_vencimento, recorrente_mensal, observacao, operador_id
        ) VALUES (?, ?, ROUND(?, 2), ?, 1, ?, ?)`
      ).run(row.descricao, row.categoria, val, nextDue, row.observacao || '', actor.id || null);
      nextRecurrent = db.prepare('SELECT * FROM contas_pagar WHERE id = ?').get(Number(nextInfo.lastInsertRowid));
    }

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'FINANCEIRO',
      acao: 'PAGAR_CONTA',
      entidade: 'contas_pagar',
      entidadeId: row.id,
      resumo: `Conta #${row.id} (${row.descricao}) paga via ${meio}: R$ ${val.toFixed(2)}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return {
    conta: db.prepare('SELECT * FROM contas_pagar WHERE id = ?').get(row.id),
    ledger_id: ledgerId,
    proxima_recorrente: nextRecurrent
  };
}

function cancelPayable(db, id, actor = {}) {
  const row = db.prepare('SELECT * FROM contas_pagar WHERE id = ? AND ativo = 1').get(Number(id));
  if (!row) {
    const err = new Error('Conta a pagar nao encontrada.');
    err.statusCode = 404;
    throw err;
  }
  if (row.status === 'PAGO') {
    throw new ValidationError('Conta ja paga nao pode ser cancelada (estorne no caixa se necessario).');
  }

  db.transaction(() => {
    db.prepare("UPDATE contas_pagar SET status = 'CANCELADO' WHERE id = ?").run(row.id);
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'FINANCEIRO',
      acao: 'CANCELAR_CONTA_PAGAR',
      entidade: 'contas_pagar',
      entidadeId: row.id,
      resumo: `Conta #${row.id} (${row.descricao}) cancelada`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return db.prepare('SELECT * FROM contas_pagar WHERE id = ?').get(row.id);
}

function getCashProjection15Days(db) {
  const today = getLocalTodayIso(db);
  const horizon = db.prepare("SELECT date('now', 'localtime', '+15 days') AS d").get().d;
  const open = getOpenCashSession(db);

  let caixaAtual = 0;
  if (open) {
    const specBal = roundMoney(Number(open.saldo_inicial_especie || 0) + Number(open.entradas_especie || 0) - Number(open.saidas_especie || 0));
    caixaAtual = roundMoney(specBal + Number(open.entradas_pix || 0) + Number(open.entradas_cartao_liquido || 0));
  }

  const recvRow = db.prepare(
    `SELECT COALESCE(SUM(saldo_devedor), 0) AS total
     FROM ordens_servico
     WHERE ativo = 1 AND status != 'CANCELADA' AND eh_orcamento = 0 AND saldo_devedor > 0.009`
  ).get();
  const aReceber = roundMoney(recvRow?.total || 0);

  const due15Row = db.prepare(
    `SELECT COALESCE(SUM(valor), 0) AS total, COUNT(*) AS cnt
     FROM contas_pagar
     WHERE ativo = 1 AND status = 'PENDENTE' AND data_vencimento <= ?`
  ).get(horizon);
  const contas15d = roundMoney(due15Row?.total || 0);

  const overdueRow = db.prepare(
    `SELECT COALESCE(SUM(valor), 0) AS total, COUNT(*) AS cnt
     FROM contas_pagar
     WHERE ativo = 1 AND status = 'PENDENTE' AND data_vencimento < ?`
  ).get(today);
  const vencidasValor = roundMoney(overdueRow?.total || 0);
  const vencidasCount = Number(overdueRow?.cnt || 0);

  const saldoProjetado = roundMoney(caixaAtual + aReceber - contas15d);
  let semaforo = 'CONFORTAVEL';
  if (saldoProjetado < 0 || (vencidasCount > 0 && caixaAtual < vencidasValor)) {
    semaforo = 'RISCO';
  } else if (contas15d > 0 && saldoProjetado < Math.max(200, contas15d * 0.25)) {
    semaforo = 'APERTO';
  }

  return {
    data_referencia: today,
    horizonte_15d: horizon,
    caixa_liquido_atual: caixaAtual,
    a_receber_os: aReceber,
    contas_15d: contas15d,
    contas_15d_count: Number(due15Row?.cnt || 0),
    vencidas_count: vencidasCount,
    vencidas_valor: vencidasValor,
    saldo_projetado: saldoProjetado,
    semaforo
  };
}

module.exports = {
  listPayables,
  createPayable,
  updatePayable,
  payPayable,
  cancelPayable,
  getCashProjection15Days
};
