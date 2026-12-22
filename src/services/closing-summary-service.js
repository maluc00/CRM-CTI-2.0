'use strict';

const { roundMoney, formatBrl } = require('../utils/money');
const { queryPaymentBreakdownForRange } = require('../utils/payment-breakdown');
const { getFullSettings } = require('./settings-service');
const {
  pad2,
  addDaysIso,
  getIsoWeekday,
  getLocalTodayIso,
  resolveDomainConfig,
  collectBiPeriodData,
  getBiDashboard
} = require('./bi-analytics-service');
const { getBiAnnualSummary } = require('./bi-annual-summary-service');
const { PdfDocBuilder } = require('./bi-export-service');

const VALID_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAY_NAMES = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTH_NAMES_FULL = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

function formatDateBr(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
}

function formatDateShortBr(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}` : String(iso || '');
}

function resolveClosingBounds(db, query = {}) {
  const today = getLocalTodayIso(db);
  const periodRaw = String(query.period || 'month').toLowerCase();
  const period = ['week', 'fortnight', 'month', 'year'].includes(periodRaw) ? periodRaw : 'month';
  const refInput = String(query.ref || '').trim();
  const refDate = VALID_DATE_RE.test(refInput) ? refInput : today;
  const [ry, rm, rd] = refDate.split('-').map(Number);

  if (period === 'year') {
    const year = Math.max(2000, Math.min(2100, Math.round(Number(query.year || ry)) || ry));
    return {
      period: 'year',
      year,
      ref: `${year}-01-01`,
      start: `${year}-01-01`,
      end: `${year}-12-31`,
      label: `Ano ${year}`,
      prev_ref: `${year - 1}-01-01`,
      next_ref: `${year + 1}-01-01`
    };
  }

  if (period === 'week') {
    const wd = getIsoWeekday(refDate);
    const deltaToMon = wd === 0 ? -6 : 1 - wd;
    const start = addDaysIso(refDate, deltaToMon);
    const end = addDaysIso(start, 6);
    return {
      period: 'week',
      year: Number(start.slice(0, 4)),
      ref: start,
      start,
      end,
      label: `Semana ${formatDateShortBr(start)} a ${formatDateBr(end)}`,
      prev_ref: addDaysIso(start, -7),
      next_ref: addDaysIso(start, 7)
    };
  }

  if (period === 'fortnight') {
    const explicit = Number(query.fortnight || 0);
    const year = Math.max(2000, Math.min(2100, Math.round(Number(query.year || ry)) || ry));
    const month = Math.max(1, Math.min(12, Math.round(Number(query.month || rm)) || rm));
    const q = explicit === 1 || explicit === 2 ? explicit : (rd <= 15 ? 1 : 2);
    const lastDay = new Date(year, month, 0).getDate();
    const start = `${year}-${pad2(month)}-${q === 1 ? '01' : '16'}`;
    const end = `${year}-${pad2(month)}-${q === 1 ? '15' : pad2(lastDay)}`;
    const prevDate = q === 2
      ? `${year}-${pad2(month)}-01`
      : addDaysIso(`${year}-${pad2(month)}-01`, -1);
    const nextDate = q === 1
      ? `${year}-${pad2(month)}-16`
      : addDaysIso(end, 1);
    return {
      period: 'fortnight',
      year,
      month,
      fortnight: q,
      ref: start,
      start,
      end,
      label: `${q}ª Quinzena · ${MONTH_NAMES_FULL[month - 1]}/${year}`,
      prev_ref: prevDate,
      next_ref: nextDate
    };
  }

  const year = Math.max(2000, Math.min(2100, Math.round(Number(query.year || ry)) || ry));
  const month = Math.max(1, Math.min(12, Math.round(Number(query.month || rm)) || rm));
  const lastDay = new Date(year, month, 0).getDate();
  const start = `${year}-${pad2(month)}-01`;
  const end = `${year}-${pad2(month)}-${pad2(lastDay)}`;
  const prevMonthEnd = addDaysIso(start, -1);
  const nextMonthStart = addDaysIso(end, 1);
  return {
    period: 'month',
    year,
    month,
    ref: start,
    start,
    end,
    label: `${MONTH_NAMES_FULL[month - 1]}/${year}`,
    prev_ref: `${prevMonthEnd.slice(0, 7)}-01`,
    next_ref: nextMonthStart
  };
}

function computeClientReturnRate(db, bounds, domCfg) {
  const ph = domCfg.ledgerDomains.map(() => '?').join(', ');
  const activeRows = db.prepare(
    `SELECT DISTINCT o.cliente_id
     FROM ordens_servico o
     JOIN caixa_ledger l ON l.os_id = o.id
     WHERE o.ativo = 1 AND o.cliente_id IS NOT NULL AND o.status != 'CANCELADA'
       AND l.data_competencia BETWEEN ? AND ?
       AND l.dominio IN (${ph})
       AND l.tipo_movimento = 'ENTRADA_OS'`
  ).all(bounds.start, bounds.end, ...domCfg.ledgerDomains);

  const clientIds = activeRows.map((r) => Number(r.cliente_id)).filter(Number.isFinite);
  if (clientIds.length === 0) {
    return { total_clientes: 0, clientes_recorrentes: 0, taxa_retorno_pct: 0 };
  }

  const idPh = clientIds.map(() => '?').join(', ');
  const returningRow = db.prepare(
    `SELECT COUNT(DISTINCT o.cliente_id) AS qtd
     FROM ordens_servico o
     WHERE o.ativo = 1 AND o.status != 'CANCELADA'
       AND o.cliente_id IN (${idPh})
       AND (
         date(o.criado_em) < ?
         OR o.cliente_id IN (
           SELECT cliente_id FROM ordens_servico
           WHERE ativo = 1 AND status != 'CANCELADA' AND cliente_id IN (${idPh})
           GROUP BY cliente_id HAVING COUNT(*) >= 2
         )
       )`
  ).get(...clientIds, bounds.start, ...clientIds);

  const total = clientIds.length;
  const recorrentes = Math.min(total, Number(returningRow?.qtd || 0));
  return {
    total_clientes: total,
    clientes_recorrentes: recorrentes,
    taxa_retorno_pct: roundMoney((recorrentes / total) * 100)
  };
}

function getClosingSummary(db, query = {}) {
  const settings = getFullSettings(db);
  const bounds = resolveClosingBounds(db, query);
  const domReq = String(query.dominio || 'ALL').toUpperCase();
  const domCfg = resolveDomainConfig(settings.operation_mode, domReq);

  const biQuery = bounds.period === 'year'
    ? { mode: 'YEAR', year: bounds.year, dominio: domCfg.filter }
    : { mode: 'CUSTOM', start: bounds.start, end: bounds.end, dominio: domCfg.filter };

  const dash = getBiDashboard(db, biQuery);
  const periodCtx = collectBiPeriodData(db, biQuery);
  const k = dash.kpis || {};

  const faturado = roundMoney(k.receita_bruta || 0);
  const taxasMaquininha = roundMoney(k.taxas_cartao || 0);
  const custos = roundMoney(
    Number(k.custo_bom_total || 0) +
    taxasMaquininha +
    Number(k.comissoes_pagas || 0) +
    Number(k.despesas_pagas || 0) +
    Number(k.custos_fixos_periodo || 0)
  );
  const lucroLiquido = roundMoney(k.lucro_liquido_real || 0);
  const margemPct = faturado > 0 ? roundMoney((lucroLiquido / faturado) * 100) : 0;
  const pa = Math.max(0, Math.round(Number(k.pa || 0)));
  const dt = Math.max(0, Math.round(Number(k.dt || 0)));
  const mediaDiariaEntrada = dt > 0 ? roundMoney(faturado / dt) : 0;
  const mediaDiariaPa = dt > 0 ? roundMoney(pa / dt) : 0;
  const ticketMedio = pa > 0 ? roundMoney(faturado / pa) : 0;

  const abcItems = Array.isArray(dash.abc?.itens) ? dash.abc.itens : [];
  const totalSvcRev = roundMoney(abcItems.reduce((s, it) => s + Math.max(0, Number(it.receita || 0)), 0));
  const rankingServicos = abcItems
    .map((it) => {
      const qnt = Math.round(Number(it.qnt || 0) * 1000) / 1000;
      const valor = roundMoney(it.receita || 0);
      return {
        servico: it.servico,
        dominio: it.dominio || 'OPTICA',
        qnt,
        valor_total: valor,
        ticket_medio: qnt > 0 ? roundMoney(valor / qnt) : 0,
        pct_receita: totalSvcRev > 0 ? roundMoney((Math.max(0, valor) / totalSvcRev) * 100) : 0
      };
    })
    .sort((a, b) => b.valor_total - a.valor_total || b.qnt - a.qnt || a.servico.localeCompare(b.servico))
    .map((it, idx) => ({ rank: idx + 1, ...it }));

  const top3Rev = roundMoney(rankingServicos.slice(0, 3).reduce((s, it) => s + Math.max(0, it.valor_total), 0));
  const concentracaoTop3Pct = totalSvcRev > 0 ? roundMoney((top3Rev / totalSvcRev) * 100) : 0;
  const retorno = computeClientReturnRate(db, bounds, domCfg);

  const dailyBreakdown = (periodCtx.dailyList || [])
    .filter((d) => d.worked || d.receita > 0 || d.pa > 0)
    .map((d) => ({
      data: d.data,
      data_br: formatDateBr(d.data),
      dia_semana: WEEKDAY_NAMES[d.dia_semana] || '',
      pa: Math.round(Number(d.pa || 0)),
      qnt: Math.round(Number(d.qnt || 0)),
      receita: roundMoney(d.receita || 0)
    }))
    .sort((a, b) => a.data.localeCompare(b.data));

  const annualData = bounds.period === 'year'
    ? getBiAnnualSummary(db, { year: bounds.year, dominio: domCfg.filter })
    : null;

  const prevBounds = resolveClosingBounds(db, { period: bounds.period, ref: bounds.prev_ref, year: bounds.period === 'year' ? bounds.year - 1 : undefined });
  const prevBiQuery = bounds.period === 'year'
    ? { mode: 'YEAR', year: prevBounds.year, dominio: domCfg.filter }
    : { mode: 'CUSTOM', start: prevBounds.start, end: prevBounds.end, dominio: domCfg.filter };
  const prevK = getBiDashboard(db, prevBiQuery).kpis || {};
  const prevFaturado = roundMoney(prevK.receita_bruta || 0);
  const prevLucro = roundMoney(prevK.lucro_liquido_real || 0);
  const deltaFaturadoPct = prevFaturado > 0 ? roundMoney(((faturado - prevFaturado) / prevFaturado) * 100) : null;
  const deltaLucroPct = Math.abs(prevLucro) > 0.009 ? roundMoney(((lucroLiquido - prevLucro) / Math.abs(prevLucro)) * 100) : null;
  const meiosPagamento = queryPaymentBreakdownForRange(db, bounds.start, bounds.end, domCfg.ledgerDomains);

  return {
    operation_mode: settings.operation_mode,
    dominio: domCfg.filter,
    anos_disponiveis: dash.anos_disponiveis || [bounds.year],
    periodo: bounds,
    comparativo_anterior: {
      label: prevBounds.label,
      faturado: prevFaturado,
      lucro_liquido: prevLucro,
      delta_faturado_pct: deltaFaturadoPct,
      delta_lucro_pct: deltaLucroPct
    },
    meios_pagamento: meiosPagamento,
    indicadores: {
      faturado,
      custos,
      lucro_liquido: lucroLiquido,
      margem_pct: margemPct,
      pa,
      dt,
      media_diaria_entrada: mediaDiariaEntrada,
      media_diaria_pa: mediaDiariaPa,
      ticket_medio: ticketMedio,
      taxas_maquininha: taxasMaquininha,
      custo_bom: roundMoney(k.custo_bom_total || 0),
      despesas_fixas: roundMoney(k.custos_fixos_periodo || k.despesas_fixas || 0),
      despesas_pagas: roundMoney(k.despesas_pagas || 0),
      comissoes_pagas: roundMoney(k.comissoes_pagas || 0),
      taxa_retorno_clientes_pct: retorno.taxa_retorno_pct,
      clientes_atendidos: retorno.total_clientes,
      clientes_recorrentes: retorno.clientes_recorrentes,
      concentracao_top3_pct: concentracaoTop3Pct
    },
    ranking_servicos: rankingServicos,
    daily_breakdown: dailyBreakdown,
    annual_data: annualData
  };
}

function generateClosingPdfBuffer(db, query = {}) {
  const summary = getClosingSummary(db, query);
  const settings = getFullSettings(db);
  const brandName = settings.brand_name || 'CTI Pro Oficina';
  const brandSlogan = settings.brand_slogan || 'Fechamento & Resumo Operacional';
  const ind = summary.indicadores;
  const pdf = new PdfDocBuilder();
  pdf.newPage();

  pdf.drawText(42, 795, brandName, 'F2', 14.5, '0.08 0.08 0.10');
  pdf.drawText(42, 780, brandSlogan, 'F1', 8.5, '0.42 0.40 0.38');
  pdf.drawText(340, 795, 'Fechamento & Resumo', 'F2', 11, '0.10 0.10 0.12');
  pdf.drawText(340, 780, `${summary.periodo.label} | ${summary.dominio}`, 'F1', 8.2, '0.42 0.40 0.38');
  pdf.drawRule(42, 770, 553, 1.1, '0.35');
  pdf.y = 754;

  pdf.addSectionTitle('1. RESUMO DO PERIODO');
  pdf.addKvPair('Faturado', formatBrl(ind.faturado), 'Total Atend. (PA)', String(ind.pa));
  pdf.addKvPair('Custos Totais', formatBrl(ind.custos), 'Dias Trab. (DT)', String(ind.dt));
  pdf.addKvPair('Sobrou no Bolso', formatBrl(ind.lucro_liquido), 'Margem Liquida', `${ind.margem_pct}%`);
  pdf.addKvPair('Media Diaria (R$)', formatBrl(ind.media_diaria_entrada), 'Media Diaria (PA)', String(ind.media_diaria_pa));
  pdf.addKvPair('Ticket Medio', formatBrl(ind.ticket_medio), 'Taxas Maquininha', formatBrl(ind.taxas_maquininha));
  pdf.addKvPair('Retorno Clientes', `${ind.taxa_retorno_clientes_pct}%`, 'Top 3 Servicos', `${ind.concentracao_top3_pct}%`);

  if (summary.annual_data) {
    const ann = summary.annual_data;
    pdf.addSectionTitle(`2. FECHAMENTO MENSAL (${summary.periodo.year})`);
    pdf.addRowCols([
      { x: 42, text: 'MES', max: 14 }, { x: 132, text: 'DT', max: 5 },
      { x: 168, text: 'PA', max: 6 }, { x: 212, text: 'FATURADO', max: 15 },
      { x: 300, text: 'MEDIA', max: 13 }, { x: 382, text: 'CUSTO', max: 14 },
      { x: 468, text: 'LUCRO', max: 14 }
    ], 'F2', 7.8);
    for (const m of ann.months || []) {
      pdf.addRowCols([
        { x: 42, text: m.nome, max: 14 }, { x: 132, text: String(m.dt), max: 5 },
        { x: 168, text: String(m.pa), max: 6 }, { x: 212, text: formatBrl(m.receita), max: 15 },
        { x: 300, text: formatBrl(m.ticket_medio), max: 13 }, { x: 382, text: formatBrl(m.custos), max: 14 },
        { x: 468, text: formatBrl(m.lucro), max: 14 }
      ], 'F1', 7.8);
    }
    pdf.drawRule(42, pdf.y + 4, 553, 0.7, '0.55');
    pdf.y -= 4;
    pdf.addRowCols([
      { x: 42, text: 'TOTAL ANUAL', max: 14 }, { x: 132, text: String(ann.annual.dt), max: 5 },
      { x: 168, text: String(ann.annual.pa), max: 6 }, { x: 212, text: formatBrl(ann.annual.receita), max: 15 },
      { x: 300, text: formatBrl(ann.annual.ticket_medio), max: 13 }, { x: 382, text: formatBrl(ann.annual.custos), max: 14 },
      { x: 468, text: formatBrl(ann.annual.lucro), max: 14 }
    ], 'F2', 7.8);
  } else if (summary.daily_breakdown.length > 0) {
    pdf.addSectionTitle('2. RESUMO POR DIA');
    pdf.addRowCols([
      { x: 42, text: 'DATA', max: 12 }, { x: 132, text: 'DIA', max: 6 },
      { x: 196, text: 'ATEND. (PA)', max: 10 }, { x: 292, text: 'QNT SERV.', max: 10 },
      { x: 396, text: 'ENTRADA (R$)', max: 16 }
    ], 'F2', 7.8);
    for (const d of summary.daily_breakdown.slice(0, 35)) {
      pdf.addRowCols([
        { x: 42, text: d.data_br, max: 12 }, { x: 132, text: d.dia_semana, max: 6 },
        { x: 196, text: String(d.pa), max: 10 }, { x: 292, text: String(d.qnt), max: 10 },
        { x: 396, text: formatBrl(d.receita), max: 16 }
      ], 'F1', 7.8);
    }
  }

  pdf.addSectionTitle('3. MEIOS DE PAGAMENTO E TAXAS');
  pdf.addRowCols([
    { x: 42, text: 'MODALIDADE', max: 20 }, { x: 186, text: 'QTD', max: 8 },
    { x: 244, text: 'BRUTO', max: 16 }, { x: 344, text: 'TAXAS', max: 14 },
    { x: 444, text: 'LIQUIDO', max: 16 }
  ], 'F2', 7.8);
  const activePay = (summary.meios_pagamento?.list || []).filter((m) => m.bruto > 0 || m.taxas > 0 || m.qtd > 0);
  if (activePay.length === 0) {
    pdf.addLine('Sem recebimentos registrados no periodo.', 'F1', 8.2, 12.5, 44);
  } else {
    for (const m of activePay) {
      pdf.addRowCols([
        { x: 42, text: m.label, max: 20 }, { x: 186, text: String(m.qtd), max: 8 },
        { x: 244, text: formatBrl(m.bruto), max: 16 }, { x: 344, text: formatBrl(m.taxas), max: 14 },
        { x: 444, text: formatBrl(m.liquido), max: 16 }
      ], 'F1', 7.8);
    }
  }

  pdf.addSectionTitle('4. RANKING DE SERVICOS');
  pdf.addRowCols([
    { x: 42, text: '#', max: 4 }, { x: 68, text: 'SERVICO', max: 32 },
    { x: 278, text: 'QTD', max: 8 }, { x: 332, text: 'VALOR TOTAL', max: 15 },
    { x: 424, text: 'MEDIA', max: 13 }, { x: 506, text: '% REC.', max: 8 }
  ], 'F2', 7.8);
  const topSvcs = summary.ranking_servicos.slice(0, 25);
  if (topSvcs.length === 0) {
    pdf.addLine('Sem servicos faturados no periodo selecionado.', 'F1', 8.3, 13, 44);
  } else {
    for (const s of topSvcs) {
      pdf.addRowCols([
        { x: 42, text: String(s.rank), max: 4 },
        { x: 68, text: s.servico, max: 32 },
        { x: 278, text: String(s.qnt), max: 8 },
        { x: 332, text: formatBrl(s.valor_total), max: 15 },
        { x: 424, text: formatBrl(s.ticket_medio), max: 13 },
        { x: 506, text: `${s.pct_receita}%`, max: 8 }
      ], 'F1', 7.8);
    }
  }

  return pdf.buildBuffer(brandName);
}

module.exports = {
  resolveClosingBounds,
  getClosingSummary,
  generateClosingPdfBuffer
};
