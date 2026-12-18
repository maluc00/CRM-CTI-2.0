'use strict';

const { getFullSettings, updateSettings, ValidationError } = require('./settings-service');
const { isPrivateLanIp } = require('../utils/crypto-auth');
const { getBiDashboard } = require('./bi-analytics-service');
const { computePredictiveForecast } = require('./bi-forecast-service');

function assertLocalEndpoint(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch (_err) {
    throw new ValidationError('Endpoint da IA local invalido.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new ValidationError('Endpoint da IA local deve comecar com http:// ou https://');
  }
  const host = String(parsed.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  const isLocal = host === 'localhost' || host.endsWith('.local') || isPrivateLanIp(host);
  if (!isLocal) {
    throw new ValidationError('IA local aceita apenas enderecos locais (localhost ou rede privada LAN).');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function stripPii(rawText) {
  return String(rawText || '')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[CPF_REMOVIDO]')
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '[CNPJ_REMOVIDO]')
    .replace(/(?:\+?55\s?)?(?:\(?\d{2}\)?\s?)?\d{4,5}[-\s]?\d{4}\b/g, '[TELEFONE_REMOVIDO]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL_REMOVIDO]');
}

function getLocalAiConfig(db) {
  const cfg = getFullSettings(db).ia_local_config || {};
  return {
    enabled: Boolean(cfg.enabled),
    provider: cfg.provider === 'openai_compatible' ? 'openai_compatible' : 'ollama',
    endpoint: String(cfg.endpoint || (cfg.provider === 'openai_compatible' ? 'http://localhost:1234/v1' : 'http://localhost:11434')).replace(/\/+$/, ''),
    model: String(cfg.model || '').trim()
  };
}

function saveLocalAiConfig(db, patch = {}, actor = {}) {
  const cur = getLocalAiConfig(db);
  const provider = patch.provider === 'openai_compatible' ? 'openai_compatible' : (patch.provider === 'ollama' ? 'ollama' : cur.provider);
  const endpoint = assertLocalEndpoint(patch.endpoint !== undefined ? patch.endpoint : cur.endpoint);
  const next = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
    provider,
    endpoint,
    model: String(patch.model !== undefined ? patch.model : cur.model).trim().slice(0, 120)
  };
  updateSettings(db, { ia_local_config: next }, actor);
  return next;
}

async function fetchWithTimeout(fetchImpl, url, options = {}, timeoutMs = 4000) {
  const fn = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fn(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function listLocalAiModels(db, overrideCfg = null, fetchImpl = null) {
  const cfg = overrideCfg ? { ...getLocalAiConfig(db), ...overrideCfg } : getLocalAiConfig(db);
  const endpoint = assertLocalEndpoint(cfg.endpoint || '');
  const url = cfg.provider === 'openai_compatible' ? `${endpoint}/models` : `${endpoint}/api/tags`;
  try {
    const res = await fetchWithTimeout(fetchImpl, url, { method: 'GET' }, 3500);
    if (!res.ok) return { online: false, models: [], error: `HTTP ${res.status}` };
    const json = await res.json();
    const models = cfg.provider === 'openai_compatible'
      ? (json.data || []).map((m) => String(m.id || '')).filter(Boolean)
      : (json.models || []).map((m) => String(m.name || m.model || '')).filter(Boolean);
    return { online: true, models, error: null };
  } catch (err) {
    return { online: false, models: [], error: err.message || 'Servidor de IA local offline.' };
  }
}

function buildAnonymizedBiPrompt(db, { prompt_kind = 'BI_RESUMO', query = {}, custom_question = '' }) {
  const dash = getBiDashboard(db, query);
  const forecast = computePredictiveForecast(db, query);
  const k = dash.kpis;
  const top5 = dash.abc.itens.slice(0, 5).map((i) => `${i.servico} (Cls ${i.classe}: R$ ${i.receita.toFixed(2)}, ${i.qnt} un.)`).join('; ');
  const summary = [
    `Periodo: ${dash.periodo.label} | Modo: ${dash.operation_mode}`,
    `Receita Bruta: R$ ${k.receita_bruta.toFixed(2)} | Receita Liquida: R$ ${k.receita_liquida.toFixed(2)} | Lucro Liquido: R$ ${k.lucro_liquido_real.toFixed(2)}`,
    `PA: ${k.pa} | QNT: ${k.qnt_servicos} | TMD: R$ ${k.tmd.toFixed(2)} | Ticket Medio: R$ ${k.ticket_medio_pa.toFixed(2)}`,
    `Retrabalho: ${k.retrabalho_qtd} OS (Custo Nao-Qualidade: R$ ${k.custo_nao_qualidade.toFixed(2)})`,
    `Break-Even: R$ ${dash.goals_breakeven.ponto_equilibrio.toFixed(2)} | Previsao Realista Mes: R$ ${forecast.cenarios.realista.receita_projetada.toFixed(2)}`,
    `Top 5 Servicos: ${top5 || 'Nenhum'}`
  ].join('\n');

  const safeQuestion = stripPii(custom_question).trim().slice(0, 300);
  return `Voce e um consultor tecnico financeiro de oficina optica. Responda de forma objetiva em portugues sem inventar dados.\n\nDados agregados (sem PII):\n${summary}\n\nTarefa (${prompt_kind}): ${safeQuestion || 'Aponte 3 alavancas praticas de aumento de margem e reducao de custo com base nos numeros.'}`;
}

async function analyzeWithLocalAi(db, payload = {}, _actor = {}, fetchImpl = null) {
  const cfg = getLocalAiConfig(db);
  if (!cfg.enabled) {
    return { ok: false, disabled: true, error: 'IA Local desativada em Gestao > Ajustes.' };
  }
  if (!cfg.model) {
    return { ok: false, offline: true, error: 'Selecione um modelo de IA local (ex: llama3.2, qwen2.5).' };
  }

  const endpoint = assertLocalEndpoint(cfg.endpoint);
  const prompt = buildAnonymizedBiPrompt(db, payload);
  try {
    if (cfg.provider === 'openai_compatible') {
      const res = await fetchWithTimeout(fetchImpl, `${endpoint}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: cfg.model,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.3
        })
      }, 15000);
      if (!res.ok) return { ok: false, offline: true, error: `HTTP ${res.status}` };
      const data = await res.json();
      const reply = data?.choices?.[0]?.message?.content || '';
      return { ok: true, provider: cfg.provider, model: cfg.model, reply: stripPii(reply), prompt_sent: prompt };
    }

    const res = await fetchWithTimeout(fetchImpl, `${endpoint}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: cfg.model, prompt, stream: false })
    }, 15000);
    if (!res.ok) return { ok: false, offline: true, error: `HTTP ${res.status}` };
    const data = await res.json();
    return { ok: true, provider: cfg.provider, model: cfg.model, reply: stripPii(data?.response || ''), prompt_sent: prompt };
  } catch (err) {
    return { ok: false, offline: true, error: err.message || 'IA local inacessivel no momento.' };
  }
}

module.exports = {
  stripPii,
  getLocalAiConfig,
  saveLocalAiConfig,
  listLocalAiModels,
  analyzeWithLocalAi
};
