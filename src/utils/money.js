'use strict';

function parseMoney(value, { allowNegative = true, fallback = undefined } = {}) {
  const fail = () => {
    if (fallback !== undefined) return fallback;
    throw new RangeError('Valor monetario invalido.');
  };

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return fail();
    const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
    if (!allowNegative && rounded < 0) return fail();
    return rounded;
  }

  if (typeof value !== 'string') {
    if (value === null || value === undefined) return fail();
    const num = Number(value);
    if (!Number.isFinite(num)) return fail();
    const rounded = Math.round((num + Number.EPSILON) * 100) / 100;
    if (!allowNegative && rounded < 0) return fail();
    return rounded;
  }

  let s = value.replace(/\u00A0/g, ' ').replace(/R\$/gi, '').replace(/\s+/g, '').trim();
  if (!s) return fail();
  if (!/^[+-]?[\d.,]+$/.test(s)) return fail();

  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) {
      // Formato PT-BR: 1.250,50
      if (!/^[+-]?\d{1,3}(\.\d{3})*(,\d+)?$/.test(s) && !/^[+-]?\d+,\d+$/.test(s)) return fail();
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // Formato EN: 1,250.50
      if (!/^[+-]?\d{1,3}(,\d{3})*(\.\d+)?$/.test(s) && !/^[+-]?\d+\.\d+$/.test(s)) return fail();
      s = s.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    if ((s.match(/,/g) || []).length > 1) return fail();
    s = s.replace(',', '.');
  } else if ((s.match(/\./g) || []).length > 1) {
    return fail();
  }

  const num = Number(s);
  if (!Number.isFinite(num)) return fail();
  const rounded = Math.round((num + Number.EPSILON) * 100) / 100;
  if (!allowNegative && rounded < 0) return fail();
  return rounded;
}

function roundMoney(value) {
  return parseMoney(value, { allowNegative: true });
}

function formatBrl(value) {
  const rounded = roundMoney(value || 0);
  const absVal = Math.abs(rounded);
  const formatted = new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(absVal);
  return (rounded < 0 ? '-R$ ' : 'R$ ') + formatted;
}

function computeLuminance(hexColor) {
  if (typeof hexColor !== 'string') {
    throw new TypeError('Cor de destaque deve ser uma string hexadecimal.');
  }
  const clean = hexColor.trim();
  const matchShort = /^#([0-9a-fA-F]{3})$/.exec(clean);
  let normalized = clean;
  if (matchShort) {
    const [, c] = matchShort;
    normalized = `#${c[0]}${c[0]}${c[1]}${c[1]}${c[2]}${c[2]}`.toUpperCase();
  }
  const matchFull = /^#([0-9a-fA-F]{6})$/.exec(normalized);
  if (!matchFull) {
    throw new RangeError(`Cor hexadecimal invalida: ${hexColor}`);
  }
  const hex = matchFull[1];
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const luminance = roundMoney(0.299 * r + 0.587 * g + 0.114 * b);
  const contrastText = luminance >= 155 ? '#121316' : '#FFFFFF';
  return {
    hex: `#${hex.toUpperCase()}`,
    r,
    g,
    b,
    luminance,
    contrastText,
    focusRing: `rgba(${r}, ${g}, ${b}, 0.16)`,
    softBg: `rgba(${r}, ${g}, ${b}, 0.10)`
  };
}

function sanitizeSvg(rawSvg) {
  if (typeof rawSvg !== 'string') return '';
  const trimmed = rawSvg.trim();
  if (!trimmed.toLowerCase().startsWith('<svg')) return '';
  return trimmed
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?>[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '')
    .replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '')
    .replace(/javascript:/gi, '');
}

module.exports = {
  parseMoney,
  roundMoney,
  formatBrl,
  computeLuminance,
  sanitizeSvg
};
