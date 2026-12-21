'use strict';

const { roundMoney } = require('../utils/money');
const { logAudit } = require('./audit-service');
const { ValidationError } = require('./settings-service');

function registerPurchaseCmp(db, payload = {}, actor = {}, helpers = {}) {
  const { roundQty, syncServiceBomCosts, enrichItem, computeBomMap } = helpers;
  const item = db
    .prepare("SELECT * FROM catalogo_itens WHERE id = ? AND ativo = 1 AND tipo IN ('INSUMO', 'PRODUTO')")
    .get(Number(payload.item_id));
  if (!item) throw new ValidationError('Item de estoque (Insumo ou Produto) não encontrado.');

  const qty = roundQty(payload.quantidade);
  if (qty <= 0) throw new ValidationError('Quantidade da compra deve ser maior que zero.');

  let totalPago;
  let custoUnitario;
  if (payload.valor_pago !== undefined && payload.valor_pago !== null && payload.valor_pago !== '') {
    totalPago = roundMoney(payload.valor_pago);
    if (totalPago < 0) throw new ValidationError('Valor pago não pode ser negativo.');
    custoUnitario = roundMoney(totalPago / qty);
  } else if (payload.custo_unitario !== undefined && payload.custo_unitario !== null && payload.custo_unitario !== '') {
    custoUnitario = roundMoney(payload.custo_unitario);
    if (custoUnitario < 0) throw new ValidationError('Custo unitário não pode ser negativo.');
    totalPago = roundMoney(qty * custoUnitario);
  } else {
    throw new ValidationError('Informe valor_pago ou custo_unitario da compra.');
  }

  const estoqueAnterior = roundQty(item.estoque_atual);
  const cmpAnterior = roundMoney(item.custo_medio_ponderado);
  const estoquePosterior = roundQty(estoqueAnterior + qty);
  const cmpNovo = estoqueAnterior <= 0
    ? custoUnitario
    : roundMoney(((estoqueAnterior * cmpAnterior) + totalPago) / estoquePosterior);
  const observacao = String(payload.observacao || `Entrada compra (${qty} ${item.unidade} por R$ ${totalPago.toFixed(2)})`).trim().slice(0, 220);

  const movement = db.transaction(() => {
    db.prepare('UPDATE catalogo_itens SET estoque_atual = ?, custo_medio_ponderado = ROUND(?, 2) WHERE id = ?')
      .run(estoquePosterior, cmpNovo, item.id);

    const movRes = db.prepare(
      `INSERT INTO estoque_movimentacoes (
        item_id, operador_id, tipo_movimento, quantidade, custo_unitario,
        cmp_anterior, cmp_novo, estoque_anterior, estoque_posterior, observacao
      ) VALUES (?, ?, 'ENTRADA_COMPRA', ?, ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ?, ?, ?)`
    ).run(item.id, actor.id || null, qty, custoUnitario, cmpAnterior, cmpNovo, estoqueAnterior, estoquePosterior, observacao);

    if (item.tipo === 'INSUMO') syncServiceBomCosts(db, item.id);

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CATALOGO',
      acao: 'ENTRADA_COMPRA_CMP',
      entidade: 'catalogo_itens',
      entidadeId: item.id,
      resumo: `Compra ${qty} ${item.unidade} de ${item.nome_tecnico} -> CMP R$ ${cmpNovo.toFixed(2)}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
    return db.prepare('SELECT * FROM estoque_movimentacoes WHERE id = ?').get(Number(movRes.lastInsertRowid));
  })();

  return { item: enrichItem(db.prepare('SELECT * FROM catalogo_itens WHERE id = ?').get(item.id), computeBomMap(db)), movement };
}

function registerPurchaseBatch(db, payload = {}, actor = {}, helpers = {}) {
  const { roundQty, syncServiceBomCosts } = helpers;
  const lines = Array.isArray(payload.itens) ? payload.itens : [];
  if (lines.length === 0) throw new ValidationError('Adicione ao menos 1 item para registrar a compra.');

  const obsGeral = String(payload.observacao_geral || '').trim().slice(0, 140);
  return db.transaction(() => {
    const results = [];
    const affectedInsumos = new Set();

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] || {};
      const item = db
        .prepare("SELECT * FROM catalogo_itens WHERE id = ? AND ativo = 1 AND tipo IN ('INSUMO', 'PRODUTO')")
        .get(Number(line.item_id));
      if (!item) throw new ValidationError(`Linha ${i + 1}: insumo ou produto inválido.`);

      const qty = roundQty(line.quantidade);
      if (qty <= 0) throw new ValidationError(`Linha ${i + 1} (${item.nome_tecnico}): quantidade deve ser maior que zero.`);

      let totalPago;
      let custoUnitario;
      if (line.valor_pago !== undefined && line.valor_pago !== null && line.valor_pago !== '') {
        totalPago = roundMoney(line.valor_pago);
        if (totalPago < 0) throw new ValidationError(`Linha ${i + 1}: valor pago não pode ser negativo.`);
        custoUnitario = roundMoney(totalPago / qty);
      } else if (line.custo_unitario !== undefined && line.custo_unitario !== null && line.custo_unitario !== '') {
        custoUnitario = roundMoney(line.custo_unitario);
        if (custoUnitario < 0) throw new ValidationError(`Linha ${i + 1}: custo unitário não pode ser negativo.`);
        totalPago = roundMoney(qty * custoUnitario);
      } else {
        throw new ValidationError(`Linha ${i + 1} (${item.nome_tecnico}): informe valor total ou unitário.`);
      }

      const estoqueAnterior = roundQty(item.estoque_atual);
      const cmpAnterior = roundMoney(item.custo_medio_ponderado);
      const estoquePosterior = roundQty(estoqueAnterior + qty);
      const cmpNovo = estoqueAnterior <= 0
        ? custoUnitario
        : roundMoney(((estoqueAnterior * cmpAnterior) + totalPago) / estoquePosterior);
      const obsItem = String(line.observacao || obsGeral || `Entrada em lote (${qty} ${item.unidade} por R$ ${totalPago.toFixed(2)})`).trim().slice(0, 220);

      db.prepare('UPDATE catalogo_itens SET estoque_atual = ?, custo_medio_ponderado = ROUND(?, 2) WHERE id = ?')
        .run(estoquePosterior, cmpNovo, item.id);
      db.prepare(
        `INSERT INTO estoque_movimentacoes (
          item_id, operador_id, tipo_movimento, quantidade, custo_unitario,
          cmp_anterior, cmp_novo, estoque_anterior, estoque_posterior, observacao
        ) VALUES (?, ?, 'ENTRADA_COMPRA', ?, ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ?, ?, ?)`
      ).run(item.id, actor.id || null, qty, custoUnitario, cmpAnterior, cmpNovo, estoqueAnterior, estoquePosterior, obsItem);

      if (item.tipo === 'INSUMO') affectedInsumos.add(item.id);
      results.push({ item_id: item.id, nome: item.nome_tecnico, quantidade: qty, valor_pago: totalPago, cmp_novo: cmpNovo, estoque_posterior: estoquePosterior });
    }

    for (const insId of affectedInsumos) syncServiceBomCosts(db, insId);
    const totalLote = roundMoney(results.reduce((acc, r) => acc + r.valor_pago, 0));
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CATALOGO',
      acao: 'ENTRADA_COMPRA_LOTE',
      entidade: 'catalogo_itens',
      resumo: `Compra em lote: ${results.length} item(ns), total R$ ${totalLote.toFixed(2)}${obsGeral ? ` (${obsGeral})` : ''}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
    return { count: results.length, total_pago: totalLote, items: results };
  })();
}

function registerStockAdjustment(db, payload = {}, actor = {}, helpers = {}) {
  const { roundQty, enrichItem, computeBomMap } = helpers;
  const item = db
    .prepare("SELECT * FROM catalogo_itens WHERE id = ? AND ativo = 1 AND tipo IN ('INSUMO', 'PRODUTO')")
    .get(Number(payload.item_id));
  if (!item) throw new ValidationError('Item de estoque não encontrado.');

  const motivo = String(payload.motivo || '').trim();
  if (motivo.length < 3) throw new ValidationError('Informe motivo válido (mínimo 3 caracteres) para ajuste.');

  const estoqueAnterior = roundQty(item.estoque_atual);
  let estoquePosterior;
  if (payload.nova_quantidade !== undefined && payload.nova_quantidade !== null && payload.nova_quantidade !== '') {
    estoquePosterior = roundQty(payload.nova_quantidade);
  } else if (payload.delta_quantidade !== undefined && payload.delta_quantidade !== null && payload.delta_quantidade !== '') {
    estoquePosterior = roundQty(estoqueAnterior + Number(payload.delta_quantidade));
  } else {
    throw new ValidationError('Informe nova_quantidade ou delta_quantidade.');
  }

  if (estoquePosterior < 0) throw new ValidationError('Estoque posterior não pode ficar negativo.');
  if (estoquePosterior === estoqueAnterior) throw new ValidationError('Nova quantidade deve ser diferente da atual.');

  const delta = roundQty(estoquePosterior - estoqueAnterior);
  const cmpAtual = roundMoney(item.custo_medio_ponderado);

  const movement = db.transaction(() => {
    db.prepare('UPDATE catalogo_itens SET estoque_atual = ? WHERE id = ?').run(estoquePosterior, item.id);
    const res = db.prepare(
      `INSERT INTO estoque_movimentacoes (
        item_id, operador_id, tipo_movimento, quantidade, custo_unitario,
        cmp_anterior, cmp_novo, estoque_anterior, estoque_posterior, observacao
      ) VALUES (?, ?, 'AJUSTE_MANUAL', ?, ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ?, ?, ?)`
    ).run(item.id, actor.id || null, delta, cmpAtual, cmpAtual, cmpAtual, estoqueAnterior, estoquePosterior, motivo.slice(0, 220));

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CATALOGO',
      acao: 'AJUSTE_ESTOQUE',
      entidade: 'catalogo_itens',
      entidadeId: item.id,
      resumo: `Ajuste ${item.nome_tecnico}: ${estoqueAnterior} -> ${estoquePosterior} (${motivo})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
    return db.prepare('SELECT * FROM estoque_movimentacoes WHERE id = ?').get(Number(res.lastInsertRowid));
  })();

  return { item: enrichItem(db.prepare('SELECT * FROM catalogo_itens WHERE id = ?').get(item.id), computeBomMap(db)), movement };
}

module.exports = {
  registerPurchaseCmp,
  registerPurchaseBatch,
  registerStockAdjustment
};
