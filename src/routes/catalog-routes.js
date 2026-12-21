'use strict';

const express = require('express');
const { requireGestao } = require('../middleware/security-middleware');
const {
  listCatalogData,
  listScopedMovements,
  getItemHistory,
  saveCatalogItem,
  registerPurchaseCmp,
  registerPurchaseBatch,
  registerStockAdjustment,
  saveCombo,
  deactivateCatalogItem,
  deactivateCombo
} = require('../services/catalog-service');
const {
  saveCatalogPhoto,
  setActiveCatalogPhoto,
  deleteCatalogPhoto
} = require('../services/catalog-media-service');

function actorFromReq(req) {
  return {
    id: req.operator?.id || null,
    nome: req.operator?.nome || 'SISTEMA',
    ipOrigem: req.clientIp || '127.0.0.1'
  };
}

function createCatalogRouter({ db, syncHub, dataDir }) {
  const router = express.Router();

  router.get('/catalog', requireGestao, (req, res) => {
    res.json(listCatalogData(db, req.query.dominio || 'ALL'));
  });

  router.get('/catalog/movements', requireGestao, (req, res) => {
    res.json(listScopedMovements(db, req.query || {}));
  });

  router.get('/catalog/items/:id/history', requireGestao, (req, res, next) => {
    try {
      res.json(getItemHistory(db, req.params.id));
    } catch (err) {
      next(err);
    }
  });

  router.post('/catalog/items/:id/photos', requireGestao, (req, res, next) => {
    try {
      const result = saveCatalogPhoto(db, dataDir, req.params.id, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('catalog:updated', { action: 'photo_added', id: Number(req.params.id) });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/catalog/items/:id/photos/:photoId/activate', requireGestao, (req, res, next) => {
    try {
      const result = setActiveCatalogPhoto(db, req.params.id, req.params.photoId, actorFromReq(req));
      syncHub?.broadcast('catalog:updated', { action: 'photo_activated', id: Number(req.params.id) });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/catalog/items/:id/photos/:photoId', requireGestao, (req, res, next) => {
    try {
      const result = deleteCatalogPhoto(db, dataDir, req.params.id, req.params.photoId, actorFromReq(req));
      syncHub?.broadcast('catalog:updated', { action: 'photo_deleted', id: Number(req.params.id) });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/catalog/items', requireGestao, (req, res, next) => {
    try {
      const item = saveCatalogItem(db, req.body || {}, null, actorFromReq(req));
      syncHub?.broadcast('catalog:updated', { action: 'item_created', id: item.id });
      res.status(201).json({ ok: true, item });
    } catch (err) {
      next(err);
    }
  });

  router.put('/catalog/items/:id', requireGestao, (req, res, next) => {
    try {
      const item = saveCatalogItem(db, req.body || {}, req.params.id, actorFromReq(req));
      syncHub?.broadcast('catalog:updated', { action: 'item_updated', id: item.id });
      res.json({ ok: true, item });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/catalog/items/:id', requireGestao, (req, res, next) => {
    try {
      const result = deactivateCatalogItem(db, req.params.id, actorFromReq(req));
      syncHub?.broadcast('catalog:updated', { action: 'item_deactivated', id: result.id });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/catalog/purchase', requireGestao, (req, res, next) => {
    try {
      const result = registerPurchaseCmp(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('catalog:updated', { action: 'purchase_cmp', id: result.item.id });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/catalog/purchase-batch', requireGestao, (req, res, next) => {
    try {
      const result = registerPurchaseBatch(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('catalog:updated', { action: 'purchase_batch', count: result.count });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/catalog/adjust', requireGestao, (req, res, next) => {
    try {
      const result = registerStockAdjustment(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('catalog:updated', { action: 'stock_adjusted', id: result.item.id });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/catalog/combos', requireGestao, (req, res, next) => {
    try {
      const combo = saveCombo(db, req.body || {}, null, actorFromReq(req));
      syncHub?.broadcast('catalog:updated', { action: 'combo_created', id: combo.id });
      res.status(201).json({ ok: true, combo });
    } catch (err) {
      next(err);
    }
  });

  router.put('/catalog/combos/:id', requireGestao, (req, res, next) => {
    try {
      const combo = saveCombo(db, req.body || {}, req.params.id, actorFromReq(req));
      syncHub?.broadcast('catalog:updated', { action: 'combo_updated', id: combo.id });
      res.json({ ok: true, combo });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/catalog/combos/:id', requireGestao, (req, res, next) => {
    try {
      const result = deactivateCombo(db, req.params.id, actorFromReq(req));
      syncHub?.broadcast('catalog:updated', { action: 'combo_deactivated', id: result.id });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = {
  createCatalogRouter
};
