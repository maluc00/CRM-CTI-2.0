'use strict';

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { createSignedToken, buildCookieHeader } = require('../utils/crypto-auth');
const { getDatabaseSchemaVersion } = require('../db/migrator');
const { getPublicSettings, getFullSettings, updateSettings } = require('../services/settings-service');
const { getHealthXray, logDiagnostic } = require('../services/diagnostic-service');
const {
  getLanPinConfig,
  configureLan,
  verifyLanPin,
  buildLanInfo,
  checkPinRateLimit,
  recordPinFailure,
  clearPinFailures
} = require('../services/lan-service');
const {
  LAN_COOKIE_NAME,
  requireOperator,
  requireGestao
} = require('../middleware/security-middleware');

const LAN_COOKIE_TTL_SEC = 43200;

function readPackageVersion(rootDir) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
    return pkg?.version || '1.0.0';
  } catch (_err) {
    return '1.0.0';
  }
}

function createSystemRouter({ db, dbPath, dataDir, rootDir, driverName, syncHub, getPort, startedAt, sessionSecret, authService }) {
  const router = express.Router();

  router.get('/system/health', (_req, res) => {
    res.json({
      status: 'OK',
      app_version: readPackageVersion(rootDir),
      schema_version: getDatabaseSchemaVersion(db),
      driver: driverName,
      started_at: startedAt,
      setup_required: authService.isSetupRequired(db)
    });
  });

  router.get('/system/status', (req, res) => {
    const pinCfg = getLanPinConfig(db);
    res.json({
      lan_pin_required: pinCfg.enabled,
      lan_authorized: req.lanAuthorized,
      is_loopback: req.isLoopback,
      setup_required: authService.isSetupRequired(db),
      authenticated: Boolean(req.operator),
      operator: req.operator,
      gestao_elevated: Boolean(req.gestaoElevated),
      settings: getPublicSettings(db),
      connected_clients: syncHub ? syncHub.getConnectedCount() : 0
    });
  });

  router.post('/system/verify-lan-pin', (req, res) => {
    const rate = checkPinRateLimit(req.clientIp);
    if (rate.blocked) {
      return res.status(429).json({
        error: `Muitas tentativas incorretas. Aguarde ${rate.retryAfterSeconds}s.`,
        code: 'LAN_PIN_RATE_LIMITED',
        retry_after_seconds: rate.retryAfterSeconds
      });
    }

    const result = verifyLanPin(db, req.body?.pin);
    if (!result.valid) {
      recordPinFailure(req.clientIp);
      return res.status(401).json({
        error: 'PIN LAN incorreto.',
        code: 'LAN_PIN_INVALID'
      });
    }

    clearPinFailures(req.clientIp);
    const token = createSignedToken(
      {
        kind: 'lan',
        ver: result.pinVersion,
        ip: req.clientIp,
        exp: Date.now() + LAN_COOKIE_TTL_SEC * 1000
      },
      sessionSecret
    );
    res.setHeader('Set-Cookie', buildCookieHeader(LAN_COOKIE_NAME, token, LAN_COOKIE_TTL_SEC));
    return res.json({ ok: true, lan_authorized: true });
  });

  router.get('/system/lan', requireOperator, async (req, res, next) => {
    try {
      const canSeeSecret = Boolean(req.isLoopback || req.operator?.perfil === 'GESTAO' || req.gestaoElevated);
      const info = await buildLanInfo(
        db,
        getPort(),
        syncHub ? syncHub.getConnectedCount() : 0,
        { includePinSecret: canSeeSecret }
      );
      res.json(info);
    } catch (err) {
      next(err);
    }
  });

  router.put('/system/lan', requireGestao, async (req, res, next) => {
    try {
      const configResult = configureLan(db, req.body || {}, {
        id: req.operator.id,
        nome: req.operator.nome,
        ipOrigem: req.clientIp
      });
      if (req.lanAuthorized) {
        const refreshedLanToken = createSignedToken(
          {
            kind: 'lan',
            ver: configResult.pin_version,
            ip: req.clientIp,
            exp: Date.now() + LAN_COOKIE_TTL_SEC * 1000
          },
          sessionSecret
        );
        res.setHeader('Set-Cookie', buildCookieHeader(LAN_COOKIE_NAME, refreshedLanToken, LAN_COOKIE_TTL_SEC));
      }
      const info = await buildLanInfo(
        db,
        getPort(),
        syncHub ? syncHub.getConnectedCount() : 0,
        { includePinSecret: true }
      );
      syncHub?.broadcast('lan:updated', { pin_version: configResult.pin_version });
      res.json({ ok: true, ...configResult, lan: info });
    } catch (err) {
      next(err);
    }
  });

  router.get('/system/settings', requireOperator, (req, res) => {
    const isGestao = req.operator?.perfil === 'GESTAO' || req.gestaoElevated;
    res.json({
      settings: isGestao ? getFullSettings(db) : getPublicSettings(db)
    });
  });

  router.put('/system/settings', requireGestao, (req, res, next) => {
    try {
      const settings = updateSettings(db, req.body || {}, {
        id: req.operator.id,
        nome: req.operator.nome,
        ipOrigem: req.clientIp
      });
      syncHub?.broadcast('settings:updated', { operation_mode: settings.operation_mode });
      res.json({ ok: true, settings });
    } catch (err) {
      next(err);
    }
  });

  router.get('/system/diagnostico/raiox', requireGestao, (_req, res) => {
    res.json(
      getHealthXray(db, {
        dbPath,
        dataDir,
        driverName,
        startedAt,
        connectedClients: syncHub ? syncHub.getConnectedCount() : 0
      })
    );
  });

  router.post('/system/diagnostico/log', requireOperator, (req, res) => {
    const id = logDiagnostic(db, {
      origem: 'FRONTEND',
      nivel: req.body?.nivel || 'ERROR',
      modulo: req.body?.modulo || 'UI',
      codigo_erro: req.body?.codigo_erro || '',
      mensagem: req.body?.mensagem || 'Erro reportado pelo cliente',
      stack_trace: req.body?.stack_trace || '',
      contexto: { ...(req.body?.contexto || {}), operador_id: req.operator?.id || null }
    });
    res.status(201).json({ ok: true, id });
  });

  return router;
}

module.exports = {
  createSystemRouter
};
