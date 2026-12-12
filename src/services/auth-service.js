'use strict';

const crypto = require('node:crypto');
const { hashPassword, verifyPassword, normalizeRemoteIp } = require('../utils/crypto-auth');
const { logAudit } = require('./audit-service');
const { ValidationError } = require('./settings-service');

const MAX_AUTH_ATTEMPTS = 5;
const AUTH_LOCKOUT_MS = 5 * 60 * 1000;
const AUTH_WINDOW_MS = 15 * 60 * 1000;

function createAuthError(message, statusCode = 401, code = 'AUTH_INVALID') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function normalizeLogin(raw) {
  const clean = String(raw || '').trim().toLowerCase().replace(/\s+/g, '.');
  if (!/^[a-z0-9._-]{3,40}$/.test(clean)) {
    throw new ValidationError('Login deve ter de 3 a 40 caracteres (letras, numeros, ponto, hifen ou _).');
  }
  return clean;
}

function validateSecretLength(secret, label = 'Senha') {
  const clean = String(secret ?? '');
  if (clean.length < 4 || clean.length > 64) {
    throw new ValidationError(`${label} deve conter entre 4 e 64 caracteres.`);
  }
  return clean;
}

function createRateTracker() {
  const attempts = new Map();
  return {
    check(key) {
      const entry = attempts.get(key);
      if (!entry) return;
      const now = Date.now();
      if (entry.blockedUntil > now) {
        const secs = Math.max(1, Math.ceil((entry.blockedUntil - now) / 1000));
        throw createAuthError(`Muitas tentativas incorretas. Aguarde ${secs}s.`, 429, 'RATE_LIMITED');
      }
      if (entry.blockedUntil > 0 || (now - entry.firstAt) > AUTH_WINDOW_MS) {
        attempts.delete(key);
      }
    },
    fail(key) {
      const now = Date.now();
      let entry = attempts.get(key);
      if (!entry || (now - entry.firstAt) > AUTH_WINDOW_MS) {
        entry = { count: 0, firstAt: now, blockedUntil: 0 };
      }
      entry.count += 1;
      if (entry.count >= MAX_AUTH_ATTEMPTS) {
        entry.blockedUntil = now + AUTH_LOCKOUT_MS;
      }
      attempts.set(key, entry);
    },
    clear(key) {
      attempts.delete(key);
    }
  };
}

function createSessionStore() {
  const sessions = new Map();
  return {
    register(data) {
      const sid = crypto.randomUUID();
      const nowIso = new Date().toISOString();
      const record = {
        sessionId: sid,
        operadorId: data.operadorId,
        nome: data.nome,
        login: data.login,
        perfil: data.perfil,
        ip: data.ip || '127.0.0.1',
        userAgent: String(data.userAgent || '').slice(0, 140),
        createdAt: nowIso,
        lastSeenAt: nowIso
      };
      sessions.set(sid, record);
      return record;
    },
    isValid(sid) {
      return Boolean(sid && sessions.has(sid));
    },
    touch(sid) {
      const rec = sessions.get(sid);
      if (rec) rec.lastSeenAt = new Date().toISOString();
    },
    list() {
      return Array.from(sessions.values());
    },
    revoke(sid) {
      return sessions.delete(sid);
    },
    revokeByOperator(operadorId) {
      for (const [sid, rec] of sessions.entries()) {
        if (rec.operadorId === operadorId) sessions.delete(sid);
      }
    },
    clear() {
      sessions.clear();
    }
  };
}

function createAuthService(sessionStore = createSessionStore()) {
  const loginTracker = createRateTracker();
  const gestaoPinTracker = createRateTracker();

  function isSetupRequired(db) {
    const row = db.prepare("SELECT COUNT(*) AS cnt FROM operadores WHERE ativo = 1 AND perfil = 'GESTAO'").get();
    return Number(row?.cnt || 0) === 0;
  }

  function hasGestaoPin(db) {
    const row = db.prepare("SELECT valor FROM configuracoes WHERE chave = 'gestao_pin_hash'").get();
    return Boolean(row && row.valor);
  }

  function getActiveOperatorById(db, id) {
    const row = db.prepare(
      'SELECT id, nome, login, perfil, ativo, ultimo_login_em, criado_em FROM operadores WHERE id = ? AND ativo = 1'
    ).get(Number(id));
    return row || null;
  }

  function upsertConfig(db, chave, valor, descricao) {
    db.prepare(
      `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em)
       VALUES (?, ?, ?, datetime('now', 'localtime'))
       ON CONFLICT(chave) DO UPDATE SET
         valor = excluded.valor,
         atualizado_em = datetime('now', 'localtime')`
    ).run(chave, valor, descricao);
  }

  function setupInitialAdmin(db, payload = {}, actorMeta = {}) {
    if (!isSetupRequired(db)) {
      throw createAuthError('O operador gestor inicial ja foi configurado.', 409, 'SETUP_ALREADY_DONE');
    }
    const nome = String(payload.nome || '').trim();
    if (nome.length < 2) throw new ValidationError('Informe o nome completo do operador gestor.');
    const login = normalizeLogin(payload.login);
    const senha = validateSecretLength(payload.senha, 'Senha pessoal');
    const gestaoPin = payload.gestao_pin !== undefined ? String(payload.gestao_pin).trim() : '';
    if (gestaoPin && !/^\d{4,8}$/.test(gestaoPin)) {
      throw new ValidationError('O PIN de Gestao deve conter entre 4 e 8 digitos numericos.');
    }

    const senhaHash = hashPassword(senha);
    const pinHash = gestaoPin ? hashPassword(gestaoPin) : null;

    const created = db.transaction(() => {
      const info = db.prepare(
        "INSERT INTO operadores (nome, login, senha_hash, perfil, ativo) VALUES (?, ?, ?, 'GESTAO', 1)"
      ).run(nome, login, senhaHash);
      const opId = Number(info.lastInsertRowid);
      if (pinHash) {
        upsertConfig(db, 'gestao_pin_hash', pinHash, 'Hash PBKDF2 do PIN de elevacao para Modo Gestao');
      }
      logAudit(db, {
        operadorId: opId,
        operadorNome: nome,
        modulo: 'AUTH',
        acao: 'SETUP_INICIAL',
        entidade: 'operadores',
        entidadeId: opId,
        resumo: `Configuracao inicial do operador gestor ${nome} (${login})`,
        ipOrigem: actorMeta.ipOrigem || '127.0.0.1'
      });
      return getActiveOperatorById(db, opId);
    })();

    return created;
  }

  function authenticateOperator(db, payload = {}, meta = {}) {
    const ipKey = `login:${normalizeRemoteIp(meta.ipOrigem || '127.0.0.1')}`;
    loginTracker.check(ipKey);

    const login = String(payload.login || '').trim().toLowerCase();
    const senha = String(payload.senha ?? '');
    if (!login || !senha) {
      throw new ValidationError('Informe login e senha pessoal.');
    }

    const row = db.prepare('SELECT * FROM operadores WHERE login = ? AND ativo = 1').get(login);
    if (!row || !verifyPassword(senha, row.senha_hash)) {
      loginTracker.fail(ipKey);
      throw createAuthError('Login ou senha invalidos.', 401, 'INVALID_CREDENTIALS');
    }

    loginTracker.clear(ipKey);
    db.prepare("UPDATE operadores SET ultimo_login_em = datetime('now', 'localtime') WHERE id = ?").run(row.id);

    const session = sessionStore.register({
      operadorId: row.id,
      nome: row.nome,
      login: row.login,
      perfil: row.perfil,
      ip: normalizeRemoteIp(meta.ipOrigem),
      userAgent: meta.userAgent
    });

    logAudit(db, {
      operadorId: row.id,
      operadorNome: row.nome,
      modulo: 'AUTH',
      acao: 'LOGIN',
      entidade: 'operadores',
      entidadeId: row.id,
      resumo: `Login realizado (${row.perfil})`,
      ipOrigem: session.ip
    });

    return {
      operator: getActiveOperatorById(db, row.id),
      session
    };
  }

  function logoutSession(db, sessionId, operator, ipOrigem = '127.0.0.1') {
    if (sessionId) sessionStore.revoke(sessionId);
    if (operator) {
      logAudit(db, {
        operadorId: operator.id,
        operadorNome: operator.nome,
        modulo: 'AUTH',
        acao: 'LOGOUT',
        entidade: 'operadores',
        entidadeId: operator.id,
        resumo: 'Encerramento de sessao do operador',
        ipOrigem
      });
    }
  }

  function setManagementPin(db, newPin, actor = {}) {
    const cleanPin = String(newPin || '').trim();
    if (!/^\d{4,8}$/.test(cleanPin)) {
      throw new ValidationError('O PIN de Gestao deve conter entre 4 e 8 digitos numericos.');
    }
    const pinHash = hashPassword(cleanPin);
    db.transaction(() => {
      upsertConfig(db, 'gestao_pin_hash', pinHash, 'Hash PBKDF2 do PIN de elevacao para Modo Gestao');
      logAudit(db, {
        operadorId: actor.id || null,
        operadorNome: actor.nome || 'SISTEMA',
        modulo: 'AUTH',
        acao: 'ALTERAR_PIN_GESTAO',
        entidade: 'configuracoes',
        entidadeId: 'gestao_pin_hash',
        resumo: 'PIN de Gestao atualizado',
        ipOrigem: actor.ipOrigem || '127.0.0.1'
      });
    })();
    return { configured: true };
  }

  function verifyManagementPin(db, attempt, meta = {}) {
    const ipKey = `gpin:${normalizeRemoteIp(meta.ipOrigem || '127.0.0.1')}`;
    gestaoPinTracker.check(ipKey);

    const row = db.prepare("SELECT valor FROM configuracoes WHERE chave = 'gestao_pin_hash'").get();
    if (!row || !row.valor) {
      throw createAuthError('PIN de Gestao ainda nao cadastrado em Configuracoes.', 400, 'GESTAO_PIN_NOT_SET');
    }
    if (!verifyPassword(String(attempt || '').trim(), row.valor)) {
      gestaoPinTracker.fail(ipKey);
      throw createAuthError('PIN de Gestao incorreto.', 401, 'GESTAO_PIN_INVALID');
    }
    gestaoPinTracker.clear(ipKey);
    if (meta.operator) {
      logAudit(db, {
        operadorId: meta.operator.id,
        operadorNome: meta.operator.nome,
        modulo: 'AUTH',
        acao: 'ELEVACAO_GESTAO',
        entidade: 'operadores',
        entidadeId: meta.operator.id,
        resumo: `Elevacao temporaria para Modo Gestao via PIN`,
        ipOrigem: meta.ipOrigem || '127.0.0.1'
      });
    }
    return { elevated: true };
  }

  function listOperators(db) {
    return db.prepare(
      'SELECT id, nome, login, perfil, ativo, ultimo_login_em, criado_em, atualizado_em FROM operadores ORDER BY ativo DESC, nome ASC'
    ).all();
  }

  function createOperator(db, payload = {}, actor = {}) {
    const nome = String(payload.nome || '').trim();
    if (nome.length < 2) throw new ValidationError('Nome do operador obrigatorio.');
    const login = normalizeLogin(payload.login);
    const senha = validateSecretLength(payload.senha, 'Senha pessoal');
    const perfil = payload.perfil === 'GESTAO' ? 'GESTAO' : 'BALCAO';

    const existing = db.prepare('SELECT id FROM operadores WHERE login = ?').get(login);
    if (existing) throw new ValidationError(`Ja existe operador com o login "${login}".`);

    const senhaHash = hashPassword(senha);
    const created = db.transaction(() => {
      const info = db.prepare(
        'INSERT INTO operadores (nome, login, senha_hash, perfil, ativo) VALUES (?, ?, ?, ?, 1)'
      ).run(nome, login, senhaHash, perfil);
      const id = Number(info.lastInsertRowid);
      logAudit(db, {
        operadorId: actor.id || null,
        operadorNome: actor.nome || 'SISTEMA',
        modulo: 'AUTH',
        acao: 'CRIAR_OPERADOR',
        entidade: 'operadores',
        entidadeId: id,
        resumo: `Operador criado: ${nome} (${login}, ${perfil})`,
        ipOrigem: actor.ipOrigem || '127.0.0.1'
      });
      return getActiveOperatorById(db, id);
    })();
    return created;
  }

  function updateOperator(db, id, payload = {}, actor = {}) {
    const targetId = Number(id);
    const current = db.prepare('SELECT * FROM operadores WHERE id = ?').get(targetId);
    if (!current) {
      const err = new Error('Operador nao encontrado.');
      err.statusCode = 404;
      throw err;
    }

    const nextNome = payload.nome !== undefined ? String(payload.nome).trim() : current.nome;
    if (nextNome.length < 2) throw new ValidationError('Nome invalido.');
    const nextPerfil = payload.perfil !== undefined
      ? (payload.perfil === 'GESTAO' ? 'GESTAO' : 'BALCAO')
      : current.perfil;
    const nextAtivo = payload.ativo !== undefined ? (payload.ativo ? 1 : 0) : current.ativo;

    if (current.perfil === 'GESTAO' && current.ativo === 1 && (nextPerfil !== 'GESTAO' || nextAtivo === 0)) {
      const others = db.prepare(
        "SELECT COUNT(*) AS cnt FROM operadores WHERE ativo = 1 AND perfil = 'GESTAO' AND id != ?"
      ).get(targetId);
      if (Number(others?.cnt || 0) === 0) {
        throw new ValidationError('Nao e possivel desativar ou rebaixar o ultimo operador Gestao ativo.');
      }
    }

    const nextHash = payload.senha !== undefined && String(payload.senha).length > 0
      ? hashPassword(validateSecretLength(payload.senha, 'Nova senha'))
      : current.senha_hash;

    db.transaction(() => {
      db.prepare(
        `UPDATE operadores
         SET nome = ?, perfil = ?, ativo = ?, senha_hash = ?, atualizado_em = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(nextNome, nextPerfil, nextAtivo, nextHash, targetId);

      if (nextAtivo === 0) sessionStore.revokeByOperator(targetId);

      logAudit(db, {
        operadorId: actor.id || null,
        operadorNome: actor.nome || 'SISTEMA',
        modulo: 'AUTH',
        acao: 'ATUALIZAR_OPERADOR',
        entidade: 'operadores',
        entidadeId: targetId,
        resumo: `Operador ${nextNome} atualizado (perfil=${nextPerfil}, ativo=${nextAtivo})`,
        ipOrigem: actor.ipOrigem || '127.0.0.1'
      });
    })();

    return db.prepare(
      'SELECT id, nome, login, perfil, ativo, ultimo_login_em, criado_em, atualizado_em FROM operadores WHERE id = ?'
    ).get(targetId);
  }

  return {
    sessionStore,
    isSetupRequired,
    hasGestaoPin,
    getActiveOperatorById,
    setupInitialAdmin,
    authenticateOperator,
    logoutSession,
    setManagementPin,
    verifyManagementPin,
    listOperators,
    createOperator,
    updateOperator,
    isSessionValid: (sid) => sessionStore.isValid(sid),
    touchSession: (sid) => sessionStore.touch(sid),
    listSessions: () => sessionStore.list(),
    revokeSession: (db, sid, actor = {}) => {
      const existed = sessionStore.revoke(sid);
      if (existed) {
        logAudit(db, {
          operadorId: actor.id || null,
          operadorNome: actor.nome || 'SISTEMA',
          modulo: 'AUTH',
          acao: 'REVOGAR_SESSAO',
          entidade: 'sessao',
          entidadeId: sid,
          resumo: `Sessao ${sid} revogada manualmente`,
          ipOrigem: actor.ipOrigem || '127.0.0.1'
        });
      }
      return existed;
    }
  };
}

module.exports = {
  createSessionStore,
  createAuthService
};
