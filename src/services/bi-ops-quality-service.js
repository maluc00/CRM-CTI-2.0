'use strict';

const { roundMoney } = require('../utils/money');
const { canonicalKey, preferAccentedLabel } = require('../utils/text-canonical');
const { ValidationError, getFullSettings } = require('./settings-service');
const {
  pad2,
  getLocalTodayIso,
  resolvePeriodBounds,
  resolveDomainConfig,
  getBiDashboard
} = require('./bi-analytics-service');
const { countWorkingDaysBetween } = require('./bi-period-service');
const { RESERVED_PHONES } = require('./whatsapp-rulers-service');

const MONTHS_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const STAGE_LABELS = {
  FILA: 'Na Fila',
  BANCADA: 'Em Bancada',
  AGUARDANDO_PECA: 'Aguardando Peça',
  PRONTO: 'Pronto Retirada',
  ENTREGUE: 'Entregue',
  CANCELADA: 'Cancelada',
  ORCAMENTO: 'Orçamentos'
};

function clampNum(val, min, max, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function resolveAllowedOsDomains(domCfg) {
  if (domCfg.filter === 'OPTICA') return ['OPTICA'];
  if (domCfg.filter === 'CUTELARIA') return ['CUTELARIA'];
  return ['OPTICA', 'CUTELARIA'];
}

function computeSeasonality12Months(db, domCfg, today) {
  const [curY, curM] = today.split('-').map(Number);
  const buckets = [];
  for (let offset = -11; offset <= 0; offset += 1) {
    const dt = new Date(Date.UTC(curY, curM - 1 + offset, 1));
    const ano = dt.getUTCFullYear();
    const mes = dt.getUTCMonth() + 1;
    const ym = `${ano}-${pad2(mes)}`;
    buckets.push({
      ym,
      ano,
      mes,
      label: `${MONTHS_PT[mes - 1]}/${String(ano).slice(2)}`,
      receita_bruta: 0,
      origem: 'SEM_DADOS'
    });
  }

  const startYm = buckets[0].ym;
  const endYm = buckets[buckets.length - 1].ym;
  const revPh = domCfg.revenueDomains.map(() => '?').join(', ');
  const liveRows = db.prepare(
    `SELECT substr(l.data_competencia, 1, 7) AS ym, l.tipo_movimento, l.valor_bruto,
            orig.tipo_movimento AS origem_tipo
     FROM caixa_ledger l
     LEFT JOIN caixa_ledger orig ON orig.id = l.ledger_origem_estorno_id
     WHERE substr(l.data_competencia, 1, 7) BETWEEN ? AND ?
       AND l.dominio IN (${revPh})`
  ).all(startYm, endYm, ...domCfg.revenueDomains);

  const liveMap = new Map();
  for (const r of liveRows) {
    const eff = r.tipo_movimento === 'ESTORNO' ? r.origem_tipo : r.tipo_movimento;
    if (eff !== 'ENTRADA_OS' && eff !== 'VENDA_PDV') continue;
    liveMap.set(r.ym, roundMoney((liveMap.get(r.ym) || 0) + Number(r.valor_bruto || 0)));
  }

  const legPh = domCfg.legacyDomains.map(() => '?').join(', ');
  const minKey = buckets[0].ano * 100 + buckets[0].mes;
  const maxKey = buckets[buckets.length - 1].ano * 100 + buckets[buckets.length - 1].mes;
  const legRows = db.prepare(
    `SELECT ano, mes, COALESCE(SUM(receita_bruta), 0) AS total
     FROM historico_consolidado_legado
     WHERE ativo = 1 AND dominio IN (${legPh}) AND (ano * 100 + mes) BETWEEN ? AND ?
     GROUP BY ano, mes`
  ).all(...domCfg.legacyDomains, minKey, maxKey);
  const legMap = new Map(legRows.map((r) => [`${r.ano}-${pad2(r.mes)}`, roundMoney(r.total || 0)]));

  for (const b of buckets) {
    const liveVal = liveMap.get(b.ym) || 0;
    const legVal = legMap.get(b.ym) || 0;
    if (liveVal > 0 && legVal > 0) {
      b.receita_bruta = roundMoney(liveVal + legVal);
      b.origem = 'MISTO';
    } else if (liveVal > 0) {
      b.receita_bruta = liveVal;
      b.origem = 'AO_VIVO';
    } else if (legVal > 0) {
      b.receita_bruta = legVal;
      b.origem = 'HISTORICO';
    }
  }
  return buckets;
}

function buildChurnRadar90Days(db, today) {
  const reservedList = Array.from(RESERVED_PHONES);
  const ph = reservedList.map(() => '?').join(', ');
  const rows = db.prepare(
    `SELECT c.id, c.nome, c.telefone_e164, c.total_os, ROUND(c.ltv_acumulado, 2) AS ltv_acumulado,
            COALESCE(c.ultima_visita_em, (SELECT MAX(o.criado_em) FROM ordens_servico o WHERE o.cliente_id = c.id AND o.ativo = 1)) AS ref_visita
     FROM clientes c
     WHERE c.ativo = 1 AND c.total_os >= 1
       AND c.telefone_e164 NOT IN (${ph})
     ORDER BY c.ltv_acumulado DESC, c.total_os DESC`
  ).all(...reservedList);

  const clients = [];
  let ltvEmRisco = 0;

  for (const r of rows) {
    if (!r.ref_visita) continue;
    const visitDate = String(r.ref_visita).slice(0, 10);
    const diffRow = db.prepare('SELECT CAST(julianday(?) - julianday(?) AS INTEGER) AS dias').get(today, visitDate);
    const dias = Number(diffRow?.dias || 0);
    if (dias >= 90) {
      const ltv = roundMoney(r.ltv_acumulado || 0);
      ltvEmRisco = roundMoney(ltvEmRisco + ltv);
      clients.push({
        id: Number(r.id),
        nome: r.nome,
        telefone_e164: r.telefone_e164,
        total_os: Number(r.total_os || 0),
        ltv_acumulado: ltv,
        ultima_visita_em: visitDate,
        dias_sem_voltar: dias
      });
    }
  }

  return {
    total_em_risco: clients.length,
    ltv_em_risco: ltvEmRisco,
    clientes: clients.slice(0, 25)
  };
}

function getOpsAndQualityMetrics(db, query = {}) {
  const settings = getFullSettings(db);
  const today = getLocalTodayIso(db);
  const bounds = resolvePeriodBounds(db, query);
  const domCfg = resolveDomainConfig(settings.operation_mode, query.dominio);
  const osDomains = resolveAllowedOsDomains(domCfg);
  const ph = osDomains.map(() => '?').join(', ');

  const rows = db.prepare(
    `SELECT id, dominio, status, eh_orcamento, eh_cortesia, eh_garantia,
            COALESCE(NULLIF(TRIM(material_peca), ''), 'NAO INFORMADO') AS material_norm,
            COALESCE(NULLIF(TRIM(causa_raiz_retrabalho), ''), 'NAO CLASSIFICADA') AS causa_norm,
            ROUND(valor_total, 2) AS valor_total,
            ROUND(custo_nao_qualidade, 2) AS custo_nao_qualidade
     FROM ordens_servico
     WHERE ativo = 1 AND date(criado_em) BETWEEN ? AND ? AND dominio IN (${ph})`
  ).all(bounds.start, bounds.end, ...osDomains);

  const stageCounts = new Map(['FILA', 'BANCADA', 'AGUARDANDO_PECA', 'PRONTO', 'ENTREGUE', 'CANCELADA', 'ORCAMENTO']
    .map((k) => [k, { estagio: k, label: STAGE_LABELS[k], qtd: 0, valor_total: 0 }]));
  const materialMap = new Map();
  const domainMap = new Map();
  const causeMap = new Map();

  let totalValidas = 0;
  let receitaValidas = 0;
  let cortesiasQtd = 0;
  let cortesiasValor = 0;
  let retrabalhosQtd = 0;
  let custoNaoQualidade = 0;

  for (const r of rows) {
    const stageKey = Number(r.eh_orcamento) === 1 && r.status !== 'CANCELADA' ? 'ORCAMENTO' : r.status;
    const st = stageCounts.get(stageKey);
    if (st) {
      st.qtd += 1;
      st.valor_total = roundMoney(st.valor_total + Number(r.valor_total || 0));
    }

    if (r.status === 'CANCELADA' || Number(r.eh_orcamento) === 1) continue;
    totalValidas += 1;
    const val = roundMoney(r.valor_total || 0);
    receitaValidas = roundMoney(receitaValidas + val);

    const matKey = canonicalKey(r.material_norm) || 'nao informado';
    const mat = materialMap.get(matKey) || { label: r.material_norm, qtd: 0, valor_bruto: 0 };
    mat.label = preferAccentedLabel(mat.label, r.material_norm);
    mat.qtd += 1;
    mat.valor_bruto = roundMoney(mat.valor_bruto + val);
    materialMap.set(matKey, mat);

    const dom = domainMap.get(r.dominio) || { label: r.dominio, qtd: 0, valor_bruto: 0 };
    dom.qtd += 1;
    dom.valor_bruto = roundMoney(dom.valor_bruto + val);
    domainMap.set(r.dominio, dom);

    if (Number(r.eh_cortesia) === 1) {
      cortesiasQtd += 1;
      cortesiasValor = roundMoney(cortesiasValor + val);
    }
    if (Number(r.eh_garantia) === 1) {
      retrabalhosQtd += 1;
      const cnq = roundMoney(r.custo_nao_qualidade || 0);
      custoNaoQualidade = roundMoney(custoNaoQualidade + cnq);
      const causeKey = canonicalKey(r.causa_norm) || 'nao classificada';
      const cause = causeMap.get(causeKey) || { causa: r.causa_norm, qtd: 0, custo: 0 };
      cause.causa = preferAccentedLabel(cause.causa, r.causa_norm);
      cause.qtd += 1;
      cause.custo = roundMoney(cause.custo + cnq);
      causeMap.set(causeKey, cause);
    }
  }

  const sortedMat = Array.from(materialMap.values()).sort((a, b) => b.qtd - a.qtd || b.valor_bruto - a.valor_bruto);
  const topMat = sortedMat.slice(0, 5);
  if (sortedMat.length > 5) {
    const rest = sortedMat.slice(5);
    topMat.push({
      label: 'OUTROS',
      qtd: rest.reduce((s, x) => s + x.qtd, 0),
      valor_bruto: roundMoney(rest.reduce((s, x) => s + x.valor_bruto, 0))
    });
  }
  const mixMateriais = topMat.map((m) => ({
    ...m,
    pct: totalValidas > 0 ? roundMoney((m.qtd / totalValidas) * 100) : 0
  }));

  return {
    periodo: bounds,
    dominio_filtro: domCfg.filter,
    funil_estagios: Array.from(stageCounts.values()),
    mix_materiais: mixMateriais,
    mix_dominios: Array.from(domainMap.values()).map((d) => ({
      ...d,
      pct: totalValidas > 0 ? roundMoney((d.qtd / totalValidas) * 100) : 0
    })),
    qualidade: {
      total_os_validas: totalValidas,
      receita_os_validas: receitaValidas,
      cortesias_qtd: cortesiasQtd,
      cortesias_valor: cortesiasValor,
      taxa_cortesia_pct: totalValidas > 0 ? roundMoney((cortesiasQtd / totalValidas) * 100) : 0,
      retrabalhos_qtd: retrabalhosQtd,
      taxa_retrabalho_pct: totalValidas > 0 ? roundMoney((retrabalhosQtd / totalValidas) * 100) : 0,
      custo_nao_qualidade: custoNaoQualidade,
      top_causas_retrabalho: Array.from(causeMap.values()).sort((a, b) => b.qtd - a.qtd || b.custo - a.custo)
    },
    sazonalidade_12m: computeSeasonality12Months(db, domCfg, today),
    churn_90d: buildChurnRadar90Days(db, today)
  };
}

function simulateWhatIfScenario(db, payload = {}) {
  const reajustePreco = clampNum(payload.reajuste_preco_pct, -50, 100, 0);
  const varInsumos = clampNum(payload.variacao_insumos_pct, -50, 150, 0);
  const varVolume = clampNum(payload.variacao_volume_pct, -60, 150, 0);

  const bi = getBiDashboard(db, payload.query || payload);
  const k = bi.kpis;
  const recBruta = roundMoney(k.receita_bruta || 0);
  const recLiq = roundMoney(k.receita_liquida || 0);
  const taxas = roundMoney(k.taxas_cartao || 0);
  const bom = roundMoney(k.custo_bom_total || 0);
  const comissoes = roundMoney(k.comissoes_pagas || 0);
  const naoQual = roundMoney(k.custo_nao_qualidade || 0);
  const fixosAtual = roundMoney(k.despesas_fixas || 0);
  const lucroAtual = roundMoney(k.lucro_liquido_real || 0);

  const fixosSim = payload.custos_fixos_override !== undefined && payload.custos_fixos_override !== ''
    ? Math.max(0, roundMoney(Number(payload.custos_fixos_override)))
    : fixosAtual;

  const fatorVol = 1 + varVolume / 100;
  const fatorPreco = 1 + reajustePreco / 100;
  const fatorInsumo = 1 + varInsumos / 100;
  const taxaCardRatio = recBruta > 0 ? taxas / recBruta : 0;
  const comissaoRatio = recBruta > 0 ? comissoes / recBruta : 0;

  const recBrutaSim = roundMoney(recBruta * fatorVol * fatorPreco);
  const taxasSim = roundMoney(recBrutaSim * taxaCardRatio);
  const recLiqSim = roundMoney(recBrutaSim - taxasSim);
  const bomSim = roundMoney(bom * fatorVol * fatorInsumo);
  const comissoesSim = roundMoney(recBrutaSim * comissaoRatio);
  const lucroSim = roundMoney(recLiqSim - bomSim - fixosSim - comissoesSim - naoQual);

  return {
    periodo: bi.periodo,
    parametros: {
      reajuste_preco_pct: reajustePreco,
      variacao_insumos_pct: varInsumos,
      variacao_volume_pct: varVolume,
      custos_fixos_simulacao: fixosSim
    },
    atual: {
      receita_bruta: recBruta,
      receita_liquida: recLiq,
      custo_bom: bom,
      despesas_fixas: fixosAtual,
      lucro_liquido: lucroAtual,
      margem_pct: recBruta > 0 ? roundMoney((lucroAtual / recBruta) * 100) : 0
    },
    simulado: {
      receita_bruta: recBrutaSim,
      receita_liquida: recLiqSim,
      custo_bom: bomSim,
      despesas_fixas: fixosSim,
      lucro_liquido: lucroSim,
      margem_pct: recBrutaSim > 0 ? roundMoney((lucroSim / recBrutaSim) * 100) : 0
    },
    delta_receita: roundMoney(recBrutaSim - recBruta),
    delta_lucro: roundMoney(lucroSim - lucroAtual)
  };
}

function simulateProfitGoalReverse(db, payload = {}) {
  const lucroDesejado = roundMoney(Number(payload.lucro_desejado || 0));
  if (!Number.isFinite(lucroDesejado) || lucroDesejado <= 0) {
    throw new ValidationError('Informe um lucro liquido desejado maior que zero.');
  }

  const bi = getBiDashboard(db, payload.query || payload);
  const k = bi.kpis;
  const g = bi.goals_breakeven;
  const recBruta = roundMoney(k.receita_bruta || 0);
  const recLiq = roundMoney(k.receita_liquida || 0);
  const bom = roundMoney(k.custo_bom_total || 0);
  const comissoes = roundMoney(k.comissoes_pagas || 0);
  const naoQual = roundMoney(k.custo_nao_qualidade || 0);

  const custosFixosBase = roundMoney(
    Number(k.despesas_fixas || 0) > 0 ? k.despesas_fixas : (g.custos_fixos_mes || 0)
  );
  const margemContrib = recBruta > 0 ? roundMoney(recLiq - bom - comissoes) / recBruta : 0.65;
  const margemRatio = Math.max(0.15, Math.min(0.95, margemContrib > 0 ? margemContrib : 0.65));
  const ticketMedioRef = Number(k.ticket_medio_pa || 0) > 0 ? roundMoney(k.ticket_medio_pa) : 85;
  const diasUteis = Math.max(1, countWorkingDaysBetween(bi.periodo.start, bi.periodo.end));

  const receitaNecessaria = roundMoney((custosFixosBase + naoQual + lucroDesejado) / margemRatio);
  const osNecessarias = Math.max(1, Math.ceil(receitaNecessaria / ticketMedioRef));
  const osPorDiaUtil = roundMoney(osNecessarias / diasUteis);
  const gapReceita = roundMoney(Math.max(0, receitaNecessaria - recBruta));

  return {
    periodo: bi.periodo,
    lucro_desejado: lucroDesejado,
    custos_fixos_base: custosFixosBase,
    custo_nao_qualidade: naoQual,
    margem_contribuicao_pct: roundMoney(margemRatio * 100),
    ticket_medio_referencia: ticketMedioRef,
    receita_necessaria: receitaNecessaria,
    receita_atual: recBruta,
    gap_receita: gapReceita,
    os_necessarias: osNecessarias,
    os_por_dia_util: osPorDiaUtil
  };
}

module.exports = {
  getOpsAndQualityMetrics,
  simulateWhatIfScenario,
  simulateProfitGoalReverse
};
