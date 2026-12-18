'use strict';

function logAudit(db, entry = {}) {
  const operadorId = entry.operadorId ?? entry.operador_id ?? null;
  const operadorNome = String(entry.operadorNome || entry.operador_nome || 'SISTEMA').slice(0, 120);
  const modulo = String(entry.modulo || 'SISTEMA').slice(0, 60);
  const acao = String(entry.acao || 'ACAO').slice(0, 80);
  const entidade = String(entry.entidade || '').slice(0, 60);
  const entidadeId = String(entry.entidadeId ?? entry.entidade_id ?? '').slice(0, 60);
  const resumo = String(entry.resumo || acao).slice(0, 400);
  const detalhesJson = typeof entry.detalhes === 'string'
    ? entry.detalhes
    : JSON.stringify(entry.detalhes || {});
  const ipOrigem = String(entry.ipOrigem || entry.ip_origem || '127.0.0.1').slice(0, 64);

  const info = db.prepare(
    `INSERT INTO auditoria_acoes
      (operador_id, operador_nome, modulo, acao, entidade, entidade_id, resumo, detalhes_json, ip_origem)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(operadorId, operadorNome, modulo, acao, entidade, entidadeId, resumo, detalhesJson, ipOrigem);

  return Number(info.lastInsertRowid);
}

function buildAuditWhere(filters = {}) {
  const clauses = [];
  const params = [];

  if (filters.operador_id) {
    clauses.push('operador_id = ?');
    params.push(Number(filters.operador_id));
  }
  if (filters.modulo) {
    clauses.push('modulo = ?');
    params.push(String(filters.modulo).trim());
  }
  if (filters.before_id) {
    clauses.push('id < ?');
    params.push(Number(filters.before_id));
  }
  if (filters.date_from && /^\d{4}-\d{2}-\d{2}$/.test(String(filters.date_from).trim())) {
    clauses.push("date(criado_em) >= ?");
    params.push(String(filters.date_from).trim());
  }
  if (filters.date_to && /^\d{4}-\d{2}-\d{2}$/.test(String(filters.date_to).trim())) {
    clauses.push("date(criado_em) <= ?");
    params.push(String(filters.date_to).trim());
  }
  const q = String(filters.search || '').trim().toLowerCase();
  if (q) {
    const like = `%${q}%`;
    clauses.push('(LOWER(operador_nome) LIKE ? OR LOWER(modulo) LIKE ? OR LOWER(acao) LIKE ? OR LOWER(resumo) LIKE ? OR ip_origem LIKE ?)');
    params.push(like, like, like, like, like);
  }
  return {
    where: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    params
  };
}

function listAuditLogs(db, filters = {}) {
  const limit = Math.max(1, Math.min(200, Number(filters.limit || 50)));
  const { where, params } = buildAuditWhere(filters);

  return db.prepare(
    `SELECT id, operador_id, operador_nome, modulo, acao, entidade, entidade_id, resumo, detalhes_json, ip_origem, criado_em
     FROM auditoria_acoes
     ${where}
     ORDER BY id DESC
     LIMIT ?`
  ).all(...params, limit);
}

function listAuditLogsPaginated(db, filters = {}) {
  const pageSize = Math.max(1, Math.min(100, Number(filters.pageSize || filters.limit || 20)));
  const reqPage = Math.max(1, Number(filters.page || 1));
  const { where, params } = buildAuditWhere(filters);

  const countRow = db.prepare(`SELECT COUNT(*) AS cnt FROM auditoria_acoes ${where}`).get(...params);
  const total = Number(countRow?.cnt || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(reqPage, totalPages);
  const offset = (page - 1) * pageSize;

  const items = db.prepare(
    `SELECT id, operador_id, operador_nome, modulo, acao, entidade, entidade_id, resumo, detalhes_json, ip_origem, criado_em
     FROM auditoria_acoes
     ${where}
     ORDER BY id DESC
     LIMIT ? OFFSET ?`
  ).all(...params, pageSize, offset);

  return { items, total, page, pageSize, totalPages };
}

module.exports = {
  logAudit,
  listAuditLogs,
  listAuditLogsPaginated
};
