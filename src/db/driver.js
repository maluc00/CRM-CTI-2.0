'use strict';

/**
 * Camada adaptadora para SQLite sincrono.
 * Prioriza better-sqlite3 quando o binario nativo estiver compilado;
 * faz fallback transparente para node:sqlite (DatabaseSync nativo Node 22+).
 * Ambos os drivers executam transacoes sob BEGIN IMMEDIATE para evitar colisoes.
 */

function normalizeSearchText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function registerSearchFunctions(db) {
  const raw = db && db.raw;
  if (!raw || typeof raw.function !== 'function') return;
  try {
    raw.function('unaccent', { deterministic: true }, (value) => normalizeSearchText(value));
  } catch (_err) {
    try {
      raw.function('unaccent', (value) => normalizeSearchText(value));
    } catch (_ignored) {
      // Ignora se nao suportado ou ja registrado
    }
  }
}

function applyConnectionPragmas(db) {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');
  registerSearchFunctions(db);
}

function runWalMaintenance(db) {
  if (!db || !db.raw) return null;
  const checkpoint = db.pragma('wal_checkpoint(PASSIVE)');
  db.exec('PRAGMA optimize');
  return checkpoint;
}

class NodeSqliteStatementAdapter {
  constructor(stmt) {
    this.stmt = stmt;
  }

  run(...args) {
    return this.stmt.run(...args);
  }

  get(...args) {
    const row = this.stmt.get(...args);
    return row ? Object.assign({}, row) : undefined;
  }

  all(...args) {
    return this.stmt.all(...args).map((row) => Object.assign({}, row));
  }
}

class NodeSqliteDatabaseAdapter {
  constructor(filePath) {
    this.filePath = filePath;
    this._txDepth = 0;
    this.driverName = 'node:sqlite';
    this._openRaw();
  }

  _openRaw() {
    const { DatabaseSync } = require('node:sqlite');
    this.raw = new DatabaseSync(this.filePath);
  }

  exec(sql) {
    if (!this.raw) throw new Error('Conexao SQLite esta fechada.');
    return this.raw.exec(sql);
  }

  pragma(statement) {
    if (!this.raw) throw new Error('Conexao SQLite esta fechada.');
    const clean = String(statement || '').trim();
    if (!clean) return [];
    if (clean.includes('=')) {
      this.raw.exec(`PRAGMA ${clean}`);
      return [];
    }
    return this.raw
      .prepare(`PRAGMA ${clean}`)
      .all()
      .map((row) => Object.assign({}, row));
  }

  prepare(sql) {
    if (!this.raw) throw new Error('Conexao SQLite esta fechada.');
    return new NodeSqliteStatementAdapter(this.raw.prepare(sql));
  }

  transaction(fn) {
    const db = this;
    return function wrappedTx(...args) {
      if (!db.raw) throw new Error('Conexao SQLite esta fechada.');
      const depth = db._txDepth;
      const savepointName = `sp_cti_${depth}`;
      if (depth === 0) {
        db.raw.exec('BEGIN IMMEDIATE');
      } else {
        db.raw.exec(`SAVEPOINT ${savepointName}`);
      }
      db._txDepth += 1;
      try {
        const result = fn(...args);
        db._txDepth -= 1;
        if (depth === 0) {
          db.raw.exec('COMMIT');
        } else {
          db.raw.exec(`RELEASE SAVEPOINT ${savepointName}`);
        }
        return result;
      } catch (err) {
        db._txDepth -= 1;
        try {
          if (depth === 0) {
            db.raw.exec('ROLLBACK');
          } else {
            db.raw.exec(`ROLLBACK TO SAVEPOINT ${savepointName}`);
            db.raw.exec(`RELEASE SAVEPOINT ${savepointName}`);
          }
        } catch (_rollbackErr) {
          // Ignora falha secundaria se a conexao ja abortou
        }
        throw err;
      }
    };
  }

  close() {
    if (!this.raw) return undefined;
    try {
      return this.raw.close();
    } catch (_err) {
      return undefined;
    } finally {
      this.raw = null;
    }
  }

  reopen(nextPath = this.filePath) {
    this.filePath = nextPath || this.filePath;
    this.close();
    this._txDepth = 0;
    this._openRaw();
    applyConnectionPragmas(this);
    return this;
  }
}

class BetterSqliteDatabaseAdapter {
  constructor(BetterSqlite3, filePath) {
    this._BetterSqlite3 = BetterSqlite3;
    this.filePath = filePath;
    this.driverName = 'better-sqlite3';
    this.raw = new BetterSqlite3(filePath);
  }

  exec(sql) {
    if (!this.raw) throw new Error('Conexao SQLite esta fechada.');
    return this.raw.exec(sql);
  }

  pragma(statement, options) {
    if (!this.raw) throw new Error('Conexao SQLite esta fechada.');
    return this.raw.pragma(statement, options);
  }

  prepare(sql) {
    if (!this.raw) throw new Error('Conexao SQLite esta fechada.');
    return this.raw.prepare(sql);
  }

  transaction(fn) {
    if (!this.raw) throw new Error('Conexao SQLite esta fechada.');
    const tx = this.raw.transaction(fn);
    return tx.immediate ? tx.immediate : tx;
  }

  close() {
    if (!this.raw) return undefined;
    try {
      return this.raw.close();
    } catch (_err) {
      return undefined;
    } finally {
      this.raw = null;
    }
  }

  reopen(nextPath = this.filePath) {
    this.filePath = nextPath || this.filePath;
    this.close();
    this.raw = new this._BetterSqlite3(this.filePath);
    applyConnectionPragmas(this);
    return this;
  }
}

function loadBetterSqlite3() {
  try {
    const BetterSqlite3 = require('better-sqlite3');
    const probe = new BetterSqlite3(':memory:');
    probe.close();
    return BetterSqlite3;
  } catch (_err) {
    return null;
  }
}

function openDatabase(filePath) {
  const BetterSqlite3 = loadBetterSqlite3();
  if (BetterSqlite3) {
    return new BetterSqliteDatabaseAdapter(BetterSqlite3, filePath);
  }
  return new NodeSqliteDatabaseAdapter(filePath);
}

module.exports = {
  openDatabase,
  applyConnectionPragmas,
  runWalMaintenance,
  normalizeSearchText,
  NodeSqliteDatabaseAdapter,
  BetterSqliteDatabaseAdapter
};
