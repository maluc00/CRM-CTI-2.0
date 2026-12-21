'use strict';

const express = require('express');
const { requireOperator, requireGestao } = require('../middleware/security-middleware');
const { getSimStatus, enterSimMode, exitSimMode, deleteSimDb } = require('../services/sim-engine-service');

function createSimRouter({ db, dataDir, syncHub }) {
  const router = express.Router();

  router.get('/system/simulator/status', requireOperator, (_req, res) => {
    res.json(getSimStatus(dataDir));
  });

  router.post('/system/simulator/generate', requireGestao, (req, res, next) => {
    try {
      const status = enterSimMode({
        db,
        dataDir,
        rawParams: req.body || {},
        fallbackOpId: req.operator?.id || 1
      });
      syncHub?.broadcast('state:refresh', { reason: 'simulator_entered' });
      res.status(201).json({ ok: true, ...status });
    } catch (err) {
      next(err);
    }
  });

  router.post('/system/simulator/exit', requireGestao, (_req, res, next) => {
    try {
      const status = exitSimMode({ db, dataDir });
      syncHub?.broadcast('state:refresh', { reason: 'simulator_exited' });
      res.json({ ok: true, ...status });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/system/simulator', requireGestao, (_req, res, next) => {
    try {
      const status = deleteSimDb({ db, dataDir });
      syncHub?.broadcast('state:refresh', { reason: 'simulator_deleted' });
      res.json({ ok: true, ...status });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createSimRouter };
