'use strict';

const { roundMoney, formatBrl } = require('../utils/money');
const { getClosingSummary } = require('./closing-summary-service');
const { getRestockSuggestions } = require('./monthly-closing-service');
const { getBiDashboard } = require('./bi-analytics-service');

const VALID_STATUS = new Set(['ativo', 'lido', 'dispensado']);
const PERIOD_ANNUAL_FACTOR = { week: 52, fortnight: 24, month: 12, year: 1 };

function buildRuleInsights(summary, biDash, restock) {
  const out = [];
  const p = summary.periodo || {};
  const ind = summary.indicadores || {};
  const cmp = summary.comparativo_anterior || {};
  const ranking = Array.isArray(summary.ranking_servicos) ? summary.ranking_servicos : [];
  const meios = summary.meios_pagamento?.by_key || {};
  const annualFactor = PERIOD_ANNUAL_FACTOR[p.period] || 12;

  // 1. Concentracao Top 3 servicos (80/20)
  if (ind.faturado > 0 && ranking.length >= 3 && ind.concentracao_top3_pct >= 65) {
    const names = ranking.slice(0, 3).map((s) => s.servico).join(', ');
    out.push({
      codigo_regra: 'TOP3_CONCENTRACAO',
      severidade: 'info',
      modulo_alvo: 'FECHAMENTO',
      titulo: `Top 3 concentram ${String(ind.concentracao_top3_pct).replace('.', ',')}% da receita`,
      resumo: `${names} respondem pela maior parte do faturamento em ${p.label}.`,
      evidencia: { concentracao_top3_pct: ind.concentracao_top3_pct, top3: ranking.slice(0, 3).map((s) => ({ servico: s.servico, valor: s.valor_total, qnt: s.qnt })) },
      acao_sugerida: 'Mantenha estoque e qualidade blindados nesses 3 serviços principais.'
    });
  }

  // 2. Alavanca de reajuste no servico numero 1 (+R$ 5/unidade anualizado)
  if (ranking.length > 0 && ranking[0].qnt >= 1) {
    const top1 = ranking[0];
    const extraPeriodo = roundMoney(top1.qnt * 5);
    const extraAno = roundMoney(extraPeriodo * annualFactor);
    out.push({
      codigo_regra: 'REAJUSTE_ALAVANCA',
      severidade: 'oportunidade',
      modulo_alvo: 'FECHAMENTO',
      titulo: `+R$ 5 em "${top1.servico}" = +${formatBrl(extraAno)}/ano`,
      resumo: `No ritmo atual (${top1.qnt} un. em ${p.label}, média ${formatBrl(top1.ticket_medio)}), um ajuste de R$ 5 eleva sua receita em ${formatBrl(extraPeriodo)} no período.`,
      evidencia: { servico: top1.servico, qnt: top1.qnt, ticket_atual: top1.ticket_medio, impacto_periodo_5: extraPeriodo, impacto_anual_5: extraAno },
      acao_sugerida: 'Avalie esse cenário no simulador de preços do BI antes de atualizar a tabela.'
    });
  }

  // 3. Peso das taxas de cartao / parcelamento 6x+
  const cardGross = roundMoney(
    (meios.DEBITO?.bruto || 0) + (meios.CREDITO_1X?.bruto || 0) +
    (meios.CREDITO_2A5?.bruto || 0) + (meios.CREDITO_6MAIS?.bruto || 0)
  );
  const cardFees = roundMoney(
    (meios.DEBITO?.taxas || 0) + (meios.CREDITO_1X?.taxas || 0) +
    (meios.CREDITO_2A5?.taxas || 0) + (meios.CREDITO_6MAIS?.taxas || 0)
  );
  const feePct = cardGross > 0 ? roundMoney((cardFees / cardGross) * 100) : 0;
  const p6Fees = roundMoney(meios.CREDITO_6MAIS?.taxas || 0);
  if (p6Fees > 0 || feePct >= 4.5) {
    out.push({
      codigo_regra: 'TAXA_PARCELAMENTO_ALTA',
      severidade: 'atencao',
      modulo_alvo: 'FECHAMENTO',
      titulo: `Taxas de cartão consumiram ${formatBrl(cardFees)} (${String(feePct).replace('.', ',')}%)`,
      resumo: p6Fees > 0
        ? `Parcelamentos em 6x+ responderam por ${formatBrl(p6Fees)} em taxas no período.`
        : 'A taxa média ponderada sobre vendas no cartão superou 4,5%.',
      evidencia: { card_gross: cardGross, card_fees: cardFees, fee_pct: feePct, taxas_6mais: p6Fees },
      acao_sugerida: 'Incentive PIX ou revise a tabela de taxas em Configurações > Financeiro.'
    });
  }

  // 4. Variacao de faturamento vs periodo anterior
  if (cmp.delta_faturado_pct !== null && cmp.delta_faturado_pct !== undefined && Math.abs(cmp.delta_faturado_pct) >= 10) {
    const up = cmp.delta_faturado_pct > 0;
    out.push({
      codigo_regra: 'VARIACAO_RECEITA',
      severidade: up ? 'oportunidade' : 'atencao',
      modulo_alvo: 'FECHAMENTO',
      titulo: `Faturamento ${up ? 'subiu' : 'caiu'} ${String(Math.abs(cmp.delta_faturado_pct)).replace('.', ',')}% vs período anterior`,
      resumo: `${p.label}: ${formatBrl(ind.faturado)} contra ${formatBrl(cmp.faturado)} em ${cmp.label}.`,
      evidencia: { faturado_atual: ind.faturado, faturado_anterior: cmp.faturado, delta_pct: cmp.delta_faturado_pct, periodo_anterior: cmp.label },
      acao_sugerida: up ? 'Reforce os serviços mais vendidos para sustentar o ritmo.' : 'Acione campanhas de retorno no WhatsApp para recuperar fluxo.'
    });
  }

  // 5. Taxa de retorno de clientes
  if (ind.clientes_atendidos >= 2 && (ind.taxa_retorno_clientes_pct >= 50 || ind.taxa_retorno_clientes_pct < 25)) {
    const good = ind.taxa_retorno_clientes_pct >= 50;
    out.push({
      codigo_regra: 'RETORNO_CLIENTES',
      severidade: good ? 'oportunidade' : 'info',
      modulo_alvo: 'FECHAMENTO',
      titulo: `${String(ind.taxa_retorno_clientes_pct).replace('.', ',')}% dos clientes são recorrentes`,
      resumo: `${ind.clientes_recorrentes} de ${ind.clientes_atendidos} clientes atendidos já tinham histórico na oficina.`,
      evidencia: { clientes_atendidos: ind.clientes_atendidos, clientes_recorrentes: ind.clientes_recorrentes, taxa_retorno_pct: ind.taxa_retorno_clientes_pct },
      acao_sugerida: good ? 'Sua fidelização está forte — mantenha o pós-venda ativo.' : 'Use as réguas automáticas do WhatsApp para trazer clientes antigos de volta.'
    });
  }

  // 6. Retrabalho / nao-qualidade
  const retQtd = Number(biDash?.kpis?.retrabalho_qtd || 0);
  const retCost = roundMoney(biDash?.kpis?.custo_nao_qualidade || 0);
  if (retQtd > 0 || retCost > 0) {
    out.push({
      codigo_regra: 'RETRABALHO_ALERTA',
      severidade: 'atencao',
      modulo_alvo: 'BI',
      titulo: `${retQtd} retrabalho(s) registrado(s) (${formatBrl(retCost)})`,
      resumo: `O custo estimado de não-qualidade em ${p.label} impactou diretamente sua margem líquida.`,
      evidencia: { retrabalho_qtd: retQtd, custo_nao_qualidade: retCost },
      acao_sugerida: 'Revise os serviços com retorno recorrente na aba de Qualidade do BI.'
    });
  }

  // 7. Ruptura de estoque
  const critItems = (restock?.items || []).filter((it) => it.nivel === 'CRITICO');
  if (critItems.length > 0) {
    out.push({
      codigo_regra: 'RUPTURA_ESTOQUE',
      severidade: 'atencao',
      modulo_alvo: 'BI',
      titulo: `${critItems.length} item(ns) de estoque em nível crítico`,
      resumo: `Prioridade de reposição: ${critItems.slice(0, 3).map((i) => i.nome).join(', ')}. Custo estimado total: ${formatBrl(restock.total_estimado)}.`,
      evidencia: { criticos: critItems.length, total_estimado: restock.total_estimado, top: critItems.slice(0, 5).map((i) => i.nome) },
      acao_sugerida: 'Confira Contas & DRE > Oficina (Mais) para agendar a reposição.'
    });
  }

  return out;
}

function refreshInsights(db, query = {}, opts = {}) {
  const summary = getClosingSummary(db, query);
  const p = summary.periodo;
  const dom = summary.dominio || 'TODOS';
  const biQuery = p.period === 'year'
    ? { mode: 'YEAR', year: p.year, dominio: dom }
    : { mode: 'CUSTOM', start: p.start, end: p.end, dominio: dom };
  const biDash = getBiDashboard(db, biQuery);
  const restock = getRestockSuggestions(db);
  const metricas = {
    periodo_label: p.label,
    indicadores: summary.indicadores,
    comparativo_anterior: summary.comparativo_anterior,
    meios_pagamento: summary.meios_pagamento?.list || [],
    top_servicos: (summary.ranking_servicos || []).slice(0, 10)
  };
  const generated = buildRuleInsights(summary, biDash, restock);
  const forceReset = Boolean(opts.forceReset);

  db.transaction(() => {
    db.prepare(
      `INSERT INTO indicadores_snapshots (periodo_tipo, periodo_ref, dominio, metricas_json, calculado_em)
       VALUES (?, ?, ?, ?, datetime('now', 'localtime'))
       ON CONFLICT(periodo_tipo, periodo_ref, dominio) DO UPDATE SET
         metricas_json = excluded.metricas_json,
         calculado_em = datetime('now', 'localtime')`
    ).run(p.period, p.ref, dom, JSON.stringify(metricas));

    const upsertInsight = db.prepare(
      `INSERT INTO insights_gerados
        (codigo_regra, severidade, modulo_alvo, periodo_ref, dominio, titulo, resumo, evidencia_json, acao_sugerida, status, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ativo', datetime('now', 'localtime'), datetime('now', 'localtime'))
       ON CONFLICT(codigo_regra, periodo_ref, dominio) DO UPDATE SET
         severidade = excluded.severidade,
         modulo_alvo = excluded.modulo_alvo,
         titulo = excluded.titulo,
         resumo = excluded.resumo,
         evidencia_json = excluded.evidencia_json,
         acao_sugerida = excluded.acao_sugerida,
         status = CASE WHEN ? = 1 THEN 'ativo' ELSE insights_gerados.status END,
         atualizado_em = datetime('now', 'localtime')`
    );
    for (const ins of generated) {
      upsertInsight.run(
        ins.codigo_regra, ins.severidade, ins.modulo_alvo, p.ref, dom,
        ins.titulo, ins.resumo, JSON.stringify(ins.evidencia || {}), ins.acao_sugerida,
        forceReset ? 1 : 0
      );
    }
  })();

  return listInsights(db, { periodo_ref: p.ref, dominio: dom, status: opts.status || 'ativo' });
}

function parseRow(row) {
  let evidencia = {};
  try { evidencia = JSON.parse(row.evidencia_json || '{}'); } catch (_e) { evidencia = {}; }
  return { ...row, evidencia };
}

function listInsights(db, query = {}) {
  const conds = [];
  const params = [];
  const status = String(query.status || 'ativo').toLowerCase();
  if (status !== 'all' && VALID_STATUS.has(status)) {
    conds.push('status = ?');
    params.push(status);
  }
  if (query.modulo) {
    const mod = String(query.modulo).toUpperCase();
    if (mod !== 'ALL' && mod !== 'GERAL') {
      conds.push('(modulo_alvo = ? OR modulo_alvo = ?)');
      params.push(mod, 'GERAL');
    }
  }
  if (query.periodo_ref) {
    conds.push('periodo_ref = ?');
    params.push(String(query.periodo_ref));
  }
  if (query.dominio && String(query.dominio).toUpperCase() !== 'ALL') {
    const dom = String(query.dominio).toUpperCase();
    conds.push('dominio = ?');
    params.push(dom === 'ALL' ? 'TODOS' : dom);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(50, Number(query.limit || 20)));
  const rows = db.prepare(
    `SELECT * FROM insights_gerados ${where}
     ORDER BY CASE severidade WHEN 'atencao' THEN 0 WHEN 'oportunidade' THEN 1 ELSE 2 END, atualizado_em DESC
     LIMIT ?`
  ).all(...params, limit);

  return { insights: rows.map(parseRow) };
}

function setInsightStatus(db, id, newStatus) {
  const clean = String(newStatus || '').toLowerCase();
  if (!VALID_STATUS.has(clean)) {
    const err = new Error('Status de insight invalido.');
    err.statusCode = 400;
    throw err;
  }
  const info = db.prepare(
    "UPDATE insights_gerados SET status = ?, atualizado_em = datetime('now', 'localtime') WHERE id = ?"
  ).run(clean, Number(id));
  if (!info.changes) {
    const err = new Error('Insight nao encontrado.');
    err.statusCode = 404;
    throw err;
  }
  const row = db.prepare('SELECT * FROM insights_gerados WHERE id = ?').get(Number(id));
  return { ok: true, insight: parseRow(row) };
}

function getLatestSnapshotAndInsights(db, query = {}) {
  const snap = db.prepare(
    'SELECT * FROM indicadores_snapshots ORDER BY calculado_em DESC, id DESC LIMIT 1'
  ).get() || null;
  let metricas = null;
  if (snap) {
    try { metricas = JSON.parse(snap.metricas_json || '{}'); } catch (_e) { metricas = null; }
  }
  const active = listInsights(db, { status: 'ativo', limit: 10, dominio: query.dominio }).insights;
  return {
    snapshot: snap ? { periodo_tipo: snap.periodo_tipo, periodo_ref: snap.periodo_ref, dominio: snap.dominio, calculado_em: snap.calculado_em, metricas } : null,
    insights: active
  };
}

module.exports = {
  refreshInsights,
  listInsights,
  setInsightStatus,
  getLatestSnapshotAndInsights
};
