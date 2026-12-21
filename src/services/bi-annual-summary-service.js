'use strict';

const { roundMoney } = require('../utils/money');
const { getBiDashboard } = require('./bi-analytics-service');
const { getFullSettings } = require('./settings-service');

const MONTH_NAMES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

function computeOpenReceivables(db, domainFilter = 'ALL') {
  const dom = String(domainFilter || 'ALL').toUpperCase();
  const hasDom = dom === 'OPTICA' || dom === 'CUTELARIA';
  const row = hasDom
    ? db.prepare(
      `SELECT COUNT(*) AS qtd, COALESCE(ROUND(SUM(saldo_devedor), 2), 0) AS total
       FROM ordens_servico
       WHERE ativo = 1 AND eh_orcamento = 0
         AND status IN ('FILA', 'BANCADA', 'AGUARDANDO_PECA', 'PRONTO')
         AND saldo_devedor > 0.009 AND dominio = ?`
    ).get(dom)
    : db.prepare(
      `SELECT COUNT(*) AS qtd, COALESCE(ROUND(SUM(saldo_devedor), 2), 0) AS total
       FROM ordens_servico
       WHERE ativo = 1 AND eh_orcamento = 0
         AND status IN ('FILA', 'BANCADA', 'AGUARDANDO_PECA', 'PRONTO')
         AND saldo_devedor > 0.009`
    ).get();
  return {
    qtd: Number(row?.qtd || 0),
    total: roundMoney(row?.total || 0)
  };
}

function summarizeMonthSlice(kpis, mesIdx) {
  const receita = roundMoney(kpis.receita_bruta || 0);
  const custos = roundMoney(
    Number(kpis.custo_bom_total || 0) +
    Number(kpis.taxas_cartao || 0) +
    Number(kpis.comissoes_pagas || 0) +
    Number(kpis.despesas_pagas || 0) +
    Number(kpis.custos_fixos_periodo || 0)
  );
  const lucro = roundMoney(kpis.lucro_liquido_real || 0);
  const pa = Math.max(0, Math.round(Number(kpis.pa || 0)));
  const dt = Math.max(0, Math.round(Number(kpis.dt || 0)));
  const ticket = pa > 0 ? roundMoney(receita / pa) : 0;
  const mediaDia = dt > 0 ? roundMoney(receita / dt) : 0;
  const margemPct = receita > 0 ? roundMoney((lucro / receita) * 100) : 0;
  return {
    mes: mesIdx + 1,
    nome: MONTH_NAMES[mesIdx],
    trimestre: Math.floor(mesIdx / 3) + 1,
    semestre: mesIdx < 6 ? 1 : 2,
    dt,
    pa,
    receita,
    custos,
    lucro,
    ticket_medio: ticket,
    media_dia: mediaDia,
    margem_pct: margemPct
  };
}

function aggregateBucket(items, extra = {}) {
  const dt = items.reduce((s, x) => s + x.dt, 0);
  const pa = items.reduce((s, x) => s + x.pa, 0);
  const receita = roundMoney(items.reduce((s, x) => s + x.receita, 0));
  const custos = roundMoney(items.reduce((s, x) => s + x.custos, 0));
  const lucro = roundMoney(items.reduce((s, x) => s + x.lucro, 0));
  return {
    ...extra,
    dt,
    pa,
    receita,
    custos,
    lucro,
    ticket_medio: pa > 0 ? roundMoney(receita / pa) : 0,
    media_dia: dt > 0 ? roundMoney(receita / dt) : 0,
    margem_pct: receita > 0 ? roundMoney((lucro / receita) * 100) : 0
  };
}

function getBiAnnualSummary(db, query = {}) {
  const settings = getFullSettings(db);
  const curYear = new Date().getFullYear();
  const year = Math.max(2000, Math.min(2100, Math.round(Number(query.year || curYear)) || curYear));
  const dominio = String(query.dominio || 'ALL').toUpperCase();

  const months = [];
  let anosDisponiveis = [year - 1, year];
  for (let m = 0; m < 12; m += 1) {
    const dash = getBiDashboard(db, { mode: 'MONTH', year, month: m + 1, dominio });
    if (m === 0 && Array.isArray(dash.anos_disponiveis) && dash.anos_disponiveis.length > 0) {
      anosDisponiveis = dash.anos_disponiveis;
    }
    months.push(summarizeMonthSlice(dash.kpis || {}, m));
  }

  const quarters = [1, 2, 3, 4].map((q) => aggregateBucket(months.filter((x) => x.trimestre === q), { trimestre: q, label: `${q}º Trim.` }));
  const semesters = [1, 2].map((s) => aggregateBucket(months.filter((x) => x.semestre === s), { semestre: s, label: `${s}º Sem.` }));
  const annual = aggregateBucket(months, { ano: year });
  const ranking = [...months].filter((x) => x.receita > 0).sort((a, b) => b.receita - a.receita);
  const aReceber = computeOpenReceivables(db, dominio);

  const domainsBreakdown = [];
  if (settings.operation_mode === 'HYBRID') {
    for (const [domId, label] of [['OPTICA', 'Óptica'], ['CUTELARIA', 'Cutelaria / Alicate']]) {
      const d = getBiDashboard(db, { mode: 'YEAR', year, dominio: domId });
      const k = d.kpis || {};
      const rec = roundMoney(k.receita_bruta || 0);
      const cus = roundMoney(Number(k.custo_bom_total || 0) + Number(k.taxas_cartao || 0) + Number(k.comissoes_pagas || 0) + Number(k.despesas_pagas || 0) + Number(k.custos_fixos_periodo || 0));
      const luc = roundMoney(k.lucro_liquido_real || 0);
      domainsBreakdown.push({ dominio: domId, label, pa: Number(k.pa || 0), receita: rec, custos: cus, lucro: luc });
    }
    const totRec = roundMoney(domainsBreakdown.reduce((s, d) => s + d.receita, 0));
    const totCus = roundMoney(domainsBreakdown.reduce((s, d) => s + d.custos, 0));
    const totLuc = roundMoney(domainsBreakdown.reduce((s, d) => s + d.lucro, 0));
    const totPa = domainsBreakdown.reduce((s, d) => s + d.pa, 0);
    domainsBreakdown.push({ dominio: 'ALL', label: 'Combinado (OC + ALI)', pa: totPa, receita: totRec, custos: totCus, lucro: totLuc });
  }

  return {
    operation_mode: settings.operation_mode,
    ano: year,
    dominio,
    anos_disponiveis: anosDisponiveis,
    a_receber: aReceber,
    months,
    quarters,
    semesters,
    annual,
    ranking,
    domains_breakdown: domainsBreakdown
  };
}

module.exports = {
  getBiAnnualSummary
};
