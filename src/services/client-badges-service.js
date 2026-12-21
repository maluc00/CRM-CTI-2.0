'use strict';

const { roundMoney } = require('../utils/money');
const { canonicalKey } = require('../utils/text-canonical');
const { logAudit } = require('./audit-service');
const { ValidationError } = require('./settings-service');

const VALID_COLORS = ['accent', 'ok', 'warn', 'danger', 'info', 'neutral'];
const VALID_LOGIC = ['ALL', 'ANY'];
const VALID_FIELDS = [
  'total_gasto',
  'total_os',
  'ticket_medio',
  'dias_sem_voltar',
  'retrabalhos',
  'aniversariante_mes',
  'garantia_ativa',
  'dominio_predominante'
];
const VALID_OPS = ['gte', 'lte', 'eq'];

const DEFAULT_BADGES = [
  {
    codigo: 'vip',
    nome: 'VIP',
    cor: 'ok',
    descricao: 'Cliente de alto valor ou alta frequência',
    permitir_manual: 1,
    auto_ativo: 1,
    logica_regras: 'ANY',
    regras: [
      { field: 'total_gasto', op: 'gte', value: 1000 },
      { field: 'total_os', op: 'gte', value: 6 }
    ],
    mostrar_filtro: 1,
    ordem: 1
  },
  {
    codigo: 'fiel',
    nome: 'Fiel',
    cor: 'accent',
    descricao: 'Volta sempre para fazer serviços',
    permitir_manual: 1,
    auto_ativo: 1,
    logica_regras: 'ALL',
    regras: [{ field: 'total_os', op: 'gte', value: 3 }],
    mostrar_filtro: 1,
    ordem: 2
  },
  {
    codigo: 'sumido-90d',
    nome: 'Sumido +90d',
    cor: 'warn',
    descricao: 'Já é cliente, mas não aparece há mais de 90 dias',
    permitir_manual: 1,
    auto_ativo: 1,
    logica_regras: 'ALL',
    regras: [
      { field: 'total_os', op: 'gte', value: 1 },
      { field: 'dias_sem_voltar', op: 'gte', value: 90 }
    ],
    mostrar_filtro: 1,
    ordem: 3
  },
  {
    codigo: 'novo',
    nome: 'Novo',
    cor: 'neutral',
    descricao: 'Primeiro atendimento ou recém-cadastrado',
    permitir_manual: 1,
    auto_ativo: 1,
    logica_regras: 'ALL',
    regras: [{ field: 'total_os', op: 'lte', value: 1 }],
    mostrar_filtro: 1,
    ordem: 4
  },
  {
    codigo: 'aniversariante',
    nome: 'Aniversariante',
    cor: 'info',
    descricao: 'Faz aniversário neste mês',
    permitir_manual: 1,
    auto_ativo: 1,
    logica_regras: 'ALL',
    regras: [{ field: 'aniversariante_mes', op: 'eq', value: true }],
    mostrar_filtro: 0,
    ordem: 5
  },
  {
    codigo: 'garantia-ativa',
    nome: 'Garantia Ativa',
    cor: 'neutral',
    descricao: 'Possui OS entregue dentro do prazo de garantia (já exibido de forma discreta no prontuário)',
    permitir_manual: 1,
    auto_ativo: 0,
    logica_regras: 'ALL',
    regras: [{ field: 'garantia_ativa', op: 'eq', value: true }],
    mostrar_filtro: 0,
    ordem: 6
  }
];

function parseJsonSafe(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch (_err) {
    return fallback;
  }
}

function makeBadgeCode(rawName) {
  const base = canonicalKey(rawName).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  return base || `badge-${Date.now().toString(36)}`;
}

function ensureBadgesSeeded(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS cliente_badges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    codigo TEXT NOT NULL UNIQUE,
    nome TEXT NOT NULL,
    cor TEXT NOT NULL DEFAULT 'accent' CHECK (cor IN ('accent', 'ok', 'warn', 'danger', 'info', 'neutral')),
    descricao TEXT,
    permitir_manual INTEGER NOT NULL DEFAULT 1 CHECK (permitir_manual IN (0, 1)),
    auto_ativo INTEGER NOT NULL DEFAULT 0 CHECK (auto_ativo IN (0, 1)),
    logica_regras TEXT NOT NULL DEFAULT 'ALL' CHECK (logica_regras IN ('ALL', 'ANY')),
    regras_json TEXT NOT NULL DEFAULT '[]',
    mostrar_filtro INTEGER NOT NULL DEFAULT 1 CHECK (mostrar_filtro IN (0, 1)),
    ordem INTEGER NOT NULL DEFAULT 0,
    ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
    criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );`);

  const count = Number(db.prepare('SELECT COUNT(*) AS n FROM cliente_badges').get()?.n || 0);
  if (count > 0) return;

  const insert = db.prepare(
    `INSERT OR IGNORE INTO cliente_badges
      (codigo, nome, cor, descricao, permitir_manual, auto_ativo, logica_regras, regras_json, mostrar_filtro, ordem, ativo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  );
  for (const b of DEFAULT_BADGES) {
    insert.run(
      b.codigo, b.nome, b.cor, b.descricao, b.permitir_manual, b.auto_ativo,
      b.logica_regras, JSON.stringify(b.regras), b.mostrar_filtro, b.ordem
    );
  }
}

function normalizeBadgeRow(row) {
  return {
    ...row,
    permitir_manual: Boolean(row.permitir_manual),
    auto_ativo: Boolean(row.auto_ativo),
    mostrar_filtro: Boolean(row.mostrar_filtro),
    ativo: Boolean(row.ativo),
    regras: parseJsonSafe(row.regras_json, [])
  };
}

function listClientBadges(db, { includeInactive = false } = {}) {
  ensureBadgesSeeded(db);
  const where = includeInactive ? '' : 'WHERE ativo = 1';
  return db.prepare(`SELECT * FROM cliente_badges ${where} ORDER BY ordem ASC, id ASC`).all().map(normalizeBadgeRow);
}

function sanitizeRules(rawRules) {
  if (!Array.isArray(rawRules)) return [];
  const out = [];
  for (const r of rawRules.slice(0, 8)) {
    if (!r || !VALID_FIELDS.includes(r.field)) continue;
    const op = VALID_OPS.includes(r.op) ? r.op : 'gte';
    let value = r.value;
    if (r.field === 'aniversariante_mes' || r.field === 'garantia_ativa') {
      value = value === true || value === 'true' || value === 1 || value === '1';
    } else if (r.field === 'dominio_predominante') {
      const dom = String(value || '').toUpperCase();
      value = dom === 'CUTELARIA' ? 'CUTELARIA' : 'OPTICA';
    } else {
      const num = Number(String(value ?? '').replace(',', '.'));
      value = Number.isFinite(num) ? roundMoney(Math.max(0, num)) : 0;
    }
    out.push({ field: r.field, op: r.field === 'aniversariante_mes' || r.field === 'garantia_ativa' || r.field === 'dominio_predominante' ? 'eq' : op, value });
  }
  return out;
}

function saveClientBadge(db, payload = {}, badgeId = null, actor = {}) {
  ensureBadgesSeeded(db);
  const nome = String(payload.nome || '').trim().slice(0, 40);
  if (nome.length < 2) throw new ValidationError('Informe um nome curto para a badge (mín. 2 caracteres).');
  const cor = VALID_COLORS.includes(payload.cor) ? payload.cor : 'accent';
  const descricao = String(payload.descricao || '').trim().slice(0, 140) || null;
  const permitirManual = payload.permitir_manual === false ? 0 : 1;
  const autoAtivo = payload.auto_ativo ? 1 : 0;
  const logica = VALID_LOGIC.includes(payload.logica_regras) ? payload.logica_regras : 'ALL';
  const regras = sanitizeRules(payload.regras);
  const mostrarFiltro = payload.mostrar_filtro === false ? 0 : 1;
  const ordem = Number.isFinite(Number(payload.ordem)) ? Math.max(0, Math.min(999, Number(payload.ordem))) : 10;
  const ativo = payload.ativo === false ? 0 : 1;

  if (badgeId) {
    const existing = db.prepare('SELECT * FROM cliente_badges WHERE id = ?').get(Number(badgeId));
    if (!existing) {
      const err = new Error('Badge não encontrada.');
      err.statusCode = 404;
      throw err;
    }
    db.prepare(
      `UPDATE cliente_badges
       SET nome = ?, cor = ?, descricao = ?, permitir_manual = ?, auto_ativo = ?,
           logica_regras = ?, regras_json = ?, mostrar_filtro = ?, ordem = ?, ativo = ?
       WHERE id = ?`
    ).run(nome, cor, descricao, permitirManual, autoAtivo, logica, JSON.stringify(regras), mostrarFiltro, ordem, ativo, existing.id);
    logAudit(db, {
      operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CLIENTES', acao: 'EDITAR_BADGE', entidade: 'cliente_badges', entidadeId: existing.id,
      resumo: `Badge atualizada: ${nome}`, ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
    return normalizeBadgeRow(db.prepare('SELECT * FROM cliente_badges WHERE id = ?').get(existing.id));
  }

  let codigo = makeBadgeCode(payload.codigo || nome);
  const dup = db.prepare('SELECT id FROM cliente_badges WHERE codigo = ?').get(codigo);
  if (dup) codigo = `${codigo}-${Date.now().toString(36).slice(-4)}`;

  const info = db.prepare(
    `INSERT INTO cliente_badges
      (codigo, nome, cor, descricao, permitir_manual, auto_ativo, logica_regras, regras_json, mostrar_filtro, ordem, ativo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(codigo, nome, cor, descricao, permitirManual, autoAtivo, logica, JSON.stringify(regras), mostrarFiltro, ordem, ativo);
  const id = Number(info.lastInsertRowid);
  logAudit(db, {
    operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
    modulo: 'CLIENTES', acao: 'CRIAR_BADGE', entidade: 'cliente_badges', entidadeId: id,
    resumo: `Badge criada: ${nome}`, ipOrigem: actor.ipOrigem || '127.0.0.1'
  });
  return normalizeBadgeRow(db.prepare('SELECT * FROM cliente_badges WHERE id = ?').get(id));
}

function deleteClientBadge(db, badgeId, actor = {}) {
  ensureBadgesSeeded(db);
  const existing = db.prepare('SELECT * FROM cliente_badges WHERE id = ?').get(Number(badgeId));
  if (!existing) {
    const err = new Error('Badge não encontrada.');
    err.statusCode = 404;
    throw err;
  }
  db.prepare('UPDATE cliente_badges SET ativo = 0 WHERE id = ?').run(existing.id);
  logAudit(db, {
    operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
    modulo: 'CLIENTES', acao: 'REMOVER_BADGE', entidade: 'cliente_badges', entidadeId: existing.id,
    resumo: `Badge desativada: ${existing.nome}`, ipOrigem: actor.ipOrigem || '127.0.0.1'
  });
  return { ok: true, id: existing.id };
}

function computeClientStatsMap(db, clientIds) {
  const map = new Map();
  if (!clientIds || clientIds.length === 0) return map;
  const ph = clientIds.map(() => '?').join(', ');

  const reworkRows = db.prepare(
    `SELECT cliente_id, COUNT(*) AS qtd FROM ordens_servico
     WHERE cliente_id IN (${ph}) AND ativo = 1 AND eh_garantia = 1
     GROUP BY cliente_id`
  ).all(...clientIds);
  const warrantyRows = db.prepare(
    `SELECT o.cliente_id, COUNT(DISTINCT o.id) AS qtd
     FROM ordens_servico o
     LEFT JOIN os_itens oi ON oi.os_id = o.id AND oi.ativo = 1
     LEFT JOIN catalogo_itens c ON c.id = oi.item_id
     WHERE o.cliente_id IN (${ph}) AND o.ativo = 1 AND o.status = 'ENTREGUE' AND o.entregue_em IS NOT NULL
     GROUP BY o.id
     HAVING julianday('now', 'localtime') - julianday(o.entregue_em) <= COALESCE(MAX(c.garantia_dias), 90)`
  ).all(...clientIds);
  const domRows = db.prepare(
    `SELECT cliente_id, dominio, COUNT(*) AS qtd FROM ordens_servico
     WHERE cliente_id IN (${ph}) AND ativo = 1 AND status != 'CANCELADA'
     GROUP BY cliente_id, dominio
     ORDER BY qtd DESC`
  ).all(...clientIds);

  const reworkByCli = new Map(reworkRows.map((r) => [Number(r.cliente_id), Number(r.qtd || 0)]));
  const warrantyByCli = new Map();
  for (const r of warrantyRows) {
    const cid = Number(r.cliente_id);
    warrantyByCli.set(cid, (warrantyByCli.get(cid) || 0) + 1);
  }
  const domByCli = new Map();
  for (const r of domRows) {
    const cid = Number(r.cliente_id);
    if (!domByCli.has(cid)) domByCli.set(cid, r.dominio);
  }

  for (const cid of clientIds) {
    map.set(Number(cid), {
      retrabalhos: reworkByCli.get(Number(cid)) || 0,
      garantias_ativas: warrantyByCli.get(Number(cid)) || 0,
      dominio_predominante: domByCli.get(Number(cid)) || null
    });
  }
  return map;
}

function daysSinceIso(dateStr, todayIso) {
  if (!dateStr) return null;
  const iso = String(dateStr).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const diff = (new Date(`${todayIso}T00:00:00Z`) - new Date(`${iso}T00:00:00Z`)) / 86400000;
  return Number.isFinite(diff) ? Math.max(0, Math.floor(diff)) : null;
}

function describeRule(rule) {
  const opLbl = rule.op === 'gte' ? '≥' : (rule.op === 'lte' ? '≤' : '=');
  if (rule.field === 'total_gasto') return `Total gasto ${opLbl} R$ ${Number(rule.value || 0).toFixed(2).replace('.', ',')}`;
  if (rule.field === 'total_os') return `Atendimentos ${opLbl} ${rule.value}`;
  if (rule.field === 'ticket_medio') return `Ticket médio ${opLbl} R$ ${Number(rule.value || 0).toFixed(2).replace('.', ',')}`;
  if (rule.field === 'dias_sem_voltar') return `Sem voltar ${opLbl} ${rule.value} dias`;
  if (rule.field === 'retrabalhos') return `Retrabalhos ${opLbl} ${rule.value}`;
  if (rule.field === 'aniversariante_mes') return 'Faz aniversário neste mês';
  if (rule.field === 'garantia_ativa') return 'Tem garantia ativa';
  if (rule.field === 'dominio_predominante') return `Predominante: ${rule.value === 'CUTELARIA' ? 'Cutelaria' : 'Óptica'}`;
  return '';
}

function evalRule(rule, metrics) {
  const val = rule.value;
  const actual = metrics[rule.field];
  if (rule.field === 'aniversariante_mes' || rule.field === 'garantia_ativa') {
    return Boolean(actual) === Boolean(val);
  }
  if (rule.field === 'dominio_predominante') {
    return Boolean(actual) && String(actual).toUpperCase() === String(val).toUpperCase();
  }
  if (actual === null || actual === undefined) return false;
  if (rule.op === 'gte') return Number(actual) >= Number(val);
  if (rule.op === 'lte') return Number(actual) <= Number(val);
  return Number(actual) === Number(val);
}

function computeAutoScore(metrics) {
  let score = 1;
  if (metrics.total_os >= 5) score += 2;
  else if (metrics.total_os >= 2) score += 1;
  if (metrics.total_gasto >= 1000) score += 2;
  else if (metrics.total_gasto >= 300) score += 1;
  if (metrics.total_os > 0 && metrics.dias_sem_voltar !== null && metrics.dias_sem_voltar >= 120) score -= 1;
  return Math.max(1, Math.min(5, score));
}

function enrichClientWithBadges(client, badgeDefs, extraStats, todayIso) {
  const curMonth = todayIso.slice(5, 7);
  const totalOs = Number(client.total_os || 0);
  const totalGasto = roundMoney(client.ltv_acumulado || 0);
  const ticketMedio = totalOs > 0 ? roundMoney(totalGasto / totalOs) : 0;
  const diasSemVoltar = daysSinceIso(client.ultima_visita_em, todayIso);
  const anivMes = Boolean(client.data_nascimento && String(client.data_nascimento).slice(5, 7) === curMonth);
  const retrabalhos = extraStats?.retrabalhos || 0;
  const garantiasAtivas = extraStats?.garantias_ativas || 0;
  const dominioPred = extraStats?.dominio_predominante || null;

  const metrics = {
    total_gasto: totalGasto,
    total_os: totalOs,
    ticket_medio: ticketMedio,
    dias_sem_voltar: diasSemVoltar,
    retrabalhos: retrabalhos,
    aniversariante_mes: anivMes,
    garantia_ativa: garantiasAtivas > 0,
    dominio_predominante: dominioPred
  };

  const manualCodes = Array.isArray(client.flags_comportamento) ? client.flags_comportamento : [];
  const manualSet = new Set(manualCodes.map((c) => String(c).trim().toLowerCase()));
  const resolved = [];

  for (const b of badgeDefs) {
    const isManual = b.permitir_manual && manualSet.has(String(b.codigo).toLowerCase());
    let matchedRules = [];
    let isAuto = false;
    if (b.auto_ativo && Array.isArray(b.regras) && b.regras.length > 0) {
      const checks = b.regras.map((r) => ({ rule: r, ok: evalRule(r, metrics) }));
      isAuto = b.logica_regras === 'ANY' ? checks.some((c) => c.ok) : checks.every((c) => c.ok);
      if (isAuto) matchedRules = checks.filter((c) => c.ok).map((c) => describeRule(c.rule));
    }
    if (isManual || isAuto) {
      resolved.push({
        id: b.id,
        codigo: b.codigo,
        nome: b.nome,
        cor: b.cor,
        origem: isManual && isAuto ? 'AMBOS' : (isManual ? 'MANUAL' : 'AUTO'),
        motivo: isManual && !isAuto ? 'Aplicada manualmente' : (matchedRules.join(' · ') || b.descricao || '')
      });
    }
  }

  const scoreAuto = computeAutoScore(metrics);
  return {
    ...client,
    ticket_medio: ticketMedio,
    dias_sem_voltar: diasSemVoltar,
    aniversariante_mes: anivMes,
    retrabalhos_qtd: retrabalhos,
    garantias_ativas_qtd: garantiasAtivas,
    dominio_predominante: dominioPred,
    score_automatico: scoreAuto,
    score_efetivo: Number(client.score_manual || scoreAuto),
    badges: resolved,
    manual_badge_codes: [...manualSet]
  };
}

function toggleClientManualBadge(db, clientId, codigo, active, actor = {}) {
  ensureBadgesSeeded(db);
  const cid = Number(clientId);
  const client = db.prepare('SELECT id, nome, flags_comportamento_json FROM clientes WHERE id = ? AND ativo = 1').get(cid);
  if (!client) {
    const err = new Error('Cliente não encontrado.');
    err.statusCode = 404;
    throw err;
  }
  const badgeCode = String(codigo || '').trim().toLowerCase();
  const badge = db.prepare('SELECT id, codigo, nome, permitir_manual FROM cliente_badges WHERE lower(codigo) = ? AND ativo = 1').get(badgeCode);
  if (!badge) {
    const err = new Error('Badge não encontrada.');
    err.statusCode = 404;
    throw err;
  }
  const current = parseJsonSafe(client.flags_comportamento_json, []).map((c) => String(c).trim().toLowerCase());
  const set = new Set(current);
  if (active) set.add(badge.codigo.toLowerCase());
  else set.delete(badge.codigo.toLowerCase());
  const nextArr = [...set];
  db.prepare('UPDATE clientes SET flags_comportamento_json = ? WHERE id = ?').run(JSON.stringify(nextArr), cid);
  logAudit(db, {
    operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
    modulo: 'CLIENTES', acao: active ? 'ATRIBUIR_BADGE' : 'REMOVER_BADGE_CLIENTE',
    entidade: 'clientes', entidadeId: cid,
    resumo: `Badge "${badge.nome}" ${active ? 'aplicada' : 'removida'} em ${client.nome}`,
    ipOrigem: actor.ipOrigem || '127.0.0.1'
  });
  return { ok: true, manual_badge_codes: nextArr };
}

module.exports = {
  DEFAULT_BADGES,
  ensureBadgesSeeded,
  listClientBadges,
  saveClientBadge,
  deleteClientBadge,
  computeClientStatsMap,
  enrichClientWithBadges,
  toggleClientManualBadge
};
