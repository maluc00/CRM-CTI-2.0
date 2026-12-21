'use strict';

const { roundMoney } = require('../utils/money');
const { isLandlineBr } = require('../utils/phone');
const { getFullSettings } = require('./settings-service');
const { getLocalTodayIso, resolveDomainConfig, getBiDashboard } = require('./bi-analytics-service');
const { canonicalKey } = require('../utils/text-canonical');
const { computeStockRupture } = require('./bi-forecast-service');
const { getCashProjection15Days } = require('./payables-service');
const { RESERVED_PHONES } = require('./whatsapp-rulers-service');
const { getBenchNotices, getCampaignOpportunities } = require('./whatsapp-crm-service');

const PAYMENT_LABELS = {
  PIX: 'PIX',
  ESPECIE: 'Espécie',
  CARTAO_DEBITO: 'Débito',
  CARTAO_CREDITO: 'Crédito',
  CORTESIA: 'Cortesia'
};

function resolveAllowedOsDomains(domCfg) {
  if (domCfg.filter === 'OPTICA') return ['OPTICA'];
  if (domCfg.filter === 'CUTELARIA') return ['CUTELARIA'];
  return ['OPTICA', 'CUTELARIA'];
}

function classifyAttentionReason(row, jaAvisadoWpp, podeAvisarWpp) {
  if (row.prioridade_sla === 'URGENTE') return 'URGENTE';
  if (Number(row.eh_garantia) === 1) return 'GARANTIA';
  if (row.status === 'PRONTO') return (!jaAvisadoWpp && podeAvisarWpp) ? 'PRONTO_SEM_AVISO' : 'AGUARDANDO_RETIRADA';
  if (row.status === 'AGUARDANDO_PECA') return 'AGUARDANDO_PECA';
  return 'EM_ANDAMENTO';
}

function buildOperationalPulse(db, domCfg, today, opts = {}) {
  const osDomains = resolveAllowedOsDomains(domCfg);
  const ph = osDomains.map(() => '?').join(', ');
  const pageSize = Math.max(1, Math.min(100, Math.round(Number(opts.pageSize || 10)) || 10));
  const requestedPage = Math.max(1, Math.round(Number(opts.page || 1)) || 1);
  const showHidden = Boolean(opts.showHidden);
  const searchKey = canonicalKey(opts.search || '');

  const counts = db.prepare(
    `SELECT
       SUM(CASE WHEN eh_orcamento = 0 AND status = 'FILA' THEN 1 ELSE 0 END) AS na_fila,
       SUM(CASE WHEN eh_orcamento = 0 AND status = 'BANCADA' THEN 1 ELSE 0 END) AS em_bancada,
       SUM(CASE WHEN eh_orcamento = 0 AND status = 'AGUARDANDO_PECA' THEN 1 ELSE 0 END) AS aguardando_peca,
       SUM(CASE WHEN eh_orcamento = 0 AND status = 'PRONTO' THEN 1 ELSE 0 END) AS prontos_retirada,
       SUM(CASE WHEN eh_orcamento = 1 AND status NOT IN ('ENTREGUE', 'CANCELADA') THEN 1 ELSE 0 END) AS orcamentos_abertos,
       SUM(CASE WHEN eh_orcamento = 0 AND status = 'ENTREGUE' AND date(COALESCE(entregue_em, criado_em)) = ? THEN 1 ELSE 0 END) AS entregas_hoje
     FROM ordens_servico
     WHERE ativo = 1 AND dominio IN (${ph})`
  ).get(today, ...osDomains) || {};

  const benchNotices = getBenchNotices(db);
  const prontosSemAvisoWpp = benchNotices.filter(
    (n) => n.tipo_aviso === 'pronto' && !n.ja_avisado && !n.is_landline && (!n.dominio || osDomains.includes(n.dominio))
  ).length;

  const latestOsRow = db.prepare(
    `SELECT id, codigo_os
     FROM ordens_servico
     WHERE ativo = 1 AND dominio IN (${ph})
     ORDER BY id DESC
     LIMIT 1`
  ).get(...osDomains) || null;

  const queueRows = db.prepare(
    `SELECT o.id, o.codigo_os, o.dominio, o.status, o.prioridade_sla, o.eh_garantia,
            o.cliente_id, o.marca_modelo, o.localizador_fisico, o.valor_total, o.saldo_devedor, o.criado_em,
            o.oculta_fila_data, o.oculta_fila_status,
            CAST(MAX(0, julianday(?) - julianday(date(o.criado_em))) AS INTEGER) AS dias_em_aberto,
            c.nome AS cliente_nome, c.telefone_e164,
            (SELECT GROUP_CONCAT(oi.descricao, ' + ') FROM os_itens oi WHERE oi.os_id = o.id AND oi.ativo = 1) AS servicos,
            (SELECT MAX(w.enviado_em) FROM whatsapp_fila_logs w
             WHERE w.os_id = o.id AND w.ativo = 1 AND w.status_envio IN ('ENVIADO', 'LINK_MANUAL')) AS ultimo_aviso_em
     FROM ordens_servico o
     JOIN clientes c ON c.id = o.cliente_id
     WHERE o.ativo = 1 AND o.eh_orcamento = 0
       AND o.status IN ('FILA', 'BANCADA', 'AGUARDANDO_PECA', 'PRONTO')
       AND o.dominio IN (${ph})
     ORDER BY
       CASE WHEN o.prioridade_sla = 'URGENTE' THEN 0 ELSE 1 END,
       CASE WHEN o.eh_garantia = 1 THEN 0 ELSE 1 END,
       CASE WHEN o.status = 'PRONTO' THEN 0 WHEN o.status = 'AGUARDANDO_PECA' THEN 1 ELSE 2 END,
       o.criado_em ASC,
       o.id ASC`
  ).all(today, ...osDomains);

  const mappedAll = queueRows.map((r) => {
    const jaAvisadoWpp = Boolean(r.ultimo_aviso_em);
    const isLandline = isLandlineBr(r.telefone_e164);
    const podeAvisarWpp = !isLandline && !RESERVED_PHONES.has(r.telefone_e164);
    const ocultaHoje = Boolean(
      r.oculta_fila_data && r.oculta_fila_data === today
      && r.oculta_fila_status && r.oculta_fila_status === r.status
    );
    return {
      id: Number(r.id),
      codigo_os: r.codigo_os,
      dominio: r.dominio,
      status: r.status,
      prioridade_sla: r.prioridade_sla,
      eh_garantia: Number(r.eh_garantia || 0) === 1,
      cliente_id: Number(r.cliente_id),
      cliente_nome: r.cliente_nome,
      telefone_e164: r.telefone_e164,
      is_landline: isLandline,
      pode_avisar_wpp: podeAvisarWpp,
      marca_modelo: r.marca_modelo || 'Sem descrição',
      localizador_fisico: r.localizador_fisico || '',
      servicos: r.servicos || 'Serviço técnico',
      valor_total: roundMoney(r.valor_total || 0),
      saldo_devedor: roundMoney(r.saldo_devedor || 0),
      dias_em_aberto: Math.max(0, Number(r.dias_em_aberto || 0)),
      ja_avisado_wpp: jaAvisadoWpp,
      oculta_hoje: ocultaHoje,
      motivo_atencao: classifyAttentionReason(r, jaAvisadoWpp, podeAvisarWpp)
    };
  });

  const hiddenTodayCount = mappedAll.filter((item) => item.oculta_hoje).length;
  const visibilityFiltered = showHidden ? mappedAll : mappedAll.filter((item) => !item.oculta_hoje);
  const searched = searchKey
    ? visibilityFiltered.filter((os) => canonicalKey(`${os.codigo_os} ${os.cliente_nome} ${os.servicos} ${os.marca_modelo} ${os.motivo_atencao} ${os.status}`).includes(searchKey))
    : visibilityFiltered;

  const totalQueue = searched.length;
  const totalPages = Math.max(1, Math.ceil(totalQueue / pageSize));
  const safePage = Math.max(1, Math.min(totalPages, requestedPage));
  const startIdx = (safePage - 1) * pageSize;
  const attentionQueue = searched.slice(startIdx, startIdx + pageSize);

  const totalEmAberto =
    Number(counts.na_fila || 0) +
    Number(counts.em_bancada || 0) +
    Number(counts.aguardando_peca || 0) +
    Number(counts.prontos_retirada || 0);

  return {
    data_referencia: today,
    ultima_os_id: latestOsRow ? Number(latestOsRow.id) : null,
    ultima_os_codigo: latestOsRow ? latestOsRow.codigo_os : null,
    kpis: {
      na_fila: Number(counts.na_fila || 0),
      em_bancada: Number(counts.em_bancada || 0),
      aguardando_peca: Number(counts.aguardando_peca || 0),
      prontos_retirada: Number(counts.prontos_retirada || 0),
      total_em_aberto: totalEmAberto,
      prontos_sem_aviso_wpp: prontosSemAvisoWpp,
      orcamentos_abertos: Number(counts.orcamentos_abertos || 0),
      entregas_hoje: Number(counts.entregas_hoje || 0)
    },
    queue_meta: {
      page: safePage,
      pageSize,
      total: totalQueue,
      hidden_today_count: hiddenTodayCount,
      show_hidden: showHidden
    },
    attention_queue: attentionQueue
  };
}

function hideQueueOrderToday(db, osId) {
  const today = getLocalTodayIso(db);
  const row = db.prepare('SELECT id, codigo_os, status FROM ordens_servico WHERE id = ? AND ativo = 1').get(Number(osId));
  if (!row) {
    const err = new Error('Ordem de serviço não encontrada.');
    err.statusCode = 404;
    throw err;
  }
  db.prepare('UPDATE ordens_servico SET oculta_fila_data = ?, oculta_fila_status = ? WHERE id = ?')
    .run(today, row.status, row.id);
  return { ok: true, id: row.id, codigo_os: row.codigo_os, oculta_fila_data: today, oculta_fila_status: row.status };
}

function unhideQueueOrder(db, osId) {
  db.prepare("UPDATE ordens_servico SET oculta_fila_data = '', oculta_fila_status = '' WHERE id = ?")
    .run(Number(osId));
  return { ok: true, id: Number(osId) };
}

function unhideAllQueueToday(db) {
  const today = getLocalTodayIso(db);
  const info = db.prepare("UPDATE ordens_servico SET oculta_fila_data = '', oculta_fila_status = '' WHERE oculta_fila_data = ?")
    .run(today);
  return { ok: true, restored: Number(info.changes || 0) };
}

function summarizeLedgerRevenue(db, startIso, endIso, revenueDomains) {
  const ph = revenueDomains.map(() => '?').join(', ');
  const rows = db.prepare(
    `SELECT l.meio_pagamento, l.tipo_movimento, l.valor_bruto, l.taxa_aplicada, l.valor_liquido,
            orig.tipo_movimento AS origem_tipo
     FROM caixa_ledger l
     LEFT JOIN caixa_ledger orig ON orig.id = l.ledger_origem_estorno_id
     WHERE l.data_competencia BETWEEN ? AND ?
       AND l.dominio IN (${ph})`
  ).all(startIso, endIso, ...revenueDomains);

  let bruto = 0;
  let liquido = 0;
  let taxas = 0;
  const byMethod = new Map();

  for (const r of rows) {
    const eff = r.tipo_movimento === 'ESTORNO' ? r.origem_tipo : r.tipo_movimento;
    if (eff !== 'ENTRADA_OS' && eff !== 'VENDA_PDV') continue;
    const vb = roundMoney(r.valor_bruto || 0);
    const vt = roundMoney(r.taxa_aplicada || 0);
    const vl = roundMoney(r.valor_liquido || 0);
    bruto = roundMoney(bruto + vb);
    taxas = roundMoney(taxas + vt);
    liquido = roundMoney(liquido + vl);

    const key = PAYMENT_LABELS[r.meio_pagamento] ? r.meio_pagamento : 'ESPECIE';
    if (!byMethod.has(key)) {
      byMethod.set(key, {
        meio: key,
        label: PAYMENT_LABELS[key] || key,
        valor_bruto: 0,
        taxas: 0,
        valor_liquido: 0
      });
    }
    const item = byMethod.get(key);
    item.valor_bruto = roundMoney(item.valor_bruto + vb);
    item.taxas = roundMoney(item.taxas + vt);
    item.valor_liquido = roundMoney(item.valor_liquido + vl);
  }

  const mix = Array.from(byMethod.values())
    .filter((m) => m.valor_bruto > 0 || m.valor_liquido > 0)
    .sort((a, b) => b.valor_bruto - a.valor_bruto)
    .map((m) => ({
      ...m,
      pct: bruto > 0 ? roundMoney((m.valor_bruto / bruto) * 100) : 0
    }));

  return { bruto, liquido, taxas, mix };
}

function buildExecutiveCockpit(db, domCfg, today, dominioQuery, prontosSemAvisoWpp) {
  const biMonth = getBiDashboard(db, { mode: 'MONTH', dominio: dominioQuery });
  const revHoje = summarizeLedgerRevenue(db, today, today, domCfg.revenueDomains);
  const revMes = summarizeLedgerRevenue(db, biMonth.periodo.start, biMonth.periodo.end, domCfg.revenueDomains);
  const metaDiaria = roundMoney(biMonth.goals_breakeven.meta_diaria || 0);
  const metaMes = roundMoney(biMonth.goals_breakeven.faturamento_meta || 0);
  const fatMes = roundMoney(biMonth.kpis.receita_bruta || 0);
  const lucroMes = roundMoney(biMonth.kpis.lucro_liquido_real || 0);

  const liquidez15d = getCashProjection15Days(db);
  const stockAlerts = computeStockRupture(db, domCfg, today);
  const criticos = stockAlerts.filter((i) => i.nivel === 'CRITICO');
  const atencao = stockAlerts.filter((i) => i.nivel === 'ATENCAO');
  const opps = getCampaignOpportunities(db);
  const pendingCampaigns =
    (opps.pos_venda || []).filter((x) => !x.ja_avisado).length +
    (opps.garantia || []).filter((x) => !x.ja_avisado).length +
    (opps.reativacao || []).filter((x) => !x.ja_avisado).length +
    (opps.aniversario || []).filter((x) => !x.ja_avisado).length;

  return {
    faturamento_hoje: {
      receita_bruta: revHoje.bruto,
      receita_liquida: revHoje.liquido,
      meta_diaria: metaDiaria,
      progresso_pct: metaDiaria > 0 ? roundMoney((revHoje.bruto / metaDiaria) * 100) : 0
    },
    termometro_mes: {
      periodo_label: biMonth.periodo.label,
      faturamento_mes: fatMes,
      meta_mes: metaMes,
      progresso_pct: roundMoney(biMonth.goals_breakeven.atingimento_meta_pct || 0),
      ponto_equilibrio: roundMoney(biMonth.goals_breakeven.ponto_equilibrio || 0),
      break_even_atingido: Boolean(biMonth.goals_breakeven.custos_fixos_pagos),
      lucro_liquido_real: lucroMes,
      margem_liquida_pct: fatMes > 0 ? roundMoney((lucroMes / fatMes) * 100) : 0
    },
    liquidez_15d: liquidez15d,
    mix_pagamentos: revMes.mix,
    total_taxas_mes: revMes.taxas,
    alertas: {
      ruptura_estoque: {
        criticos: criticos.length,
        atencao: atencao.length,
        top_itens: criticos.slice(0, 3).map((i) => i.nome)
      },
      retrabalhos_mes: {
        qtd: Number(biMonth.kpis.retrabalho_qtd || 0),
        custo_nao_qualidade: roundMoney(biMonth.kpis.custo_nao_qualidade || 0)
      },
      oportunidades_whatsapp: {
        prontos_sem_aviso: prontosSemAvisoWpp,
        campanhas_pendentes: pendingCampaigns,
        total: prontosSemAvisoWpp + pendingCampaigns
      }
    }
  };
}

function getDashboardPulse(db, { dominio = 'ALL', includeExecutive = false, page = 1, pageSize = 10, showHidden = false, search = '' } = {}) {
  const settings = getFullSettings(db);
  const today = getLocalTodayIso(db);
  const domCfg = resolveDomainConfig(settings.operation_mode, dominio);
  const operational = buildOperationalPulse(db, domCfg, today, { page, pageSize, showHidden, search });
  const executive = includeExecutive
    ? buildExecutiveCockpit(db, domCfg, today, dominio, operational.kpis.prontos_sem_aviso_wpp)
    : null;

  return {
    operation_mode: settings.operation_mode,
    dominio_filtro: domCfg.filter,
    operational,
    executive
  };
}

module.exports = {
  getDashboardPulse,
  hideQueueOrderToday,
  unhideQueueOrder,
  unhideAllQueueToday
};
