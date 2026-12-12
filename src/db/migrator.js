'use strict';

/**
 * DatabaseMigrator - Migrador transacional idempotente do esquema SQLite.
 */

const CURRENT_SCHEMA_VERSION = '1.0.0';

function parseSemverTuple(versionStr) {
  const clean = String(versionStr || '0.0.0').trim().replace(/^v/i, '');
  const parts = clean.split('.').slice(0, 3);
  return [
    Math.max(0, parseInt(parts[0] || '0', 10) || 0),
    Math.max(0, parseInt(parts[1] || '0', 10) || 0),
    Math.max(0, parseInt(parts[2] || '0', 10) || 0)
  ];
}

function compareSemver(a, b) {
  const va = parseSemverTuple(a);
  const vb = parseSemverTuple(b);
  for (let i = 0; i < 3; i += 1) {
    if (va[i] > vb[i]) return 1;
    if (va[i] < vb[i]) return -1;
  }
  return 0;
}

function getDatabaseSchemaVersion(db) {
  try {
    const row = db
      .prepare("SELECT valor FROM configuracoes WHERE chave = 'schema_version'")
      .get();
    return row && row.valor ? String(row.valor).trim() : '1.0.0';
  } catch (_err) {
    return '1.0.0';
  }
}

function getTableColumnNames(db, tableName) {
  const cols = db.pragma(`table_info(${tableName})`);
  return new Set((Array.isArray(cols) ? cols : []).map((col) => col.name));
}

const MIGRATIONS = [];

function runInImmediateTransaction(db, fn) {
  if (typeof db.transaction === 'function') {
    return db.transaction(fn)();
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch (_rollbackErr) {
      // Ignora erro secundario de rollback
    }
    throw err;
  }
}

function mergeMigrations(customMigrations) {
  const byVersion = new Map();
  for (const mig of MIGRATIONS) {
    if (mig && mig.version) byVersion.set(String(mig.version).trim(), mig);
  }
  if (Array.isArray(customMigrations)) {
    for (const mig of customMigrations) {
      if (mig && mig.version) byVersion.set(String(mig.version).trim(), mig);
    }
  }
  return Array.from(byVersion.values()).sort((a, b) => compareSemver(a.version, b.version));
}

function executeMigrationStep(db, migration) {
  if (typeof migration.up === 'function') {
    migration.up(db);
    return;
  }
  if (Array.isArray(migration.sql)) {
    for (const statement of migration.sql) {
      if (statement && String(statement).trim()) db.exec(String(statement));
    }
    return;
  }
  if (typeof migration.sql === 'string' && migration.sql.trim()) {
    db.exec(migration.sql);
  }
}

function setSchemaVersion(db, version) {
  db.prepare(
    `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em)
     VALUES ('schema_version', ?, 'Versao atual do esquema SQLite', datetime('now', 'localtime'))
     ON CONFLICT(chave) DO UPDATE SET
       valor = excluded.valor,
       atualizado_em = datetime('now', 'localtime')`
  ).run(String(version));
}

function runPendingMigrations(db, customMigrations) {
  const initialVersion = getDatabaseSchemaVersion(db);
  const allMigrations = mergeMigrations(customMigrations);
  const applied = [];
  let activeVersion = initialVersion;

  for (const migration of allMigrations) {
    if (compareSemver(migration.version, activeVersion) <= 0) continue;

    runInImmediateTransaction(db, () => {
      executeMigrationStep(db, migration);
      setSchemaVersion(db, migration.version);
    });

    activeVersion = migration.version;
    applied.push({
      version: migration.version,
      description: migration.description || `Migracao ${migration.version}`
    });
  }

  return {
    previous_version: initialVersion,
    current_version: activeVersion,
    applied_count: applied.length,
    applied_versions: applied.map((item) => item.version),
    applied
  };
}

module.exports = {
  CURRENT_SCHEMA_VERSION,
  MIGRATIONS,
  compareSemver,
  getDatabaseSchemaVersion,
  getTableColumnNames,
  runPendingMigrations
};
