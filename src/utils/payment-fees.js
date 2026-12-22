'use strict';

const { roundMoney } = require('./money');

const MAX_FEE_PCT = 49.99;
const MIN_PARCELAS = 1;
const MAX_PARCELAS = 12;

function clampFeePct(raw) {
  if (raw === undefined || raw === null || raw === '') return 0;
  const normalized = typeof raw === 'string' ? raw.trim().replace(',', '.') : raw;
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(Math.min(MAX_FEE_PCT, num) * 100) / 100;
}

function parseOptionalFeePct(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const normalized = typeof raw === 'string' ? raw.trim().replace(',', '.') : raw;
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(Math.min(MAX_FEE_PCT, num) * 100) / 100;
}

function clampParcelas(raw, fallback = 1) {
  const num = Math.round(Number(raw));
  if (!Number.isFinite(num) || num < MIN_PARCELAS) return fallback;
  return Math.min(MAX_PARCELAS, num);
}

function normalizeCardFees(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawParcelas = src.credito_parcelas && typeof src.credito_parcelas === 'object' ? src.credito_parcelas : {};
  const creditoParcelas = {};
  for (let p = 2; p <= MAX_PARCELAS; p += 1) {
    const parsed = parseOptionalFeePct(rawParcelas[String(p)]);
    if (parsed !== null) creditoParcelas[String(p)] = parsed;
  }

  return {
    pix_pct: clampFeePct(src.pix_pct),
    debito_pct: clampFeePct(src.debito_pct),
    credito_1x_pct: clampFeePct(src.credito_1x_pct),
    credito_parcelado_pct: clampFeePct(src.credito_parcelado_pct),
    credito_parcelas: creditoParcelas
  };
}

function resolveInstallmentCount({ meio_pagamento, parcelas, parcelado } = {}) {
  const meio = String(meio_pagamento || 'ESPECIE').toUpperCase();
  if (meio !== 'CARTAO_CREDITO') return 1;
  if (parcelas !== undefined && parcelas !== null && parcelas !== '') {
    return clampParcelas(parcelas, parcelado ? 2 : 1);
  }
  return parcelado ? 2 : 1;
}

function getFeeRatePct(rawFees, { meio_pagamento, parcelas, parcelado } = {}) {
  const fees = normalizeCardFees(rawFees);
  const meio = String(meio_pagamento || 'ESPECIE').toUpperCase();

  if (meio === 'PIX') return fees.pix_pct;
  if (meio === 'CARTAO_DEBITO') return fees.debito_pct;
  if (meio === 'CARTAO_CREDITO') {
    const inst = resolveInstallmentCount({ meio_pagamento: meio, parcelas, parcelado });
    if (inst <= 1) return fees.credito_1x_pct;
    const key = String(inst);
    if (Object.prototype.hasOwnProperty.call(fees.credito_parcelas, key)) {
      return fees.credito_parcelas[key];
    }
    return fees.credito_parcelado_pct;
  }
  return 0;
}

function computePaymentFee(rawFees, { meio_pagamento, parcelas, parcelado, valor_bruto } = {}) {
  const meio = String(meio_pagamento || 'ESPECIE').toUpperCase();
  const bruto = roundMoney(valor_bruto || 0);
  const inst = resolveInstallmentCount({ meio_pagamento: meio, parcelas, parcelado });
  const taxaPct = getFeeRatePct(rawFees, { meio_pagamento: meio, parcelas: inst, parcelado: inst > 1 });
  const taxaAplicada = roundMoney(bruto * (taxaPct / 100));
  const valorLiquido = roundMoney(bruto - taxaAplicada);

  return {
    meio_pagamento: meio,
    parcelas: inst,
    taxa_pct: taxaPct,
    valor_bruto: bruto,
    taxa_aplicada: taxaAplicada,
    valor_liquido: valorLiquido
  };
}

module.exports = {
  MAX_FEE_PCT,
  MIN_PARCELAS,
  MAX_PARCELAS,
  clampFeePct,
  clampParcelas,
  normalizeCardFees,
  resolveInstallmentCount,
  getFeeRatePct,
  computePaymentFee
};
