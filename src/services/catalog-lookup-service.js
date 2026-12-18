'use strict';

const { roundMoney } = require('../utils/money');
const { cleanDisplayText, canonicalKey, preferAccentedLabel } = require('../utils/text-canonical');
const { logAudit } = require('./audit-service');
const { ValidationError, getPublicSettings } = require('./settings-service');

function getDomainFilterForMode(operationMode) {
  if (operationMode === 'OPTICAL_ONLY') return ['OPTICA', 'AMBOS'];
  if (operationMode === 'CUTLERY_ONLY') return ['CUTELARIA', 'AMBOS'];
  return ['OPTICA', 'CUTELARIA', 'AMBOS'];
}

function resolveAllowedDomains(db, explicitDomain) {
  const { operation_mode } = getPublicSettings(db);
  const modeAllowed = getDomainFilterForMode(operation_mode);
  if (explicitDomain && modeAllowed.includes(String(explicitDomain).toUpperCase())) {
    const dom = String(explicitDomain).toUpperCase();
    return dom === 'AMBOS' ? modeAllowed : [dom, 'AMBOS'];
  }
  return modeAllowed;
}

function lookupCatalog(db, filters = {}) {
  const allowedDomains = resolveAllowedDomains(db, filters.dominio);
  const placeholders = allowedDomains.map(() => '?').join(', ');
  const search = String(filters.search || '').trim();
  const tipo = String(filters.tipo || '').trim().toUpperCase();
  const limit = Math.max(1, Math.min(80, Number(filters.limit || 25)));

  const itemClauses = ['ativo = 1', `dominio IN (${placeholders})`];
  const itemParams = [...allowedDomains];

  if (tipo && ['SERVICO', 'PRODUTO', 'INSUMO'].includes(tipo)) {
    itemClauses.push('tipo = ?');
    itemParams.push(tipo);
  } else {
    itemClauses.push("tipo IN ('SERVICO', 'PRODUTO')");
  }

  if (search) {
    const like = `%${search.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()}%`;
    itemClauses.push("(unaccent(nome_tecnico) LIKE ? OR unaccent(abreviacao_balcao) LIKE ? OR unaccent(COALESCE(codigo_sku, '')) LIKE ?)");
    itemParams.push(like, like, like);
  }

  itemParams.push(limit);
  const itens = db.prepare(
    `SELECT id, codigo_sku, tipo, dominio, nome_tecnico, abreviacao_balcao,
            preco_venda, custo_medio_ponderado, estoque_atual, estoque_minimo,
            unidade, garantia_dias, sla_padrao_minutos, frequencia_uso
     FROM catalogo_itens
     WHERE ${itemClauses.join(' AND ')}
     ORDER BY frequencia_uso DESC, nome_tecnico ASC
     LIMIT ?`
  ).all(...itemParams);

  let combos = [];
  if (!tipo || tipo === 'COMBO') {
    const comboClauses = ['ativo = 1', `dominio IN (${placeholders})`];
    const comboParams = [...allowedDomains];
    if (search) {
      const like = `%${search.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()}%`;
      comboClauses.push('(unaccent(nome) LIKE ? OR unaccent(abreviacao) LIKE ?)');
      comboParams.push(like, like);
    }
    combos = db.prepare(
      `SELECT id, codigo_combo, nome, abreviacao, dominio, preco_combo, economia_gerada
       FROM combos
       WHERE ${comboClauses.join(' AND ')}
       ORDER BY nome ASC
       LIMIT 15`
    ).all(...comboParams);
  }

  return { itens, combos };
}

function createQuickCatalogItem(db, payload = {}, actor = {}) {
  const nomeTecnico = cleanDisplayText(payload.nome_tecnico || payload.nome || '', 120);
  if (nomeTecnico.length < 2) throw new ValidationError('Nome tecnico do item e obrigatorio.');

  const abreviacao = cleanDisplayText(payload.abreviacao_balcao || payload.abreviacao || nomeTecnico, 48);
  const tipo = payload.tipo === 'PRODUTO' ? 'PRODUTO' : 'SERVICO';
  const { operation_mode } = getPublicSettings(db);
  const defaultDom = operation_mode === 'CUTLERY_ONLY' ? 'CUTELARIA' : 'OPTICA';
  const rawDom = String(payload.dominio || defaultDom).toUpperCase();
  const dominio = ['OPTICA', 'CUTELARIA', 'AMBOS'].includes(rawDom) ? rawDom : defaultDom;
  const precoVenda = roundMoney(payload.preco_venda || 0);
  if (precoVenda < 0) throw new ValidationError('Preco nao pode ser negativo.');

  const targetKey = canonicalKey(nomeTecnico);
  const existingCandidates = db.prepare(
    'SELECT * FROM catalogo_itens WHERE ativo = 1 AND tipo = ? AND dominio = ?'
  ).all(tipo, dominio);
  const existing = existingCandidates.find((row) => canonicalKey(row.nome_tecnico) === targetKey);
  if (existing) {
    db.prepare('UPDATE catalogo_itens SET frequencia_uso = frequencia_uso + 1 WHERE id = ?').run(existing.id);
    return db.prepare('SELECT * FROM catalogo_itens WHERE id = ?').get(existing.id);
  }

  const sku = `${dominio.slice(0, 3)}-${tipo.slice(0, 3)}-${Date.now().toString(36).toUpperCase()}`;

  const created = db.transaction(() => {
    const info = db.prepare(
      `INSERT INTO catalogo_itens
        (codigo_sku, tipo, dominio, nome_tecnico, abreviacao_balcao, preco_venda, custo_medio_ponderado, estoque_atual, estoque_minimo, garantia_dias, sla_padrao_minutos)
       VALUES (?, ?, ?, ?, ?, ROUND(?, 2), 0.00, ?, 0, ?, ?)`
    ).run(
      sku,
      tipo,
      dominio,
      nomeTecnico.slice(0, 120),
      abreviacao,
      precoVenda,
      tipo === 'PRODUTO' ? Number(payload.estoque_atual || 0) : 0,
      Number(payload.garantia_dias ?? 90),
      Number(payload.sla_padrao_minutos ?? 60)
    );
    const id = Number(info.lastInsertRowid);
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CATALOGO',
      acao: 'CRIACAO_INLINE',
      entidade: 'catalogo_itens',
      entidadeId: id,
      resumo: `Item criado inline: ${nomeTecnico} (${tipo}, R$ ${precoVenda.toFixed(2)})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
    return db.prepare('SELECT * FROM catalogo_itens WHERE id = ?').get(id);
  })();

  return created;
}

function listAttributes(db, filters = {}) {
  const allowedDomains = resolveAllowedDomains(db, filters.dominio);
  const placeholders = allowedDomains.map(() => '?').join(', ');
  const clauses = ['ativo = 1', `dominio IN (${placeholders})`];
  const params = [...allowedDomains];

  if (filters.categoria) {
    const cat = String(filters.categoria).toUpperCase();
    clauses.push('categoria = ?');
    params.push(cat);
  }

  return db.prepare(
    `SELECT id, categoria, dominio, valor, frequencia_uso
     FROM memoria_atributos
     WHERE ${clauses.join(' AND ')}
     ORDER BY frequencia_uso DESC, valor ASC`
  ).all(...params);
}

function learnAttribute(db, { categoria, dominio, valor }) {
  const cat = String(categoria || '').toUpperCase();
  if (!['MATERIAL', 'LOCAL_AVARIA', 'ESTADO_LENTE'].includes(cat)) {
    throw new ValidationError('Categoria de atributo invalida.');
  }
  const cleanVal = cleanDisplayText(valor, 80);
  if (!cleanVal) throw new ValidationError('Valor do atributo obrigatorio.');

  const dom = ['OPTICA', 'CUTELARIA', 'AMBOS'].includes(String(dominio || '').toUpperCase())
    ? String(dominio).toUpperCase()
    : 'OPTICA';

  const key = canonicalKey(cleanVal);
  const candidates = db.prepare(
    'SELECT id, categoria, dominio, valor, frequencia_uso, ativo FROM memoria_atributos WHERE categoria = ? AND dominio = ? ORDER BY ativo DESC, frequencia_uso DESC, id ASC'
  ).all(cat, dom);
  const existing = candidates.find((row) => canonicalKey(row.valor) === key);

  if (existing) {
    const nextLabel = preferAccentedLabel(existing.valor, cleanVal);
    let targetLabel = existing.valor;
    if (nextLabel !== existing.valor) {
      const conflict = candidates.find((row) => row.id !== existing.id && row.valor === nextLabel);
      if (!conflict) targetLabel = nextLabel;
    }
    db.prepare(
      'UPDATE memoria_atributos SET valor = ?, frequencia_uso = frequencia_uso + 1, ativo = 1 WHERE id = ?'
    ).run(targetLabel, existing.id);
    return db.prepare(
      'SELECT id, categoria, dominio, valor, frequencia_uso FROM memoria_atributos WHERE id = ?'
    ).get(existing.id);
  }

  const info = db.prepare(
    'INSERT INTO memoria_atributos (categoria, dominio, valor, frequencia_uso, ativo) VALUES (?, ?, ?, 1, 1)'
  ).run(cat, dom, cleanVal);

  return db.prepare(
    'SELECT id, categoria, dominio, valor, frequencia_uso FROM memoria_atributos WHERE id = ?'
  ).get(Number(info.lastInsertRowid));
}

module.exports = {
  getDomainFilterForMode,
  lookupCatalog,
  createQuickCatalogItem,
  listAttributes,
  learnAttribute
};
