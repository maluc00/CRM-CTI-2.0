'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');
const { compareSemver } = require('../src/db/migrator');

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

test('Onda 2 - Filtro A-Z, Aniversario Local, Comissoes, Migracao 1.1.0 e Assets UX', async (t) => {
  const dataDir = createTempDir('cti-wave2-data-');
  const server = createAppServer({ dataDir, port: 0, enforceLanPinOnLoopback: false });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.stop();
    removeDirSafe(dataDir);
  });

  const gestor = new CookieClient(baseUrl);
  const setup = await gestor.req('POST', '/api/auth/setup', {
    nome: 'Gestor Onda2',
    login: 'gestor2',
    senha: 'pass-gestor2',
    gestao_pin: '4321'
  });
  assert.equal(setup.status, 201);

  // 1. Migracao 1.1.0 aplicada e indices presentes + unicidade de caixa aberto
  const sysStatus = await gestor.req('GET', '/api/system/status');
  assert.equal(sysStatus.status, 200);
  const schemaVerRow = server.db.prepare("SELECT valor FROM configuracoes WHERE chave = 'schema_version'").get();
  assert.ok(compareSemver(schemaVerRow.valor, '1.1.0') >= 0);

  const idxRows = server.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((r) => r.name);
  for (const requiredIdx of [
    'idx_caixa_sessao_unica_aberta',
    'idx_os_fotos_os_ativo',
    'idx_wpp_fila_os',
    'idx_wpp_fila_cliente',
    'idx_bom_insumo'
  ]) {
    assert.equal(idxRows.includes(requiredIdx), true, `Indice ausente: ${requiredIdx}`);
  }

  const open1 = await gestor.req('POST', '/api/cash/open', { saldo_inicial_especie: 100 });
  assert.equal(open1.status, 201);
  const open2 = await gestor.req('POST', '/api/cash/open', { saldo_inicial_especie: 50 });
  assert.equal(open2.status, 400);

  // 2. Filtro A-Z (case + acento) e edicao de cliente + aniversario local no WhatsApp
  const cliAna = await gestor.req('POST', '/api/clients', { nome: 'Ana Clara', telefone: '(11) 98800-1122' });
  const cliAgata = await gestor.req('POST', '/api/clients', { nome: 'Agata Silva', telefone: '(11) 98800-3344' });
  const cliBruno = await gestor.req('POST', '/api/clients', { nome: 'Bruno Souza', telefone: '(11) 98800-5566' });
  assert.equal(cliAna.status, 201);
  assert.equal(cliAgata.status, 201);
  assert.equal(cliBruno.status, 201);

  const filterA = await gestor.req('GET', '/api/clients?letter=A');
  assert.equal(filterA.status, 200);
  assert.equal(filterA.json.clients.length, 2);

  const nowLocal = new Date();
  const mm = String(nowLocal.getMonth() + 1).padStart(2, '0');
  const dd = String(nowLocal.getDate()).padStart(2, '0');
  const dobToday = `1992-${mm}-${dd}`;
  const updCli = await gestor.req('PUT', `/api/clients/${cliAna.json.client.id}`, {
    data_nascimento: dobToday
  });
  assert.equal(updCli.status, 200);
  assert.equal(updCli.json.client.data_nascimento, dobToday);

  const wppOv = await gestor.req('GET', '/api/whatsapp/overview');
  assert.equal(wppOv.status, 200);
  const bdayItem = wppOv.json.campanhas.aniversario.find((a) => a.cliente_id === cliAna.json.client.id);
  assert.ok(bdayItem);
  assert.equal(bdayItem.hoje, true);

  // 3. Comissao funciona com chave legada {"OPTICA":30} e nova {"optica_pct":30}
  await gestor.req('PUT', '/api/system/settings', { partners_mode_enabled: true });
  const legPartner = await gestor.req('POST', '/api/partners', { nome: 'Parceiro Legado', optica_pct: 25 });
  assert.equal(legPartner.status, 201);
  server.db.prepare("UPDATE parceiros_tecnicos SET regra_comissao_json = '{\"OPTICA\":30}' WHERE id = ?").run(legPartner.json.partner.id);

  const newPartner = await gestor.req('POST', '/api/partners', { nome: 'Parceiro Novo', optica_pct: 30 });
  assert.equal(newPartner.status, 201);

  for (const pid of [legPartner.json.partner.id, newPartner.json.partner.id]) {
    const osRes = await gestor.req('POST', '/api/os', {
      cliente_id: cliAna.json.client.id,
      parceiro_id: pid,
      dominio: 'OPTICA',
      itens: [{ descricao: 'Solda precisa', tipo: 'SERVICO', dominio: 'OPTICA', quantidade: 1, valor_unitario: 100 }],
      quitar_total_meio: 'PIX'
    });
    assert.equal(osRes.status, 201);
    const deliv = await gestor.req('POST', `/api/os/${osRes.json.order.id}/status`, { status: 'ENTREGUE' });
    assert.equal(deliv.status, 200);
  }

  const commRes = await gestor.req('GET', '/api/partners/commissions?base=BRUTO');
  assert.equal(commRes.status, 200);
  const legSummary = commRes.json.parceiros.find((p) => p.parceiro.id === legPartner.json.partner.id);
  const newSummary = commRes.json.parceiros.find((p) => p.parceiro.id === newPartner.json.partner.id);
  assert.equal(legSummary.comissao_pendente, 30);
  assert.equal(newSummary.comissao_pendente, 30);

  // 4. Assets estaticos novos e corrigidos retornam 200 com conteudo esperado
  const checks = [
    ['/js/core/app-shell-helpers.js', /CTI_SHELL_HELPERS/],
    ['/css/design-tokens.css', /#14B8A6/],
    ['/css/modals-ui.css', /:has\(\+\s*\.list-cards-mobile\)/],
    ['/js/views/view-clients.js', /openEditClientModal/],
    ['/js/views/view-gestao-config.js', /cfg-usb-printer/]
  ];
  for (const [assetPath, rx] of checks) {
    const res = await gestor.req('GET', assetPath);
    assert.equal(res.status, 200, `Asset falhou: ${assetPath}`);
    assert.match(res.text, rx, `Conteudo esperado ausente em ${assetPath}`);
  }
});
