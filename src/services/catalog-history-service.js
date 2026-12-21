'use strict';

const { roundMoney } = require('../utils/money');
const { canonicalKey } = require('../utils/text-canonical');
const { listItemPhotos } = require('./catalog-media-service');

function buildUsage30dMap(db) {
  const map = new Map();

  const stockRows = db.prepare(
    `SELECT item_id, SUM(ABS(quantidade)) AS qtd
     FROM estoque_movimentacoes
     WHERE tipo_movimento IN ('BAIXA_BOM', 'VENDA_PDV')
       AND criado_em >= datetime('now', 'localtime', '-30 days')
     GROUP BY item_id`
  ).all();
  for (const r of stockRows) {
    map.set(r.item_id, Math.round(Number(r.qtd || 0) * 1000) / 1000);
  }

  const srvRows = db.prepare(
    `SELECT oi.item_id, SUM(oi.quantidade) AS qtd
     FROM os_itens oi
     JOIN ordens_servico os ON os.id = oi.os_id
     WHERE oi.ativo = 1 AND oi.item_id IS NOT NULL
       AND os.ativo = 1 AND os.status = 'ENTREGUE'
       AND COALESCE(os.entregue_em, os.criado_em) >= datetime('now', 'localtime', '-30 days')
     GROUP BY oi.item_id`
  ).all();
  for (const r of srvRows) {
    if (!map.has(r.item_id)) {
      map.set(r.item_id, Math.round(Number(r.qtd || 0) * 1000) / 1000);
    }
  }

  return map;
}

function getCatalogItemHistory(db, itemId, { computeBomMap, enrichItem }) {
  const row = db
    .prepare('SELECT * FROM catalogo_itens WHERE id = ? AND ativo = 1')
    .get(Number(itemId));
  if (!row) {
    const err = new Error('Item não encontrado.');
    err.statusCode = 404;
    throw err;
  }

  const bomMap = computeBomMap(db);
  const item = enrichItem(row, bomMap);
  const fotos = listItemPhotos(db, item.id);

  const movimentacoes = db.prepare(
    `SELECT m.id, m.os_id, m.tipo_movimento, m.quantidade,
            ROUND(m.custo_unitario, 2) AS custo_unitario,
            ROUND(m.cmp_anterior, 2) AS cmp_anterior,
            ROUND(m.cmp_novo, 2) AS cmp_novo,
            m.estoque_anterior, m.estoque_posterior, m.observacao, m.criado_em,
            os.codigo_os
     FROM estoque_movimentacoes m
     LEFT JOIN ordens_servico os ON os.id = m.os_id
     WHERE m.item_id = ?
     ORDER BY m.id DESC
     LIMIT 60`
  ).all(item.id);

  const servicosVinculados = item.tipo === 'INSUMO'
    ? db.prepare(
        `SELECT s.id, s.codigo_sku, s.nome_tecnico, s.abreviacao_balcao, b.quantidade_consumida,
                ROUND(s.preco_venda, 2) AS preco_venda
         FROM ficha_tecnica_bom b
         JOIN catalogo_itens s ON s.id = b.servico_id
         WHERE b.insumo_id = ? AND b.ativo = 1 AND s.ativo = 1
         ORDER BY s.nome_tecnico ASC`
      ).all(item.id)
    : [];

  let resumo;
  let ultimasOs = [];

  if (item.tipo === 'SERVICO') {
    const osStats = db.prepare(
      `SELECT COALESCE(SUM(oi.quantidade), 0) AS qtd_30d,
              COALESCE(SUM(oi.valor_total), 0) AS receita_30d,
              COALESCE(SUM(oi.quantidade * CASE WHEN oi.custo_unitario_snapshot > 0 THEN oi.custo_unitario_snapshot ELSE ? END), 0) AS custo_30d
       FROM os_itens oi
       JOIN ordens_servico os ON os.id = oi.os_id
       WHERE oi.item_id = ? AND oi.ativo = 1
         AND os.ativo = 1 AND os.status = 'ENTREGUE'
         AND COALESCE(os.entregue_em, os.criado_em) >= datetime('now', 'localtime', '-30 days')`
    ).get(item.custo_efetivo, item.id);

    const osTotal = db.prepare(
      `SELECT COALESCE(SUM(oi.quantidade), 0) AS qtd_total,
              COALESCE(SUM(oi.valor_total), 0) AS receita_total
       FROM os_itens oi
       JOIN ordens_servico os ON os.id = oi.os_id
       WHERE oi.item_id = ? AND oi.ativo = 1 AND os.ativo = 1 AND os.status = 'ENTREGUE'`
    ).get(item.id);

    const qtd30 = Math.round(Number(osStats?.qtd_30d || 0) * 100) / 100;
    const rec30 = roundMoney(osStats?.receita_30d || 0);
    const cus30 = roundMoney(osStats?.custo_30d || 0);
    const luc30 = roundMoney(rec30 - cus30);

    ultimasOs = db.prepare(
      `SELECT os.id, os.codigo_os, os.status, os.entregue_em, os.criado_em,
              c.nome AS cliente_nome, oi.quantidade, ROUND(oi.valor_total, 2) AS valor_total
       FROM os_itens oi
       JOIN ordens_servico os ON os.id = oi.os_id
       LEFT JOIN clientes c ON c.id = os.cliente_id
       WHERE oi.item_id = ? AND oi.ativo = 1 AND os.ativo = 1 AND os.status != 'CANCELADA'
       ORDER BY os.id DESC
       LIMIT 15`
    ).all(item.id);

    resumo = {
      tipo: 'SERVICO',
      vendidos_30d: qtd30,
      receita_30d: rec30,
      custo_30d: cus30,
      lucro_30d: luc30,
      total_execucoes: Math.round(Number(osTotal?.qtd_total || 0) * 100) / 100,
      receita_total: roundMoney(osTotal?.receita_total || 0),
      previsao_mensal_qtd: qtd30,
      retorno_estimado_30d: rec30 > 0 ? rec30 : roundMoney(qtd30 * item.preco_venda),
      custo_unitario_atual: item.custo_efetivo,
      capital_investido: null,
      previsao_dias_estoque: null
    };
  } else {
    const mov30 = db.prepare(
      `SELECT COALESCE(SUM(CASE WHEN tipo_movimento IN ('BAIXA_BOM', 'VENDA_PDV') THEN ABS(quantidade) ELSE 0 END), 0) AS saidas_30d,
              COALESCE(SUM(CASE WHEN tipo_movimento = 'ENTRADA_COMPRA' THEN ABS(quantidade) ELSE 0 END), 0) AS compras_30d,
              COALESCE(SUM(CASE WHEN tipo_movimento = 'ENTRADA_COMPRA' THEN ABS(quantidade) * custo_unitario ELSE 0 END), 0) AS valor_compras_30d
       FROM estoque_movimentacoes
       WHERE item_id = ? AND criado_em >= datetime('now', 'localtime', '-30 days')`
    ).get(item.id);

    const estPos = Math.max(0, Number(item.estoque_atual || 0));
    const saidas30 = Math.round(Number(mov30?.saidas_30d || 0) * 1000) / 1000;
    const compras30 = Math.round(Number(mov30?.compras_30d || 0) * 1000) / 1000;
    const capitalInvestido = roundMoney(estPos * item.custo_medio_ponderado);
    const isProduto = item.tipo === 'PRODUTO';
    const retornoEstimado = isProduto ? roundMoney(estPos * item.preco_venda) : null;
    const lucroEstimado = isProduto ? roundMoney(retornoEstimado - capitalInvestido) : null;
    const diasEstoque = (saidas30 > 0 && estPos > 0)
      ? Math.max(0, Math.floor(estPos / (saidas30 / 30)))
      : (estPos <= 0 ? 0 : null);

    let receita30d = 0;
    if (isProduto) {
      const prdOs = db.prepare(
        `SELECT COALESCE(SUM(oi.valor_total), 0) AS rec
         FROM os_itens oi
         JOIN ordens_servico os ON os.id = oi.os_id
         WHERE oi.item_id = ? AND oi.ativo = 1 AND os.ativo = 1 AND os.status = 'ENTREGUE'
           AND COALESCE(os.entregue_em, os.criado_em) >= datetime('now', 'localtime', '-30 days')`
      ).get(item.id);
      receita30d = roundMoney(prdOs?.rec || 0);
      ultimasOs = db.prepare(
        `SELECT os.id, os.codigo_os, os.status, os.entregue_em, os.criado_em,
                c.nome AS cliente_nome, oi.quantidade, ROUND(oi.valor_total, 2) AS valor_total
         FROM os_itens oi
         JOIN ordens_servico os ON os.id = oi.os_id
         LEFT JOIN clientes c ON c.id = os.cliente_id
         WHERE oi.item_id = ? AND oi.ativo = 1 AND os.ativo = 1 AND os.status != 'CANCELADA'
         ORDER BY os.id DESC
         LIMIT 15`
      ).all(item.id);
    }

    resumo = {
      tipo: item.tipo,
      estoque_atual: item.estoque_atual,
      estoque_minimo: item.estoque_minimo,
      unidade: item.unidade,
      alerta_ruptura: item.alerta_ruptura,
      capital_investido: capitalInvestido,
      retorno_estimado: retornoEstimado,
      lucro_estimado_estoque: lucroEstimado,
      vendidos_30d: saidas30,
      compras_30d: compras30,
      valor_compras_30d: roundMoney(mov30?.valor_compras_30d || 0),
      receita_30d: isProduto ? receita30d : null,
      previsao_dias_estoque: diasEstoque
    };
  }

  return {
    item,
    fotos,
    resumo,
    servicos_vinculados: servicosVinculados,
    movimentacoes,
    ultimas_os: ultimasOs
  };
}

function listCatalogMovements(db, itemDomains, query = {}) {
  const ph = itemDomains.map(() => '?').join(', ');
  const conditions = [`c.dominio IN (${ph})`];
  const params = [...itemDomains];

  const tipo = String(query.tipo || '').trim().toUpperCase();
  if (tipo && tipo !== 'ALL') {
    conditions.push('m.tipo_movimento = ?');
    params.push(tipo);
  }

  const dateFrom = String(query.dateFrom || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    conditions.push('date(m.criado_em) >= date(?)');
    params.push(dateFrom);
  }

  const dateTo = String(query.dateTo || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    conditions.push('date(m.criado_em) <= date(?)');
    params.push(dateTo);
  }

  const whereSql = conditions.join(' AND ');
  const allRows = db.prepare(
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
     WHERE ${whereSql}
     ORDER BY m.id DESC`
  ).all(...params);

  const searchKey = canonicalKey(query.search || '');
  const filtered = searchKey
    ? allRows.filter((r) => {
        const hay = canonicalKey(`${r.nome_tecnico} ${r.abreviacao_balcao} ${r.codigo_sku || ''} ${r.observacao || ''} ${r.codigo_os || ''}`);
        return hay.includes(searchKey);
      })
    : allRows;

  const sortMap = {
    criado_em: (r) => r.criado_em || '',
    item: (r) => canonicalKey(r.nome_tecnico || r.abreviacao_balcao || ''),
    tipo_movimento: (r) => r.tipo_movimento || '',
    quantidade: (r) => Number(r.quantidade || 0),
    cmp_novo: (r) => Number(r.cmp_novo || 0)
  };
  const sortBy = sortMap[query.sortBy] ? query.sortBy : 'criado_em';
  const dir = String(query.sortDir || 'desc').toLowerCase() === 'asc' ? 1 : -1;

  filtered.sort((a, b) => {
    const va = sortMap[sortBy](a);
    const vb = sortMap[sortBy](b);
    if (va < vb) return -1 * dir;
    if (va > vb) return 1 * dir;
    return (b.id - a.id) * (sortBy === 'criado_em' ? dir : 1);
  });

  const pageSize = Math.max(1, Math.min(100, Number(query.pageSize) || 20));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(totalPages, Number(query.page) || 1));
  const start = (page - 1) * pageSize;

  return {
    items: filtered.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    totalPages
  };
}

module.exports = {
  buildUsage30dMap,
  getCatalogItemHistory,
  listCatalogMovements
};
