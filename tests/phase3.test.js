'use strict';

const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');

function createTempDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cti-final-phase3-'));
}

function removeDirSafe(dirPath) {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true });
  } catch (_err) {
    // Ignora erro de cleanup em Windows
  }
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
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_err) { json = null; }
    return { status: res.status, headers: res.headers, text, json };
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

test('Fase 3 - Clientes, OS Tri-Modal, Trava Flexivel BOM, Retrabalho, WebP e Impressora TCP 9100', async (t) => {
  const dataDir = createTempDataDir();
  const server = createAppServer({ dataDir, port: 0, enforceLanPinOnLoopback: false });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  // Servidor TCP mock simulando impressora termica porta 9100
  const tcpChunks = [];
  const mockPrinterServer = net.createServer((socket) => {
    socket.on('data', (chunk) => tcpChunks.push(chunk));
  });
  await new Promise((resolve) => mockPrinterServer.listen(0, '127.0.0.1', resolve));
  const mockPrinterPort = mockPrinterServer.address().port;

  t.after(async () => {
    await new Promise((resolve) => mockPrinterServer.close(() => resolve()));
    await server.stop();
    removeDirSafe(dataDir);
  });

  const client = new CookieClient(baseUrl);
  await client.req('POST', '/api/auth/setup', {
    nome: 'Allan Gestor',
    login: 'allan',
    senha: 'pass-gestor',
    gestao_pin: '4321'
  });

  // 1. Clientes: E.164, linha fixa, busca sem acento e prontuario
  const cliCel = await client.req('POST', '/api/clients', {
    nome: 'Jose Araujo',
    telefone: '(11) 98765-4321',
    observacoes_tecnicas: 'Alergia a niquel'
  });
  assert.equal(cliCel.status, 201);
  assert.equal(cliCel.json.client.telefone_e164, '+5511987654321');
  assert.equal(cliCel.json.client.is_landline, false);

  const cliFixo = await client.req('POST', '/api/clients', {
    nome: 'Maria Fixo',
    telefone: '(11) 3344-5566'
  });
  assert.equal(cliFixo.status, 201);
  assert.equal(cliFixo.json.client.is_landline, true);

  const searchRes = await client.req('GET', '/api/clients?search=araujo');
  assert.equal(searchRes.status, 200);
  assert.equal(searchRes.json.clients.length, 1);

  // 2. Catalogo respeita OPTICAL_ONLY (zero cutelaria)
  const catOpt = await client.req('GET', '/api/catalog/lookup');
  assert.equal(catOpt.status, 200);
  assert.ok(catOpt.json.itens.every((i) => i.dominio !== 'CUTELARIA'));

  const soldaItem = catOpt.json.itens.find((i) => i.codigo_sku === 'OPT-SRV-SOLDA');
  const molaItem = catOpt.json.itens.find((i) => i.codigo_sku === 'OPT-SRV-MOLA');
  assert.ok(soldaItem && molaItem);

  // Reduz insumo de solda para testar Trava Flexivel BOM (alerta sem travar bancada)
  server.db.prepare("UPDATE catalogo_itens SET estoque_atual = 1, estoque_minimo = 10 WHERE codigo_sku = 'INS-OPT-FLUXO'").run();

  // 3. OS Express com codigo sequencial e Trava Flexivel BOM
  const os1 = await client.req('POST', '/api/os', {
    cliente_id: cliCel.json.client.id,
    modo_abertura: 'EXPRESS',
    enviar_direto_bancada: true,
    itens: [{ item_id: soldaItem.id, quantidade: 2 }],
    pagamentos: [{ meio_pagamento: 'PIX', valor: 40 }]
  });
  assert.equal(os1.status, 201);
  assert.match(os1.json.order.codigo_os, /^OS-\d{4}-0001$/);
  assert.equal(os1.json.order.status, 'BANCADA');
  assert.equal(os1.json.order.saldo_devedor, 80);
  assert.ok(os1.json.stockAlerts.length >= 1);
  assert.equal(os1.json.stockAlerts[0].critico, true);

  // 4. OS Completo com medida, orcamento, auto-aprendizado e Lote
  const osOrc = await client.req('POST', '/api/os', {
    cliente_id: cliCel.json.client.id,
    modo_abertura: 'COMPLETO',
    eh_orcamento: true,
    marca_modelo: 'Ray-Ban RB3025',
    material_peca: 'Titanio Beta Custom',
    medida_aro_ponte_haste: '54-18-145',
    tipo_lente: 'MULTIFOCAL',
    estado_lentes: ['Microtrincas/Bisel', 'Riscos Opticos'],
    itens: [{ item_id: molaItem.id, quantidade: 1 }]
  });
  assert.equal(osOrc.status, 201);
  assert.match(osOrc.json.order.codigo_os, /^OS-\d{4}-0002$/);
  assert.equal(osOrc.json.order.estagio_operacional, 'ORCAMENTO');
  assert.equal(osOrc.json.order.bom_baixado, 0);

  const batchRes = await client.req('POST', '/api/os/batch', {
    meio_pagamento: 'ESPECIE',
    rows: [{ descricao: 'Ajuste rapido balcao', valor_unitario: 25, quantidade: 1 }]
  });
  assert.equal(batchRes.status, 201);
  assert.equal(batchRes.json.count, 1);
  assert.equal(batchRes.json.orders[0].status, 'ENTREGUE');

  // 5. amendOrder estorna BOM antigo e re-baixa novo BOM
  const amendRes = await client.req('PUT', `/api/os/${os1.json.order.id}`, {
    itens: [{ item_id: molaItem.id, quantidade: 1 }, { item_id: soldaItem.id, quantidade: 1 }]
  });
  assert.equal(amendRes.status, 200);
  assert.equal(amendRes.json.order.valor_total, 110);
  assert.equal(amendRes.json.order.saldo_devedor, 70);

  // 6. Trava de entrega (409 QUITACAO_OBRIGATORIA) e entrega com troco
  const blockedDeliver = await client.req('POST', `/api/os/${os1.json.order.id}/status`, { status: 'ENTREGUE' });
  assert.equal(blockedDeliver.status, 409);
  assert.equal(blockedDeliver.json.code, 'QUITACAO_OBRIGATORIA');

  const delivered = await client.req('POST', `/api/os/${os1.json.order.id}/status`, {
    status: 'ENTREGUE',
    pagamentos: [{ meio_pagamento: 'ESPECIE', valor: 70, valor_recebido: 100 }]
  });
  assert.equal(delivered.status, 200);
  assert.equal(delivered.json.order.status, 'ENTREGUE');
  assert.equal(delivered.json.order.saldo_devedor, 0);

  const dossier = await client.req('GET', `/api/clients/${cliCel.json.client.id}/dossier`);
  assert.equal(dossier.status, 200);
  assert.equal(dossier.json.client.ltv_acumulado, 110);
  assert.ok(dossier.json.active_warranties.length >= 1);

  // 7. Retrabalho / Garantia (receita 0 e custo_nao_qualidade > 0)
  const rework = await client.req('POST', `/api/os/${os1.json.order.id}/retrabalho`, {
    causa_raiz_retrabalho: 'Descolamento de solda'
  });
  assert.equal(rework.status, 201);
  assert.equal(rework.json.order.eh_garantia, 1);
  assert.equal(rework.json.order.valor_total, 0);
  assert.ok(rework.json.order.custo_nao_qualidade > 0);

  // 8. Cancelamento exige >= 5 chars, estorna BOM e lanca ESTORNO no ledger
  const osCancel = await client.req('POST', '/api/os', {
    cliente_id: cliCel.json.client.id,
    enviar_direto_bancada: true,
    itens: [{ item_id: molaItem.id, quantidade: 1 }],
    pagamentos: [{ meio_pagamento: 'PIX', valor: 50 }]
  });
  const shortCancel = await client.req('POST', `/api/os/${osCancel.json.order.id}/status`, {
    status: 'CANCELADA',
    motivo_cancelamento: 'abc'
  });
  assert.equal(shortCancel.status, 400);

  const okCancel = await client.req('POST', `/api/os/${osCancel.json.order.id}/status`, {
    status: 'CANCELADA',
    motivo_cancelamento: 'Cliente desistiu do servico'
  });
  assert.equal(okCancel.status, 200);
  assert.equal(okCancel.json.order.status, 'CANCELADA');

  const estornoRow = server.db.prepare("SELECT * FROM caixa_ledger WHERE os_id = ? AND tipo_movimento = 'ESTORNO'").get(osCancel.json.order.id);
  assert.ok(estornoRow);
  assert.equal(estornoRow.valor_bruto, -50);

  // 9. Fotos WebP: rejeita invalida, salva valida no disco e remove ao deletar
  const badPhoto = await client.req('POST', `/api/os/${os1.json.order.id}/fotos`, {
    momento: 'ANTES',
    content_base64: Buffer.from('not-a-webp-image-1234').toString('base64')
  });
  assert.equal(badPhoto.status, 400);

  const okPhoto = await client.req('POST', `/api/os/${os1.json.order.id}/fotos`, {
    momento: 'ANTES',
    content_base64: createFakeWebpBase64()
  });
  assert.equal(okPhoto.status, 201);
  const savedAbs = path.join(dataDir, 'media', okPhoto.json.foto.caminho_arquivo);
  assert.equal(fs.existsSync(savedAbs), true);

  const delPhoto = await client.req('DELETE', `/api/os/${os1.json.order.id}/fotos/${okPhoto.json.foto.id}`);
  assert.equal(delPhoto.status, 200);
  assert.equal(fs.existsSync(savedAbs), false);

  // 10. Impressora Termica Adaptativa (80mm, 58mm, 50x30mm + termo risco + envio real TCP 9100)
  const prev58 = await client.req('GET', `/api/printer/os/${osOrc.json.order.id}/preview?paper_width=58mm`);
  assert.equal(prev58.status, 200);
  assert.equal(prev58.json.payload.columns, 32);
  assert.equal(prev58.json.payload.has_lens_risk, true);
  assert.ok(prev58.json.payload.lines.some((l) => /^Data:\s\d{2}\/\d{2}\/\d{4}/.test(l)), 'Recibo deve exibir Data em DD/MM/AAAA');
  assert.ok(prev58.json.payload.lines.some((l) => l.includes('TERMO DE RISCO EM LENTES')));
  assert.ok(prev58.json.payload.qr_svg.includes('<svg'));

  const prevLabel = await client.req('GET', `/api/printer/os/${osOrc.json.order.id}/preview?paper_width=50x30mm`);
  assert.equal(prevLabel.status, 200);
  assert.equal(prevLabel.json.payload.columns, 28);

  const tcpPrint = await client.req('POST', `/api/printer/os/${osOrc.json.order.id}/print`, {
    paper_width: '80mm',
    driver: 'TCP_9100',
    tcp_host: '127.0.0.1',
    tcp_port: mockPrinterPort
  });
  assert.equal(tcpPrint.status, 200);
  assert.equal(tcpPrint.json.printed_direct, true);
  assert.equal(tcpPrint.json.driver_used, 'TCP_9100');

  await new Promise((r) => setTimeout(r, 60));
  const rawPrinted = Buffer.concat(tcpChunks);
  assert.equal(rawPrinted[0], 0x1B);
  assert.equal(rawPrinted[1], 0x40);
  assert.ok(rawPrinted.toString('ascii').includes(osOrc.json.order.codigo_os));

  // 11. Auditoria gravou acoes do operador + Paginacao/Sort do Historico e ativo do Modo Cirurgico
  const histRes = await client.req('GET', '/api/os?scope=historico&page=1&pageSize=10&sort=maior_valor');
  assert.equal(histRes.status, 200);
  assert.equal(histRes.json.page, 1);
  assert.equal(histRes.json.pageSize, 10);
  assert.ok(histRes.json.total >= 2);
  assert.ok(histRes.json.totalPages >= 1);
  assert.ok(histRes.json.orders[0].valor_total >= histRes.json.orders[histRes.json.orders.length - 1].valor_total);

  const surgAsset = await client.req('GET', '/js/utils/surgical-mode.js');
  assert.equal(surgAsset.status, 200);

  const audit = await client.req('GET', '/api/auth/auditoria?limit=30');
  assert.equal(audit.status, 200);
  assert.ok(audit.json.auditoria.some((a) => a.acao === 'ABRIR_RETRABALHO'));
  assert.ok(audit.json.auditoria.some((a) => a.acao === 'IMPRIMIR_DIRETO'));
});
