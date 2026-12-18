'use strict';

const express = require('express');
const { requireGestao } = require('../middleware/security-middleware');
const {
  updateVaultConfig,
  createLightningBackup,
  createCompleteBackup,
  createIncrementalMediaBackup,
  recycleDeliveredMedia,
  restoreEncryptedBackup,
  listVaultBackups,
  getSafeBackupFilePath
} = require('../services/backup-vault-service');
const {
  getCloudConfig,
  updateCloudConfig,
  uploadBackupToCloud,
  testCloudConnection
} = require('../services/cloud-upload-service');
const {
  getUpdaterStatus,
  updateUpdaterConfig,
  checkSystemUpdate,
  applySystemUpdate,
  stageRemoteUpdate,
  setStagedApplyOnNextBoot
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

  router.post('/vault/backup/lightning', requireGestao, async (req, res, next) => {
    try {
      const result = createLightningBackup(db, dataDir, req.body || {}, actorFromReq(req));
      const cloudUpload = await uploadBackupToCloud(db, dataDir, {
        filePath: result.file_path,
        fileName: result.file_name,
        folder: result.folder || 'manuais'
      });
      syncHub?.broadcast('vault:updated', { action: 'backup_db', file_name: result.file_name });
      res.status(201).json({ ok: true, ...result, cloud_upload: cloudUpload });
    } catch (err) {
      next(err);
    }
  });

  router.post('/vault/backup/complete', requireGestao, async (req, res, next) => {
    try {
      const result = createCompleteBackup(db, dataDir, req.body || {}, actorFromReq(req));
      const cloudUpload = await uploadBackupToCloud(db, dataDir, {
        filePath: result.file_path,
        fileName: result.file_name,
        folder: 'manuais'
      });
      syncHub?.broadcast('vault:updated', { action: 'backup_complete', file_name: result.file_name });
      res.status(201).json({ ok: true, ...result, cloud_upload: cloudUpload });
    } catch (err) {
      next(err);
    }
  });

  router.get('/vault/cloud', requireGestao, (_req, res) => {
    res.json({ cloud_config: getCloudConfig(db) });
  });

  router.put('/vault/cloud', requireGestao, (req, res, next) => {
    try {
      const cloud_config = updateCloudConfig(db, dataDir, req.body || {}, actorFromReq(req));
      res.json({ ok: true, cloud_config });
    } catch (err) {
      next(err);
    }
  });

  router.post('/vault/cloud/test', requireGestao, async (req, res, next) => {
    try {
      const result = await testCloudConnection(db, dataDir, req.body || {});
      res.json(result);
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
    res.json(getUpdaterStatus(db, rootDir, dataDir));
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
      const b = req.body || {};
      const check = await checkSystemUpdate(db, rootDir, {
        ...b,
        dataDir,
        stageInBackground: Boolean(b.stage)
      });
      res.json(check);
    } catch (err) {
      next(err);
    }
  });

  router.post('/updater/stage', requireGestao, async (_req, res, next) => {
    try {
      const status = getUpdaterStatus(db, rootDir, dataDir);
      const staged = await stageRemoteUpdate(db, dataDir, status.last_check);
      res.json({ ok: Boolean(staged && staged.ready), staged });
    } catch (err) {
      next(err);
    }
  });

  router.post('/updater/schedule', requireGestao, async (req, res, next) => {
    try {
      const enabled = Boolean(req.body?.apply_on_next_boot);
      let status = getUpdaterStatus(db, rootDir, dataDir);
      if (enabled && (!status.staged || !status.staged.ready) && status.last_check?.update_available) {
        await stageRemoteUpdate(db, dataDir, status.last_check);
      }
      const staged = setStagedApplyOnNextBoot(db, dataDir, enabled);
      syncHub?.broadcast('updater:scheduled', { version: staged.version, apply_on_next_boot: staged.apply_on_next_boot });
      res.json({ ok: true, staged });
    } catch (err) {
      next(err);
    }
  });

  router.post('/updater/apply', requireGestao, async (req, res, next) => {
    try {
      const b = req.body || {};
      const safeOpts = {
        use_staged: Boolean(b.use_staged),
        zip_base64: b.zip_base64,
        file_name: b.file_name,
        download_url: b.download_url,
        expected_sha256: b.expected_sha256,
        target_version: b.target_version
      };
      const result = await applySystemUpdate(db, dataDir, rootDir, safeOpts, actorFromReq(req));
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
