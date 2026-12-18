'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { writeAtomicBuffer } = require('../utils/vault-crypto');
const { isPrivateLanIp } = require('../utils/crypto-auth');

const CONFIG_KEY_STAGED = 'updater_staged_json';
const MAX_STAGED_BYTES = 35 * 1024 * 1024;

function getConfigJson(db, key, fallback) {
  const row = db.prepare('SELECT valor FROM configuracoes WHERE chave = ?').get(String(key));
  if (!row || !row.valor) return fallback;
  try {
    return JSON.parse(row.valor);
  } catch (_err) {
    return fallback;
  }
}

function setConfigJson(db, key, value, description) {
  db.prepare(
    `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em)
     VALUES (?, ?, ?, datetime('now', 'localtime'))
     ON CONFLICT(chave) DO UPDATE SET
       valor = excluded.valor,
       atualizado_em = datetime('now', 'localtime')`
  ).run(String(key), JSON.stringify(value), String(description || key));
}

function stagingDirFor(dataDir) {
  return path.resolve(dataDir, 'updates-staging');
}

function clearStagedUpdate(db, dataDir) {
  const cur = getConfigJson(db, CONFIG_KEY_STAGED, null);
  if (cur && cur.file_name && dataDir) {
    const target = path.resolve(stagingDirFor(dataDir), path.basename(cur.file_name));
    if (fs.existsSync(target)) {
      try { fs.unlinkSync(target); } catch (_err) { /* Ignora */ }
    }
  }
  db.prepare('DELETE FROM configuracoes WHERE chave = ?').run(CONFIG_KEY_STAGED);
}

function getStagedUpdate(db, dataDir) {
  if (!dataDir) return null;
  const meta = getConfigJson(db, CONFIG_KEY_STAGED, null);
  if (!meta || !meta.file_name || !meta.version || !meta.sha256) return null;
  const target = path.resolve(stagingDirFor(dataDir), path.basename(meta.file_name));
  if (!target.startsWith(stagingDirFor(dataDir) + path.sep) || !fs.existsSync(target)) {
    clearStagedUpdate(db, dataDir);
    return null;
  }
  return { ...meta, ready: true };
}

function readStagedZipBuffer(db, dataDir) {
  const staged = getStagedUpdate(db, dataDir);
  if (!staged) {
    const err = new Error('Nenhuma atualizacao baixada em segundo plano disponivel.');
    err.code = 'STAGING_AUSENTE';
    err.statusCode = 404;
    throw err;
  }
  const target = path.resolve(stagingDirFor(dataDir), path.basename(staged.file_name));
  const buffer = fs.readFileSync(target);
  const actualSha = crypto.createHash('sha256').update(buffer).digest('hex').toLowerCase();
  if (actualSha !== String(staged.sha256).toLowerCase()) {
    clearStagedUpdate(db, dataDir);
    const err = new Error('Checksum SHA-256 do pacote em staging divergiu e foi descartado.');
    err.code = 'SHA256_DIVERGENTE';
    err.statusCode = 400;
    throw err;
  }
  return { buffer, staged };
}

async function stageRemoteUpdate(db, dataDir, checkSummary, opts = {}) {
  if (!dataDir || !checkSummary || !checkSummary.update_available || !checkSummary.download_url) {
    return null;
  }
  const expectedSha = String(checkSummary.sha256 || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expectedSha)) {
    return { ready: false, skipped: true, reason: 'SHA256_AUSENTE_NA_RELEASE' };
  }

  const existing = getStagedUpdate(db, dataDir);
  if (existing && existing.version === checkSummary.latest_version && existing.sha256 === expectedSha) {
    return existing;
  }

  let parsed;
  try {
    parsed = new URL(String(checkSummary.download_url));
  } catch (_err) {
    return { ready: false, error: 'URL de download invalida.' };
  }
  const hostClean = String(parsed.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  const isLocalHost = hostClean === 'localhost' || isPrivateLanIp(hostClean);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalHost)) {
    return { ready: false, error: 'Download exige HTTPS.' };
  }

  try {
    const res = await fetch(parsed.toString(), {
      method: 'GET',
      signal: AbortSignal.timeout(Number(opts.timeoutMs || 25000)),
      headers: { 'User-Agent': 'CTI-Pro-CRM-Updater' }
    });
    if (!res.ok) return { ready: false, error: `HTTP ${res.status}` };
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > MAX_STAGED_BYTES) {
      return { ready: false, error: 'Pacote excede 35 MB.' };
    }
    const actualSha = crypto.createHash('sha256').update(buffer).digest('hex').toLowerCase();
    if (actualSha !== expectedSha) {
      return { ready: false, error: 'SHA-256 divergiu no download em segundo plano.' };
    }

    const safeVer = String(checkSummary.latest_version || '0.0.0').replace(/[^a-zA-Z0-9._-]/g, '_');
    const fileName = `update-v${safeVer}.zip`;
    const destDir = stagingDirFor(dataDir);
    fs.mkdirSync(destDir, { recursive: true });
    writeAtomicBuffer(path.join(destDir, fileName), buffer);

    const meta = {
      version: String(checkSummary.latest_version),
      file_name: fileName,
      sha256: expectedSha,
      size_bytes: buffer.length,
      notes: String(checkSummary.notes || ''),
      downloaded_at: new Date().toISOString(),
      ready: true
    };
    setConfigJson(db, CONFIG_KEY_STAGED, meta, 'Pacote de atualizacao baixado em segundo plano');
    return meta;
  } catch (err) {
    return { ready: false, error: err.message || 'Falha ao baixar em segundo plano.' };
  }
}

function setStagedApplyOnNextBoot(db, dataDir, enabled) {
  const existing = getStagedUpdate(db, dataDir);
  if (!existing) {
    const err = new Error('Nenhuma atualizacao baixada em segundo plano para agendar.');
    err.code = 'STAGING_AUSENTE';
    err.statusCode = 404;
    throw err;
  }
  const next = {
    ...existing,
    apply_on_next_boot: Boolean(enabled),
    scheduled_at: enabled ? new Date().toISOString() : null
  };
  setConfigJson(db, CONFIG_KEY_STAGED, next, 'Pacote de atualizacao baixado em segundo plano');
  return next;
}

module.exports = {
  getStagedUpdate,
  readStagedZipBuffer,
  clearStagedUpdate,
  stageRemoteUpdate,
  setStagedApplyOnNextBoot
};
