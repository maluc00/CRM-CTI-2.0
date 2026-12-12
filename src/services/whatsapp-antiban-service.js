'use strict';

const crypto = require('node:crypto');
const { ValidationError } = require('./settings-service');
const { isLandlineBr } = require('../utils/phone');

const PRIORITY_BY_TRIGGER = {
  AO_MARCAR_PRONTO: 1,
  ESQUECIDOS_GAVETA: 3,
  CHECKUP_GARANTIA_D80: 3,
  POS_ENTREGA_DX: 5,
  REATIVACAO_CICLO: 5,
  ANIVERSARIANTE: 5
};

const KNOWN_TEMPLATE_VARS = new Set([
  'cliente', 'primeiro_nome', 'codigo_os', 'resumo_servico', 'valor_liquido', 'saldo',
  'chave_pix', 'horario', 'marca', 'link_avaliacao', 'dias_parado', 'dias_garantia',
  'beneficio_aniversario', 'foto_depois_url', 'prazo'
]);

const GREETING_POOLS = {
  OPTICA: ['Ola {primeiro_nome},', 'Oi {primeiro_nome},', 'Tudo bem, {primeiro_nome}?', 'Bom atendimento, {primeiro_nome}.', 'Prezado(a) {primeiro_nome},'],
  CUTELARIA: ['Ola {primeiro_nome},', 'Oi {primeiro_nome},', 'Tudo bem, {primeiro_nome}?', 'Prezado(a) {primeiro_nome},', 'Bom retorno, {primeiro_nome}.'],
  AMBOS: ['Ola {primeiro_nome},', 'Oi {primeiro_nome},', 'Tudo bem, {primeiro_nome}?', 'Prezado(a) {primeiro_nome},']
};

const CLOSING_POOLS = {
  OPTICA: [
    'Qualquer ajuste na armacao ou limpeza de lentes, conte com a equipe {marca}.',
    'Seguimos a disposicao na {marca} para manter seus oculos alinhados.',
    'Conte sempre com a bancada optica da {marca}.'
  ],
  CUTELARIA: [
    'Mantenha o fio e a precisao dos seus instrumentos com a bancada {marca}.',
    'Conte com a {marca} para afiacao tecnica e conservacao do corte.'
  ],
  AMBOS: [
    'Seguimos a disposicao na {marca} para qualquer necessidade.',
    'Conte sempre com o atendimento tecnico da {marca}.'
  ]
};

const SUBTLE_SUFFIXES = [
  'Atendimento tecnico.', 'Protocolo conferido.', 'Equipe de bancada.', 'Canal oficial da oficina.',
  'Registro de atendimento.', 'Balcao tecnico.', 'Confirmacao automatica.', 'Qualidade verificada.'
];

const dbHashMemory = new WeakMap();

function fnv1aHash(text) {
  const bytes = Buffer.from(String(text || ''), 'utf8');
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function buildVarsMap(rawVars = {}) {
  const vars = { ...rawVars };
  if (vars.primeiro_nome === undefined && vars.cliente) vars.primeiro_nome = String(vars.cliente).trim().split(/\s+/)[0] || '';
  if (vars.cliente === undefined && vars.primeiro_nome) vars.cliente = String(vars.primeiro_nome);
  return vars;
}

function renderSpintax(templateStr, rawVars = {}, variantIndex = null) {
  const vars = buildVarsMap(rawVars);
  const protectedVars = [];
  let work = String(templateStr || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
    if (!Object.prototype.hasOwnProperty.call(vars, key) && !KNOWN_TEMPLATE_VARS.has(key)) return match;
    const token = `\x01V${protectedVars.length}\x02`;
    protectedVars.push(vars[key] !== undefined && vars[key] !== null ? String(vars[key]) : '');
    return token;
  });

  const deterministic = Number.isInteger(variantIndex) && variantIndex >= 0;
  let cursor = deterministic ? Number(variantIndex) : 0;
  for (let safety = 0; safety < 200 && /\{[^{}]*\|[^{}]*\}/.test(work); safety += 1) {
    work = work.replace(/\{([^{}]*\|[^{}]*)\}/g, (_full, inner) => {
      const opts = inner.split('|');
      const idx = deterministic ? (cursor % opts.length) : crypto.randomInt(0, opts.length);
      if (deterministic) cursor = Math.floor(cursor / opts.length);
      return opts[idx];
    });
  }

  work = work.replace(/\x01V(\d+)\x02/g, (_f, i) => protectedVars[Number(i)] ?? '');
  return work
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').replace(/\s+([.,!?;:])/g, '$1').trim())
    .join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function getQueueSchemaCaps(db) {
  const names = new Set(db.prepare('PRAGMA table_info(whatsapp_fila_logs)').all().map((c) => c.name));
  return { hasPrioridade: names.has('prioridade'), hasHashFnv1a: names.has('hash_fnv1a') };
}

function resolveRulePriority(gatilho) {
  return PRIORITY_BY_TRIGGER[String(gatilho || '').toUpperCase()] || 5;
}

function getMemoryHashSet(db) {
  if (!db || typeof db !== 'object') return new Set();
  let set = dbHashMemory.get(db);
  if (!set) { set = new Set(); dbHashMemory.set(db, set); }
  return set;
}

function rememberHash(db, hash) {
  if (!db || typeof db !== 'object') return;
  const set = getMemoryHashSet(db);
  set.add(hash);
  if (set.size > 240) set.delete(set.values().next().value);
}

function getRecentQueueHashes(db, externalSet = null) {
  const hashes = new Set(externalSet ? Array.from(externalSet) : []);
  if (db && typeof db.prepare === 'function') {
    const caps = getQueueSchemaCaps(db);
    const cols = caps.hasHashFnv1a ? 'mensagem_renderizada, hash_fnv1a' : 'mensagem_renderizada';
    for (const row of db.prepare(`SELECT ${cols} FROM whatsapp_fila_logs WHERE ativo = 1 ORDER BY id DESC LIMIT 120`).all()) {
      if (row.hash_fnv1a) hashes.add(String(row.hash_fnv1a));
      if (row.mensagem_renderizada) hashes.add(fnv1aHash(row.mensagem_renderizada));
    }
    for (const h of getMemoryHashSet(db)) hashes.add(h);
  }
  return hashes;
}

function generateUniqueAntiBanMessage(db, opts = {}) {
  const variacoes = Array.isArray(opts.variacoes) && opts.variacoes.length > 0
    ? opts.variacoes
    : [opts.fallbackPrefix || 'Atualizacao tecnica da sua ordem de servico {codigo_os} na {marca}.'];
  const vars = buildVarsMap(opts.vars || {});
  const domKey = opts.dominio === 'OPTICA' || opts.dominio === 'CUTELARIA' ? opts.dominio : 'AMBOS';
  const greetings = GREETING_POOLS[domKey];
  const closings = CLOSING_POOLS[domKey];
  const forbidden = getRecentQueueHashes(db, opts.recentHashes);
  const startOffset = crypto.randomInt(0, 4096);

  for (let attempt = 0; attempt < 96; attempt += 1) {
    const seed = startOffset + attempt;
    const body = renderSpintax(variacoes[seed % variacoes.length], vars, seed);
    const hasGreeting = /^(ola|oi\b|tudo bem|bom dia|boa tarde|boa noite|bom atendimento|bom retorno|prezado|parabens)/i.test(body.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
    const hasClosing = /(atenciosamente|disposicao|conte sempre|ate breve|equipe[^.!?]*)[.!?\s]*$/i.test(body.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
    const gText = hasGreeting ? '' : renderSpintax(greetings[(seed + attempt * 3) % greetings.length], vars, seed);
    const cText = hasClosing ? '' : renderSpintax(closings[(seed * 5 + attempt) % closings.length], vars, seed + 1);
    let candidate = [gText, body, cText].filter(Boolean).join(' ').replace(/[ \t]{2,}/g, ' ').trim();
    if (attempt >= 32) candidate = `${candidate} ${SUBTLE_SUFFIXES[(attempt - 32) % SUBTLE_SUFFIXES.length]}`.trim();
    if (attempt >= 64) candidate = `${candidate} [Ref ${(seed % 900) + 100}]`;

    const hash = fnv1aHash(candidate);
    if (!forbidden.has(hash)) {
      rememberHash(db, hash);
      if (opts.recentHashes instanceof Set) opts.recentHashes.add(hash);
      return { message: candidate, hash_fnv1a: hash, variant_index: seed };
    }
  }

  const fallback = `${renderSpintax(variacoes[0], vars, startOffset)} [${crypto.randomBytes(2).toString('hex')}]`;
  const hash = fnv1aHash(fallback);
  rememberHash(db, hash);
  return { message: fallback, hash_fnv1a: hash, variant_index: startOffset };
}

function parseHm(hhmm, fallbackMinutes) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return fallbackMinutes;
  const hh = Number(m[1]); const mm = Number(m[2]);
  return (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) ? hh * 60 + mm : fallbackMinutes;
}

function parseLocalDate(input) {
  if (input instanceof Date && !Number.isNaN(input.getTime())) return new Date(input.getTime());
  if (typeof input === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(input.trim());
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0));
    const parsed = new Date(input.trim());
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

function formatLocalSqlDatetime(dateObj) {
  const d = parseLocalDate(dateObj);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function formatLocalIsoDatetime(dateObj) {
  return formatLocalSqlDatetime(dateObj).replace(' ', 'T');
}

function resolveWindowMinutes(cfg = {}) {
  const startMin = parseHm(cfg.janela_inicio, 510);
  const endMin = parseHm(cfg.janela_fim, 1170);
  return endMin >= startMin ? { startMin, endMin } : { startMin: 510, endMin: 1170 };
}

function isDayAllowed(dateObj, cfg) {
  return !Array.isArray(cfg?.dias_ativos) || cfg.dias_ativos.length === 0 || cfg.dias_ativos.map(Number).includes(dateObj.getDay());
}

function isWithinBusinessHours(dateObj = new Date(), cfg = {}) {
  const d = parseLocalDate(dateObj);
  if (!isDayAllowed(d, cfg)) return false;
  const { startMin, endMin } = resolveWindowMinutes(cfg);
  const nowMin = d.getHours() * 60 + d.getMinutes();
  return nowMin >= startMin && nowMin <= endMin;
}

function nextBusinessWindowDate(dateObj = new Date(), cfg = {}) {
  const d = parseLocalDate(dateObj);
  if (isWithinBusinessHours(d, cfg)) return d;
  const { startMin, endMin } = resolveWindowMinutes(cfg);
  const candidate = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(startMin / 60), startMin % 60, 0);
  if (d.getHours() * 60 + d.getMinutes() > endMin) candidate.setDate(candidate.getDate() + 1);
  for (let i = 0; i < 8; i += 1) {
    if (isDayAllowed(candidate, cfg)) return candidate;
    candidate.setDate(candidate.getDate() + 1);
  }
  return candidate;
}

function getBusinessHoursStatus(dateObj = new Date(), cfg = {}) {
  const d = parseLocalDate(dateObj);
  const p = (n) => String(n).padStart(2, '0');
  const nextDate = nextBusinessWindowDate(d, cfg);
  return {
    within_window: isWithinBusinessHours(d, cfg),
    agora_hhmm: `${p(d.getHours())}:${p(d.getMinutes())}`,
    janela_inicio: /^\d{2}:\d{2}$/.test(String(cfg.janela_inicio || '')) ? cfg.janela_inicio : '08:30',
    janela_fim: /^\d{2}:\d{2}$/.test(String(cfg.janela_fim || '')) ? cfg.janela_fim : '19:30',
    nextBusinessWindowIso: formatLocalIsoDatetime(nextDate)
  };
}

function computeAntiBanSchedule(db, cfg = {}, opts = {}) {
  const minMs = Math.round(Math.max(1, Number(cfg.min_delay_sec ?? 45)) * 1000);
  const maxMs = Math.max(minMs, Math.round(Number(cfg.max_delay_sec ?? 110) * 1000));
  const batchSize = Math.max(1, Math.round(Number(cfg.batch_size ?? 15)));
  const batchPauseMs = Math.max(0, Number(cfg.batch_pause_sec ?? 480)) * 1000;
  const jitterMs = minMs === maxMs ? minMs : crypto.randomInt(minMs, maxMs + 1);

  const pendingCount = Number(db.prepare("SELECT COUNT(*) AS c FROM whatsapp_fila_logs WHERE ativo = 1 AND status_envio = 'FILA'").get()?.c || 0);
  const queuePosition = pendingCount + 1;
  const isBatchPause = queuePosition % batchSize === 0;
  const delayAntibanMs = jitterMs + (isBatchPause ? batchPauseMs : 0);

  const nowDate = opts.now ? parseLocalDate(opts.now) : new Date();
  const caps = getQueueSchemaCaps(db);
  const prio = Number(opts.prioridade || 5);
  const latestSql = prio === 1 && caps.hasPrioridade
    ? db.prepare("SELECT MAX(agendado_para) AS ts FROM whatsapp_fila_logs WHERE ativo = 1 AND status_envio = 'FILA' AND prioridade = 1").get()?.ts
    : (prio > 1 ? db.prepare("SELECT MAX(agendado_para) AS ts FROM whatsapp_fila_logs WHERE ativo = 1 AND status_envio = 'FILA'").get()?.ts : null);

  let anchor = nowDate;
  if (opts.cursorDate instanceof Date && opts.cursorDate > anchor) anchor = opts.cursorDate;
  if (latestSql) { const dbAnchor = parseLocalDate(latestSql); if (dbAnchor > anchor) anchor = dbAnchor; }

  let scheduled = new Date(nextBusinessWindowDate(anchor, cfg).getTime() + delayAntibanMs);
  if (!isWithinBusinessHours(scheduled, cfg)) {
    scheduled = new Date(nextBusinessWindowDate(scheduled, cfg).getTime() + jitterMs);
  }
  return {
    delay_antiban_ms: delayAntibanMs,
    agendado_para: formatLocalSqlDatetime(scheduled),
    scheduled_date: scheduled,
    queue_position: queuePosition,
    is_batch_pause: isBatchPause
  };
}

function queryQueueRows(db, whereSql, params, limit, defaultDomain = 'AMBOS') {
  const caps = getQueueSchemaCaps(db);
  const prioExpr = caps.hasPrioridade ? 'w.prioridade' : '5';
  const hashExpr = caps.hasHashFnv1a ? 'w.hash_fnv1a' : 'NULL AS hash_fnv1a';
  const rows = db.prepare(
    `SELECT w.id, w.cliente_id, w.os_id, w.template_id, w.telefone_destino, w.mensagem_renderizada,
            w.status_envio, ${prioExpr} AS prioridade, ${hashExpr}, w.delay_antiban_ms,
            w.agendado_para, w.enviado_em, w.erro_detalhe, w.criado_em,
            c.nome AS cliente_nome, o.codigo_os, o.dominio AS os_dominio,
            wt.codigo AS template_codigo, wt.gatilho, wt.dominio AS template_dominio
     FROM whatsapp_fila_logs w
     LEFT JOIN clientes c ON c.id = w.cliente_id
     LEFT JOIN ordens_servico o ON o.id = w.os_id
     LEFT JOIN whatsapp_templates wt ON wt.id = w.template_id
     WHERE ${whereSql}
     ORDER BY ${prioExpr} ASC, COALESCE(w.agendado_para, w.criado_em) ASC, w.id DESC
     LIMIT ?`
  ).all(...params, limit);

  return rows.map((r) => ({
    id: r.id, cliente_id: r.cliente_id, cliente_nome: r.cliente_nome || '', os_id: r.os_id || null,
    codigo_os: r.codigo_os || null, dominio: r.os_dominio || r.template_dominio || defaultDomain,
    template_id: r.template_id, template_codigo: r.template_codigo || null, gatilho: r.gatilho || null,
    telefone_destino: r.telefone_destino, mensagem_renderizada: r.mensagem_renderizada,
    status_envio: r.status_envio, prioridade: Number(r.prioridade || 5),
    hash_fnv1a: r.hash_fnv1a || fnv1aHash(r.mensagem_renderizada || ''),
    delay_antiban_ms: Number(r.delay_antiban_ms || 0), agendado_para: r.agendado_para || null,
    enviado_em: r.enviado_em || null, erro_detalhe: r.erro_detalhe || null, criado_em: r.criado_em
  }));
}

function getQueueItemById(db, filaId) {
  return queryQueueRows(db, 'w.id = ? AND w.ativo = 1', [Number(filaId)], 1)[0] || null;
}

function requireQueueItem(db, filaId) {
  const item = getQueueItemById(db, filaId);
  if (!item) { const err = new Error('Item da fila WhatsApp nao encontrado.'); err.statusCode = 404; throw err; }
  return item;
}

function insertQueueLog(db, entry) {
  const caps = getQueueSchemaCaps(db);
  const landline = isLandlineBr(entry.telefone_destino);
  const finalStatus = landline ? 'IGNORADO_FIXO' : (entry.status_envio || 'FILA');
  const erroDetalhe = landline ? 'Telefone fixo bloqueado automaticamente para WhatsApp.' : (entry.erro_detalhe || null);

  const cols = ['cliente_id', 'os_id', 'template_id', 'telefone_destino', 'mensagem_renderizada', 'status_envio', 'delay_antiban_ms', 'agendado_para', 'erro_detalhe'];
  const vals = [
    entry.cliente_id || null, entry.os_id || null, entry.template_id || null, entry.telefone_destino,
    entry.mensagem_renderizada, finalStatus, Math.round(Number(entry.delay_antiban_ms || 0)), entry.agendado_para || null, erroDetalhe
  ];
  if (caps.hasPrioridade) { cols.push('prioridade'); vals.push(Number(entry.prioridade || 5)); }
  if (caps.hasHashFnv1a) { cols.push('hash_fnv1a'); vals.push(entry.hash_fnv1a || fnv1aHash(entry.mensagem_renderizada)); }
  const res = db.prepare(`INSERT INTO whatsapp_fila_logs (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...vals);
  return getQueueItemById(db, Number(res.lastInsertRowid));
}

function listQueueLogs(db, filters = {}) {
  const where = ['w.ativo = 1'];
  const params = [];
  if (Array.isArray(filters.osDomains) && filters.osDomains.length > 0) {
    const domPh = filters.osDomains.map(() => '?').join(', ');
    where.push(`(o.dominio IN (${domPh}) OR (o.id IS NULL AND wt.dominio IN (${domPh}, 'AMBOS')))`);
    params.push(...filters.osDomains, ...filters.osDomains);
  }
  if (filters.status_envio && filters.status_envio !== 'ALL') {
    where.push('w.status_envio = ?');
    params.push(String(filters.status_envio).toUpperCase());
  }
  return queryQueueRows(db, where.join(' AND '), params, Math.max(1, Math.min(500, Number(filters.limit || 200))), filters.defaultDomain || 'AMBOS');
}

function dispatchAssistedItem(db, filaId) {
  const item = requireQueueItem(db, filaId);
  if (item.status_envio === 'CANCELADO') throw new ValidationError('Item cancelado nao pode ser disparado.');
  if (item.status_envio === 'IGNORADO_FIXO' || isLandlineBr(item.telefone_destino)) {
    db.prepare("UPDATE whatsapp_fila_logs SET status_envio = 'IGNORADO_FIXO', erro_detalhe = 'Telefone fixo bloqueado para WhatsApp' WHERE id = ?").run(item.id);
    throw new ValidationError('Telefone fixo bloqueado: este numero nao recebe WhatsApp.');
  }
  const digits = String(item.telefone_destino || '').replace(/\D/g, '');
  if (!digits || digits === '5500000000000' || digits === '5500000000001') {
    throw new ValidationError('Telefone destino invalido para envio WhatsApp.');
  }
  const waUrl = `https://wa.me/${digits}?text=${encodeURIComponent(item.mensagem_renderizada)}`;
  db.prepare("UPDATE whatsapp_fila_logs SET status_envio = 'LINK_MANUAL', enviado_em = datetime('now', 'localtime'), erro_detalhe = NULL WHERE id = ?").run(item.id);
  return { wa_url: waUrl, item: getQueueItemById(db, item.id) };
}

function cancelQueueItem(db, filaId) {
  const item = requireQueueItem(db, filaId);
  if (item.status_envio === 'ENVIADO' || item.status_envio === 'LINK_MANUAL') {
    throw new ValidationError('Mensagem ja enviada nao pode ser cancelada.');
  }
  db.prepare("UPDATE whatsapp_fila_logs SET status_envio = 'CANCELADO' WHERE id = ?").run(item.id);
  return { item: getQueueItemById(db, item.id) };
}

async function processWebhookQueueTick(db, cfgOrOpts = {}, maybeOpts = undefined) {
  const cfg = cfgOrOpts || {};
  const opts = maybeOpts === undefined ? cfg : (maybeOpts || {});
  const emptyRes = (extra) => ({ ok: false, bloqueado_horario: false, processados: 0, enviados: 0, falhas: 0, detalhes: [], ...extra });

  if (String(cfg.modo_disparo || 'ASSISTIDO').toUpperCase() !== 'WEBHOOK_AUTO' && !opts.forceMode) {
    return emptyRes({ skipped: true, motivo: 'MODO_ASSISTIDO_ATIVO' });
  }
  const webhookUrl = String(cfg.webhook_url || '').trim();
  if (!/^https?:\/\/.+/i.test(webhookUrl)) return emptyRes({ skipped: true, motivo: 'WEBHOOK_URL_NAO_CONFIGURADA' });

  const nowDate = opts.now ? parseLocalDate(opts.now) : new Date();
  const hours = getBusinessHoursStatus(nowDate, cfg);
  if (Boolean(opts.forceBlockOutsideWindow) || (!hours.within_window && !opts.forceWindow)) {
    return emptyRes({ bloqueado_horario: true, nextBusinessWindowIso: hours.nextBusinessWindowIso });
  }

  const eligible = listQueueLogs(db, { status_envio: 'FILA', limit: 200 }).slice(0, Math.max(1, Math.round(Number(opts.limit || cfg.batch_size || 15))));
  const fetchFn = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : globalThis.fetch;
  const headers = { 'Content-Type': 'application/json' };
  if (cfg.webhook_token) headers.Authorization = `Bearer ${cfg.webhook_token}`;

  let enviados = 0; let falhas = 0; const detalhes = [];
  for (const item of eligible) {
    if (isLandlineBr(item.telefone_destino)) {
      db.prepare("UPDATE whatsapp_fila_logs SET status_envio = 'IGNORADO_FIXO', erro_detalhe = 'Telefone fixo bloqueado' WHERE id = ?").run(item.id);
      continue;
    }
    try {
      const res = await fetchFn(webhookUrl, {
        method: 'POST', headers,
        body: JSON.stringify({ fila_id: item.id, cliente_nome: item.cliente_nome, codigo_os: item.codigo_os, telefone_destino: item.telefone_destino, mensagem: item.mensagem_renderizada })
      });
      if (res && res.ok) {
        db.prepare("UPDATE whatsapp_fila_logs SET status_envio = 'ENVIADO', enviado_em = datetime('now', 'localtime'), erro_detalhe = NULL WHERE id = ?").run(item.id);
        enviados += 1; detalhes.push({ id: item.id, status: 'ENVIADO' });
      } else {
        const errTxt = `HTTP ${res ? res.status : 'ERRO'}`;
        db.prepare("UPDATE whatsapp_fila_logs SET status_envio = 'FALHA', erro_detalhe = ? WHERE id = ?").run(errTxt, item.id);
        falhas += 1; detalhes.push({ id: item.id, status: 'FALHA', erro: errTxt });
      }
    } catch (err) {
      const errTxt = String(err.message || 'Falha webhook').slice(0, 220);
      db.prepare("UPDATE whatsapp_fila_logs SET status_envio = 'FALHA', erro_detalhe = ? WHERE id = ?").run(errTxt, item.id);
      falhas += 1; detalhes.push({ id: item.id, status: 'FALHA', erro: errTxt });
    }
  }
  return { ok: true, bloqueado_horario: false, processados: eligible.length, enviados, falhas, detalhes };
}

module.exports = {
  PRIORITY_BY_TRIGGER, fnv1aHash, renderSpintax, generateUniqueAntiBanMessage,
  computeAntiBanSchedule, isWithinBusinessHours, getBusinessHoursStatus,
  resolveRulePriority, getQueueItemById, insertQueueLog, listQueueLogs,
  dispatchAssistedItem, cancelQueueItem, processWebhookQueueTick
};
