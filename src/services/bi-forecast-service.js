'use strict';

const { roundMoney } = require('../utils/money');
const { getFullSettings } = require('./settings-service');
const {
  pad2,
  addDaysIso,
  getIsoWeekday,
  listCalendarDates,
  getLocalTodayIso,
  resolvePeriodBounds,
  resolveDomainConfig,
  collectBiPeriodData
} = require('./bi-analytics-service');

const clamp = (val, min, max) => Math.max(min, Math.min(max, val));

function roundQty(val) {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

function shiftMonthIso(year, month, deltaMonths) {
  const dt = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-01`;
}

function computeSimpleLinearRegression(values) {
  const n = values.length;
  if (n < 3) return { slope: 0, intercept: values[n - 1] || 0, predictedNext: values[n - 1] || 0, trendFactor: 1 };
  const xMean = (n - 1) / 2;
  const yMean = values.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = i - xMean;
    num += dx * (values[i] - yMean);
    den += dx * dx;
  }
  const slope = den > 0 ? num / den : 0;
  const intercept = yMean - slope * xMean;
  const predictedNext = Math.max(0, intercept + slope * n);
  const rawFactor = yMean > 0 ? predictedNext / yMean : 1;
  return {
    slope: roundMoney(slope),
    intercept: roundMoney(intercept),
    predictedNext: roundMoney(predictedNext),
    trendFactor: clamp(rawFactor, 0.75, 1.35)
  };
}

function computeStockRupture(db, domCfg, today) {
  const itemPh = domCfg.itemDomains.map(() => '?').join(', ');
  const items = db.prepare(
    `SELECT id, codigo_sku, tipo, dominio, nome_tecnico, abreviacao_balcao,
            estoque_atual, estoque_minimo, unidade
     FROM catalogo_itens
     WHERE ativo = 1 AND tipo IN ('INSUMO', 'PRODUTO') AND dominio IN (${itemPh})
     ORDER BY nome_tecnico ASC`
  ).all(...domCfg.itemDomains);

  if (items.length === 0) return [];
  const start30 = addDaysIso(today, -30);

  const movRows = db.prepare(
    `SELECT item_id, SUM(ABS(quantidade)) AS total_saida
     FROM estoque_movimentacoes
     WHERE tipo_movimento IN ('BAIXA_BOM', 'VENDA_PDV')
       AND date(criado_em) BETWEEN ? AND ?
     GROUP BY item_id`
  ).all(start30, today);
  const consumed30d = new Map(movRows.map((r) => [Number(r.item_id), Number(r.total_saida || 0)]));

  const pendingBomRows = db.prepare(
    `SELECT b.insumo_id AS item_id, SUM(oi.quantidade * b.quantidade_consumida) AS est_qty
     FROM os_itens oi
     JOIN ordens_servico o ON o.id = oi.os_id
     JOIN ficha_tecnica_bom b ON b.servico_id = oi.item_id AND b.ativo = 1
     WHERE oi.ativo = 1 AND o.ativo = 1 AND o.bom_baixado = 0 AND o.status != 'CANCELADA'
       AND date(o.criado_em) BETWEEN ? AND ?
     GROUP BY b.insumo_id`
  ).all(start30, today);
  for (const r of pendingBomRows) {
    const id = Number(r.item_id);
    consumed30d.set(id, (consumed30d.get(id) || 0) + Number(r.est_qty || 0));
  }

  const rankNivel = { CRITICO: 0, ATENCAO: 1, SEGURO: 2 };
  return items.map((it) => {
    const estAtual = roundQty(it.estoque_atual);
    const estMin = roundQty(it.estoque_minimo);
    const total30 = roundQty(consumed30d.get(Number(it.id)) || 0);
    const consumoDiario = roundQty(total30 / 30);

    let diasRestantes = null;
    let dataRuptura = null;
    let nivel = 'SEGURO';

    if (estAtual <= 0) {
      diasRestantes = 0;
      dataRuptura = today;
      nivel = 'CRITICO';
    } else if (consumoDiario > 0) {
      diasRestantes = Math.max(0, Math.floor(estAtual / consumoDiario));
      dataRuptura = addDaysIso(today, Math.min(3650, diasRestantes));
      nivel = diasRestantes <= 7 ? 'CRITICO' : (diasRestantes <= 21 ? 'ATENCAO' : 'SEGURO');
    } else if (estAtual <= estMin) {
      nivel = 'ATENCAO';
    }

    return {
      item_id: Number(it.id),
      codigo_sku: it.codigo_sku,
      tipo: it.tipo,
      dominio: it.dominio,
      nome: it.abreviacao_balcao || it.nome_tecnico,
      nome_tecnico: it.nome_tecnico,
      estoque_atual: estAtual,
      estoque_minimo: estMin,
      unidade: it.unidade || 'UN',
      consumo_diario: consumoDiario,
      dias_restantes: diasRestantes,
      data_estimada_ruptura: dataRuptura,
      nivel
    };
  }).sort((a, b) => {
    if (rankNivel[a.nivel] !== rankNivel[b.nivel]) return rankNivel[a.nivel] - rankNivel[b.nivel];
    const da = a.dias_restantes === null ? 999999 : a.dias_restantes;
    const dbv = b.dias_restantes === null ? 999999 : b.dias_restantes;
    if (da !== dbv) return da - dbv;
    return (a.estoque_atual - a.estoque_minimo) - (b.estoque_atual - b.estoque_minimo);
  });
}

function computePredictiveForecast(db, query = {}) {
  const settings = getFullSettings(db);
  const today = getLocalTodayIso(db);
  const targetBounds = resolvePeriodBounds(db, { ...query, mode: 'MONTH' });
  const domCfg = resolveDomainConfig(settings.operation_mode, query.dominio);

  const refDate = today < targetBounds.start
    ? addDaysIso(targetBounds.start, -1)
    : (today > targetBounds.end ? targetBounds.end : today);

  const lookbackStart = shiftMonthIso(targetBounds.year, targetBounds.month, -11);
  const historyEnd = refDate >= lookbackStart ? refDate : targetBounds.end;
  const historyCtx = collectBiPeriodData(db, {
    mode: 'CUSTOM',
    start: lookbackStart,
    end: historyEnd,
    dominio: query.dominio
  });

  const workedDays = historyCtx.dailyList.filter((d) => d.worked && d.receita > 0 && d.data <= refDate);
  const realDays = workedDays.filter((d) => d.syntheticDt === undefined);
  const recentWindow = realDays.slice(-14);

  const globalDailyAvg = realDays.length > 0
    ? realDays.reduce((s, d) => s + d.receita, 0) / realDays.length
    : (historyCtx.totals.dt > 0 ? historyCtx.totals.receita_bruta / historyCtx.totals.dt : 0);

  const movingAvgDaily = recentWindow.length > 0
    ? recentWindow.reduce((s, d) => s + d.receita, 0) / recentWindow.length
    : globalDailyAvg;
  const movingAvgPa = recentWindow.length > 0
    ? recentWindow.reduce((s, d) => s + d.pa, 0) / recentWindow.length
    : (historyCtx.totals.dt > 0 ? historyCtx.totals.pa / historyCtx.totals.dt : 0);

  const wdMap = new Map();
  for (let wd = 0; wd <= 6; wd += 1) wdMap.set(wd, { sum: 0, count: 0 });
  for (const d of realDays) {
    const bucket = wdMap.get(d.dia_semana);
    if (bucket) { bucket.sum += d.receita; bucket.count += 1; }
  }
  const seasonality = {};
  const sundayWorked = (wdMap.get(0)?.count || 0) > 0;
  for (let wd = 0; wd <= 6; wd += 1) {
    const b = wdMap.get(wd);
    if (wd === 0 && !sundayWorked) seasonality[wd] = 0;
    else if (globalDailyAvg > 0 && b.count > 0) seasonality[wd] = clamp((b.sum / b.count) / globalDailyAvg, 0.5, 1.8);
    else seasonality[wd] = 1;
  }

  const monthBuckets = new Map();
  for (const d of workedDays) {
    const ym = d.data.slice(0, 7);
    monthBuckets.set(ym, roundMoney((monthBuckets.get(ym) || 0) + d.receita));
  }
  const monthlySeries = Array.from(monthBuckets.entries()).sort((a, b) => a[0].localeCompare(b[0])).map((e) => e[1]);
  const trendInput = monthlySeries.length >= 3 ? monthlySeries : recentWindow.map((d) => d.receita);
  const regression = computeSimpleLinearRegression(trendInput);
  const baseDailyForecast = Math.max(0, roundMoney(movingAvgDaily * regression.trendFactor));

  const allMonthDates = listCalendarDates(targetBounds.start, targetBounds.end, 35);
  let receitaAtualMes = 0; let paAtualMes = 0; let diasDecorridos = 0; let diasRestantes = 0;
  let remainingWorkDays = 0; let remainingRealista = 0; let cumReal = 0; let cumProj = 0;

  const serieDiaria = allMonthDates.map((d, idx) => {
    const dayObj = historyCtx.dailyMap.get(d);
    const dayRec = roundMoney((dayObj && dayObj.receita) || 0);
    const dayPa = Number((dayObj && dayObj.pa) || 0);
    const wd = getIsoWeekday(d);
    if (d <= refDate) {
      diasDecorridos += 1;
      receitaAtualMes = roundMoney(receitaAtualMes + dayRec);
      paAtualMes += dayPa;
      cumReal = roundMoney(cumReal + dayRec);
      cumProj = cumReal;
      return { dia: d, dia_num: idx + 1, realizado: cumReal, projetado_realista: d === refDate ? cumReal : null };
    }
    diasRestantes += 1;
    const isWorking = wd !== 0 || sundayWorked;
    if (isWorking) remainingWorkDays += 1;
    const dayProj = isWorking ? Math.max(0, roundMoney(baseDailyForecast * (seasonality[wd] || 1))) : 0;
    remainingRealista = roundMoney(remainingRealista + dayProj);
    cumProj = roundMoney(cumProj + dayProj);
    return { dia: d, dia_num: idx + 1, realizado: null, projetado_realista: cumProj };
  });

  const metaMes = Math.max(0, roundMoney(Number((settings.monthly_goals && settings.monthly_goals.faturamento_meta) || 18000)));
  const ticketMedioRef = historyCtx.totals.ticket_medio_pa > 0
    ? historyCtx.totals.ticket_medio_pa
    : (paAtualMes > 0 ? roundMoney(receitaAtualMes / paAtualMes) : 0);

  const buildScenario = (mult, label) => {
    const addRec = roundMoney(remainingRealista * mult);
    const recProj = Math.max(0, roundMoney(receitaAtualMes + addRec));
    const estPaAdd = ticketMedioRef > 0
      ? Math.round(addRec / ticketMedioRef)
      : Math.round(remainingWorkDays * movingAvgPa * mult);
    const paProj = Math.max(paAtualMes, paAtualMes + Math.max(0, estPaAdd));
    const varMeta = metaMes > 0 ? roundMoney(((recProj - metaMes) / metaMes) * 100) : 0;
    return { label, receita_projetada: recProj, pa_projetado: paProj, variacao_vs_meta: varMeta };
  };

  return {
    periodo: targetBounds,
    meta_mes: metaMes,
    receita_atual_mes: receitaAtualMes,
    pa_atual_mes: paAtualMes,
    dias_decorridos: diasDecorridos,
    dias_restantes: diasRestantes,
    dias_uteis_restantes: remainingWorkDays,
    tendencia_slope: regression.slope,
    tendencia_fator: roundMoney(regression.trendFactor),
    cenarios: {
      conservador: buildScenario(0.8, 'Conservador'),
      realista: buildScenario(1.0, 'Realista'),
      otimista: buildScenario(1.2, 'Otimista')
    },
    serie_diaria: serieDiaria,
    ruptura_insumos: computeStockRupture(db, domCfg, today)
  };
}

module.exports = {
  computePredictiveForecast,
  computeStockRupture
};
