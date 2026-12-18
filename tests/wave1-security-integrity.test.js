'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');
const { buildEscPosBuffer, sendTcpRaw } = require('../src/services/printer-service');
const { sealLocalSecret, unsealLocalSecret } = require('../src/utils/vault-crypto');
const { buildZipBuffer } = require('../src/utils/zip-lite');

function createTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function removeDirSafe(dirPath) {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true });
  } catch (_err) {
    // Ignora cleanup Windows
  }
}

function createFakeWebpBase64() {
  const buf = Buffer.alloc(32, 0);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(24, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8 ', 12, 'ascii');
  return buf.toString('base64');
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

  async req(method, urlPath, body = undefined, extraHeaders = {}) {
    const headers = { ...extraHeaders };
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
    try { json = text ? JSON.parse(text) : null; } catch (_err) { json = null; }
    return { status: res.status, headers: res.headers, text, buf, json };
  }
}

test('Onda 1 - Integridade Financeira, Estoque BOM, Cofre Portatil e Seguranca', async (t) => {
  const dataDir = createTempDir('cti-wave1-data-');
  const appRootDir = createTempDir('cti-wave1-app-');
  const outsideDir = createTempDir('cti-wave1-outside-');
  const server = createAppServer({
    dataDir,
    rootDir: appRootDir,
    port: 0,
    enforceLanPinOnLoopback: false
  });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.stop();
    removeDirSafe(dataDir);
    removeDirSafe(appRootDir);
    removeDirSafe(outsideDir);
  });

  const gestor = new CookieClient(baseUrl);
  const balcao = new CookieClient(baseUrl);
  const anon = new CookieClient(baseUrl);

  const setup = await gestor.req('POST', '/api/auth/setup', {
    nome: 'Gestor Onda1',
    login: 'gestor',
    senha: 'pass-gestor',
    gestao_pin: '4321'
  });
  assert.equal(setup.status, 201);

  const opBalcao = await gestor.req('POST', '/api/auth/operadores', {
    nome: 'Operador Balcao',
    login: 'balcao',
    senha: 'pass-balcao',
    perfil: 'BALCAO'
  });
  assert.equal(opBalcao.status, 201);
  const loginBalcao = await balcao.req('POST', '/api/auth/login', {
    login: 'balcao',
    senha: 'pass-balcao'
  });
  assert.equal(loginBalcao.status, 200);

  // 1. Caixa: abertura + estorno de SANGRIA nao duplica saida nem distorce receita
  const openCash = await gestor.req('POST', '/api/cash/open', { saldo_inicial_especie: 200 });
  assert.equal(openCash.status, 201);

  const sangria = await gestor.req('POST', '/api/cash/movement', {
    tipo_movimento: 'SANGRIA',
    valor: 80,
    descricao: 'Retirada para banco'
  });
  assert.equal(sangria.status, 201);
  const sangriaId = sangria.json.ledger.id;

  const estornoSangria = await gestor.req('POST', `/api/cash/estorno/${sangriaId}`, {
    justificativa: 'Lancamento de sangria feito no turno errado'
  });
  assert.equal(estornoSangria.status, 201);
  assert.equal(estornoSangria.json.estorno.valor_bruto, 80);
  const dashAfterEstorno = estornoSangria.json.dashboard;
  assert.equal(dashAfterEstorno.colunas.gaveta_especie.saldo_esperado, 200);
  assert.equal(dashAfterEstorno.kpis.receita_bruta_turno, 0);

  // 2. Lote Rapido sem valor_pago grava exatamente o total da OS (jamais 999999) e atualiza cliente
  const cliRes = await gestor.req('POST', '/api/clients', {
    nome: 'Cliente Lote',
    telefone: '(11) 99111-2233'
  });
  assert.equal(cliRes.status, 201);
  const cliId = cliRes.json.client.id;

  const batchRes = await gestor.req('POST', '/api/os/batch', {
    dominio: 'OPTICA',
    meio_pagamento: 'PIX',
    rows: [
      { cliente_id: cliId, descricao: 'Ajuste haste', quantidade: 1, valor_unitario: 45 },
      { cliente_id: cliId, descricao: 'Troca plaqueta', quantidade: 2, valor_unitario: 20 }
    ]
  });
  assert.equal(batchRes.status, 201);
  assert.equal(batchRes.json.count, 2);
  assert.equal(batchRes.json.orders[0].valor_pago, 45);
  assert.equal(batchRes.json.orders[1].valor_pago, 40);

  const dashAfterBatch = await gestor.req('GET', '/api/cash/dashboard');
  assert.equal(dashAfterBatch.json.colunas.pix_app.entradas_bruto, 85);
  assert.equal(dashAfterBatch.json.kpis.receita_bruta_turno, 85);

  const dossierRes = await gestor.req('GET', `/api/clients/${cliId}/dossier`);
  assert.equal(dossierRes.status, 200);
  assert.equal(dossierRes.json.client.total_os, 2);
  assert.equal(dossierRes.json.client.ltv_acumulado, 85);

  // 3. BOM: amendOrder 2x + cancelamento devolve exatamente o estoque inicial
  const insRes = await gestor.req('POST', '/api/catalog/items', {
    tipo: 'INSUMO',
    dominio: 'OPTICA',
    nome_tecnico: 'Parafuso Inox Teste',
    abreviacao_balcao: 'Parafuso Teste',
    estoque_atual: 10,
    estoque_minimo: 2,
    custo_medio_ponderado: 1
  });
  assert.equal(insRes.status, 201);
  const insId = insRes.json.item.id;

  const srvRes = await gestor.req('POST', '/api/catalog/items', {
    tipo: 'SERVICO',
    dominio: 'OPTICA',
    nome_tecnico: 'Troca Parafuso Teste',
    abreviacao_balcao: 'Troca Parafuso',
    preco_venda: 30,
    bom_itens: [{ insumo_id: insId, quantidade_consumida: 2 }]
  });
  assert.equal(srvRes.status, 201);
  const srvId = srvRes.json.item.id;

  const osBom = await gestor.req('POST', '/api/os', {
    cliente_id: cliId,
    dominio: 'OPTICA',
    enviar_direto_bancada: true,
    itens: [{ item_id: srvId, quantidade: 1 }]
  });
  assert.equal(osBom.status, 201);
  const osBomId = osBom.json.order.id;

  await gestor.req('PUT', `/api/os/${osBomId}`, {
    itens: [{ item_id: srvId, quantidade: 2 }]
  });
  await gestor.req('PUT', `/api/os/${osBomId}`, {
    itens: [{ item_id: srvId, quantidade: 1 }]
  });
  await gestor.req('POST', `/api/os/${osBomId}/status`, {
    status: 'CANCELADA',
    motivo_cancelamento: 'Cliente desistiu'
  });

  const catAfter = await gestor.req('GET', '/api/catalog');
  const insAfter = catAfter.json.items.find((it) => it.id === insId);
  assert.equal(insAfter.estoque_atual, 10);

  // 4. Idempotencia nao cacheia erro 400 e permite reenvio com mesma chave
  const idemHeaders = { 'x-idempotency-key': 'wave1-same-key-4xx' };
  const badOs = await gestor.req('POST', '/api/os', { cliente_id: cliId, itens: [] }, idemHeaders);
  assert.equal(badOs.status, 400);
  const goodOs = await gestor.req('POST', '/api/os', {
    cliente_id: cliId,
    itens: [{ item_id: srvId, quantidade: 1 }]
  }, idemHeaders);
  assert.equal(goodOs.status, 201);
  const replayOs = await gestor.req('POST', '/api/os', {
    cliente_id: cliId,
    itens: [{ item_id: srvId, quantidade: 1 }]
  }, idemHeaders);
  assert.equal(replayOs.status, 201);
  assert.equal(replayOs.headers.get('x-idempotency-replay'), 'true');

  // 5. Chave do Cofre portatil entre pastas diferentes
  const sealed = sealLocalSecret('segredo-hex-1234', 'C:\\OneDrive\\CTI\\data');
  assert.equal(unsealLocalSecret(sealed, 'C:\\CTI_Pro\\data'), 'segredo-hex-1234');

  // 6. /media exige sessao de operador autenticada
  const photoRes = await gestor.req('POST', `/api/os/${goodOs.json.order.id}/fotos`, {
    momento: 'ANTES',
    content_base64: `data:image/webp;base64,${createFakeWebpBase64()}`
  });
  assert.equal(photoRes.status, 201);
  const mediaUrl = photoRes.json.foto.url;

  const anonMedia = await anon.req('GET', mediaUrl);
  assert.equal(anonMedia.status, 401);
  const authMedia = await gestor.req('GET', mediaUrl);
  assert.equal(authMedia.status, 200);

  // 7. Seguranca Updater, BI Importer, IA Local e Impressora (sem open_drawer e anti-SSRF)
  const validZip = buildZipBuffer([{ name: 'public/wave1-ok.txt', data: 'ok\n' }]);
  const updaterIgnoredTarget = await gestor.req('POST', '/api/updater/apply', {
    zip_base64: validZip.toString('base64'),
    targetRootDir: outsideDir
  });
  assert.equal(updaterIgnoredTarget.status, 200);
  assert.equal(fs.existsSync(path.join(outsideDir, 'public', 'wave1-ok.txt')), false);
  assert.equal(fs.existsSync(path.join(appRootDir, 'public', 'wave1-ok.txt')), true);

  const updaterNoSha = await gestor.req('POST', '/api/updater/apply', {
    download_url: 'https://example.com/release.zip'
  });
  assert.equal(updaterNoSha.status, 400);
  assert.equal(updaterNoSha.json.code, 'SHA256_OBRIGATORIO');

  const outsideCsv = path.join(outsideDir, 'segredo.csv');
  fs.writeFileSync(outsideCsv, 'ano;mes;receita_bruta\n2025;1;1000\n', 'utf8');
  const biTraversal = await gestor.req('POST', '/api/bi/import', { filePath: outsideCsv });
  assert.equal(biTraversal.status, 400);
  assert.equal(biTraversal.json.code, 'PATH_TRAVERSAL_BLOQUEADO');

  const aiExternal = await gestor.req('PUT', '/api/ai-local/config', {
    enabled: true,
    provider: 'ollama',
    endpoint: 'https://api.openai.com/v1'
  });
  assert.equal(aiExternal.status, 400);

  const escBuf = buildEscPosBuffer(goodOs.json.order, { printer_config: { open_drawer: true } }, { open_drawer: true });
  assert.equal(escBuf.includes(Buffer.from([0x1B, 0x70])), false);

  await assert.rejects(() => sendTcpRaw('8.8.8.8', 9100, escBuf), /rede local privada/i);

  const balcaoPrint = await balcao.req('POST', `/api/printer/os/${goodOs.json.order.id}/print`, {
    paper_width: '58mm',
    driver: 'TCP_9100',
    tcp_host: '127.0.0.1',
    tcp_port: 9100
  });
  assert.equal(balcaoPrint.status, 200);
  assert.equal(balcaoPrint.json.driver_used, 'BROWSER');
});
