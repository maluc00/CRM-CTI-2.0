'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAppServer } = require('../server');
const { resetPinRateLimits } = require('../src/services/lan-service');

class CookieClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
  }
  async req(method, urlPath, body) {
    const headers = {};
    if (this.cookies.size > 0) {
      headers.cookie = Array.from(this.cookies.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
    }
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${this.baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const sc of setCookies) {
      const pair = String(sc).split(';')[0];
      const eq = pair.indexOf('=');
      if (eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_e) { json = null; }
    return { status: res.status, json, text };
  }
}

test('Onda 8 - Fila paginada/ocultar hoje, impressao Cliente vs Oficina e Resumo Anual BI', async (t) => {
  resetPinRateLimits();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cti-w8-'));
  const server = createAppServer({ dataDir, port: 0, enforceLanPinOnLoopback: false, wsHeartbeatMs: 60000 });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const gestor = new CookieClient(baseUrl);
  const setup = await gestor.req('POST', '/api/auth/setup', {
    nome: 'Gestor W8', login: 'gestor8', senha: 'pass-gestor8', gestao_pin: '4321'
  });
  assert.equal(setup.status, 201);

  const cli = await gestor.req('POST', '/api/clients', { nome: 'Maria Clara', telefone: '11988887777' });
  assert.equal(cli.status, 201);
  const srv = server.db.prepare("SELECT id, preco_venda FROM catalogo_itens WHERE tipo = 'SERVICO' AND ativo = 1 LIMIT 1").get();

  const osIds = [];
  for (let i = 0; i < 4; i += 1) {
    const r = await gestor.req('POST', '/api/os', {
      cliente_id: cli.json.client.id,
      dominio: 'OPTICA',
      marca_modelo: `Ray-Ban Teste ${i + 1}`,
      localizador_fisico: `GAV-0${i + 1}`,
      observacoes: 'Nota interna secreta da oficina',
      itens: [{ item_id: srv.id, quantidade: 1, valor_unitario: 100 }]
    });
    assert.equal(r.status, 201);
    osIds.push(r.json.order.id);
  }

  // 1. Paginacao real da fila de atencao
  const p1 = await gestor.req('GET', '/api/dashboard/pulse?page=1&pageSize=2');
  assert.equal(p1.status, 200);
  assert.equal(p1.json.operational.attention_queue.length, 2);
  assert.equal(p1.json.operational.queue_meta.total, 4);
  const p2 = await gestor.req('GET', '/api/dashboard/pulse?page=2&pageSize=2');
  assert.equal(p2.json.operational.attention_queue.length, 2);

  // 2. Ocultar hoje + reexibicao automatica ao mudar status
  const hideRes = await gestor.req('POST', `/api/dashboard/queue/${osIds[0]}/hide-today`, {});
  assert.equal(hideRes.status, 200);
  const afterHide = await gestor.req('GET', '/api/dashboard/pulse?page=1&pageSize=10');
  assert.equal(afterHide.json.operational.queue_meta.hidden_today_count, 1);
  assert.equal(afterHide.json.operational.queue_meta.total, 3);

  const showHidden = await gestor.req('GET', '/api/dashboard/pulse?page=1&pageSize=10&showHidden=1');
  assert.equal(showHidden.json.operational.queue_meta.total, 4);

  const adv = await gestor.req('POST', `/api/os/${osIds[0]}/status`, { status: 'PRONTO' });
  assert.equal(adv.status, 200);
  const afterStatusChange = await gestor.req('GET', '/api/dashboard/pulse?page=1&pageSize=10');
  assert.equal(afterStatusChange.json.operational.queue_meta.hidden_today_count, 0);
  assert.equal(afterStatusChange.json.operational.queue_meta.total, 4);

  // 3. Separacao Cliente vs Oficina na impressao
  const clientDigital = await gestor.req('GET', `/api/printer/os/${osIds[0]}/preview?paper_width=80mm&doc_type=CLIENT_DIGITAL`);
  assert.equal(clientDigital.status, 200);
  const digText = clientDigital.json.payload.lines.join('\n');
  assert.ok(!digText.includes('PICOTE'), 'Comprovante digital nao pode ter picote');
  assert.ok(!digText.includes('GAV-01'), 'Comprovante digital nao pode expor gaveta/localizador interno');
  assert.ok(!digText.includes('Assinatura:'), 'Comprovante digital nao deve ter linha de assinatura');

  const clientPrint = await gestor.req('GET', `/api/printer/os/${osIds[0]}/preview?paper_width=80mm&doc_type=CLIENT_PRINT`);
  const cliText = clientPrint.json.payload.lines.join('\n');
  assert.ok(!cliText.includes('PICOTE'), 'Via impressa do cliente nao deve ter picote');
  assert.ok(!cliText.includes('GAV-01'), 'Via impressa do cliente nao deve expor localizador interno');

  const workshop = await gestor.req('GET', `/api/printer/os/${osIds[0]}/preview?paper_width=80mm&doc_type=WORKSHOP_ORDER`);
  const wsText = workshop.json.payload.lines.join('\n');
  assert.ok(wsText.includes('GAV-01'), 'Via da oficina deve exibir localizador/gaveta');
  assert.ok(wsText.includes('Nota interna secreta'), 'Via da oficina deve exibir observacoes tecnicas');
  assert.ok(wsText.includes('[ ] '), 'Via da oficina deve trazer checklist');

  // 4. Resumo Anual BI: soma mensal = trimestral = semestral = anual + A Receber real
  const curYear = new Date().getFullYear();
  const annual = await gestor.req('GET', `/api/bi/annual-summary?year=${curYear}&dominio=ALL`);
  assert.equal(annual.status, 200);
  const mSum = annual.json.months.reduce((s, x) => s + x.receita, 0);
  const qSum = annual.json.quarters.reduce((s, x) => s + x.receita, 0);
  const sSum = annual.json.semesters.reduce((s, x) => s + x.receita, 0);
  assert.equal(Math.round(mSum * 100), Math.round(annual.json.annual.receita * 100));
  assert.equal(Math.round(qSum * 100), Math.round(annual.json.annual.receita * 100));
  assert.equal(Math.round(sSum * 100), Math.round(annual.json.annual.receita * 100));
  assert.equal(annual.json.a_receber.qtd, 4);
  assert.equal(annual.json.a_receber.total, 400);
});
