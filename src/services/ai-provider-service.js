'use strict';

const crypto = require('node:crypto');
const { sealLocalSecret, unsealLocalSecret } = require('../utils/vault-crypto');
const { isPrivateLanIp } = require('../utils/crypto-auth');
const { formatBrl } = require('../utils/money');
const { ValidationError } = require('./settings-service');
const { logAudit } = require('./audit-service');
const { stripPii } = require('./local-ai-service');
const { getBiDashboard } = require('./bi-analytics-service');
const { computePredictiveForecast } = require('./bi-forecast-service');
const { getLatestSnapshotAndInsights } = require('./insights-engine-service');

const CONFIG_KEY = 'ai_provider_config_json';
const VALID_MODES = new Set(['disabled', 'ollama', 'local_openai', 'gemini', 'openai_compatible']);

const MODE_DEFAULTS = {
  disabled: { endpoint: '', model: '' },
  ollama: { endpoint: 'http://localhost:11434', model: 'llama3.2' },
  local_openai: { endpoint: 'http://localhost:1234/v1', model: 'local-model' },
  gemini: { endpoint: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.0-flash' },
  openai_compatible: { endpoint: 'https://api.openai.com/v1', model: 'gpt-4o-mini' }
};

function readRawConfig(db) {
  const row = db.prepare('SELECT valor FROM configuracoes WHERE chave = ?').get(CONFIG_KEY);
  try { return row?.valor ? JSON.parse(row.valor) : {}; } catch (_e) { return {}; }
}

function validateEndpoint(mode, rawUrl) {
  if (mode === 'disabled') return '';
  const fallback = MODE_DEFAULTS[mode]?.endpoint || '';
  const clean = String(rawUrl || fallback).trim();
  let parsed;
  try { parsed = new URL(clean); } catch (_e) { throw new ValidationError('Endpoint de IA invalido.'); }
  const host = String(parsed.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  const isLocal = host === 'localhost' || host.endsWith('.local') || isPrivateLanIp(host);
  if (mode === 'ollama' || mode === 'local_openai') {
    if (!['http:', 'https:'].includes(parsed.protocol) || !isLocal) {
      throw new ValidationError('IA local aceita apenas enderecos locais (localhost ou rede privada LAN).');
    }
  } else if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1'))) {
    throw new ValidationError('API externa de IA exige HTTPS.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function getAiConfig(db) {
  const raw = readRawConfig(db);
  const mode = VALID_MODES.has(raw.mode) ? raw.mode : 'disabled';
  const def = MODE_DEFAULTS[mode] || MODE_DEFAULTS.disabled;
  return {
    mode,
    enabled: mode !== 'disabled',
    endpoint: String(raw.endpoint || def.endpoint || ''),
    model: String(raw.model || def.model || ''),
    has_api_key: Boolean(raw.api_key_sealed)
  };
}

function saveAiConfig(db, dataDir, patch = {}, actor = {}) {
  const current = readRawConfig(db);
  const mode = VALID_MODES.has(patch.mode) ? patch.mode : (VALID_MODES.has(current.mode) ? current.mode : 'disabled');
  const def = MODE_DEFAULTS[mode] || MODE_DEFAULTS.disabled;
  const endpoint = validateEndpoint(mode, patch.endpoint !== undefined ? patch.endpoint : (current.mode === mode ? current.endpoint : def.endpoint));
  const model = String(patch.model !== undefined ? patch.model : (current.mode === mode ? current.model : def.model)).trim().slice(0, 120);

  let apiKeySealed = current.api_key_sealed || '';
  if (patch.clear_api_key === true) {
    apiKeySealed = '';
  } else if (typeof patch.api_key === 'string' && patch.api_key.trim().length > 0) {
    apiKeySealed = sealLocalSecret(patch.api_key.trim(), dataDir);
  }

  const next = { mode, endpoint, model, api_key_sealed: apiKeySealed };
  db.prepare(
    `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em)
     VALUES (?, ?, 'Configuracao do gateway generico de IA (chave selada)', datetime('now', 'localtime'))
     ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = datetime('now', 'localtime')`
  ).run(CONFIG_KEY, JSON.stringify(next));

  logAudit(db, {
    operadorId: actor.id || null,
    operadorNome: actor.nome || 'SISTEMA',
    modulo: 'CONFIG',
    acao: 'ATUALIZAR_IA_GATEWAY',
    entidade: 'configuracoes',
    entidadeId: CONFIG_KEY,
    resumo: `Gateway IA atualizado: modo=${mode}, modelo=${model || '-'}`,
    ipOrigem: actor.ipOrigem || '127.0.0.1'
  });

  return getAiConfig(db);
}

function buildAnonymizedContext(db, { modulo = 'GERAL', query = {} } = {}) {
  const mod = String(modulo || 'GERAL').toUpperCase();
  const dash = getBiDashboard(db, query || {});
  const forecast = computePredictiveForecast(db, query || {});
  const { snapshot, insights } = getLatestSnapshotAndInsights(db, { dominio: query?.dominio });
  const k = dash.kpis || {};
  const top5 = (dash.abc?.itens || []).slice(0, 5)
    .map((it) => `${it.servico} (${it.classe}: ${formatBrl(it.receita)}, ${it.qnt} un.)`).join('; ');
  const insLines = (insights || []).slice(0, 6)
    .map((i) => `[${i.severidade.toUpperCase()}] ${i.titulo} — ${i.resumo}`).join('\n');

  const rawText = [
    `Modulo atual: ${mod} | Periodo: ${dash.periodo?.label || '-'} | Operacao: ${dash.operation_mode}`,
    `Receita Bruta: ${formatBrl(k.receita_bruta)} | Taxas Cartao: ${formatBrl(k.taxas_cartao)} | Receita Liquida: ${formatBrl(k.receita_liquida)}`,
    `Custo BOM: ${formatBrl(k.custo_bom_total)} | Despesas Pagas: ${formatBrl(k.despesas_pagas)} | Fixas: ${formatBrl(k.custos_fixos_periodo || k.despesas_fixas)}`,
    `Lucro Liquido Real: ${formatBrl(k.lucro_liquido_real)} | PA: ${k.pa} | DT: ${k.dt} | TMD: ${formatBrl(k.tmd)} | Ticket PA: ${formatBrl(k.ticket_medio_pa)}`,
    `Retrabalho: ${k.retrabalho_qtd || 0} OS (${formatBrl(k.custo_nao_qualidade)})`,
    `Ponto de Equilibrio: ${formatBrl(dash.goals_breakeven?.ponto_equilibrio)} | Previsao Realista: ${formatBrl(forecast?.cenarios?.realista?.receita_projetada)}`,
    `Top 5 Servicos: ${top5 || 'Nenhum'}`,
    snapshot ? `Snapshot salvo em: ${snapshot.calculado_em} (${snapshot.periodo_tipo} ${snapshot.periodo_ref})` : 'Sem snapshot salvo ainda.',
    insLines ? `Insights ativos:\n${insLines}` : 'Sem insights ativos no momento.'
  ].join('\n');

  return stripPii(rawText);
}

function buildPrompt(contextText, modulo, question) {
  const safeQ = stripPii(String(question || '').trim()).slice(0, 400);
  const task = safeQ || 'Resuma a saude da oficina em 3 pontos objetivos e sugira 1 acao pratica.';
  return [
    'Voce e um consultor financeiro e operacional para uma oficina local (optica/cutelaria).',
    'Responda em portugues claro, direto e objetivo. Nao invente numeros nem clientes.',
    'Use exclusivamente os dados agregados anonimizados abaixo (sem PII):',
    '',
    contextText,
    '',
    `Contexto: ${String(modulo || 'GERAL').toUpperCase()}`,
    `Pergunta: ${task}`
  ].join('\n');
}

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs = 18000) {
  const fn = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try { return await fn(url, { ...options, signal: ctrl.signal }); } finally { clearTimeout(timer); }
}

async function askAiAssistant(db, dataDir, payload = {}, actor = {}, fetchImpl = null) {
  const raw = readRawConfig(db);
  const cfg = getAiConfig(db);
  if (!cfg.enabled) {
    return { ok: false, disabled: true, error: 'Assistente de IA desativado. Ative em Configurações > Minha Oficina > Opções Avançadas.' };
  }
  const requiresKey = cfg.mode === 'gemini' || cfg.mode === 'openai_compatible';
  const apiKey = raw.api_key_sealed ? unsealLocalSecret(raw.api_key_sealed, dataDir) : '';
  if (requiresKey && !apiKey) {
    return { ok: false, error: 'Chave de API não configurada para o provedor selecionado.' };
  }

  const modulo = String(payload.modulo || 'GERAL').toUpperCase();
  const question = stripPii(String(payload.question || '').trim()).slice(0, 400);
  const contextText = buildAnonymizedContext(db, { modulo, query: payload.query || {} });
  const prompt = buildPrompt(contextText, modulo, question);
  const contextHash = crypto.createHash('sha256').update(`${cfg.mode}|${cfg.model}|${modulo}|${question}|${contextText}`).digest('hex').slice(0, 32);

  if (!payload.skipCache) {
    const cached = db.prepare(
      `SELECT * FROM ia_conversas WHERE context_hash = ? AND criado_em >= datetime('now', 'localtime', '-30 minutes') ORDER BY id DESC LIMIT 1`
    ).get(contextHash);
    if (cached) {
      return { ok: true, cached: true, provider: cached.provedor, model: cached.modelo, reply: cached.resposta, context_preview: contextText };
    }
  }

  try {
    let reply = '';
    if (cfg.mode === 'gemini') {
      const url = `${cfg.endpoint}/models/${encodeURIComponent(cfg.model)}:generateContent`;
      const res = await fetchWithTimeout(fetchImpl, url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 700 }
        })
      });
      if (!res.ok) return { ok: false, error: `Erro HTTP ${res.status} ao consultar Gemini.` };
      const data = await res.json();
      reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    } else if (cfg.mode === 'openai_compatible' || cfg.mode === 'local_openai') {
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      const res = await fetchWithTimeout(fetchImpl, `${cfg.endpoint}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: cfg.model,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.3
        })
      });
      if (!res.ok) return { ok: false, error: `Erro HTTP ${res.status} ao consultar provedor OpenAI-compatible.` };
      const data = await res.json();
      reply = data?.choices?.[0]?.message?.content || '';
    } else {
      const res = await fetchWithTimeout(fetchImpl, `${cfg.endpoint}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: cfg.model, prompt, stream: false })
      });
      if (!res.ok) return { ok: false, error: `Erro HTTP ${res.status} ao consultar Ollama local.` };
      const data = await res.json();
      reply = data?.response || '';
    }

    const safeReply = stripPii(String(reply || '').trim());
    if (!safeReply) return { ok: false, error: 'O provedor retornou uma resposta vazia.' };

    db.prepare(
      `INSERT INTO ia_conversas (contexto_modulo, pergunta, resposta, context_hash, provedor, modelo, operador_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(modulo, question || 'Resumo automatico', safeReply, contextHash, cfg.mode, cfg.model, actor.id || null);

    return { ok: true, cached: false, provider: cfg.mode, model: cfg.model, reply: safeReply, context_preview: contextText };
  } catch (err) {
    return { ok: false, offline: true, error: err.message || 'Falha ao conectar no provedor de IA.' };
  }
}

function listAiHistory(db, limit = 20) {
  const safeLim = Math.max(1, Math.min(50, Number(limit || 20)));
  const rows = db.prepare(
    'SELECT id, contexto_modulo, pergunta, resposta, provedor, modelo, criado_em FROM ia_conversas ORDER BY id DESC LIMIT ?'
  ).all(safeLim);
  return { history: rows };
}

module.exports = {
  MODE_DEFAULTS,
  getAiConfig,
  saveAiConfig,
  buildAnonymizedContext,
  askAiAssistant,
  listAiHistory
};
