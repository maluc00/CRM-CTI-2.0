'use strict';

const { roundMoney } = require('../utils/money');
const { queryPaymentBreakdownForRange } = require('../utils/payment-breakdown');
const { normalizeIsoDate } = require('../utils/phone');
const { logAudit } = require('./audit-service');
const { ValidationError } = require('./settings-service');
const { createPayable, payPayable } = require('./payables-service');
const { getBiDashboard } = require('./bi-analytics-service');

function getTodayIso(db) {
  return db.prepare("SELECT date('now', 'localtime') AS d").get().d;
}

function addDaysIso(isoDate, days) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!m) return isoDate;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + Number(days || 0)));
  return dt.toISOString().slice(0, 10);
}

function normalizeCompetencia(db, raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) return s;
  return getTodayIso(db).slice(0, 7);
}

function getRestockSuggestions(db) {
  const items = db.prepare(
    `SELECT c.id, c.codigo_sku, c.tipo, c.dominio, c.nome_tecnico, c.unidade,
            ROUND(c.estoque_atual, 3) AS estoque_atual,
            ROUND(c.estoque_minimo, 3) AS estoque_minimo,
            ROUND(c.custo_medio_ponderado, 2) AS custo_medio_ponderado,
            ROUND(c.preco_venda, 2) AS preco_venda,
            COALESCE((
              SELECT SUM(ABS(k.quantidade))
              FROM estoque_movimentacoes k
              WHERE k.item_id = c.id AND k.tipo_movimento IN ('BAIXA_BOM', 'VENDA_PDV')
                AND k.criado_em >= datetime('now', 'localtime', '-30 days')
            ), 0) AS consumo_30d
     FROM catalogo_itens c
     WHERE c.ativo = 1 AND c.tipo IN ('INSUMO', 'PRODUTO')
       AND (c.estoque_atual <= c.estoque_minimo OR (c.estoque_minimo > 0 AND c.estoque_atual <= c.estoque_minimo * 1.25))
     ORDER BY (c.estoque_atual <= 0) DESC, (c.estoque_atual - c.estoque_minimo) ASC, c.nome_tecnico ASC`
  ).all();

  const suggestions = items.map((it) => {
    const estAtual = Number(it.estoque_atual || 0);
    const estMin = Number(it.estoque_minimo || 0);
    const cons30 = Number(it.consumo_30d || 0);
    const target = Math.max(estMin * 2, cons30, estAtual + 1);
    const qtdSug = Math.max(1, Math.ceil(target - estAtual));
    const unitCost = roundMoney(it.custo_medio_ponderado > 0 ? it.custo_medio_ponderado : Number(it.preco_venda || 0) * 0.4);
    const custoEst = roundMoney(qtdSug * unitCost);
    const nivel = estAtual <= 0 || estAtual < estMin ? 'CRITICO' : 'ATENCAO';

    return {
      item_id: it.id,
      codigo_sku: it.codigo_sku,
      nome: it.nome_tecnico,
      unidade: it.unidade || 'UN',
      tipo: it.tipo,
      estoque_atual: estAtual,
      estoque_minimo: estMin,
      consumo_30d: Math.round(cons30 * 100) / 100,
      qtd_sugerida: qtdSug,
      custo_unitario: unitCost,
      custo_estimado: custoEst,
      nivel
    };
  });

  const totalEstimado = roundMoney(suggestions.reduce((acc, s) => acc + s.custo_estimado, 0));
  return { items: suggestions, total_estimado: totalEstimado };
}

function scheduleRestockPayable(db, itemId, payload = {}, actor = {}) {
  const row = db.prepare('SELECT * FROM catalogo_itens WHERE id = ? AND ativo = 1').get(Number(itemId));
  if (!row) {
    const err = new Error('Item de estoque nao encontrado.');
    err.statusCode = 404;
    throw err;
  }
  const qtd = Math.max(1, Math.round(Number(payload.quantidade || 1)));
  const fallbackUnit = Number(row.custo_medio_ponderado || 0) > 0 ? Number(row.custo_medio_ponderado) : Number(row.preco_venda || 0) * 0.4;
  const valor = roundMoney(payload.valor !== undefined ? payload.valor : qtd * fallbackUnit);
  if (valor <= 0) throw new ValidationError('Informe um valor valido para agendar a compra.');

  const vencimento = payload.data_vencimento
    ? normalizeIsoDate(payload.data_vencimento, 'Data de vencimento')
    : addDaysIso(getTodayIso(db), 3);

  const conta = createPayable(db, {
    descricao: `Reposição: ${row.nome_tecnico} (${qtd} ${row.unidade || 'UN'})`,
    categoria: 'REPOSICAO_ESTOQUE',
    valor,
    data_vencimento: vencimento,
    recorrente_mensal: false,
    observacao: `SKU ${row.codigo_sku} | Estoque atual: ${row.estoque_atual}`
  }, actor);

  return { conta, item: row };
}

function listEquipmentMaintenance(db) {
  const today = getTodayIso(db);
  const rows = db.prepare(
    'SELECT * FROM equipamentos_manutencao WHERE ativo = 1 ORDER BY proxima_manutencao_em ASC, id DESC'
  ).all();

  return rows.map((eq) => {
    const nextIso = eq.proxima_manutencao_em || '';
    const diffMs = nextIso ? (new Date(`${nextIso}T00:00:00Z`) - new Date(`${today}T00:00:00Z`)) : null;
    const diasRestantes = diffMs !== null ? Math.round(diffMs / 86400000) : null;
    const status = diasRestantes === null ? 'OK' : (diasRestantes < 0 ? 'ATRASADA' : (diasRestantes <= 7 ? 'PROXIMA' : 'OK'));
    return { ...eq, dias_restantes: diasRestantes, status_manutencao: status };
  });
}

function saveEquipment(db, payload = {}, id = null, actor = {}) {
  const nome = String(payload.nome || '').trim();
  if (nome.length < 2) throw new ValidationError('Informe o nome do equipamento.');
  const categoria = String(payload.categoria || 'OFICINA').trim().toUpperCase().slice(0, 40) || 'OFICINA';
  const intervalo = Math.max(7, Math.min(1825, Number(payload.intervalo_dias || 90)));
  const custo = Math.max(0, roundMoney(payload.custo_estimado || 0));
  const today = getTodayIso(db);
  const ultima = payload.ultima_manutencao_em
    ? normalizeIsoDate(payload.ultima_manutencao_em, 'Ultima manutencao')
    : today;
  const proxima = payload.proxima_manutencao_em
    ? normalizeIsoDate(payload.proxima_manutencao_em, 'Proxima manutencao')
    : addDaysIso(ultima || today, intervalo);
  const obs = String(payload.observacoes || '').trim().slice(0, 240);

  let targetId = id ? Number(id) : null;
  db.transaction(() => {
    if (targetId) {
      db.prepare(
        `UPDATE equipamentos_manutencao
         SET nome = ?, categoria = ?, intervalo_dias = ?, custo_estimado = ROUND(?, 2),
             ultima_manutencao_em = ?, proxima_manutencao_em = ?, observacoes = ?
         WHERE id = ? AND ativo = 1`
      ).run(nome.slice(0, 120), categoria, intervalo, custo, ultima, proxima, obs, targetId);
    } else {
      const info = db.prepare(
        `INSERT INTO equipamentos_manutencao
          (nome, categoria, intervalo_dias, custo_estimado, ultima_manutencao_em, proxima_manutencao_em, observacoes)
         VALUES (?, ?, ?, ROUND(?, 2), ?, ?, ?)`
      ).run(nome.slice(0, 120), categoria, intervalo, custo, ultima, proxima, obs);
      targetId = Number(info.lastInsertRowid);
    }
    logAudit(db, {
      operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
      modulo: 'FINANCEIRO', acao: id ? 'EDITAR_EQUIPAMENTO' : 'CRIAR_EQUIPAMENTO',
      entidade: 'equipamentos_manutencao', entidadeId: targetId,
      resumo: `Equipamento ${nome} (revisao a cada ${intervalo}d)`, ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return db.prepare('SELECT * FROM equipamentos_manutencao WHERE id = ?').get(targetId);
}

function deleteEquipment(db, id, actor = {}) {
  const row = db.prepare('SELECT * FROM equipamentos_manutencao WHERE id = ? AND ativo = 1').get(Number(id));
  if (!row) {
    const err = new Error('Equipamento nao encontrado.');
    err.statusCode = 404;
    throw err;
  }
  db.prepare('UPDATE equipamentos_manutencao SET ativo = 0 WHERE id = ?').run(row.id);
  logAudit(db, {
    operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
    modulo: 'FINANCEIRO', acao: 'REMOVER_EQUIPAMENTO',
    entidade: 'equipamentos_manutencao', entidadeId: row.id,
    resumo: `Equipamento removido: ${row.nome}`, ipOrigem: actor.ipOrigem || '127.0.0.1'
  });
  return { ok: true };
}

function recordEquipmentMaintenance(db, id, payload = {}, actor = {}) {
  const eq = db.prepare('SELECT * FROM equipamentos_manutencao WHERE id = ? AND ativo = 1').get(Number(id));
  if (!eq) {
    const err = new Error('Equipamento nao encontrado.');
    err.statusCode = 404;
    throw err;
  }
  const today = getTodayIso(db);
  const dataManut = payload.data_manutencao
    ? normalizeIsoDate(payload.data_manutencao, 'Data da manutencao')
    : today;
  const proxima = addDaysIso(dataManut, eq.intervalo_dias || 90);
  const custo = Math.max(0, roundMoney(payload.custo !== undefined ? payload.custo : eq.custo_estimado));
  const obs = String(payload.observacao || payload.descricao || '').trim();

  db.prepare(
    'UPDATE equipamentos_manutencao SET ultima_manutencao_em = ?, proxima_manutencao_em = ? WHERE id = ?'
  ).run(dataManut, proxima, eq.id);

  let conta = null;
  if (custo > 0) {
    conta = createPayable(db, {
      descricao: `Manutenção: ${eq.nome}${obs ? ` (${obs.slice(0, 50)})` : ''}`,
      categoria: 'MANUTENCAO_EQUIP',
      valor: custo,
      data_vencimento: dataManut,
      recorrente_mensal: false,
      observacao: obs
    }, actor);
    if (payload.pagar_agora) {
      const paidRes = payPayable(db, conta.id, { meio_pagamento: payload.meio_pagamento || 'PIX', data_pagamento: dataManut }, actor);
      conta = paidRes.conta;
    }
  }

  logAudit(db, {
    operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
    modulo: 'FINANCEIRO', acao: 'REGISTRAR_MANUTENCAO',
    entidade: 'equipamentos_manutencao', entidadeId: eq.id,
    resumo: `Manutencao de ${eq.nome} em ${dataManut} (R$ ${custo.toFixed(2)})`, ipOrigem: actor.ipOrigem || '127.0.0.1'
  });

  return { equipamento: db.prepare('SELECT * FROM equipamentos_manutencao WHERE id = ?').get(eq.id), conta };
}

function getMonthlyClosingPreview(db, rawCompetencia) {
  const competencia = normalizeCompetencia(db, rawCompetencia);
  const [yStr, mStr] = competencia.split('-');
  const bi = getBiDashboard(db, { mode: 'MONTH', year: Number(yStr), month: Number(mStr) });
  const k = bi.kpis || {};

  const pagasRows = db.prepare(
    `SELECT categoria, ROUND(SUM(valor), 2) AS total, COUNT(*) AS qtd
     FROM contas_pagar
     WHERE ativo = 1 AND status = 'PAGO'
       AND substr(COALESCE(pago_em, data_vencimento), 1, 7) = ?
     GROUP BY categoria
     ORDER BY total DESC`
  ).all(competencia);

  const pendentesList = db.prepare(
    `SELECT id, descricao, categoria, ROUND(valor, 2) AS valor, data_vencimento
     FROM contas_pagar
     WHERE ativo = 1 AND status = 'PENDENTE'
       AND substr(data_vencimento, 1, 7) = ?
     ORDER BY data_vencimento ASC`
  ).all(competencia);

  const despesasPagas = roundMoney(pagasRows.reduce((acc, r) => acc + Number(r.total || 0), 0));
  const despesasPendentes = roundMoney(pendentesList.reduce((acc, r) => acc + Number(r.valor || 0), 0));
  const restock = getRestockSuggestions(db);
  const equipamentos = listEquipmentMaintenance(db);
  const equipPendentes = equipamentos.filter((e) => e.status_manutencao !== 'OK');

  const receitaBruta = roundMoney(k.receita_bruta || 0);
  const receitaLiquida = roundMoney(k.receita_liquida || 0);
  const taxasCartao = roundMoney(k.taxas_cartao || 0);
  const custoBom = roundMoney(k.custo_bom_total || 0);
  const comissoesPagas = roundMoney(k.comissoes_pagas || 0);
  const custoNaoQualidade = roundMoney(k.custo_nao_qualidade || 0);
  const lucroLiquido = roundMoney(receitaLiquida - custoBom - despesasPagas - comissoesPagas - custoNaoQualidade);
  const margemPct = receitaBruta > 0 ? roundMoney((lucroLiquido / receitaBruta) * 100) : 0;
  const saldoLivreProlabore = roundMoney(lucroLiquido - despesasPendentes - restock.total_estimado);

  const fechamentoSalvo = db.prepare('SELECT * FROM fechamentos_mensais WHERE competencia = ?').get(competencia) || null;
  const historico = db.prepare('SELECT * FROM fechamentos_mensais ORDER BY competencia DESC LIMIT 12').all();
  const lastDay = new Date(Number(yStr), Number(mStr), 0).getDate();
  const meiosPagamento = queryPaymentBreakdownForRange(db, `${competencia}-01`, `${competencia}-${String(lastDay).padStart(2, '0')}`);

  return {
    competencia,
    periodo_label: bi.periodo?.label || competencia,
    entradas: { receita_bruta: receitaBruta, receita_liquida: receitaLiquida, taxas_cartao: taxasCartao, pa: k.pa || 0, ticket_medio: k.ticket_medio_pa || 0 },
    meios_pagamento: meiosPagamento,
    saidas: { custo_bom: custoBom, despesas_pagas: despesasPagas, despesas_pendentes: despesasPendentes, comissoes_pagas: comissoesPagas, custo_nao_qualidade: custoNaoQualidade, pagas_por_categoria: pagasRows, pendentes_lista: pendentesList },
    resultado: { lucro_liquido: lucroLiquido, margem_pct: margemPct, reserva_estoque_sugerida: restock.total_estimado, saldo_livre_prolabore: saldoLivreProlabore },
    alertas: { itens_repor: restock.items.length, equipamentos_alerta: equipPendentes.length },
    fechamento_salvo: fechamentoSalvo,
    historico
  };
}

function saveMonthlyClosing(db, payload = {}, actor = {}) {
  const preview = getMonthlyClosingPreview(db, payload.competencia);
  const obs = String(payload.observacoes || '').trim().slice(0, 400);
  const resumoJson = JSON.stringify({ entradas: preview.entradas, saidas: preview.saidas, resultado: preview.resultado });

  db.transaction(() => {
    db.prepare(
      `INSERT INTO fechamentos_mensais (
        competencia, receita_bruta, receita_liquida, taxas_cartao, custo_bom,
        despesas_pagas, despesas_pendentes, comissoes_pagas, lucro_liquido,
        margem_pct, reserva_estoque_sugerida, resumo_json, observacoes, operador_id, operador_nome, fechado_em
      ) VALUES (?, ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ?, ?, ?, ?, datetime('now', 'localtime'))
      ON CONFLICT(competencia) DO UPDATE SET
        receita_bruta = excluded.receita_bruta, receita_liquida = excluded.receita_liquida,
        taxas_cartao = excluded.taxas_cartao, custo_bom = excluded.custo_bom,
        despesas_pagas = excluded.despesas_pagas, despesas_pendentes = excluded.despesas_pendentes,
        comissoes_pagas = excluded.comissoes_pagas, lucro_liquido = excluded.lucro_liquido,
        margem_pct = excluded.margem_pct, reserva_estoque_sugerida = excluded.reserva_estoque_sugerida,
        resumo_json = excluded.resumo_json, observacoes = excluded.observacoes,
        operador_id = excluded.operador_id, operador_nome = excluded.operador_nome,
        fechado_em = datetime('now', 'localtime')`
    ).run(
      preview.competencia, preview.entradas.receita_bruta, preview.entradas.receita_liquida,
      preview.entradas.taxas_cartao, preview.saidas.custo_bom, preview.saidas.despesas_pagas,
      preview.saidas.despesas_pendentes, preview.saidas.comissoes_pagas, preview.resultado.lucro_liquido,
      preview.resultado.margem_pct, preview.resultado.reserva_estoque_sugerida, resumoJson, obs,
      actor.id || null, actor.nome || 'SISTEMA'
    );

    logAudit(db, {
      operadorId: actor.id || null, operadorNome: actor.nome || 'SISTEMA',
      modulo: 'FINANCEIRO', acao: 'FECHAMENTO_MENSAL',
      entidade: 'fechamentos_mensais', entidadeId: preview.competencia,
      resumo: `Fechamento mensal ${preview.competencia}: Lucro R$ ${preview.resultado.lucro_liquido.toFixed(2)}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return getMonthlyClosingPreview(db, preview.competencia);
}

module.exports = {
  getRestockSuggestions,
  scheduleRestockPayable,
  listEquipmentMaintenance,
  saveEquipment,
  deleteEquipment,
  recordEquipmentMaintenance,
  getMonthlyClosingPreview,
  saveMonthlyClosing
};
