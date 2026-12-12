'use strict';

/**
 * Backup incremental e reciclagem segura de midias WebP de OS entregues.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { logAudit } = require('./audit-service');
const { buildZipBuffer } = require('../utils/zip-lite');
const { writeEncryptedArchive, mirrorBackupFile } = require('../utils/vault-crypto');

const CONFIG_KEY_MEDIA_MANIFEST = 'backup_media_manifest_json';

function getConfigValue(db, key) {
  const row = db.prepare('SELECT valor FROM configuracoes WHERE chave = ?').get(String(key));
  return row ? row.valor : null;
}

function setConfigValue(db, key, value, description = '') {
  db.prepare(
    `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em)
     VALUES (?, ?, ?, datetime('now', 'localtime'))
     ON CONFLICT(chave) DO UPDATE SET
       valor = excluded.valor,
       atualizado_em = datetime('now', 'localtime')`
  ).run(String(key), String(value ?? ''), String(description || key));
}

function formatTimestampSlug(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds())
  ].join('');
}

function collectFilesRecursively(dirPath, rootDir, acc = []) {
  if (!fs.existsSync(dirPath)) return acc;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursively(abs, rootDir, acc);
    } else if (entry.isFile()) {
      const rel = path.relative(rootDir, abs).replace(/\\/g, '/');
      acc.push({ abs, rel });
    }
  }
  return acc;
}

function createIncrementalMediaBackup(db, dataDir, opts = {}, actor = null, vaultHelpers = {}) {
  const rawCfg = vaultHelpers.readRawVaultConfig(db);
  const { password, keyMode } = vaultHelpers.resolveBackupKey(db, dataDir, rawCfg, opts);
  const mediaRoot = path.resolve(dataDir, 'media');
  const allFiles = collectFilesRecursively(mediaRoot, mediaRoot);

  let manifest = {};
  try {
    manifest = JSON.parse(getConfigValue(db, CONFIG_KEY_MEDIA_MANIFEST) || '{}') || {};
  } catch (_err) {
    manifest = {};
  }

  const changedEntries = [];
  const nextManifest = { ...manifest };

  for (const file of allFiles) {
    const buf = fs.readFileSync(file.abs);
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    if (opts.force || manifest[file.rel] !== hash) {
      changedEntries.push({ name: file.rel, data: buf });
      nextManifest[file.rel] = hash;
    }
  }

  if (changedEntries.length === 0) {
    return {
      skipped: true,
      changed_count: 0,
      total_media_files: allFiles.length,
      message: 'Nenhuma midia nova ou modificada desde o ultimo snapshot.'
    };
  }

  const backupDir = path.resolve(dataDir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const fileName = `cti-media-${formatTimestampSlug()}.ctibkp`;
  const destPath = path.join(backupDir, fileName);
  const zipBuf = buildZipBuffer(changedEntries);
  const createdAt = new Date().toISOString();

  const { sizeBytes } = writeEncryptedArchive(destPath, zipBuf, password, {
    kind: 'MEDIA_INCREMENTAL',
    tag: 'media',
    key_mode: keyMode,
    files_count: changedEntries.length,
    created_at: createdAt
  });

  setConfigValue(db, CONFIG_KEY_MEDIA_MANIFEST, JSON.stringify(nextManifest), 'Manifesto incremental de midias WebP');
  const mirror = rawCfg.mirror_dir ? mirrorBackupFile(destPath, rawCfg.mirror_dir) : { mirrored: false, skipped: true };

  if (actor) {
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'COFRE',
      acao: 'CRIAR_BACKUP_MIDIA',
      entidade: 'backups',
      resumo: `Backup incremental de ${changedEntries.length} midia(s) WebP (${fileName})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  }

  return {
    skipped: false,
    file_name: fileName,
    size_bytes: sizeBytes,
    changed_count: changedEntries.length,
    total_media_files: allFiles.length,
    key_mode: keyMode,
    created_at: createdAt,
    mirror
  };
}

function recycleDeliveredMedia(db, dataDir, opts = {}, actor = null, vaultHelpers = {}) {
  const rawCfg = vaultHelpers.readRawVaultConfig(db);
  const dryRun = opts.dry_run !== false;
  const cutoffDays = opts.cutoff_days !== undefined
    ? Math.max(0, Number(opts.cutoff_days) || 0)
    : rawCfg.recycle_months * 30;

  const rows = db.prepare(
    `SELECT f.id, f.os_id, f.caminho_arquivo, f.tamanho_bytes, os.codigo_os,
            COALESCE(os.entregue_em, f.criado_em, os.criado_em) AS data_ref
     FROM os_fotos f
     JOIN ordens_servico os ON os.id = f.os_id
     WHERE f.ativo = 1
       AND os.status = 'ENTREGUE'
       AND datetime(COALESCE(os.entregue_em, f.criado_em, os.criado_em)) <= datetime('now', 'localtime', ?)`
  ).all(`-${cutoffDays} days`);

  const mediaRoot = path.resolve(dataDir, 'media');
  const totalBytes = rows.reduce((sum, r) => sum + Number(r.tamanho_bytes || 0), 0);

  if (dryRun) {
    return {
      dry_run: true,
      cutoff_days: cutoffDays,
      count: rows.length,
      bytes_freed: totalBytes,
      items: rows
    };
  }

  let removedCount = 0;
  let freedBytes = 0;
  db.transaction(() => {
    const deactivateStmt = db.prepare('UPDATE os_fotos SET ativo = 0 WHERE id = ?');
    for (const row of rows) {
      deactivateStmt.run(row.id);
      const cleanRel = String(row.caminho_arquivo || '').replace(/\\/g, '/').replace(/^\/+/, '');
      const absPath = path.resolve(mediaRoot, cleanRel);
      if (absPath.startsWith(mediaRoot + path.sep) && fs.existsSync(absPath)) {
        try {
          const stat = fs.statSync(absPath);
          fs.unlinkSync(absPath);
          freedBytes += stat.size;
        } catch (_err) {
          freedBytes += Number(row.tamanho_bytes || 0);
        }
      }
      removedCount += 1;
    }
  })();

  if (actor) {
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'COFRE',
      acao: 'RECICLAR_MIDIA',
      entidade: 'os_fotos',
      resumo: `Reciclagem de ${removedCount} foto(s) WebP de OS entregues`,
      detalhes: { cutoffDays, removedCount, freedBytes },
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  }

  return {
    dry_run: false,
    cutoff_days: cutoffDays,
    removed_count: removedCount,
    bytes_freed: freedBytes
  };
}

module.exports = {
  createIncrementalMediaBackup,
  recycleDeliveredMedia
};
