'use strict';

const { ValidationError, getFullSettings } = require('./settings-service');
const { logAudit } = require('./audit-service');
const { formatPhoneBr, isLandlineBr } = require('../utils/phone');
const {
  generateUniqueAntiBanMessage,
  computeAntiBanSchedule,
  getBusinessHoursStatus,
  resolveRulePriority,
  insertQueueLog,
  listQueueLogs
} = require('./whatsapp-antiban-service');

const RESERVED_PHONES = new Set(['+5500000000000', '+5500000000001']);

const DEFAULT_WPP_CONFIG = {
  modo_disparo: 'ASSISTIDO',
  janela_inicio: '08:30',
  janela_fim: '19:30',
  min_delay_sec: 45,
  max_delay_sec: 110,
  batch_size: 15,
  batch_pause_sec: 480,
  dias_ativos: [1, 2, 3, 4, 5, 6],
  webhook_url: '',
  google_review_url: '',
  dias_esquecidos: 7,
  dias_pos_entrega: 3,
  dias_garantia_checkup: 80,
  dias_reativacao: 180,
  api_enabled: false,
  api_provider: 'EVOLUTION',
  api_base_url: '',
  api_instance: '',
  api_token: '',
  api_phone_number_id: '',
  api_fallback_web: true
};

function parseJsonSafe(raw, fb) {
  try { return raw ? JSON.parse(raw) : fb; } catch (_e) { return fb; }
}

function getWhatsappConfig(db) {
  const row = db.prepare("SELECT valor FROM configuracoes WHERE chave = 'whatsapp_config_json'").get();
  return { ...DEFAULT_WPP_CONFIG, ...parseJsonSafe(row?.valor, {}) };
}

function saveWhatsappConfig(db, patch = {}, actor = {}) {
  const cur = getWhatsappConfig(db);
  const next = {
    ...cur,
    modo_disparo: patch.modo_disparo === 'WEBHOOK_AUTO' ? 'WEBHOOK_AUTO' : (patch.modo_disparo === 'ASSISTIDO' ? 'ASSISTIDO' : cur.modo_disparo),
    janela_inicio: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(patch.janela_inicio || '')) ? patch.janela_inicio : cur.janela_inicio,
    janela_fim: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(patch.janela_fim || '')) ? patch.janela_fim : cur.janela_fim,
    min_delay_sec: patch.min_delay_sec !== undefined ? Math.max(5, Number(patch.min_delay_sec)) : cur.min_delay_sec,
    max_delay_sec: patch.max_delay_sec !== undefined ? Math.max(5, Number(patch.max_delay_sec)) : cur.max_delay_sec,
    batch_size: patch.batch_size !== undefined ? Math.max(1, Number(patch.batch_size)) : cur.batch_size,
    batch_pause_sec: patch.batch_pause_sec !== undefined ? Math.max(0, Number(patch.batch_pause_sec)) : cur.batch_pause_sec,
    webhook_url: patch.webhook_url !== undefined ? String(patch.webhook_url || '').trim().slice(0, 260) : cur.webhook_url,
    google_review_url: patch.google_review_url !== undefined ? String(patch.google_review_url || '').trim().slice(0, 260) : cur.google_review_url,
    dias_esquecidos: patch.dias_esquecidos !== undefined ? Math.max(1, Number(patch.dias_esquecidos)) : cur.dias_esquecidos,
    dias_pos_entrega: patch.dias_pos_entrega !== undefined ? Math.max(1, Number(patch.dias_pos_entrega)) : cur.dias_pos_entrega,
    dias_garantia_checkup: patch.dias_garantia_checkup !== undefined ? Math.max(30, Number(patch.dias_garantia_checkup)) : cur.dias_garantia_checkup,
    dias_reativacao: patch.dias_reativacao !== undefined ? Math.max(30, Number(patch.dias_reativacao)) : cur.dias_reativacao,
    api_enabled: patch.api_enabled !== undefined ? Boolean(patch.api_enabled) : Boolean(cur.api_enabled),
    api_provider: ['EVOLUTION', 'ZAPI', 'META', 'WEBHOOK'].includes(String(patch.api_provider || '').toUpperCase())
      ? String(patch.api_provider).toUpperCase()
      : cur.api_provider,
    api_base_url: patch.api_base_url !== undefined ? String(patch.api_base_url || '').trim().slice(0, 260) : cur.api_base_url,
    api_instance: patch.api_instance !== undefined ? String(patch.api_instance || '').trim().slice(0, 120) : cur.api_instance,
    api_token: patch.api_token !== undefined ? String(patch.api_token || '').trim().slice(0, 260) : cur.api_token,
    api_phone_number_id: patch.api_phone_number_id !== undefined ? String(patch.api_phone_number_id || '').trim().slice(0, 80) : cur.api_phone_number_id,
    api_fallback_web: patch.api_fallback_web !== undefined ? Boolean(patch.api_fallback_web) : cur.api_fallback_web !== false
  };
  db.transaction(() => {
    db.prepare(
      `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em)
       VALUES ('whatsapp_config_json', ?, 'Configuracoes das 6 reguas e anti-ban WhatsApp', datetime('now', 'localtime'))
       ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = datetime('now', 'localtime')`
    ).run(JSON.stringify(next));
    logAudit(db, {
      operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
      modulo: 'WHATSAPP', acao: 'ATUALIZAR_CONFIG_WPP', entidade: 'configuracoes', entidadeId: 'whatsapp_config_json',
      resumo: `Configuracoes WhatsApp atualizadas (modo ${next.modo_disparo})`, ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();
  return next;
}

function getAllowedDomainsForMode(operationMode) {
  if (operationMode === 'OPTICAL_ONLY') return ['OPTICA', 'AMBOS'];
  if (operationMode === 'CUTLERY_ONLY') return ['CUTELARIA', 'AMBOS'];
  return ['OPTICA', 'CUTELARIA', 'AMBOS'];
}

function listTemplates(db) {
  const { operation_mode } = getFullSettings(db);
  const allowed = getAllowedDomainsForMode(operation_mode);
  const ph = allowed.map(() => '?').join(', ');
  return db.prepare(`SELECT * FROM whatsapp_templates WHERE ativo = 1 AND dominio IN (${ph}) ORDER BY id ASC`).all(...allowed).map((t) => ({
    ...t,
    variacoes_texto: parseJsonSafe(t.variacoes_texto_json, [])
  }));
}

function saveTemplate(db, payload = {}, id = null, actor = {}) {
  const titulo = String(payload.titulo || '').trim();
  if (titulo.length < 2) throw new ValidationError('Titulo do template obrigatorio.');
  const gatilho = String(payload.gatilho || 'MANUAL').trim().toUpperCase();
  const dominio = ['OPTICA', 'CUTELARIA', 'AMBOS'].includes(String(payload.dominio || 'AMBOS').toUpperCase())
    ? String(payload.dominio).toUpperCase() : 'AMBOS';
  const variacoes = Array.isArray(payload.variacoes_texto)
    ? payload.variacoes_texto.map((s) => String(s || '').trim()).filter(Boolean)
    : [String(payload.texto || '').trim()].filter(Boolean);
  if (variacoes.length === 0) throw new ValidationError('Informe ao menos uma variacao de texto.');
  const codigo = String(payload.codigo || `TPL_${gatilho}_${Date.now().toString().slice(-4)}`).trim().toUpperCase();

  let targetId = id ? Number(id) : null;
  db.transaction(() => {
    if (targetId) {
      db.prepare('UPDATE whatsapp_templates SET titulo = ?, dominio = ?, gatilho = ?, variacoes_texto_json = ? WHERE id = ?')
        .run(titulo, dominio, gatilho, JSON.stringify(variacoes), targetId);
    } else {
      const res = db.prepare('INSERT INTO whatsapp_templates (codigo, titulo, dominio, gatilho, variacoes_texto_json) VALUES (?, ?, ?, ?, ?)')
        .run(codigo, titulo, dominio, gatilho, JSON.stringify(variacoes));
      targetId = Number(res.lastInsertRowid);
    }
    logAudit(db, {
      operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
      modulo: 'WHATSAPP', acao: id ? 'EDITAR_TEMPLATE' : 'CRIAR_TEMPLATE',
      entidade: 'whatsapp_templates', entidadeId: targetId,
      resumo: `Template ${titulo} (${gatilho}) salvo`, ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();
  const row = db.prepare('SELECT * FROM whatsapp_templates WHERE id = ?').get(targetId);
  return { ...row, variacoes_texto: parseJsonSafe(row.variacoes_texto_json, []) };
}

function pickTemplateForTrigger(db, gatilho, dominio) {
  const row = db.prepare(
    `SELECT * FROM whatsapp_templates
     WHERE ativo = 1 AND gatilho = ? AND dominio IN (?, 'AMBOS')
     ORDER BY CASE WHEN dominio = ? THEN 0 ELSE 1 END, id ASC LIMIT 1`
  ).get(gatilho, dominio || 'OPTICA', dominio || 'OPTICA');
  if (!row) return null;
  return { ...row, variacoes_texto: parseJsonSafe(row.variacoes_texto_json, []) };
}

function hasRecentDispatch(db, { osId, clienteId, gatilho }) {
  if (osId) {
    const row = db.prepare(
      `SELECT w.id FROM whatsapp_fila_logs w
       LEFT JOIN whatsapp_templates t ON t.id = w.template_id
       WHERE w.os_id = ? AND w.ativo = 1 AND w.status_envio != 'CANCELADO'
         AND (? = '' OR COALESCE(t.gatilho, '') = ?)
       LIMIT 1`
    ).get(Number(osId), gatilho || '', gatilho || '');
    return Boolean(row);
  }
  const row = db.prepare(
    `SELECT w.id FROM whatsapp_fila_logs w
     LEFT JOIN whatsapp_templates t ON t.id = w.template_id
     WHERE w.cliente_id = ? AND w.ativo = 1 AND w.status_envio != 'CANCELADO'
       AND COALESCE(t.gatilho, '') = ? AND date(w.criado_em) >= date('now', 'localtime', '-30 days')
     LIMIT 1`
  ).get(Number(clienteId), gatilho || '');
  return Boolean(row);
}

function enqueueOrderReadyMessage(db, osId, actor = {}) {
  const os = db.prepare(
    `SELECT o.*, c.nome AS cliente_nome, c.telefone_e164
     FROM ordens_servico o JOIN clientes c ON c.id = o.cliente_id
     WHERE o.id = ? AND o.ativo = 1`
  ).get(Number(osId));
  if (!os) {
    const err = new Error('Ordem de servico nao encontrada.');
    err.statusCode = 404;
    throw err;
  }
  if (RESERVED_PHONES.has(os.telefone_e164)) {
    throw new ValidationError('Cliente avulso ou historico nao possui WhatsApp valido para aviso.');
  }

  const settings = getFullSettings(db);
  const wppCfg = getWhatsappConfig(db);
  const tpl = pickTemplateForTrigger(db, 'AO_MARCAR_PRONTO', os.dominio);
  const vars = {
    cliente: os.cliente_nome,
    codigo_os: os.codigo_os,
    marca: settings.brand_name,
    saldo: Number(os.saldo_devedor || 0) > 0 ? `R$ ${Number(os.saldo_devedor).toFixed(2).replace('.', ',')}` : 'Quitado',
    chave_pix: settings.pix_key || 'Solicitar no balcao'
  };
  const msg = generateUniqueAntiBanMessage(db, {
    dominio: os.dominio,
    variacoes: tpl?.variacoes_texto,
    fallbackPrefix: 'Ola {primeiro_nome}, sua OS {codigo_os} na {marca} esta pronta para retirada. Saldo: {saldo}.',
    vars
  });
  const sched = computeAntiBanSchedule(db, wppCfg, { prioridade: 1 });
  const item = insertQueueLog(db, {
    cliente_id: os.cliente_id,
    os_id: os.id,
    template_id: tpl?.id || null,
    telefone_destino: os.telefone_e164,
    mensagem_renderizada: msg.message,
    hash_fnv1a: msg.hash_fnv1a,
    prioridade: 1,
    delay_antiban_ms: sched.delay_antiban_ms,
    agendado_para: sched.agendado_para
  });

  logAudit(db, {
    operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
    modulo: 'WHATSAPP', acao: 'ENFILEIRAR_AVISO_OS', entidade: 'whatsapp_fila_logs', entidadeId: item.id,
    resumo: `Aviso ${os.codigo_os} -> ${item.status_envio} (${formatPhoneBr(os.telefone_e164)})`,
    ipOrigem: actor.ipOrigem || '127.0.0.1'
  });
  return item;
}

function runAllSixRulers(db, _opts = {}, actor = {}) {
  const settings = getFullSettings(db);
  const cfg = getWhatsappConfig(db);
  const allowedDomains = settings.operation_mode === 'OPTICAL_ONLY'
    ? ['OPTICA'] : (settings.operation_mode === 'CUTLERY_ONLY' ? ['CUTELARIA'] : ['OPTICA', 'CUTELARIA']);
  const domPh = allowedDomains.map(() => '?').join(', ');

  let enqueued = 0; let skippedLandline = 0;
  const recentHashes = new Set();

  const tryEnqueue = ({ cliente_id, os_id, dominio, telefone_e164, gatilho, vars, fallback }) => {
    if (!telefone_e164 || RESERVED_PHONES.has(telefone_e164)) return;
    if (hasRecentDispatch(db, { osId: os_id, clienteId: cliente_id, gatilho })) return;
    const tpl = pickTemplateForTrigger(db, gatilho, dominio);
    const prio = resolveRulePriority(gatilho);
    const msg = generateUniqueAntiBanMessage(db, { dominio, variacoes: tpl?.variacoes_texto, fallbackPrefix: fallback, vars, recentHashes });
    const sched = computeAntiBanSchedule(db, cfg, { prioridade: prio });
    const row = insertQueueLog(db, {
      cliente_id, os_id, template_id: tpl?.id || null, telefone_destino: telefone_e164,
      mensagem_renderizada: msg.message, hash_fnv1a: msg.hash_fnv1a, prioridade: prio,
      delay_antiban_ms: sched.delay_antiban_ms, agendado_para: sched.agendado_para
    });
    if (row.status_envio === 'IGNORADO_FIXO') skippedLandline += 1;
    else enqueued += 1;
  };

  // Regua 1 & 2: Prontos e Esquecidos na Gaveta
  const prontas = db.prepare(
    `SELECT o.id, o.codigo_os, o.cliente_id, o.dominio, o.saldo_devedor, o.pronto_em, c.nome, c.telefone_e164
     FROM ordens_servico o JOIN clientes c ON c.id = o.cliente_id
     WHERE o.ativo = 1 AND c.ativo = 1 AND o.status = 'PRONTO' AND o.dominio IN (${domPh})`
  ).all(...allowedDomains);
  for (const o of prontas) {
    const dias = o.pronto_em ? Math.floor((Date.now() - new Date(o.pronto_em).getTime()) / 86400000) : 0;
    const gat = dias >= cfg.dias_esquecidos ? 'ESQUECIDOS_GAVETA' : 'AO_MARCAR_PRONTO';
    tryEnqueue({
      cliente_id: o.cliente_id, os_id: o.id, dominio: o.dominio, telefone_e164: o.telefone_e164, gatilho: gat,
      vars: { cliente: o.nome, codigo_os: o.codigo_os, marca: settings.brand_name, dias_parado: dias, saldo: `R$ ${Number(o.saldo_devedor || 0).toFixed(2)}` },
      fallback: 'Ola {primeiro_nome}, sua OS {codigo_os} encontra-se pronta para retirada na {marca}.'
    });
  }

  // Regua 3 & 4: Pos-entrega e Check-up Garantia D80
  const entregues = db.prepare(
    `SELECT o.id, o.codigo_os, o.cliente_id, o.dominio, o.entregue_em, c.nome, c.telefone_e164
     FROM ordens_servico o JOIN clientes c ON c.id = o.cliente_id
     WHERE o.ativo = 1 AND c.ativo = 1 AND o.status = 'ENTREGUE' AND o.entregue_em IS NOT NULL AND o.dominio IN (${domPh})`
  ).all(...allowedDomains);
  for (const o of entregues) {
    const dias = Math.floor((Date.now() - new Date(o.entregue_em).getTime()) / 86400000);
    if (dias >= cfg.dias_pos_entrega && dias <= 30) {
      tryEnqueue({
        cliente_id: o.cliente_id, os_id: o.id, dominio: o.dominio, telefone_e164: o.telefone_e164, gatilho: 'POS_ENTREGA_DX',
        vars: { cliente: o.nome, codigo_os: o.codigo_os, marca: settings.brand_name },
        fallback: 'Ola {primeiro_nome}, tudo certo com o servico da OS {codigo_os} na {marca}?'
      });
    } else if (dias >= Math.max(70, cfg.dias_garantia_checkup - 5) && dias <= 90) {
      tryEnqueue({
        cliente_id: o.cliente_id, os_id: o.id, dominio: o.dominio, telefone_e164: o.telefone_e164, gatilho: 'CHECKUP_GARANTIA_D80',
        vars: { cliente: o.nome, codigo_os: o.codigo_os, marca: settings.brand_name, dias_garantia: 90 - dias },
        fallback: 'Ola {primeiro_nome}, sua garantia da OS {codigo_os} esta nos ultimos dias. Passe na {marca} para revisao gratuita.'
      });
    }
  }

  // Regua 5 & 6: Reativacao e Aniversariantes
  const mmdd = db.prepare("SELECT substr(date('now', 'localtime'), 6, 5) AS md").get().md;
  const clientes = db.prepare("SELECT id, nome, telefone_e164, data_nascimento, ultima_visita_em FROM clientes WHERE ativo = 1").all();
  for (const c of clientes) {
    if (c.data_nascimento && c.data_nascimento.slice(5, 10) === mmdd) {
      tryEnqueue({
        cliente_id: c.id, os_id: null, dominio: allowedDomains[0], telefone_e164: c.telefone_e164, gatilho: 'ANIVERSARIANTE',
        vars: { cliente: c.nome, marca: settings.brand_name },
        fallback: 'Parabens {primeiro_nome}! A equipe {marca} deseja felicidades e oferece ajuste cortesia no seu mes.'
      });
    } else if (c.ultima_visita_em) {
      const idleDays = Math.floor((Date.now() - new Date(c.ultima_visita_em).getTime()) / 86400000);
      if (idleDays >= cfg.dias_reativacao) {
        tryEnqueue({
          cliente_id: c.id, os_id: null, dominio: allowedDomains[0], telefone_e164: c.telefone_e164, gatilho: 'REATIVACAO_CICLO',
          vars: { cliente: c.nome, marca: settings.brand_name },
          fallback: 'Ola {primeiro_nome}, faz um tempo desde sua ultima visita a {marca}. Que tal uma limpeza ultrassonica gratuita?'
        });
      }
    }
  }

  logAudit(db, {
    operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
    modulo: 'WHATSAPP', acao: 'EXECUTAR_6_REGUAS', entidade: 'whatsapp_fila_logs', entidadeId: String(enqueued),
    resumo: `6 Reguas executadas: ${enqueued} enfileirados, ${skippedLandline} fixos bloqueados`, ipOrigem: actor.ipOrigem || '127.0.0.1'
  });

  return { ok: true, enfileirados: enqueued, ignorados_fixo: skippedLandline, business_hours: getBusinessHoursStatus(new Date(), cfg) };
}

function recordNpsResponse(db, payload = {}, actor = {}) {
  const nota = Number(payload.nota);
  if (![1, 2, 3].includes(nota)) throw new ValidationError('Nota NPS deve ser 1 (Detrator), 2 (Neutro) ou 3 (Promotor).');
  const osId = payload.os_id ? Number(payload.os_id) : null;
  let clienteId = payload.cliente_id ? Number(payload.cliente_id) : null;
  if (!clienteId && osId) {
    clienteId = db.prepare('SELECT cliente_id FROM ordens_servico WHERE id = ?').get(osId)?.cliente_id || null;
  }

  const classificacao = nota === 3 ? 'PROMOTOR' : (nota === 2 ? 'NEUTRO' : 'DETRATOR');
  const resolved = nota === 1 ? 0 : 1;
  const comentario = String(payload.comentario || '').trim().slice(0, 400);
  const wppCfg = getWhatsappConfig(db);

  let npsId = 0;
  db.transaction(() => {
    const res = db.prepare(
      `INSERT INTO nps_respostas (os_id, cliente_id, nota, classificacao, comentario, alerta_resolvido, resolvido_por_id, resolvido_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now', 'localtime') ELSE NULL END)`
    ).run(osId, clienteId, nota, classificacao, comentario, resolved, resolved ? (actor.id || null) : null, resolved);
    npsId = Number(res.lastInsertRowid);

    logAudit(db, {
      operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
      modulo: 'NPS', acao: 'REGISTRAR_NPS', entidade: 'nps_respostas', entidadeId: npsId,
      resumo: `NPS ${classificacao} (nota ${nota})${osId ? ` OS #${osId}` : ''}`, ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  const googleUrl = nota === 3 ? (wppCfg.google_review_url || '') : null;
  const acaoRecomendada = nota === 3 ? 'ENVIAR_GOOGLE_REVIEW' : (nota === 2 ? 'ENVIAR_CORTESIA' : 'CONTENCAO_IMEDIATA');

  return {
    nps: db.prepare('SELECT * FROM nps_respostas WHERE id = ?').get(npsId),
    classificacao,
    acao_recomendada: acaoRecomendada,
    google_review_bloqueado: nota !== 3,
    google_review_url: googleUrl
  };
}

function listNpsResponses(db, { onlyOpenAlerts = false } = {}) {
  const where = onlyOpenAlerts ? "WHERE n.classificacao = 'DETRATOR' AND n.alerta_resolvido = 0" : '';
  return db.prepare(
    `SELECT n.*, c.nome AS cliente_nome, c.telefone_e164, o.codigo_os
     FROM nps_respostas n
     LEFT JOIN clientes c ON c.id = n.cliente_id
     LEFT JOIN ordens_servico o ON o.id = n.os_id
     ${where}
     ORDER BY n.alerta_resolvido ASC, n.id DESC LIMIT 60`
  ).all();
}

function resolveNpsAlert(db, npsId, actor = {}) {
  const row = db.prepare('SELECT * FROM nps_respostas WHERE id = ?').get(Number(npsId));
  if (!row) {
    const err = new Error('Registro NPS nao encontrado.');
    err.statusCode = 404;
    throw err;
  }
  db.transaction(() => {
    db.prepare("UPDATE nps_respostas SET alerta_resolvido = 1, resolvido_por_id = ?, resolvido_em = datetime('now', 'localtime') WHERE id = ?")
      .run(actor.id || null, row.id);
    logAudit(db, {
      operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
      modulo: 'NPS', acao: 'CONTER_DETRATOR', entidade: 'nps_respostas', entidadeId: row.id,
      resumo: `Alerta detrator NPS #${row.id} resolvido`, ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();
  return db.prepare('SELECT * FROM nps_respostas WHERE id = ?').get(row.id);
}

function listFilteredQueue(db, query = {}) {
  const { operation_mode } = getFullSettings(db);
  const osDomains = operation_mode === 'OPTICAL_ONLY' ? ['OPTICA'] : (operation_mode === 'CUTLERY_ONLY' ? ['CUTELARIA'] : null);
  return {
    items: listQueueLogs(db, { osDomains, status_envio: query.status, limit: query.limit }),
    business_hours: getBusinessHoursStatus(new Date(), getWhatsappConfig(db))
  };
}

module.exports = {
  RESERVED_PHONES,
  getWhatsappConfig,
  saveWhatsappConfig,
  listTemplates,
  saveTemplate,
  pickTemplateForTrigger,
  enqueueOrderReadyMessage,
  runAllSixRulers,
  recordNpsResponse,
  listNpsResponses,
  resolveNpsAlert,
  listFilteredQueue
};
