'use strict';

const { roundMoney } = require('../utils/money');
const { normalizePhoneE164, formatPhoneBr, normalizeCpfCnpj } = require('../utils/phone');
const { logAudit } = require('./audit-service');
const { ValidationError, getPublicSettings } = require('./settings-service');
const { getOpenCashSession } = require('./cash-service');

function parseJsonSafe(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch (_err) {
    return fallback;
  }
}

function getPartnerSettlementsMap(db) {
  const row = db.prepare("SELECT valor FROM configuracoes WHERE chave = 'partner_settlements_json'").get();
  return parseJsonSafe(row?.valor, {});
}

function getPaidPartnerOsSet(db) {
  const map = getPartnerSettlementsMap(db);
  const set = new Set();
  for (const list of Object.values(map)) {
    if (!Array.isArray(list)) continue;
    for (const osId of list) set.add(Number(osId));
  }
  return set;
}

function listPartners(db, { includeInactive = false } = {}) {
  const rows = db.prepare(
    `SELECT * FROM parceiros_tecnicos
     ${includeInactive ? '' : 'WHERE ativo = 1'}
     ORDER BY eh_operador_padrao DESC, nome ASC`
  ).all();

  return rows.map((r) => ({
    ...r,
    telefone_formatado: formatPhoneBr(r.telefone || ''),
    regra_comissao: parseJsonSafe(r.regra_comissao_json, { optica_pct: 0, cutelaria_pct: 0 })
  }));
}

function savePartner(db, payload = {}, actor = {}) {
  const id = payload.id ? Number(payload.id) : null;
  const nome = String(payload.nome || '').trim();
  if (nome.length < 2) throw new ValidationError('Nome do parceiro obrigatorio (min. 2 caracteres).');
  const documento = payload.documento ? (normalizeCpfCnpj(payload.documento) || null) : null;
  const telefone = payload.telefone ? normalizePhoneE164(payload.telefone) : null;
  const regra = payload.regra_comissao || {};
  const opticaPct = Math.max(0, Math.min(100, roundMoney(regra.optica_pct ?? payload.optica_pct ?? 0)));
  const cutelariaPct = Math.max(0, Math.min(100, roundMoney(regra.cutelaria_pct ?? payload.cutelaria_pct ?? 0)));
  const regraJson = JSON.stringify({ optica_pct: opticaPct, cutelaria_pct: cutelariaPct });
  const ativo = payload.ativo === false || payload.ativo === 0 ? 0 : 1;

  let savedId = id;
  db.transaction(() => {
    if (id) {
      const existing = db.prepare('SELECT id FROM parceiros_tecnicos WHERE id = ?').get(id);
      if (!existing) throw new ValidationError('Parceiro tecnico nao encontrado.');
      db.prepare(
        `UPDATE parceiros_tecnicos
         SET nome = ?, documento = ?, telefone = ?, regra_comissao_json = ?, ativo = ?
         WHERE id = ?`
      ).run(nome.slice(0, 100), documento, telefone, regraJson, ativo, id);
    } else {
      const info = db.prepare(
        `INSERT INTO parceiros_tecnicos (nome, documento, telefone, eh_operador_padrao, regra_comissao_json, ativo)
         VALUES (?, ?, ?, 0, ?, ?)`
      ).run(nome.slice(0, 100), documento, telefone, regraJson, ativo);
      savedId = Number(info.lastInsertRowid);
    }

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'COMISSOES',
      acao: id ? 'ATUALIZAR_PARCEIRO' : 'CRIAR_PARCEIRO',
      entidade: 'parceiros_tecnicos',
      entidadeId: savedId,
      resumo: `Parceiro ${nome} (Optica ${opticaPct}%, Cutelaria ${cutelariaPct}%)`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  const row = db.prepare('SELECT * FROM parceiros_tecnicos WHERE id = ?').get(savedId);
  return {
    ...row,
    telefone_formatado: formatPhoneBr(row.telefone || ''),
    regra_comissao: parseJsonSafe(row.regra_comissao_json, {})
  };
}

function getPeriodBounds(db, query = {}) {
  const row = db.prepare(
    "SELECT date('now', 'localtime', 'start of month') AS start_month, date('now', 'localtime') AS today"
  ).get();
  const start = /^\d{4}-\d{2}-\d{2}$/.test(String(query.start || '')) ? String(query.start) : row.start_month;
  const end = /^\d{4}-\d{2}-\d{2}$/.test(String(query.end || '')) ? String(query.end) : row.today;
  return { start, end, label: `${start} a ${end}` };
}

function calculatePartnerCommissions(db, query = {}) {
  const settings = getPublicSettings(db);
  const bounds = getPeriodBounds(db, query);
  const base = String(query.base || 'BRUTO').toUpperCase() === 'LIQUIDO_BOM' ? 'LIQUIDO_BOM' : 'BRUTO';
  const targetPartnerId = query.parceiro_id ? Number(query.parceiro_id) : null;

  const partners = listPartners(db, { includeInactive: false }).filter(
    (p) => !targetPartnerId || p.id === targetPartnerId
  );
  const paidOsSet = getPaidPartnerOsSet(db);

  const bomByOs = new Map();
  if (base === 'LIQUIDO_BOM') {
    const bomRows = db.prepare(
      `SELECT os_id, COALESCE(SUM(ABS(quantidade) * custo_unitario), 0) AS bom_cost
       FROM estoque_movimentacoes
       WHERE os_id IS NOT NULL AND tipo_movimento IN ('BAIXA_BOM', 'VENDA_PDV') AND quantidade < 0
       GROUP BY os_id`
    ).all();
    for (const r of bomRows) bomByOs.set(Number(r.os_id), roundMoney(r.bom_cost));
  }

  const osRows = db.prepare(
    `SELECT o.id, o.codigo_os, o.parceiro_id, o.dominio, o.valor_total, o.valor_pago,
            date(COALESCE(o.entregue_em, o.criado_em)) AS data_ref,
            c.nome AS cliente_nome
     FROM ordens_servico o
     LEFT JOIN clientes c ON c.id = o.cliente_id
     WHERE o.ativo = 1 AND o.status = 'ENTREGUE' AND o.eh_garantia = 0 AND o.valor_pago > 0
       AND o.parceiro_id IS NOT NULL
       AND date(COALESCE(o.entregue_em, o.criado_em)) BETWEEN ? AND ?
     ORDER BY o.id DESC`
  ).all(bounds.start, bounds.end);

  const result = partners.map((p) => {
    const mine = osRows.filter((o) => Number(o.parceiro_id) === Number(p.id));
    let totalBruto = 0;
    let totalBom = 0;
    let comissaoPendente = 0;
    let comissaoJaPaga = 0;
    const osDetalhes = [];

    for (const o of mine) {
      const valBruto = roundMoney(o.valor_pago || 0);
      const bomCost = base === 'LIQUIDO_BOM' ? roundMoney(bomByOs.get(o.id) || 0) : 0;
      const baseCalc = Math.max(0, roundMoney(valBruto - bomCost));
      const pct = o.dominio === 'CUTELARIA'
        ? Number(p.regra_comissao?.cutelaria_pct ?? p.regra_comissao?.CUTELARIA ?? 0)
        : Number(p.regra_comissao?.optica_pct ?? p.regra_comissao?.OPTICA ?? 0);
      const valorComissao = roundMoney(baseCalc * (pct / 100));
      const pago = paidOsSet.has(Number(o.id));

      totalBruto = roundMoney(totalBruto + valBruto);
      totalBom = roundMoney(totalBom + bomCost);
      if (pago) comissaoJaPaga = roundMoney(comissaoJaPaga + valorComissao);
      else comissaoPendente = roundMoney(comissaoPendente + valorComissao);

      osDetalhes.push({
        os_id: o.id,
        codigo_os: o.codigo_os,
        data: o.data_ref,
        cliente_nome: o.cliente_nome || 'Cliente',
        dominio: o.dominio,
        valor_bruto: valBruto,
        custo_bom: bomCost,
        base_calculo: baseCalc,
        percentual_aplicado: pct,
        valor_comissao: valorComissao,
        comissao_paga: pago
      });
    }

    return {
      parceiro: p,
      total_os: osDetalhes.length,
      receita_bruta_os: totalBruto,
      custo_bom_total: totalBom,
      comissao_pendente: comissaoPendente,
      comissao_paga: comissaoJaPaga,
      os_detalhes: osDetalhes
    };
  });

  return {
    partners_mode_enabled: Boolean(settings.partners_mode_enabled),
    periodo: bounds,
    base,
    parceiros: result
  };
}

function payPartnerCommission(db, payload = {}, actor = {}) {
  const parceiroId = Number(payload.parceiro_id || 0);
  if (!parceiroId) throw new ValidationError('Selecione o parceiro tecnico para acerto.');
  const meio = String(payload.meio_pagamento || 'PIX').toUpperCase();
  if (meio !== 'ESPECIE' && meio !== 'PIX') {
    throw new ValidationError('Acerto de comissao aceita apenas ESPECIE ou PIX.');
  }

  const report = calculatePartnerCommissions(db, {
    start: payload.start,
    end: payload.end,
    base: payload.base || 'BRUTO',
    parceiro_id: parceiroId
  });
  const partnerData = report.parceiros[0];
  if (!partnerData) {
    const err = new Error('Parceiro nao encontrado.');
    err.statusCode = 404;
    throw err;
  }

  const requestedIds = Array.isArray(payload.os_ids) ? new Set(payload.os_ids.map(Number)) : null;
  const eligible = partnerData.os_detalhes.filter(
    (d) => !d.comissao_paga && (!requestedIds || requestedIds.has(Number(d.os_id)))
  );
  const valorPagar = roundMoney(eligible.reduce((acc, d) => acc + d.valor_comissao, 0));
  if (eligible.length === 0 || valorPagar <= 0) {
    throw new ValidationError('Nao ha comissao pendente a pagar para este parceiro no periodo.');
  }

  const today = db.prepare("SELECT date('now', 'localtime') AS today").get().today;
  let ledgerId = 0;

  db.transaction(() => {
    const open = getOpenCashSession(db);
    const desc = `Comissao ${partnerData.parceiro.nome} (${report.periodo.label} | ${eligible.length} OS | ${report.base})`;
    const info = db.prepare(
      `INSERT INTO caixa_ledger (
        caixa_sessao_id, operador_id, tipo_movimento, categoria_dre, dominio,
        meio_pagamento, valor_bruto, taxa_aplicada, valor_liquido, descricao, data_competencia
      ) VALUES (?, ?, 'COMISSAO_PARCEIRO', 'COMISSAO_TECNICA', 'GERAL', ?, ROUND(?, 2), 0.00, ROUND(?, 2), ?, ?)`
    ).run(open ? open.id : null, actor.id || null, meio, valorPagar, valorPagar, desc.slice(0, 220), today);
    ledgerId = Number(info.lastInsertRowid);

    if (open && meio === 'ESPECIE') {
      db.prepare('UPDATE caixa_sessoes SET saidas_especie = ROUND(saidas_especie + ?, 2) WHERE id = ?')
        .run(valorPagar, open.id);
    }

    const settlements = getPartnerSettlementsMap(db);
    settlements[String(ledgerId)] = eligible.map((d) => d.os_id);
    db.prepare(
      `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em)
       VALUES ('partner_settlements_json', ?, 'OS quitadas por lancamento de comissao', datetime('now', 'localtime'))
       ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = datetime('now', 'localtime')`
    ).run(JSON.stringify(settlements));

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'COMISSOES',
      acao: 'PAGAR_COMISSAO',
      entidade: 'caixa_ledger',
      entidadeId: ledgerId,
      resumo: `Comissao paga a ${partnerData.parceiro.nome}: R$ ${valorPagar.toFixed(2)} (${eligible.length} OS, ${meio})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return {
    ledger: db.prepare('SELECT * FROM caixa_ledger WHERE id = ?').get(ledgerId),
    recibo: {
      ledger_id: ledgerId,
      parceiro: partnerData.parceiro,
      periodo: report.periodo,
      base: report.base,
      meio_pagamento: meio,
      valor_pago: valorPagar,
      itens: eligible,
      emitido_em: today
    }
  };
}

module.exports = {
  listPartners,
  savePartner,
  calculatePartnerCommissions,
  payPartnerCommission
};
