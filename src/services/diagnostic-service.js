'use strict';

const fs = require('node:fs');
const { getDatabaseSchemaVersion } = require('../db/migrator');

const VALID_LEVELS = new Set(['INFO', 'WARN', 'ERROR', 'FATAL']);

function logDiagnostic(db, entry = {}) {
  const origem = String(entry.origem || 'BACKEND').slice(0, 40);
  const rawLevel = String(entry.nivel || 'INFO').toUpperCase();
  const nivel = VALID_LEVELS.has(rawLevel) ? rawLevel : 'INFO';
  const modulo = String(entry.modulo || 'SISTEMA').slice(0, 60);
  const codigoErro = String(entry.codigo_erro || entry.codigoErro || '').slice(0, 60);
  const mensagem = String(entry.mensagem || 'Evento registrado').slice(0, 800);
  const stackTrace = String(entry.stack_trace || entry.stackTrace || '').slice(0, 4000);
  const contextoJson = typeof entry.contexto === 'string'
    ? entry.contexto
    : JSON.stringify(entry.contexto || {});

  const info = db.prepare(
    `INSERT INTO sistema_diagnosticos_logs
      (origem, nivel, modulo, codigo_erro, mensagem, stack_trace, contexto_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(origem, nivel, modulo, codigoErro, mensagem, stackTrace, contextoJson);

  return Number(info.lastInsertRowid);
}

function safeFileSize(filePath) {
  try {
    return filePath && fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
  } catch (_err) {
    return 0;
  }
}

function getHealthXray(db, context = {}) {
  const checkRows = db.pragma('integrity_check');
  const integrityVal = Array.isArray(checkRows) && checkRows[0]
    ? String(Object.values(checkRows[0])[0])
    : 'unknown';

  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC"
  ).all().map((r) => r.name);

  const counts = {};
  for (const tbl of ['operadores', 'clientes', 'ordens_servico', 'catalogo_itens', 'caixa_sessoes', 'caixa_ledger', 'auditoria_acoes']) {
    if (tables.includes(tbl)) {
      const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${tbl}`).get();
      counts[tbl] = Number(row?.cnt || 0);
    }
  }

  const recentLogs = db.prepare(
    'SELECT id, origem, nivel, modulo, codigo_erro, mensagem, criado_em FROM sistema_diagnosticos_logs ORDER BY id DESC LIMIT 30'
  ).all();

  const dbPath = context.dbPath || db.filePath || '';
  return {
    status: integrityVal.toLowerCase() === 'ok' ? 'OK' : 'ALERTA',
    integrity_check: integrityVal,
    schema_version: getDatabaseSchemaVersion(db),
    driver: context.driverName || db.driverName || 'sqlite',
    started_at: context.startedAt || null,
    connected_clients: Number(context.connectedClients || 0),
    table_count: tables.length,
    tables,
    counts,
    storage: {
      db_bytes: safeFileSize(dbPath),
      wal_bytes: safeFileSize(dbPath && dbPath !== ':memory:' ? `${dbPath}-wal` : '')
    },
    recent_logs: recentLogs
  };
}

module.exports = {
  logDiagnostic,
  getHealthXray
};
