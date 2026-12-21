'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');

function createTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function removeDirSafe(dirPath) {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true });
  } catch (_err) { /* noop */ }
}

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

test('Onda 7 - Motor Procedural Sandbox (cti_demo.db), isolamento do banco real e stress multi-ano', async (t) => {
  const dataDir = createTempDir('cti-wave7-data-');
  const rootDir = createTempDir('cti-wave7-app-');
  const server = createAppServer({ dataDir, rootDir, port: 0, enforceLanPinOnLoopback: false, disableBackgroundJobs: true });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.stop();
    removeDirSafe(dataDir);
    removeDirSafe(rootDir);
  });

  const gestor = new CookieClient(baseUrl);
  assert.equal((await gestor.req('POST', '/api/auth/setup', { nome: 'Gestor 7', login: 'gestor7', senha: 'pass-wave7', gestao_pin: '4321' })).status, 201);
  // Criar 1 cliente real para provar isolamento
  const realCli = await gestor.req('POST', '/api/clients', { nome: 'Cliente Real Unico', telefone: '11911112222' });
  assert.equal(realCli.status, 201);

  const curYear = new Date().getFullYear();

  // 1. Gerar cenario multi-ano (2 anos, volume alto)
  const gen = await gestor.req('POST', '/api/system/simulator/generate', {
    seed: 'teste-seed-fixed',
    start_year: curYear - 1,
    end_year: curYear,
    clientes: 150,
    os_por_dia: 10,
    crescimento_anual_pct: 20,
    dominio_modo: 'AMBOS',
    pct_optica: 70,
    taxa_fieis_pct: 60,
    taxa_retrabalho_pct: 5,
    taxa_cortesia_pct: 3,
    taxa_cancelamento_pct: 4,
    custo_fixo_mensal: 4200,
    incluir_parceiros: true,
    incluir_alertas: true
  });
  assert.equal(gen.status, 201, gen.text);
  assert.equal(gen.json.active, true);
  assert.ok(gen.json.marker.summary.clientes === 150);
  assert.ok(gen.json.marker.summary.ordens >= 2000, `Esperava >= 2000 OS, gerou ${gen.json.marker.summary.ordens}`);
  assert.ok(gen.json.marker.summary.retrabalhos >= 1);
  console.log('SIM_SUMMARY:', JSON.stringify(gen.json.marker.summary));

  // 2. Cliente real NAO aparece no modo simulacao
  const simSearchReal = await gestor.req('GET', '/api/clients?search=Cliente Real Unico');
  assert.equal(simSearchReal.status, 200);
  assert.equal(simSearchReal.json.total, 0);

  // 3. Modulos principais respondem rapido com o volume simulado
  const [cliRes, biRes, closingRes, pulseRes] = await Promise.all([
    gestor.req('GET', '/api/clients?sort=ltv_desc&page=1&pageSize=20'),
    gestor.req('GET', `/api/bi/dashboard?mode=YEAR&year=${curYear}`),
    gestor.req('GET', '/api/costs/monthly-closing'),
    gestor.req('GET', '/api/dashboard/pulse')
  ]);
  assert.equal(cliRes.status, 200);
  assert.equal(cliRes.json.total, 150);
  assert.equal(biRes.status, 200);
  assert.ok(biRes.json.kpis.receita_bruta > 0);
  assert.equal(closingRes.status, 200);
  assert.equal(pulseRes.status, 200);

  // 4. Sair da simulacao -> banco real intacto
  const exitRes = await gestor.req('POST', '/api/system/simulator/exit', {});
  assert.equal(exitRes.status, 200);
  assert.equal(exitRes.json.active, false);

  const realCheck = await gestor.req('GET', '/api/clients?search=Cliente Real Unico');
  assert.equal(realCheck.status, 200);
  assert.equal(realCheck.json.total, 1);

  // 5. Apagar banco demo
  const delRes = await gestor.req('DELETE', '/api/system/simulator');
  assert.equal(delRes.status, 200);
  assert.equal(delRes.json.demo_exists, false);

  // 6. Asset JS da aba Simulador retorna 200
  assert.equal((await gestor.req('GET', '/js/views/view-gestao-simulator.js')).status, 200);
});
