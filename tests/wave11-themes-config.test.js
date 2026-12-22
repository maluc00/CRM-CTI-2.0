'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');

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

test('Onda 11 - Migracao 1.10.0, 5 temas curados, personalizacao de cantos/densidade e YIQ', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cti-wave11-data-'));
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cti-wave11-app-'));
  const server = createAppServer({ dataDir, rootDir, port: 0, enforceLanPinOnLoopback: false, disableBackgroundJobs: true });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.stop();
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_e) { /* noop */ }
    try { fs.rmSync(rootDir, { recursive: true, force: true }); } catch (_e) { /* noop */ }
  });

  const gestor = new CookieClient(baseUrl);
  assert.equal((await gestor.req('POST', '/api/auth/setup', { nome: 'Gestor 11', login: 'gestor11', senha: 'pass-wave11', gestao_pin: '4321' })).status, 201);

  const verRow = server.db.prepare("SELECT valor FROM configuracoes WHERE chave = 'schema_version'").get();
  assert.equal(verRow.valor, '1.10.0');

  const themes = ['warm-atelier', 'titanium-dark', 'crisp-studio', 'midnight-slate', 'forest-craft'];
  for (const themeId of themes) {
    const res = await gestor.req('PUT', '/api/system/settings', { theme_mode: themeId });
    assert.equal(res.status, 200, `${themeId}: ${res.text}`);
    assert.equal(res.json.settings.theme_mode, themeId);
  }

  // Tema invalido deve ser rejeitado
  const bad = await gestor.req('PUT', '/api/system/settings', { theme_mode: 'neon-invalid' });
  assert.equal(bad.status, 400);

  // Trigger SQLite tambem bloqueia tema invalido direto no banco
  assert.throws(() => {
    server.db.prepare("UPDATE configuracoes SET valor = 'neon-invalid' WHERE chave = 'theme_mode'").run();
  }, /TEMA_INVALIDO/);

  // Personalizacao ui_custom_theme e contraste YIQ
  const cust = await gestor.req('PUT', '/api/system/settings', {
    theme_mode: 'midnight-slate',
    accent_color: '#FACC15', // amarelo claro -> contraste escuro automatico
    ui_custom_theme: { radius: 'round', density: 'compact', accent_preset: 'custom' }
  });
  assert.equal(cust.status, 200);
  assert.equal(cust.json.settings.ui_custom_theme.radius, 'round');
  assert.equal(cust.json.settings.ui_custom_theme.density, 'compact');
  assert.equal(cust.json.settings.accent_contrast.contrastText, '#121316');

  // Valores invalidos de radius/density sao normalizados com seguranca
  const norm = await gestor.req('PUT', '/api/system/settings', {
    ui_custom_theme: { radius: 'gigante', density: 'ultra' }
  });
  assert.equal(norm.status, 200);
  assert.equal(norm.json.settings.ui_custom_theme.radius, 'balanced');
  assert.equal(norm.json.settings.ui_custom_theme.density, 'comfortable');

  // Asset JS do seletor visual existe
  assert.equal((await gestor.req('GET', '/js/utils/theme-picker.js')).status, 200);
});
