'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAppServer } = require('../server');
const { resetPinRateLimits } = require('../src/services/lan-service');
const { normalizeCardFees, computePaymentFee } = require('../src/utils/payment-fees');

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

test('Onda 9 - Motor central de taxas (1x-12x, PIX opcional, snapshot imutavel e estorno)', async (t) => {
  // 1. Testes unitarios puros do motor
  const norm = normalizeCardFees({
    pix_pct: '0,99',
    debito_pct: 1.49,
    credito_1x_pct: 3.19,
    credito_parcelado_pct: 5.5,
    credito_parcelas: { 3: '6,25', 6: 8.5, 12: 99 } // 99 deve ser clampado em 49.99
  });
  assert.equal(norm.pix_pct, 0.99);
  assert.equal(norm.credito_parcelas['3'], 6.25);
  assert.equal(norm.credito_parcelas['12'], 49.99);

  const calcPix = computePaymentFee(norm, { meio_pagamento: 'PIX', valor_bruto: 100 });
  assert.equal(calcPix.taxa_aplicada, 0.99);
  assert.equal(calcPix.valor_liquido, 99.01);
  assert.equal(calcPix.parcelas, 1);

  const calc3x = computePaymentFee(norm, { meio_pagamento: 'CARTAO_CREDITO', parcelas: 3, valor_bruto: 200 });
  assert.equal(calc3x.taxa_aplicada, 12.5);
  assert.equal(calc3x.valor_liquido, 187.5);
  assert.equal(calc3x.parcelas, 3);

  // Fallback para credito_parcelado_pct quando parcela especifica nao esta preenchida
  const calc4x = computePaymentFee(norm, { meio_pagamento: 'CARTAO_CREDITO', parcelas: 4, valor_bruto: 100 });
  assert.equal(calc4x.taxa_aplicada, 5.5);
  assert.equal(calc4x.parcelas, 4);

  // Fallback legado: parcelado=true sem campo parcelas assume 2x
  const calcLegacy = computePaymentFee(norm, { meio_pagamento: 'CARTAO_CREDITO', parcelado: true, valor_bruto: 100 });
  assert.equal(calcLegacy.parcelas, 2);
  assert.equal(calcLegacy.taxa_aplicada, 5.5);

  // 2. Integracao real com SQLite, OS, PDV, snapshot imutavel e estorno
  resetPinRateLimits();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cti-w9-'));
  const server = createAppServer({ dataDir, port: 0, enforceLanPinOnLoopback: false, wsHeartbeatMs: 60000 });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const gestor = new CookieClient(baseUrl);
  const setup = await gestor.req('POST', '/api/auth/setup', {
    nome: 'Gestor W9', login: 'gestor9', senha: 'pass-gestor9', gestao_pin: '4321'
  });
  assert.equal(setup.status, 201);

  const cfgRes = await gestor.req('PUT', '/api/system/settings', {
    card_fees: {
      pix_pct: 1.0,
      debito_pct: 1.5,
      credito_1x_pct: 3.0,
      credito_parcelado_pct: 5.0,
      credito_parcelas: { 3: 6.5, 6: 9.0, 12: 14.5 }
    }
  });
  assert.equal(cfgRes.status, 200);
  assert.equal(cfgRes.json.settings.card_fees.pix_pct, 1);
  assert.equal(cfgRes.json.settings.card_fees.credito_parcelas['6'], 9);

  // Venda PDV com credito 6x e PIX com taxa
  const sale = await gestor.req('POST', '/api/cash/pdv/direct-sale', {
    itens: [{ descricao: 'Reparo rapido', quantidade: 1, valor_unitario: 300 }],
    pagamentos: [
      { meio_pagamento: 'CARTAO_CREDITO', valor: 200, parcelas: 6 },
      { meio_pagamento: 'PIX', valor: 100 }
    ]
  });
  assert.equal(sale.status, 201);

  const ledgerRows = server.db.prepare('SELECT meio_pagamento, parcelas, valor_bruto, taxa_aplicada, valor_liquido FROM caixa_ledger WHERE tipo_movimento = ? ORDER BY id ASC').all('VENDA_PDV');
  assert.equal(ledgerRows.length, 2);
  assert.equal(ledgerRows[0].parcelas, 6);
  assert.equal(ledgerRows[0].taxa_aplicada, 18); // 9% de 200
  assert.equal(ledgerRows[0].valor_liquido, 182);
  assert.equal(ledgerRows[1].meio_pagamento, 'PIX');
  assert.equal(ledgerRows[1].taxa_aplicada, 1); // 1% de 100
  assert.equal(ledgerRows[1].valor_liquido, 99);

  // Snapshot imutavel: alterar taxas depois nao muda lancamentos antigos
  await gestor.req('PUT', '/api/system/settings', {
    card_fees: { pix_pct: 0, debito_pct: 1.0, credito_1x_pct: 2.0, credito_parcelado_pct: 4.0, credito_parcelas: { 6: 20.0 } }
  });
  const afterChange = server.db.prepare('SELECT taxa_aplicada FROM caixa_ledger WHERE tipo_movimento = ? ORDER BY id ASC').all('VENDA_PDV');
  assert.equal(afterChange[0].taxa_aplicada, 18);
  assert.equal(afterChange[1].taxa_aplicada, 1);

  // Estorno de OS preserva parcelas e reverte taxa exata
  const cli = await gestor.req('POST', '/api/clients', { nome: 'Cliente W9', telefone: '11977776666' });
  const srv = server.db.prepare("SELECT id FROM catalogo_itens WHERE tipo = 'SERVICO' AND ativo = 1 LIMIT 1").get();
  const osRes = await gestor.req('POST', '/api/os', {
    cliente_id: cli.json.client.id,
    dominio: 'OPTICA',
    itens: [{ item_id: srv.id, quantidade: 1, valor_unitario: 100 }],
    pagamentos: [{ meio_pagamento: 'CARTAO_CREDITO', valor: 100, parcelas: 6 }]
  });
  assert.equal(osRes.status, 201);
  const entry = server.db.prepare('SELECT parcelas, taxa_aplicada FROM caixa_ledger WHERE os_id = ? AND tipo_movimento = ?').get(osRes.json.order.id, 'ENTRADA_OS');
  assert.equal(entry.parcelas, 6);
  assert.equal(entry.taxa_aplicada, 20);

  const canc = await gestor.req('POST', `/api/os/${osRes.json.order.id}/status`, { status: 'CANCELADA', motivo_cancelamento: 'Teste estorno taxa' });
  assert.equal(canc.status, 200);
  const rev = server.db.prepare('SELECT parcelas, taxa_aplicada, valor_liquido FROM caixa_ledger WHERE os_id = ? AND tipo_movimento = ?').get(osRes.json.order.id, 'ESTORNO');
  assert.equal(rev.parcelas, 6);
  assert.equal(rev.taxa_aplicada, -20);
  assert.equal(rev.valor_liquido, -80);
});
