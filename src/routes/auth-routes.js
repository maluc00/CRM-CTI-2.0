'use strict';

const express = require('express');
const { createSignedToken, buildCookieHeader } = require('../utils/crypto-auth');
const { listAuditLogsPaginated } = require('../services/audit-service');
const {
  OP_COOKIE_NAME,
  GESTAO_COOKIE_NAME,
  requireLanPin,
  requireOperator,
  requireGestao
} = require('../middleware/security-middleware');

const SESSION_TTL_SEC = 43200;
const GESTAO_ELEVATION_TTL_SEC = 1800;

function createAuthRouter({ db, authService, sessionSecret, syncHub }) {
  const router = express.Router();

  function issueOperatorCookie(res, session) {
    const token = createSignedToken(
      {
        kind: 'op',
        sid: session.sessionId,
        oid: session.operadorId,
        perfil: session.perfil,
        exp: Date.now() + SESSION_TTL_SEC * 1000
      },
      sessionSecret
    );
    res.append('Set-Cookie', buildCookieHeader(OP_COOKIE_NAME, token, SESSION_TTL_SEC));
  }

  router.get('/auth/status', requireLanPin, (req, res) => {
    res.json({
      setup_required: authService.isSetupRequired(db),
      authenticated: Boolean(req.operator),
      operator: req.operator,
      gestao_elevated: Boolean(req.gestaoElevated),
      has_gestao_pin: authService.hasGestaoPin(db)
    });
  });

  router.post('/auth/setup', requireLanPin, (req, res, next) => {
    try {
      const created = authService.setupInitialAdmin(db, req.body || {}, {
        ipOrigem: req.clientIp
      });
      const authResult = authService.authenticateOperator(
        db,
        { login: created.login, senha: req.body?.senha },
        { ipOrigem: req.clientIp, userAgent: req.headers['user-agent'] }
      );
      issueOperatorCookie(res, authResult.session);
      res.status(201).json({
        ok: true,
        operator: authResult.operator,
        has_gestao_pin: authService.hasGestaoPin(db)
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/login', requireLanPin, (req, res, next) => {
    try {
      const { operator, session } = authService.authenticateOperator(db, req.body || {}, {
        ipOrigem: req.clientIp,
        userAgent: req.headers['user-agent']
      });
      issueOperatorCookie(res, session);
      res.append('Set-Cookie', buildCookieHeader(GESTAO_COOKIE_NAME, '', 0));
      res.json({
        ok: true,
        operator,
        gestao_elevated: false
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/logout', (req, res) => {
    authService.logoutSession(db, req.sessionId, req.operator, req.clientIp);
    res.append('Set-Cookie', buildCookieHeader(OP_COOKIE_NAME, '', 0));
    res.append('Set-Cookie', buildCookieHeader(GESTAO_COOKIE_NAME, '', 0));
    res.json({ ok: true });
  });

  router.post('/auth/verify-gestao-pin', requireOperator, (req, res, next) => {
    try {
      authService.verifyManagementPin(db, req.body?.pin, {
        ipOrigem: req.clientIp,
        operator: req.operator
      });
      const token = createSignedToken(
        {
          kind: 'gestao_pin',
          sid: req.sessionId,
          oid: req.operator.id,
          exp: Date.now() + GESTAO_ELEVATION_TTL_SEC * 1000
        },
        sessionSecret
      );
      res.append('Set-Cookie', buildCookieHeader(GESTAO_COOKIE_NAME, token, GESTAO_ELEVATION_TTL_SEC));
      res.json({ ok: true, gestao_elevated: true });
    } catch (err) {
      next(err);
    }
  });

  router.put('/auth/gestao-pin', requireGestao, (req, res, next) => {
    try {
      const result = authService.setManagementPin(db, req.body?.pin, {
        id: req.operator.id,
        nome: req.operator.nome,
        ipOrigem: req.clientIp
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.get('/auth/operadores', requireGestao, (_req, res) => {
    res.json({ operadores: authService.listOperators(db) });
  });

  router.post('/auth/operadores', requireGestao, (req, res, next) => {
    try {
      const created = authService.createOperator(db, req.body || {}, {
        id: req.operator.id,
        nome: req.operator.nome,
        ipOrigem: req.clientIp
      });
      syncHub?.broadcast('auth:updated', { action: 'operator_created', id: created.id });
      res.status(201).json({ ok: true, operador: created });
    } catch (err) {
      next(err);
    }
  });

  router.put('/auth/operadores/:id', requireGestao, (req, res, next) => {
    try {
      const updated = authService.updateOperator(db, req.params.id, req.body || {}, {
        id: req.operator.id,
        nome: req.operator.nome,
        ipOrigem: req.clientIp
      });
      syncHub?.broadcast('auth:updated', { action: 'operator_updated', id: updated.id });
      res.json({ ok: true, operador: updated });
    } catch (err) {
      next(err);
    }
  });

  router.get('/auth/auditoria', requireGestao, (req, res) => {
    const result = listAuditLogsPaginated(db, {
      operador_id: req.query.operador_id,
      modulo: req.query.modulo,
      before_id: req.query.before_id,
      date_from: req.query.date_from,
      date_to: req.query.date_to,
      search: req.query.search,
      page: req.query.page,
      pageSize: req.query.pageSize || req.query.limit
    });
    res.json({
      auditoria: result.items,
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      totalPages: result.totalPages
    });
  });

  router.get('/auth/sessoes', requireGestao, (req, res) => {
    const sessoes = authService.listSessions().map((s) => ({
      ...s,
      is_current: s.sessionId === req.sessionId
    }));
    res.json({
      sessoes,
      ws_clients: syncHub ? syncHub.getConnectedClients() : []
    });
  });

  router.delete('/auth/sessoes/:sessionId', requireGestao, (req, res) => {
    const revoked = authService.revokeSession(db, req.params.sessionId, {
      id: req.operator.id,
      nome: req.operator.nome,
      ipOrigem: req.clientIp
    });
    if (!revoked) {
      return res.status(404).json({ error: 'Sessao nao encontrada ou ja encerrada.' });
    }
    return res.json({ ok: true, revoked_session_id: req.params.sessionId });
  });

  return router;
}

module.exports = {
  createAuthRouter
};
