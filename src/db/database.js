'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { openDatabase, applyConnectionPragmas } = require('./driver');
const { runPendingMigrations } = require('./migrator');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DEFAULT_DATA_DIR = path.join(ROOT_DIR, 'data');
const SCHEMA_FILE = path.join(DEFAULT_DATA_DIR, 'schema.sql');
const SEED_FILE = path.join(DEFAULT_DATA_DIR, 'seed.sql');

function ensureDirectoryTree(dataDir) {
  const dirs = [
    dataDir,
    path.join(dataDir, 'media'),
    path.join(dataDir, 'backups')
  ];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

function initDatabase(options = {}) {
  const dataDir = options.dataDir || DEFAULT_DATA_DIR;
  const dbPath = options.dbPath || path.join(dataDir, 'cti_oficina.db');
  const schemaPath = options.schemaPath || SCHEMA_FILE;
  const seedPath = options.seedPath || SEED_FILE;

  ensureDirectoryTree(dataDir);

  const db = openDatabase(dbPath);
  applyConnectionPragmas(db);

  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  db.exec(schemaSql);

  const hasBootstrapped = db
    .prepare("SELECT 1 AS ok FROM configuracoes WHERE chave = 'schema_version' LIMIT 1")
    .get();
  if (!hasBootstrapped) {
    const seedSql = fs.readFileSync(seedPath, 'utf8');
    db.exec(seedSql);
  }

  const migrationResult = runPendingMigrations(db, options.customMigrations);

  return {
    db,
    dbPath,
    dataDir,
    driverName: db.driverName || 'sqlite',
    migrationResult
  };
}

function listUserTables(db) {
  return db
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
       ORDER BY name ASC`
    )
    .all()
    .map((row) => row.name);
}

function listTriggers(db) {
  return db
    .prepare(
      `SELECT name, tbl_name FROM sqlite_master
       WHERE type = 'trigger'
       ORDER BY name ASC`
    )
    .all();
}

module.exports = {
  ROOT_DIR,
  DEFAULT_DATA_DIR,
  initDatabase,
  listUserTables,
  listTriggers
};
