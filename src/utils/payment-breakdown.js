'use strict';

const { roundMoney } = require('./money');

const BUCKET_META = [
  { key: 'ESPECIE', label: 'Espécie' },
  { key: 'PIX', label: 'PIX' },
  { key: 'DEBITO', label: 'Débito' },
  { key: 'CREDITO_1X', label: 'Crédito 1x' },
  { key: 'CREDITO_2A5', label: 'Parcelado 2x-5x' },
  { key: 'CREDITO_6MAIS', label: 'Parcelado 6x+' }
];

function classifyLedgerBucket(meioPagamento, parcelas) {
  const meio = String(meioPagamento || '').toUpperCase();
  if (meio === 'ESPECIE') return 'ESPECIE';
  if (meio === 'PIX') return 'PIX';
  if (meio === 'CARTAO_DEBITO') return 'DEBITO';
  if (meio === 'CARTAO_CREDITO') {
    const p = Math.max(1, Math.round(Number(parcelas || 1)));
    if (p <= 1) return 'CREDITO_1X';
    if (p <= 5) return 'CREDITO_2A5';
    return 'CREDITO_6MAIS';
  }
  return null;
}

function summarizePaymentBreakdown(rows = []) {
  const map = new Map(BUCKET_META.map((b) => [b.key, {
    key: b.key, label: b.label, bruto: 0, taxas: 0, liquido: 0, qtd: 0
  }]));

  for (const r of rows) {
    const tipo = String(r.tipo_movimento || '').toUpperCase();
    const origemTipo = String(r.origem_tipo_movimento || r.origem_tipo || '').toUpperCase();
    const isDirect = tipo === 'ENTRADA_OS' || tipo === 'VENDA_PDV';
    const isReversal = tipo === 'ESTORNO' && (!origemTipo || origemTipo === 'ENTRADA_OS' || origemTipo === 'VENDA_PDV');
    if (!isDirect && !isReversal) continue;

    const bucketKey = classifyLedgerBucket(r.meio_pagamento, r.parcelas);
    if (!bucketKey) continue;
    const entry = map.get(bucketKey);
    entry.bruto = roundMoney(entry.bruto + Number(r.valor_bruto || 0));
    entry.taxas = roundMoney(entry.taxas + Number(r.taxa_aplicada || 0));
    entry.liquido = roundMoney(entry.liquido + Number(r.valor_liquido || 0));
    if (isDirect && !r.estornado) entry.qtd += 1;
  }

  const list = BUCKET_META.map((b) => map.get(b.key));
  const byKey = Object.fromEntries(list.map((it) => [it.key, it]));
  const totalBruto = roundMoney(list.reduce((s, it) => s + it.bruto, 0));
  const totalTaxas = roundMoney(list.reduce((s, it) => s + it.taxas, 0));
  const totalLiquido = roundMoney(list.reduce((s, it) => s + it.liquido, 0));

  return {
    list,
    by_key: byKey,
    total_bruto: totalBruto,
    total_taxas: totalTaxas,
    total_liquido: totalLiquido
  };
}

function queryPaymentBreakdownForRange(db, startIso, endIso, domains = null) {
  let rows;
  if (Array.isArray(domains) && domains.length > 0) {
    const ph = domains.map(() => '?').join(', ');
    rows = db.prepare(
      `SELECT l.tipo_movimento, l.meio_pagamento, l.parcelas, l.valor_bruto, l.taxa_aplicada, l.valor_liquido,
              orig.tipo_movimento AS origem_tipo
       FROM caixa_ledger l
       LEFT JOIN caixa_ledger orig ON orig.id = l.ledger_origem_estorno_id
       WHERE l.data_competencia BETWEEN ? AND ? AND l.dominio IN (${ph})`
    ).all(startIso, endIso, ...domains);
  } else {
    rows = db.prepare(
      `SELECT l.tipo_movimento, l.meio_pagamento, l.parcelas, l.valor_bruto, l.taxa_aplicada, l.valor_liquido,
              orig.tipo_movimento AS origem_tipo
       FROM caixa_ledger l
       LEFT JOIN caixa_ledger orig ON orig.id = l.ledger_origem_estorno_id
       WHERE l.data_competencia BETWEEN ? AND ?`
    ).all(startIso, endIso);
  }
  return summarizePaymentBreakdown(rows);
}

module.exports = {
  BUCKET_META,
  classifyLedgerBucket,
  summarizePaymentBreakdown,
  queryPaymentBreakdownForRange
};
