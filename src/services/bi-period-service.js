'use strict';

const { roundMoney } = require('../utils/money');
const { ValidationError, getFullSettings } = require('./settings-service');
const { logAudit } = require('./audit-service');

const VALID_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const pad2 = (n) => String(n).padStart(2, '0');

function getLocalTodayIso(db) {
  return db.prepare("SELECT date('now', 'localtime') AS d").get().d;
}

function addDaysIso(iso, days) {
  const [y, m, d] = String(iso).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function getIsoWeekday(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function listCalendarDates(startIso, endIso, limit = 400) {
  const out = [];
  for (let cur = startIso; cur <= endIso && out.length < limit; cur = addDaysIso(cur, 1)) out.push(cur);
  return out;
}

function countWorkingDaysBetween(startIso, endIso) {
  let count = 0;
  for (let cur = startIso, g = 0; cur <= endIso && g < 2000; cur = addDaysIso(cur, 1), g += 1) {
    if (getIsoWeekday(cur) !== 0) count += 1;
  }
  return count;
}

function computeMedian(values) {
  const sorted = (values || []).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? roundMoney(sorted[mid]) : roundMoney((sorted[mid - 1] + sorted[mid]) / 2);
}

function resolvePeriodBounds(db, query = {}) {
  const today = getLocalTodayIso(db);
  const [curYearStr, curMonthStr] = today.split('-');
  const year = Math.max(2000, Math.min(2100, Number(query.year || curYearStr)));
  const mode = String(query.mode || 'MONTH').toUpperCase();

  if (query.start && query.end) {
    if (!VALID_DATE_RE.test(query.start) || !VALID_DATE_RE.test(query.end)) {
      throw new ValidationError('Formato de data invalido. Use AAAA-MM-DD.');
    }
    const [start, end] = query.start <= query.end ? [query.start, query.end] : [query.end, query.start];
    return { mode: 'CUSTOM', year: Number(start.slice(0, 4)), start, end, label: `${start} a ${end}` };
  }

  if (mode === 'ALL') {
    const legMin = db.prepare('SELECT MIN(ano) AS min_ano FROM historico_consolidado_legado WHERE ativo = 1').get();
    const legMax = db.prepare('SELECT MAX(ano) AS max_ano FROM historico_consolidado_legado WHERE ativo = 1').get();
    const liveMin = db.prepare('SELECT MIN(substr(data_competencia, 1, 4)) AS y FROM caixa_ledger').get();
    const minY = Math.min(Number(curYearStr), Number(legMin?.min_ano || curYearStr), Number(liveMin?.y || curYearStr));
    const maxY = Math.max(Number(curYearStr), Number(legMax?.max_ano || curYearStr));
    return { mode: 'ALL', year: maxY, start: `${minY}-01-01`, end: `${maxY}-12-31`, label: minY === maxY ? `Todo ${maxY}` : `${minY} a ${maxY}` };
  }

  if (mode === 'QUARTER') {
    const q = Math.max(1, Math.min(4, Number(query.quarter || Math.ceil(Number(curMonthStr) / 3))));
    const mStart = (q - 1) * 3 + 1;
    const mEnd = q * 3;
    const lastDay = new Date(year, mEnd, 0).getDate();
    return { mode, year, quarter: q, start: `${year}-${pad2(mStart)}-01`, end: `${year}-${pad2(mEnd)}-${pad2(lastDay)}`, label: `${q}o Trimestre/${year}` };
  }

  if (mode === 'SEMESTER') {
    const s = Number(query.semester || (Number(curMonthStr) <= 6 ? 1 : 2)) === 2 ? 2 : 1;
    const mStart = s === 1 ? 1 : 7;
    const mEnd = s === 1 ? 6 : 12;
    const lastDay = new Date(year, mEnd, 0).getDate();
    return { mode, year, semester: s, start: `${year}-${pad2(mStart)}-01`, end: `${year}-${pad2(mEnd)}-${pad2(lastDay)}`, label: `${s}o Semestre/${year}` };
  }

  if (mode === 'YEAR') {
    return { mode, year, start: `${year}-01-01`, end: `${year}-12-31`, label: `Ano ${year}` };
  }

  const month = Math.max(1, Math.min(12, Number(query.month || curMonthStr)));
  const lastDay = new Date(year, month, 0).getDate();
  return { mode: 'MONTH', year, month, start: `${year}-${pad2(month)}-01`, end: `${year}-${pad2(month)}-${pad2(lastDay)}`, label: `${MONTHS_PT[month - 1]}/${year}` };
}

function getPeriodMonthsFactor(bounds) {
  if (bounds.mode === 'QUARTER') return 3;
  if (bounds.mode === 'SEMESTER') return 6;
  if (bounds.mode === 'YEAR') return 12;
  if (bounds.mode === 'MONTH') return 1;
  const [sy, sm] = bounds.start.split('-').map(Number);
  const [ey, em] = bounds.end.split('-').map(Number);
  return Math.max(1, (ey - sy) * 12 + (em - sm) + 1);
}

function resolveDomainConfig(operationMode, requestedDomain = 'TODOS') {
  const req = String(requestedDomain || 'TODOS').toUpperCase();
  const norm = req === 'ALL' ? 'TODOS' : req;
  if (operationMode === 'OPTICAL_ONLY') return { filter: 'OPTICA', ledgerDomains: ['OPTICA', 'GERAL'], revenueDomains: ['OPTICA', 'GERAL'], legacyDomains: ['OPTICA', 'GERAL'], itemDomains: ['OPTICA', 'AMBOS'], blockedCutlery: true, blockedOptical: false };
  if (operationMode === 'CUTLERY_ONLY') return { filter: 'CUTELARIA', ledgerDomains: ['CUTELARIA', 'GERAL'], revenueDomains: ['CUTELARIA', 'GERAL'], legacyDomains: ['CUTELARIA', 'GERAL'], itemDomains: ['CUTELARIA', 'AMBOS'], blockedCutlery: false, blockedOptical: true };
  if (norm === 'OPTICA' || norm === 'CUTELARIA') return { filter: norm, ledgerDomains: [norm], revenueDomains: [norm], legacyDomains: [norm], itemDomains: [norm, 'AMBOS'], blockedCutlery: norm === 'OPTICA', blockedOptical: norm === 'CUTELARIA' };
  return { filter: 'TODOS', ledgerDomains: ['OPTICA', 'CUTELARIA', 'GERAL'], revenueDomains: ['OPTICA', 'CUTELARIA', 'GERAL'], legacyDomains: ['OPTICA', 'CUTELARIA', 'GERAL'], itemDomains: ['OPTICA', 'CUTELARIA', 'AMBOS'], blockedCutlery: false, blockedOptical: false };
}

function updateBiGoals(db, payload = {}, actor = {}) {
  const next = { ...(getFullSettings(db).monthly_goals || {}) };
  for (const field of ['faturamento_meta', 'meta_diaria', 'horas_jornada_dia', 'os_meta', 'ticket_medio_meta']) {
    if (payload[field] !== undefined) {
      const val = roundMoney(Number(payload[field]));
      if (!Number.isFinite(val) || val < 0) throw new ValidationError(`Campo "${field}" invalido para metas.`);
      next[field] = field === 'horas_jornada_dia' ? Math.max(1, Math.min(24, val)) : val;
    }
  }
  db.transaction(() => {
    db.prepare(`INSERT INTO configuracoes (chave, valor, descricao, atualizado_em) VALUES ('monthly_goals_json', ?, 'Metas mensais do painel BI', datetime('now', 'localtime')) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = datetime('now', 'localtime')`).run(JSON.stringify(next));
    logAudit(db, {
      operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
      modulo: 'BI', acao: 'ATUALIZAR_METAS', entidade: 'configuracoes', entidadeId: 'monthly_goals_json',
      resumo: `Metas BI atualizadas (Meta: R$ ${Number(next.faturamento_meta || 0).toFixed(2)})`, ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();
  return next;
}

module.exports = {
  pad2,
  getLocalTodayIso,
  addDaysIso,
  getIsoWeekday,
  listCalendarDates,
  countWorkingDaysBetween,
  computeMedian,
  resolvePeriodBounds,
  getPeriodMonthsFactor,
  resolveDomainConfig,
  updateBiGoals
};
