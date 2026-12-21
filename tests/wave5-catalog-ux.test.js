'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');
const { readEncryptedArchive } = require('../src/utils/vault-crypto');
const { parseZipBuffer } = require('../src/utils/zip-lite');

function makeTinyWebpBase64() {
  const payload = Buffer.alloc(32, 0);
  payload.write('RIFF', 0, 'ascii');
  payload.writeUInt32LE(24, 4);
  payload.write('WEBP', 8, 'ascii');
  payload.write('VP8 ', 12, 'ascii');
  payload.writeUInt32LE(12, 16);
  return `data:image/webp;base64,${payload.toString('base64')}`;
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
    try { json = text ? JSON.parse(text) : null; } catch (_err) { json = null; }
    return { status: res.status, text, json };
  }
}

test('Onda 5 - Servicos & Estoque: SKU custom, compra em lote atomica, historico, fotos WebP no backup e movimentacoes paginadas', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cti-wave5-cat-'));
  const server = createAppServer({ dataDir, port: 0, enforceLanPinOnLoopback: false });
  const port = await server.start(0, '127.0.0.1');
  const client = new CookieClient(`http://127.0.0.1:${port}`);

  t.after(async () => {
    await server.stop();
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_err) { /* ignore */ }
  });

  await client.req('POST', '/api/auth/setup', {
    nome: 'Allan Gestor',
    login: 'allan',
    senha: 'pass-gestor',
    gestao_pin: '4321'
  });

  // 1. SKU customizavel e bloqueio de duplicidade
  const p1 = await client.req('POST', '/api/catalog/items', {
    tipo: 'INSUMO',
    dominio: 'OPTICA',
    codigo_sku: 'PRF-12',
    nome_tecnico: 'Parafuso M1.2 Titanium',
    abreviacao_balcao: 'Parafuso M1.2',
    custo_medio_ponderado: 1.5,
    estoque_atual: 10,
    estoque_minimo: 5,
    unidade: 'UN'
  });
  assert.equal(p1.status, 201);
  assert.equal(p1.json.item.codigo_sku, 'PRF-12');

  const pDup = await client.req('POST', '/api/catalog/items', {
    tipo: 'INSUMO',
    dominio: 'OPTICA',
    codigo_sku: 'prf-12',
    nome_tecnico: 'Parafuso Outro',
    unidade: 'UN'
  });
  assert.equal(pDup.status, 409);
  assert.equal(pDup.json.code, 'SKU_DUPLICADO');

  const prod = await client.req('POST', '/api/catalog/items', {
    tipo: 'PRODUTO',
    dominio: 'OPTICA',
    codigo_sku: 'EST-01',
    nome_tecnico: 'Estojo Luxo Couro',
    preco_venda: 45,
    custo_medio_ponderado: 15,
    estoque_atual: 4,
    estoque_minimo: 2,
    unidade: 'UN'
  });
  assert.equal(prod.status, 201);

  // 2. Compra em lote atomica: rollback quando 1 linha e invalida
  const badBatch = await client.req('POST', '/api/catalog/purchase-batch', {
    itens: [
      { item_id: p1.json.item.id, quantidade: 20, valor_pago: 40 },
      { item_id: prod.json.item.id, quantidade: 0, valor_pago: 10 }
    ]
  });
  assert.equal(badBatch.status, 400);
  const checkRollback = await client.req('GET', `/api/catalog/items/${p1.json.item.id}/history`);
  assert.equal(checkRollback.json.item.estoque_atual, 10);

  // Compra em lote valida
  const okBatch = await client.req('POST', '/api/catalog/purchase-batch', {
    observacao_geral: 'Reposicao parafusos',
    itens: [
      { item_id: p1.json.item.id, quantidade: 10, valor_pago: 25 },
      { item_id: prod.json.item.id, quantidade: 6, valor_pago: 90 }
    ]
  });
  assert.equal(okBatch.status, 201);
  assert.equal(okBatch.json.count, 2);
  assert.equal(okBatch.json.total_pago, 115);

  // 3. Historico & resumo por item (insumo x produto)
  const histIns = await client.req('GET', `/api/catalog/items/${p1.json.item.id}/history`);
  assert.equal(histIns.status, 200);
  assert.equal(histIns.json.item.estoque_atual, 20);
  assert.equal(histIns.json.resumo.capital_investido, 40); // (10*1.5 + 25) = 40
  assert.equal(histIns.json.resumo.retorno_estimado, null);
  assert.equal(histIns.json.movimentacoes.length, 1);

  const histProd = await client.req('GET', `/api/catalog/items/${prod.json.item.id}/history`);
  assert.equal(histProd.status, 200);
  assert.equal(histProd.json.item.estoque_atual, 10);
  assert.equal(histProd.json.resumo.capital_investido, 150);
  assert.equal(histProd.json.resumo.retorno_estimado, 450);

  // 4. Galeria WebP: upload, troca de foto ativa, exclusao e inclusao no backup .ctibkp
  const webp = makeTinyWebpBase64();
  const ph1 = await client.req('POST', `/api/catalog/items/${prod.json.item.id}/photos`, { content_base64: webp });
  assert.equal(ph1.status, 201);
  assert.equal(ph1.json.foto.eh_ativa, true);

  const ph2 = await client.req('POST', `/api/catalog/items/${prod.json.item.id}/photos`, { content_base64: webp, definir_ativa: false });
  assert.equal(ph2.status, 201);
  assert.equal(ph2.json.fotos.length, 2);

  const act = await client.req('POST', `/api/catalog/items/${prod.json.item.id}/photos/${ph2.json.foto.id}/activate`, {});
  assert.equal(act.status, 200);
  assert.equal(act.json.fotos.find((f) => f.id === ph2.json.foto.id).eh_ativa, true);

  const bkp = await client.req('POST', '/api/vault/backup/complete', { password: 'senha-forte-backup-123' });
  assert.equal(bkp.status, 201);
  assert.ok(bkp.json.media_count >= 2, 'Backup completo deve incluir fotos de catalogo');
  const dec = readEncryptedArchive(bkp.json.file_path, 'senha-forte-backup-123');
  const zipEntries = parseZipBuffer(dec.payload);
  assert.ok(zipEntries.some((e) => e.name.startsWith('media/catalogo/')), 'ZIP do backup deve conter pasta media/catalogo/');

  const del = await client.req('DELETE', `/api/catalog/items/${prod.json.item.id}/photos/${ph2.json.foto.id}`);
  assert.equal(del.status, 200);
  assert.equal(del.json.fotos.length, 1);
  assert.equal(del.json.fotos[0].eh_ativa, true);

  // 5. Movimentacoes paginadas com busca e filtro
  const movsObs = await client.req('GET', '/api/catalog/movements?page=1&pageSize=10&search=Reposicao%20parafusos&tipo=ENTRADA_COMPRA');
  assert.equal(movsObs.status, 200);
  assert.equal(movsObs.json.total, 2);

  const movsCustomSize = await client.req('GET', '/api/catalog/movements?page=1&pageSize=1&tipo=ENTRADA_COMPRA');
  assert.equal(movsCustomSize.status, 200);
  assert.equal(movsCustomSize.json.items.length, 1);
  assert.equal(movsCustomSize.json.pageSize, 1);
  assert.equal(movsCustomSize.json.totalPages, 2);

  const movs = await client.req('GET', '/api/catalog/movements?page=1&pageSize=10&search=PRF-12&tipo=ENTRADA_COMPRA&sortBy=quantidade&sortDir=desc');
  assert.equal(movs.status, 200);
  assert.equal(movs.json.total, 1);
  assert.equal(movs.json.items[0].codigo_sku, 'PRF-12');

  // 6. Novos assets estaticos
  for (const asset of [
    '/css/catalog-views.css',
    '/js/utils/catalog-controls.js',
    '/js/utils/catalog-renderers.js',
    '/js/modals/modal-catalog-item.js',
    '/js/modals/modal-catalog-ops.js',
    '/js/views/view-catalog.js'
  ]) {
    const r = await client.req('GET', asset);
    assert.equal(r.status, 200, `Asset falhou: ${asset}`);
  }
});
