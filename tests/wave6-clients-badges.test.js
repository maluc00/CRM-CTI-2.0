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

test('Onda 6 - Clientes: Badges automaticas/manuais, ambos os modos, ordenacao, paginacao e busca no prontuario', async (t) => {
  const dataDir = createTempDir('cti-wave6-data-');
  const rootDir = createTempDir('cti-wave6-app-');
  const server = createAppServer({ dataDir, rootDir, port: 0, enforceLanPinOnLoopback: false, disableBackgroundJobs: true });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.stop();
    removeDirSafe(dataDir);
    removeDirSafe(rootDir);
  });

  const gestor = new CookieClient(baseUrl);
  const balcao = new CookieClient(baseUrl);

  assert.equal((await gestor.req('POST', '/api/auth/setup', { nome: 'Gestor 6', login: 'gestor6', senha: 'pass-wave6', gestao_pin: '4321' })).status, 201);
  assert.equal((await gestor.req('POST', '/api/auth/operadores', { nome: 'Balcao 6', login: 'balcao6', senha: 'pass-wave6', perfil: 'BALCAO' })).status, 201);
  assert.equal((await balcao.req('POST', '/api/auth/login', { login: 'balcao6', senha: 'pass-wave6' })).status, 200);

  // 1. Presets carregados; Aniversariante e Garantia Ativa ocultos do filtro rapido
  const bList = await balcao.req('GET', '/api/clients/badges');
  assert.equal(bList.status, 200);
  const byCode = new Map(bList.json.badges.map((b) => [b.codigo, b]));
  assert.ok(byCode.has('vip'));
  assert.ok(byCode.has('fiel'));
  assert.ok(byCode.has('sumido-90d'));
  assert.equal(byCode.get('aniversariante').mostrar_filtro, false);
  assert.equal(byCode.get('garantia-ativa').mostrar_filtro, false);
  assert.equal(byCode.get('vip').mostrar_filtro, true);

  // 2. Criar badge customizada no MODO BALCAO (permitido nos dois modos)
  const custom = await balcao.req('POST', '/api/clients/badges', {
    nome: 'Super Parceiro',
    cor: 'info',
    permitir_manual: true,
    auto_ativo: true,
    logica_regras: 'ALL',
    regras: [{ field: 'ticket_medio', op: 'gte', value: 250 }],
    mostrar_filtro: true
  });
  assert.equal(custom.status, 201);

  // 3. Criar 3 clientes com metricas distintas
  const c1 = (await gestor.req('POST', '/api/clients', { nome: 'Ana Alta', telefone: '11988880001' })).json.client;
  const c2 = (await gestor.req('POST', '/api/clients', { nome: 'Bruno Sumido', telefone: '11988880002' })).json.client;
  const c3 = (await gestor.req('POST', '/api/clients', { nome: 'Carla Nova', telefone: '11988880003' })).json.client;

  server.db.prepare("UPDATE clientes SET total_os = 4, ltv_acumulado = 1200, ultima_visita_em = date('now', 'localtime', '-2 days') WHERE id = ?").run(c1.id);
  server.db.prepare("UPDATE clientes SET total_os = 2, ltv_acumulado = 200, ultima_visita_em = date('now', 'localtime', '-120 days') WHERE id = ?").run(c2.id);
  server.db.prepare("UPDATE clientes SET total_os = 1, ltv_acumulado = 80, ultima_visita_em = date('now', 'localtime', '-10 days') WHERE id = ?").run(c3.id);

  // 4. Ordenacao por gasto total e paginacao
  const byLtv = await balcao.req('GET', '/api/clients?sort=ltv_desc&page=1&pageSize=2');
  assert.equal(byLtv.status, 200);
  assert.equal(byLtv.json.total, 3);
  assert.equal(byLtv.json.totalPages, 2);
  assert.equal(byLtv.json.clients.length, 2);
  assert.equal(byLtv.json.clients[0].id, c1.id);
  assert.ok(byLtv.json.clients[0].badges.some((b) => b.codigo === 'vip'));
  assert.ok(byLtv.json.clients[0].badges.some((b) => b.codigo === 'fiel'));
  assert.ok(byLtv.json.clients[0].badges.some((b) => b.nome === 'Super Parceiro'));
  assert.ok(byLtv.json.clients[0].score_automatico >= 4);

  // 5. Ordenacao por mais sumido + filtro por badge
  const sumidos = await balcao.req('GET', '/api/clients?sort=sumido&badge=sumido-90d');
  assert.equal(sumidos.status, 200);
  assert.equal(sumidos.json.clients.length, 1);
  assert.equal(sumidos.json.clients[0].id, c2.id);

  // 6. Toggle manual de badge no modo BALCAO
  const toggleOn = await balcao.req('POST', `/api/clients/${c3.id}/badges`, { codigo: 'vip', active: true });
  assert.equal(toggleOn.status, 200);
  const vips = await balcao.req('GET', '/api/clients?badge=vip');
  assert.ok(vips.json.clients.some((x) => x.id === c3.id));

  // 7. Prontuario: busca por palavra-chave e paginacao nas OS
  assert.equal((await gestor.req('POST', '/api/cash/open', { saldo_inicial_especie: 100 })).status, 201);
  const svc = (await gestor.req('GET', '/api/catalog')).json.items.find((i) => i.tipo === 'SERVICO');
  for (const marca of ['Ray-Ban Aviador', 'Oakley Radar', 'Prada Minimal']) {
    await gestor.req('POST', '/api/os', {
      cliente_id: c1.id,
      dominio: 'OPTICA',
      marca_modelo: marca,
      itens: [{ item_id: svc.id, tipo: 'SERVICO', quantidade: 1, valor_unitario: 100 }]
    });
  }
  const dosPage = await balcao.req('GET', `/api/clients/${c1.id}/dossier?ordersPage=1&ordersPageSize=2`);
  assert.equal(dosPage.status, 200);
  assert.equal(dosPage.json.orders.length, 2);
  assert.equal(dosPage.json.orders_meta.total, 3);
  assert.equal(dosPage.json.orders_meta.totalPages, 2);

  const dosSearch = await balcao.req('GET', `/api/clients/${c1.id}/dossier?ordersSearch=oakley`);
  assert.equal(dosSearch.status, 200);
  assert.equal(dosSearch.json.orders.length, 1);
  assert.match(dosSearch.json.orders[0].marca_modelo, /Oakley/i);

  // 8. Blindagem de retrabalho: bloqueia duplicata aberta, garantia sobre garantia, seleciona itens e nao distorce total_os/ticket_medio
  const cliRw = (await gestor.req('POST', '/api/clients', { nome: 'Diana Garantia', telefone: '11988880099' })).json.client;
  const osOrig = (await gestor.req('POST', '/api/os', {
    cliente_id: cliRw.id,
    dominio: 'OPTICA',
    itens: [
      { item_id: svc.id, tipo: 'SERVICO', quantidade: 1, valor_unitario: 60 },
      { item_id: svc.id, tipo: 'SERVICO', quantidade: 1, valor_unitario: 40 }
    ],
    pagamentos: [{ meio_pagamento: 'PIX', valor: 100 }]
  })).json.order;
  assert.equal((await gestor.req('POST', `/api/os/${osOrig.id}/status`, { status: 'ENTREGUE' })).status, 200);
  const rw1 = await balcao.req('POST', `/api/os/${osOrig.id}/retrabalho`, {
    causa_raiz_retrabalho: 'Solda soltou',
    item_ids: [osOrig.itens[0].id]
  });
  assert.equal(rw1.status, 201);
  assert.equal(rw1.json.order.itens.length, 1);
  // Duplicata em aberto -> 409
  const rwDup = await balcao.req('POST', `/api/os/${osOrig.id}/retrabalho`, { causa_raiz_retrabalho: 'Tentativa 2' });
  assert.equal(rwDup.status, 409);
  assert.equal(rwDup.json.code, 'RETRABALHO_DUPLICADO');
  // Garantia sobre garantia -> 400
  const rwChain = await balcao.req('POST', `/api/os/${rw1.json.order.id}/retrabalho`, { causa_raiz_retrabalho: 'Garantia da garantia' });
  assert.equal(rwChain.status, 400);
  // Entregar a garantia nao altera total_os nem ticket_medio da cliente
  assert.equal((await gestor.req('POST', `/api/os/${rw1.json.order.id}/status`, { status: 'ENTREGUE' })).status, 200);
  const rwDos = await balcao.req('GET', `/api/clients/${cliRw.id}/dossier`);
  assert.equal(rwDos.json.client.total_os, 1);
  assert.equal(rwDos.json.client.ltv_acumulado, 100);
  assert.equal(rwDos.json.client.ticket_medio, 100);
  assert.equal(rwDos.json.client.retrabalhos_qtd, 1);

  // 9. Assets estaticos novos retornam 200
  for (const asset of ['/css/clients-views.css', '/js/modals/modal-client-badges.js', '/js/modals/modal-client-dossier.js']) {
    assert.equal((await balcao.req('GET', asset)).status, 200, asset);
  }
});
