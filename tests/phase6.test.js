'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');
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

test('Fase 6 - Cofre AES-256-GCM, Espelhamento Nuvem, Auto-Backup no Caixa e Auto-Updater Seguro', async (t) => {
  const dataDir = createTempDir('cti-final-phase6-data-');
  const mirrorDir = createTempDir('cti-final-phase6-mirror-');
  const targetRootDir = createTempDir('cti-final-phase6-app-');
  let restartRequestedCount = 0;

  const server = createAppServer({
    dataDir,
    port: 0,
    enforceLanPinOnLoopback: false,
    disableProcessExit: true,
    onRequestRestart: () => {
      restartRequestedCount += 1;
    }
  });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  // Servidor HTTP mock para simular GitHub Releases e manifest.json
  const releaseZipBuf = buildZipBuffer([
    { name: 'cti-pro-crm-v1.2.0/public/fase6-ok.txt', data: 'versao-1.2.0-homologada\n' },
    { name: 'cti-pro-crm-v1.2.0/package.json', data: JSON.stringify({ name: 'cti-pro-crm', version: '1.2.0' }, null, 2) },
    { name: 'cti-pro-crm-v1.2.0/data/cti_oficina.db', data: 'TENTATIVA-SOBRESCRITA-DB' },
    { name: 'cti-pro-crm-v1.2.0/data/fake.ctibkp', data: 'TENTATIVA-COFRE' }
  ]);
  const releaseSha256 = crypto.createHash('sha256').update(releaseZipBuf).digest('hex');

  let mockPort = 0;
  const mockServer = http.createServer((req, res) => {
    if (req.url === '/repos/cti/crm/releases/latest') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        tag_name: 'v1.2.0',
        body: `Release de teste\nsha256: ${releaseSha256}`,
        published_at: '2026-12-12T20:00:00Z',
        assets: [
          {
            name: 'cti-pro-crm-v1.2.0.zip',
            browser_download_url: `http://127.0.0.1:${mockPort}/release.zip`
          }
        ]
      }));
      return;
    }
    if (req.url === '/manifest.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        version: '1.2.0',
        notes: 'Manifesto customizado',
        download_url: `http://127.0.0.1:${mockPort}/release.zip`,
        sha256: releaseSha256
      }));
      return;
    }
    if (req.url === '/release.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.end(releaseZipBuf);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  mockPort = mockServer.address().port;

  t.after(async () => {
    await new Promise((resolve) => mockServer.close(() => resolve()));
    await server.stop();
    removeDirSafe(dataDir);
    removeDirSafe(mirrorDir);
    removeDirSafe(targetRootDir);
  });

  const gestor = new CookieClient(baseUrl);
  const setupRes = await gestor.req('POST', '/api/auth/setup', {
    nome: 'Allan Gestor',
    login: 'allan',
    senha: 'pass-gestor',
    gestao_pin: '4321'
  });
  assert.equal(setupRes.status, 201);

  // 1. Cliente sentinela antes do backup
  const cliBefore = await gestor.req('POST', '/api/clients', {
    nome: 'Cliente Antes Backup',
    telefone: '11991234567'
  });
  assert.equal(cliBefore.status, 201);

  // Configura mirror_dir (Opcao A) + Senha Mestra do Cofre
  const cfgRes = await gestor.req('PUT', '/api/vault/config', {
    mirror_dir: mirrorDir,
    retention_count: 10,
    recycle_months: 6,
    auto_backup_on_cash_close: true,
    master_password: 'cofre-segredo-99'
  });
  assert.equal(cfgRes.status, 200);
  assert.equal(cfgRes.json.config.key_mode, 'USER');
  assert.equal(cfgRes.json.config.mirror_dir, mirrorDir);

  // Backup relampago cifrado com senha mestra + espelhamento atomico
  const bkpRes = await gestor.req('POST', '/api/vault/backup/lightning', {
    password: 'cofre-segredo-99',
    tag: 'sentinela'
  });
  assert.equal(bkpRes.status, 201);
  assert.equal(bkpRes.json.key_mode, 'USER');
  assert.equal(bkpRes.json.mirror.mirrored, true);
  const backupFileName = bkpRes.json.file_name;
  assert.equal(fs.existsSync(path.join(mirrorDir, backupFileName)), true);

  // Download .ctibkp e validacao de magic bytes
  const dlRes = await gestor.req('GET', `/api/vault/download/${encodeURIComponent(backupFileName)}`);
  assert.equal(dlRes.status, 200);
  assert.equal(dlRes.buf.subarray(0, 8).toString('ascii'), 'CTIBKP01');

  // Adulteracao de 1 byte no arquivo cifrado deve falhar no AES-GCM
  const tampered = Buffer.from(dlRes.buf);
  tampered[tampered.length - 25] ^= 0xff;
  const tamperRestore = await gestor.req('POST', '/api/vault/restore', {
    archive_base64: tampered.toString('base64'),
    password: 'cofre-segredo-99'
  });
  assert.equal(tamperRestore.status, 400);
  assert.equal(tamperRestore.json.code, 'FALHA_AUTENTICACAO_AES_GCM');

  // Senha incorreta tambem falha no AES-GCM
  const wrongPwdRestore = await gestor.req('POST', '/api/vault/restore', {
    file_name: backupFileName,
    password: 'senha-errada-00'
  });
  assert.equal(wrongPwdRestore.status, 400);
  assert.equal(wrongPwdRestore.json.code, 'FALHA_AUTENTICACAO_AES_GCM');

  // Cria cliente apos backup e restaura o snapshot sentinela
  const cliAfter = await gestor.req('POST', '/api/clients', {
    nome: 'Cliente Apos Backup',
    telefone: '11998887766'
  });
  assert.equal(cliAfter.status, 201);

  const restoreOk = await gestor.req('POST', '/api/vault/restore', {
    file_name: backupFileName,
    password: 'cofre-segredo-99'
  });
  assert.equal(restoreOk.status, 200);
  assert.equal(restoreOk.json.ok, true);
  assert.match(restoreOk.json.pre_restore_backup, /^cti-db-.*-pre-restore\.ctibkp$/);

  const clientsAfterRestore = await gestor.req('GET', '/api/clients?search=Cliente');
  assert.equal(clientsAfterRestore.status, 200);
  const nomes = (clientsAfterRestore.json.clients || []).map((c) => c.nome);
  assert.equal(nomes.includes('Cliente Antes Backup'), true);
  assert.equal(nomes.includes('Cliente Apos Backup'), false);

  // 2. Midia Incremental + Auto-backup no fechamento de caixa + Reciclagem WebP
  const mediaMonthDir = path.join(dataDir, 'media', '2026-01');
  fs.mkdirSync(mediaMonthDir, { recursive: true });
  const fakeWebp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4, 16), Buffer.from('WEBPVP8 '), Buffer.alloc(16, 7)]);
  const mediaFilePath = path.join(mediaMonthDir, 'os-antiga-antes.webp');
  fs.writeFileSync(mediaFilePath, fakeWebp);

  const mediaBkp1 = await gestor.req('POST', '/api/vault/backup/media', { password: 'cofre-segredo-99' });
  assert.equal(mediaBkp1.status, 201);
  assert.equal(mediaBkp1.json.changed_count, 1);
  assert.equal(mediaBkp1.json.mirror.mirrored, true);

  const mediaBkp2 = await gestor.req('POST', '/api/vault/backup/media', { password: 'cofre-segredo-99' });
  assert.equal(mediaBkp2.status, 200);
  assert.equal(mediaBkp2.json.skipped, true);

  // Abre turno de caixa e fecha -> dispara auto-backup automatico
  const openCash = await gestor.req('POST', '/api/cash/open', { saldo_inicial_especie: 100 });
  assert.equal(openCash.status, 201);
  const closeCash = await gestor.req('POST', '/api/cash/close', {
    contagem_denominacoes: { '100': 1 },
    observacoes: ''
  });
  assert.equal(closeCash.status, 200);
  assert.equal(closeCash.json.auto_backup.ok, true);
  assert.match(closeCash.json.auto_backup.file_name, /^cti-db-.*-fechamento-caixa\.ctibkp$/);
  assert.equal(fs.existsSync(path.join(mirrorDir, closeCash.json.auto_backup.file_name)), true);

  // Prepara foto em OS entregue antiga para testar reciclagem dry_run e real
  const osRes = await gestor.req('POST', '/api/os', {
    cliente_id: cliBefore.json.client.id,
    dominio: 'OPTICA',
    marca_modelo: 'Armacao Teste Reciclagem',
    itens: [{ descricao: 'Ajuste charneira', tipo: 'SERVICO', dominio: 'OPTICA', quantidade: 1, valor_unitario: 80 }]
  });
  assert.equal(osRes.status, 201);
  const osId = osRes.json.order.id;
  server.db.prepare("UPDATE ordens_servico SET status = 'ENTREGUE', entregue_em = datetime('now', 'localtime', '-240 days') WHERE id = ?").run(osId);
  server.db.prepare("INSERT INTO os_fotos (os_id, momento, caminho_arquivo, tamanho_bytes) VALUES (?, 'ANTES', '2026-01/os-antiga-antes.webp', ?)").run(osId, fakeWebp.length);

  const recDry = await gestor.req('POST', '/api/vault/media/recycle', { dry_run: true, cutoff_days: 180 });
  assert.equal(recDry.status, 200);
  assert.equal(recDry.json.count, 1);

  const recReal = await gestor.req('POST', '/api/vault/media/recycle', { dry_run: false, cutoff_days: 180 });
  assert.equal(recReal.status, 200);
  assert.equal(recReal.json.removed_count, 1);
  assert.equal(fs.existsSync(mediaFilePath), false);

  // 3. Auto-Updater (GitHub Releases mock, Manifest, Anti Path-Traversal, Isolamento data/)
  const updCfgRes = await gestor.req('PUT', '/api/updater/config', {
    source: `http://127.0.0.1:${mockPort}/repos/cti/crm/releases/latest`
  });
  assert.equal(updCfgRes.status, 200);

  const checkGithub = await gestor.req('POST', '/api/updater/check', {});
  assert.equal(checkGithub.status, 200);
  assert.equal(checkGithub.json.ok, true);
  assert.equal(checkGithub.json.source_type, 'GITHUB_RELEASES');
  assert.equal(checkGithub.json.latest_version, '1.2.0');
  assert.equal(checkGithub.json.update_available, true);

  const checkManifest = await gestor.req('POST', '/api/updater/check', {
    source: `http://127.0.0.1:${mockPort}/manifest.json`
  });
  assert.equal(checkManifest.status, 200);
  assert.equal(checkManifest.json.source_type, 'CUSTOM_MANIFEST');
  assert.equal(checkManifest.json.update_available, true);

  // Bloqueia ZIP com path traversal
  const evilZip = buildZipBuffer([{ name: '../fora.txt', data: 'malicioso' }]);
  const evilApply = await gestor.req('POST', '/api/updater/apply', {
    zip_base64: evilZip.toString('base64'),
    targetRootDir
  });
  assert.equal(evilApply.status, 400);
  assert.equal(evilApply.json.code, 'PATH_TRAVERSAL_BLOQUEADO');

  // Aplica release remota em targetRootDir isolado e valida bloqueio de data/
  const applyRemote = await gestor.req('POST', '/api/updater/apply', {
    download_url: checkGithub.json.download_url,
    expected_sha256: checkGithub.json.sha256,
    target_version: checkGithub.json.latest_version,
    targetRootDir
  });
  assert.equal(applyRemote.status, 200);
  assert.equal(applyRemote.json.ok, true);
  assert.equal(applyRemote.json.applied_files.includes('public/fase6-ok.txt'), true);
  assert.equal(applyRemote.json.blocked_entries.includes('data/cti_oficina.db'), true);
  assert.equal(applyRemote.json.blocked_entries.includes('data/fake.ctibkp'), true);
  assert.equal(fs.existsSync(path.join(targetRootDir, 'public', 'fase6-ok.txt')), true);
  assert.equal(fs.existsSync(path.join(targetRootDir, 'data', 'cti_oficina.db')), false);
  assert.match(applyRemote.json.pre_update_backup, /^cti-db-.*-pre-update\.ctibkp$/);

  const restartRes = await gestor.req('POST', '/api/updater/restart', {});
  assert.equal(restartRes.status, 202);
  assert.equal(restartRes.json.exit_code, 75);
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(restartRequestedCount, 1);

  // 4. Asset do frontend, Hub unificado de Configuracoes e trilha de auditoria
  const uiRes = await gestor.req('GET', '/js/views/view-gestao-vault.js');
  assert.equal(uiRes.status, 200);
  assert.match(uiRes.text, /CTI_VIEW_GESTAO_VAULT/);

  const gestaoUiRes = await gestor.req('GET', '/js/views/view-gestao.js');
  assert.equal(gestaoUiRes.status, 200);
  assert.match(gestaoUiRes.text, /renderConfiguracoesHub/);
  assert.match(gestaoUiRes.text, /resolveGestaoRoute/);
  assert.match(gestaoUiRes.text, /id:\s*'configuracoes'/);
  assert.equal(gestaoUiRes.text.includes("id: 'whatsapp-reguas'"), false);

  const wppUiRes = await gestor.req('GET', '/js/views/view-whatsapp.js');
  assert.equal(wppUiRes.status, 200);
  assert.match(wppUiRes.text, /renderWhatsappHub/);
  assert.match(wppUiRes.text, /resolveWhatsappRoute/);
  assert.equal(wppUiRes.text.includes('openNewNpsModal'), false);

  const wppStudioRes = await gestor.req('GET', '/js/utils/wpp-tags-sim.js');
  assert.equal(wppStudioRes.status, 200);
  assert.match(wppStudioRes.text, /CTI_WPP_STUDIO/);

  // 5. WhatsApp CRM Unificado (Avisos Bancada, Campanhas, Tags +36, Cadencia e API Fallback)
  const osProntaRes = await gestor.req('POST', '/api/os', {
    cliente_id: cliBefore.json.client.id,
    dominio: 'OPTICA',
    marca_modelo: 'Ray-Ban Meta',
    itens: [{ descricao: 'Solda laser ponte', tipo: 'SERVICO', dominio: 'OPTICA', quantidade: 1, valor_unitario: 120 }]
  });
  assert.equal(osProntaRes.status, 201);
  await gestor.req('POST', `/api/os/${osProntaRes.json.order.id}/status`, { status: 'PRONTO' });

  const cliFixoWpp = await gestor.req('POST', '/api/clients', {
    nome: 'Cliente Fixo Wpp',
    telefone: '(11) 3344-5566'
  });
  assert.equal(cliFixoWpp.status, 201);

  const ovRes = await gestor.req('GET', '/api/whatsapp/overview');
  assert.equal(ovRes.status, 200);
  assert.ok(ovRes.json.tags_catalog.length >= 35);
  assert.ok(ovRes.json.avisos.some((a) => a.os_id === osProntaRes.json.order.id));
  assert.ok(ovRes.json.campanhas && Array.isArray(ovRes.json.campanhas.pos_venda));

  const tagsSaveRes = await gestor.req('PUT', '/api/whatsapp/featured-tags', {
    tags: ['{primeiro_nome}', '{codigo_os}', '{chave_pix}']
  });
  assert.equal(tagsSaveRes.status, 200);
  assert.equal(tagsSaveRes.json.featured_tags.length, 3);

  // Testa API offline segura e fallback para WhatsApp Web
  const apiTest = await gestor.req('POST', '/api/whatsapp/api/test', {
    api_provider: 'EVOLUTION',
    api_base_url: 'http://127.0.0.1:59998'
  });
  assert.equal(apiTest.status, 200);
  assert.equal(apiTest.json.online, false);

  await gestor.req('PUT', '/api/whatsapp/config', {
    api_enabled: true,
    api_provider: 'EVOLUTION',
    api_base_url: 'http://127.0.0.1:59998',
    api_fallback_web: true
  });

  const sendOk = await gestor.req('POST', '/api/whatsapp/send', {
    os_id: osProntaRes.json.order.id,
    cliente_id: cliBefore.json.client.id,
    gatilho: 'AO_MARCAR_PRONTO'
  });
  assert.equal(sendOk.status, 200);
  assert.equal(sendOk.json.dispatched_via, 'WEB_FALLBACK');
  assert.ok(sendOk.json.wa_url.startsWith('https://wa.me/5511991234567?text='));
  assert.ok(sendOk.json.cadence.total_recente >= 1);

  const sendFixo = await gestor.req('POST', '/api/whatsapp/send', {
    cliente_id: cliFixoWpp.json.client.id,
    gatilho: 'REATIVACAO_CICLO'
  });
  assert.equal(sendFixo.status, 400);
  assert.equal(sendFixo.json.code, 'TELEFONE_FIXO_BLOQUEADO');

  const histWppRes = await gestor.req('GET', '/api/whatsapp/history?search=Cliente');
  assert.equal(histWppRes.status, 200);
  assert.ok(histWppRes.json.items.length >= 2);

  const auditRes = await gestor.req('GET', '/api/auth/auditoria?limit=30');
  assert.equal(auditRes.status, 200);
  const modulos = new Set((auditRes.json.auditoria || []).map((a) => a.modulo));
  assert.equal(modulos.has('COFRE'), true);
  assert.equal(modulos.has('UPDATER'), true);
  assert.equal(modulos.has('WHATSAPP'), true);
});
