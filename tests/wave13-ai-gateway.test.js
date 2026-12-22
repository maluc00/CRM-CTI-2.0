'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');
const { saveAiConfig, getAiConfig, askAiAssistant } = require('../src/services/ai-provider-service');

class CookieClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
  }
  _absorb(res) {
    const rawList = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of rawList) {
      const first = String(raw || '').split(';')[0];
      const eq = first.indexOf('=');
      if (eq <= 0) continue;
      const k = first.slice(0, eq).trim();
      const v = first.slice(eq + 1).trim();
      if (!v || /Max-Age=0/i.test(raw)) this.cookies.delete(k);
      else this.cookies.set(k, v);
    }
  }
  async req(method, urlPath, body = undefined) {
    const headers = {};
    const cookieStr = Array.from(this.cookies.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
    if (cookieStr) headers.Cookie = cookieStr;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${this.baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    this._absorb(res);
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_e) { json = null; }
    return { status: res.status, text, json };
  }
}

test('Onda 13 - Gateway generico IA (Gemini, OpenAI-compatible, chave selada, zero PII e cache)', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cti-wave13-data-'));
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cti-wave13-app-'));
  const server = createAppServer({ dataDir, rootDir, port: 0, enforceLanPinOnLoopback: false, disableBackgroundJobs: true });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.stop();
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_e) { /* noop */ }
    try { fs.rmSync(rootDir, { recursive: true, force: true }); } catch (_e) { /* noop */ }
  });

  const gestor = new CookieClient(baseUrl);
  assert.equal((await gestor.req('POST', '/api/auth/setup', { nome: 'Gestor 13', login: 'gestor13', senha: 'pass-wave13', gestao_pin: '4321' })).status, 201);
  // Criar cliente com nome/CPF/telefone para garantir ZERO vazamento de PII no contexto
  assert.equal((await gestor.req('POST', '/api/clients', { nome: 'Fulano Secreto PII', telefone: '11998765432', cpf_cnpj: '12345678909' })).status, 201);

  // 1. Chave selada no backend e NUNCA retornada no GET
  const putCfg = await gestor.req('PUT', '/api/ai/config', {
    mode: 'gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.0-flash',
    api_key: 'AIza-FAKE-SECRET-KEY-TEST'
  });
  assert.equal(putCfg.status, 200, putCfg.text);
  assert.equal(putCfg.json.config.has_api_key, true);
  assert.ok(!putCfg.text.includes('AIza-FAKE-SECRET-KEY-TEST'), 'Chave jamais deve voltar no JSON');

  const getCfg = await gestor.req('GET', '/api/ai/config');
  assert.equal(getCfg.status, 200);
  assert.equal(getCfg.json.config.mode, 'gemini');
  assert.ok(!getCfg.text.includes('AIza-FAKE-SECRET-KEY-TEST'));

  // 2. Context preview sem nenhum dado pessoal do cliente
  const prev = await gestor.req('GET', '/api/ai/context-preview?modulo=FECHAMENTO');
  assert.equal(prev.status, 200);
  assert.ok(!prev.json.context.includes('Fulano Secreto PII'));
  assert.ok(!prev.json.context.includes('11998765432'));
  assert.ok(!prev.json.context.includes('12345678909'));

  // 3. Adaptador Gemini mockado + envio por header (nao URL) + cache em ia_conversas
  let fetchCalls = 0;
  let capturedHeader = '';
  let capturedUrl = '';
  const mockGemini = async (url, opts) => {
    fetchCalls += 1;
    capturedUrl = url;
    capturedHeader = opts.headers['x-goog-api-key'] || '';
    return {
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'Resumo objetivo: margem saudavel.' }] } }] })
    };
  };

  const r1 = await askAiAssistant(server.db, dataDir, { modulo: 'FECHAMENTO', question: 'Meu CPF 123.456.789-09 resume o mes' }, { id: 1 }, mockGemini);
  assert.equal(r1.ok, true);
  assert.equal(r1.cached, false);
  assert.equal(fetchCalls, 1);
  assert.equal(capturedHeader, 'AIza-FAKE-SECRET-KEY-TEST');
  assert.ok(!capturedUrl.includes('AIza-FAKE-SECRET-KEY-TEST'), 'Chave nao deve ir na querystring');

  const r2 = await askAiAssistant(server.db, dataDir, { modulo: 'FECHAMENTO', question: 'Meu CPF 123.456.789-09 resume o mes' }, { id: 1 }, mockGemini);
  assert.equal(r2.ok, true);
  assert.equal(r2.cached, true);
  assert.equal(fetchCalls, 1, 'Segunda chamada identica deve usar cache local');

  // 4. Adaptador OpenAI-compatible mockado
  saveAiConfig(server.db, dataDir, {
    mode: 'openai_compatible',
    endpoint: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    api_key: 'sk-fake-openai'
  });
  const rOpen = await askAiAssistant(server.db, dataDir, { modulo: 'BI', question: 'Como melhorar margem?', skipCache: true }, { id: 1 }, async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: 'Foque nos 3 servicos principais.' } }] })
  }));
  assert.equal(rOpen.ok, true);
  assert.equal(rOpen.provider, 'openai_compatible');
  assert.equal(getAiConfig(server.db).has_api_key, true);

  // 5. Bloqueio de SSRF/HTTP em API externa
  const badHttp = await gestor.req('PUT', '/api/ai/config', {
    mode: 'gemini',
    endpoint: 'http://evil.example.com/v1'
  });
  assert.equal(badHttp.status, 400);

  // 6. BALCAO bloqueado (403) em todas as rotas de IA
  const balcao = new CookieClient(baseUrl);
  assert.equal((await gestor.req('POST', '/api/auth/operadores', { nome: 'Balcao 13', login: 'balcao13', senha: 'pass-balcao', perfil: 'BALCAO' })).status, 201);
  assert.equal((await balcao.req('POST', '/api/auth/login', { login: 'balcao13', senha: 'pass-balcao' })).status, 200);
  assert.equal((await balcao.req('GET', '/api/ai/config')).status, 403);
  assert.equal((await balcao.req('PUT', '/api/ai/config', { mode: 'disabled' })).status, 403);
  assert.equal((await balcao.req('GET', '/api/ai/context-preview')).status, 403);
  assert.equal((await balcao.req('POST', '/api/ai/ask', { question: 'teste' })).status, 403);

  // 7. Asset JS da configuracao de IA retorna 200
  assert.equal((await gestor.req('GET', '/js/utils/ai-settings-card.js')).status, 200);
});
