'use strict';

const express = require('express');
const { requireOperator, requireGestao } = require('../middleware/security-middleware');
const {
  listClientsPaginated,
  findClientByPhone,
  getClientDossier,
  createClient,
  updateClient,
  softDeleteClient,
  addClientPhone,
  removeClientPhone
} = require('../services/clients-service');
const {
  listClientBadges,
  saveClientBadge,
  deleteClientBadge,
  toggleClientManualBadge
} = require('../services/client-badges-service');

function actorFromReq(req) {
  return {
    id: req.operator?.id || null,
    nome: req.operator?.nome || 'SISTEMA',
    ipOrigem: req.clientIp || '127.0.0.1'
  };
}

function createClientsRouter({ db, syncHub }) {
  const router = express.Router();

  router.get('/clients', requireOperator, (req, res) => {
    const result = listClientsPaginated(db, {
      search: req.query.search,
      letter: req.query.letter,
      badge: req.query.badge,
      sort: req.query.sort,
      page: req.query.page,
      pageSize: req.query.pageSize,
      limit: req.query.limit
    });
    res.json(result);
  });

  router.get('/clients/badges', requireOperator, (req, res) => {
    const includeInactive = String(req.query.includeInactive || '') === '1';
    res.json({ badges: listClientBadges(db, { includeInactive }) });
  });

  router.post('/clients/badges', requireOperator, (req, res, next) => {
    try {
      const badge = saveClientBadge(db, req.body || {}, null, actorFromReq(req));
      syncHub?.broadcast('clients:updated', { action: 'badge_created', id: badge.id });
      res.status(201).json({ ok: true, badge });
    } catch (err) {
      next(err);
    }
  });

  router.put('/clients/badges/:badgeId', requireOperator, (req, res, next) => {
    try {
      const badge = saveClientBadge(db, req.body || {}, req.params.badgeId, actorFromReq(req));
      syncHub?.broadcast('clients:updated', { action: 'badge_updated', id: badge.id });
      res.json({ ok: true, badge });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/clients/badges/:badgeId', requireOperator, (req, res, next) => {
    try {
      const result = deleteClientBadge(db, req.params.badgeId, actorFromReq(req));
      syncHub?.broadcast('clients:updated', { action: 'badge_deleted', id: result.id });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/clients/:id/badges', requireOperator, (req, res, next) => {
    try {
      const body = req.body || {};
      const result = toggleClientManualBadge(db, req.params.id, body.codigo, Boolean(body.active), actorFromReq(req));
      syncHub?.broadcast('clients:updated', { action: 'badge_toggled', id: Number(req.params.id) });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/clients/lookup-phone', requireOperator, (req, res) => {
    const result = findClientByPhone(db, req.query.telefone || req.query.phone || '');
    res.json(result);
  });

  router.get('/clients/:id/dossier', requireOperator, (req, res, next) => {
    try {
      res.json(getClientDossier(db, req.params.id, {
        ordersSearch: req.query.ordersSearch,
        ordersStatus: req.query.ordersStatus,
        ordersPage: req.query.ordersPage,
        ordersPageSize: req.query.ordersPageSize
      }));
    } catch (err) {
      next(err);
    }
  });

  router.post('/clients', requireOperator, (req, res, next) => {
    try {
      const client = createClient(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('clients:updated', { action: 'created', id: client.id });
      res.status(201).json({ ok: true, client });
    } catch (err) {
      next(err);
    }
  });

  router.put('/clients/:id', requireOperator, (req, res, next) => {
    try {
      const client = updateClient(db, req.params.id, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('clients:updated', { action: 'updated', id: client.id });
      res.json({ ok: true, client });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/clients/:id', requireGestao, (req, res, next) => {
    try {
      const result = softDeleteClient(db, req.params.id, actorFromReq(req));
      syncHub?.broadcast('clients:updated', { action: 'deleted', id: result.id });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/clients/:id/phones', requireOperator, (req, res, next) => {
    try {
      const phone = addClientPhone(db, req.params.id, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('clients:updated', { action: 'phone_added', id: Number(req.params.id) });
      res.status(201).json({ ok: true, phone });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/clients/:id/phones/:phoneId', requireOperator, (req, res, next) => {
    try {
      const result = removeClientPhone(db, req.params.id, req.params.phoneId, actorFromReq(req));
      syncHub?.broadcast('clients:updated', { action: 'phone_removed', id: Number(req.params.id) });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = {
  createClientsRouter
};
