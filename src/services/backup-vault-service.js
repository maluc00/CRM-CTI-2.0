'use strict';

/**
 * Servico do Cofre Criptografado (.ctibkp) e Espelhamento em Nuvem Local (Opcao A).
 * Mantem snapshots SQLite consistentes via VACUUM INTO + AES-256-GCM + mirror_dir.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { openDatabase } = require('../db/driver');
const { runPendingMigrations, getDatabaseSchemaVersion } = require('../db/migrator');
const { logAudit } = require('./audit-service');
const {
  createIncrementalMediaBackup: runIncrementalMediaBackup,
  recycleDeliveredMedia: runRecycleDeliveredMedia
} = require('./backup-media-service');
const {
  createCompleteBackupWithMedia,
  extractCompleteBackupPayload,
  computeWeeklyReminder
} = require('./backup-complete-service');
const { getCloudConfig } = require('./cloud-upload-service');
const {
  createVaultError,
  hashMasterPassword,
  verifyMasterPassword,
  sealLocalSecret,
  unsealLocalSecret,
  inspectArchiveHeader,
  decryptEnvelope,
  writeEncryptedArchive,
  writeAtomicBuffer,
  mirrorBackupFile,
  detectCloudSyncWarning
} = require('../utils/vault-crypto');

const CONFIG_KEY_VAULT = 'backup_vault_config_json';
const CONFIG_KEY_AUTO_KEY = 'backup_vault_auto_key_sealed';
const AUTO_TAGS = new Set(['fechamento-caixa', 'pre-update', 'pre-restore', 'auto-agendado']);

const DEFAULT_VAULT_CONFIG = {
  retention_count: 15,
  recycle_months: 6,
  mirror_dir: '',
  auto_backup_on_cash_close: true,
  auto_backup_interval_hours: 4,
  weekly_full_reminder_days: 7,
  master_password_hash: ''
};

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

function readPackageVersion() {
  try {
    const pkgPath = path.resolve(__dirname, '..', '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return String(pkg.version || '1.0.0');
  } catch (_err) {
    return '1.0.0';
  }
}

function readRawVaultConfig(db) {
  const raw = getConfigValue(db, CONFIG_KEY_VAULT);
  if (!raw) return { ...DEFAULT_VAULT_CONFIG };
  try {
    const parsed = JSON.parse(raw);
    return {
      retention_count: clampInt(parsed.retention_count, 3, 90, 15),
      recycle_months: clampInt(parsed.recycle_months, 1, 60, 6),
      mirror_dir: String(parsed.mirror_dir || '').trim(),
      auto_backup_on_cash_close: parsed.auto_backup_on_cash_close !== false,
      auto_backup_interval_hours: clampInt(parsed.auto_backup_interval_hours, 0, 24, 4),
      weekly_full_reminder_days: clampInt(parsed.weekly_full_reminder_days, 1, 30, 7),
      master_password_hash: String(parsed.master_password_hash || '')
    };
  } catch (_err) {
    return { ...DEFAULT_VAULT_CONFIG };
  }
}

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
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

function getVaultConfig(db, dataDir) {
  const raw = readRawVaultConfig(db);
  const hasMaster = Boolean(raw.master_password_hash);
  return {
    retention_count: raw.retention_count,
    recycle_months: raw.recycle_months,
    mirror_dir: raw.mirror_dir,
    auto_backup_on_cash_close: raw.auto_backup_on_cash_close,
    auto_backup_interval_hours: raw.auto_backup_interval_hours,
    weekly_full_reminder_days: raw.weekly_full_reminder_days,
    has_master_password: hasMaster,
    key_mode: hasMaster ? 'USER' : 'AUTO',
    cloud_sync_warning: detectCloudSyncWarning(dataDir)
  };
}

function updateVaultConfig(db, dataDir, payload = {}, actor = null) {
  const current = readRawVaultConfig(db);
  const next = {
    retention_count: payload.retention_count !== undefined
      ? clampInt(payload.retention_count, 3, 90, current.retention_count)
      : current.retention_count,
    recycle_months: payload.recycle_months !== undefined
      ? clampInt(payload.recycle_months, 1, 60, current.recycle_months)
      : current.recycle_months,
    mirror_dir: payload.mirror_dir !== undefined
      ? String(payload.mirror_dir || '').trim()
      : current.mirror_dir,
    auto_backup_on_cash_close: payload.auto_backup_on_cash_close !== undefined
      ? Boolean(payload.auto_backup_on_cash_close)
      : current.auto_backup_on_cash_close,
    auto_backup_interval_hours: payload.auto_backup_interval_hours !== undefined
      ? clampInt(payload.auto_backup_interval_hours, 0, 24, current.auto_backup_interval_hours)
      : current.auto_backup_interval_hours,
    weekly_full_reminder_days: payload.weekly_full_reminder_days !== undefined
      ? clampInt(payload.weekly_full_reminder_days, 1, 30, current.weekly_full_reminder_days)
      : current.weekly_full_reminder_days,
    master_password_hash: current.master_password_hash
  };

  if (payload.clear_master_password === true) {
    next.master_password_hash = '';
  } else if (typeof payload.master_password === 'string' && payload.master_password.trim().length > 0) {
    next.master_password_hash = hashMasterPassword(payload.master_password.trim());
  }

  setConfigValue(db, CONFIG_KEY_VAULT, JSON.stringify(next), 'Configuracoes do Cofre AES-256-GCM');

  if (actor) {
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'COFRE',
      acao: 'ATUALIZAR_CONFIG',
      entidade: 'configuracoes',
      resumo: `Cofre atualizado (retencao=${next.retention_count}, espelho=${next.mirror_dir ? 'ATIVO' : 'INATIVO'})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  }

  return getVaultConfig(db, dataDir);
}

function ensureAutoVaultPassword(db, dataDir) {
  const existingSealed = getConfigValue(db, CONFIG_KEY_AUTO_KEY);
  if (existingSealed) {
    const unsealed = unsealLocalSecret(existingSealed, dataDir);
    if (unsealed) return unsealed;
  }
  const freshSecret = crypto.randomBytes(32).toString('hex');
  setConfigValue(
    db,
    CONFIG_KEY_AUTO_KEY,
    sealLocalSecret(freshSecret, dataDir),
    'Chave automatica selada do Cofre'
  );
  return freshSecret;
}

function resolveBackupKey(db, dataDir, rawCfg, opts = {}) {
  const tag = String(opts.tag || 'manual').toLowerCase();
  const isSystemAutoTag = AUTO_TAGS.has(tag);
  const provided = typeof opts.password === 'string' ? opts.password.trim() : '';

  if (provided) {
    if (rawCfg.master_password_hash && !verifyMasterPassword(provided, rawCfg.master_password_hash)) {
      throw createVaultError('Senha mestra do cofre incorreta.', 'SENHA_MESTRA_INCORRETA', 400);
    }
    return { password: provided, keyMode: 'USER' };
  }

  if (rawCfg.master_password_hash && !isSystemAutoTag && !opts.forceAutoKey) {
    throw createVaultError('Informe a senha mestra configurada para gerar o backup.', 'SENHA_MESTRA_OBRIGATORIA', 400);
  }

  return { password: ensureAutoVaultPassword(db, dataDir), keyMode: 'AUTO' };
}

function pruneOldDbBackups(backupDir, retentionCount) {
  const entries = fs.readdirSync(backupDir, { withFileTypes: true })
    .filter((d) => d.isFile() && /^cti-db-.*\.ctibkp$/i.test(d.name))
    .map((d) => {
      const fullPath = path.join(backupDir, d.name);
      const stat = fs.statSync(fullPath);
      return { name: d.name, fullPath, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  let prunedCount = 0;
  for (let i = retentionCount; i < entries.length; i += 1) {
    try {
      fs.unlinkSync(entries[i].fullPath);
      prunedCount += 1;
    } catch (_err) {
      // Ignora arquivo travado
    }
  }
  return prunedCount;
}

function createConsistentSnapshot(db, tempDbPath) {
  const escaped = tempDbPath.replace(/'/g, "''");
  try {
    db.exec(`VACUUM INTO '${escaped}'`);
  } catch (_vacuumErr) {
    db.pragma('wal_checkpoint(TRUNCATE)');
    fs.copyFileSync(db.filePath, tempDbPath);
  }

  const probe = openDatabase(tempDbPath);
  try {
    const check = probe.pragma('integrity_check');
    const status = check && check[0] ? String(check[0].integrity_check || check[0].integrity_Check || Object.values(check[0])[0]) : '';
    if (status.toLowerCase() !== 'ok') {
      throw createVaultError(`Falha no integrity_check do snapshot: ${status}`, 'SNAPSHOT_CORROMPIDO', 500);
    }
  } finally {
    probe.close();
  }
}

function createLightningBackup(db, dataDir, opts = {}, actor = null) {
  const rawCfg = readRawVaultConfig(db);
  const { password, keyMode } = resolveBackupKey(db, dataDir, rawCfg, opts);
  const safeTag = String(opts.tag || 'manual').toLowerCase().replace(/[^a-z0-9-_]/g, '-').slice(0, 28) || 'manual';
  const folder = AUTO_TAGS.has(safeTag) ? 'automaticos' : 'manuais';
  const backupDir = path.resolve(dataDir, 'backups', folder);
  fs.mkdirSync(backupDir, { recursive: true });

  const fileName = `cti-db-${formatTimestampSlug()}-${safeTag}.ctibkp`;
  const destPath = path.join(backupDir, fileName);
  const tempSnapPath = path.join(backupDir, `.snap-${process.pid}-${Date.now()}.db`);

  try {
    createConsistentSnapshot(db, tempSnapPath);
    const snapBuffer = fs.readFileSync(tempSnapPath);
    const dbSha256 = crypto.createHash('sha256').update(snapBuffer).digest('hex');
    const createdAt = new Date().toISOString();

    const { sizeBytes } = writeEncryptedArchive(destPath, snapBuffer, password, {
      kind: 'SQLITE_FULL',
      tag: safeTag,
      folder,
      key_mode: keyMode,
      db_sha256: dbSha256,
      schema_version: getDatabaseSchemaVersion(db),
      app_version: readPackageVersion(),
      created_at: createdAt
    });

    const prunedCount = pruneOldDbBackups(backupDir, rawCfg.retention_count);
    const mirror = rawCfg.mirror_dir ? mirrorBackupFile(destPath, rawCfg.mirror_dir) : { mirrored: false, skipped: true };

    if (actor) {
      logAudit(db, {
        operadorId: actor.id || null,
        operadorNome: actor.nome || 'SISTEMA',
        modulo: 'COFRE',
        acao: 'CRIAR_BACKUP_DB',
        entidade: 'backups',
        resumo: `Backup .ctibkp gerado (${folder}/${fileName}, modo=${keyMode})`,
        detalhes: { fileName, folder, sizeBytes, keyMode, tag: safeTag, mirror },
        ipOrigem: actor.ipOrigem || '127.0.0.1'
      });
    }

    return {
      file_name: fileName,
      file_path: destPath,
      folder,
      size_bytes: sizeBytes,
      key_mode: keyMode,
      tag: safeTag,
      db_sha256: dbSha256,
      created_at: createdAt,
      mirror,
      pruned_count: prunedCount
    };
  } finally {
    if (fs.existsSync(tempSnapPath)) {
      try { fs.unlinkSync(tempSnapPath); } catch (_err) { /* Ignora */ }
    }
  }
}

function createCompleteBackup(db, dataDir, opts = {}, actor = null) {
  return createCompleteBackupWithMedia(db, dataDir, opts, actor, {
    readRawVaultConfig,
    resolveBackupKey,
    formatTimestampSlug,
    createConsistentSnapshot,
    getDatabaseSchemaVersion,
    readPackageVersion,
    setConfigValue
  });
}

function createIncrementalMediaBackup(db, dataDir, opts = {}, actor = null) {
  return runIncrementalMediaBackup(db, dataDir, opts, actor, {
    readRawVaultConfig,
    resolveBackupKey
  });
}

function recycleDeliveredMedia(db, dataDir, opts = {}, actor = null) {
  return runRecycleDeliveredMedia(db, dataDir, opts, actor, {
    readRawVaultConfig
  });
}

function getSafeBackupFilePath(dataDir, fileName) {
  const cleanName = path.basename(String(fileName || '').trim());
  if (!cleanName || !cleanName.endsWith('.ctibkp')) {
    throw createVaultError('Nome de arquivo .ctibkp invalido.', 'ARQUIVO_CTIBKP_INVALIDO', 400);
  }
  const backupRoot = path.resolve(dataDir, 'backups');
  const candidates = [
    path.resolve(backupRoot, 'automaticos', cleanName),
    path.resolve(backupRoot, 'manuais', cleanName),
    path.resolve(backupRoot, cleanName)
  ];
  const hit = candidates.find((p) => p.startsWith(backupRoot + path.sep) && fs.existsSync(p));
  if (!hit) {
    throw createVaultError('Arquivo de backup nao encontrado no cofre.', 'BACKUP_NAO_ENCONTRADO', 404);
  }
  return hit;
}

function restoreEncryptedBackup(db, dataDir, opts = {}, actor = null) {
  let archiveBuffer;
  let sourceLabel = 'upload-externo.ctibkp';

  if (opts.archive_base64) {
    const cleanB64 = String(opts.archive_base64).replace(/^data:[^;]+;base64,/i, '').trim();
    archiveBuffer = Buffer.from(cleanB64, 'base64');
  } else if (opts.file_name) {
    const safePath = getSafeBackupFilePath(dataDir, opts.file_name);
    archiveBuffer = fs.readFileSync(safePath);
    sourceLabel = path.basename(safePath);
  } else {
    throw createVaultError('Informe file_name ou archive_base64 para restaurar.', 'ORIGEM_BACKUP_AUSENTE', 400);
  }

  const { header } = inspectArchiveHeader(archiveBuffer);
  if (header.kind !== 'SQLITE_FULL' && header.kind !== 'FULL_WITH_MEDIA') {
    throw createVaultError('Este .ctibkp contem midias incrementais e nao o banco SQLite principal.', 'TIPO_BACKUP_INCOMPATIVEL', 400);
  }

  const provided = typeof opts.password === 'string' ? opts.password.trim() : '';
  let decryptionKey = provided;
  if (header.key_mode === 'USER') {
    if (!decryptionKey) {
      throw createVaultError('Este backup exige a senha mestra do cofre para restauracao.', 'SENHA_MESTRA_OBRIGATORIA', 400);
    }
  } else if (!decryptionKey) {
    decryptionKey = ensureAutoVaultPassword(db, dataDir);
  }

  const { payload } = decryptEnvelope(archiveBuffer, decryptionKey);
  let dbPayload = payload;
  let mediaFilesToRestore = [];
  if (header.kind === 'FULL_WITH_MEDIA') {
    const extracted = extractCompleteBackupPayload(payload);
    dbPayload = extracted.dbBuffer;
    mediaFilesToRestore = extracted.mediaFiles;
  }

  if (dbPayload.length < 100 || dbPayload.subarray(0, 16).toString('utf8') !== 'SQLite format 3\0') {
    throw createVaultError('Conteudo decifrado nao e um banco SQLite valido.', 'SQLITE_INVALIDO', 400);
  }
  if (header.db_sha256) {
    const actualHash = crypto.createHash('sha256').update(dbPayload).digest('hex');
    if (actualHash !== header.db_sha256) {
      throw createVaultError('Checksum SHA-256 do banco restaurado divergiu do cabecalho.', 'SHA256_DIVERGENTE', 400);
    }
  }

  const backupDir = path.resolve(dataDir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const tempRestorePath = path.join(backupDir, `.restore-${process.pid}-${Date.now()}.db`);

  let preRestoreBackup = null;
  try {
    fs.writeFileSync(tempRestorePath, dbPayload);
    const probe = openDatabase(tempRestorePath);
    try {
      const check = probe.pragma('integrity_check');
      const status = check && check[0] ? String(Object.values(check[0])[0]) : '';
      if (status.toLowerCase() !== 'ok') {
        throw createVaultError(`Banco de backup corrompido: ${status}`, 'SQLITE_CORROMPIDO', 400);
      }
    } finally {
      probe.close();
    }

    preRestoreBackup = createLightningBackup(db, dataDir, { tag: 'pre-restore' }, null);

    const targetDbPath = db.filePath;
    db.close();
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(`${targetDbPath}${suffix}`)) {
        try { fs.unlinkSync(`${targetDbPath}${suffix}`); } catch (_err) { /* Ignora */ }
      }
    }
    fs.copyFileSync(tempRestorePath, targetDbPath);
    db.reopen(targetDbPath);
    const migrations = runPendingMigrations(db);

    if (mediaFilesToRestore.length > 0) {
      const mediaRoot = path.resolve(dataDir, 'media');
      for (const mf of mediaFilesToRestore) {
        const destMedia = path.resolve(mediaRoot, mf.rel);
        if (destMedia.startsWith(mediaRoot + path.sep)) {
          writeAtomicBuffer(destMedia, mf.data);
        }
      }
    }

    if (actor) {
      logAudit(db, {
        operadorId: actor.id || null,
        operadorNome: actor.nome || 'SISTEMA',
        modulo: 'COFRE',
        acao: 'RESTAURAR_BACKUP',
        entidade: 'database',
        resumo: `Banco restaurado a partir de ${sourceLabel}`,
        detalhes: { sourceLabel, preRestore: preRestoreBackup.file_name, restoredMediaCount: mediaFilesToRestore.length },
        ipOrigem: actor.ipOrigem || '127.0.0.1'
      });
    }

    return {
      ok: true,
      restored_from: sourceLabel,
      pre_restore_backup: preRestoreBackup.file_name,
      restored_media_count: mediaFilesToRestore.length,
      schema_version: migrations.current_version,
      migrations
    };
  } finally {
    if (fs.existsSync(tempRestorePath)) {
      try { fs.unlinkSync(tempRestorePath); } catch (_err) { /* Ignora */ }
    }
  }
}

function readBackupEntriesFromFolder(folderPath, folderName) {
  if (!fs.existsSync(folderPath)) return [];
  return fs.readdirSync(folderPath, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith('.ctibkp'))
    .map((entry) => {
      const fullPath = path.join(folderPath, entry.name);
      const stat = fs.statSync(fullPath);
      let header = {};
      try {
        const fd = fs.openSync(fullPath, 'r');
        const headBuf = Buffer.alloc(Math.min(stat.size, 8192));
        fs.readSync(fd, headBuf, 0, headBuf.length, 0);
        fs.closeSync(fd);
        const len = headBuf.length >= 12 ? headBuf.readUInt32BE(8) : 0;
        if (len > 0 && 12 + len <= headBuf.length) {
          header = JSON.parse(headBuf.subarray(12, 12 + len).toString('utf8'));
        }
      } catch (_err) {
        header = {};
      }
      return {
        file_name: entry.name,
        folder: header.folder || folderName,
        size_bytes: stat.size,
        mtime_ms: stat.mtimeMs,
        mtime_iso: stat.mtime.toISOString(),
        kind: header.kind || (entry.name.startsWith('cti-media-') ? 'MEDIA_INCREMENTAL' : 'SQLITE_FULL'),
        tag: header.tag || '',
        key_mode: header.key_mode || 'AUTO',
        media_count: Number(header.media_count || 0),
        schema_version: header.schema_version || '',
        app_version: header.app_version || ''
      };
    });
}

function listVaultBackups(db, dataDir) {
  const backupRoot = path.resolve(dataDir, 'backups');
  const backups = [
    ...readBackupEntriesFromFolder(path.join(backupRoot, 'automaticos'), 'automaticos'),
    ...readBackupEntriesFromFolder(path.join(backupRoot, 'manuais'), 'manuais'),
    ...readBackupEntriesFromFolder(backupRoot, 'raiz')
  ].sort((a, b) => (b.mtime_iso || '').localeCompare(a.mtime_iso || ''));

  const cfg = getVaultConfig(db, dataDir);
  const mediaRow = db.prepare(
    'SELECT COUNT(*) AS total_fotos, COALESCE(SUM(tamanho_bytes), 0) AS total_bytes FROM os_fotos WHERE ativo = 1'
  ).get();

  return {
    config: cfg,
    backups,
    folders: {
      automaticos: backups.filter((b) => b.folder === 'automaticos').length,
      manuais: backups.filter((b) => b.folder === 'manuais').length
    },
    weekly_reminder: computeWeeklyReminder(db, backups, cfg.weekly_full_reminder_days),
    cloud_config: getCloudConfig(db),
    media_stats: {
      total_fotos: Number(mediaRow?.total_fotos || 0),
      total_bytes: Number(mediaRow?.total_bytes || 0)
    }
  };
}

function runScheduledAutoBackupIfDue(db, dataDir) {
  const rawCfg = readRawVaultConfig(db);
  const hours = Number(rawCfg.auto_backup_interval_hours || 0);
  if (hours <= 0) return { skipped: true, reason: 'disabled' };

  const autoDir = path.resolve(dataDir, 'backups', 'automaticos');
  const existing = readBackupEntriesFromFolder(autoDir, 'automaticos').sort((a, b) => b.mtime_ms - a.mtime_ms);
  const intervalMs = hours * 3600 * 1000;
  if (existing.length > 0 && (Date.now() - existing[0].mtime_ms) < intervalMs) {
    return { skipped: true, reason: 'not_due_yet', next_in_ms: intervalMs - (Date.now() - existing[0].mtime_ms) };
  }
  const created = createLightningBackup(db, dataDir, { tag: 'auto-agendado', forceAutoKey: true }, null);
  return { skipped: false, ...created };
}

module.exports = {
  getVaultConfig,
  updateVaultConfig,
  ensureAutoVaultPassword,
  createLightningBackup,
  createCompleteBackup,
  createIncrementalMediaBackup,
  recycleDeliveredMedia,
  restoreEncryptedBackup,
  listVaultBackups,
  getSafeBackupFilePath,
  runScheduledAutoBackupIfDue
};
