'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { buildZipBuffer, parseZipBuffer, normalizeZipName } = require('../utils/zip-lite');
const { writeEncryptedArchive, mirrorBackupFile, createVaultError } = require('../utils/vault-crypto');
const { logAudit } = require('./audit-service');

const CONFIG_KEY_LAST_COMPLETE = 'backup_last_complete_at';

function collectMediaEntries(mediaRoot, dirPath = mediaRoot, entries = []) {
  if (!fs.existsSync(dirPath)) return entries;
  for (const item of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const abs = path.join(dirPath, item.name);
    if (item.isDirectory()) {
      collectMediaEntries(mediaRoot, abs, entries);
    } else if (item.isFile()) {
      const rel = path.relative(mediaRoot, abs).replace(/\\/g, '/');
      entries.push({ name: `media/${rel}`, data: fs.readFileSync(abs) });
    }
  }
  return entries;
}

function createCompleteBackupWithMedia(db, dataDir, opts = {}, actor = null, helpers = {}) {
  const rawCfg = helpers.readRawVaultConfig(db);
  const { password, keyMode } = helpers.resolveBackupKey(db, dataDir, rawCfg, { ...opts, tag: 'completo-manual' });
  const manuaisDir = path.resolve(dataDir, 'backups', 'manuais');
  fs.mkdirSync(manuaisDir, { recursive: true });

  const fileName = `cti-completo-${helpers.formatTimestampSlug()}.ctibkp`;
  const destPath = path.join(manuaisDir, fileName);
  const tempSnapPath = path.join(manuaisDir, `.snap-full-${process.pid}-${Date.now()}.db`);

  try {
    helpers.createConsistentSnapshot(db, tempSnapPath);
    const snapBuffer = fs.readFileSync(tempSnapPath);
    const dbSha256 = crypto.createHash('sha256').update(snapBuffer).digest('hex');

    const mediaRoot = path.resolve(dataDir, 'media');
    const mediaEntries = collectMediaEntries(mediaRoot);
    const zipEntries = [{ name: 'cti_oficina.db', data: snapBuffer }, ...mediaEntries];
    const zipBuffer = buildZipBuffer(zipEntries);
    const createdAt = new Date().toISOString();

    const { sizeBytes } = writeEncryptedArchive(destPath, zipBuffer, password, {
      kind: 'FULL_WITH_MEDIA',
      tag: 'completo-manual',
      folder: 'manuais',
      key_mode: keyMode,
      db_sha256: dbSha256,
      media_count: mediaEntries.length,
      schema_version: helpers.getDatabaseSchemaVersion(db),
      app_version: helpers.readPackageVersion(),
      created_at: createdAt
    });

    helpers.setConfigValue(db, CONFIG_KEY_LAST_COMPLETE, createdAt, 'Ultimo backup completo (banco + fotos)');
    const mirror = rawCfg.mirror_dir ? mirrorBackupFile(destPath, rawCfg.mirror_dir) : { mirrored: false, skipped: true };

    if (actor) {
      logAudit(db, {
        operadorId: actor.id || null,
        operadorNome: actor.nome || 'SISTEMA',
        modulo: 'COFRE',
        acao: 'CRIAR_BACKUP_COMPLETO',
        entidade: 'backups',
        resumo: `Backup completo gerado (${fileName}, ${mediaEntries.length} fotos, modo=${keyMode})`,
        detalhes: { fileName, sizeBytes, mediaCount: mediaEntries.length, keyMode, mirror },
        ipOrigem: actor.ipOrigem || '127.0.0.1'
      });
    }

    return {
      file_name: fileName,
      file_path: destPath,
      folder: 'manuais',
      kind: 'FULL_WITH_MEDIA',
      size_bytes: sizeBytes,
      media_count: mediaEntries.length,
      key_mode: keyMode,
      db_sha256: dbSha256,
      created_at: createdAt,
      mirror
    };
  } finally {
    if (fs.existsSync(tempSnapPath)) {
      try { fs.unlinkSync(tempSnapPath); } catch (_err) { /* Ignora */ }
    }
  }
}

function validateSafeMediaRel(rawName) {
  const norm = normalizeZipName(rawName);
  if (!norm || norm.includes('\0') || /^[a-zA-Z]:/.test(norm) || norm.startsWith('/')) {
    throw createVaultError(`Caminho invalido no backup completo: ${rawName}`, 'PATH_TRAVERSAL_BLOQUEADO', 400);
  }
  const parts = norm.split('/');
  if (parts.some((p) => p === '..' || p === '.')) {
    throw createVaultError(`Path traversal bloqueado no backup completo: ${rawName}`, 'PATH_TRAVERSAL_BLOQUEADO', 400);
  }
  return norm;
}

function extractCompleteBackupPayload(zipBuffer) {
  const entries = parseZipBuffer(zipBuffer);
  let dbBuffer = null;
  const mediaFiles = [];

  for (const entry of entries) {
    const safeName = validateSafeMediaRel(entry.name);
    if (safeName === 'cti_oficina.db') {
      dbBuffer = entry.data;
    } else if (safeName.startsWith('media/')) {
      const rel = safeName.slice('media/'.length);
      if (rel) mediaFiles.push({ rel, data: entry.data });
    }
  }

  if (!dbBuffer) {
    throw createVaultError('Backup completo nao contem o arquivo cti_oficina.db.', 'SQLITE_INVALIDO', 400);
  }
  return { dbBuffer, mediaFiles };
}

function computeWeeklyReminder(db, backups = [], reminderDays = 7) {
  const row = db.prepare('SELECT valor FROM configuracoes WHERE chave = ?').get(CONFIG_KEY_LAST_COMPLETE);
  let lastIso = row?.valor ? String(row.valor).trim() : '';
  if (!lastIso) {
    const fullBkp = backups.find((b) => b.kind === 'FULL_WITH_MEDIA');
    if (fullBkp?.mtime_iso) lastIso = fullBkp.mtime_iso;
  }

  if (!lastIso) {
    return {
      last_complete_at: null,
      days_since_last: null,
      due: true,
      recommended_days: reminderDays
    };
  }
  const lastMs = Date.parse(lastIso);
  if (!Number.isFinite(lastMs)) {
    return { last_complete_at: lastIso, days_since_last: null, due: true, recommended_days: reminderDays };
  }
  const daysSince = Math.max(0, Math.floor((Date.now() - lastMs) / 86400000));
  return {
    last_complete_at: lastIso,
    days_since_last: daysSince,
    due: daysSince >= reminderDays,
    recommended_days: reminderDays
  };
}

module.exports = {
  createCompleteBackupWithMedia,
  extractCompleteBackupPayload,
  computeWeeklyReminder
};
