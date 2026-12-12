'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');

function createTempDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cti-final-phase2-'));
}

function removeDirSafe(dirPath) {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true });
  } catch (_err) {
    // Ignora falha de cleanup em arquivos temporarios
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
    return { status: res.status, headers: res.headers, text, json };
  }
}

test('Fase 2 - Assets estaticos, CSP offline, YIQ, Modo Balcao vs Gestao e Settings', async (t) => {
  const dataDir = createTempDataDir();
  const server = createAppServer({ dataDir, port: 0, enforceLanPinOnLoopback: false });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.stop();
    removeDirSafe(dataDir);
  });

  const client = new CookieClient(baseUrl);

  // 1. Static assets e CSP estrito offline-first
  const assets = [
    '/',
    '/css/design-tokens.css',
    '/css/shell.css',
    '/css/modals-ui.css',
    '/js/icons.js',
    '/js/core/api.js',
    '/js/core/theme-engine.js',
    '/js/core/ui-dialogs.js',
    '/js/core/state-sync.js',
    '/js/core/spotlight.js',
    '/js/views/auth-screen.js',
    '/js/views/view-balcao.js',
    '/js/views/view-gestao-config.js',
    '/js/views/view-gestao.js',
    '/js/app.js'
  ];

  for (const asset of assets) {
    const res = await client.req('GET', asset);
    assert.equal(res.status, 200, `Asset falhou: ${asset}`);
    if (asset === '/') {
      const csp = res.headers.get('content-security-policy') || '';
      assert.ok(csp.includes("script-src 'self'"));
      assert.ok(!csp.includes("'unsafe-inline'") || !csp.includes("script-src 'self' 'unsafe-inline'"));
      assert.ok(!csp.includes('fonts.googleapis.com'));
    }
  }

  // 2. index.html livre de scripts inline e handlers on*=
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(indexHtml), false);
  assert.equal(/\son[a-z]+\s*=/i.test(indexHtml), false);

  // 3. Setup gestor + operador balcao e isolamento de settings privados
  const setup = await client.req('POST', '/api/auth/setup', {
    nome: 'Allan Gestor',
    login: 'allan',
    senha: 'pass-gestor',
    gestao_pin: '4321'
  });
  assert.equal(setup.status, 201);

  const opBalcao = await client.req('POST', '/api/auth/operadores', {
    nome: 'Ana Balcao',
    login: 'ana',
    senha: 'pass-balcao',
    perfil: 'BALCAO'
  });
  assert.equal(opBalcao.status, 201);

  // 4. Atualizacao de tema, foco, YIQ, modo hibrido, parceiros e impressora
  const upd1 = await client.req('PUT', '/api/system/settings', {
    theme_mode: 'titanium-dark',
    focus_mode: true,
    accent_color: '#FACC15',
    operation_mode: 'HYBRID',
    partners_mode_enabled: true,
    pix_key: '11999998888',
    printer_config: {
      paper_width: '58mm',
      driver: 'TCP_9100',
      tcp_host: '192.168.0.50',
      tcp_port: 9100
    }
  });
  assert.equal(upd1.status, 200);
  assert.equal(upd1.json.settings.theme_mode, 'titanium-dark');
  assert.equal(upd1.json.settings.focus_mode, true);
  assert.equal(upd1.json.settings.accent_contrast.contrastText, '#121316');
  assert.equal(upd1.json.settings.operation_mode, 'HYBRID');
  assert.equal(upd1.json.settings.partners_mode_enabled, true);
  assert.equal(upd1.json.settings.printer_config.paper_width, '58mm');

  const upd2 = await client.req('PUT', '/api/system/settings', {
    accent_color: '#0F766E',
    operation_mode: 'OPTICAL_ONLY',
    partners_mode_enabled: false
  });
  assert.equal(upd2.status, 200);
  assert.equal(upd2.json.settings.accent_contrast.contrastText, '#FFFFFF');
  assert.equal(upd2.json.settings.operation_mode, 'OPTICAL_ONLY');
  assert.equal(upd2.json.settings.partners_mode_enabled, false);

  // 5. BALCAO recebe apenas settings publicos (sem pix_key ou fixed_costs)
  const balcao = new CookieClient(baseUrl);
  const loginB = await balcao.req('POST', '/api/auth/login', { login: 'ana', senha: 'pass-balcao' });
  assert.equal(loginB.status, 200);

  const settingsBalcao = await balcao.req('GET', '/api/system/settings');
  assert.equal(settingsBalcao.status, 200);
  assert.equal(settingsBalcao.json.settings.pix_key, undefined);
  assert.equal(settingsBalcao.json.settings.fixed_costs, undefined);
  assert.equal(settingsBalcao.json.settings.theme_mode, 'titanium-dark');

  const settingsGestao = await client.req('GET', '/api/system/settings');
  assert.equal(settingsGestao.status, 200);
  assert.equal(settingsGestao.json.settings.pix_key, '11999998888');
  assert.ok(settingsGestao.json.settings.fixed_costs);
});
