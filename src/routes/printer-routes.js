'use strict';

const express = require('express');
const { requireOperator } = require('../middleware/security-middleware');
const { getOrderById } = require('../services/os-service');
const { getFullSettings } = require('../services/settings-service');
const lanService = require('../services/lan-service');
const {
  listWindowsPrinters,
  buildPrintPayload,
  printOrder
} = require('../services/printer-service');

function actorFromReq(req) {
  return {
    id: req.operator?.id || null,
    nome: req.operator?.nome || 'SISTEMA',
    ipOrigem: req.clientIp || '127.0.0.1'
  };
}

function resolveBaseUrl(db, getPort) {
  const lanCfg = lanService.getLanConfig(db);
  const netInfo = lanService.detectLanInterfaces(lanCfg.preferredIp);
  const port = getPort();
  const host = lanCfg.lanEnabled && netInfo.hasLan ? netInfo.primaryIp : 'localhost';
  return `http://${host}:${port}`;
}

function createPrinterRouter({ db, getPort }) {
  const router = express.Router();

  router.get('/printer/windows-printers', requireOperator, async (_req, res) => {
    const printers = await listWindowsPrinters();
    res.json({ printers });
  });

  router.get('/printer/os/:id/preview', requireOperator, async (req, res, next) => {
    try {
      const order = getOrderById(db, req.params.id);
      const settings = getFullSettings(db);
      const baseUrl = resolveBaseUrl(db, getPort);
      const payload = await buildPrintPayload(
        order,
        settings,
        baseUrl,
        req.query.paper_width || null,
        req.query.doc_type || null
      );
      res.json({ ok: true, payload });
    } catch (err) {
      next(err);
    }
  });

  router.post('/printer/os/:id/print', requireOperator, async (req, res, next) => {
    try {
      const order = getOrderById(db, req.params.id);
      const baseUrl = resolveBaseUrl(db, getPort);
      const isGestao = req.operator?.perfil === 'GESTAO' || Boolean(req.gestaoElevated);
      const body = req.body || {};
      const opts = isGestao
        ? {
          paper_width: body.paper_width,
          doc_type: body.doc_type,
          driver: body.driver,
          tcp_host: body.tcp_host,
          tcp_port: body.tcp_port,
          usb_printer_name: body.usb_printer_name,
          auto_cut: body.auto_cut
        }
        : { paper_width: body.paper_width, doc_type: body.doc_type };
      const result = await printOrder(db, order, opts, actorFromReq(req), baseUrl);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = {
  createPrinterRouter
};
