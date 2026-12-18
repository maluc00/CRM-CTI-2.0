'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');
const { runScheduledAutoBackupIfDue } = require('../src/services/backup-vault-service');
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

function createFakeWebpBuffer() {
  return Buffer.concat([
    Buffer.from('RIFF', 'ascii'),
    Buffer.alloc(4, 24),
    Buffer.from('WEBPVP8 ', 'ascii'),
    Buffer.alloc(16, 9)
  ]);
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

test('Onda 3.5 - Cofre Duplo (2 Pastas + Fotos), Nuvem S3/WebDAV e Staging de Update', async (t) => {
  const dataDir = createTempDir('cti-wave35-data-');
  const appRootDir = createTempDir('cti-wave35-app-');
  const cloudUploads = [];

  const releaseZip = buildZipBuffer([
    { name: 'public/wave35-staged.txt', data: 'staged-ok-v2.1.0\n' },
    { name: 'package.json', data: JSON.stringify({ name: 'cti-pro-crm', version: '2.1.0' }, null, 2) }
  ]);
  const releaseSha = crypto.createHash('sha256').update(releaseZip).digest('hex');

  let mockPort = 0;
  const mockServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const bodyBuf = Buffer.concat(chunks);
      if (req.method === 'PUT') {
        cloudUploads.push({
          url: req.url,
          auth: req.headers.authorization || '',
          amzSha: req.headers['x-amz-content-sha256'] || '',
          size: bodyBuf.length,
          magic: bodyBuf.subarray(0, 8).toString('ascii')
        });
        res.writeHead(200);
        res.end('OK');
        return;
      }
      if (req.url === '/manifest.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          version: '2.1.0',
          notes: `Release 2.1.0 com staging\nsha256: ${releaseSha}`,
          download_url: `http://127.0.0.1:${mockPort}/release.zip`,
          sha256: releaseSha
        }));
        return;
      }
      if (req.url === '/release.zip') {
        res.writeHead(200, { 'Content-Type': 'application/zip' });
        res.end(releaseZip);
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  mockPort = mockServer.address().port;

  const server = createAppServer({
    dataDir,
    rootDir: appRootDir,
    port: 0,
    enforceLanPinOnLoopback: false,
    disableBackgroundJobs: true
  });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.stop();
    await new Promise((resolve) => mockServer.close(() => resolve()));
    removeDirSafe(dataDir);
    removeDirSafe(appRootDir);
  });

  const gestor = new CookieClient(baseUrl);
  const setup = await gestor.req('POST', '/api/auth/setup', {
    nome: 'Gestor Cofre',
    login: 'gestor35',
    senha: 'pass-gestor35',
    gestao_pin: '4321'
  });
  assert.equal(setup.status, 201);

  // 1. Pasta automaticos/: backup agendado leve (sem fotos) e controle de intervalo
  const auto1 = runScheduledAutoBackupIfDue(server.db, dataDir);
  assert.equal(auto1.skipped, false);
  assert.equal(auto1.folder, 'automaticos');
  assert.equal(fs.existsSync(path.join(dataDir, 'backups', 'automaticos', auto1.file_name)), true);

  const auto2 = runScheduledAutoBackupIfDue(server.db, dataDir);
  assert.equal(auto2.skipped, true);
  assert.equal(auto2.reason, 'not_due_yet');

  // 2. Lembrete semanal inicia pendente (due = true)
  const listBefore = await gestor.req('GET', '/api/vault/backups');
  assert.equal(listBefore.status, 200);
  assert.equal(listBefore.json.weekly_reminder.due, true);
  assert.equal(listBefore.json.folders.automaticos, 1);

  // 3. Configura WebDAV mock, gera Backup Completo (DB + Foto WebP) e valida pasta manuais/ + upload
  const webdavCfg = await gestor.req('PUT', '/api/vault/cloud', {
    provider: 'WEBDAV',
    endpoint: `http://127.0.0.1:${mockPort}/dav`,
    prefix: 'oficina',
    access_key_or_user: 'allan',
    secret: 'senha-webdav-123'
  });
  assert.equal(webdavCfg.status, 200);
  assert.equal(webdavCfg.json.cloud_config.has_secret, true);
  assert.equal(webdavCfg.json.cloud_config.secret, undefined);

  const cli = await gestor.req('POST', '/api/clients', { nome: 'Cliente Foto Backup', telefone: '(11) 95555-1234' });
  assert.equal(cli.status, 201);
  const osRes = await gestor.req('POST', '/api/os', {
    cliente_id: cli.json.client.id,
    dominio: 'OPTICA',
    itens: [{ descricao: 'Solda teste', tipo: 'SERVICO', dominio: 'OPTICA', quantidade: 1, valor_unitario: 50 }]
  });
  assert.equal(osRes.status, 201);
  const photoRes = await gestor.req('POST', `/api/os/${osRes.json.order.id}/fotos`, {
    momento: 'ANTES',
    content_base64: createFakeWebpBuffer().toString('base64')
  });
  assert.equal(photoRes.status, 201);
  const savedMediaAbs = path.join(dataDir, 'media', photoRes.json.foto.caminho_arquivo);
  assert.equal(fs.existsSync(savedMediaAbs), true);

  const fullRes = await gestor.req('POST', '/api/vault/backup/complete', {});
  assert.equal(fullRes.status, 201);
  assert.equal(fullRes.json.folder, 'manuais');
  assert.equal(fullRes.json.kind, 'FULL_WITH_MEDIA');
  assert.equal(fullRes.json.media_count, 1);
  assert.equal(fullRes.json.cloud_upload.uploaded, true);
  assert.equal(fs.existsSync(path.join(dataDir, 'backups', 'manuais', fullRes.json.file_name)), true);
  assert.ok(cloudUploads.some((u) => u.auth.startsWith('Basic ') && u.magic === 'CTIBKP01'));

  const listAfter = await gestor.req('GET', '/api/vault/backups');
  assert.equal(listAfter.json.weekly_reminder.due, false);
  assert.equal(listAfter.json.folders.manuais, 1);

  // 4. Apaga foto e cria cliente extra -> restaura FULL_WITH_MEDIA e confirma que banco + foto voltaram
  fs.unlinkSync(savedMediaAbs);
  assert.equal(fs.existsSync(savedMediaAbs), false);
  await gestor.req('POST', '/api/clients', { nome: 'Cliente Apos Completo', telefone: '(11) 94444-0000' });

  const restoreFull = await gestor.req('POST', '/api/vault/restore', { file_name: fullRes.json.file_name });
  assert.equal(restoreFull.status, 200);
  assert.equal(restoreFull.json.restored_media_count, 1);
  assert.equal(fs.existsSync(savedMediaAbs), true);

  const searchAfter = await gestor.req('GET', '/api/clients?search=Cliente');
  const namesAfter = searchAfter.json.clients.map((c) => c.nome);
  assert.equal(namesAfter.includes('Cliente Foto Backup'), true);
  assert.equal(namesAfter.includes('Cliente Apos Completo'), false);

  // 5. Testa S3/R2 SigV4 PUT via mock
  const s3Cfg = await gestor.req('PUT', '/api/vault/cloud', {
    provider: 'S3',
    endpoint: `http://127.0.0.1:${mockPort}`,
    bucket: 'cti-bucket',
    region: 'auto',
    prefix: 'loja1',
    access_key_or_user: 'AKIAEXAMPLE',
    secret: 'secret-r2-xyz'
  });
  assert.equal(s3Cfg.status, 200);
  const s3Test = await gestor.req('POST', '/api/vault/cloud/test', {});
  assert.equal(s3Test.status, 200);
  assert.equal(s3Test.json.connected, true);
  assert.ok(cloudUploads.some((u) => u.auth.startsWith('AWS4-HMAC-SHA256 ') && u.amzSha.length === 64));

  // 6. Atualizador em segundo plano (staging) + decisao do usuario de aplicar
  const chkStage = await gestor.req('POST', '/api/updater/check', {
    source: `http://127.0.0.1:${mockPort}/manifest.json`,
    stage: true
  });
  assert.equal(chkStage.status, 200);
  assert.equal(chkStage.json.update_available, true);
  assert.equal(chkStage.json.staged.ready, true);
  assert.equal(fs.existsSync(path.join(appRootDir, 'public', 'wave35-staged.txt')), false);

  const stRes = await gestor.req('GET', '/api/updater/status');
  assert.equal(stRes.status, 200);
  assert.equal(stRes.json.staged.ready, true);
  assert.equal(stRes.json.staged.version, '2.1.0');

  const applyStaged = await gestor.req('POST', '/api/updater/apply', { use_staged: true });
  assert.equal(applyStaged.status, 200);
  assert.equal(applyStaged.json.version, '2.1.0');
  assert.equal(fs.existsSync(path.join(appRootDir, 'public', 'wave35-staged.txt')), true);

  // 7. Assets UI da Onda 3.5 servidos com 200
  for (const asset of ['/js/views/view-gestao-updater.js', '/js/views/view-gestao-vault.js']) {
    const r = await gestor.req('GET', asset);
    assert.equal(r.status, 200, `Falha em ${asset}`);
  }
});
