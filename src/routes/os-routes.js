'use strict';

const express = require('express');
const { requireOperator } = require('../middleware/security-middleware');
const {
  lookupCatalog,
  createQuickCatalogItem,
  listAttributes,
  learnAttribute
} = require('../services/catalog-lookup-service');
const {
  previewNextOsCode,
  getOrderById,
  listOrdersPaginated,
  createOrder,
  createQuickBatchOrders,
  amendOrder,
  createReworkOrder
} = require('../services/os-service');
const { transitionOrderStatus } = require('../services/os-fsm');
const { saveOrderPhoto, deleteOrderPhoto } = require('../services/os-media-service');

function actorFromReq(req) {
  return {
    id: req.operator?.id || null,
    nome: req.operator?.nome || 'SISTEMA',
    ipOrigem: req.clientIp || '127.0.0.1'
  };
}

function createOsRouter({ db, dataDir, syncHub }) {
  const router = express.Router();

  router.get('/catalog/lookup', requireOperator, (req, res) => {
    res.json(lookupCatalog(db, {
      search: req.query.search,
      tipo: req.query.tipo,
      dominio: req.query.dominio,
      limit: req.query.limit
    }));
  });

  router.post('/catalog/quick-item', requireOperator, (req, res, next) => {
    try {
      const item = createQuickCatalogItem(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('catalog:updated', { action: 'quick_item', id: item.id });
      res.status(201).json({ ok: true, item });
    } catch (err) {
      next(err);
    }
  });

  router.get('/catalog/attributes', requireOperator, (req, res) => {
    res.json({
      attributes: listAttributes(db, {
        categoria: req.query.categoria,
        dominio: req.query.dominio
      })
    });
  });

  router.post('/catalog/attributes', requireOperator, (req, res, next) => {
    try {
      const attribute = learnAttribute(db, req.body || {});
      res.status(201).json({ ok: true, attribute });
    } catch (err) {
      next(err);
    }
  });

  router.get('/os/next-code', requireOperator, (_req, res) => {
    res.json({ codigo_os: previewNextOsCode(db) });
  });

  router.get('/os', requireOperator, (req, res) => {
    const result = listOrdersPaginated(db, {
      scope: req.query.scope,
      status: req.query.status,
      dominio: req.query.dominio,
      search: req.query.search,
      date_from: req.query.date_from,
      date_to: req.query.date_to,
      sort: req.query.sort,
      page: req.query.page,
      pageSize: req.query.pageSize || req.query.limit
    });
    res.json(result);
  });

  router.get('/os/:idOrCode', requireOperator, (req, res, next) => {
    try {
      res.json({ order: getOrderById(db, req.params.idOrCode) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/os', requireOperator, (req, res, next) => {
    try {
      const result = createOrder(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('os:updated', { action: 'created', id: result.order.id });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/os/batch', requireOperator, (req, res, next) => {
    try {
      const result = createQuickBatchOrders(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('os:updated', { action: 'batch_created', count: result.count });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.put('/os/:id', requireOperator, (req, res, next) => {
    try {
      const result = amendOrder(db, req.params.id, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('os:updated', { action: 'amended', id: result.order.id });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/os/:id/status', requireOperator, (req, res, next) => {
    try {
      const result = transitionOrderStatus(db, req.params.id, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('os:updated', { action: 'status', id: result.order.id, status: result.order.status });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/os/:id/retrabalho', requireOperator, (req, res, next) => {
    try {
      const result = createReworkOrder(db, req.params.id, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('os:updated', { action: 'rework_created', id: result.order.id });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/os/:id/fotos', requireOperator, (req, res, next) => {
    try {
      const foto = saveOrderPhoto(db, dataDir, req.params.id, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('os:updated', { action: 'photo_added', id: Number(req.params.id) });
      res.status(201).json({ ok: true, foto });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/os/:id/fotos/:fotoId', requireOperator, (req, res, next) => {
    try {
      const result = deleteOrderPhoto(db, dataDir, req.params.id, req.params.fotoId, actorFromReq(req));
      syncHub?.broadcast('os:updated', { action: 'photo_removed', id: Number(req.params.id) });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = {
  createOsRouter
};
