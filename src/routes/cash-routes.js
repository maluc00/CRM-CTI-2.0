'use strict';

const express = require('express');
const { requireOperator, requireGestao } = require('../middleware/security-middleware');
const { getFullSettings } = require('../services/settings-service');
const { buildPixPayload, generateQrSvg } = require('../utils/pix-brcode');
const {
  getCashDashboard,
  openCashShift,
  recordCashMovement,
  toggleLedgerReconciled,
  reverseLedgerEntry,
  closeCashShift,
  listClosedShifts,
  getShiftXray
} = require('../services/cash-service');
const { formatBrl } = require('../utils/money');
const { PdfDocBuilder } = require('../services/bi-export-service');
const {
  listPendingOrdersForPdv,
  payOrderFromPdv,
  recordDirectPdvSale
} = require('../services/pdv-service');
const {
  listPayables,
  createPayable,
  updatePayable,
  payPayable,
  cancelPayable,
  getCashProjection15Days
} = require('../services/payables-service');
const {
  listPartners,
  savePartner,
  calculatePartnerCommissions,
  payPartnerCommission
} = require('../services/partners-commission-service');
const {
  getRestockSuggestions,
  scheduleRestockPayable,
  listEquipmentMaintenance,
  saveEquipment,
  deleteEquipment,
  recordEquipmentMaintenance,
  getMonthlyClosingPreview,
  saveMonthlyClosing
} = require('../services/monthly-closing-service');

const {
  getVaultConfig,
  createLightningBackup
} = require('../services/backup-vault-service');

function actorFromReq(req) {
  return {
    id: req.operator?.id || null,
    nome: req.operator?.nome || 'SISTEMA',
    ipOrigem: req.clientIp || '127.0.0.1'
  };
}

function createCashRouter({ db, dataDir, syncHub }) {
  const router = express.Router();

  // --- Caixa Diario & PDV (Operador Balcao / Gestao) ---
  router.get('/cash/dashboard', requireOperator, (_req, res) => {
    res.json(getCashDashboard(db));
  });

  router.post('/cash/open', requireOperator, (req, res, next) => {
    try {
      const dashboard = openCashShift(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('cash:updated', { action: 'opened', id: dashboard.sessao?.id });
      res.status(201).json({ ok: true, ...dashboard });
    } catch (err) {
      next(err);
    }
  });

  router.post('/cash/close', requireOperator, (req, res, next) => {
    try {
      const actor = actorFromReq(req);
      const closed = closeCashShift(db, req.body || {}, actor);
      let autoBackup = { skipped: true };
      if (dataDir) {
        try {
          const vaultCfg = getVaultConfig(db, dataDir);
          if (vaultCfg.auto_backup_on_cash_close !== false) {
            const bkp = createLightningBackup(db, dataDir, { tag: 'fechamento-caixa' }, actor);
            autoBackup = {
              ok: true,
              file_name: bkp.file_name,
              mirror: bkp.mirror
            };
          }
        } catch (bkpErr) {
          autoBackup = { ok: false, error: bkpErr.message };
        }
      }
      syncHub?.broadcast('cash:updated', { action: 'closed', id: closed.sessao?.id });
      res.json({ ok: true, ...closed, auto_backup: autoBackup });
    } catch (err) {
      if (err.code === 'JUSTIFICATIVA_QUEBRA_OBRIGATORIA') {
        return res.status(409).json({
          error: err.message,
          code: err.code,
          esperado_especie: err.esperado_especie,
          contado_especie: err.contado_especie,
          quebra_sobra: err.quebra_sobra
        });
      }
      return next(err);
    }
  });

  router.post('/cash/movement', requireOperator, (req, res, next) => {
    try {
      const result = recordCashMovement(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('cash:updated', { action: 'movement', id: result.ledger.id });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/cash/reconcile/:id', requireOperator, (req, res, next) => {
    try {
      const result = toggleLedgerReconciled(db, req.params.id, actorFromReq(req));
      syncHub?.broadcast('cash:updated', { action: 'reconciled', id: result.id });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.get('/cash/history', requireOperator, (req, res) => {
    res.json({ shifts: listClosedShifts(db, { limit: req.query.limit }) });
  });

  router.get('/cash/shift/:id', requireOperator, (req, res, next) => {
    try {
      res.json(getShiftXray(db, req.params.id));
    } catch (err) {
      next(err);
    }
  });

  router.get('/cash/pending-orders', requireOperator, (req, res) => {
    const orders = listPendingOrdersForPdv(db, {
      search: req.query.search,
      dominio: req.query.dominio,
      limit: req.query.limit
    });
    res.json({ orders });
  });

  router.post('/cash/pdv/pay-order/:id', requireOperator, (req, res, next) => {
    try {
      const result = payOrderFromPdv(db, req.params.id, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('os:updated', { action: 'pdv_payment', id: result.order.id });
      syncHub?.broadcast('cash:updated', { action: 'pdv_payment', os_id: result.order.id });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/cash/pdv/direct-sale', requireOperator, (req, res, next) => {
    try {
      const result = recordDirectPdvSale(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('cash:updated', { action: 'direct_sale' });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.get('/cash/pix-qr', requireOperator, async (req, res, next) => {
    try {
      const settings = getFullSettings(db);
      const pixKey = String(settings.pix_key || '').trim();
      const amount = Number(req.query.amount || 0);
      const txid = String(req.query.txid || '***').trim();
      if (!pixKey) {
        return res.json({ configured: false, pixKey: '', amount, txid, payload: '', qrSvg: '' });
      }
      const payload = buildPixPayload({
        pixKey,
        merchantName: settings.brand_name || 'CTI PRO OFICINA',
        merchantCity: 'BRASIL',
        amount,
        txid
      });
      const qrSvg = await generateQrSvg(payload);
      return res.json({ configured: true, pixKey, amount, txid, payload, qrSvg });
    } catch (err) {
      return next(err);
    }
  });

  // --- Estorno Imutavel, Contas a Pagar & Comissoes (Gestao / PIN) ---
  router.post('/cash/estorno/:id', requireGestao, (req, res, next) => {
    try {
      const result = reverseLedgerEntry(db, req.params.id, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('cash:updated', { action: 'estorno', id: result.estorno.id });
      if (result.estorno.os_id) {
        syncHub?.broadcast('os:updated', { action: 'estorno', id: result.estorno.os_id });
      }
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.get('/payables', requireGestao, (req, res) => {
    res.json({
      contas: listPayables(db, { status: req.query.status }),
      projecao: getCashProjection15Days(db)
    });
  });

  router.post('/payables', requireGestao, (req, res, next) => {
    try {
      const conta = createPayable(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('finance:updated', { action: 'payable_created', id: conta.id });
      res.status(201).json({ ok: true, conta });
    } catch (err) {
      next(err);
    }
  });

  router.put('/payables/:id', requireGestao, (req, res, next) => {
    try {
      const conta = updatePayable(db, req.params.id, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('finance:updated', { action: 'payable_updated', id: conta.id });
      res.json({ ok: true, conta });
    } catch (err) {
      next(err);
    }
  });

  router.post('/payables/:id/pay', requireGestao, (req, res, next) => {
    try {
      const result = payPayable(db, req.params.id, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('finance:updated', { action: 'payable_paid', id: result.conta.id });
      syncHub?.broadcast('cash:updated', { action: 'payable_paid', ledger_id: result.ledger_id });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/payables/:id/cancel', requireGestao, (req, res, next) => {
    try {
      const conta = cancelPayable(db, req.params.id, actorFromReq(req));
      syncHub?.broadcast('finance:updated', { action: 'payable_canceled', id: conta.id });
      res.json({ ok: true, conta });
    } catch (err) {
      next(err);
    }
  });

  router.get('/partners', requireGestao, (req, res) => {
    res.json({
      partners: listPartners(db, { includeInactive: req.query.includeInactive === '1' })
    });
  });

  router.post('/partners', requireGestao, (req, res, next) => {
    try {
      const partner = savePartner(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('partners:updated', { action: 'saved', id: partner.id });
      res.status(201).json({ ok: true, partner });
    } catch (err) {
      next(err);
    }
  });

  router.put('/partners/:id', requireGestao, (req, res, next) => {
    try {
      const partner = savePartner(db, { ...(req.body || {}), id: Number(req.params.id) }, actorFromReq(req));
      syncHub?.broadcast('partners:updated', { action: 'saved', id: partner.id });
      res.json({ ok: true, partner });
    } catch (err) {
      next(err);
    }
  });

  router.get('/partners/commissions', requireGestao, (req, res) => {
    res.json(calculatePartnerCommissions(db, {
      start: req.query.start,
      end: req.query.end,
      base: req.query.base,
      parceiro_id: req.query.parceiro_id
    }));
  });

  router.post('/partners/commissions/pay', requireGestao, (req, res, next) => {
    try {
      const result = payPartnerCommission(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('cash:updated', { action: 'commission_paid', id: result.ledger.id });
      syncHub?.broadcast('partners:updated', { action: 'commission_paid' });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  // --- Central de Custos: Reposicao de Estoque, Equipamentos & Fechamento Mensal ---
  router.get('/costs/restock-suggestions', requireGestao, (_req, res) => {
    res.json(getRestockSuggestions(db));
  });

  router.post('/costs/restock-suggestions/:itemId/schedule', requireGestao, (req, res, next) => {
    try {
      const result = scheduleRestockPayable(db, req.params.itemId, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('finance:updated', { action: 'restock_scheduled', id: result.conta.id });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.get('/costs/equipment', requireGestao, (_req, res) => {
    res.json({ equipamentos: listEquipmentMaintenance(db) });
  });

  router.post('/costs/equipment', requireGestao, (req, res, next) => {
    try {
      const equipamento = saveEquipment(db, req.body || {}, null, actorFromReq(req));
      syncHub?.broadcast('finance:updated', { action: 'equipment_saved', id: equipamento.id });
      res.status(201).json({ ok: true, equipamento });
    } catch (err) {
      next(err);
    }
  });

  router.put('/costs/equipment/:id', requireGestao, (req, res, next) => {
    try {
      const equipamento = saveEquipment(db, req.body || {}, req.params.id, actorFromReq(req));
      syncHub?.broadcast('finance:updated', { action: 'equipment_saved', id: equipamento.id });
      res.json({ ok: true, equipamento });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/costs/equipment/:id', requireGestao, (req, res, next) => {
    try {
      const result = deleteEquipment(db, req.params.id, actorFromReq(req));
      syncHub?.broadcast('finance:updated', { action: 'equipment_deleted', id: Number(req.params.id) });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/costs/equipment/:id/maintenance', requireGestao, (req, res, next) => {
    try {
      const result = recordEquipmentMaintenance(db, req.params.id, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('finance:updated', { action: 'equipment_maintenance', id: result.equipamento.id });
      if (req.body?.pagar_agora) syncHub?.broadcast('cash:updated', { action: 'payable_paid' });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.get('/costs/monthly-closing', requireGestao, (req, res) => {
    res.json(getMonthlyClosingPreview(db, req.query.competencia));
  });

  router.get('/costs/monthly-closing/pdf', requireGestao, (req, res) => {
    const data = getMonthlyClosingPreview(db, req.query.competencia);
    const settings = getFullSettings(db);
    const brand = settings.brand_name || 'CTI Pro Oficina';
    const ent = data.entradas || {};
    const sai = data.saidas || {};
    const rs = data.resultado || {};
    const totalSaiu = Number(sai.despesas_pagas || 0) + Number(sai.custo_bom || 0) + Number(sai.comissoes_pagas || 0) + Number(sai.custo_nao_qualidade || 0) + Number(ent.taxas_cartao || 0);

    const doc = new PdfDocBuilder();
    doc.newPage();
    doc.addLine(`${brand} - Extrato do Mes (${data.competencia})`, 'F2', 14, 20, 42, '0.08 0.08 0.10');
    doc.addLine(settings.brand_slogan || 'Resumo financeiro em regime de caixa', 'F1', 9, 16, 42, '0.40 0.39 0.37');
    doc.addSectionTitle('Resumo Direto');
    doc.addKvPair('Entrou na oficina (+)', formatBrl(ent.receita_bruta || 0), 'Pos taxas', formatBrl(ent.receita_liquida || 0));
    doc.addKvPair('Total que saiu (-)', formatBrl(totalSaiu), 'Contas em aberto', formatBrl(sai.despesas_pendentes || 0));
    doc.addKvPair('Sobrou no bolso (=)', formatBrl(rs.lucro_liquido || 0), 'Margem liquida', `${Number(rs.margem_pct || 0).toFixed(1)}%`);

    doc.addSectionTitle('Detalhamento das Saidas');
    doc.addRowCols([{ x: 44, text: 'Materiais e Insumos (OS)', max: 40 }, { x: 430, text: `- ${formatBrl(sai.custo_bom || 0)}`, max: 20 }]);
    doc.addRowCols([{ x: 44, text: 'Taxas da Maquininha / PIX', max: 40 }, { x: 430, text: `- ${formatBrl(ent.taxas_cartao || 0)}`, max: 20 }]);
    doc.addRowCols([{ x: 44, text: 'Contas e Despesas Pagas', max: 40 }, { x: 430, text: `- ${formatBrl(sai.despesas_pagas || 0)}`, max: 20 }]);
    doc.addRowCols([{ x: 44, text: 'Comissoes e Retrabalhos', max: 40 }, { x: 430, text: `- ${formatBrl(Number(sai.comissoes_pagas || 0) + Number(sai.custo_nao_qualidade || 0))}`, max: 20 }]);

    const cats = sai.pagas_por_categoria || [];
    if (cats.length > 0) {
      doc.addSectionTitle('Contas Pagas por Categoria');
      for (const c of cats) {
        doc.addRowCols([
          { x: 44, text: `${c.categoria} (${c.qtd})`, max: 40 },
          { x: 430, text: formatBrl(c.total || 0), max: 20 }
        ]);
      }
    }

    const pdf = doc.buildBuffer(brand);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="extrato-${String(data.competencia || 'mes').replace(/[^0-9-]/g, '')}.pdf"`);
    res.send(pdf);
  });

  router.post('/costs/monthly-closing', requireGestao, (req, res, next) => {
    try {
      const closing = saveMonthlyClosing(db, req.body || {}, actorFromReq(req));
      syncHub?.broadcast('finance:updated', { action: 'monthly_closing_saved', competencia: closing.competencia });
      res.status(201).json({ ok: true, ...closing });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = {
  createCashRouter
};
