'use strict';

const express = require('express');
const { requireGestao } = require('../middleware/security-middleware');
const {
  updateVaultConfig,
  createLightningBackup,
  createIncrementalMediaBackup,
  recycleDeliveredMedia,
  restoreEncryptedBackup,
  listVaultBackups,
  getSafeBackupFilePath
} = require('../services/backup-vault-service');
const {
  getUpdaterStatus,
  updateUpdaterConfig,
  checkSystemUpdate,
  applySystemUpdate
} = require('../services/updater-service');

function actorFromReq(req) {
  return {
    id: req.operator?.id || null,
    nome: req.operator?.nome || 'SISTEMA',
    ipOrigem: req.clientIp || '127.0.0.1'
  };
}

function createVaultUpdaterRouter({ db, dataDir, rootDir, syncHub, onRequestRestart }) {
  const router = express.Router();

  // --- Cofre Criptografado AES-256-GCM (.ctibkp) & Espelhamento Nuvem ---
  router.get('/vault/backups', requireGestao, (_req, res) => {
    res.json(listVaultBackups(db, dataDir));
  });

  router.put('/vault/config', requireGestao, (req, res, next) => {
    try {
      const config = updateVaultConfig(db, dataDir, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('vault:updated', { action: 'config' });
      res.json({ ok: true, config });
    } catch (err) {
      next(err);
    }
  });

  router.post('/vault/backup/lightning', requireGestao, (req, res, next) => {
    try {
      const result = createLightningBackup(db, dataDir, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('vault:updated', { action: 'backup_db', file_name: result.file_name });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/vault/backup/media', requireGestao, (req, res, next) => {
    try {
      const result = createIncrementalMediaBackup(db, dataDir, req.body || {}, actorFromReq(req));
      if (!result.skipped) {
        syncHub?.broadcast('vault:updated', { action: 'backup_media', file_name: result.file_name });
      }
      res.status(result.skipped ? 200 : 201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/vault/media/recycle', requireGestao, (req, res, next) => {
    try {
      const result = recycleDeliveredMedia(db, dataDir, req.body || {}, actorFromReq(req));
      if (!result.dry_run) {
        syncHub?.broadcast('vault:updated', { action: 'recycle_media', removed: result.removed_count });
      }
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/vault/restore', requireGestao, (req, res, next) => {
    try {
      const result = restoreEncryptedBackup(db, dataDir, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('vault:restored', { restored_from: result.restored_from });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/vault/download/:fileName', requireGestao, (req, res, next) => {
    try {
      const filePath = getSafeBackupFilePath(dataDir, req.params.fileName);
      res.download(filePath);
    } catch (err) {
      next(err);
    }
  });

  // --- Auto-Updater Seguro (GitHub Releases / Manifest JSON / ZIP) ---
  router.get('/updater/status', requireGestao, (_req, res) => {
    res.json(getUpdaterStatus(db, rootDir));
  });

  router.put('/updater/config', requireGestao, (req, res, next) => {
    try {
      const config = updateUpdaterConfig(db, req.body || {}, actorFromReq(req));
      res.json({ ok: true, config });
    } catch (err) {
      next(err);
    }
  });

  router.post('/updater/check', requireGestao, async (req, res, next) => {
    try {
      const check = await checkSystemUpdate(db, rootDir, req.body || {});
      res.json(check);
    } catch (err) {
      next(err);
    }
  });

  router.post('/updater/apply', requireGestao, async (req, res, next) => {
    try {
      const result = await applySystemUpdate(db, dataDir, rootDir, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('updater:applied', { version: result.version, applied_count: result.applied_count });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/updater/restart', requireGestao, (_req, res) => {
    res.status(202).json({
      ok: true,
      exit_code: 75,
      message: 'Reiniciando servidor via iniciar.bat...'
    });
    if (typeof onRequestRestart === 'function') {
      const timer = setTimeout(() => {
        try {
          onRequestRestart();
        } catch (_err) {
          // Ignora falha secundaria de restart
        }
      }, 150);
      if (typeof timer.unref === 'function') timer.unref();
    }
  });

  return router;
}

module.exports = {
  createVaultUpdaterRouter
};
