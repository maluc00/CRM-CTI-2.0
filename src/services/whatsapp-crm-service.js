'use strict';

/**
 * Servico CRM ativo de WhatsApp:
 * - Fila ao vivo de Bancada (Prontos + Orcamentos pendentes)
 * - Campanhas de Pos-Venda, Fim de Garantia (70-90d), Reativacao (180d+) e Aniversariantes
 * - Catalogo +36 Tags dinamicas + Destaque personalizavel
 * - Semaforo Anti-Flood (cadencia em janela de 2 min)
 * - Conector API REST opcional (Evolution, Z-API, Meta, Webhook) com fallback wa.me
 */

const { ValidationError, getFullSettings } = require('./settings-service');
const { logAudit } = require('./audit-service');
const { isLandlineBr, formatPhoneBr } = require('../utils/phone');
const { canonicalKey } = require('../utils/text-canonical');
const {
  RESERVED_PHONES,
  getWhatsappConfig,
  pickTemplateForTrigger
} = require('./whatsapp-rulers-service');
const {
  generateUniqueAntiBanMessage,
  getBusinessHoursStatus,
  resolveRulePriority,
  insertQueueLog
} = require('./whatsapp-antiban-service');
const {
  TAG_CATALOG,
  DEFAULT_FEATURED_TAGS,
  getFeaturedTags,
  saveFeaturedTags,
  buildVarsFromContext
} = require('./whatsapp-tags-catalog');

function getAllowedDomains(operationMode) {
  if (operationMode === 'OPTICAL_ONLY') return ['OPTICA'];
  if (operationMode === 'CUTLERY_ONLY') return ['CUTELARIA'];
  return ['OPTICA', 'CUTELARIA'];
}

function getBenchNotices(db) {
  const { operation_mode } = getFullSettings(db);
  const allowedDomains = getAllowedDomains(operation_mode);
  const ph = allowedDomains.map(() => '?').join(', ');

  const rows = db.prepare(
    `SELECT o.id AS os_id, o.codigo_os, o.cliente_id, o.dominio, o.status, o.eh_orcamento,
            o.marca_modelo, o.valor_total, o.saldo_devedor, o.pronto_em, o.criado_em,
            c.nome AS cliente_nome, c.telefone_e164,
            (SELECT GROUP_CONCAT(oi.descricao, ' + ') FROM os_itens oi WHERE oi.os_id = o.id AND oi.ativo = 1) AS servicos,
            (SELECT MAX(w.enviado_em) FROM whatsapp_fila_logs w WHERE w.os_id = o.id AND w.ativo = 1 AND w.status_envio IN ('ENVIADO', 'LINK_MANUAL')) AS ultimo_aviso_em
     FROM ordens_servico o
     JOIN clientes c ON c.id = o.cliente_id
     WHERE o.ativo = 1 AND c.ativo = 1
       AND o.dominio IN (${ph})
       AND (o.status = 'PRONTO' OR (o.eh_orcamento = 1 AND o.status NOT IN ('ENTREGUE', 'CANCELADA')))
     ORDER BY CASE WHEN o.status = 'PRONTO' THEN 0 ELSE 1 END, o.id DESC
     LIMIT 120`
  ).all(...allowedDomains);

  return rows
    .filter((r) => !RESERVED_PHONES.has(r.telefone_e164))
    .map((r) => {
      const isOrc = Number(r.eh_orcamento) === 1 && r.status !== 'PRONTO';
      const diasParado = r.pronto_em
        ? Math.max(0, Math.floor((Date.now() - new Date(r.pronto_em).getTime()) / 86400000))
        : 0;
      return {
        os_id: r.os_id,
        codigo_os: r.codigo_os,
        dominio: r.dominio,
        tipo_aviso: isOrc ? 'orcamento' : 'pronto',
        cliente_id: r.cliente_id,
        cliente_nome: r.cliente_nome,
        telefone_e164: r.telefone_e164,
        telefone_fmt: formatPhoneBr(r.telefone_e164),
        is_landline: isLandlineBr(r.telefone_e164),
        marca_modelo: r.marca_modelo || 'Sem descrição',
        servico: r.servicos || 'Serviço técnico',
        valor_total: Number(r.valor_total || 0),
        saldo_devedor: Number(r.saldo_devedor || 0),
        dias_parado: diasParado,
        critico: !isOrc && diasParado >= 5,
        ja_avisado: Boolean(r.ultimo_aviso_em),
        ultimo_aviso_em: r.ultimo_aviso_em || null
      };
    });
}

function getCampaignOpportunities(db) {
  const { operation_mode } = getFullSettings(db);
  const cfg = getWhatsappConfig(db);
  const allowedDomains = getAllowedDomains(operation_mode);
  const ph = allowedDomains.map(() => '?').join(', ');

  const recentClientDispatches = new Set(
    db.prepare(
      `SELECT DISTINCT cliente_id FROM whatsapp_fila_logs
       WHERE ativo = 1 AND status_envio IN ('ENVIADO', 'LINK_MANUAL')
         AND date(criado_em) >= date('now', 'localtime', '-30 days')`
    ).all().map((r) => Number(r.cliente_id))
  );

  const deliveredOrders = db.prepare(
    `SELECT o.id AS os_id, o.codigo_os, o.cliente_id, o.marca_modelo, o.entregue_em,
            c.nome AS cliente_nome, c.telefone_e164,
            (SELECT GROUP_CONCAT(oi.descricao, ' + ') FROM os_itens oi WHERE oi.os_id = o.id AND oi.ativo = 1) AS servicos
     FROM ordens_servico o
     JOIN clientes c ON c.id = o.cliente_id
     WHERE o.ativo = 1 AND c.ativo = 1 AND o.status = 'ENTREGUE' AND o.entregue_em IS NOT NULL
       AND o.dominio IN (${ph})
     ORDER BY o.entregue_em DESC LIMIT 200`
  ).all(...allowedDomains);

  const posVenda = [];
  const garantia = [];
  const seenPosCliente = new Set();
  const seenGarCliente = new Set();

  for (const o of deliveredOrders) {
    if (!o.telefone_e164 || RESERVED_PHONES.has(o.telefone_e164)) continue;
    const dias = Math.max(0, Math.floor((Date.now() - new Date(o.entregue_em).getTime()) / 86400000));
    const base = {
      os_id: o.os_id,
      codigo_os: o.codigo_os,
      cliente_id: o.cliente_id,
      cliente_nome: o.cliente_nome,
      telefone_e164: o.telefone_e164,
      telefone_fmt: formatPhoneBr(o.telefone_e164),
      is_landline: isLandlineBr(o.telefone_e164),
      marca_modelo: o.marca_modelo || 'Armacao / Peca',
      servico: o.servicos || 'Manutencao tecnica',
      dias_apos_entrega: dias,
      ja_avisado: recentClientDispatches.has(Number(o.cliente_id))
    };

    if (dias >= Math.max(3, Number(cfg.dias_pos_entrega || 3)) && dias <= 45 && !seenPosCliente.has(o.cliente_id)) {
      seenPosCliente.add(o.cliente_id);
      posVenda.push(base);
    } else if (dias >= 70 && dias <= 90 && !seenGarCliente.has(o.cliente_id)) {
      seenGarCliente.add(o.cliente_id);
      garantia.push({ ...base, dias_restantes_garantia: Math.max(0, 90 - dias) });
    }
  }

  const reativacao = [];
  const aniversario = [];
  const nowLocal = new Date();
  const curMonth = String(nowLocal.getMonth() + 1).padStart(2, '0');
  const curMmDd = `${curMonth}-${String(nowLocal.getDate()).padStart(2, '0')}`;
  const clients = db.prepare(
    'SELECT id, nome, telefone_e164, data_nascimento, ultima_visita_em, ltv_acumulado FROM clientes WHERE ativo = 1 ORDER BY ultima_visita_em ASC'
  ).all();

  for (const c of clients) {
    if (!c.telefone_e164 || RESERVED_PHONES.has(c.telefone_e164)) continue;
    const base = {
      cliente_id: c.id,
      cliente_nome: c.nome,
      telefone_e164: c.telefone_e164,
      telefone_fmt: formatPhoneBr(c.telefone_e164),
      is_landline: isLandlineBr(c.telefone_e164),
      ltv_acumulado: Number(c.ltv_acumulado || 0),
      ja_avisado: recentClientDispatches.has(Number(c.id))
    };
    if (c.data_nascimento && c.data_nascimento.slice(5, 7) === curMonth) {
      aniversario.push({ ...base, data_nascimento: c.data_nascimento, hoje: c.data_nascimento.slice(5, 10) === curMmDd });
    }
    if (c.ultima_visita_em) {
      const idleDays = Math.floor((Date.now() - new Date(c.ultima_visita_em).getTime()) / 86400000);
      if (idleDays >= Number(cfg.dias_reativacao || 180)) {
        reativacao.push({ ...base, dias_inativo: idleDays });
      }
    }
  }

  return { pos_venda: posVenda, garantia, reativacao, aniversario };
}

function getCadenceStatus(db) {
  const row = db.prepare(
    `SELECT COUNT(*) AS cnt FROM whatsapp_fila_logs
     WHERE ativo = 1 AND status_envio IN ('ENVIADO', 'LINK_MANUAL')
       AND datetime(COALESCE(enviado_em, criado_em)) >= datetime('now', 'localtime', '-2 minutes')`
  ).get();
  const total = Number(row?.cnt || 0);
  if (total >= 5) {
    return { nivel: 'pausa', titulo: 'Pausa Anti-Flood (30s)', espera_sugerida: 30, total_recente: total };
  }
  if (total >= 3) {
    return { nivel: 'alerta', titulo: 'Ritmo Moderado', espera_sugerida: 15, total_recente: total };
  }
  return { nivel: 'seguro', titulo: 'Cadência Segura', espera_sugerida: 0, total_recente: total };
}

function getCommunicationHistory(db, filters = {}) {
  const limit = Math.max(1, Math.min(300, Number(filters.limit || 120)));
  const rows = db.prepare(
    `SELECT w.*, c.nome AS cliente_nome, o.codigo_os, wt.gatilho AS tpl_gatilho
     FROM whatsapp_fila_logs w
     LEFT JOIN clientes c ON c.id = w.cliente_id
     LEFT JOIN ordens_servico o ON o.id = w.os_id
     LEFT JOIN whatsapp_templates wt ON wt.id = w.template_id
     WHERE w.ativo = 1
     ORDER BY w.id DESC
     LIMIT ?`
  ).all(limit);

  const search = canonicalKey(filters.search || '');
  const searchDigits = String(filters.search || '').replace(/\D/g, '');
  const cat = String(filters.categoria || 'ALL').trim().toUpperCase();

  return rows
    .filter((r) => {
      const rowCat = r.status_envio === 'IGNORADO_FIXO' ? 'IGNORADO_FIXO' : String(r.tpl_gatilho || 'MANUAL').toUpperCase();
      if (cat !== 'ALL' && !rowCat.includes(cat)) return false;
      if (search) {
        const hay = canonicalKey(`${r.cliente_nome || ''} ${r.telefone_destino || ''} ${r.codigo_os || ''} ${r.mensagem_renderizada || ''}`);
        const phoneMatch = searchDigits.length >= 4 && String(r.telefone_destino || '').replace(/\D/g, '').includes(searchDigits);
        if (!hay.includes(search) && !phoneMatch) return false;
      }
      return true;
    })
    .map((r) => {
      const digits = String(r.telefone_destino || '').replace(/\D/g, '');
      const waUrl = (!isLandlineBr(r.telefone_destino) && digits)
        ? `https://wa.me/${digits}?text=${encodeURIComponent(r.mensagem_renderizada || '')}`
        : '';
      return {
        id: r.id,
        cliente_id: r.cliente_id,
        cliente_nome: r.cliente_nome || 'Cliente',
        os_id: r.os_id || null,
        codigo_os: r.codigo_os || null,
        telefone_destino: r.telefone_destino,
        telefone_fmt: formatPhoneBr(r.telefone_destino),
        categoria: r.tpl_gatilho || 'MANUAL',
        status_envio: r.status_envio,
        mensagem_renderizada: r.mensagem_renderizada,
        erro_detalhe: r.erro_detalhe || null,
        criado_em: r.criado_em,
        enviado_em: r.enviado_em || null,
        wa_url: waUrl
      };
    });
}

async function sendViaRestApi(cfg, phoneDigits, text, fetchImpl = globalThis.fetch, media = null) {
  const base = String(cfg.api_base_url || '').replace(/\/+$/, '');
  const provider = String(cfg.api_provider || 'EVOLUTION').toUpperCase();
  const headers = { 'Content-Type': 'application/json' };
  let url = base;
  let body = {};
  const hasMedia = Boolean(media && media.base64);
  const rawInput = hasMedia ? String(media.base64) : '';
  const dataUrl = hasMedia ? (rawInput.startsWith('data:') ? rawInput : `data:image/png;base64,${rawInput}`) : '';
  const rawBase64 = hasMedia ? (rawInput.includes(',') ? rawInput.split(',')[1] : rawInput) : '';

  if (provider === 'EVOLUTION') {
    if (cfg.api_token) headers.apikey = cfg.api_token;
    if (hasMedia) {
      url = `${base}/message/sendMedia/${encodeURIComponent(cfg.api_instance || 'default')}`;
      body = {
        number: phoneDigits,
        mediatype: 'image',
        mimetype: 'image/png',
        caption: text,
        media: rawBase64,
        fileName: media.filename || 'comprovante.png'
      };
    } else {
      url = `${base}/message/sendText/${encodeURIComponent(cfg.api_instance || 'default')}`;
      body = { number: phoneDigits, text };
    }
  } else if (provider === 'ZAPI') {
    if (hasMedia) {
      url = `${base}/instances/${encodeURIComponent(cfg.api_instance || 'default')}/token/${encodeURIComponent(cfg.api_token || '')}/send-image`;
      body = { phone: phoneDigits, image: dataUrl, caption: text };
    } else {
      url = `${base}/instances/${encodeURIComponent(cfg.api_instance || 'default')}/token/${encodeURIComponent(cfg.api_token || '')}/send-text`;
      body = { phone: phoneDigits, message: text };
    }
  } else if (provider === 'META') {
    url = `https://graph.facebook.com/v19.0/${encodeURIComponent(cfg.api_phone_number_id || '')}/messages`;
    if (cfg.api_token) headers.Authorization = `Bearer ${cfg.api_token}`;
    body = { messaging_product: 'whatsapp', to: phoneDigits, type: 'text', text: { body: text } };
  } else {
    if (cfg.api_token) headers.Authorization = `Bearer ${cfg.api_token}`;
    body = hasMedia
      ? { phone: `+${phoneDigits}`, message: text, media_base64: dataUrl, media_type: 'image/png', filename: media.filename || 'comprovante.png' }
      : { phone: `+${phoneDigits}`, message: text };
  }

  const res = await fetchImpl(url, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    throw new Error(`API ${provider} retornou HTTP ${res.status}`);
  }
  return { provider, status: res.status };
}

async function dispatchSmartMessage(db, payload = {}, actor = {}) {
  const settings = getFullSettings(db);
  const cfg = getWhatsappConfig(db);

  let os = null;
  let itemsText = '';
  if (payload.os_id) {
    os = db.prepare(
      `SELECT o.*, c.nome AS cliente_nome, c.telefone_e164
       FROM ordens_servico o JOIN clientes c ON c.id = o.cliente_id
       WHERE o.id = ? AND o.ativo = 1`
    ).get(Number(payload.os_id));
    if (os) {
      const itRow = db.prepare("SELECT GROUP_CONCAT(descricao, ' + ') AS s FROM os_itens WHERE os_id = ? AND ativo = 1").get(os.id);
      itemsText = itRow?.s || '';
    }
  }

  const targetClientId = payload.cliente_id ? Number(payload.cliente_id) : (os ? Number(os.cliente_id) : null);
  const client = targetClientId ? db.prepare('SELECT * FROM clientes WHERE id = ? AND ativo = 1').get(targetClientId) : null;
  const phone = client?.telefone_e164 || os?.telefone_e164 || '';
  if (!phone || RESERVED_PHONES.has(phone)) {
    throw new ValidationError('Cliente nao possui telefone valido para disparo WhatsApp.');
  }

  const gatilho = String(payload.gatilho || 'AO_MARCAR_PRONTO').toUpperCase();
  const domain = os?.dominio || (settings.operation_mode === 'CUTLERY_ONLY' ? 'CUTELARIA' : 'OPTICA');
  const tpl = pickTemplateForTrigger(db, gatilho, domain);
  const vars = buildVarsFromContext({ os, client, settings, wppCfg: cfg, actor, itemsText });
  const fallbacks = {
    COMPROVANTE_INICIO: '{saudacao_horario} {primeiro_nome}! Segue o comprovante de atendimento da sua OS {codigo_os} na {marca}.',
    AO_MARCAR_PRONTO: '{saudacao_horario} {primeiro_nome}! Sua OS {codigo_os} ({marca_modelo}) na {marca} esta pronta para retirada. Saldo: {saldo}.',
    ORCAMENTO: '{saudacao_horario} {primeiro_nome}! O orcamento da sua OS {codigo_os} ({marca_modelo}) ficou pronto: {valor}. Podemos confirmar na {marca}?',
    POS_ENTREGA_DX: '{saudacao_horario} {primeiro_nome}! Como ficou sua peca ({marca_modelo}) retirada na {marca}? Se puder avaliar nosso atendimento: {link_avaliacao}',
    CHECKUP_GARANTIA_D80: '{saudacao_horario} {primeiro_nome}! Faltam {dias_garantia} dias na garantia da OS {codigo_os}. Passe na {marca} para revisao gratuita!',
    REATIVACAO_CICLO: '{saudacao_horario} {primeiro_nome}! Faz um tempo desde sua ultima visita na {marca}. Que tal uma limpeza e revisao cortesia?',
    ANIVERSARIANTE: 'Parabens {primeiro_nome}! A equipe {marca} deseja felicidades e oferece ajuste cortesia no seu mes!'
  };

  const rawList = payload.custom_text ? [String(payload.custom_text)] : tpl?.variacoes_texto;
  const generated = generateUniqueAntiBanMessage(db, {
    dominio: domain,
    variacoes: rawList,
    fallbackPrefix: fallbacks[gatilho] || fallbacks.AO_MARCAR_PRONTO,
    vars
  });

  if (isLandlineBr(phone)) {
    insertQueueLog(db, {
      cliente_id: targetClientId,
      os_id: os?.id || null,
      template_id: tpl?.id || null,
      telefone_destino: phone,
      mensagem_renderizada: generated.message,
      hash_fnv1a: generated.hash_fnv1a,
      prioridade: resolveRulePriority(gatilho)
    });
    const err = new Error('Telefone fixo bloqueado: este numero nao recebe WhatsApp.');
    err.code = 'TELEFONE_FIXO_BLOQUEADO';
    err.statusCode = 400;
    throw err;
  }

  const digits = String(phone).replace(/\D/g, '');
  const waUrl = `https://wa.me/${digits}?text=${encodeURIComponent(generated.message)}`;
  let dispatchedVia = 'WHATSAPP_WEB';
  let statusEnvio = 'LINK_MANUAL';
  let apiError = null;

  const media = payload.media_base64 ? { base64: payload.media_base64, filename: payload.media_filename } : null;
  const hasApiTarget = cfg.api_provider === 'META' ? Boolean(cfg.api_phone_number_id) : Boolean(cfg.api_base_url);
  if (cfg.api_enabled && hasApiTarget && !payload.force_web) {
    try {
      await sendViaRestApi(cfg, digits, generated.message, payload.fetchImpl, media);
      dispatchedVia = `API_${cfg.api_provider}`;
      statusEnvio = 'ENVIADO';
    } catch (err) {
      if (cfg.api_fallback_web === false) {
        const failErr = new Error(`Falha no disparo via API: ${err.message}`);
        failErr.statusCode = 502;
        throw failErr;
      }
      dispatchedVia = 'WEB_FALLBACK';
      apiError = err.message;
    }
  }

  const saved = insertQueueLog(db, {
    cliente_id: targetClientId,
    os_id: os?.id || null,
    template_id: tpl?.id || null,
    telefone_destino: phone,
    mensagem_renderizada: generated.message,
    hash_fnv1a: generated.hash_fnv1a,
    status_envio: statusEnvio,
    prioridade: resolveRulePriority(gatilho),
    erro_detalhe: apiError
  });
  db.prepare("UPDATE whatsapp_fila_logs SET enviado_em = datetime('now', 'localtime') WHERE id = ?").run(saved.id);

  logAudit(db, {
    operadorId: actor.id || null,
    operadorNome: actor.nome || 'SISTEMA',
    modulo: 'WHATSAPP',
    acao: 'DISPARAR_MENSAGEM',
    entidade: 'whatsapp_fila_logs',
    entidadeId: saved.id,
    resumo: `Disparo ${gatilho} via ${dispatchedVia} para ${formatPhoneBr(phone)}`,
    ipOrigem: actor.ipOrigem || '127.0.0.1'
  });

  return {
    ok: true,
    dispatched_via: dispatchedVia,
    has_media: Boolean(media),
    api_error: apiError,
    wa_url: waUrl,
    message: generated.message,
    item: saved,
    cadence: getCadenceStatus(db)
  };
}

async function testApiGatewayConnection(db, overrideCfg = {}, fetchImpl = globalThis.fetch) {
  const cfg = { ...getWhatsappConfig(db), ...overrideCfg };
  const base = String(cfg.api_base_url || '').trim();
  const provider = String(cfg.api_provider || 'EVOLUTION').toUpperCase();
  if (!base && provider !== 'META') {
    return { ok: true, online: false, provider, message: 'Informe a URL Base da API para testar.' };
  }

  const probeUrl = provider === 'META'
    ? `https://graph.facebook.com/v19.0/${encodeURIComponent(cfg.api_phone_number_id || '')}`
    : base;
  try {
    const parsedUrl = new URL(probeUrl);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return { ok: true, online: false, provider, message: 'URL da API invalida (use http:// ou https://).' };
    }
  } catch (_err) {
    return { ok: true, online: false, provider, message: 'URL da API invalida (use http:// ou https://).' };
  }
  try {
    const res = await fetchImpl(probeUrl, { method: 'GET', signal: AbortSignal.timeout(4000) });
    return {
      ok: true,
      online: res.ok || res.status < 500,
      status_code: res.status,
      provider,
      message: `Servidor ${provider} respondeu HTTP ${res.status}.`
    };
  } catch (err) {
    return { ok: true, online: false, provider, message: `API offline ou inacessivel: ${err.message}` };
  }
}

function getWhatsappOverview(db) {
  const cfg = getWhatsappConfig(db);
  return {
    avisos: getBenchNotices(db),
    campanhas: getCampaignOpportunities(db),
    cadence: getCadenceStatus(db),
    business_hours: getBusinessHoursStatus(new Date(), cfg),
    api_status: {
      enabled: Boolean(cfg.api_enabled),
      provider: cfg.api_provider || 'EVOLUTION',
      fallback_web: cfg.api_fallback_web !== false
    },
    tags_catalog: TAG_CATALOG,
    featured_tags: getFeaturedTags(db)
  };
}

module.exports = {
  TAG_CATALOG,
  DEFAULT_FEATURED_TAGS,
  getFeaturedTags,
  saveFeaturedTags,
  getBenchNotices,
  getCampaignOpportunities,
  getCadenceStatus,
  getCommunicationHistory,
  dispatchSmartMessage,
  testApiGatewayConnection,
  getWhatsappOverview
};
