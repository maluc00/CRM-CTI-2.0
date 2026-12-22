'use strict';

const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { initDatabase } = require('./src/db/database');
const { runWalMaintenance } = require('./src/db/driver');
const { createSyncHub } = require('./src/ws/sync-hub');
const { createAuthService } = require('./src/services/auth-service');
const { logDiagnostic } = require('./src/services/diagnostic-service');
const { runScheduledAutoBackupIfDue } = require('./src/services/backup-vault-service');
const { uploadBackupToCloud } = require('./src/services/cloud-upload-service');
const { getUpdaterConfig, checkSystemUpdate, applyScheduledUpdateOnBootIfDue } = require('./src/services/updater-service');
const lanService = require('./src/services/lan-service');
const { securityHeadersMiddleware, gzipCompressionMiddleware } = require('./src/utils/http-security');
const {
  createSignedToken,
  verifySignedToken,
  buildCookieHeader,
  parseCookies,
  normalizeRemoteIp,
  isPrivateLanIp
} = require('./src/utils/crypto-auth');
const {
  LAN_COOKIE_NAME,
  OP_COOKIE_NAME,
  createPrivateLanGuard,
  evaluateLanAccess,
  createAuthContextMiddleware,
  requireOperator
} = require('./src/middleware/security-middleware');
const { createIdempotencyMiddleware } = require('./src/middleware/idempotency-middleware');
const { createAuthRouter } = require('./src/routes/auth-routes');
const { createSystemRouter } = require('./src/routes/system-routes');
const { createClientsRouter } = require('./src/routes/clients-routes');
const { createOsRouter } = require('./src/routes/os-routes');
const { createPrinterRouter } = require('./src/routes/printer-routes');
const { createCashRouter } = require('./src/routes/cash-routes');
const { createCatalogRouter } = require('./src/routes/catalog-routes');
const { createBiRouter } = require('./src/routes/bi-routes');
const { createWhatsappRouter } = require('./src/routes/whatsapp-routes');
const { createVaultUpdaterRouter } = require('./src/routes/vault-updater-routes');
const { createSimRouter } = require('./src/routes/sim-routes');
const { readSimMarker, getPaths: getSimPaths } = require('./src/services/sim-engine-service');

const WAL_MAINTENANCE_MS = 15 * 60 * 1000;

function createAppServer(options = {}) {
  const effectiveDataDir = options.dataDir || path.join(__dirname, 'data');
  const simMarkerOnBoot = !options.dbPath ? readSimMarker(effectiveDataDir) : null;
  const bootDbPath = options.dbPath || (simMarkerOnBoot ? getSimPaths(effectiveDataDir).demoDbPath : undefined);
  const { db, dbPath, dataDir, driverName } = initDatabase({
    dataDir: options.dataDir,
    dbPath: bootDbPath
  });

  const sessionSecret = options.sessionSecret || crypto.randomBytes(32).toString('hex');
  const enforceLanPinOnLoopback = Boolean(options.enforceLanPinOnLoopback);
  const authService = createAuthService();
  const startedAt = new Date().toISOString();

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware);
  app.use(createPrivateLanGuard({ allowExternalForTest: options.allowExternalForTest }));
  app.use(gzipCompressionMiddleware);
  app.use(express.json({ limit: '35mb' }));

  const httpServer = http.createServer(app);
  const syncHub = createSyncHub(httpServer, {
    heartbeatMs: options.wsHeartbeatMs || 30000,
    verifyClient: (info, cb) => {
      const rawIp = info.req.socket?.remoteAddress;
      if (!options.allowExternalForTest && !isPrivateLanIp(rawIp)) {
        return cb(false, 403, 'External IP blocked');
      }
      const lanState = evaluateLanAccess(info.req, {
        db,
        lanService,
        sessionSecret,
        enforceLanPinOnLoopback
      });
      if (!lanState.lanAuthorized) {
        return cb(false, 401, 'LAN PIN required');
      }
      const cookies = parseCookies(info.req.headers?.cookie);
      const opPayload = verifySignedToken(cookies[OP_COOKIE_NAME], sessionSecret);
      if (!opPayload || !authService.isSessionValid(opPayload.sid)) {
        return cb(false, 401, 'Operator login required');
      }
      return cb(true);
    }
  });

  const getPort = () => {
    const addr = httpServer.address();
    const lanCfg = lanService.getLanConfig(db);
    return addr && typeof addr === 'object' ? addr.port : Number(options.port || process.env.PORT || lanCfg.serverPort || 3000);
  };

  // Pareamento direto via QR Code (/?pin=XXXX) convertendo em cookie HttpOnly e limpando a URL
  app.get('/', (req, res, next) => {
    const rawPin = req.query?.pin;
    if (rawPin === undefined) return next();

    const ip = normalizeRemoteIp(req.socket?.remoteAddress || req.ip);
    const rate = lanService.checkPinRateLimit(ip);
    if (rate.blocked) {
      return res.status(429).send('Muitas tentativas de PIN. Aguarde alguns minutos.');
    }

    const verified = lanService.verifyLanPin(db, rawPin);
    if (!verified.valid) {
      lanService.recordPinFailure(ip);
      return res.status(401).send('PIN LAN invalido.');
    }

    lanService.clearPinFailures(ip);
    const token = createSignedToken(
      { kind: 'lan', ver: verified.pinVersion, ip, exp: Date.now() + 43200 * 1000 },
      sessionSecret
    );
    res.setHeader('Set-Cookie', buildCookieHeader(LAN_COOKIE_NAME, token, 43200));
    return res.redirect(302, '/');
  });

  app.use(createAuthContextMiddleware({
    db,
    authService,
    lanService,
    sessionSecret,
    enforceLanPinOnLoopback
  }));

  app.use('/api', createIdempotencyMiddleware());
  app.use('/api', createAuthRouter({ db, authService, sessionSecret, syncHub }));
  app.use('/api', createSystemRouter({
    db,
    dbPath,
    dataDir,
    rootDir: __dirname,
    driverName,
    syncHub,
    getPort,
    startedAt,
    sessionSecret,
    authService
  }));
  app.use('/api', createClientsRouter({ db, syncHub }));
  app.use('/api', createOsRouter({ db, dataDir, syncHub }));
  app.use('/api', createPrinterRouter({ db, getPort }));
  app.use('/api', createCashRouter({ db, dataDir, syncHub }));
  app.use('/api', createCatalogRouter({ db, syncHub, dataDir }));
  app.use('/api', createBiRouter({ db, rootDir: __dirname, dataDir, syncHub }));
  app.use('/api', createWhatsappRouter({ db, syncHub }));
  app.use('/api', createSimRouter({ db, dataDir, syncHub }));

  const requestRestart = typeof options.onRequestRestart === 'function'
    ? options.onRequestRestart
    : () => {
      if (options.disableProcessExit) return;
      stop().finally(() => process.exit(75));
    };

  app.use('/api', createVaultUpdaterRouter({
    db,
    dataDir,
    rootDir: options.rootDir || __dirname,
    syncHub,
    onRequestRestart: requestRestart
  }));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Rota da API nao encontrada.' });
  });

  app.use('/media', requireOperator, express.static(path.join(dataDir, 'media'), {
    fallthrough: false,
    etag: true
  }));

  const publicDir = path.join(__dirname, 'public');
  app.use(express.static(publicDir, {
    extensions: ['html'],
    etag: true,
    lastModified: true,
    setHeaders: (res, filePath) => {
      if (/\.(html|js|css)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'no-cache');
      } else if (/\.woff2$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=604800');
      }
    }
  }));

  app.get('/{*splat}', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  app.use((err, _req, res, _next) => {
    const status = err.statusCode || 500;
    if (status >= 500) {
      try {
        logDiagnostic(db, {
          origem: 'BACKEND',
          nivel: 'ERROR',
          modulo: 'HTTP',
          codigo_erro: err.code || 'ERR_500',
          mensagem: err.message || 'Erro interno no servidor',
          stack_trace: err.stack || ''
        });
      } catch (_logErr) {
        // Nao mascare erro original se log falhar
      }
    }
    res.status(status).json({
      error: err.message || 'Erro interno no servidor local.',
      code: err.code || undefined
    });
  });

  const walTimer = setInterval(() => {
    try {
      runWalMaintenance(db);
    } catch (_err) {
      // Ignora erro caso banco ja esteja fechando
    }
  }, options.walMaintenanceMs || WAL_MAINTENANCE_MS);
  if (typeof walTimer.unref === 'function') walTimer.unref();

  let autoBackupTimer = null;
  let updaterStartupTimer = null;
  let updaterIntervalTimer = null;

  const bgEnabled = !options.disableBackgroundJobs && options.port !== 0;
  if (bgEnabled) {
    const runBgAutoBackup = () => {
      try {
        if (readSimMarker(dataDir)) return;
        const res = runScheduledAutoBackupIfDue(db, dataDir);
        if (res && !res.skipped && res.file_path) {
          uploadBackupToCloud(db, dataDir, { filePath: res.file_path, fileName: res.file_name, folder: 'automaticos' }).catch(() => {});
        }
      } catch (_err) {
        // Nao derruba servidor em falha de backup agendado
      }
    };
    const runBgUpdaterCheck = () => {
      try {
        if (!getUpdaterConfig(db).auto_check_on_start) return;
        checkSystemUpdate(db, options.rootDir || __dirname, { dataDir, stageInBackground: true })
          .then((res) => {
            if (res && res.update_available) {
              syncHub.broadcast('updater:available', {
                latest_version: res.latest_version,
                staged: Boolean(res.staged && res.staged.ready)
              });
            }
          })
          .catch(() => {});
      } catch (_err) {
        // Ignora offline
      }
    };

    autoBackupTimer = setInterval(runBgAutoBackup, 15 * 60 * 1000);
    if (typeof autoBackupTimer.unref === 'function') autoBackupTimer.unref();

    updaterStartupTimer = setTimeout(runBgUpdaterCheck, 10000);
    if (typeof updaterStartupTimer.unref === 'function') updaterStartupTimer.unref();

    updaterIntervalTimer = setInterval(runBgUpdaterCheck, 6 * 3600 * 1000);
    if (typeof updaterIntervalTimer.unref === 'function') updaterIntervalTimer.unref();
  }

  async function start(port, host) {
    if (bgEnabled && options.autoApplyScheduledUpdate !== false) {
      try {
        const bootUpdate = await applyScheduledUpdateOnBootIfDue(db, dataDir, options.rootDir || __dirname);
        if (bootUpdate && bootUpdate.applied) {
          console.log(`[CTI Pro] Atualizacao agendada v${bootUpdate.result?.version || ''} aplicada na abertura. Reiniciando (codigo 75)...`);
          clearInterval(walTimer);
          if (autoBackupTimer) clearInterval(autoBackupTimer);
          if (updaterStartupTimer) clearTimeout(updaterStartupTimer);
          if (updaterIntervalTimer) clearInterval(updaterIntervalTimer);
          try { db.close(); } catch (_err) {}
          process.exit(75);
        }
      } catch (err) {
        console.error('[CTI Pro] Falha ao aplicar atualizacao agendada no boot:', err.message);
      }
    }

    const lanCfg = lanService.getLanConfig(db);
    const targetPort = port !== undefined ? Number(port) : Number(options.port || process.env.PORT || lanCfg.serverPort || 3000);
    const targetHost = host || (lanCfg.lanEnabled ? '0.0.0.0' : '127.0.0.1');

    await new Promise((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(targetPort, targetHost, () => {
        httpServer.removeListener('error', reject);
        resolve();
      });
    });
    return getPort();
  }

  async function stop() {
    clearInterval(walTimer);
    if (autoBackupTimer) clearInterval(autoBackupTimer);
    if (updaterStartupTimer) clearTimeout(updaterStartupTimer);
    if (updaterIntervalTimer) clearInterval(updaterIntervalTimer);
    authService.sessionStore.clear();
    await syncHub.close();
    await new Promise((resolve) => httpServer.close(() => resolve()));
    try {
      db.close();
    } catch (_err) {
      // Ignora erro se banco ja fechado
    }
  }

  return {
    app,
    httpServer,
    db,
    dbPath,
    dataDir,
    driverName,
    syncHub,
    authService,
    start,
    stop
  };
}

if (require.main === module) {
  const server = createAppServer();
  server
    .start()
    .then((boundPort) => {
      const lanCfg = lanService.getLanConfig(server.db);
      const lan = lanService.detectLanInterfaces(lanCfg.preferredIp);
      console.log('====================================================================');
      console.log('  CTI PRO CRM - SERVIDOR LOCAL-FIRST ATIVO');
      console.log(`  Driver SQLite : ${server.driverName}`);
      console.log(`  Banco Central : ${server.dbPath}`);
      console.log(`  Acesso Local  : http://localhost:${boundPort}`);
      console.log(
        lanCfg.lanEnabled
          ? `  Acesso LAN    : http://${lan.primaryIp}:${boundPort} (${lan.primaryInterface})`
          : '  Acesso LAN    : Desativado (Somente localhost)'
      );
      console.log('====================================================================');
    })
    .catch((err) => {
      console.error('[FATAL] Nao foi possivel iniciar o servidor:', err.message);
      process.exit(1);
    });

  const shutdown = async () => {
    await server.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = {
  createAppServer
};
