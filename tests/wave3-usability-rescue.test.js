'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');
const { compareSemver } = require('../src/db/migrator');
const { buildEscPosLines } = require('../src/services/printer-service');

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

test('Onda 3 - Multi-Telefones, Edicao Completa de OS, Blocos de Impressao, Caixa-Preta e Densidade', async (t) => {
  const dataDir = createTempDir('cti-wave3-data-');
  const server = createAppServer({ dataDir, port: 0, enforceLanPinOnLoopback: false });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.stop();
    removeDirSafe(dataDir);
  });

  const gestor = new CookieClient(baseUrl);
  const setup = await gestor.req('POST', '/api/auth/setup', {
    nome: 'Gestor Onda3',
    login: 'gestor3',
    senha: 'pass-gestor3',
    gestao_pin: '4321'
  });
  assert.equal(setup.status, 201);

  // 1. Migracoes aplicadas e clientes_telefones funcional
  const schemaVerRow = server.db.prepare("SELECT valor FROM configuracoes WHERE chave = 'schema_version'").get();
  assert.ok(compareSemver(schemaVerRow.valor, '1.2.0') >= 0);

  const cli = await gestor.req('POST', '/api/clients', {
    nome: 'Carlos Multi',
    telefone: '(11) 97777-1111'
  });
  assert.equal(cli.status, 201);
  const cliId = cli.json.client.id;

  const addPhone = await gestor.req('POST', `/api/clients/${cliId}/phones`, {
    telefone: '(11) 96666-2222',
    rotulo: 'RECADO'
  });
  assert.equal(addPhone.status, 201);
  assert.equal(addPhone.json.phone.telefone_e164, '+5511966662222');

  const dupPhone = await gestor.req('POST', `/api/clients/${cliId}/phones`, {
    telefone: '(11) 96666-2222'
  });
  assert.equal(dupPhone.status, 409);

  const lookupExtra = await gestor.req('GET', '/api/clients/lookup-phone?telefone=11966662222');
  assert.equal(lookupExtra.status, 200);
  assert.equal(lookupExtra.json.client.id, cliId);

  const searchExtra = await gestor.req('GET', '/api/clients?search=966662222');
  assert.equal(searchExtra.status, 200);
  assert.equal(searchExtra.json.clients.length, 1);

  const dossier1 = await gestor.req('GET', `/api/clients/${cliId}/dossier`);
  assert.equal(dossier1.status, 200);
  assert.equal(dossier1.json.extra_phones.length, 1);

  const delPhone = await gestor.req('DELETE', `/api/clients/${cliId}/phones/${addPhone.json.phone.id}`);
  assert.equal(delPhone.status, 200);
  const dossier2 = await gestor.req('GET', `/api/clients/${cliId}/dossier`);
  assert.equal(dossier2.json.extra_phones.length, 0);

  // 2. Edicao completa de itens + desconto percentual em OS
  const osRes = await gestor.req('POST', '/api/os', {
    cliente_id: cliId,
    dominio: 'OPTICA',
    itens: [{ descricao: 'Solda prata', tipo: 'SERVICO', dominio: 'OPTICA', quantidade: 1, valor_unitario: 60 }]
  });
  assert.equal(osRes.status, 201);

  const amendRes = await gestor.req('PUT', `/api/os/${osRes.json.order.id}`, {
    desconto_tipo: 'PERCENTUAL',
    desconto_valor: 10,
    itens: [
      { descricao: 'Solda prata', tipo: 'SERVICO', dominio: 'OPTICA', quantidade: 1, valor_unitario: 60 },
      { descricao: 'Troca plaqueta', tipo: 'SERVICO', dominio: 'OPTICA', quantidade: 2, valor_unitario: 20 }
    ]
  });
  assert.equal(amendRes.status, 200);
  assert.equal(amendRes.json.order.subtotal, 100);
  assert.equal(amendRes.json.order.valor_total, 90);
  assert.equal(amendRes.json.order.saldo_devedor, 90);

  // 3. Blocos configuraveis de impressao em buildEscPosLines
  const linesCustom = buildEscPosLines(
    {
      ...amendRes.json.order,
      marca_modelo: 'Ray-Ban Titanium',
      localizador_fisico: 'GAV-02',
      estado_lentes: ['Riscos Opticos'],
      tipo_lente: 'MULTIFOCAL'
    },
    {
      brand_name: 'Otica Teste',
      brand_slogan: 'Slogan Oculto',
      printer_config: {
        blocks: {
          show_slogan: false,
          show_piece_info: true,
          show_locator: false,
          show_lens_risk: false,
          show_client_stub: true,
          footer_note: 'Prazo de retirada 30 dias.'
        }
      }
    },
    '80mm'
  );
  const joined = linesCustom.join('\n');
  assert.equal(joined.includes('Slogan Oculto'), false);
  assert.equal(joined.includes('GAV-02'), false);
  assert.equal(joined.includes('TERMO DE RISCO EM LENTES'), false);
  assert.equal(joined.includes('Ray-Ban Titanium'), true);
  assert.equal(joined.includes('Prazo de retirada 30 dias.'), true);

  // 4. Caixa-Preta registra log do frontend e aparece no Raio-X
  const logRes = await gestor.req('POST', '/api/system/diagnostico/log', {
    origem: 'FRONTEND',
    nivel: 'ERROR',
    modulo: 'WINDOW',
    codigo_erro: 'TEST_ERR',
    mensagem: 'Erro simulado onda 3'
  });
  assert.equal(logRes.status, 201);
  const raiox = await gestor.req('GET', '/api/system/diagnostico/raiox');
  assert.equal(raiox.status, 200);
  assert.ok(raiox.json.counts.clientes >= 1);
  assert.ok(raiox.json.recent_logs.some((l) => l.codigo_erro === 'TEST_ERR'));

  // 5. Assets da Onda 3 servidos com sucesso
  const assets = [
    ['/js/modals/modal-os-amend.js', /CTI_MODAL_OS_AMEND/],
    ['/js/core/diagnostic-telemetry.js', /CTI_TELEMETRY/],
    ['/js/utils/thermal-printer.js', /openPrintBlocksEditorModal/],
    ['/css/design-tokens.css', /data-density="compact"/]
  ];
  for (const [assetPath, rx] of assets) {
    const res = await gestor.req('GET', assetPath);
    assert.equal(res.status, 200, `Asset falhou: ${assetPath}`);
    assert.match(res.text, rx, `Conteudo ausente em ${assetPath}`);
  }
});
