'use strict';

const { roundMoney, formatBrl } = require('../utils/money');
const { cleanDisplayText, canonicalKey, preferAccentedLabel } = require('../utils/text-canonical');
const { ValidationError, getFullSettings } = require('./settings-service');
const {
  pad2,
  getLocalTodayIso,
  addDaysIso,
  getIsoWeekday,
  listCalendarDates,
  countWorkingDaysBetween,
  computeMedian,
  resolvePeriodBounds,
  getPeriodMonthsFactor,
  resolveDomainConfig,
  updateBiGoals
} = require('./bi-period-service');

const CUTLERY_HINT_RE = /\b(ALICATE|TESOURA|FACA|LAMINA|CUTELARIA|AFIACAO)\b/;
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const WEEKDAY_LABELS = { 0: 'Dom', 1: 'Seg', 2: 'Ter', 3: 'Qua', 4: 'Qui', 5: 'Sex', 6: 'Sab' };

const normalizeServiceKey = (raw) => canonicalKey(raw).toUpperCase();
const parseJsonSafe = (raw, fb) => { try { return JSON.parse(raw); } catch (_e) { return fb; } };
const pctDiff = (curr, base) => (base > 0 ? roundMoney(((curr - base) / base) * 100) : (curr > 0 ? 100 : 0));
const priceSamples = (unitP, q) => (unitP > 0 ? Array(Math.min(50, Math.max(1, Math.round(q)))).fill(unitP) : []);

function isServiceAllowed(serviceName, domainValue, domCfg) {
  const dom = String(domainValue || 'OPTICA').toUpperCase();
  const isCut = CUTLERY_HINT_RE.test(normalizeServiceKey(serviceName));
  if (domCfg.blockedCutlery && (dom === 'CUTELARIA' || (dom === 'GERAL' && isCut))) return false;
  if (domCfg.blockedOptical && (dom === 'OPTICA' || (dom === 'GERAL' && !isCut))) return false;
  return true;
}

function loadCatalogLookup(db) {
  const items = db.prepare('SELECT id, codigo_sku, tipo, dominio, nome_tecnico, abreviacao_balcao, ROUND(preco_venda, 2) AS preco_venda, ROUND(custo_medio_ponderado, 2) AS custo_medio_ponderado FROM catalogo_itens WHERE ativo = 1').all();
  const bomRows = db.prepare('SELECT b.servico_id, ROUND(SUM(b.quantidade_consumida * i.custo_medio_ponderado), 4) AS bom_cost FROM ficha_tecnica_bom b JOIN catalogo_itens i ON i.id = b.insumo_id WHERE b.ativo = 1 AND i.ativo = 1 GROUP BY b.servico_id').all();
  const bomCostById = new Map(bomRows.map((r) => [Number(r.servico_id), roundMoney(r.bom_cost || 0)]));
  const exactMap = new Map();
  const searchable = [];
  for (const it of items) {
    const bomCost = bomCostById.get(Number(it.id)) || 0;
    const cmp = roundMoney(it.custo_medio_ponderado || 0);
    const enriched = { ...it, bomCost, cmp, effectiveCost: cmp > 0 ? cmp : bomCost };
    if (it.tipo === 'INSUMO') continue;
    for (const rawKey of [it.codigo_sku, it.abreviacao_balcao, it.nome_tecnico]) {
      const k = normalizeServiceKey(rawKey);
      if (k && !exactMap.has(k)) exactMap.set(k, enriched);
    }
    searchable.push({ item: enriched, abrev: normalizeServiceKey(it.abreviacao_balcao), nome: normalizeServiceKey(it.nome_tecnico) });
  }
  return { exactMap, searchable, bomCostById };
}

function matchCatalogItem(rawName, catalog) {
  const key = normalizeServiceKey(rawName);
  if (!key) return null;
  if (catalog.exactMap.has(key)) return catalog.exactMap.get(key);
  const re = new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
  let best = null;
  for (const e of catalog.searchable) {
    if (re.test(e.abrev) || re.test(e.nome) || (e.abrev.length >= 4 && key.startsWith(e.abrev))) {
      if (!best || (e.item.tipo === 'SERVICO' && best.item.tipo !== 'SERVICO')) best = e;
    }
  }
  return best ? best.item : null;
}

function parsePdvParts(desc) {
  const clean = String(desc || '').replace(/^Venda PDV\s*(?:\([^)]*\))?:\s*/i, '').replace(/\s*\[Rec:[^\]]+\]$/i, '').trim();
  if (!clean) return [{ name: 'VENDA PDV', qty: 1 }];
  return clean.split(/[,+]/).map((part) => {
    const m = part.trim().match(/^([0-9]+(?:\.[0-9]+)?)\s*x\s+(.+)$/i);
    return m ? { name: m[2].trim(), qty: Math.max(0.001, Number(m[1])) } : { name: part.trim() || 'VENDA PDV', qty: 1 };
  });
}

function createPeriodAccumulator() {
  const dailyMap = new Map();
  const serviceMap = new Map();
  const ensureDay = (d) => {
    if (!dailyMap.has(d)) dailyMap.set(d, { data: d, dia_semana: getIsoWeekday(d), receita: 0, receita_liquida: 0, taxas: 0, pa: 0, qnt: 0, worked: false });
    return dailyMap.get(d);
  };
  const addService = (rawName, dominio, { qnt = 0, receita = 0, custoBom = 0, precos = [], min = null, max = null }) => {
    const cleanLabel = cleanDisplayText(rawName) || 'SERVICO GERAL';
    const key = normalizeServiceKey(cleanLabel) || 'SERVICO GERAL';
    if (!serviceMap.has(key)) serviceMap.set(key, { servico: cleanLabel, dominio: dominio || 'OPTICA', qnt: 0, receita: 0, custo_bom: 0, precos_amostra: [], min: null, max: null });
    const entry = serviceMap.get(key);
    entry.servico = preferAccentedLabel(entry.servico, cleanLabel);
    entry.qnt = Math.round((entry.qnt + qnt) * 1000) / 1000;
    entry.receita = roundMoney(entry.receita + receita);
    entry.custo_bom = roundMoney(entry.custo_bom + custoBom);
    for (const p of precos) {
      const val = roundMoney(Number(p || 0));
      if (val > 0) {
        if (entry.precos_amostra.length < 2000) entry.precos_amostra.push(val);
        entry.min = entry.min === null ? val : Math.min(entry.min, val);
        entry.max = entry.max === null ? val : Math.max(entry.max, val);
      }
    }
    if (min !== null) entry.min = entry.min === null ? roundMoney(min) : Math.min(entry.min, roundMoney(min));
    if (max !== null) entry.max = entry.max === null ? roundMoney(max) : Math.max(entry.max, roundMoney(max));
  };
  return { dailyMap, serviceMap, ensureDay, addService };
}

function mergeLiveLedgerData(db, bounds, domCfg, catalog, acc) {
  const ph = domCfg.ledgerDomains.map(() => '?').join(', ');
  const ledgerRows = db.prepare(
    `SELECT l.*, orig.tipo_movimento AS origem_tipo, o.status AS os_status
     FROM caixa_ledger l LEFT JOIN caixa_ledger orig ON orig.id = l.ledger_origem_estorno_id
     LEFT JOIN ordens_servico o ON o.id = l.os_id
     WHERE l.data_competencia BETWEEN ? AND ? AND l.dominio IN (${ph}) ORDER BY l.data_competencia ASC, l.id ASC`
  ).all(bounds.start, bounds.end, ...domCfg.ledgerDomains);

  const reversedSet = new Set(ledgerRows.filter((r) => r.ledger_origem_estorno_id).map((r) => Number(r.ledger_origem_estorno_id)));
  const liveDaysSet = new Set();
  const osPaidMap = new Map();
  const osDateRow = new Map();
  const pdvGroups = new Map();
  const countedOs = new Set();
  let bruto = 0; let liquido = 0; let taxas = 0; let despesas = 0; let comissoes = 0; let entregaTaxas = 0;

  for (const r of ledgerRows) {
    const eff = r.tipo_movimento === 'ESTORNO' ? r.origem_tipo : r.tipo_movimento;
    const vBruto = roundMoney(r.valor_bruto || 0); const vTaxa = roundMoney(r.taxa_aplicada || 0); const vLiq = roundMoney(r.valor_liquido || 0);
    if ((eff === 'ENTRADA_OS' || eff === 'VENDA_PDV') && domCfg.revenueDomains.includes(r.dominio)) {
      if (eff === 'ENTRADA_OS' && r.os_id && r.os_status !== 'ENTREGUE') continue;
      liveDaysSet.add(r.data_competencia);
      const day = acc.ensureDay(r.data_competencia);
      day.worked = true;
      bruto = roundMoney(bruto + vBruto);
      liquido = roundMoney(liquido + vLiq);
      taxas = roundMoney(taxas + vTaxa);
      if (r.categoria_dre === 'TAXA_ENTREGA') entregaTaxas = roundMoney(entregaTaxas + vBruto);
      day.receita = roundMoney(day.receita + vBruto);
      day.receita_liquida = roundMoney(day.receita_liquida + vLiq);
      if (r.tipo_movimento !== 'ESTORNO' && !reversedSet.has(Number(r.id))) {
        if (r.os_id && r.os_status !== 'CANCELADA') {
          const osId = Number(r.os_id);
          if (!countedOs.has(osId)) { countedOs.add(osId); day.pa += 1; osDateRow.set(osId, r.data_competencia); }
          if (r.categoria_dre !== 'TAXA_ENTREGA') osPaidMap.set(osId, roundMoney((osPaidMap.get(osId) || 0) + vBruto));
        } else if (r.tipo_movimento === 'VENDA_PDV') {
          const key = `${r.data_competencia}|${String(r.criado_em || '').slice(0, 19)}|${r.descricao}`;
          if (!pdvGroups.has(key)) { day.pa += 1; pdvGroups.set(key, { data: r.data_competencia, dominio: r.dominio, descricao: r.descricao, valor: 0 }); }
          pdvGroups.get(key).valor = roundMoney(pdvGroups.get(key).valor + vBruto);
        }
      }
    } else if (eff === 'DESPESA_FIXA') despesas = roundMoney(despesas + vBruto);
    else if (eff === 'COMISSAO_PARCEIRO') comissoes = roundMoney(comissoes + vBruto);
  }

  if (osPaidMap.size > 0) {
    const osIds = Array.from(osPaidMap.keys());
    const itemRows = db.prepare(
      `SELECT oi.*, o.dominio AS os_dom, ROUND(o.valor_total, 2) AS os_total, c.abreviacao_balcao AS cat_abrev, c.custo_medio_ponderado AS cat_cmp
       FROM os_itens oi JOIN ordens_servico o ON o.id = oi.os_id LEFT JOIN catalogo_itens c ON c.id = oi.item_id
       WHERE oi.os_id IN (${osIds.map(() => '?').join(', ')}) AND oi.ativo = 1`
    ).all(...osIds);
    const byOs = new Map();
    for (const row of itemRows) {
      if (!byOs.has(row.os_id)) byOs.set(row.os_id, []);
      byOs.get(row.os_id).push(row);
    }
    for (const [osId, paid] of osPaidMap.entries()) {
      const lines = byOs.get(osId) || [];
      const osDay = acc.ensureDay(osDateRow.get(osId) || bounds.start);
      const itemsSum = roundMoney(lines.reduce((s, l) => s + Number(l.valor_total || 0), 0));
      for (const line of lines) {
        const q = Number(line.quantidade || 1);
        osDay.qnt += Math.max(1, Math.round(q));
        const recLine = roundMoney(paid * (itemsSum > 0 ? Number(line.valor_total || 0) / itemsSum : 1 / Math.max(1, lines.length)));
        const payRatio = Number(line.os_total || 0) > 0 ? Math.min(1, paid / Number(line.os_total)) : 1;
        const unitCost = Number(line.custo_unitario_snapshot || 0) > 0 ? Number(line.custo_unitario_snapshot) : (catalog.bomCostById.get(Number(line.item_id)) || Number(line.cat_cmp || 0));
        const svcName = (line.cat_abrev || line.descricao || 'SERVICO').replace(/\s*\(\d+\/\d+\)$/, '');
        acc.addService(svcName, line.os_dom || line.dominio, { qnt: q, receita: recLine, custoBom: roundMoney(unitCost * q * payRatio), precos: priceSamples(roundMoney(Number(line.valor_unitario || 0)), q) });
      }
    }
  }

  for (const pdv of pdvGroups.values()) {
    const day = acc.ensureDay(pdv.data);
    const resolved = parsePdvParts(pdv.descricao).map((pt) => {
      const cat = matchCatalogItem(pt.name, catalog);
      return { pt, cat, ref: cat && cat.preco_venda > 0 ? cat.preco_venda * pt.qty : pt.qty };
    });
    const sumRef = resolved.reduce((s, r) => s + r.ref, 0);
    for (const r of resolved) {
      day.qnt += Math.max(1, Math.round(r.pt.qty));
      const rec = roundMoney(pdv.valor * (sumRef > 0 ? r.ref / sumRef : 1 / resolved.length));
      const unitP = r.pt.qty > 0 ? roundMoney(rec / r.pt.qty) : rec;
      acc.addService(r.cat ? r.cat.abreviacao_balcao : r.pt.name, pdv.dominio, { qnt: r.pt.qty, receita: rec, custoBom: roundMoney((r.cat ? r.cat.effectiveCost : 0) * r.pt.qty), precos: priceSamples(unitP, r.pt.qty) });
    }
  }

  for (const s of db.prepare('SELECT date(aberto_em) AS d FROM caixa_sessoes WHERE date(aberto_em) BETWEEN ? AND ?').all(bounds.start, bounds.end)) {
    if (s.d) acc.ensureDay(s.d).worked = true;
  }
  return { liveDaysSet, bruto, liquido, taxas, despesas, comissoes, entregaTaxas };
}

function mergeLegacyServices(servicosObj, dominio, domCfg, catalog, ratio, acc) {
  if (ratio <= 0 || !servicosObj || typeof servicosObj !== 'object') return;
  for (const [svcRaw, info] of Object.entries(servicosObj)) {
    if (!isServiceAllowed(svcRaw, dominio, domCfg)) continue;
    const q = Math.max(0, Math.round(Number(info.qnt || 0) * ratio));
    const rec = roundMoney(Number(info.receita || 0) * ratio);
    if (q <= 0 && rec <= 0) continue;
    const cat = matchCatalogItem(svcRaw, catalog);
    const samples = Array.isArray(info.precos_amostra) && info.precos_amostra.length > 0 ? info.precos_amostra : (q > 0 ? [roundMoney(rec / q)] : []);
    acc.addService(svcRaw, dominio, { qnt: q, receita: rec, custoBom: cat ? roundMoney(cat.effectiveCost * q) : 0, precos: samples, min: info.min ?? null, max: info.max ?? null });
  }
}

function mergeLegacyHistoryData(db, bounds, domCfg, catalog, liveDaysSet, acc) {
  const [sy, sm] = bounds.start.split('-').map(Number);
  const [ey, em] = bounds.end.split('-').map(Number);
  const legPh = domCfg.legacyDomains.map(() => '?').join(', ');
  const legacyRows = db.prepare(
    `SELECT * FROM historico_consolidado_legado WHERE ativo = 1 AND dominio IN (${legPh}) AND (ano * 100 + mes) BETWEEN ? AND ? ORDER BY ano ASC, mes ASC`
  ).all(...domCfg.legacyDomains, sy * 100 + sm, ey * 100 + em);

  let bruto = 0; let liquido = 0; let despesas = 0;
  for (const row of legacyRows) {
    const bd = parseJsonSafe(row.breakdown_servicos_json, {});
    const dias = Array.isArray(bd.dias) ? bd.dias : [];
    const liqRatio = row.receita_bruta > 0 && row.receita_liquida > 0 ? row.receita_liquida / row.receita_bruta : 1;

    if (dias.length > 0) {
      let allVal = 0; let keptVal = 0; let keptDias = 0;
      for (const d of dias) {
        const val = roundMoney(d.valor || 0);
        allVal = roundMoney(allVal + val);
        if (d.data >= bounds.start && d.data <= bounds.end && !liveDaysSet.has(d.data)) {
          keptDias += 1; keptVal = roundMoney(keptVal + val);
          const day = acc.ensureDay(d.data);
          day.receita = roundMoney(day.receita + val);
          day.receita_liquida = roundMoney(day.receita_liquida + val * liqRatio);
          day.pa += Number(d.pa || 0); day.qnt += Number(d.qnt || 0);
          if (val > 0 || Number(d.pa || 0) > 0) day.worked = true;
        }
      }
      const fullKept = keptDias === dias.length;
      const monthRec = fullKept && Number(row.receita_bruta || 0) > 0 ? roundMoney(row.receita_bruta) : keptVal;
      const ratio = allVal > 0 ? keptVal / allVal : (fullKept ? 1 : 0);
      bruto = roundMoney(bruto + monthRec);
      liquido = roundMoney(liquido + monthRec * liqRatio);
      despesas = roundMoney(despesas + roundMoney(Number(row.despesas_totais || 0) * ratio));
      mergeLegacyServices(bd.servicos, row.dominio, domCfg, catalog, ratio, acc);
    } else {
      const mStart = `${row.ano}-${pad2(row.mes)}-01`;
      if (!liveDaysSet.has(mStart) && mStart >= bounds.start && mStart <= bounds.end) {
        const rec = roundMoney(row.receita_bruta || 0);
        const liq = roundMoney(row.receita_liquida > 0 ? row.receita_liquida : rec);
        bruto = roundMoney(bruto + rec); liquido = roundMoney(liquido + liq);
        despesas = roundMoney(despesas + roundMoney(row.despesas_totais || 0));
        const day = acc.ensureDay(mStart);
        day.receita = roundMoney(day.receita + rec); day.receita_liquida = roundMoney(day.receita_liquida + liq);
        day.pa += Number(row.pessoas_atendidas_pa || 0); day.qnt += Number(row.quantidade_servicos_qnt || 0);
        day.worked = rec > 0 || Number(row.pessoas_atendidas_pa || 0) > 0;
        day.syntheticDt = Math.max(0, Number(bd.dias_trabalhados_dt || (day.worked ? 1 : 0)));
        mergeLegacyServices(bd.servicos, row.dominio, domCfg, catalog, 1, acc);
      }
    }
  }
  return { bruto, liquido, despesas };
}

function collectBiPeriodData(db, query = {}) {
  const settings = getFullSettings(db);
  const bounds = resolvePeriodBounds(db, query);
  const domCfg = resolveDomainConfig(settings.operation_mode, query.dominio);
  const catalog = loadCatalogLookup(db);
  const acc = createPeriodAccumulator();

  const live = mergeLiveLedgerData(db, bounds, domCfg, catalog, acc);
  const leg = mergeLegacyHistoryData(db, bounds, domCfg, catalog, live.liveDaysSet, acc);

  const reworkRow = db.prepare(
    `SELECT COUNT(*) AS cnt, COALESCE(SUM(custo_nao_qualidade), 0) AS custo
     FROM ordens_servico
     WHERE ativo = 1 AND eh_garantia = 1 AND status != 'CANCELADA'
       AND date(criado_em) BETWEEN ? AND ?`
  ).get(bounds.start, bounds.end);

  const dailyList = Array.from(acc.dailyMap.values()).sort((a, b) => a.data.localeCompare(b.data));
  const serviceList = Array.from(acc.serviceMap.values());
  const dt = dailyList.reduce((s, d) => s + (d.syntheticDt !== undefined ? d.syntheticDt : (d.worked ? 1 : 0)), 0);
  const pa = dailyList.reduce((s, d) => s + d.pa, 0);
  const qntFromSvcs = Math.round(serviceList.reduce((s, x) => s + x.qnt, 0));
  const qntFromDays = dailyList.reduce((s, d) => s + d.qnt, 0);
  const qntServicos = serviceList.length > 0 ? qntFromSvcs : qntFromDays;
  const custoBomTotal = roundMoney(serviceList.reduce((s, x) => s + x.custo_bom, 0));
  const custoNaoQualidade = roundMoney(reworkRow?.custo || 0);

  const receitaBruta = roundMoney(live.bruto + leg.bruto);
  const receitaLiquida = roundMoney(live.liquido + leg.liquido);
  const despesasFixas = roundMoney(live.despesas + leg.despesas);
  const lucroLiquidoReal = roundMoney(receitaLiquida - custoBomTotal - despesasFixas - live.comissoes - custoNaoQualidade);

  const yearsSet = new Set([Number(getLocalTodayIso(db).slice(0, 4))]);
  for (const r of db.prepare('SELECT DISTINCT CAST(substr(data_competencia, 1, 4) AS INTEGER) AS y FROM caixa_ledger').all()) if (r.y) yearsSet.add(Number(r.y));
  for (const r of db.prepare('SELECT DISTINCT ano AS y FROM historico_consolidado_legado WHERE ativo = 1').all()) if (r.y) yearsSet.add(Number(r.y));

  return {
    settings, bounds, domCfg, monthsFactor: getPeriodMonthsFactor(bounds),
    dailyMap: acc.dailyMap, dailyList, serviceList, anosDisponiveis: Array.from(yearsSet).sort((a, b) => b - a),
    totals: {
      receita_bruta: receitaBruta, receita_liquida: receitaLiquida, taxas_cartao: roundMoney(live.taxas),
      taxa_entrega_repasse: roundMoney(live.entregaTaxas), despesas_fixas: despesasFixas,
      comissoes_pagas: roundMoney(live.comissoes), custo_bom_total: custoBomTotal,
      retrabalho_qtd: Number(reworkRow?.cnt || 0), custo_nao_qualidade: custoNaoQualidade,
      lucro_liquido_real: lucroLiquidoReal, pa, qnt_servicos: qntServicos, dt,
      tmd: dt > 0 ? roundMoney(receitaBruta / dt) : 0,
      ticket_medio_pa: pa > 0 ? roundMoney(receitaBruta / pa) : 0,
      media_por_servico: qntServicos > 0 ? roundMoney(receitaBruta / qntServicos) : 0
    }
  };
}

function buildAbcFromServiceList(serviceList, metricInput) {
  const metric = String(metricInput || 'RECEITA').toUpperCase() === 'LUCRO_LIQUIDO' ? 'LUCRO_LIQUIDO' : 'RECEITA';
  const prepared = serviceList.map((s) => {
    const lucro = roundMoney(s.receita - s.custo_bom);
    return { servico: s.servico, dominio: s.dominio, qnt: s.qnt, receita: s.receita, custo_bom: s.custo_bom, lucro_liquido: lucro, valor_metrica: metric === 'LUCRO_LIQUIDO' ? lucro : s.receita };
  }).sort((a, b) => b.valor_metrica - a.valor_metrica || b.receita - a.receita || a.servico.localeCompare(b.servico));

  const totalPos = roundMoney(prepared.reduce((s, it) => s + Math.max(0, it.valor_metrica), 0));
  const totalValor = roundMoney(prepared.reduce((s, it) => s + it.valor_metrica, 0));
  const mk = () => ({ itens_count: 0, qnt: 0, receita: 0, lucro_liquido: 0, valor_metrica: 0, pct_participacao: 0 });
  const resumoClasses = { A: mk(), B: mk(), C: mk() };

  let accPct = 0;
  const itens = prepared.map((it, idx) => {
    const pctInd = totalPos > 0 ? roundMoney((Math.max(0, it.valor_metrica) / totalPos) * 100) : 0;
    accPct = idx === prepared.length - 1 && totalPos > 0 ? 100 : roundMoney(Math.min(100, accPct + pctInd));
    const classe = idx === 0 || (totalPos > 0 && accPct <= 70) ? 'A' : (totalPos > 0 && accPct <= 90 ? 'B' : 'C');
    const b = resumoClasses[classe];
    b.itens_count += 1; b.qnt = Math.round((b.qnt + it.qnt) * 1000) / 1000;
    b.receita = roundMoney(b.receita + it.receita); b.lucro_liquido = roundMoney(b.lucro_liquido + it.lucro_liquido);
    b.valor_metrica = roundMoney(b.valor_metrica + it.valor_metrica); b.pct_participacao = roundMoney(b.pct_participacao + pctInd);
    return { ...it, classe, pct_individual: pctInd, pct_acumulado: accPct };
  });
  return { metric, total_valor: totalValor, resumo_classes: resumoClasses, itens };
}

function buildGoalsAndBreakEven(db, ctx) {
  const { settings, bounds, monthsFactor, dailyMap, totals } = ctx;
  const goals = settings.monthly_goals || {};
  const custosFixosMes = roundMoney(Object.values(settings.fixed_costs || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0));
  const faturamentoMetaMes = Math.max(0, roundMoney(Number(goals.faturamento_meta || 18000)));
  const horasJornadaDia = Math.max(1, Math.min(24, Number(goals.horas_jornada_dia || 8)));
  const periodFixed = roundMoney(custosFixosMes * monthsFactor);
  const faturamentoMeta = roundMoney(faturamentoMetaMes * monthsFactor);
  const metaDiaria = Number(goals.meta_diaria || 0) > 0 ? roundMoney(Number(goals.meta_diaria)) : roundMoney(faturamentoMeta / Math.max(1, countWorkingDaysBetween(bounds.start, bounds.end)));

  const recBruta = totals.receita_bruta;
  const margemContrib = roundMoney(totals.receita_liquida - totals.custo_bom_total - totals.comissoes_pagas);
  const pontoEquilibrio = roundMoney(periodFixed / (recBruta > 0 && margemContrib > 0 ? margemContrib / recBruta : 1));
  const calDates = listCalendarDates(bounds.start, bounds.end, 400);
  const targetDates = calDates.length < 400 ? calDates : ctx.dailyList.map((d) => d.data);
  const metaPerDay = targetDates.length > 0 ? faturamentoMeta / targetDates.length : faturamentoMeta;
  let acumulado = 0; let diaEquilibrio = null;
  const curvaDiaria = targetDates.map((d, idx) => {
    const recDia = roundMoney((dailyMap.get(d) && dailyMap.get(d).receita) || 0);
    acumulado = roundMoney(acumulado + recDia);
    if (!diaEquilibrio && pontoEquilibrio > 0 && acumulado >= pontoEquilibrio) diaEquilibrio = d;
    return { data: d, receita_dia: recDia, acumulado, meta_acumulada: roundMoney(metaPerDay * (idx + 1)) };
  });

  const today = getLocalTodayIso(db);
  const diasUteisRestantes = today < bounds.start ? countWorkingDaysBetween(bounds.start, bounds.end) : (today <= bounds.end ? countWorkingDaysBetween(addDaysIso(today, 1), bounds.end) : 0);
  const faltaMeta = roundMoney(Math.max(0, faturamentoMeta - recBruta));
  const atingMetaPct = faturamentoMeta > 0 ? roundMoney((recBruta / faturamentoMeta) * 100) : 0;
  const atingEqPct = pontoEquilibrio > 0 ? roundMoney((recBruta / pontoEquilibrio) * 100) : (recBruta > 0 ? 100 : 0);
  const custosFixosPagos = pontoEquilibrio > 0 ? recBruta >= pontoEquilibrio : recBruta > 0;
  const diaMesEq = diaEquilibrio ? Number(diaEquilibrio.slice(8, 10)) : null;
  const atingEqFmt = String(atingEqPct.toFixed(1)).replace('.', ',');
  const mensagem = custosFixosPagos && diaEquilibrio
    ? `Custos fixos de ${formatBrl(periodFixed)} pagos no dia ${diaMesEq} (${diaEquilibrio}). Toda receita extra vira margem livre.`
    : (recBruta > 0 ? `${atingEqFmt}% do equilíbrio atingido. Faltam ${formatBrl(Math.max(0, roundMoney(pontoEquilibrio - recBruta)))} para cobrir custos fixos (${formatBrl(pontoEquilibrio)}).`
      : `Sem faturamento registrado no período. Ponto de equilíbrio estimado em ${formatBrl(pontoEquilibrio)}.`);

  return {
    faturamento_meta: faturamentoMeta, meta_diaria: metaDiaria, horas_jornada_dia: horasJornadaDia,
    custos_fixos_mes: custosFixosMes, receita_acumulada: recBruta, receita_liquida_acumulada: totals.receita_liquida,
    ponto_equilibrio: pontoEquilibrio, atingimento_meta_pct: atingMetaPct, atingimento_equilibrio_pct: atingEqPct,
    dia_equilibrio: diaEquilibrio, dia_mes_equilibrio: diaMesEq, dias_uteis_restantes: diasUteisRestantes,
    falta_para_meta: faltaMeta, falta_por_dia_util_meta: diasUteisRestantes > 0 ? roundMoney(faltaMeta / diasUteisRestantes) : faltaMeta,
    custos_fixos_pagos: custosFixosPagos, mensagem_didatica: mensagem, curva_diaria: curvaDiaria
  };
}

function buildInsights(ctx, abc, horasJornadaDia) {
  const wdStats = new Map(WEEKDAY_ORDER.map((wd) => [wd, { dias: 0, rec: 0, qnt: 0, pa: 0 }]));
  for (const d of ctx.dailyList) {
    if (!d.worked || d.syntheticDt !== undefined) continue;
    const st = wdStats.get(d.dia_semana);
    if (st) { st.dias += 1; st.rec = roundMoney(st.rec + d.receita); st.qnt += d.qnt; st.pa += d.pa; }
  }
  const keys = [1, 2, 3, 4, 5, 6];
  if ((wdStats.get(0)?.dias || 0) > 0) keys.push(0);
  const rawHeat = keys.map((wd) => {
    const st = wdStats.get(wd);
    return { dia_num: wd, label: WEEKDAY_LABELS[wd], dias_amostra: st.dias, receita_total: st.rec, receita_media: st.dias > 0 ? roundMoney(st.rec / st.dias) : 0, qnt_media: st.dias > 0 ? roundMoney(st.qnt / st.dias) : 0, pa_media: st.dias > 0 ? roundMoney(st.pa / st.dias) : 0 };
  });
  const maxMed = Math.max(...rawHeat.map((r) => r.receita_media), 0);
  const mapa_calor_semana = rawHeat.map((r) => ({ ...r, intensidade_pct: maxMed > 0 ? Math.round((r.receita_media / maxMed) * 100) : 0, eh_pico: maxMed > 0 && r.receita_media === maxMed }));

  const horas = roundMoney(ctx.totals.dt * horasJornadaDia);
  const valorHora = horas > 0 ? roundMoney(ctx.totals.receita_bruta / horas) : 0;
  const classMap = new Map(abc.itens.map((it) => [it.servico, it.classe]));
  const dispersao_precos = ctx.serviceList.map((s) => {
    const media = s.qnt > 0 ? roundMoney(s.receita / s.qnt) : 0;
    const samples = s.precos_amostra.length > 0 ? s.precos_amostra : (media > 0 ? [media] : []);
    return {
      servico: s.servico, classe: classMap.get(s.servico) || 'C', qnt: s.qnt,
      min: s.min !== null ? roundMoney(s.min) : (samples.length ? roundMoney(Math.min(...samples)) : media),
      mediana: samples.length ? computeMedian(samples) : media, media,
      max: s.max !== null ? roundMoney(s.max) : (samples.length ? roundMoney(Math.max(...samples)) : media), receita: s.receita
    };
  }).sort((a, b) => b.receita - a.receita);

  return {
    mapa_calor_semana,
    custo_oportunidade_hora: {
      horas_trabalhadas_estimadas: horas, valor_hora: valorHora, faturamento_periodo: ctx.totals.receita_bruta,
      dt: ctx.totals.dt, horas_jornada_dia: horasJornadaDia,
      mensagem: `Em ${ctx.totals.dt} dias trabalhados (${horas}h a ${horasJornadaDia}h/dia), sua hora tecnica rendeu ${formatBrl(valorHora)}/h.`
    },
    dispersao_precos
  };
}

function getBiDashboard(db, query = {}) {
  const ctx = collectBiPeriodData(db, query);
  const abc = buildAbcFromServiceList(ctx.serviceList, query.metric);
  const goals_breakeven = buildGoalsAndBreakEven(db, ctx);
  return {
    periodo: ctx.bounds, operation_mode: ctx.settings.operation_mode, dominio_filtro: ctx.domCfg.filter,
    anos_disponiveis: ctx.anosDisponiveis, kpis: ctx.totals, goals_breakeven, abc,
    insights: buildInsights(ctx, abc, goals_breakeven.horas_jornada_dia)
  };
}

function simulatePriceAdjustment(db, payload = {}) {
  const ctx = collectBiPeriodData(db, payload.query || {});
  const delta = roundMoney(Number(payload.delta_reais || 0));
  const padronizar = Boolean(payload.padronizar_mediana);
  const selectedSet = Array.isArray(payload.servicos_selecionados) && payload.servicos_selecionados.length > 0
    ? new Set(payload.servicos_selecionados.map(normalizeServiceKey)) : null;

  let ganhoPeriodo = 0;
  const detalhes = [];
  for (const s of ctx.serviceList) {
    if ((selectedSet && !selectedSet.has(normalizeServiceKey(s.servico))) || s.qnt <= 0) continue;
    const media = roundMoney(s.receita / s.qnt);
    const samples = s.precos_amostra.length > 0 ? s.precos_amostra : [media];
    const mediana = computeMedian(samples);
    const avgGain = samples.reduce((acc, p) => acc + (Math.max(0, roundMoney((padronizar ? Math.max(p, mediana) : p) + delta)) - p), 0) / samples.length;
    const ganhoSvc = roundMoney(avgGain * s.qnt);
    ganhoPeriodo = roundMoney(ganhoPeriodo + ganhoSvc);
    const ganhoMensal = roundMoney(ganhoSvc / ctx.monthsFactor);
    detalhes.push({ servico: s.servico, qnt: s.qnt, receita_atual: s.receita, mediana, ganho_periodo: ganhoSvc, ganho_mensal: ganhoMensal, ganho_anual: roundMoney(ganhoMensal * 12), nova_receita: roundMoney(s.receita + ganhoSvc) });
  }
  detalhes.sort((a, b) => b.ganho_anual - a.ganho_anual);
  const impactoMensal = roundMoney(ganhoPeriodo / ctx.monthsFactor);
  const impactoAnual = roundMoney(impactoMensal * 12);
  const acoes = [];
  if (padronizar) acoes.push('padronizar o piso na mediana');
  if (delta !== 0) acoes.push(`${delta >= 0 ? 'aumentar +' : 'ajustar '}${formatBrl(delta)} por unidade`);
  return {
    impacto_periodo: ganhoPeriodo, impacto_mensal: impactoMensal, impacto_anual: impactoAnual,
    nova_receita_projetada: roundMoney(ctx.totals.receita_bruta + ganhoPeriodo),
    frase_didatica: `Se voce ${acoes.length ? acoes.join(' e ') : 'manter os precos atuais'}, seu ganho liquido anual sobe ${impactoAnual >= 0 ? '+' : ''}${formatBrl(impactoAnual)}.`,
    detalhes
  };
}

function compareMultiPeriods(db, payload = {}) {
  const periods = Array.isArray(payload.periods) ? payload.periods : [];
  if (periods.length < 2 || periods.length > 3) throw new ValidationError('Battle Mode exige 2 ou 3 periodos para comparacao.');
  const results = periods.map((p, index) => {
    const ctx = collectBiPeriodData(db, { ...p, dominio: p.dominio || payload.dominio });
    let acc = 0;
    const serie_normalizada = listCalendarDates(ctx.bounds.start, ctx.bounds.end, 400).map((d, dIdx) => {
      const recDia = roundMoney((ctx.dailyMap.get(d) && ctx.dailyMap.get(d).receita) || 0);
      acc = roundMoney(acc + recDia);
      return { dia_idx: dIdx + 1, label: `D${dIdx + 1}`, data: d, receita_dia: recDia, acumulado: acc };
    });
    return { index, label: p.label || ctx.bounds.label, periodo: ctx.bounds, receita_bruta: ctx.totals.receita_bruta, receita_liquida: ctx.totals.receita_liquida, lucro_liquido_real: ctx.totals.lucro_liquido_real, pa: ctx.totals.pa, qnt_servicos: ctx.totals.qnt_servicos, dt: ctx.totals.dt, tmd: ctx.totals.tmd, ticket_medio_pa: ctx.totals.ticket_medio_pa, serie_normalizada };
  });
  const base = results[0];
  const comparacoes = results.map((r, i) => {
    const prev = i > 0 ? results[i - 1] : base;
    return {
      ...r,
      var_receita_pct: i === 0 ? 0 : pctDiff(r.receita_bruta, base.receita_bruta), var_receita_prev_pct: i === 0 ? 0 : pctDiff(r.receita_bruta, prev.receita_bruta),
      var_pa_pct: i === 0 ? 0 : pctDiff(r.pa, base.pa), var_pa_prev_pct: i === 0 ? 0 : pctDiff(r.pa, prev.pa),
      var_tmd_pct: i === 0 ? 0 : pctDiff(r.tmd, base.tmd), var_tmd_prev_pct: i === 0 ? 0 : pctDiff(r.tmd, prev.tmd),
      var_qnt_pct: i === 0 ? 0 : pctDiff(r.qnt_servicos, base.qnt_servicos)
    };
  });
  const bestRec = [...comparacoes].sort((a, b) => b.receita_bruta - a.receita_bruta)[0];
  const bestTmd = [...comparacoes].sort((a, b) => b.tmd - a.tmd)[0];
  const last = comparacoes[comparacoes.length - 1];
  const lastVarFmt = String(last.var_receita_pct.toFixed(1)).replace('.', ',');
  return {
    comparacoes,
    resumo: { melhor_periodo_receita: bestRec.label, melhor_periodo_tmd: bestTmd.label, variacao_global_receita_pct: last.var_receita_pct, mensagem: `Líder em receita: ${bestRec.label} (${formatBrl(bestRec.receita_bruta)}). Variação ponta a ponta: ${last.var_receita_pct >= 0 ? '+' : ''}${lastVarFmt}%.` }
  };
}

module.exports = {
  pad2, addDaysIso, getIsoWeekday, listCalendarDates, getLocalTodayIso, resolvePeriodBounds, resolveDomainConfig,
  collectBiPeriodData, getBiDashboard, simulatePriceAdjustment, compareMultiPeriods, updateBiGoals
};
