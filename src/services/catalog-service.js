  'use strict';

const { roundMoney } = require('../utils/money');
const { cleanDisplayText, canonicalKey } = require('../utils/text-canonical');
const { logAudit } = require('./audit-service');
const { ValidationError, getFullSettings } = require('./settings-service');
const { getDomainFilterForMode } = require('./catalog-lookup-service');
const { listScopedCombos, saveCombo: saveComboCore, deactivateCombo } = require('./combo-service');
const { buildActivePhotoMap } = require('./catalog-media-service');
const { buildUsage30dMap, getCatalogItemHistory, listCatalogMovements } = require('./catalog-history-service');
const { registerPurchaseCmp: regCmpCore, registerPurchaseBatch: regBatchCore, registerStockAdjustment: regAdjCore } = require('./catalog-stock-service');

const VALID_ITEM_TYPES = ['SERVICO', 'PRODUTO', 'INSUMO'];
const VALID_DOMAINS = ['OPTICA', 'CUTELARIA', 'AMBOS'];

function roundQty(val) {
  const normalized = typeof val === 'string' ? val.trim().replace(',', '.') : val;
  const num = Number(normalized);
  if (!Number.isFinite(num)) throw new ValidationError('Quantidade inválida.');
  return Math.round((num + Number.EPSILON) * 1000) / 1000;
}

function resolveCatalogScope(operationMode, requestedDomain = 'ALL') {
  const modeAllowed = getDomainFilterForMode(operationMode);
  const req = String(requestedDomain || 'ALL').toUpperCase();
  if (operationMode === 'HYBRID' && (req === 'OPTICA' || req === 'CUTELARIA')) return [req, 'AMBOS'];
  return modeAllowed;
}

function assertDomainAllowed(operationMode, dominio) {
  if (!VALID_DOMAINS.includes(dominio)) throw new ValidationError(`Domínio inválido: ${dominio}`);
  if (operationMode === 'OPTICAL_ONLY' && dominio === 'CUTELARIA') {
    throw new ValidationError('Modo atual (Somente Óptica) bloqueia itens de Cutelaria.');
  }
  if (operationMode === 'CUTLERY_ONLY' && dominio === 'OPTICA') {
    throw new ValidationError('Modo atual (Somente Cutelaria) bloqueia itens de Óptica.');
  }
}

function computeBomMap(db) {
  const bomRows = db.prepare(
    `SELECT b.servico_id, b.insumo_id, b.quantidade_consumida,
            i.codigo_sku AS insumo_sku, i.nome_tecnico AS insumo_nome,
            i.abreviacao_balcao AS insumo_abrev, i.unidade AS insumo_unidade,
            ROUND(i.custo_medio_ponderado, 2) AS insumo_cmp,
            i.estoque_atual AS insumo_estoque
     FROM ficha_tecnica_bom b
     JOIN catalogo_itens i ON i.id = b.insumo_id
     WHERE b.ativo = 1 AND i.ativo = 1
     ORDER BY i.nome_tecnico ASC`
  ).all();

  const map = new Map();
  for (const row of bomRows) {
    if (!map.has(row.servico_id)) map.set(row.servico_id, []);
    const custoLinha = roundMoney(Number(row.quantidade_consumida) * Number(row.insumo_cmp));
    map.get(row.servico_id).push({
      insumo_id: row.insumo_id,
      insumo_sku: row.insumo_sku,
      insumo_nome: row.insumo_nome,
      insumo_abrev: row.insumo_abrev,
      insumo_unidade: row.insumo_unidade,
      quantidade_consumida: Number(row.quantidade_consumida),
      insumo_cmp: roundMoney(row.insumo_cmp),
      insumo_estoque: Number(row.insumo_estoque),
      custo_linha: custoLinha
    });
  }
  return map;
}

function enrichItem(row, bomMap, photoMap = null, usage30Map = null) {
  const bomItens = bomMap.get(row.id) || [];
  const photo = photoMap ? (photoMap.get(row.id) || null) : null;
  const giro30d = usage30Map ? Number(usage30Map.get(row.id) || 0) : 0;
  const preco = roundMoney(row.preco_venda);
  const cmp = roundMoney(row.custo_medio_ponderado);
  const bomCost = bomItens.length > 0
    ? roundMoney(bomItens.reduce((acc, b) => acc + b.quantidade_consumida * b.insumo_cmp, 0))
    : cmp;
  const custoEfetivo = row.tipo === 'SERVICO' ? bomCost : cmp;
  const lucroLiquido = roundMoney(preco - custoEfetivo);
  const margemPct = preco > 0 ? roundMoney((lucroLiquido / preco) * 100) : 0;

  return {
    id: row.id,
    codigo_sku: row.codigo_sku,
    tipo: row.tipo,
    dominio: row.dominio,
    nome_tecnico: row.nome_tecnico,
    abreviacao_balcao: row.abreviacao_balcao,
    preco_venda: preco,
    custo_medio_ponderado: cmp,
    custo_bom: bomCost,
    custo_efetivo: custoEfetivo,
    lucro_liquido: lucroLiquido,
    margem_pct: margemPct,
    estoque_atual: Number(row.estoque_atual),
    estoque_minimo: Number(row.estoque_minimo),
    alerta_ruptura: (row.tipo === 'INSUMO' || row.tipo === 'PRODUTO') && Number(row.estoque_atual) <= Number(row.estoque_minimo),
    unidade: row.unidade,
    garantia_dias: Number(row.garantia_dias),
    sla_padrao_minutos: Number(row.sla_padrao_minutos),
    frequencia_uso: Number(row.frequencia_uso),
    giro_30d: giro30d,
    foto_ativa_id: photo?.foto_ativa_id || null,
    foto_ativa_url: photo?.foto_ativa_url || '',
    total_fotos: Number(photo?.total_fotos || 0),
    bom_itens: bomItens
  };
}

function listCatalogData(db, requestedDomain = 'ALL') {
  const settings = getFullSettings(db);
  const itemDomains = resolveCatalogScope(settings.operation_mode, requestedDomain);
  const ph = itemDomains.map(() => '?').join(', ');
  const bomMap = computeBomMap(db);
  const photoMap = buildActivePhotoMap(db);
  const usage30Map = buildUsage30dMap(db);

  const allActiveRows = db.prepare(
    `SELECT id, codigo_sku, tipo, dominio, nome_tecnico, abreviacao_balcao,
            ROUND(preco_venda, 2) AS preco_venda,
            ROUND(custo_medio_ponderado, 2) AS custo_medio_ponderado,
            estoque_atual, estoque_minimo, unidade, garantia_dias,
            sla_padrao_minutos, frequencia_uso
     FROM catalogo_itens
     WHERE ativo = 1
     ORDER BY frequencia_uso DESC, nome_tecnico ASC`
  ).all();

  const allEnrichedById = new Map();
  const scopedItems = [];
  for (const row of allActiveRows) {
    const item = enrichItem(row, bomMap, photoMap, usage30Map);
    allEnrichedById.set(item.id, item);
    if (itemDomains.includes(item.dominio)) scopedItems.push(item);
  }

  const combos = listScopedCombos(db, itemDomains, allEnrichedById);
  const movCountRow = db.prepare(
    `SELECT COUNT(*) AS total
     FROM estoque_movimentacoes m
     JOIN catalogo_itens c ON c.id = m.item_id
     WHERE c.dominio IN (${ph})`
  ).get(...itemDomains);
  const recentMovements = db.prepare(
    `SELECT m.id, m.item_id, m.os_id, m.tipo_movimento, m.quantidade,
            ROUND(m.custo_unitario, 2) AS custo_unitario,
            ROUND(m.cmp_anterior, 2) AS cmp_anterior,
            ROUND(m.cmp_novo, 2) AS cmp_novo,
            m.estoque_anterior, m.estoque_posterior, m.observacao, m.criado_em,
            c.codigo_sku, c.nome_tecnico, c.abreviacao_balcao, c.dominio, c.unidade, c.tipo AS item_tipo,
            os.codigo_os
     FROM estoque_movimentacoes m
     JOIN catalogo_itens c ON c.id = m.item_id
     LEFT JOIN ordens_servico os ON os.id = m.os_id
     WHERE c.dominio IN (${ph})
     ORDER BY m.id DESC LIMIT 40`
  ).all(...itemDomains);

  return {
    operation_mode: settings.operation_mode,
    item_domains: itemDomains,
    items: scopedItems,
    combos,
    recentMovements,
    kpis: {
      totalServicos: scopedItems.filter((i) => i.tipo === 'SERVICO').length,
      totalProdutos: scopedItems.filter((i) => i.tipo === 'PRODUTO').length,
      totalInsumos: scopedItems.filter((i) => i.tipo === 'INSUMO').length,
      totalCombos: combos.length,
      totalMovimentacoes: Number(movCountRow?.total || 0),
      rupturas: scopedItems.filter((i) => i.alerta_ruptura).length
    }
  };
}

function generateNextSku(db, tipo, dominio) {
  const prefix = `${dominio.slice(0, 3)}-${tipo.slice(0, 3)}`;
  const row = db.prepare('SELECT COALESCE(MAX(id), 0) + 1 AS nextId FROM catalogo_itens').get();
  let seq = Number(row?.nextId || 1);
  let candidate = `${prefix}-${String(seq).padStart(4, '0')}`;
  while (db.prepare('SELECT id FROM catalogo_itens WHERE codigo_sku = ?').get(candidate)) {
    seq += 1;
    candidate = `${prefix}-${String(seq).padStart(4, '0')}`;
  }
  return candidate;
}

function syncServiceBomCosts(db, insumoId = null) {
  const targetServices = insumoId
    ? db.prepare('SELECT DISTINCT servico_id AS id FROM ficha_tecnica_bom WHERE insumo_id = ? AND ativo = 1').all(insumoId)
    : db.prepare("SELECT id FROM catalogo_itens WHERE tipo = 'SERVICO' AND ativo = 1").all();

  const calcStmt = db.prepare(
    `SELECT COALESCE(ROUND(SUM(b.quantidade_consumida * i.custo_medio_ponderado), 2), 0) AS custo_bom,
            COUNT(*) AS total_linhas
     FROM ficha_tecnica_bom b
     JOIN catalogo_itens i ON i.id = b.insumo_id
     WHERE b.servico_id = ? AND b.ativo = 1 AND i.ativo = 1`
  );
  const updStmt = db.prepare('UPDATE catalogo_itens SET custo_medio_ponderado = ROUND(?, 2) WHERE id = ?');

  for (const srv of targetServices) {
    const info = calcStmt.get(srv.id);
    if (info && Number(info.total_linhas) > 0) updStmt.run(roundMoney(info.custo_bom), srv.id);
  }
}

function saveCatalogItem(db, payload = {}, itemId = null, actor = {}) {
  const settings = getFullSettings(db);
  const existing = itemId
    ? db.prepare('SELECT * FROM catalogo_itens WHERE id = ? AND ativo = 1').get(Number(itemId))
    : null;
  if (itemId && !existing) {
    const err = new Error('Item não encontrado.');
    err.statusCode = 404;
    throw err;
  }

  const tipo = String(payload.tipo || existing?.tipo || 'SERVICO').toUpperCase();
  if (!VALID_ITEM_TYPES.includes(tipo)) throw new ValidationError(`Tipo de item inválido: ${tipo}`);

  const defaultDom = settings.operation_mode === 'CUTLERY_ONLY' ? 'CUTELARIA' : 'OPTICA';
  const dominio = String(payload.dominio || existing?.dominio || defaultDom).toUpperCase();
  assertDomainAllowed(settings.operation_mode, dominio);

  const nomeTecnico = cleanDisplayText(payload.nome_tecnico ?? existing?.nome_tecnico ?? '', 120);
  if (nomeTecnico.length < 2) throw new ValidationError('Nome do item deve ter ao menos 2 caracteres.');
  const abreviacao = cleanDisplayText(payload.abreviacao_balcao ?? existing?.abreviacao_balcao ?? nomeTecnico, 48);

  const dupKey = canonicalKey(nomeTecnico);
  const dupRows = db.prepare(
    'SELECT id, nome_tecnico FROM catalogo_itens WHERE ativo = 1 AND tipo = ? AND dominio = ?'
  ).all(tipo, dominio);
  const duplicate = dupRows.find((r) => (!existing || r.id !== existing.id) && canonicalKey(r.nome_tecnico) === dupKey);
  if (duplicate) {
    const err = new Error('Já existe um item ativo com este mesmo nome (com ou sem acento).');
    err.statusCode = 409;
    err.code = 'ITEM_CATALOGO_DUPLICADO';
    throw err;
  }

  const skuRaw = payload.codigo_sku !== undefined ? String(payload.codigo_sku).trim().toUpperCase().slice(0, 40) : existing?.codigo_sku;
  const codigoSku = skuRaw || generateNextSku(db, tipo, dominio);
  const dupSku = db.prepare('SELECT id FROM catalogo_itens WHERE UPPER(codigo_sku) = ?').get(codigoSku);
  if (dupSku && (!existing || dupSku.id !== existing.id)) {
    const err = new Error(`Já existe um item usando o código ${codigoSku}.`);
    err.statusCode = 409;
    err.code = 'SKU_DUPLICADO';
    throw err;
  }

  const precoVenda = tipo === 'INSUMO' ? 0 : roundMoney(payload.preco_venda ?? existing?.preco_venda ?? 0);
  const cmpInicial = roundMoney(payload.custo_medio_ponderado ?? existing?.custo_medio_ponderado ?? 0);
  if (precoVenda < 0 || cmpInicial < 0) throw new ValidationError('Valores monetários não podem ser negativos.');

  const estoqueAtual = tipo === 'SERVICO' ? 0 : roundQty(payload.estoque_atual ?? existing?.estoque_atual ?? 0);
  const estoqueMinimo = tipo === 'SERVICO' ? 0 : roundQty(payload.estoque_minimo ?? existing?.estoque_minimo ?? 0);
  const unidade = String(payload.unidade ?? existing?.unidade ?? 'UN').trim().toUpperCase().slice(0, 10) || 'UN';
  const garantiaDias = Math.max(0, Math.round(Number(payload.garantia_dias ?? existing?.garantia_dias ?? 90)));
  const slaMinutos = Math.max(0, Math.round(Number(payload.sla_padrao_minutos ?? existing?.sla_padrao_minutos ?? 60)));
  const bomItens = Array.isArray(payload.bom_itens) ? payload.bom_itens : null;

  const savedId = db.transaction(() => {
    let targetId = existing ? existing.id : null;
    if (existing) {
      db.prepare(
        `UPDATE catalogo_itens
         SET codigo_sku = ?, tipo = ?, dominio = ?, nome_tecnico = ?, abreviacao_balcao = ?,
             preco_venda = ROUND(?, 2), custo_medio_ponderado = ROUND(?, 2),
             estoque_atual = ?, estoque_minimo = ?, unidade = ?,
             garantia_dias = ?, sla_padrao_minutos = ?
         WHERE id = ?`
      ).run(codigoSku, tipo, dominio, nomeTecnico, abreviacao, precoVenda, cmpInicial, estoqueAtual, estoqueMinimo, unidade, garantiaDias, slaMinutos, existing.id);
    } else {
      const res = db.prepare(
        `INSERT INTO catalogo_itens (
          codigo_sku, tipo, dominio, nome_tecnico, abreviacao_balcao,
          preco_venda, custo_medio_ponderado, estoque_atual, estoque_minimo,
          unidade, garantia_dias, sla_padrao_minutos
        ) VALUES (?, ?, ?, ?, ?, ROUND(?, 2), ROUND(?, 2), ?, ?, ?, ?, ?)`
      ).run(codigoSku, tipo, dominio, nomeTecnico, abreviacao, precoVenda, cmpInicial, estoqueAtual, estoqueMinimo, unidade, garantiaDias, slaMinutos);
      targetId = Number(res.lastInsertRowid);
    }

    if (tipo === 'SERVICO' && bomItens !== null) {
      db.prepare('UPDATE ficha_tecnica_bom SET ativo = 0 WHERE servico_id = ?').run(targetId);
      const insBom = db.prepare(
        `INSERT INTO ficha_tecnica_bom (servico_id, insumo_id, quantidade_consumida, ativo)
         VALUES (?, ?, ?, 1)
         ON CONFLICT(servico_id, insumo_id) DO UPDATE SET quantidade_consumida = excluded.quantidade_consumida, ativo = 1`
      );
      for (const b of bomItens) {
        const insumo = db.prepare("SELECT id FROM catalogo_itens WHERE id = ? AND tipo = 'INSUMO' AND ativo = 1").get(Number(b.insumo_id));
        if (!insumo) throw new ValidationError(`Material inválido: ${b.insumo_id}`);
        const qty = roundQty(b.quantidade_consumida);
        if (qty <= 0) throw new ValidationError('Quantidade de material deve ser maior que zero.');
        insBom.run(targetId, insumo.id, qty);
      }
      if (bomItens.length > 0) syncServiceBomCosts(db, null);
    }

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CATALOGO',
      acao: existing ? 'EDITAR_ITEM' : 'CRIAR_ITEM',
      entidade: 'catalogo_itens',
      entidadeId: targetId,
      resumo: `${tipo} ${nomeTecnico} (R$ ${precoVenda.toFixed(2)})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
    return targetId;
  })();

  return enrichItem(db.prepare('SELECT * FROM catalogo_itens WHERE id = ?').get(savedId), computeBomMap(db), buildActivePhotoMap(db), buildUsage30dMap(db));
}

const stockHelpers = { roundQty, syncServiceBomCosts, enrichItem, computeBomMap };
const registerPurchaseCmp = (db, payload, actor) => regCmpCore(db, payload, actor, stockHelpers);
const registerPurchaseBatch = (db, payload, actor) => regBatchCore(db, payload, actor, stockHelpers);
const registerStockAdjustment = (db, payload, actor) => regAdjCore(db, payload, actor, stockHelpers);

function getItemHistory(db, itemId) {
  const photoMap = buildActivePhotoMap(db);
  const usage30Map = buildUsage30dMap(db);
  return getCatalogItemHistory(db, itemId, {
    computeBomMap,
    enrichItem: (row, bm) => enrichItem(row, bm, photoMap, usage30Map)
  });
}

function listScopedMovements(db, query = {}) {
  const settings = getFullSettings(db);
  const itemDomains = resolveCatalogScope(settings.operation_mode, query.dominio || 'ALL');
  return listCatalogMovements(db, itemDomains, query);
}

function saveCombo(db, payload, comboId = null, actor = {}) {
  return saveComboCore(db, payload, comboId, { assertDomainAllowed, roundQty, computeBomMap, enrichItem, listCatalogData }, actor);
}

function deactivateCatalogItem(db, id, actor = {}) {
  const existing = db.prepare('SELECT id, nome_tecnico FROM catalogo_itens WHERE id = ? AND ativo = 1').get(Number(id));
  if (!existing) {
    const err = new Error('Item não encontrado.');
    err.statusCode = 404;
    throw err;
  }
  db.transaction(() => {
    db.prepare('UPDATE catalogo_itens SET ativo = 0 WHERE id = ?').run(existing.id);
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CATALOGO',
      acao: 'DESATIVAR_ITEM',
      entidade: 'catalogo_itens',
      entidadeId: existing.id,
      resumo: `Item #${existing.id} (${existing.nome_tecnico}) desativado`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();
  return { ok: true, id: existing.id };
}

module.exports = {
  listCatalogData,
  listScopedMovements,
  getItemHistory,
  saveCatalogItem,
  registerPurchaseCmp,
  registerPurchaseBatch,
  registerStockAdjustment,
  saveCombo,
  deactivateCatalogItem,
  deactivateCombo
};
