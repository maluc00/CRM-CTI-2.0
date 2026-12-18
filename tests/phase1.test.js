'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { createAppServer } = require('../server');
const { listUserTables } = require('../src/db/database');
const { resetPinRateLimits, getLanPinConfig } = require('../src/services/lan-service');

function createTempDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cti-final-phase1-'));
}

function removeDirSafe(dirPath) {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true });
  } catch (_err) {
    // Ignora falha de cleanup em arquivos temporarios no Windows
  }
}

class CookieJarClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
  }

  _absorbSetCookies(res) {
    const rawList = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [];
    for (const raw of rawList) {
      const firstPart = String(raw || '').split(';')[0];
      const eq = firstPart.indexOf('=');
      if (eq <= 0) continue;
      const name = firstPart.slice(0, eq).trim();
      const val = firstPart.slice(eq + 1).trim();
      if (!val || /Max-Age=0/i.test(raw)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, val);
      }
    }
  }

  cookieHeader() {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  async request(method, urlPath, body = undefined, extraHeaders = {}) {
    const headers = { ...extraHeaders };
    const cookieStr = this.cookieHeader();
    if (cookieStr) headers.Cookie = cookieStr;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${this.baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'manual'
    });
    this._absorbSetCookies(res);
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch (_err) {
      json = null;
    }
    return { status: res.status, headers: res.headers, text, json };
  }
}

test('Fase 1 - Schema, triggers imutaveis, auth, PIN Gestao, LAN, idempotencia e WebSocket', async (t) => {
  resetPinRateLimits();
  const dataDir = createTempDataDir();
  const server = createAppServer({
    dataDir,
    port: 0,
    enforceLanPinOnLoopback: true,
    wsHeartbeatMs: 60000
  });
  const boundPort = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${boundPort}`;

  t.after(async () => {
    await server.stop();
    removeDirSafe(dataDir);
  });

  // 1. Banco, 25 tabelas, integrity_check, modo padrao OPTICAL_ONLY e triggers
  const tables = listUserTables(server.db);
  assert.equal(tables.length, 25, `Esperava 25 tabelas, encontrou ${tables.length}: ${tables.join(', ')}`);

  const integrity = server.db.pragma('integrity_check');
  assert.equal(String(Object.values(integrity[0])[0]).toLowerCase(), 'ok');

  const opModeRow = server.db.prepare("SELECT valor FROM configuracoes WHERE chave = 'operation_mode'").get();
  assert.equal(opModeRow.valor, 'OPTICAL_ONLY');

  assert.throws(() => {
    server.db.prepare(
      `INSERT INTO caixa_ledger (tipo_movimento, categoria_dre, dominio, meio_pagamento, valor_bruto, valor_liquido, descricao)
       VALUES ('ESTORNO', 'RECEITA_SERVICO', 'OPTICA', 'PIX', -10, -10, 'Estorno teste')`
    ).run();
  }, /ESTORNO_SEM_JUSTIFICATIVA/);

  server.db.prepare(
    `INSERT INTO caixa_ledger (tipo_movimento, categoria_dre, dominio, meio_pagamento, valor_bruto, valor_liquido, descricao)
     VALUES ('SUPRIMENTO', 'CAIXA', 'GERAL', 'ESPECIE', 50, 50, 'Abertura teste')`
  ).run();
  assert.throws(() => {
    server.db.prepare("UPDATE caixa_ledger SET valor_bruto = 99 WHERE descricao = 'Abertura teste'").run();
  }, /VIOLACAO_LEDGER_IMUTAVEL/);
  assert.throws(() => {
    server.db.prepare("DELETE FROM caixa_ledger WHERE descricao = 'Abertura teste'").run();
  }, /VIOLACAO_LEDGER_IMUTAVEL/);

  server.db.prepare(
    "INSERT INTO auditoria_acoes (modulo, acao, resumo) VALUES ('TESTE', 'REGISTRO', 'Linha teste auditoria')"
  ).run();
  assert.throws(() => {
    server.db.prepare('DELETE FROM auditoria_acoes').run();
  }, /VIOLACAO_AUDITORIA_IMUTAVEL/);
  assert.throws(() => {
    server.db.prepare("UPDATE auditoria_acoes SET resumo = 'Alterado'").run();
  }, /VIOLACAO_AUDITORIA_IMUTAVEL/);

  server.db.prepare("INSERT INTO clientes (nome, telefone_e164) VALUES ('Teste Cliente', '+5511999998888')").run();
  assert.throws(() => {
    server.db.prepare("DELETE FROM clientes WHERE telefone_e164 = '+5511999998888'").run();
  }, /SOFT_DELETE_OBRIGATORIO/);

  // 2. Bloqueio LAN PIN antes do pareamento e rate limit apos 5 erros
  const adminClient = new CookieJarClient(baseUrl);
  const health = await adminClient.request('GET', '/api/system/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.setup_required, true);

  const blockedBeforePin = await adminClient.request('GET', '/api/auth/status');
  assert.equal(blockedBeforePin.status, 401);
  assert.equal(blockedBeforePin.json.code, 'LAN_PIN_REQUIRED');

  const rateClient = new CookieJarClient(baseUrl);
  for (let i = 0; i < 5; i += 1) {
    const bad = await rateClient.request('POST', '/api/system/verify-lan-pin', { pin: '0000' });
    assert.equal(bad.status, 401);
  }
  const locked = await rateClient.request('POST', '/api/system/verify-lan-pin', { pin: '0000' });
  assert.equal(locked.status, 429);
  assert.equal(locked.json.code, 'LAN_PIN_RATE_LIMITED');
  resetPinRateLimits();

  const initialLanPin = getLanPinConfig(server.db).pinCode;
  assert.match(initialLanPin, /^\d{4,6}$/);

  const qrPair = await adminClient.request('GET', `/?pin=${initialLanPin}`);
  assert.equal(qrPair.status, 302);
  assert.equal(qrPair.headers.get('location'), '/');

  const authStatusAfterPin = await adminClient.request('GET', '/api/auth/status');
  assert.equal(authStatusAfterPin.status, 200);
  assert.equal(authStatusAfterPin.json.setup_required, true);
  assert.equal(authStatusAfterPin.json.authenticated, false);

  // 3. Setup inicial do gestor (PBKDF2, sem senha em texto plano)
  const setupRes = await adminClient.request('POST', '/api/auth/setup', {
    nome: 'Allan Gestor',
    login: 'allan',
    senha: 'segredo-forte-123',
    gestao_pin: '4321'
  });
  assert.equal(setupRes.status, 201);
  assert.equal(setupRes.json.operator.perfil, 'GESTAO');

  const storedOp = server.db.prepare("SELECT senha_hash FROM operadores WHERE login = 'allan'").get();
  assert.ok(storedOp.senha_hash.startsWith('pbkdf2_sha256$100000$'));
  assert.ok(!storedOp.senha_hash.includes('segredo-forte-123'));

  const setupDup = await adminClient.request('POST', '/api/auth/setup', {
    nome: 'Outro',
    login: 'outro',
    senha: 'abcd'
  });
  assert.equal(setupDup.status, 409);

  // 4. Criacao de operador BALCAO com protecao x-idempotency-key contra duplo clique
  const idemKey = 'op-create-001';
  const createBalcao1 = await adminClient.request(
    'POST',
    '/api/auth/operadores',
    { nome: 'Julia Balcao', login: 'julia', senha: 'julia-pass', perfil: 'BALCAO' },
    { 'x-idempotency-key': idemKey }
  );
  assert.equal(createBalcao1.status, 201);

  const createBalcaoReplay = await adminClient.request(
    'POST',
    '/api/auth/operadores',
    { nome: 'Julia Balcao', login: 'julia', senha: 'julia-pass', perfil: 'BALCAO' },
    { 'x-idempotency-key': idemKey }
  );
  assert.equal(createBalcaoReplay.status, 201);
  assert.equal(createBalcaoReplay.headers.get('x-idempotency-replay'), 'true');
  assert.equal(createBalcaoReplay.json.operador.id, createBalcao1.json.operador.id);

  // 5. Login como BALCAO: acesso permitido ao balcao, bloqueado (403) na Gestao, liberado apos PIN de Gestao
  const balcaoClient = new CookieJarClient(baseUrl);
  await balcaoClient.request('POST', '/api/system/verify-lan-pin', { pin: initialLanPin });
  const loginBalcao = await balcaoClient.request('POST', '/api/auth/login', {
    login: 'julia',
    senha: 'julia-pass'
  });
  assert.equal(loginBalcao.status, 200);
  assert.equal(loginBalcao.json.operator.perfil, 'BALCAO');

  const raioxDenied = await balcaoClient.request('GET', '/api/system/diagnostico/raiox');
  assert.equal(raioxDenied.status, 403);
  assert.equal(raioxDenied.json.code, 'GESTAO_FORBIDDEN');

  const elevRes = await balcaoClient.request('POST', '/api/auth/verify-gestao-pin', { pin: '4321' });
  assert.equal(elevRes.status, 200);
  assert.equal(elevRes.json.gestao_elevated, true);

  const raioxAllowed = await balcaoClient.request('GET', '/api/system/diagnostico/raiox');
  assert.equal(raioxAllowed.status, 200);
  assert.equal(raioxAllowed.json.status, 'OK');
  assert.equal(raioxAllowed.json.table_count, 25);

  // 6. Rotacao de PIN de Gestao e configuracao LAN / QR SVG
  const rotatePin = await adminClient.request('PUT', '/api/auth/gestao-pin', { pin: '8765' });
  assert.equal(rotatePin.status, 200);

  const lanInfoRes = await adminClient.request('GET', '/api/system/lan');
  assert.equal(lanInfoRes.status, 200);
  assert.ok(lanInfoRes.json.qrSvg.includes('<svg'));

  const lanUpdate = await adminClient.request('PUT', '/api/system/lan', {
    server_port: 3090,
    custom_pin: '5678'
  });
  assert.equal(lanUpdate.status, 200);
  assert.equal(lanUpdate.json.server_port, 3090);
  assert.equal(lanUpdate.json.restart_required, true);

  // 7. WebSocket /ws rejeita sem sessao, conecta com sessao valida e responde ping/pong
  await assert.rejects(
    () => new Promise((resolve, reject) => {
      const badWs = new WebSocket(`ws://127.0.0.1:${boundPort}/ws`);
      badWs.once('open', () => resolve(badWs));
      badWs.once('error', reject);
      badWs.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    }),
    /401/
  );

  const wsMessages = [];
  const ws = await new Promise((resolve, reject) => {
    const clientWs = new WebSocket(`ws://127.0.0.1:${boundPort}/ws`, {
      headers: { Cookie: adminClient.cookieHeader() }
    });
    clientWs.on('message', (buf) => {
      wsMessages.push(JSON.parse(buf.toString('utf8')));
    });
    clientWs.once('open', () => resolve(clientWs));
    clientWs.once('error', reject);
  });

  ws.send(JSON.stringify({ type: 'ping' }));
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(wsMessages.some((m) => m.type === 'sync:hello'));
  assert.ok(wsMessages.some((m) => m.type === 'pong'));
  ws.close();

  // Confirma que a troca do PIN LAN invalidou outro dispositivo ate revalidar o novo PIN
  const staleLanCheck = await balcaoClient.request('GET', '/api/system/settings');
  assert.equal(staleLanCheck.status, 401);
  assert.equal(staleLanCheck.json.code, 'LAN_PIN_REQUIRED');
  const reverifyLan = await balcaoClient.request('POST', '/api/system/verify-lan-pin', { pin: '5678' });
  assert.equal(reverifyLan.status, 200);

  // 8. Listagem e revogacao de sessao em 1 clique + trilha de auditoria
  const sessionsRes = await adminClient.request('GET', '/api/auth/sessoes');
  assert.equal(sessionsRes.status, 200);
  const juliaSession = sessionsRes.json.sessoes.find((s) => s.login === 'julia');
  assert.ok(juliaSession);

  const revokeRes = await adminClient.request('DELETE', `/api/auth/sessoes/${juliaSession.sessionId}`);
  assert.equal(revokeRes.status, 200);

  const balcaoAfterRevoke = await balcaoClient.request('GET', '/api/system/settings');
  assert.equal(balcaoAfterRevoke.status, 401);
  assert.equal(balcaoAfterRevoke.json.code, 'OPERATOR_LOGIN_REQUIRED');

  const auditRes = await adminClient.request('GET', '/api/auth/auditoria?page=1&pageSize=10');
  assert.equal(auditRes.status, 200);
  assert.ok(auditRes.json.auditoria.length >= 5);
  assert.ok(auditRes.json.auditoria.length <= 10);
  assert.equal(auditRes.json.page, 1);
  assert.equal(auditRes.json.pageSize, 10);
  assert.ok(auditRes.json.total >= 5);
  assert.ok(auditRes.json.totalPages >= 1);

  const auditSearchRes = await adminClient.request('GET', '/api/auth/auditoria?search=julia&pageSize=10');
  assert.equal(auditSearchRes.status, 200);
  assert.ok(auditSearchRes.json.total >= 1);

  const pgAssetRes = await adminClient.request('GET', '/js/utils/pagination-bar.js');
  assert.equal(pgAssetRes.status, 200);
});
