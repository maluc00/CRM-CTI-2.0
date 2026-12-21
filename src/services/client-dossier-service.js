'use strict';

const { roundMoney } = require('../utils/money');
const { canonicalKey, preferAccentedLabel } = require('../utils/text-canonical');
const {
  listClientBadges,
  computeClientStatsMap,
  enrichClientWithBadges
} = require('./client-badges-service');

function parseJsonSafe(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch (_err) {
    return fallback;
  }
}

function getTodayIso(db) {
  return db.prepare("SELECT date('now', 'localtime') AS d").get().d;
}

function buildClientDossier(db, clientId, orderOpts = {}, helpers = {}) {
  const { enrichClientRow, listClientPhones, checkClientWarrantyAlert } = helpers;
  const row = db.prepare('SELECT * FROM clientes WHERE id = ? AND ativo = 1').get(Number(clientId));
  if (!row) {
    const err = new Error('Cliente nao encontrado.');
    err.statusCode = 404;
    throw err;
  }

  const badgeDefs = listClientBadges(db, { includeInactive: false });
  const todayIso = getTodayIso(db);
  const statsMap = computeClientStatsMap(db, [row.id]);
  const client = enrichClientWithBadges(enrichClientRow(row), badgeDefs, statsMap.get(Number(row.id)), todayIso);

  const ordersSearch = String(orderOpts.ordersSearch || '').trim();
  const ordersStatus = String(orderOpts.ordersStatus || '').trim().toUpperCase();
  const ordersPageSize = Math.max(1, Math.min(100, Number(orderOpts.ordersPageSize || 50) || 50));
  const ordersPage = Math.max(1, Number(orderOpts.ordersPage || 1) || 1);

  const ordClauses = ['o.cliente_id = ?', 'o.ativo = 1'];
  const ordParams = [client.id];

  if (ordersStatus === 'GARANTIA') {
    ordClauses.push('o.eh_garantia = 1');
  } else if (ordersStatus === 'ABERTAS') {
    ordClauses.push("o.status IN ('FILA', 'BANCADA', 'AGUARDANDO_PECA', 'PRONTO')");
  } else if (['FILA', 'BANCADA', 'AGUARDANDO_PECA', 'PRONTO', 'ENTREGUE', 'CANCELADA'].includes(ordersStatus)) {
    ordClauses.push('o.status = ?');
    ordParams.push(ordersStatus);
  }

  if (ordersSearch) {
    const like = `%${ordersSearch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()}%`;
    ordClauses.push(
      `(unaccent(o.codigo_os) LIKE ? OR unaccent(COALESCE(o.marca_modelo, '')) LIKE ? OR unaccent(COALESCE(o.observacoes, '')) LIKE ? OR unaccent(COALESCE(o.material_peca, '')) LIKE ? OR EXISTS (SELECT 1 FROM os_itens oi2 WHERE oi2.os_id = o.id AND oi2.ativo = 1 AND unaccent(oi2.descricao) LIKE ?))`
    );
    ordParams.push(like, like, like, like, like);
  }

  const totalOrders = Number(db.prepare(`SELECT COUNT(*) AS n FROM ordens_servico o WHERE ${ordClauses.join(' AND ')}`).get(...ordParams)?.n || 0);
  const totalOrderPages = Math.max(1, Math.ceil(totalOrders / ordersPageSize));
  const safeOrderPage = Math.max(1, Math.min(totalOrderPages, ordersPage));
  const offset = (safeOrderPage - 1) * ordersPageSize;

  const orders = db.prepare(
    `SELECT o.*,
            (SELECT COUNT(*) FROM os_fotos f WHERE f.os_id = o.id AND f.ativo = 1) AS total_fotos
     FROM ordens_servico o
     WHERE ${ordClauses.join(' AND ')}
     ORDER BY o.id DESC
     LIMIT ? OFFSET ?`
  ).all(...ordParams, ordersPageSize, offset);

  const itemsStmt = db.prepare('SELECT id, descricao, tipo, quantidade, valor_total FROM os_itens WHERE os_id = ? AND ativo = 1');
  const enrichedOrders = orders.map((o) => ({
    ...o,
    itens: itemsStmt.all(o.id),
    locais_avaria: parseJsonSafe(o.locais_avaria_json, []),
    estado_lentes: parseJsonSafe(o.estado_lentes_json, [])
  }));

  const rawServiceRows = db.prepare(
    `SELECT oi.descricao, oi.valor_total
     FROM os_itens oi
     JOIN ordens_servico o ON o.id = oi.os_id
     WHERE o.cliente_id = ? AND o.ativo = 1 AND o.status != 'CANCELADA' AND oi.ativo = 1`
  ).all(client.id);
  const serviceMap = new Map();
  for (const sr of rawServiceRows) {
    const key = canonicalKey(sr.descricao);
    if (!key) continue;
    const prev = serviceMap.get(key) || { descricao: sr.descricao, vezes: 0, total_gasto: 0 };
    prev.descricao = preferAccentedLabel(prev.descricao, sr.descricao);
    prev.vezes += 1;
    prev.total_gasto = roundMoney(prev.total_gasto + Number(sr.valor_total || 0));
    serviceMap.set(key, prev);
  }
  const topServices = [...serviceMap.values()]
    .sort((a, b) => (b.vezes - a.vezes) || (b.total_gasto - a.total_gasto))
    .slice(0, 3);

  let historicoLegado = null;
  if (client.telefone_e164 === '+5500000000001') {
    const legRows = db.prepare(
      `SELECT id, codigo_periodo, ano, mes, dominio, fonte_arquivo,
              ROUND(receita_bruta, 2) AS receita_bruta,
              pessoas_atendidas_pa, quantidade_servicos_qnt,
              ROUND(ticket_medio, 2) AS ticket_medio,
              breakdown_servicos_json, importado_em
       FROM historico_consolidado_legado
       WHERE ativo = 1
       ORDER BY ano DESC, mes ASC`
    ).all();
    const svcMap = new Map();
    const anosSet = new Set();
    let recTotal = 0;
    let paTotal = 0;
    let qntTotal = 0;
    const periodos = legRows.map((lr) => {
      anosSet.add(lr.ano);
      recTotal = roundMoney(recTotal + lr.receita_bruta);
      paTotal += Number(lr.pessoas_atendidas_pa || 0);
      qntTotal += Number(lr.quantidade_servicos_qnt || 0);
      const bd = parseJsonSafe(lr.breakdown_servicos_json, {});
      for (const [sName, info] of Object.entries(bd.servicos || {})) {
        const cur = svcMap.get(sName) || { descricao: sName, vezes: 0, total_gasto: 0 };
        cur.vezes += Number(info.qnt || 0);
        cur.total_gasto = roundMoney(cur.total_gasto + Number(info.receita || 0));
        svcMap.set(sName, cur);
      }
      return {
        id: lr.id,
        codigo_periodo: lr.codigo_periodo,
        ano: lr.ano,
        mes: lr.mes,
        dominio: lr.dominio,
        fonte_arquivo: lr.fonte_arquivo,
        receita_bruta: lr.receita_bruta,
        pessoas_atendidas_pa: lr.pessoas_atendidas_pa,
        quantidade_servicos_qnt: lr.quantidade_servicos_qnt,
        ticket_medio: lr.ticket_medio,
        dias_trabalhados_dt: Number(bd.dias_trabalhados_dt || 0)
      };
    });
    historicoLegado = {
      total_periodos: periodos.length,
      anos: [...anosSet].sort((a, b) => b - a),
      receita_total: recTotal,
      pa_total: paTotal,
      qnt_total: qntTotal,
      periodos,
      top_servicos_historicos: [...svcMap.values()].sort((a, b) => b.total_gasto - a.total_gasto).slice(0, 6)
    };
  }

  return {
    client,
    badges_catalog: badgeDefs,
    extra_phones: listClientPhones(db, client.id),
    active_warranties: checkClientWarrantyAlert(db, client.id),
    top_services: topServices,
    orders: enrichedOrders,
    orders_meta: {
      total: totalOrders,
      page: safeOrderPage,
      pageSize: ordersPageSize,
      totalPages: totalOrderPages
    },
    historico_legado: historicoLegado
  };
}

module.exports = {
  buildClientDossier
};
