'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');
const { parseMoney, roundMoney, formatBrl } = require('../src/utils/money');
const {
  isValidCpf,
  isValidCnpj,
  normalizeCpfCnpj,
  normalizeIsoDate
} = require('../src/utils/phone');
const { sanitizePixKeyForEmv, buildPixPayload, computeCrc16 } = require('../src/utils/pix-brcode');
const { cleanDisplayText, canonicalKey, preferAccentedLabel } = require('../src/utils/text-canonical');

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

test('Fase 0 - Utilitarios puros de dinheiro, CPF/CNPJ, datas e PIX BRCode', () => {
  // Dinheiro PT-BR / EN
  assert.equal(parseMoney('R$ 1.250,50'), 1250.5);
  assert.equal(parseMoney('120,5'), 120.5);
  assert.equal(parseMoney('1,250.50'), 1250.5);
  assert.equal(parseMoney('-45,90'), -45.9);
  assert.equal(roundMoney('R$ 89,90'), 89.9);
  assert.equal(formatBrl(1250.5).includes('1.250,50'), true);
  assert.throws(() => parseMoney('abc'), RangeError);
  assert.throws(() => parseMoney('12,34,56'), RangeError);
  assert.throws(() => parseMoney('-10,00', { allowNegative: false }), RangeError);

  // CPF / CNPJ (modulo 11)
  assert.equal(isValidCpf('52998224725'), true);
  assert.equal(isValidCpf('529.982.247-25'), true);
  assert.equal(isValidCpf('00000000000'), false);
  assert.equal(isValidCpf('52998224720'), false);
  assert.equal(normalizeCpfCnpj('52998224725'), '529.982.247-25');
  assert.throws(() => normalizeCpfCnpj('11111111111'), /CPF invalido/);

  assert.equal(isValidCnpj('11222333000181'), true);
  assert.equal(isValidCnpj('11111111111111'), false);
  assert.equal(normalizeCpfCnpj('11222333000181'), '11.222.333/0001-81');
  assert.throws(() => normalizeCpfCnpj('11222333000189'), /CNPJ invalido/);
  assert.throws(() => normalizeCpfCnpj('12345'), /11 digitos ou CNPJ 14/);

  // Datas
  assert.equal(normalizeIsoDate('2026-12-17'), '2026-12-17');
  assert.equal(normalizeIsoDate('17/12/2026'), '2026-12-17');
  assert.equal(normalizeIsoDate(''), null);
  assert.throws(() => normalizeIsoDate('31/02/2026', 'Data de nascimento'), /inexistente/);

  // PIX EMVCo
  assert.equal(sanitizePixKeyForEmv('529.982.247-25'), '52998224725');
  assert.equal(sanitizePixKeyForEmv('(11) 98765-4321'), '+5511987654321');
  assert.equal(sanitizePixKeyForEmv('11999998888'), '11999998888');
  const pixPayload = buildPixPayload({ pixKey: '529.982.247-25', amount: 150 });
  assert.ok(pixPayload.includes('52998224725'));
  assert.equal(pixPayload.slice(-4), computeCrc16(pixPayload.slice(0, -4)));
});

test('Fase 0 - Integracao SQLite: busca CPF sem mascara, bloqueio CPF duplicado, parceiro e CTI_FMT', async (t) => {
  const dataDir = createTempDir('cti-phase0-data-');
  const server = createAppServer({ dataDir, port: 0, enforceLanPinOnLoopback: false });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.stop();
    removeDirSafe(dataDir);
  });

  const gestor = new CookieClient(baseUrl);
  const setup = await gestor.req('POST', '/api/auth/setup', {
    nome: 'Gestor Fase0',
    login: 'gestor0',
    senha: 'pass-gestor0',
    gestao_pin: '4321'
  });
  assert.equal(setup.status, 201);

  // Cliente com CPF invalido deve falhar com 400
  const badCpf = await gestor.req('POST', '/api/clients', {
    nome: 'Cliente Invalido',
    telefone: '(11) 98888-1111',
    cpf_cnpj: '000.000.000-00'
  });
  assert.equal(badCpf.status, 400);

  // Cliente com data inexistente deve falhar com 400
  const badDate = await gestor.req('POST', '/api/clients', {
    nome: 'Cliente Data Ruim',
    telefone: '(11) 98888-2222',
    data_nascimento: '31/02/2026'
  });
  assert.equal(badDate.status, 400);

  // Cliente valido com CPF e nascimento PT-BR
  const cliOk = await gestor.req('POST', '/api/clients', {
    nome: 'Joana CPF',
    telefone: '(11) 98888-3333',
    cpf_cnpj: '52998224725',
    data_nascimento: '17/05/1990'
  });
  assert.equal(cliOk.status, 201);
  assert.equal(cliOk.json.client.cpf_cnpj, '529.982.247-25');
  assert.equal(cliOk.json.client.data_nascimento, '1990-05-17');

  // Busca por CPF sem pontuacao E com pontuacao encontra o mesmo cliente
  const findRaw = await gestor.req('GET', '/api/clients?search=52998224725');
  assert.equal(findRaw.status, 200);
  assert.equal(findRaw.json.clients.length, 1);
  assert.equal(findRaw.json.clients[0].id, cliOk.json.client.id);

  const findMasked = await gestor.req('GET', '/api/clients?search=529.982.247-25');
  assert.equal(findMasked.status, 200);
  assert.equal(findMasked.json.clients.length, 1);

  // CPF duplicado bloqueado com 409
  const dupCpf = await gestor.req('POST', '/api/clients', {
    nome: 'Outro Cliente',
    telefone: '(11) 98888-4444',
    cpf_cnpj: '529.982.247-25'
  });
  assert.equal(dupCpf.status, 409);
  assert.equal(dupCpf.json.code, 'CPF_CNPJ_DUPLICADO');

  // Telefone secundario nao pode ser reutilizado como cadastro principal de outro cliente
  const extraTel = await gestor.req('POST', `/api/clients/${cliOk.json.client.id}/phones`, {
    telefone: '(11) 96666-2222'
  });
  assert.equal(extraTel.status, 201);
  const dupMainFromExtra = await gestor.req('POST', '/api/clients', {
    nome: 'Terceiro Cliente',
    telefone: '(11) 96666-2222'
  });
  assert.equal(dupMainFromExtra.status, 409);
  assert.equal(dupMainFromExtra.json.code, 'TELEFONE_DUPLICADO');

  // Parceiro com documento e telefone normalizados
  const partnerOk = await gestor.req('POST', '/api/partners', {
    nome: 'Tecnico Parceiro',
    documento: '11144477735',
    telefone: '(11) 97777-5555',
    optica_pct: 30
  });
  assert.equal(partnerOk.status, 201);
  assert.equal(partnerOk.json.partner.documento, '111.444.777-35');
  assert.equal(partnerOk.json.partner.telefone, '+5511977775555');
  assert.equal(partnerOk.json.partner.telefone_formatado, '(11) 97777-5555');

  // Asset CTI_FMT servido em 200
  const fmtAsset = await gestor.req('GET', '/js/core/format-masks.js');
  assert.equal(fmtAsset.status, 200);
  assert.match(fmtAsset.text, /CTI_FMT/);
});

test('Fase 0.5 - Chave canonica anti-duplicidade (com/sem acento) em atributos, catalogo, combos, BI e migracao 1.3.0', async (t) => {
  assert.equal(cleanDisplayText('  Titânio   Fosco  '), 'Titânio Fosco');
  assert.equal(canonicalKey('  Titânio   Fosco '), 'titanio fosco');
  assert.equal(preferAccentedLabel('Titanio', 'Titânio'), 'Titânio');
  assert.equal(preferAccentedLabel('Titânio', 'Titanio'), 'Titânio');

  const dataDir = createTempDir('cti-phase05-data-');
  const server = createAppServer({ dataDir, port: 0, enforceLanPinOnLoopback: false });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.stop();
    removeDirSafe(dataDir);
  });

  const gestor = new CookieClient(baseUrl);
  const setup = await gestor.req('POST', '/api/auth/setup', {
    nome: 'Gestor Fase05',
    login: 'gestor05',
    senha: 'pass-gestor05',
    gestao_pin: '4321'
  });
  assert.equal(setup.status, 201);

  // 1. Migracao 1.10.0 aplicada, tabela oficial sugerida carregada e zero duplicatas canonicas
  const schemaVerRow = server.db.prepare("SELECT valor FROM configuracoes WHERE chave = 'schema_version'").get();
  assert.equal(schemaVerRow.valor, '1.10.0');
  const raybanPlaq = server.db.prepare("SELECT preco_venda FROM catalogo_itens WHERE codigo_sku = 'OPT-SRV-PLAQUETAS-RB'").get();
  assert.equal(raybanPlaq.preco_venda, 50);
  const staleks = server.db.prepare("SELECT preco_venda FROM catalogo_itens WHERE codigo_sku = 'CUT-SRV-STALEKS'").get();
  assert.equal(staleks.preco_venda, 45);
  const allAttrs = server.db.prepare('SELECT categoria, dominio, valor FROM memoria_atributos WHERE ativo = 1').all();
  const attrKeys = new Set(allAttrs.map((a) => `${a.categoria}|${a.dominio}|${canonicalKey(a.valor)}`));
  assert.equal(attrKeys.size, allAttrs.length, 'Nao deve haver duplicatas canonicas no seed');

  // 2. learnAttribute: Titanio -> Titânio -> TITANIO nao duplica e preserva forma acentuada
  const a1 = await gestor.req('POST', '/api/catalog/attributes', { categoria: 'MATERIAL', dominio: 'OPTICA', valor: 'Niquel Escovado' });
  assert.equal(a1.status, 201);
  const a2 = await gestor.req('POST', '/api/catalog/attributes', { categoria: 'MATERIAL', dominio: 'OPTICA', valor: '  níquel escovado ' });
  assert.equal(a2.status, 201);
  assert.equal(a2.json.attribute.id, a1.json.attribute.id);
  assert.equal(a2.json.attribute.valor, 'níquel escovado');
  const a3 = await gestor.req('POST', '/api/catalog/attributes', { categoria: 'MATERIAL', dominio: 'OPTICA', valor: 'NIQUEL ESCOVADO' });
  assert.equal(a3.status, 201);
  assert.equal(a3.json.attribute.id, a1.json.attribute.id);
  assert.equal(a3.json.attribute.valor, 'níquel escovado');
  assert.equal(a3.json.attribute.frequencia_uso, 3);

  // 3. Quick-item reaproveita existente com/sem acento; catalogo e combo completos bloqueiam duplicata com 409
  const q1 = await gestor.req('POST', '/api/catalog/quick-item', { nome_tecnico: 'Solda Rápida', tipo: 'SERVICO', dominio: 'OPTICA', preco_venda: 45 });
  assert.equal(q1.status, 201);
  const q2 = await gestor.req('POST', '/api/catalog/quick-item', { nome_tecnico: '  solda   rapida ', tipo: 'SERVICO', dominio: 'OPTICA', preco_venda: 50 });
  assert.equal(q2.status, 201);
  assert.equal(q2.json.item.id, q1.json.item.id);

  const dupCat = await gestor.req('POST', '/api/catalog/items', { nome_tecnico: 'SOLDA RAPIDA', tipo: 'SERVICO', dominio: 'OPTICA', preco_venda: 60 });
  assert.equal(dupCat.status, 409);
  assert.equal(dupCat.json.code, 'ITEM_CATALOGO_DUPLICADO');

  const c1 = await gestor.req('POST', '/api/catalog/combos', {
    nome: 'Combo Proteção Total',
    dominio: 'OPTICA',
    preco_combo: 70,
    itens: [{ item_id: q1.json.item.id, quantidade: 1 }]
  });
  assert.equal(c1.status, 201);
  const cDup = await gestor.req('POST', '/api/catalog/combos', {
    nome: 'combo protecao total',
    dominio: 'OPTICA',
    preco_combo: 75,
    itens: [{ item_id: q1.json.item.id, quantidade: 1 }]
  });
  assert.equal(cDup.status, 409);
  assert.equal(cDup.json.code, 'COMBO_DUPLICADO');

  // 4. BI Ops/Quality agrupa material e causa raiz com/sem acento em uma unica fatia/linha acentuada
  const cli = await gestor.req('POST', '/api/clients', { nome: 'Cliente BI Canonico', telefone: '(11) 97777-6666' });
  assert.equal(cli.status, 201);

  const osNoAccent = await gestor.req('POST', '/api/os', {
    cliente_id: cli.json.client.id,
    dominio: 'OPTICA',
    material_peca: 'Titanio',
    itens: [{ item_id: q1.json.item.id, tipo: 'SERVICO', dominio: 'OPTICA', quantidade: 1, valor_unitario: 100 }]
  });
  const osWithAccent = await gestor.req('POST', '/api/os', {
    cliente_id: cli.json.client.id,
    dominio: 'OPTICA',
    material_peca: 'Titânio',
    itens: [{ item_id: q1.json.item.id, tipo: 'SERVICO', dominio: 'OPTICA', quantidade: 1, valor_unitario: 100 }]
  });
  assert.equal(osNoAccent.status, 201);
  assert.equal(osWithAccent.status, 201);

  assert.equal((await gestor.req('POST', `/api/os/${osNoAccent.json.order.id}/retrabalho`, { causa_raiz_retrabalho: 'Peca solta' })).status, 201);
  assert.equal((await gestor.req('POST', `/api/os/${osWithAccent.json.order.id}/retrabalho`, { causa_raiz_retrabalho: 'Peça solta' })).status, 201);

  const ops = await gestor.req('GET', '/api/bi/ops-quality?mode=MONTH');
  assert.equal(ops.status, 200);
  const tiGroups = ops.json.mix_materiais.filter((m) => canonicalKey(m.label) === 'titanio');
  assert.equal(tiGroups.length, 1);
  assert.equal(tiGroups[0].label, 'Titânio');
  assert.equal(tiGroups[0].qtd, 4); // 2 originais + 2 retrabalhos herdando o material

  const causeGroups = ops.json.qualidade.top_causas_retrabalho.filter((c) => canonicalKey(c.causa) === 'peca solta');
  assert.equal(causeGroups.length, 1);
  assert.equal(causeGroups[0].causa, 'Peça solta');
  assert.equal(causeGroups[0].qtd, 2);
});
