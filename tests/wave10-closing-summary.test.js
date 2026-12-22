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
  try { fs.rmSync(dirPath, { recursive: true, force: true }); } catch (_err) { /* noop */ }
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
    const buf = Buffer.from(await res.arrayBuffer());
    const text = buf.toString('utf8');
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_e) { json = null; }
    return { status: res.status, text, json, buf, headers: res.headers };
  }
}

test('Onda 10 - Fechamento & Resumo (semanal/quinzenal/mensal/anual), ranking sem duplicidade e PDF', async (t) => {
  const dataDir = createTempDir('cti-wave10-data-');
  const rootDir = createTempDir('cti-wave10-app-');
  const server = createAppServer({ dataDir, rootDir, port: 0, enforceLanPinOnLoopback: false, disableBackgroundJobs: true });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.stop();
    removeDirSafe(dataDir);
    removeDirSafe(rootDir);
  });

  const gestor = new CookieClient(baseUrl);
  assert.equal((await gestor.req('POST', '/api/auth/setup', { nome: 'Gestor 10', login: 'gestor10', senha: 'pass-wave10', gestao_pin: '4321' })).status, 201);
  assert.equal((await gestor.req('POST', '/api/cash/open', { troco_inicial: 100 })).status, 201);

  const c1 = await gestor.req('POST', '/api/clients', { nome: 'Cliente Recorrente', telefone: '11999990010' });
  assert.equal(c1.status, 201);
  const c2 = await gestor.req('POST', '/api/clients', { nome: 'Cliente Novo', telefone: '11999990020' });
  assert.equal(c2.status, 201);

  const deliverOs = async (orderId) => {
    for (const st of ['BANCADA', 'PRONTO', 'ENTREGUE']) {
      const r = await gestor.req('POST', `/api/os/${orderId}/status`, { status: st });
      assert.equal(r.status, 200, `${st}: ${r.text}`);
    }
  };

  // Criar 2 servicos com grafias diferentes (acento vs sem acento) para testar deduplicacao canonica
  const os1 = await gestor.req('POST', '/api/os', {
    cliente_id: c1.json.client.id,
    dominio: 'OPTICA',
    itens: [{ descricao: 'Solda de Armação', quantidade: 1, valor_unitario: 120 }],
    pagamentos: [{ meio_pagamento: 'PIX', valor: 120 }]
  });
  assert.equal(os1.status, 201, os1.text);
  await deliverOs(os1.json.order.id);

  const os2 = await gestor.req('POST', '/api/os', {
    cliente_id: c1.json.client.id,
    dominio: 'OPTICA',
    itens: [{ descricao: 'solda de armacao', quantidade: 1, valor_unitario: 80 }],
    pagamentos: [{ meio_pagamento: 'CARTAO_CREDITO', parcelas: 2, valor: 80 }]
  });
  assert.equal(os2.status, 201, os2.text);
  await deliverOs(os2.json.order.id);

  const os3 = await gestor.req('POST', '/api/os', {
    cliente_id: c2.json.client.id,
    dominio: 'OPTICA',
    itens: [{ descricao: 'Troca de Plaqueta', quantidade: 2, valor_unitario: 25 }],
    pagamentos: [{ meio_pagamento: 'ESPECIE', valor: 50 }]
  });
  assert.equal(os3.status, 201, os3.text);
  await deliverOs(os3.json.order.id);

  // 1. Testar recortes semanal, quinzenal, mensal e anual
  for (const period of ['week', 'fortnight', 'month', 'year']) {
    const res = await gestor.req('GET', `/api/closing/summary?period=${period}`);
    assert.equal(res.status, 200, `${period}: ${res.text}`);
    assert.equal(res.json.periodo.period, period);
    assert.equal(res.json.indicadores.faturado, 250);
    assert.equal(res.json.indicadores.pa, 3);
    assert.ok(res.json.indicadores.dt >= 1);
    assert.equal(res.json.indicadores.media_diaria_entrada, 250);
    assert.equal(res.json.indicadores.media_diaria_pa, 3);
    assert.equal(res.json.indicadores.taxa_retorno_clientes_pct, 50); // 1 de 2 clientes eh recorrente
    assert.equal(res.json.indicadores.concentracao_top3_pct, 100);
    assert.equal(res.json.ranking_servicos.length, 2, 'Solda com/sem acento deve agrupar em 1 linha');
    assert.equal(res.json.ranking_servicos[0].qnt, 2);
    assert.equal(res.json.ranking_servicos[0].valor_total, 200);
    assert.equal(res.json.ranking_servicos[0].ticket_medio, 100);
    assert.equal(res.json.ranking_servicos[0].pct_receita, 80);
    if (period === 'year') {
      assert.ok(res.json.annual_data && res.json.annual_data.months.length === 12);
    } else {
      assert.ok(Array.isArray(res.json.daily_breakdown) && res.json.daily_breakdown.length >= 1);
    }
  }

  // 2. Testar exportacao PDF real (cabecalho %PDF-1.)
  const pdfMonth = await gestor.req('GET', '/api/closing/export/pdf?period=month');
  assert.equal(pdfMonth.status, 200);
  assert.match(pdfMonth.headers.get('content-type') || '', /application\/pdf/i);
  assert.ok(pdfMonth.buf.subarray(0, 7).toString('ascii').startsWith('%PDF-1.'), 'PDF mensal deve iniciar com %PDF-1.');

  const pdfYear = await gestor.req('GET', '/api/closing/export/pdf?period=year');
  assert.equal(pdfYear.status, 200);
  assert.ok(pdfYear.buf.subarray(0, 7).toString('ascii').startsWith('%PDF-1.'), 'PDF anual deve iniciar com %PDF-1.');

  // 3. Asset JS da view existe
  assert.equal((await gestor.req('GET', '/js/views/view-closing-summary.js')).status, 200);

  // 4. Operador BALCAO nao pode acessar /api/closing/summary
  const balcao = new CookieClient(baseUrl);
  assert.equal((await gestor.req('POST', '/api/auth/operadores', { nome: 'Atendente', login: 'balcao10', senha: 'pass-balcao', perfil: 'BALCAO' })).status, 201);
  assert.equal((await balcao.req('POST', '/api/auth/login', { login: 'balcao10', senha: 'pass-balcao' })).status, 200);
  assert.equal((await balcao.req('GET', '/api/closing/summary?period=month')).status, 403);
  assert.equal((await balcao.req('GET', '/api/closing/export/pdf?period=month')).status, 403);
});
