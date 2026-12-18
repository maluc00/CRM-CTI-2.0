'use strict';

const { roundMoney } = require('../utils/money');
const { logAudit } = require('./audit-service');
const { ValidationError, getPublicSettings } = require('./settings-service');
const { ensureWalkInClient, createClient, findClientByPhone } = require('./clients-service');
const { learnAttribute, getDomainFilterForMode } = require('./catalog-lookup-service');
const { deductOrderBomAndProducts, reverseOrderBomAndProducts, recordOrderPayments, refreshClientTotals } = require('./os-bom-service');

function parseJsonSafe(raw, fallback) {
  try { return raw ? JSON.parse(raw) : fallback; } catch (_err) { return fallback; }
}

function previewNextOsCode(db) {
  const year = new Date().getFullYear();
  const prefix = `OS-${year}-`;
  const row = db.prepare(
    "SELECT codigo_os FROM ordens_servico WHERE codigo_os LIKE ? ORDER BY id DESC LIMIT 1"
  ).get(`${prefix}%`);
  const lastSeq = row && row.codigo_os ? Number(String(row.codigo_os).split('-').pop() || 0) : 0;
  return `${prefix}${String(lastSeq + 1).padStart(4, '0')}`;
}

function computeProgressiveUnitPrice(baseUnitPrice, qty, tipo, dominio) {
  const unit = roundMoney(baseUnitPrice || 0);
  if (tipo !== 'SERVICO' || dominio !== 'CUTELARIA') return unit;
  const q = Number(qty || 1);
  if (q >= 10) return roundMoney(unit * 0.85);
  if (q >= 5) return roundMoney(unit * 0.90);
  return unit;
}

function resolveOrderClient(db, payload, actor) {
  if (payload.avulso) return ensureWalkInClient(db);
  if (payload.cliente_id) {
    const row = db.prepare('SELECT * FROM clientes WHERE id = ? AND ativo = 1').get(Number(payload.cliente_id));
    if (!row) throw new ValidationError('Cliente informado nao encontrado.');
    return row;
  }
  const phone = payload.cliente_telefone || payload.telefone || '';
  if (phone) {
    const found = findClientByPhone(db, phone);
    if (found.client) return found.client;
    if (payload.cliente_nome) {
      return createClient(db, { nome: payload.cliente_nome, telefone: phone }, actor);
    }
  }
  throw new ValidationError('Informe o cliente (ou marque Atendimento Avulso).');
}

function computeServiceUnitBomCost(db, itemId, tipo, comboId) {
  if (tipo === 'PRODUTO' && itemId) {
    const row = db.prepare('SELECT custo_medio_ponderado FROM catalogo_itens WHERE id = ?').get(Number(itemId));
    return roundMoney(row?.custo_medio_ponderado || 0);
  }
  if ((tipo === 'SERVICO' || tipo === 'LOTE') && itemId) {
    const row = db.prepare(
      `SELECT COALESCE(SUM(b.quantidade_consumida * c.custo_medio_ponderado), 0) AS bom_cost
       FROM ficha_tecnica_bom b
       JOIN catalogo_itens c ON c.id = b.insumo_id
       WHERE b.servico_id = ? AND b.ativo = 1`
    ).get(Number(itemId));
    return roundMoney(row?.bom_cost || 0);
  }
  if (tipo === 'COMBO' && comboId) {
    const children = db.prepare(
      `SELECT ci.item_id, ci.quantidade, c.tipo
       FROM combos_itens ci
       JOIN catalogo_itens c ON c.id = ci.item_id
       WHERE ci.combo_id = ?`
    ).all(Number(comboId));
    let total = 0;
    for (const ch of children) {
      total = roundMoney(total + computeServiceUnitBomCost(db, ch.item_id, ch.tipo, null) * Number(ch.quantidade || 1));
    }
    return total;
  }
  return 0;
}

function buildLineSnapshots(db, rawItems, fallbackDomain, applyProgressive = false) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new ValidationError('Adicione ao menos um servico, produto ou combo na OS.');
  }
  const lines = [];
  for (const raw of rawItems) {
    const qty = Math.max(0.01, Number(raw.quantidade || 1));
    let itemId = raw.item_id ? Number(raw.item_id) : null;
    let comboId = raw.combo_id ? Number(raw.combo_id) : null;
    let tipo = String(raw.tipo || 'SERVICO').toUpperCase();
    let dominio = String(raw.dominio || fallbackDomain || 'OPTICA').toUpperCase();
    let descricao = String(raw.descricao || '').trim();
    let baseUnit = raw.valor_unitario !== undefined ? roundMoney(raw.valor_unitario) : null;

    if (comboId) {
      const combo = db.prepare('SELECT * FROM combos WHERE id = ? AND ativo = 1').get(comboId);
      if (!combo) throw new ValidationError('Combo nao encontrado.');
      tipo = 'COMBO';
      dominio = combo.dominio === 'AMBOS' ? fallbackDomain : combo.dominio;
      descricao = descricao || combo.nome;
      if (baseUnit === null) baseUnit = roundMoney(combo.preco_combo);
    } else if (itemId) {
      const cat = db.prepare('SELECT * FROM catalogo_itens WHERE id = ? AND ativo = 1').get(itemId);
      if (!cat) throw new ValidationError('Item de catalogo nao encontrado.');
      tipo = raw.tipo === 'LOTE' ? 'LOTE' : cat.tipo;
      dominio = cat.dominio === 'AMBOS' ? fallbackDomain : cat.dominio;
      descricao = descricao || cat.nome_tecnico;
      if (baseUnit === null) baseUnit = roundMoney(cat.preco_venda);
    } else {
      if (!descricao) throw new ValidationError('Descricao do item obrigatoria.');
      if (baseUnit === null) baseUnit = 0;
    }

    const finalUnit = applyProgressive
      ? computeProgressiveUnitPrice(baseUnit, qty, tipo, dominio)
      : Math.max(0, roundMoney(baseUnit));
    const total = roundMoney(finalUnit * qty);
    const custoSnap = computeServiceUnitBomCost(db, itemId, tipo, comboId);

    lines.push({
      item_id: itemId,
      combo_id: comboId,
      descricao: descricao.slice(0, 140),
      tipo: ['SERVICO', 'PRODUTO', 'COMBO', 'LOTE'].includes(tipo) ? tipo : 'SERVICO',
      dominio: ['OPTICA', 'CUTELARIA', 'AMBOS'].includes(dominio) ? dominio : 'OPTICA',
      quantidade: qty,
      valor_unitario: finalUnit,
      valor_total: total,
      custo_unitario_snapshot: custoSnap,
      identificacao_peca: String(raw.identificacao_peca || '').trim().slice(0, 80)
    });
  }
  return lines;
}

function computeTotals(lines, payload = {}) {
  const subtotal = roundMoney(lines.reduce((acc, l) => acc + l.valor_total, 0));
  const taxaEntrega = payload.coleta_entrega ? Math.max(0, roundMoney(payload.taxa_entrega || 0)) : 0;
  const ehCortesia = payload.eh_cortesia ? 1 : 0;
  const descTipo = payload.desconto_tipo === 'PERCENTUAL' ? 'PERCENTUAL' : 'VALOR';
  const descInput = roundMoney(payload.desconto_valor || 0);

  let descAplicado = descTipo === 'PERCENTUAL'
    ? roundMoney(subtotal * (Math.min(100, Math.max(0, descInput)) / 100))
    : Math.min(subtotal, Math.max(0, descInput));

  const valorTotal = ehCortesia === 1 ? 0 : roundMoney(Math.max(0, subtotal - descAplicado) + taxaEntrega);
  return { subtotal, taxaEntrega, ehCortesia, descTipo, descInput, valorTotal };
}

function getOrderById(db, idOrCode) {
  const raw = String(idOrCode || '').trim();
  const isCode = /^OS-/i.test(raw);
  const row = db.prepare(
    `SELECT o.*, c.nome AS cliente_nome, c.telefone_e164 AS cliente_telefone,
            c.observacoes_tecnicas AS cliente_observacoes_tecnicas,
            orig.codigo_os AS origem_codigo_os
     FROM ordens_servico o
     JOIN clientes c ON c.id = o.cliente_id
     LEFT JOIN ordens_servico orig ON orig.id = o.os_origem_garantia_id
     WHERE ${isCode ? 'upper(o.codigo_os) = upper(?)' : 'o.id = ?'} AND o.ativo = 1`
  ).get(isCode ? raw : Number(raw));

  if (!row) {
    const err = new Error('Ordem de servico nao encontrada.');
    err.statusCode = 404;
    throw err;
  }

  const itens = db.prepare('SELECT * FROM os_itens WHERE os_id = ? AND ativo = 1 ORDER BY id ASC').all(row.id);
  const fotos = db.prepare('SELECT id, os_id, momento, caminho_arquivo, tamanho_bytes, criado_em FROM os_fotos WHERE os_id = ? AND ativo = 1 ORDER BY id ASC')
    .all(row.id)
    .map((f) => ({ ...f, url: `/media/${f.caminho_arquivo}` }));

  return {
    ...row,
    estagio_operacional: row.eh_orcamento === 1 ? 'ORCAMENTO' : row.status,
    locais_avaria: parseJsonSafe(row.locais_avaria_json, []),
    estado_lentes: parseJsonSafe(row.estado_lentes_json, []),
    itens,
    fotos
  };
}

const SORT_MAP = {
  antigas: 'o.criado_em ASC, o.id ASC',
  maior_valor: 'o.valor_total DESC, o.id DESC',
  menor_valor: 'o.valor_total ASC, o.id DESC',
  cliente_az: 'LOWER(c.nome) ASC, o.id DESC',
  status: 'o.status ASC, o.id DESC'
};

function buildOrdersQuery(db, filters = {}) {
  const { operation_mode, regra_72h_ativa } = getPublicSettings(db);
  const allowedDomains = getDomainFilterForMode(operation_mode).filter((d) => d !== 'AMBOS');
  const scope = String(filters.scope || 'ativa').toLowerCase();
  const clauses = ['o.ativo = 1'];
  const params = [];

  if (filters.dominio && ['OPTICA', 'CUTELARIA'].includes(String(filters.dominio).toUpperCase())) {
    clauses.push('o.dominio = ?');
    params.push(String(filters.dominio).toUpperCase());
  } else if (allowedDomains.length === 1) {
    clauses.push('o.dominio = ?');
    params.push(allowedDomains[0]);
  }

  if (scope === 'orcamentos') clauses.push("o.eh_orcamento = 1 AND o.status != 'CANCELADA'");
  else if (scope === 'aguardando') clauses.push("o.status = 'AGUARDANDO_PECA'");
  else if (scope === 'historico') clauses.push("o.status IN ('ENTREGUE', 'CANCELADA')");
  else if (scope === 'ativa') {
    clauses.push(regra_72h_ativa
      ? "(o.eh_orcamento = 0 AND (o.status IN ('FILA', 'BANCADA', 'PRONTO') OR (o.status = 'ENTREGUE' AND julianday('now', 'localtime') - julianday(COALESCE(o.entregue_em, o.criado_em)) <= 3)))"
      : "o.eh_orcamento = 0 AND o.status IN ('FILA', 'BANCADA', 'PRONTO')");
  }

  if (filters.status) {
    clauses.push('o.status = ?');
    params.push(String(filters.status).toUpperCase());
  }
  const dateCol = scope === 'historico' ? 'date(COALESCE(o.entregue_em, o.criado_em))' : 'date(o.criado_em)';
  if (filters.date_from && /^\d{4}-\d{2}-\d{2}$/.test(String(filters.date_from).trim())) {
    clauses.push(`${dateCol} >= ?`);
    params.push(String(filters.date_from).trim());
  }
  if (filters.date_to && /^\d{4}-\d{2}-\d{2}$/.test(String(filters.date_to).trim())) {
    clauses.push(`${dateCol} <= ?`);
    params.push(String(filters.date_to).trim());
  }

  const search = String(filters.search || '').trim();
  if (search) {
    const like = `%${search.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()}%`;
    clauses.push("(unaccent(o.codigo_os) LIKE ? OR unaccent(c.nome) LIKE ? OR c.telefone_e164 LIKE ? OR unaccent(COALESCE(o.marca_modelo, '')) LIKE ?)");
    params.push(like, like, `%${search.replace(/\D/g, '') || search}%`, like);
  }

  const orderBy = SORT_MAP[filters.sort] || (scope === 'historico' ? 'COALESCE(o.entregue_em, o.criado_em) DESC, o.id DESC' : 'o.eh_garantia DESC, o.id DESC');
  return { whereSql: clauses.join(' AND '), params, orderBy };
}

function listOrdersPaginated(db, filters = {}) {
  const { whereSql, params, orderBy } = buildOrdersQuery(db, filters);
  const pageSize = Math.max(1, Math.min(150, Number(filters.pageSize || filters.limit || 60)));
  const reqPage = Math.max(1, Number(filters.page || 1));

  const total = Number(db.prepare(`SELECT COUNT(*) AS cnt FROM ordens_servico o JOIN clientes c ON c.id = o.cliente_id WHERE ${whereSql}`).get(...params)?.cnt || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(reqPage, totalPages);
  const offset = (page - 1) * pageSize;

  const rows = db.prepare(
    `SELECT o.*, c.nome AS cliente_nome, c.telefone_e164 AS cliente_telefone,
            (SELECT COUNT(*) FROM os_fotos f WHERE f.os_id = o.id AND f.ativo = 1) AS total_fotos
     FROM ordens_servico o
     JOIN clientes c ON c.id = o.cliente_id
     WHERE ${whereSql}
     ORDER BY ${orderBy}
     LIMIT ? OFFSET ?`
  ).all(...params, pageSize, offset);

  const itemsStmt = db.prepare('SELECT id, descricao, tipo, quantidade, valor_total, identificacao_peca FROM os_itens WHERE os_id = ? AND ativo = 1');
  const orders = rows.map((r) => ({
    ...r,
    estagio_operacional: r.eh_orcamento === 1 ? 'ORCAMENTO' : r.status,
    locais_avaria: parseJsonSafe(r.locais_avaria_json, []),
    estado_lentes: parseJsonSafe(r.estado_lentes_json, []),
    itens: itemsStmt.all(r.id)
  }));
  return { orders, total, page, pageSize, totalPages };
}

function listOrders(db, filters = {}) {
  return listOrdersPaginated(db, filters).orders;
}

function createOrder(db, payload = {}, actor = {}) {
  const settings = getPublicSettings(db);
  const defaultDom = settings.operation_mode === 'CUTLERY_ONLY' ? 'CUTELARIA' : 'OPTICA';
  const dominio = ['OPTICA', 'CUTELARIA'].includes(String(payload.dominio || '').toUpperCase())
    ? String(payload.dominio).toUpperCase()
    : defaultDom;
  const modoAbertura = ['EXPRESS', 'COMPLETO', 'LOTE'].includes(String(payload.modo_abertura || '').toUpperCase())
    ? String(payload.modo_abertura).toUpperCase()
    : 'EXPRESS';
  const ehOrcamento = payload.eh_orcamento ? 1 : 0;

  let stockAlerts = [];
  const orderId = db.transaction(() => {
    const client = resolveOrderClient(db, payload, actor);
    const lines = buildLineSnapshots(db, payload.itens, dominio, modoAbertura === 'LOTE');
    const totals = computeTotals(lines, payload);
    const codigoOs = previewNextOsCode(db);

    const material = String(payload.material_peca || '').trim().slice(0, 80);
    const locais = Array.isArray(payload.locais_avaria) ? payload.locais_avaria.map((v) => String(v).trim()).filter(Boolean) : [];
    const estadoLentes = Array.isArray(payload.estado_lentes) ? payload.estado_lentes.map((v) => String(v).trim()).filter(Boolean) : [];

    if (material) learnAttribute(db, { categoria: 'MATERIAL', dominio, valor: material });
    for (const loc of locais) learnAttribute(db, { categoria: 'LOCAL_AVARIA', dominio, valor: loc });
    for (const est of estadoLentes) learnAttribute(db, { categoria: 'ESTADO_LENTE', dominio: 'OPTICA', valor: est });

    let rawPayments = [];
    if (ehOrcamento === 0 && totals.ehCortesia === 0) {
      if (Array.isArray(payload.pagamentos) && payload.pagamentos.length > 0) {
        rawPayments = payload.pagamentos;
      } else if (payload.quitar_total_meio) {
        rawPayments = [{ meio_pagamento: payload.quitar_total_meio, valor: totals.valorTotal }];
      }
    }

    let remaining = totals.ehCortesia === 1 ? 0 : totals.valorTotal;
    const appliedPayments = [];
    for (const p of rawPayments) {
      if (remaining <= 0) break;
      const rawVal = Math.max(0, roundMoney(p.valor || 0));
      const applied = Math.min(remaining, rawVal);
      if (applied > 0) {
        appliedPayments.push({ ...p, valor: applied });
        remaining = roundMoney(remaining - applied);
      }
    }
    const valorPago = roundMoney(appliedPayments.reduce((acc, p) => acc + p.valor, 0));
    const saldoDevedor = totals.ehCortesia === 1 ? 0 : roundMoney(Math.max(0, totals.valorTotal - valorPago));

    const enviarBancada = Boolean(payload.enviar_direto_bancada) && ehOrcamento === 0;
    const status = enviarBancada ? 'BANCADA' : 'FILA';
    const nowSql = db.prepare("SELECT datetime('now', 'localtime') AS ts").get().ts;
    const tipoLente = ['MULTIFOCAL', 'VISAO_SIMPLES', 'SOLAR', 'SEM_LENTE', 'N/A'].includes(payload.tipo_lente) ? payload.tipo_lente : 'N/A';

    const info = db.prepare(
      `INSERT INTO ordens_servico (
        codigo_os, cliente_id, parceiro_id, operador_criacao_id, operador_bancada_id,
        dominio, modo_abertura, status, prioridade_sla, prazo_prometido_em,
        marca_modelo, material_peca, medida_aro_ponte_haste, locais_avaria_json,
        tipo_lente, estado_lentes_json, observacoes, localizador_fisico,
        eh_orcamento, coleta_entrega, taxa_entrega, bairro_entrega,
        alerta_fim_vida_lamina, eh_cortesia, subtotal, desconto_valor, desconto_tipo,
        valor_total, valor_pago, saldo_devedor, iniciado_bancada_em
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ROUND(?, 2), ?, ?, ?, ROUND(?, 2), ROUND(?, 2), ?, ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ?
      )`
    ).run(
      codigoOs, client.id, payload.parceiro_id ? Number(payload.parceiro_id) : null,
      actor.id || null, enviarBancada ? (actor.id || null) : null,
      dominio, modoAbertura, status,
      ['PADRAO', 'URGENTE', 'AGENDADO'].includes(payload.prioridade_sla) ? payload.prioridade_sla : 'PADRAO',
      payload.prazo_prometido_em || null,
      String(payload.marca_modelo || '').trim().slice(0, 100) || null,
      material || null,
      String(payload.medida_aro_ponte_haste || '').trim().slice(0, 40),
      JSON.stringify(locais),
      tipoLente,
      JSON.stringify(estadoLentes),
      String(payload.observacoes || '').trim().slice(0, 500) || null,
      String(payload.localizador_fisico || '').trim().slice(0, 40),
      ehOrcamento,
      payload.coleta_entrega ? 1 : 0,
      totals.taxaEntrega,
      String(payload.bairro_entrega || '').trim().slice(0, 80),
      payload.alerta_fim_vida_lamina ? 1 : 0,
      totals.ehCortesia,
      totals.subtotal, totals.descInput, totals.descTipo,
      totals.valorTotal, valorPago, saldoDevedor,
      enviarBancada ? nowSql : null
    );

    const newOsId = Number(info.lastInsertRowid);
    const insItem = db.prepare(
      `INSERT INTO os_itens (
        os_id, item_id, combo_id, descricao, tipo, dominio,
        quantidade, valor_unitario, valor_total, custo_unitario_snapshot, identificacao_peca
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ?)`
    );
    const bumpFreq = db.prepare('UPDATE catalogo_itens SET frequencia_uso = frequencia_uso + 1 WHERE id = ?');
    for (const l of lines) {
      insItem.run(newOsId, l.item_id, l.combo_id, l.descricao, l.tipo, l.dominio, l.quantidade, l.valor_unitario, l.valor_total, l.custo_unitario_snapshot, l.identificacao_peca);
      if (l.item_id) bumpFreq.run(l.item_id);
    }

    if (valorPago > 0 && appliedPayments.length > 0 && totals.ehCortesia === 0) {
      recordOrderPayments(db, {
        osId: newOsId, codigoOs, dominio, payments: appliedPayments,
        paCount: 1, serviceUnitsCount: Math.round(lines.reduce((a, l) => a + l.quantidade, 0)),
        taxaEntrega: totals.taxaEntrega, actor
      });
    }

    if (enviarBancada) {
      const bomRes = deductOrderBomAndProducts(db, newOsId, actor);
      stockAlerts = bomRes.stockAlerts || [];
    }

    refreshClientTotals(db, client.id);

    logAudit(db, {
      operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
      modulo: 'OS', acao: ehOrcamento ? 'CRIAR_ORCAMENTO' : 'CRIAR_OS',
      entidade: 'ordens_servico', entidadeId: newOsId,
      resumo: `${codigoOs} criada (${modoAbertura}, ${dominio}, R$ ${totals.valorTotal.toFixed(2)})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
    return newOsId;
  })();

  return { order: getOrderById(db, orderId), stockAlerts };
}

function createQuickBatchOrders(db, payload = {}, actor = {}) {
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  if (rows.length === 0) throw new ValidationError('Informe ao menos uma linha no Lote Rapido.');
  const meioPadrao = String(payload.meio_pagamento || 'PIX').toUpperCase();
  const createdOrders = [];
  const allAlerts = [];

  db.transaction(() => {
    for (const row of rows) {
      const meioLinha = row.meio_pagamento || meioPadrao;
      const hasCustomPagamentos = Array.isArray(row.pagamentos) && row.pagamentos.length > 0;
      const hasValorPago = row.valor_pago !== undefined && row.valor_pago !== null && row.valor_pago !== '';
      const createPayload = {
        avulso: !row.cliente_id && !row.cliente_telefone,
        cliente_id: row.cliente_id,
        cliente_telefone: row.cliente_telefone,
        cliente_nome: row.cliente_nome,
        dominio: row.dominio || payload.dominio || 'OPTICA',
        modo_abertura: 'LOTE',
        enviar_direto_bancada: true,
        itens: row.itens || [{ item_id: row.item_id, descricao: row.descricao, quantidade: row.quantidade || 1, valor_unitario: row.valor_unitario }]
      };
      if (hasCustomPagamentos) {
        createPayload.pagamentos = row.pagamentos;
      } else if (hasValorPago) {
        createPayload.pagamentos = [{ meio_pagamento: meioLinha, valor: roundMoney(row.valor_pago) }];
      } else {
        createPayload.quitar_total_meio = meioLinha;
      }
      const single = createOrder(db, createPayload, actor);
      db.prepare("UPDATE ordens_servico SET status = 'ENTREGUE', pronto_em = datetime('now', 'localtime'), entregue_em = datetime('now', 'localtime') WHERE id = ?")
        .run(single.order.id);
      refreshClientTotals(db, single.order.cliente_id);
      createdOrders.push(getOrderById(db, single.order.id));
      allAlerts.push(...(single.stockAlerts || []));
    }
  })();

  return { orders: createdOrders, count: createdOrders.length, stockAlerts: allAlerts };
}

function amendOrder(db, osId, payload = {}, actor = {}) {
  const current = getOrderById(db, osId);
  const isReady = current.status === 'PRONTO';
  if (!['FILA', 'BANCADA', 'AGUARDANDO_PECA', 'PRONTO'].includes(current.status)) {
    throw new ValidationError('Apenas OS em Fila, Bancada, Aguardando Peca ou Pronto pode ser editada.');
  }
  if (isReady && payload.itens) {
    throw new ValidationError('Em OS Pronta, altere apenas descontos, cortesia ou observacoes.');
  }

  let stockAlerts = [];
  db.transaction(() => {
    const nextLines = payload.itens ? buildLineSnapshots(db, payload.itens, current.dominio, false) : current.itens;
    const mergedPayload = { ...current, ...payload };
    const totals = computeTotals(nextLines, mergedPayload);

    if (totals.valorTotal + 0.009 < roundMoney(current.valor_pago)) {
      throw new ValidationError('Novo valor total nao pode ser menor que o valor ja pago. Registre estorno no caixa primeiro.');
    }

    const saldoDevedor = roundMoney(Math.max(0, totals.valorTotal - roundMoney(current.valor_pago)));
    const shouldRecomputeBom = Boolean(payload.itens) && current.bom_baixado === 1;
    if (shouldRecomputeBom) reverseOrderBomAndProducts(db, current.id, current.codigo_os, 'Edicao de OS', actor);

    if (payload.itens) {
      db.prepare('UPDATE os_itens SET ativo = 0 WHERE os_id = ?').run(current.id);
      const ins = db.prepare(
        `INSERT INTO os_itens (os_id, item_id, combo_id, descricao, tipo, dominio, quantidade, valor_unitario, valor_total, custo_unitario_snapshot, identificacao_peca)
         VALUES (?, ?, ?, ?, ?, ?, ?, ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ?)`
      );
      for (const l of nextLines) {
        ins.run(current.id, l.item_id, l.combo_id, l.descricao, l.tipo, l.dominio, l.quantidade, l.valor_unitario, l.valor_total, l.custo_unitario_snapshot, l.identificacao_peca || '');
      }
    }

    const nextMaterial = payload.material_peca !== undefined ? String(payload.material_peca || '').trim().slice(0, 80) || null : current.material_peca;
    if (payload.material_peca !== undefined && nextMaterial) {
      learnAttribute(db, { categoria: 'MATERIAL', dominio: current.dominio, valor: nextMaterial });
    }

    db.prepare(
      `UPDATE ordens_servico
       SET marca_modelo = ?, material_peca = ?, medida_aro_ponte_haste = ?, localizador_fisico = ?,
           observacoes = ?, subtotal = ROUND(?, 2), desconto_valor = ROUND(?, 2), desconto_tipo = ?,
           eh_cortesia = ?, taxa_entrega = ROUND(?, 2), valor_total = ROUND(?, 2), saldo_devedor = ROUND(?, 2)
       WHERE id = ?`
    ).run(
      payload.marca_modelo !== undefined ? String(payload.marca_modelo || '').trim() || null : current.marca_modelo,
      nextMaterial,
      payload.medida_aro_ponte_haste !== undefined ? String(payload.medida_aro_ponte_haste || '').trim() : current.medida_aro_ponte_haste,
      payload.localizador_fisico !== undefined ? String(payload.localizador_fisico || '').trim() : current.localizador_fisico,
      payload.observacoes !== undefined ? String(payload.observacoes || '').trim() || null : current.observacoes,
      totals.subtotal, totals.descInput, totals.descTipo, totals.ehCortesia, totals.taxaEntrega, totals.valorTotal, saldoDevedor,
      current.id
    );

    if (shouldRecomputeBom) {
      stockAlerts = deductOrderBomAndProducts(db, current.id, actor).stockAlerts || [];
    }
    logAudit(db, {
      operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
      modulo: 'OS', acao: 'EDITAR_OS', entidade: 'ordens_servico', entidadeId: current.id,
      resumo: `${current.codigo_os} editada (novo total R$ ${totals.valorTotal.toFixed(2)})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return { order: getOrderById(db, current.id), stockAlerts };
}

function createReworkOrder(db, sourceOsId, payload = {}, actor = {}) {
  const source = getOrderById(db, sourceOsId);
  const causa = String(payload.causa_raiz_retrabalho || '').trim();
  if (causa.length < 3) throw new ValidationError('Informe a causa raiz do retrabalho/garantia (min. 3 caracteres).');

  let stockAlerts = [];
  const newId = db.transaction(() => {
    const codigoOs = previewNextOsCode(db);
    const nowSql = db.prepare("SELECT datetime('now', 'localtime') AS ts").get().ts;
    const info = db.prepare(
      `INSERT INTO ordens_servico (
        codigo_os, cliente_id, operador_criacao_id, operador_bancada_id,
        dominio, modo_abertura, status, prioridade_sla, marca_modelo, material_peca,
        medida_aro_ponte_haste, locais_avaria_json, tipo_lente, estado_lentes_json,
        observacoes, eh_garantia, os_origem_garantia_id, causa_raiz_retrabalho,
        valor_total, valor_pago, saldo_devedor, iniciado_bancada_em
      ) VALUES (?, ?, ?, ?, ?, 'COMPLETO', 'BANCADA', 'URGENTE', ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0.00, 0.00, 0.00, ?)`
    ).run(
      codigoOs, source.cliente_id, actor.id || null, actor.id || null,
      source.dominio, source.marca_modelo, source.material_peca, source.medida_aro_ponte_haste || '',
      source.locais_avaria_json, source.tipo_lente, source.estado_lentes_json,
      `Retorno em garantia da ${source.codigo_os}: ${causa}`,
      source.id, causa.slice(0, 120), nowSql
    );
    const reworkId = Number(info.lastInsertRowid);
    const ins = db.prepare(
      `INSERT INTO os_itens (os_id, item_id, combo_id, descricao, tipo, dominio, quantidade, valor_unitario, valor_total, custo_unitario_snapshot)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0.00, 0.00, ROUND(?, 2))`
    );
    for (const it of source.itens) {
      ins.run(reworkId, it.item_id, it.combo_id, `[Garantia] ${it.descricao}`.slice(0, 140), it.tipo, it.dominio, it.quantidade, it.custo_unitario_snapshot);
    }

    const bomRes = deductOrderBomAndProducts(db, reworkId, actor);
    stockAlerts = bomRes.stockAlerts || [];
    const naoQualidade = roundMoney(bomRes.totalBomCost || source.itens.reduce((a, i) => a + roundMoney(i.custo_unitario_snapshot * i.quantidade), 0));
    db.prepare('UPDATE ordens_servico SET custo_nao_qualidade = ROUND(?, 2) WHERE id = ?').run(naoQualidade, reworkId);

    logAudit(db, {
      operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
      modulo: 'OS', acao: 'ABRIR_RETRABALHO', entidade: 'ordens_servico', entidadeId: reworkId,
      resumo: `${codigoOs} aberta em garantia da ${source.codigo_os} (Causa: ${causa})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
    return reworkId;
  })();

  return { order: getOrderById(db, newId), stockAlerts };
}

module.exports = {
  previewNextOsCode,
  computeTotals,
  getOrderById,
  listOrders,
  listOrdersPaginated,
  createOrder,
  createQuickBatchOrders,
  amendOrder,
  createReworkOrder
};
