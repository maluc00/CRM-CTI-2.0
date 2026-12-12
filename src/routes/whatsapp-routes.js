'use strict';

const express = require('express');
const { requireOperator, requireGestao } = require('../middleware/security-middleware');
const { dispatchAssistedItem, cancelQueueItem, processWebhookQueueTick } = require('../services/whatsapp-antiban-service');
const {
  getWhatsappConfig,
  saveWhatsappConfig,
  listTemplates,
  saveTemplate,
  enqueueOrderReadyMessage,
  runAllSixRulers,
  recordNpsResponse,
  listNpsResponses,
  resolveNpsAlert,
  listFilteredQueue
} = require('../services/whatsapp-rulers-service');
const {
  getWhatsappOverview,
  getCommunicationHistory,
  dispatchSmartMessage,
  saveFeaturedTags,
  testApiGatewayConnection
} = require('../services/whatsapp-crm-service');

function actorFromReq(req) {
  return {
    id: req.operator?.id || null,
    nome: req.operator?.nome || 'SISTEMA',
    ipOrigem: req.clientIp || '127.0.0.1'
  };
}

function createWhatsappRouter({ db, syncHub }) {
  const router = express.Router();

  // --- Balcao & Gestao: Hub CRM WhatsApp Unificado ---
  router.get('/whatsapp/overview', requireOperator, (_req, res) => {
    res.json(getWhatsappOverview(db));
  });

  router.get('/whatsapp/history', requireOperator, (req, res) => {
    res.json({
      items: getCommunicationHistory(db, {
        search: req.query.search,
        categoria: req.query.categoria,
        limit: req.query.limit
      })
    });
  });

  router.post('/whatsapp/send', requireOperator, async (req, res, next) => {
    try {
      const result = await dispatchSmartMessage(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('whatsapp:updated', { action: 'sent', id: result.item?.id });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.put('/whatsapp/featured-tags', requireOperator, (req, res, next) => {
    try {
      const tags = saveFeaturedTags(db, req.body?.tags || [], actorFromReq(req));
      res.json({ ok: true, featured_tags: tags });
    } catch (err) {
      next(err);
    }
  });

  router.post('/whatsapp/api/test', requireGestao, async (req, res, next) => {
    try {
      const result = await testApiGatewayConnection(db, req.body || {});
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // --- Balcao: Fila de Avisos & NPS (compatibilidade API) ---
  router.get('/whatsapp/queue', requireOperator, (req, res) => {
    res.json(listFilteredQueue(db, { status: req.query.status, limit: req.query.limit }));
  });

  router.post('/whatsapp/enqueue-os/:id', requireOperator, (req, res, next) => {
    try {
      const item = enqueueOrderReadyMessage(db, req.params.id, actorFromReq(req));
      syncHub?.broadcast('whatsapp:updated', { action: 'enqueued', id: item.id });
      res.status(201).json({ ok: true, item });
    } catch (err) {
      next(err);
    }
  });

  router.post('/whatsapp/queue/:id/dispatch', requireOperator, (req, res, next) => {
    try {
      const result = dispatchAssistedItem(db, req.params.id);
      syncHub?.broadcast('whatsapp:updated', { action: 'dispatched', id: result.item.id });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/whatsapp/queue/:id/cancel', requireOperator, (req, res, next) => {
    try {
      const result = cancelQueueItem(db, req.params.id);
      syncHub?.broadcast('whatsapp:updated', { action: 'canceled', id: result.item.id });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.get('/whatsapp/nps', requireOperator, (req, res) => {
    const items = listNpsResponses(db, { onlyOpenAlerts: req.query.onlyOpenAlerts === '1' });
    const openDetractors = items.filter((n) => n.classificacao === 'DETRATOR' && n.alerta_resolvido === 0).length;
    res.json({ items, open_detractors: openDetractors });
  });

  router.post('/whatsapp/nps', requireOperator, (req, res, next) => {
    try {
      const result = recordNpsResponse(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('whatsapp:updated', { action: 'nps_recorded', id: result.nps.id });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/whatsapp/nps/:id/resolve', requireOperator, (req, res, next) => {
    try {
      const nps = resolveNpsAlert(db, req.params.id, actorFromReq(req));
      syncHub?.broadcast('whatsapp:updated', { action: 'nps_resolved', id: nps.id });
      res.json({ ok: true, nps });
    } catch (err) {
      next(err);
    }
  });

  // --- Gestao: Reguas, Templates & Webhook ---
  router.get('/whatsapp/config', requireGestao, (_req, res) => {
    res.json({ config: getWhatsappConfig(db) });
  });

  router.put('/whatsapp/config', requireGestao, (req, res, next) => {
    try {
      const config = saveWhatsappConfig(db, req.body || {}, actorFromReq(req));
      res.json({ ok: true, config });
    } catch (err) {
      next(err);
    }
  });

  router.get('/whatsapp/templates', requireGestao, (_req, res) => {
    res.json({ templates: listTemplates(db) });
  });

  router.post('/whatsapp/templates', requireGestao, (req, res, next) => {
    try {
      const template = saveTemplate(db, req.body || {}, null, actorFromReq(req));
      res.status(201).json({ ok: true, template });
    } catch (err) {
      next(err);
    }
  });

  router.put('/whatsapp/templates/:id', requireGestao, (req, res, next) => {
    try {
      const template = saveTemplate(db, req.body || {}, req.params.id, actorFromReq(req));
      res.json({ ok: true, template });
    } catch (err) {
      next(err);
    }
  });

  router.post('/whatsapp/run-rulers', requireGestao, (req, res, next) => {
    try {
      const result = runAllSixRulers(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('whatsapp:updated', { action: 'rulers_ran', count: result.enfileirados });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/whatsapp/process-webhook', requireGestao, async (req, res, next) => {
    try {
      const cfg = getWhatsappConfig(db);
      const result = await processWebhookQueueTick(db, cfg, req.body || {});
      syncHub?.broadcast('whatsapp:updated', { action: 'webhook_tick' });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = {
  createWhatsappRouter
};
