'use strict';

const { roundMoney } = require('../utils/money');
const { normalizePhoneE164, formatPhoneBr, isLandlineBr, normalizeCep, normalizeCpfCnpj } = require('../utils/phone');
const { logAudit } = require('./audit-service');
const { ValidationError } = require('./settings-service');

const WALKIN_PHONE = '+5500000000000';

function parseJsonSafe(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch (_err) {
    return fallback;
  }
}

function enrichClientRow(row) {
  if (!row) return null;
  const phone = row.telefone_e164 || '';
  return {
    ...row,
    telefone_formatado: formatPhoneBr(phone),
    is_landline: isLandlineBr(phone),
    flags_comportamento: parseJsonSafe(row.flags_comportamento_json, []),
    ltv_acumulado: roundMoney(row.ltv_acumulado || 0),
    score_efetivo: Number(row.score_manual || row.score_automatico || 3)
  };
}

function ensureWalkInClient(db) {
  const existing = db.prepare('SELECT * FROM clientes WHERE telefone_e164 = ?').get(WALKIN_PHONE);
  if (existing) {
    if (existing.ativo === 0) {
      db.prepare('UPDATE clientes SET ativo = 1 WHERE id = ?').run(existing.id);
      existing.ativo = 1;
    }
    return enrichClientRow(existing);
  }
  const info = db.prepare(
    `INSERT INTO clientes (nome, telefone_e164, apelido_referencia, observacoes_tecnicas)
     VALUES ('Cliente Balcao (Avulso)', ?, 'AVULSO', 'Cliente padrao para vendas rapidas sem cadastro')`
  ).run(WALKIN_PHONE);
  return enrichClientRow(db.prepare('SELECT * FROM clientes WHERE id = ?').get(Number(info.lastInsertRowid)));
}

function checkClientWarrantyAlert(db, clientId) {
  if (!clientId) return [];
  const rows = db.prepare(
    `SELECT o.id, o.codigo_os, o.dominio, o.marca_modelo, o.entregue_em,
            COALESCE(MAX(c.garantia_dias), 90) AS max_garantia_dias
     FROM ordens_servico o
     LEFT JOIN os_itens oi ON oi.os_id = o.id AND oi.ativo = 1
     LEFT JOIN catalogo_itens c ON c.id = oi.item_id
     WHERE o.cliente_id = ?
       AND o.ativo = 1
       AND o.status = 'ENTREGUE'
       AND o.entregue_em IS NOT NULL
     GROUP BY o.id
     HAVING julianday('now', 'localtime') - julianday(o.entregue_em) <= max_garantia_dias
     ORDER BY o.entregue_em DESC
     LIMIT 5`
  ).all(Number(clientId));

  return rows.map((r) => ({
    os_id: r.id,
    codigo_os: r.codigo_os,
    dominio: r.dominio,
    marca_modelo: r.marca_modelo || '',
    entregue_em: r.entregue_em,
    garantia_dias: Number(r.max_garantia_dias || 90)
  }));
}

function listClients(db, filters = {}) {
  const limit = Math.max(1, Math.min(200, Number(filters.limit || 60)));
  const search = String(filters.search || '').trim();
  const letter = String(filters.letter || '').trim().toUpperCase();

  const clauses = ['ativo = 1', 'telefone_e164 != ?'];
  const params = [WALKIN_PHONE];

  if (search) {
    const cleanLike = `%${search.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()}%`;
    const digits = search.replace(/\D/g, '');
    if (digits) {
      clauses.push(`(unaccent(nome) LIKE ? OR telefone_e164 LIKE ? OR unaccent(COALESCE(apelido_referencia, '')) LIKE ? OR COALESCE(cpf_cnpj, '') LIKE ?)`);
      params.push(cleanLike, `%${digits}%`, cleanLike, `%${digits}%`);
    } else {
      clauses.push(`(unaccent(nome) LIKE ? OR unaccent(COALESCE(apelido_referencia, '')) LIKE ? OR unaccent(COALESCE(observacoes_tecnicas, '')) LIKE ?)`);
      params.push(cleanLike, cleanLike, cleanLike);
    }
  }

  if (letter && /^[A-Z]$/.test(letter)) {
    clauses.push('upper(unaccent(substr(nome, 1, 1))) = ?');
    params.push(letter.toLowerCase());
  }

  params.push(limit);
  const rows = db.prepare(
    `SELECT * FROM clientes
     WHERE ${clauses.join(' AND ')}
     ORDER BY nome COLLATE NOCASE ASC
     LIMIT ?`
  ).all(...params);

  return rows.map(enrichClientRow);
}

function findClientByPhone(db, rawPhone) {
  const input = String(rawPhone || '').trim();
  if (!input) return { client: null, active_warranties: [] };

  let row = null;
  try {
    const e164 = normalizePhoneE164(input);
    row = db.prepare('SELECT * FROM clientes WHERE telefone_e164 = ? AND ativo = 1').get(e164);
  } catch (_err) {
    const digits = input.replace(/\D/g, '');
    if (digits.length >= 8) {
      row = db.prepare('SELECT * FROM clientes WHERE telefone_e164 LIKE ? AND ativo = 1 LIMIT 1').get(`%${digits.slice(-8)}`);
    }
  }

  if (!row || row.telefone_e164 === WALKIN_PHONE) {
    return { client: null, active_warranties: [] };
  }
  return {
    client: enrichClientRow(row),
    active_warranties: checkClientWarrantyAlert(db, row.id)
  };
}

function getClientDossier(db, clientId) {
  const row = db.prepare('SELECT * FROM clientes WHERE id = ? AND ativo = 1').get(Number(clientId));
  if (!row) {
    const err = new Error('Cliente nao encontrado.');
    err.statusCode = 404;
    throw err;
  }

  const client = enrichClientRow(row);
  const orders = db.prepare(
    `SELECT o.*,
            (SELECT COUNT(*) FROM os_fotos f WHERE f.os_id = o.id AND f.ativo = 1) AS total_fotos
     FROM ordens_servico o
     WHERE o.cliente_id = ? AND o.ativo = 1
     ORDER BY o.id DESC
     LIMIT 50`
  ).all(client.id);

  const itemsStmt = db.prepare('SELECT id, descricao, tipo, quantidade, valor_total FROM os_itens WHERE os_id = ? AND ativo = 1');
  const enrichedOrders = orders.map((o) => ({
    ...o,
    itens: itemsStmt.all(o.id),
    locais_avaria: parseJsonSafe(o.locais_avaria_json, []),
    estado_lentes: parseJsonSafe(o.estado_lentes_json, [])
  }));

  const topServices = db.prepare(
    `SELECT oi.descricao, COUNT(*) AS vezes, ROUND(SUM(oi.valor_total), 2) AS total_gasto
     FROM os_itens oi
     JOIN ordens_servico o ON o.id = oi.os_id
     WHERE o.cliente_id = ? AND o.ativo = 1 AND o.status != 'CANCELADA' AND oi.ativo = 1
     GROUP BY oi.descricao
     ORDER BY vezes DESC, total_gasto DESC
     LIMIT 3`
  ).all(client.id);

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
    active_warranties: checkClientWarrantyAlert(db, client.id),
    top_services: topServices,
    orders: enrichedOrders,
    historico_legado: historicoLegado
  };
}

function createClient(db, payload = {}, actor = {}) {
  const nome = String(payload.nome || '').trim();
  if (nome.length < 2) throw new ValidationError('Nome do cliente e obrigatorio.');

  const telefoneE164 = normalizePhoneE164(payload.telefone || payload.telefone_e164);
  const existing = db.prepare('SELECT id, ativo FROM clientes WHERE telefone_e164 = ?').get(telefoneE164);
  if (existing) {
    const err = new Error('Ja existe um cliente cadastrado com este telefone/WhatsApp.');
    err.statusCode = 409;
    err.code = 'TELEFONE_DUPLICADO';
    err.client_id = existing.id;
    throw err;
  }

  const cep = normalizeCep(payload.cep);
  const cpfCnpj = normalizeCpfCnpj(payload.cpf_cnpj);

  const created = db.transaction(() => {
    const info = db.prepare(
      `INSERT INTO clientes (
        nome, telefone_e164, apelido_referencia, cpf_cnpj, data_nascimento,
        cep, logradouro, numero, complemento, bairro, cidade, uf, observacoes_tecnicas
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      nome.slice(0, 120),
      telefoneE164,
      String(payload.apelido_referencia || '').trim().slice(0, 80) || null,
      cpfCnpj || null,
      String(payload.data_nascimento || '').trim().slice(0, 10) || null,
      cep || null,
      String(payload.logradouro || '').trim().slice(0, 140) || null,
      String(payload.numero || '').trim().slice(0, 20) || null,
      String(payload.complemento || '').trim().slice(0, 80) || null,
      String(payload.bairro || '').trim().slice(0, 80) || null,
      String(payload.cidade || '').trim().slice(0, 80) || null,
      String(payload.uf || '').trim().toUpperCase().slice(0, 2) || null,
      String(payload.observacoes_tecnicas || '').trim().slice(0, 500) || null
    );
    const id = Number(info.lastInsertRowid);
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CLIENTES',
      acao: 'CRIAR_CLIENTE',
      entidade: 'clientes',
      entidadeId: id,
      resumo: `Cliente cadastrado: ${nome} (${telefoneE164})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
    return enrichClientRow(db.prepare('SELECT * FROM clientes WHERE id = ?').get(id));
  })();

  return created;
}

function updateClient(db, id, payload = {}, actor = {}) {
  const clientId = Number(id);
  const current = db.prepare('SELECT * FROM clientes WHERE id = ? AND ativo = 1').get(clientId);
  if (!current) {
    const err = new Error('Cliente nao encontrado.');
    err.statusCode = 404;
    throw err;
  }

  const nextNome = payload.nome !== undefined ? String(payload.nome).trim() : current.nome;
  if (nextNome.length < 2) throw new ValidationError('Nome do cliente invalido.');

  const nextPhone = (payload.telefone !== undefined || payload.telefone_e164 !== undefined)
    ? normalizePhoneE164(payload.telefone ?? payload.telefone_e164)
    : current.telefone_e164;

  if (nextPhone !== current.telefone_e164) {
    const dup = db.prepare('SELECT id FROM clientes WHERE telefone_e164 = ? AND id != ?').get(nextPhone, clientId);
    if (dup) {
      const err = new Error('Telefone ja utilizado por outro cliente.');
      err.statusCode = 409;
      throw err;
    }
  }

  const nextCep = payload.cep !== undefined ? normalizeCep(payload.cep) : (current.cep || '');
  const nextCpf = payload.cpf_cnpj !== undefined ? normalizeCpfCnpj(payload.cpf_cnpj) : (current.cpf_cnpj || '');
  const nextManualScore = payload.score_manual !== undefined
    ? (payload.score_manual === null || payload.score_manual === '' ? null : Math.max(1, Math.min(5, Number(payload.score_manual))))
    : current.score_manual;

  db.transaction(() => {
    db.prepare(
      `UPDATE clientes
       SET nome = ?, telefone_e164 = ?, apelido_referencia = ?, cpf_cnpj = ?, data_nascimento = ?,
           cep = ?, logradouro = ?, numero = ?, complemento = ?, bairro = ?, cidade = ?, uf = ?,
           observacoes_tecnicas = ?, score_manual = ?
       WHERE id = ?`
    ).run(
      nextNome.slice(0, 120),
      nextPhone,
      payload.apelido_referencia !== undefined ? (String(payload.apelido_referencia).trim() || null) : current.apelido_referencia,
      nextCpf || null,
      payload.data_nascimento !== undefined ? (String(payload.data_nascimento).trim() || null) : current.data_nascimento,
      nextCep || null,
      payload.logradouro !== undefined ? (String(payload.logradouro).trim() || null) : current.logradouro,
      payload.numero !== undefined ? (String(payload.numero).trim() || null) : current.numero,
      payload.complemento !== undefined ? (String(payload.complemento).trim() || null) : current.complemento,
      payload.bairro !== undefined ? (String(payload.bairro).trim() || null) : current.bairro,
      payload.cidade !== undefined ? (String(payload.cidade).trim() || null) : current.cidade,
      payload.uf !== undefined ? (String(payload.uf).trim().toUpperCase().slice(0, 2) || null) : current.uf,
      payload.observacoes_tecnicas !== undefined ? (String(payload.observacoes_tecnicas).trim() || null) : current.observacoes_tecnicas,
      nextManualScore,
      clientId
    );
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CLIENTES',
      acao: 'ATUALIZAR_CLIENTE',
      entidade: 'clientes',
      entidadeId: clientId,
      resumo: `Dados do cliente ${nextNome} atualizados`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return enrichClientRow(db.prepare('SELECT * FROM clientes WHERE id = ?').get(clientId));
}

function softDeleteClient(db, id, actor = {}) {
  const clientId = Number(id);
  const current = db.prepare('SELECT id, nome FROM clientes WHERE id = ? AND ativo = 1').get(clientId);
  if (!current) {
    const err = new Error('Cliente nao encontrado.');
    err.statusCode = 404;
    throw err;
  }
  db.transaction(() => {
    db.prepare('UPDATE clientes SET ativo = 0 WHERE id = ?').run(clientId);
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CLIENTES',
      acao: 'INATIVAR_CLIENTE',
      entidade: 'clientes',
      entidadeId: clientId,
      resumo: `Cliente inativado (soft delete): ${current.nome}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();
  return { ok: true, id: clientId };
}

module.exports = {
  WALKIN_PHONE,
  ensureWalkInClient,
  checkClientWarrantyAlert,
  listClients,
  findClientByPhone,
  getClientDossier,
  createClient,
  updateClient,
  softDeleteClient
};
