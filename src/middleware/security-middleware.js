'use strict';

const {
  parseCookies,
  verifySignedToken,
  normalizeRemoteIp,
  isLoopbackAddress,
  isPrivateLanIp
} = require('../utils/crypto-auth');

const LAN_COOKIE_NAME = 'cti_lan_session';
const OP_COOKIE_NAME = 'cti_operator_session';
const GESTAO_COOKIE_NAME = 'cti_gestao_elevation';

function createPrivateLanGuard(options = {}) {
  const allowOverride = Boolean(options.allowExternalForTest);
  return function privateLanGuard(req, res, next) {
    if (allowOverride) return next();
    const rawIp = req.socket?.remoteAddress || req.ip;
    if (!isPrivateLanIp(rawIp)) {
      return res.status(403).json({
        error: 'Acesso permitido apenas a rede local privada (RFC1918).',
        code: 'LAN_EXTERNAL_BLOCKED'
      });
    }
    return next();
  };
}

function evaluateLanAccess(req, { db, lanService, sessionSecret, enforceLanPinOnLoopback }) {
  const rawIp = req.socket?.remoteAddress || req.ip;
  const clientIp = normalizeRemoteIp(rawIp);
  const loopback = isLoopbackAddress(clientIp);
  const pinCfg = lanService.getLanPinConfig(db);

  if (!pinCfg.enabled) {
    return { clientIp, loopback, lanAuthorized: true };
  }
  if (!enforceLanPinOnLoopback && loopback) {
    return { clientIp, loopback, lanAuthorized: true };
  }

  const cookies = parseCookies(req.headers?.cookie);
  const payload = verifySignedToken(cookies[LAN_COOKIE_NAME], sessionSecret);
  const lanAuthorized = Boolean(
    payload &&
    payload.kind === 'lan' &&
    payload.ver === pinCfg.pinVersion
  );

  return { clientIp, loopback, lanAuthorized };
}

function createAuthContextMiddleware({ db, authService, lanService, sessionSecret, enforceLanPinOnLoopback = false }) {
  return function authContextMiddleware(req, _res, next) {
    const lanState = evaluateLanAccess(req, {
      db,
      lanService,
      sessionSecret,
      enforceLanPinOnLoopback
    });

    req.clientIp = lanState.clientIp;
    req.isLoopback = lanState.loopback;
    req.lanAuthorized = lanState.lanAuthorized;
    req.operator = null;
    req.sessionId = null;
    req.gestaoElevated = false;

    const cookies = parseCookies(req.headers?.cookie);
    const opPayload = verifySignedToken(cookies[OP_COOKIE_NAME], sessionSecret);
    if (opPayload && opPayload.kind === 'op' && opPayload.sid && authService.isSessionValid(opPayload.sid)) {
      const opRow = authService.getActiveOperatorById(db, opPayload.oid);
      if (opRow) {
        req.operator = opRow;
        req.sessionId = opPayload.sid;
        authService.touchSession(opPayload.sid);
      }
    }

    const elevPayload = verifySignedToken(cookies[GESTAO_COOKIE_NAME], sessionSecret);
    if (elevPayload && elevPayload.kind === 'gestao_pin' && elevPayload.sid === req.sessionId) {
      req.gestaoElevated = true;
    }

    next();
  };
}

function requireLanPin(req, res, next) {
  if (!req.lanAuthorized) {
    return res.status(401).json({
      error: 'Autenticacao PIN LAN obrigatoria.',
      code: 'LAN_PIN_REQUIRED'
    });
  }
  return next();
}

function requireOperator(req, res, next) {
  if (!req.lanAuthorized) {
    return res.status(401).json({
      error: 'Autenticacao PIN LAN obrigatoria.',
      code: 'LAN_PIN_REQUIRED'
    });
  }
  if (!req.operator) {
    return res.status(401).json({
      error: 'Sessao de operador obrigatoria. Faca login na tela de boas-vindas.',
      code: 'OPERATOR_LOGIN_REQUIRED'
    });
  }
  return next();
}

function requireGestao(req, res, next) {
  if (!req.lanAuthorized) {
    return res.status(401).json({
      error: 'Autenticacao PIN LAN obrigatoria.',
      code: 'LAN_PIN_REQUIRED'
    });
  }
  if (!req.operator) {
    return res.status(401).json({
      error: 'Sessao de operador obrigatoria.',
      code: 'OPERATOR_LOGIN_REQUIRED'
    });
  }
  if (req.operator.perfil !== 'GESTAO' && !req.gestaoElevated) {
    return res.status(403).json({
      error: 'Acesso restrito ao perfil Gestao ou mediante PIN de Gestao.',
      code: 'GESTAO_FORBIDDEN'
    });
  }
  return next();
}

module.exports = {
  LAN_COOKIE_NAME,
  OP_COOKIE_NAME,
  GESTAO_COOKIE_NAME,
  createPrivateLanGuard,
  evaluateLanAccess,
  createAuthContextMiddleware,
  requireLanPin,
  requireOperator,
  requireGestao
};
