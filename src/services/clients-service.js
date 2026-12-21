'use strict';

const { roundMoney } = require('../utils/money');
const { normalizePhoneE164, formatPhoneBr, isLandlineBr, normalizeCep, normalizeCpfCnpj, normalizeIsoDate } = require('../utils/phone');
const { canonicalKey, preferAccentedLabel } = require('../utils/text-canonical');
const { logAudit } = require('./audit-service');
const { ValidationError } = require('./settings-service');
const {
  listClientBadges,
  computeClientStatsMap,
  enrichClientWithBadges
} = require('./client-badges-service');
const { buildClientDossier } = require('./client-dossier-service');

function getTodayIso(db) {
  return db.prepare("SELECT date('now', 'localtime') AS d").get().d;
}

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

function listClientsPaginated(db, filters = {}) {
  const rawPageSize = Number(filters.pageSize || filters.limit || 20);
  const pageSize = Math.max(1, Math.min(200, Number.isFinite(rawPageSize) && rawPageSize > 0 ? Math.round(rawPageSize) : 20));
  const page = Math.max(1, Number.isFinite(Number(filters.page)) ? Math.round(Number(filters.page)) : 1);
  const search = String(filters.search || '').trim();
  const letter = String(filters.letter || '').trim().toUpperCase();
  const badgeFilter = String(filters.badge || '').trim().toLowerCase();
  const sort = String(filters.sort || 'recente').trim().toLowerCase();

  const clauses = ['ativo = 1', 'telefone_e164 != ?'];
  const params = [WALKIN_PHONE];

  if (search) {
    const cleanLike = `%${search.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()}%`;
    const digits = search.replace(/\D/g, '');
    if (digits) {
      clauses.push(
        `(unaccent(nome) LIKE ? OR telefone_e164 LIKE ? OR unaccent(COALESCE(apelido_referencia, '')) LIKE ? OR REPLACE(REPLACE(REPLACE(COALESCE(cpf_cnpj, ''), '.', ''), '-', ''), '/', '') LIKE ? OR EXISTS (SELECT 1 FROM clientes_telefones ct WHERE ct.cliente_id = clientes.id AND ct.ativo = 1 AND ct.telefone_e164 LIKE ?))`
      );
      params.push(cleanLike, `%${digits}%`, cleanLike, `%${digits}%`, `%${digits}%`);
    } else {
      clauses.push(`(unaccent(nome) LIKE ? OR unaccent(COALESCE(apelido_referencia, '')) LIKE ? OR unaccent(COALESCE(observacoes_tecnicas, '')) LIKE ?)`);
      params.push(cleanLike, cleanLike, cleanLike);
    }
  }

  if (letter && /^[A-Z]$/.test(letter)) {
    clauses.push('upper(unaccent(substr(nome, 1, 1))) = ?');
    params.push(letter);
  }

  const allRows = db.prepare(
    `SELECT * FROM clientes WHERE ${clauses.join(' AND ')} ORDER BY nome COLLATE NOCASE ASC`
  ).all(...params);

  const badgeDefs = listClientBadges(db, { includeInactive: false });
  const todayIso = getTodayIso(db);
  const statsMap = computeClientStatsMap(db, allRows.map((r) => r.id));

  let enriched = allRows.map((row) => enrichClientWithBadges(enrichClientRow(row), badgeDefs, statsMap.get(Number(row.id)), todayIso));

  if (badgeFilter) {
    enriched = enriched.filter((c) => (c.badges || []).some((b) => String(b.codigo).toLowerCase() === badgeFilter));
  }

  const byName = (a, b) => String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR', { sensitivity: 'base' });
  enriched.sort((a, b) => {
    if (sort === 'ltv_desc') return (b.ltv_acumulado - a.ltv_acumulado) || byName(a, b);
    if (sort === 'os_desc') return ((b.total_os || 0) - (a.total_os || 0)) || byName(a, b);
    if (sort === 'ticket_desc') return (b.ticket_medio - a.ticket_medio) || byName(a, b);
    if (sort === 'score_desc') return (b.score_efetivo - a.score_efetivo) || (b.ltv_acumulado - a.ltv_acumulado) || byName(a, b);
    if (sort === 'sumido') {
      const da = a.dias_sem_voltar === null ? -1 : a.dias_sem_voltar;
      const dbVal = b.dias_sem_voltar === null ? -1 : b.dias_sem_voltar;
      return (dbVal - da) || byName(a, b);
    }
    if (sort === 'recente') {
      const da = a.ultima_visita_em || '';
      const dbVal = b.ultima_visita_em || '';
      if (da !== dbVal) return dbVal.localeCompare(da);
      return byName(a, b);
    }
    return byName(a, b);
  });

  const total = enriched.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.max(1, Math.min(totalPages, page));
  const start = (safePage - 1) * pageSize;
  const paged = enriched.slice(start, start + pageSize);

  return {
    clients: paged,
    total,
    page: safePage,
    pageSize,
    totalPages,
    badges: badgeDefs
  };
}

function listClients(db, filters = {}) {
  return listClientsPaginated(db, { ...filters, sort: filters.sort || 'nome_asc', pageSize: filters.limit || 60, page: 1 }).clients;
}

function findClientByPhone(db, rawPhone) {
  const input = String(rawPhone || '').trim();
  if (!input) return { client: null, active_warranties: [] };

  let row = null;
  try {
    const e164 = normalizePhoneE164(input);
    row = db.prepare('SELECT * FROM clientes WHERE telefone_e164 = ? AND ativo = 1').get(e164);
    if (!row) {
      row = db.prepare(
        `SELECT c.* FROM clientes_telefones ct
         JOIN clientes c ON c.id = ct.cliente_id
         WHERE ct.telefone_e164 = ? AND ct.ativo = 1 AND c.ativo = 1
         LIMIT 1`
      ).get(e164);
    }
  } catch (_err) {
    const digits = input.replace(/\D/g, '');
    if (digits.length >= 8) {
      row = db.prepare('SELECT * FROM clientes WHERE telefone_e164 LIKE ? AND ativo = 1 LIMIT 1').get(`%${digits.slice(-8)}`);
      if (!row) {
        row = db.prepare(
          `SELECT c.* FROM clientes_telefones ct
           JOIN clientes c ON c.id = ct.cliente_id
           WHERE ct.telefone_e164 LIKE ? AND ct.ativo = 1 AND c.ativo = 1
           LIMIT 1`
        ).get(`%${digits.slice(-8)}`);
      }
    }
  }

  if (!row || row.telefone_e164 === WALKIN_PHONE) {
    return { client: null, active_warranties: [], last_frame: null };
  }
  const lastFrame = db.prepare(
    `SELECT marca_modelo, material_peca, medida_aro_ponte_haste, tipo_lente, dominio
     FROM ordens_servico
     WHERE cliente_id = ? AND ativo = 1
       AND (COALESCE(marca_modelo, '') != '' OR COALESCE(material_peca, '') != '')
     ORDER BY id DESC LIMIT 1`
  ).get(row.id) || null;
  return {
    client: enrichClientRow(row),
    active_warranties: checkClientWarrantyAlert(db, row.id),
    last_frame: lastFrame
  };
}

function getClientDossier(db, clientId, orderOpts = {}) {
  return buildClientDossier(db, clientId, orderOpts, {
    enrichClientRow,
    listClientPhones,
    checkClientWarrantyAlert
  });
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
  const dupExtraPhone = db.prepare(
    'SELECT cliente_id FROM clientes_telefones WHERE telefone_e164 = ? AND ativo = 1 LIMIT 1'
  ).get(telefoneE164);
  if (dupExtraPhone) {
    const err = new Error('Este telefone ja esta cadastrado como secundario de outro cliente.');
    err.statusCode = 409;
    err.code = 'TELEFONE_DUPLICADO';
    err.client_id = dupExtraPhone.cliente_id;
    throw err;
  }

  const cep = normalizeCep(payload.cep);
  const cpfCnpj = normalizeCpfCnpj(payload.cpf_cnpj);
  const dataNascimento = normalizeIsoDate(payload.data_nascimento, 'Data de nascimento');

  if (cpfCnpj) {
    const dupCpf = db.prepare('SELECT id FROM clientes WHERE cpf_cnpj = ? AND ativo = 1').get(cpfCnpj);
    if (dupCpf) {
      const err = new Error('Ja existe um cliente cadastrado com este CPF/CNPJ.');
      err.statusCode = 409;
      err.code = 'CPF_CNPJ_DUPLICADO';
      err.client_id = dupCpf.id;
      throw err;
    }
  }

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
      dataNascimento,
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
      err.code = 'TELEFONE_DUPLICADO';
      throw err;
    }
    const dupExtra = db.prepare(
      'SELECT cliente_id FROM clientes_telefones WHERE telefone_e164 = ? AND ativo = 1 AND cliente_id != ? LIMIT 1'
    ).get(nextPhone, clientId);
    if (dupExtra) {
      const err = new Error('Este telefone ja esta cadastrado como secundario de outro cliente.');
      err.statusCode = 409;
      err.code = 'TELEFONE_DUPLICADO';
      throw err;
    }
  }

  const nextCep = payload.cep !== undefined ? normalizeCep(payload.cep) : (current.cep || '');
  const nextCpf = payload.cpf_cnpj !== undefined ? normalizeCpfCnpj(payload.cpf_cnpj) : (current.cpf_cnpj || '');
  const nextNasc = payload.data_nascimento !== undefined
    ? normalizeIsoDate(payload.data_nascimento, 'Data de nascimento')
    : current.data_nascimento;

  if (nextCpf) {
    const dupCpf = db.prepare('SELECT id FROM clientes WHERE cpf_cnpj = ? AND ativo = 1 AND id != ?').get(nextCpf, clientId);
    if (dupCpf) {
      const err = new Error('Ja existe outro cliente cadastrado com este CPF/CNPJ.');
      err.statusCode = 409;
      err.code = 'CPF_CNPJ_DUPLICADO';
      err.client_id = dupCpf.id;
      throw err;
    }
  }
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
      nextNasc,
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

function listClientPhones(db, clientId) {
  const rows = db.prepare(
    'SELECT id, cliente_id, telefone_e164, rotulo, criado_em FROM clientes_telefones WHERE cliente_id = ? AND ativo = 1 ORDER BY id ASC'
  ).all(Number(clientId));
  return rows.map((r) => ({
    ...r,
    telefone_formatado: formatPhoneBr(r.telefone_e164),
    is_landline: isLandlineBr(r.telefone_e164)
  }));
}

function addClientPhone(db, clientId, payload = {}, actor = {}) {
  const cid = Number(clientId);
  const client = db.prepare('SELECT id, nome, telefone_e164 FROM clientes WHERE id = ? AND ativo = 1').get(cid);
  if (!client) {
    const err = new Error('Cliente nao encontrado.');
    err.statusCode = 404;
    throw err;
  }
  const e164 = normalizePhoneE164(payload.telefone || payload.telefone_e164);
  const rotulo = String(payload.rotulo || 'SECUNDARIO').trim().slice(0, 30) || 'SECUNDARIO';

  const dupMain = db.prepare('SELECT id FROM clientes WHERE telefone_e164 = ?').get(e164);
  if (dupMain) {
    const err = new Error('Este telefone ja pertence a um cadastro principal de cliente.');
    err.statusCode = 409;
    err.code = 'TELEFONE_DUPLICADO';
    throw err;
  }

  const dupExtra = db.prepare('SELECT id, cliente_id, ativo FROM clientes_telefones WHERE telefone_e164 = ?').get(e164);
  if (dupExtra && (dupExtra.cliente_id !== cid || dupExtra.ativo === 1)) {
    const err = new Error('Este telefone secundario ja esta cadastrado.');
    err.statusCode = 409;
    err.code = 'TELEFONE_DUPLICADO';
    throw err;
  }

  const phoneId = db.transaction(() => {
    let targetId = dupExtra?.id;
    if (dupExtra && dupExtra.cliente_id === cid && dupExtra.ativo === 0) {
      db.prepare('UPDATE clientes_telefones SET ativo = 1, rotulo = ? WHERE id = ?').run(rotulo, dupExtra.id);
    } else {
      const info = db.prepare(
        'INSERT INTO clientes_telefones (cliente_id, telefone_e164, rotulo) VALUES (?, ?, ?)'
      ).run(cid, e164, rotulo);
      targetId = Number(info.lastInsertRowid);
    }
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CLIENTES',
      acao: 'ADICIONAR_TELEFONE',
      entidade: 'clientes_telefones',
      entidadeId: targetId,
      resumo: `Telefone extra ${e164} adicionado ao cliente ${client.nome}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
    return targetId;
  })();

  return listClientPhones(db, cid).find((p) => p.id === phoneId);
}

function removeClientPhone(db, clientId, phoneId, actor = {}) {
  const cid = Number(clientId);
  const pid = Number(phoneId);
  const row = db.prepare('SELECT id, telefone_e164 FROM clientes_telefones WHERE id = ? AND cliente_id = ? AND ativo = 1').get(pid, cid);
  if (!row) {
    const err = new Error('Telefone secundario nao encontrado.');
    err.statusCode = 404;
    throw err;
  }
  db.transaction(() => {
    db.prepare('UPDATE clientes_telefones SET ativo = 0 WHERE id = ? AND cliente_id = ?').run(pid, cid);
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CLIENTES',
      acao: 'REMOVER_TELEFONE',
      entidade: 'clientes_telefones',
      entidadeId: pid,
      resumo: `Telefone extra ${row.telefone_e164} removido do cliente #${cid}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();
  return { ok: true, id: pid };
}

module.exports = {
  WALKIN_PHONE,
  ensureWalkInClient,
  checkClientWarrantyAlert,
  listClients,
  listClientsPaginated,
  findClientByPhone,
  getClientDossier,
  createClient,
  updateClient,
  softDeleteClient,
  listClientPhones,
  addClientPhone,
  removeClientPhone
};
