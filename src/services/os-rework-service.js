'use strict';

const { roundMoney } = require('../utils/money');
const { logAudit } = require('./audit-service');
const { ValidationError } = require('./settings-service');
const { deductOrderBomAndProducts } = require('./os-bom-service');

function buildReworkOrder(db, sourceOsId, payload = {}, actor = {}, helpers = {}) {
  const { getOrderById, previewNextOsCode } = helpers;
  const source = getOrderById(db, sourceOsId);
  if (source.status === 'CANCELADA') {
    throw new ValidationError('Não é possível abrir garantia de uma OS cancelada.');
  }
  if (Number(source.eh_garantia) === 1) {
    throw new ValidationError('Não é possível abrir retrabalho em cima de uma OS que já é garantia.');
  }
  const openRework = db.prepare(
    `SELECT id, codigo_os FROM ordens_servico
     WHERE os_origem_garantia_id = ? AND ativo = 1 AND eh_garantia = 1
       AND status NOT IN ('ENTREGUE', 'CANCELADA')
     ORDER BY id DESC LIMIT 1`
  ).get(source.id);
  if (openRework) {
    const err = new Error(`Já existe uma garantia em aberto (${openRework.codigo_os}) para ${source.codigo_os}.`);
    err.statusCode = 409;
    err.code = 'RETRABALHO_DUPLICADO';
    err.existing_os_id = openRework.id;
    err.existing_codigo_os = openRework.codigo_os;
    throw err;
  }

  const causa = String(payload.causa_raiz_retrabalho || '').trim();
  if (causa.length < 3) throw new ValidationError('Informe a causa raiz do retrabalho/garantia (min. 3 caracteres).');

  let selectedItems = source.itens;
  if (Array.isArray(payload.item_ids)) {
    const idSet = new Set(payload.item_ids.map((x) => Number(x)));
    selectedItems = source.itens.filter((it) => idSet.has(Number(it.id)));
    if (selectedItems.length === 0) {
      throw new ValidationError('Selecione ao menos um item da OS original para abrir o retrabalho.');
    }
  }

  let stockAlerts = [];
  const newId = db.transaction(() => {
    const codigoOs = previewNextOsCode(db);
    const nowSql = db.prepare("SELECT datetime('now', 'localtime') AS ts").get().ts;
    const info = db.prepare(
      `INSERT INTO ordens_servico (
        codigo_os, cliente_id, operador_criacao_id, operador_bancada_id,
        dominio, modo_abertura, status, prioridade_sla, marca_modelo, material_peca,
        medida_aro_ponte_haste, locais_avaria_json, tipo_lente, estado_lentes_json,
        observacoes, eh_garantia, os_origem_garantia_id, causa_raiz_retrabalho,
        valor_total, valor_pago, saldo_devedor, iniciado_bancada_em
      ) VALUES (?, ?, ?, ?, ?, 'COMPLETO', 'BANCADA', 'URGENTE', ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0.00, 0.00, 0.00, ?)`
    ).run(
      codigoOs, source.cliente_id, actor.id || null, actor.id || null,
      source.dominio, source.marca_modelo, source.material_peca, source.medida_aro_ponte_haste || '',
      source.locais_avaria_json, source.tipo_lente, source.estado_lentes_json,
      `Retorno em garantia da ${source.codigo_os}: ${causa}`,
      source.id, causa.slice(0, 120), nowSql
    );
    const reworkId = Number(info.lastInsertRowid);
    const ins = db.prepare(
      `INSERT INTO os_itens (os_id, item_id, combo_id, descricao, tipo, dominio, quantidade, valor_unitario, valor_total, custo_unitario_snapshot)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0.00, 0.00, ROUND(?, 2))`
    );
    for (const it of selectedItems) {
      ins.run(reworkId, it.item_id, it.combo_id, `[Garantia] ${it.descricao}`.slice(0, 140), it.tipo, it.dominio, it.quantidade, it.custo_unitario_snapshot);
    }

    const bomRes = deductOrderBomAndProducts(db, reworkId, actor);
    stockAlerts = bomRes.stockAlerts || [];
    const naoQualidade = roundMoney(bomRes.totalBomCost || selectedItems.reduce((a, i) => a + roundMoney(i.custo_unitario_snapshot * i.quantidade), 0));
    db.prepare('UPDATE ordens_servico SET custo_nao_qualidade = ROUND(?, 2) WHERE id = ?').run(naoQualidade, reworkId);

    logAudit(db, {
      operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
      modulo: 'OS', acao: 'ABRIR_RETRABALHO', entidade: 'ordens_servico', entidadeId: reworkId,
      resumo: `${codigoOs} aberta em garantia da ${source.codigo_os} (${selectedItems.length} item(ns) · Causa: ${causa})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
    return reworkId;
  })();

  return { order: getOrderById(db, newId), stockAlerts };
}

module.exports = { buildReworkOrder };
