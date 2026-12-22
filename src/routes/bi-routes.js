'use strict';

const express = require('express');
const { requireOperator, requireGestao } = require('../middleware/security-middleware');
const {
  getDashboardPulse,
  hideQueueOrderToday,
  unhideQueueOrder,
  unhideAllQueueToday
} = require('../services/dashboard-pulse-service');
const {
  getOpsAndQualityMetrics,
  simulateWhatIfScenario,
  simulateProfitGoalReverse
} = require('../services/bi-ops-quality-service');
const { getBiAnnualSummary } = require('../services/bi-annual-summary-service');
const { getClosingSummary, generateClosingPdfBuffer } = require('../services/closing-summary-service');
const { refreshInsights, listInsights, setInsightStatus } = require('../services/insights-engine-service');
const { getAiConfig, saveAiConfig, buildAnonymizedContext, askAiAssistant, listAiHistory } = require('../services/ai-provider-service');
const {
  getBiDashboard,
  simulatePriceAdjustment,
  compareMultiPeriods,
  updateBiGoals
} = require('../services/bi-analytics-service');
const { computePredictiveForecast } = require('../services/bi-forecast-service');
const {
  importLegacySpreadsheet,
  listImportedLegacyPeriods,
  deactivateLegacyPeriod
} = require('../services/bi-importer-service');
const {
  generateBiPdfBuffer,
  generateBiXlsxBuffer,
  generateBiCsvString
} = require('../services/bi-export-service');
const {
  getLocalAiConfig,
  saveLocalAiConfig,
  listLocalAiModels,
  analyzeWithLocalAi
} = require('../services/local-ai-service');

function actorFromReq(req) {
  return {
    id: req.operator?.id || null,
    nome: req.operator?.nome || 'SISTEMA',
    ipOrigem: req.clientIp || '127.0.0.1'
  };
}

function createBiRouter({ db, rootDir, dataDir, syncHub }) {
  const router = express.Router();

  router.get('/dashboard/pulse', requireOperator, (req, res, next) => {
    try {
      const includeExecutive = req.operator?.perfil === 'GESTAO' || Boolean(req.gestaoElevated);
      res.json(getDashboardPulse(db, {
        dominio: req.query?.dominio || 'ALL',
        includeExecutive,
        page: req.query?.page || 1,
        pageSize: req.query?.pageSize || 10,
        showHidden: req.query?.showHidden === '1' || req.query?.showHidden === 'true',
        search: req.query?.search || ''
      }));
    } catch (err) {
      next(err);
    }
  });

  router.post('/dashboard/queue/:osId/hide-today', requireOperator, (req, res, next) => {
    try {
      res.json(hideQueueOrderToday(db, req.params.osId));
    } catch (err) {
      next(err);
    }
  });

  router.post('/dashboard/queue/:osId/unhide', requireOperator, (req, res, next) => {
    try {
      res.json(unhideQueueOrder(db, req.params.osId));
    } catch (err) {
      next(err);
    }
  });

  router.post('/dashboard/queue/unhide-all', requireOperator, (_req, res, next) => {
    try {
      res.json(unhideAllQueueToday(db));
    } catch (err) {
      next(err);
    }
  });

  router.get('/bi/dashboard', requireGestao, (req, res, next) => {
    try {
      res.json(getBiDashboard(db, req.query || {}));
    } catch (err) {
      next(err);
    }
  });

  router.get('/bi/annual-summary', requireGestao, (req, res, next) => {
    try {
      res.json(getBiAnnualSummary(db, req.query || {}));
    } catch (err) {
      next(err);
    }
  });

  router.get('/closing/summary', requireGestao, (req, res, next) => {
    try {
      res.json(getClosingSummary(db, req.query || {}));
    } catch (err) {
      next(err);
    }
  });

  router.get('/closing/export/pdf', requireGestao, (req, res, next) => {
    try {
      const period = String(req.query?.period || 'month').toLowerCase();
      const buf = generateClosingPdfBuffer(db, req.query || {});
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="fechamento-${period}.pdf"`);
      res.send(buf);
    } catch (err) {
      next(err);
    }
  });

  router.get('/insights', requireGestao, (req, res, next) => {
    try {
      res.json(listInsights(db, req.query || {}));
    } catch (err) {
      next(err);
    }
  });

  router.post('/insights/refresh', requireGestao, (req, res, next) => {
    try {
      const body = req.body || {};
      res.json(refreshInsights(db, body, { forceReset: Boolean(body.forceReset), status: body.status || 'ativo' }));
    } catch (err) {
      next(err);
    }
  });

  router.post('/insights/:id/status', requireGestao, (req, res, next) => {
    try {
      res.json(setInsightStatus(db, req.params.id, req.body?.status));
    } catch (err) {
      next(err);
    }
  });

  router.get('/bi/ops-quality', requireGestao, (req, res, next) => {
    try {
      res.json(getOpsAndQualityMetrics(db, req.query || {}));
    } catch (err) {
      next(err);
    }
  });

  router.post('/bi/simulate-whatif', requireGestao, (req, res, next) => {
    try {
      res.json(simulateWhatIfScenario(db, req.body || {}));
    } catch (err) {
      next(err);
    }
  });

  router.post('/bi/simulate-profit-goal', requireGestao, (req, res, next) => {
    try {
      res.json(simulateProfitGoalReverse(db, req.body || {}));
    } catch (err) {
      next(err);
    }
  });

  router.get('/bi/forecast', requireGestao, (req, res, next) => {
    try {
      res.json(computePredictiveForecast(db, req.query || {}));
    } catch (err) {
      next(err);
    }
  });

  router.post('/bi/compare', requireGestao, (req, res, next) => {
    try {
      res.json(compareMultiPeriods(db, req.body || {}));
    } catch (err) {
      next(err);
    }
  });

  router.post('/bi/simulate', requireGestao, (req, res, next) => {
    try {
      res.json(simulatePriceAdjustment(db, req.body || {}));
    } catch (err) {
      next(err);
    }
  });

  router.put('/bi/goals', requireGestao, (req, res, next) => {
    try {
      const goals = updateBiGoals(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('bi:updated', { action: 'goals' });
      res.json({ ok: true, goals });
    } catch (err) {
      next(err);
    }
  });

  router.get('/bi/legacy', requireGestao, (_req, res) => {
    res.json(listImportedLegacyPeriods(db, rootDir));
  });

  router.post('/bi/import', requireGestao, (req, res, next) => {
    try {
      const result = importLegacySpreadsheet(db, { ...(req.body || {}), rootDir }, actorFromReq(req));
      if (!result.dry_run) {
        syncHub?.broadcast('bi:updated', { action: 'legacy_imported', count: result.periodos_importados });
        syncHub?.broadcast('clients:updated', { action: 'historico_synced' });
      }
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/bi/legacy/:id', requireGestao, (req, res, next) => {
    try {
      const resDel = deactivateLegacyPeriod(db, req.params.id, actorFromReq(req));
      syncHub?.broadcast('bi:updated', { action: 'legacy_removed', id: resDel.id });
      res.json(resDel);
    } catch (err) {
      next(err);
    }
  });

  router.get('/bi/export/pdf', requireGestao, (req, res, next) => {
    try {
      const buf = generateBiPdfBuffer(db, req.query || {});
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="cti-pro-bi.pdf"');
      res.send(buf);
    } catch (err) {
      next(err);
    }
  });

  router.get('/bi/export/xlsx', requireGestao, (req, res, next) => {
    try {
      const buf = generateBiXlsxBuffer(db, req.query || {});
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="cti-pro-bi.xlsx"');
      res.send(buf);
    } catch (err) {
      next(err);
    }
  });

  router.get('/bi/export/csv', requireGestao, (req, res, next) => {
    try {
      const csv = generateBiCsvString(db, req.query || {});
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="cti-pro-bi.csv"');
      res.send(csv);
    } catch (err) {
      next(err);
    }
  });

  router.get('/ai-local/config', requireGestao, (_req, res) => {
    res.json({ config: getLocalAiConfig(db) });
  });

  router.put('/ai-local/config', requireGestao, (req, res, next) => {
    try {
      const config = saveLocalAiConfig(db, req.body || {}, actorFromReq(req));
      res.json({ ok: true, config });
    } catch (err) {
      next(err);
    }
  });

  router.post('/ai-local/models', requireGestao, async (req, res, next) => {
    try {
      res.json(await listLocalAiModels(db, req.body || null));
    } catch (err) {
      next(err);
    }
  });

  router.post('/ai-local/analyze', requireGestao, async (req, res, next) => {
    try {
      res.json(await analyzeWithLocalAi(db, req.body || {}, actorFromReq(req)));
    } catch (err) {
      next(err);
    }
  });

  router.get('/ai/config', requireGestao, (_req, res) => {
    res.json({ config: getAiConfig(db) });
  });

  router.put('/ai/config', requireGestao, (req, res, next) => {
    try {
      const config = saveAiConfig(db, dataDir, req.body || {}, actorFromReq(req));
      res.json({ ok: true, config });
    } catch (err) {
      next(err);
    }
  });

  router.get('/ai/context-preview', requireGestao, (req, res, next) => {
    try {
      const context = buildAnonymizedContext(db, { modulo: req.query?.modulo || 'GERAL', query: req.query || {} });
      res.json({ context });
    } catch (err) {
      next(err);
    }
  });

  router.get('/ai/history', requireGestao, (req, res) => {
    res.json(listAiHistory(db, req.query?.limit || 20));
  });

  router.post('/ai/ask', requireGestao, async (req, res, next) => {
    try {
      res.json(await askAiAssistant(db, dataDir, req.body || {}, actorFromReq(req)));
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = {
  createBiRouter
};
