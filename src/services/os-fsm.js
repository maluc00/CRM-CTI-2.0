'use strict';

const { roundMoney } = require('../utils/money');
const { logAudit } = require('./audit-service');
const { ValidationError } = require('./settings-service');
const { getOrderById } = require('./os-service');
const {
  deductOrderBomAndProducts,
  reverseOrderBomAndProducts,
  recordOrderPayments,
  reverseOrderLedgerOnCancel
} = require('./os-bom-service');

const VALID_STATUSES = ['FILA', 'BANCADA', 'AGUARDANDO_PECA', 'PRONTO', 'ENTREGUE', 'CANCELADA'];

function refreshClientTotals(db, clientId) {
  const stats = db.prepare(
    `SELECT COUNT(*) AS total_os,
            COALESCE(SUM(valor_pago), 0) AS ltv,
            MAX(COALESCE(entregue_em, criado_em)) AS ultima
     FROM ordens_servico
     WHERE cliente_id = ? AND ativo = 1 AND status != 'CANCELADA'`
  ).get(Number(clientId));

  db.prepare(
    `UPDATE clientes
     SET total_os = ?, ltv_acumulado = ROUND(?, 2), ultima_visita_em = ?
     WHERE id = ?`
  ).run(Number(stats?.total_os || 0), roundMoney(stats?.ltv || 0), stats?.ultima || null, Number(clientId));
}

function transitionOrderStatus(db, osId, payload = {}, actor = {}) {
  const os = db.prepare('SELECT * FROM ordens_servico WHERE id = ? AND ativo = 1').get(Number(osId));
  if (!os) {
    const err = new Error('Ordem de servico nao encontrada.');
    err.statusCode = 404;
    throw err;
  }

  const target = String(payload.status || '').toUpperCase();
  if (!VALID_STATUSES.includes(target)) {
    throw new ValidationError(`Status invalido: ${target}`);
  }
  if (os.status === 'CANCELADA') {
    throw new ValidationError('OS cancelada nao pode mudar de status.');
  }

  let stockAlerts = [];

  db.transaction(() => {
    const nowSql = db.prepare("SELECT datetime('now', 'localtime') AS ts").get().ts;

    if (target === 'CANCELADA') {
      const motivo = String(payload.motivo_cancelamento || '').trim();
      if (motivo.length < 5) {
        throw new ValidationError('Informe motivo obrigatorio (minimo 5 caracteres) para cancelar a OS.');
      }
      reverseOrderBomAndProducts(db, os.id, os.codigo_os, motivo, actor);
      reverseOrderLedgerOnCancel(db, os.id, os.codigo_os, motivo, actor);
      db.prepare(
        `UPDATE ordens_servico
         SET status = 'CANCELADA', eh_orcamento = 0, motivo_cancelamento = ?, saldo_devedor = 0.00, cancelado_em = ?
         WHERE id = ?`
      ).run(motivo.slice(0, 240), nowSql, os.id);
      refreshClientTotals(db, os.cliente_id);
      logAudit(db, {
        operadorId: actor.id || null,
        operadorNome: actor.nome || 'SISTEMA',
        modulo: 'OS',
        acao: 'CANCELAR_OS',
        entidade: 'ordens_servico',
        entidadeId: os.id,
        resumo: `${os.codigo_os} cancelada: ${motivo}`,
        ipOrigem: actor.ipOrigem || '127.0.0.1'
      });
      return;
    }

    if (target === 'FILA') {
      db.prepare("UPDATE ordens_servico SET status = 'FILA', eh_orcamento = 0 WHERE id = ?").run(os.id);
    } else if (target === 'BANCADA') {
      stockAlerts = deductOrderBomAndProducts(db, os.id, actor).stockAlerts || [];
      db.prepare(
        `UPDATE ordens_servico
         SET status = 'BANCADA',
             eh_orcamento = 0,
             operador_bancada_id = COALESCE(operador_bancada_id, ?),
             iniciado_bancada_em = COALESCE(iniciado_bancada_em, ?)
         WHERE id = ?`
      ).run(actor.id || null, nowSql, os.id);
    } else if (target === 'AGUARDANDO_PECA') {
      const note = String(payload.motivo_espera || '').trim();
      const nextObs = note
        ? [os.observacoes, `Aguardando peca: ${note}`].filter(Boolean).join(' | ').slice(0, 500)
        : os.observacoes;
      db.prepare("UPDATE ordens_servico SET status = 'AGUARDANDO_PECA', eh_orcamento = 0, observacoes = ? WHERE id = ?")
        .run(nextObs, os.id);
    } else if (target === 'PRONTO') {
      stockAlerts = deductOrderBomAndProducts(db, os.id, actor).stockAlerts || [];
      db.prepare(
        `UPDATE ordens_servico
         SET status = 'PRONTO',
             eh_orcamento = 0,
             operador_bancada_id = COALESCE(operador_bancada_id, ?),
             iniciado_bancada_em = COALESCE(iniciado_bancada_em, ?),
             pronto_em = COALESCE(pronto_em, ?)
         WHERE id = ?`
      ).run(actor.id || null, nowSql, nowSql, os.id);
      refreshClientTotals(db, os.cliente_id);
    } else if (target === 'ENTREGUE') {
      let saldoAtual = roundMoney(os.saldo_devedor);
      let valorPagoNovo = roundMoney(os.valor_pago);
      const pagamentos = Array.isArray(payload.pagamentos) ? payload.pagamentos : [];

      if (saldoAtual > 0.009) {
        const pagoAgora = roundMoney(pagamentos.reduce((acc, p) => acc + roundMoney(p.valor || 0), 0));
        if (pagoAgora + 0.009 < saldoAtual) {
          const err = new Error(`Quitacao obrigatoria antes da entrega. Saldo pendente: R$ ${saldoAtual.toFixed(2)}`);
          err.statusCode = 409;
          err.code = 'QUITACAO_OBRIGATORIA';
          err.saldo_devedor = saldoAtual;
          throw err;
        }

        let remaining = saldoAtual;
        const applied = [];
        for (const p of pagamentos) {
          const v = roundMoney(p.valor || 0);
          if (v <= 0 || remaining <= 0) continue;
          const meio = String(p.meio_pagamento || 'ESPECIE').toUpperCase();
          const used = Math.min(remaining, v);
          const rawRec = roundMoney(p.valor_recebido || 0);
          const rec = meio === 'ESPECIE' ? roundMoney(Math.max(v, rawRec)) : roundMoney(used);
          const troco = meio === 'ESPECIE' && rec > used ? roundMoney(rec - used) : 0;
          applied.push({
            meio_pagamento: meio,
            valor: roundMoney(used),
            parcelado: Boolean(p.parcelado),
            valor_recebido: troco > 0 ? rec : undefined,
            troco
          });
          remaining = roundMoney(remaining - used);
        }

        const totalUnits = Number(
          db.prepare('SELECT COALESCE(SUM(quantidade), 0) AS q FROM os_itens WHERE os_id = ? AND ativo = 1').get(os.id).q || 0
        );
        recordOrderPayments(db, {
          osId: os.id,
          codigoOs: os.codigo_os,
          dominio: os.dominio,
          payments: applied,
          ehCortesia: 0,
          paCount: os.valor_pago === 0 ? 1 : 0,
          serviceUnitsCount: os.valor_pago === 0 ? Math.round(totalUnits) : 0,
          taxaEntrega: os.valor_pago === 0 ? roundMoney(os.taxa_entrega || 0) : 0,
          actor
        });

        valorPagoNovo = roundMoney(os.valor_total);
        saldoAtual = 0;
      }

      const bomRes = deductOrderBomAndProducts(db, os.id, actor);
      stockAlerts = bomRes.stockAlerts || [];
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
      ).run(valorPagoNovo, saldoAtual, nowSql, nowSql, nowSql, os.id);
      refreshClientTotals(db, os.cliente_id);
    }

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'OS',
      acao: 'TRANSICAO_STATUS',
      entidade: 'ordens_servico',
      entidadeId: os.id,
      resumo: `${os.codigo_os}: ${os.status} -> ${target}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return {
    order: getOrderById(db, os.id),
    stockAlerts
  };
}

module.exports = {
  VALID_STATUSES,
  refreshClientTotals,
  transitionOrderStatus
};
