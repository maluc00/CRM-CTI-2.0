'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');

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

test('Onda 12 - Banco de indicadores_snapshots, insights deterministicos e bloqueio BALCAO', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cti-wave12-data-'));
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cti-wave12-app-'));
  const server = createAppServer({ dataDir, rootDir, port: 0, enforceLanPinOnLoopback: false, disableBackgroundJobs: true });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.stop();
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_e) { /* noop */ }
    try { fs.rmSync(rootDir, { recursive: true, force: true }); } catch (_e) { /* noop */ }
  });

  const gestor = new CookieClient(baseUrl);
  assert.equal((await gestor.req('POST', '/api/auth/setup', { nome: 'Gestor 12', login: 'gestor12', senha: 'pass-wave12', gestao_pin: '4321' })).status, 201);
  assert.equal((await gestor.req('POST', '/api/cash/open', { troco_inicial: 50 })).status, 201);

  const verRow = server.db.prepare("SELECT valor FROM configuracoes WHERE chave = 'schema_version'").get();
  assert.equal(verRow.valor, '1.11.0');

  const c1 = await gestor.req('POST', '/api/clients', { nome: 'Cliente Alpha', telefone: '11988881111' });
  const os1 = await gestor.req('POST', '/api/os', {
    cliente_id: c1.json.client.id,
    dominio: 'OPTICA',
    itens: [{ descricao: 'Solda Mola', quantidade: 3, valor_unitario: 60 }],
    pagamentos: [{ meio_pagamento: 'CARTAO_CREDITO', parcelas: 6, valor: 180 }]
  });
  assert.equal(os1.status, 201);
  for (const st of ['BANCADA', 'PRONTO', 'ENTREGUE']) {
    assert.equal((await gestor.req('POST', `/api/os/${os1.json.order.id}/status`, { status: st })).status, 200);
  }

  // Gerar snapshots + insights deterministicos
  const refRes = await gestor.req('POST', '/api/insights/refresh', { period: 'month' });
  assert.equal(refRes.status, 200, refRes.text);
  assert.ok(Array.isArray(refRes.json.insights) && refRes.json.insights.length >= 2);
  const rules = refRes.json.insights.map((i) => i.codigo_regra);
  assert.ok(rules.includes('REAJUSTE_ALAVANCA'), 'Deve gerar alavanca de reajuste para o servico #1');
  assert.ok(rules.includes('TAXA_PARCELAMENTO_ALTA'), 'Deve alertar taxa de parcelamento 6x+');

  // Snapshot gravado no SQLite
  const snapCount = server.db.prepare('SELECT COUNT(*) AS cnt FROM indicadores_snapshots').get().cnt;
  assert.ok(snapCount >= 1);

  // Dispensar insight e garantir que novo refresh NAO ressuscita sem forceReset
  const first = refRes.json.insights[0];
  const dis = await gestor.req('POST', `/api/insights/${first.id}/status`, { status: 'dispensado' });
  assert.equal(dis.status, 200);
  assert.equal(dis.json.insight.status, 'dispensado');

  const refAgain = await gestor.req('POST', '/api/insights/refresh', { period: 'month' });
  assert.ok(!refAgain.json.insights.some((i) => i.id === first.id), 'Insight dispensado deve permanecer dispensado');

  // BALCAO nao acessa insights
  const balcao = new CookieClient(baseUrl);
  assert.equal((await gestor.req('POST', '/api/auth/operadores', { nome: 'Balcao 12', login: 'balcao12', senha: 'pass-balcao', perfil: 'BALCAO' })).status, 201);
  assert.equal((await balcao.req('POST', '/api/auth/login', { login: 'balcao12', senha: 'pass-balcao' })).status, 200);
  assert.equal((await balcao.req('GET', '/api/insights')).status, 403);
  assert.equal((await balcao.req('POST', '/api/insights/refresh', {})).status, 403);
});
