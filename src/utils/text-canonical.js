'use strict';

function cleanDisplayText(raw, maxLen = 0) {
  const cleaned = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (maxLen > 0 && cleaned.length > maxLen) {
    return cleaned.slice(0, maxLen).trim();
  }
  return cleaned;
}

function canonicalKey(raw) {
  return cleanDisplayText(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function accentScore(raw) {
  const matches = cleanDisplayText(raw).match(/[À-ÿ]/g);
  return matches ? matches.length : 0;
}

function preferAccentedLabel(current, candidate) {
  const curClean = cleanDisplayText(current);
  const candClean = cleanDisplayText(candidate);
  if (!curClean) return candClean;
  if (!candClean) return curClean;
  if (canonicalKey(curClean) !== canonicalKey(candClean)) return curClean;
  return accentScore(candClean) > accentScore(curClean) ? candClean : curClean;
}

module.exports = {
  cleanDisplayText,
  canonicalKey,
  accentScore,
  preferAccentedLabel
};
