'use strict';

const { roundMoney } = require('./money');
const { excelSerialToIsoDate } = require('./xlsx-lite');

const HYGIENE_DICTIONARY = Object.freeze({
  'AJUSTES': 'AJUSTE',
  'SERV. CRIATIVO': 'CRIATIVO',
  'SERV CRIATIVO': 'CRIATIVO',
  'SERV.CRIATIVO': 'CRIATIVO',
  'BANHIO DE OURO': 'BANHO DE OURO',
  'BANHO DE  NIQUEL': 'BANHO DE NIQUEL',
  'BANHO DE NIQUEL': 'BANHO DE NIQUEL',
  'RESTAURACAO': 'RESTAURACAO',
  'PLAQUETAS RB': 'PLAQUETAS RB',
  'SOLDA ': 'SOLDA'
});

const CUTLERY_KEYWORDS = ['ALICATE', 'TESOURA', 'FACA', 'LAMINA', 'CUTELARIA', 'AFIACAO'];
const MONTH_NAMES = new Set([
  'jan', 'janeiro', 'fev', 'fevereiro', 'mar', 'marco', 'abr', 'abril', 'mai', 'maio', 'jun', 'junho',
  'jul', 'julho', 'ago', 'agosto', 'set', 'setembro', 'out', 'outubro', 'nov', 'novembro', 'dez', 'dezembro'
]);

const pad2 = (n) => String(n).padStart(2, '0');
const stripDiacritics = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function sanitizeServiceName(raw) {
  if (raw === null || raw === undefined) return '';
  const collapsed = stripDiacritics(String(raw)).toUpperCase().replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  return HYGIENE_DICTIONARY[collapsed] || collapsed;
}

function classifyServiceDomain(serviceName, explicitDomain) {
  const dom = String(explicitDomain || '').trim().toUpperCase();
  if (dom === 'OPTICA' || dom === 'CUTELARIA' || dom === 'GERAL') return dom;
  const ascii = stripDiacritics(serviceName).toUpperCase();
  return CUTLERY_KEYWORDS.some((kw) => ascii.includes(kw)) ? 'CUTELARIA' : 'OPTICA';
}

function parseIsoDateFlexible(raw) {
  if (typeof raw === 'number') return raw >= 30000 && raw <= 80000 ? excelSerialToIsoDate(raw) : null;
  const str = String(raw || '').trim();
  if (!str) return null;
  if (/^\d{5}(?:\.\d+)?$/.test(str)) {
    const num = Number(str);
    return num >= 30000 && num <= 80000 ? excelSerialToIsoDate(num) : null;
  }
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(str);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const brMatch = /^(\d{2})[\/\-](\d{2})[\/\-](\d{4})$/.exec(str);
  return brMatch ? `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}` : null;
}

function parseMoneyFlexible(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? roundMoney(raw) : null;
  const str = String(raw || '').trim().replace(/^R\$\s*/i, '').replace(/\s+/g, '');
  if (!str) return null;
  let normalized = str;
  if (str.includes(',') && str.includes('.')) {
    normalized = str.lastIndexOf(',') > str.lastIndexOf('.') ? str.replace(/\./g, '').replace(',', '.') : str.replace(/,/g, '');
  } else if (str.includes(',')) {
    normalized = str.replace(',', '.');
  }
  const num = Number(normalized);
  return Number.isFinite(num) ? roundMoney(num) : null;
}

function computeMedian(sortedValues) {
  const len = sortedValues.length;
  if (len === 0) return 0;
  const mid = Math.floor(len / 2);
  return len % 2 === 1 ? roundMoney(sortedValues[mid]) : roundMoney((sortedValues[mid - 1] + sortedValues[mid]) / 2);
}

function isDateWithinPeriodFilter(isoDate, filter) {
  if (!isoDate || !filter) return Boolean(isoDate);
  if (filter.startDate && isoDate < filter.startDate) return false;
  if (filter.endDate && isoDate > filter.endDate) return false;
  if (filter.year && Number(isoDate.slice(0, 4)) !== filter.year) return false;
  if (filter.month && Number(isoDate.slice(5, 7)) !== filter.month) return false;
  return true;
}

function buildPeriodFilter(opts = {}) {
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(String(opts.start_date || '')) ? String(opts.start_date) : null;
  const endDate = /^\d{4}-\d{2}-\d{2}$/.test(String(opts.end_date || '')) ? String(opts.end_date) : null;
  const year = opts.year ? Number(opts.year) : null;
  const month = opts.month ? Number(opts.month) : null;
  return { startDate, endDate, year: Number.isFinite(year) ? year : null, month: Number.isFinite(month) ? month : null };
}

function isMonthlySheetName(name) {
  const clean = stripDiacritics(String(name || '').trim()).toLowerCase();
  const match = /^([a-z]+)(?:[.\-_\s/]+(\d{2,4}))?$/.exec(clean);
  return Boolean(match && MONTH_NAMES.has(match[1]));
}

function detectMonthlyBlockCols(rows) {
  for (let r = 0; r < Math.min(6, rows.length); r += 1) {
    const row = rows[r] || [];
    const norm = row.map((c) => stripDiacritics(c || '').toUpperCase().trim());
    const diaIdx = norm.findIndex((v) => v === 'DIA');
    if (diaIdx >= 0 && norm[diaIdx + 1]?.includes('SERVIC')) {
      const sumDiaIdx = norm.findIndex((v, i) => i > diaIdx + 2 && v === 'DIA');
      let sumValIdx = -1; let sumPaIdx = -1;
      if (sumDiaIdx >= 0) {
        for (let k = sumDiaIdx + 1; k < Math.min(norm.length, sumDiaIdx + 6); k += 1) {
          if (sumValIdx < 0 && (norm[k] === 'R$' || norm[k].includes('VALOR'))) sumValIdx = k;
          if (sumPaIdx < 0 && (norm[k] === 'P.A' || norm[k] === 'PA')) sumPaIdx = k;
        }
      }
      return { headerIdx: r, txDateCol: diaIdx, txSvcCol: diaIdx + 1, txValCol: diaIdx + 2, sumDiaCol: sumDiaIdx, sumValCol: sumValIdx, sumPaCol: sumPaIdx };
    }
  }
  return { headerIdx: 1, txDateCol: 0, txSvcCol: 1, txValCol: 2, sumDiaCol: 4, sumValCol: 6, sumPaCol: 7 };
}

function detectTabularColumns(headerRow) {
  const norm = (headerRow || []).map((cell) => stripDiacritics(cell || '').toLowerCase().trim());
  const findCol = (patterns) => norm.findIndex((h) => patterns.some((p) => h === p || h.includes(p)));
  const dateIdx = findCol(['data', 'dia', 'date']);
  const valueIdx = findCol(['valor', 'receita', 'r$', 'total', 'preco']);
  if (dateIdx < 0 || valueIdx < 0) return { hasHeader: false, dateIdx: 0, serviceIdx: 1, valueIdx: 2, paIdx: 3, qntIdx: -1, domainIdx: 4 };
  const serviceIdx = findCol(['servico', 'item', 'descricao', 'procedimento']);
  return {
    hasHeader: true, dateIdx, serviceIdx: serviceIdx >= 0 ? serviceIdx : 1, valueIdx,
    paIdx: findCol(['p.a', 'pa', 'pessoas', 'atendimentos']), qntIdx: findCol(['qnt', 'qtd', 'quantidade']),
    domainIdx: findCol(['dominio', 'domain', 'area'])
  };
}

function extractFechamentoAudit(sheets, real2025Pa, real2025Receita) {
  const fech = sheets.find((s) => stripDiacritics(s.name || '').trim().toLowerCase() === 'fechamento');
  if (!fech || !Array.isArray(fech.rows) || fech.rows.length < 15) return null;
  const row14 = fech.rows[14] || [];
  const fechPa = Number(row14[13]);
  const fechReceita = Number(row14[14]);
  if (!Number.isFinite(fechPa) || fechPa <= 0 || Math.round(fechPa) === Math.round(real2025Pa)) return null;
  return {
    fechamento_pa_informado: Math.round(fechPa),
    fechamento_receita_informada: Number.isFinite(fechReceita) ? roundMoney(fechReceita) : null,
    real_pa_diario: Math.round(real2025Pa),
    real_receita_diaria: roundMoney(real2025Receita),
    diferenca_pa: Math.round(real2025Pa - fechPa),
    observacao: 'Diferenca detectada na aba Fechamento/Mar.2025; importado o total real diario sem dupla contagem.'
  };
}

module.exports = {
  HYGIENE_DICTIONARY,
  pad2,
  stripDiacritics,
  sanitizeServiceName,
  classifyServiceDomain,
  parseIsoDateFlexible,
  parseMoneyFlexible,
  computeMedian,
  isDateWithinPeriodFilter,
  buildPeriodFilter,
  isMonthlySheetName,
  detectMonthlyBlockCols,
  detectTabularColumns,
  extractFechamentoAudit
};
