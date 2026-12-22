'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { initDatabase } = require('../db/database');
const { roundMoney } = require('../utils/money');
const { computePaymentFee } = require('../utils/payment-fees');
const { ensureBadgesSeeded } = require('./client-badges-service');
const {
  FIRST_NAMES, LAST_NAMES, BRANDS_OPT, BRANDS_CUT, MATERIALS_OPT, MATERIALS_CUT,
  REWORK_CAUSES, TECH_NOTES, MONTH_SEASON, WEEKDAY_WEIGHT, BILL_TEMPLATES, PRESETS
} = require('./sim-presets');

const MAX_ORDERS_CAP = 50000;
const SIM_MARKER_FILE = '.sim-mode.json';
const DEMO_DB_NAME = 'cti_demo.db';
const REAL_DB_NAME = 'cti_oficina.db';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(raw) {
  const s = String(raw || 'cti-demo-2026');
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const pad2 = (n) => String(n).padStart(2, '0');
const fmtIso = (dt) => `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
const clamp = (n, min, max, fb) => (Number.isFinite(Number(n)) ? Math.max(min, Math.min(max, Number(n))) : fb);

function getPaths(dataDir) {
  return {
    realDbPath: path.join(dataDir, REAL_DB_NAME),
    demoDbPath: path.join(dataDir, DEMO_DB_NAME),
    markerPath: path.join(dataDir, SIM_MARKER_FILE)
  };
}

function readSimMarker(dataDir) {
  const { markerPath, demoDbPath } = getPaths(dataDir);
  if (!fs.existsSync(markerPath) || !fs.existsSync(demoDbPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
    return parsed && parsed.active ? parsed : null;
  } catch (_err) {
    return null;
  }
}

function getSimStatus(dataDir) {
  const marker = readSimMarker(dataDir);
  const { demoDbPath } = getPaths(dataDir);
  const demoExists = fs.existsSync(demoDbPath);
  const sizeBytes = demoExists ? fs.statSync(demoDbPath).size : 0;
  return {
    active: Boolean(marker),
    demo_exists: demoExists,
    demo_size_mb: Math.round((sizeBytes / 1048576) * 100) / 100,
    marker,
    presets: PRESETS,
    max_orders_cap: MAX_ORDERS_CAP
  };
}

function normalizeParams(raw = {}) {
  const curYear = new Date().getFullYear();
  const startYear = Math.round(clamp(raw.start_year, curYear - 6, curYear, curYear - 1));
  const endYear = Math.round(clamp(raw.end_year, startYear, curYear, curYear));
  const domRaw = String(raw.dominio_modo || 'AMBOS').toUpperCase();
  const dominioModo = ['OPTICA', 'CUTELARIA', 'AMBOS'].includes(domRaw) ? domRaw : 'AMBOS';
  return {
    seed: String(raw.seed || `cti-${curYear}`).trim().slice(0, 40) || 'cti-2026',
    start_year: startYear,
    end_year: endYear,
    clientes: Math.round(clamp(raw.clientes, 20, 2000, 180)),
    os_por_dia: Math.round(clamp(raw.os_por_dia, 1, 50, 7)),
    crescimento_anual_pct: clamp(raw.crescimento_anual_pct, -25, 60, 15),
    dominio_modo: dominioModo,
    pct_optica: dominioModo === 'OPTICA' ? 100 : (dominioModo === 'CUTELARIA' ? 0 : Math.round(clamp(raw.pct_optica, 10, 90, 70))),
    taxa_fieis_pct: Math.round(clamp(raw.taxa_fieis_pct, 10, 90, 55)),
    taxa_retrabalho_pct: Math.round(clamp(raw.taxa_retrabalho_pct, 0, 25, 4)),
    taxa_cortesia_pct: Math.round(clamp(raw.taxa_cortesia_pct, 0, 20, 3)),
    taxa_cancelamento_pct: Math.round(clamp(raw.taxa_cancelamento_pct, 0, 20, 4)),
    custo_fixo_mensal: roundMoney(clamp(raw.custo_fixo_mensal, 0, 50000, 3800)),
    incluir_parceiros: raw.incluir_parceiros !== false,
    incluir_alertas: raw.incluir_alertas !== false
  };
}

function removeDbFiles(basePath) {
  for (const suffix of ['', '-wal', '-shm']) {
    const f = `${basePath}${suffix}`;
    if (fs.existsSync(f)) {
      try { fs.unlinkSync(f); } catch (_err) { /* noop */ }
    }
  }
}

function copyAuthAndUiConfig(srcDb, dstDb) {
  const ops = srcDb.prepare('SELECT id, nome, login, senha_hash, perfil, ativo FROM operadores').all();
  if (ops.length > 0) {
    dstDb.exec('DELETE FROM operadores');
    const insOp = dstDb.prepare('INSERT INTO operadores (id, nome, login, senha_hash, perfil, ativo) VALUES (?, ?, ?, ?, ?, ?)');
    for (const o of ops) insOp.run(o.id, o.nome, o.login, o.senha_hash, o.perfil, o.ativo);
  }
  const keys = ['gestao_pin_hash', 'lan_pin_hash', 'lan_pin_version', 'theme', 'accent_color', 'card_fees', 'monthly_goals', 'fixed_costs', 'operation_mode', 'partners_mode_enabled'];
  const getCfg = srcDb.prepare('SELECT valor, descricao FROM configuracoes WHERE chave = ?');
  const setCfg = dstDb.prepare(
    `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em) VALUES (?, ?, ?, datetime('now', 'localtime'))
     ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = datetime('now', 'localtime')`
  );
  for (const k of keys) {
    const row = getCfg.get(k);
    if (row) setCfg.run(k, row.valor, row.descricao || k);
  }
}

function generateProceduralData(demoDb, params, fallbackOpId) {
  const t0 = Date.now();
  const rng = mulberry32(hashSeed(params.seed));
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const opMode = params.dominio_modo === 'OPTICA' ? 'OPTICAL_ONLY' : (params.dominio_modo === 'CUTELARIA' ? 'CUTLERY_ONLY' : 'HYBRID');

  ensureBadgesSeeded(demoDb);

  return demoDb.transaction(() => {
    demoDb.prepare("INSERT INTO configuracoes (chave, valor, descricao) VALUES ('operation_mode', ?, 'Modo simulacao') ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor").run(opMode);
    demoDb.prepare("INSERT INTO configuracoes (chave, valor, descricao) VALUES ('partners_mode_enabled', ?, 'Parceiros') ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor").run(params.incluir_parceiros ? '1' : '0');

    const svcAll = demoDb.prepare("SELECT id, dominio, nome_tecnico, preco_venda, custo_medio_ponderado FROM catalogo_itens WHERE ativo = 1 AND tipo = 'SERVICO'").all();
    const optSvcs = svcAll.filter((s) => s.dominio === 'OPTICA' || s.dominio === 'AMBOS');
    const cutSvcs = svcAll.filter((s) => s.dominio === 'CUTELARIA' || s.dominio === 'AMBOS');
    const safeOpt = optSvcs.length ? optSvcs : svcAll;
    const safeCut = cutSvcs.length ? cutSvcs : svcAll;

    const partnerIds = [];
    if (params.incluir_parceiros) {
      const insP = demoDb.prepare('INSERT INTO parceiros_tecnicos (nome, telefone, regra_comissao_json, ativo) VALUES (?, ?, ?, 1)');
      for (const [nm, optP, cutP] of [['Técnico Marcos', 25, 35], ['Parceira Juliana', 30, 30]]) {
        const info = insP.run(nm, `1197000${1000 + partnerIds.length}`, JSON.stringify({ optica_pct: optP, cutelaria_pct: cutP }));
        partnerIds.push(Number(info.lastInsertRowid));
      }
    }

    const clientIds = [];
    const clientWeights = [];
    const insCli = demoDb.prepare('INSERT INTO clientes (nome, telefone_e164, apelido_referencia, data_nascimento, observacoes_tecnicas, ativo) VALUES (?, ?, ?, ?, ?, 1)');
    const insPhone = demoDb.prepare('INSERT INTO clientes_telefones (cliente_id, telefone_e164, rotulo) VALUES (?, ?, ?)');
    let extraPhonesCount = 0;

    for (let i = 0; i < params.clientes; i += 1) {
      const nome = `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`;
      const isLandline = rng() < 0.08;
      const phone = isLandline ? `+553132${String(100000 + i).slice(-6)}` : `+55319${String(70000000 + i).slice(-8)}`;
      const dob = rng() < 0.72 ? `${1955 + Math.floor(rng() * 48)}-${pad2(1 + Math.floor(rng() * 12))}-${pad2(1 + Math.floor(rng() * 28))}` : null;
      const note = rng() < 0.14 ? pick(TECH_NOTES) : null;
      const apelido = rng() < 0.18 ? `Ref. ${pick(LAST_NAMES)}` : null;
      const cid = Number(insCli.run(nome, phone, apelido, dob, note).lastInsertRowid);
      clientIds.push(cid);
      clientWeights.push(rng() * 100 < params.taxa_fieis_pct ? (2.5 + rng() * 5) : (0.4 + rng() * 0.8));
      if (rng() < 0.12) {
        try { insPhone.run(cid, `+55319${String(85000000 + i).slice(-8)}`, 'Recado'); extraPhonesCount += 1; } catch (_e) { /* noop */ }
      }
    }

    const totalW = clientWeights.reduce((a, b) => a + b, 0);
    const pickClient = () => {
      let r = rng() * totalW;
      for (let i = 0; i < clientIds.length; i += 1) { r -= clientWeights[i]; if (r <= 0) return clientIds[i]; }
      return clientIds[clientIds.length - 1];
    };

    const insSess = demoDb.prepare(
      `INSERT INTO caixa_sessoes (operador_id, status, saldo_inicial_especie, entradas_especie, saidas_especie, entradas_pix, entradas_cartao_bruto, entradas_cartao_liquido, pessoas_atendidas_pa, quantidade_servicos_qnt, aberto_em, fechado_em)
       VALUES (?, ?, 200, 0, 0, 0, 0, 0, 0, 0, ?, ?)`
    );
    const updSess = demoDb.prepare(
      `UPDATE caixa_sessoes SET entradas_especie = ROUND(?, 2), entradas_pix = ROUND(?, 2), entradas_cartao_bruto = ROUND(?, 2), entradas_cartao_liquido = ROUND(?, 2), pessoas_atendidas_pa = ?, quantidade_servicos_qnt = ? WHERE id = ?`
    );
    const insOs = demoDb.prepare(
      `INSERT INTO ordens_servico (
        codigo_os, cliente_id, parceiro_id, operador_criacao_id, operador_bancada_id,
        dominio, modo_abertura, status, prioridade_sla, marca_modelo, material_peca,
        eh_garantia, os_origem_garantia_id, causa_raiz_retrabalho, custo_nao_qualidade, eh_cortesia,
        subtotal, desconto_valor, valor_total, valor_pago, saldo_devedor,
        criado_em, iniciado_bancada_em, pronto_em, entregue_em, cancelado_em, motivo_cancelamento
      ) VALUES (?, ?, ?, ?, ?, ?, 'EXPRESS', ?, ?, ?, ?, ?, ?, ?, ROUND(?, 2), ?, ROUND(?, 2), 0, ROUND(?, 2), ROUND(?, 2), ROUND(?, 2), ?, ?, ?, ?, ?, ?)`
    );
    const insItem = demoDb.prepare(
      `INSERT INTO os_itens (os_id, item_id, descricao, tipo, dominio, quantidade, valor_unitario, valor_total, custo_unitario_snapshot)
       VALUES (?, ?, ?, 'SERVICO', ?, 1, ROUND(?, 2), ROUND(?, 2), ROUND(?, 2))`
    );
    const insLedger = demoDb.prepare(
      `INSERT INTO caixa_ledger (caixa_sessao_id, os_id, operador_id, tipo_movimento, categoria_dre, dominio, meio_pagamento, valor_bruto, parcelas, taxa_aplicada, valor_liquido, descricao, data_competencia, criado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ROUND(?, 2), ?, ROUND(?, 2), ROUND(?, 2), ?, ?, ?)`
    );
    const insPayable = demoDb.prepare(
      `INSERT INTO contas_pagar (descricao, categoria, valor, data_vencimento, recorrente_mensal, status, pago_em, ledger_id, operador_id, ativo)
       VALUES (?, ?, ROUND(?, 2), ?, 1, ?, ?, ?, ?, 1)`
    );
    const insNps = demoDb.prepare('INSERT INTO nps_respostas (os_id, cliente_id, nota, classificacao, comentario, criado_em) VALUES (?, ?, ?, ?, ?, ?)');
    const insWpp = demoDb.prepare(
      `INSERT INTO whatsapp_fila_logs (cliente_id, os_id, telefone_destino, mensagem_renderizada, status_envio, enviado_em)
       VALUES (?, ?, ?, 'Sua ordem está pronta para retirada!', 'ENVIADO', ?)`
    );

    const today = new Date();
    const todayIso = `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`;
    const startDt = new Date(Date.UTC(params.start_year, 0, 1));
    const endDt = new Date(Date.UTC(params.end_year, 11, 31));
    const todayUtc = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
    const finalDt = endDt > todayUtc ? todayUtc : endDt;

    let osSeq = 0; let totalOs = 0; let totalReworks = 0; let totalLedger = 0; let totalPayables = 0; let totalSessions = 0;
    const monthsVisited = new Set();
    const payMethods = ['PIX', 'PIX', 'PIX', 'ESPECIE', 'ESPECIE', 'CARTAO_DEBITO', 'CARTAO_CREDITO'];
    const simFees = { pix_pct: 0, debito_pct: 1.5, credito_1x_pct: 3.5, credito_parcelado_pct: 5.5 };

    for (let cur = new Date(startDt); cur <= finalDt && totalOs < MAX_ORDERS_CAP; cur.setUTCDate(cur.getUTCDate() + 1)) {
      const wd = cur.getUTCDay();
      if (wd === 0) continue;
      const iso = fmtIso(cur);
      const ym = iso.slice(0, 7);
      const isToday = iso === todayIso;
      const daysAgo = Math.floor((todayUtc - cur) / 86400000);
      const growthFactor = Math.pow(1 + params.crescimento_anual_pct / 100, cur.getUTCFullYear() - params.start_year);
      const expected = params.os_por_dia * MONTH_SEASON[cur.getUTCMonth()] * WEEKDAY_WEIGHT[wd] * growthFactor;
      const dayCount = Math.max(1, Math.min(80, Math.round(expected * (0.65 + rng() * 0.7))));

      let entEsp = 0; let entPix = 0; let entCardBruto = 0; let entCardLiq = 0; let dayPa = 0;
      const sessId = Number(insSess.run(fallbackOpId, isToday ? 'ABERTO' : 'FECHADO', `${iso} 08:30:00`, isToday ? null : `${iso} 18:15:00`).lastInsertRowid);
      totalSessions += 1;

      for (let j = 0; j < dayCount && totalOs < MAX_ORDERS_CAP; j += 1) {
        osSeq += 1;
        const code = `SIM-${cur.getUTCFullYear()}-${String(osSeq).padStart(5, '0')}`;
        const cid = pickClient();
        const isOpt = rng() * 100 < params.pct_optica;
        const dom = isOpt ? 'OPTICA' : 'CUTELARIA';
        const svc = pick(isOpt ? safeOpt : safeCut);
        const brand = pick(isOpt ? BRANDS_OPT : BRANDS_CUT);
        const mat = pick(isOpt ? MATERIALS_OPT : MATERIALS_CUT);
        const unitPrice = roundMoney(Math.max(15, Number(svc.preco_venda || 60) * (0.78 + rng() * 0.5)));
        const unitCost = roundMoney(Math.max(2, Number(svc.custo_medio_ponderado || unitPrice * 0.14)));
        const tsOpen = `${iso} ${pad2(9 + Math.floor(rng() * 8))}:${pad2(Math.floor(rng() * 59))}:00`;
        const partnerId = partnerIds.length && rng() < 0.35 ? pick(partnerIds) : null;

        let status = 'ENTREGUE';
        let motivoCanc = null;
        if (daysAgo <= 3 && rng() < 0.55) {
          const r = rng();
          status = r < 0.35 ? 'FILA' : (r < 0.72 ? 'BANCADA' : 'PRONTO');
        } else if (rng() * 100 < params.taxa_cancelamento_pct) {
          status = 'CANCELADA';
          motivoCanc = 'Desistência do cliente';
        }

        const isCortesia = status !== 'CANCELADA' && rng() * 100 < params.taxa_cortesia_pct;
        const totalVal = isCortesia ? 0 : unitPrice;
        const paidVal = status === 'ENTREGUE' ? totalVal : (status === 'CANCELADA' ? 0 : (rng() < 0.35 ? roundMoney(totalVal * 0.5) : 0));
        const dueVal = status === 'CANCELADA' ? 0 : roundMoney(Math.max(0, totalVal - paidVal));
        const prio = (status !== 'ENTREGUE' && status !== 'CANCELADA' && rng() < 0.2) ? 'URGENTE' : 'PADRAO';

        const osId = Number(insOs.run(
          code, cid, partnerId, fallbackOpId, fallbackOpId, dom, status, prio, brand, mat,
          0, null, '', 0, isCortesia ? 1 : 0, unitPrice, totalVal, paidVal, dueVal,
          tsOpen, status !== 'FILA' ? tsOpen : null,
          (status === 'PRONTO' || status === 'ENTREGUE') ? tsOpen : null,
          status === 'ENTREGUE' ? `${iso} 17:30:00` : null,
          status === 'CANCELADA' ? `${iso} 16:00:00` : null, motivoCanc
        ).lastInsertRowid);
        insItem.run(osId, svc.id, svc.nome_tecnico, dom, unitPrice, totalVal, unitCost);
        totalOs += 1;

        if (paidVal > 0) {
          const meio = pick(payMethods);
          const parcelas = meio === 'CARTAO_CREDITO' && rng() < 0.45 ? pick([2, 3, 4, 6]) : 1;
          const calc = computePaymentFee(simFees, { meio_pagamento: meio, parcelas, valor_bruto: paidVal });
          const fee = calc.taxa_aplicada;
          const liq = calc.valor_liquido;
          insLedger.run(sessId, osId, fallbackOpId, 'ENTRADA_OS', 'RECEITA_OS', dom, meio, paidVal, calc.parcelas, fee, liq, `PGTO ${code}`, iso, `${iso} 17:30:00`);
          totalLedger += 1;
          dayPa += 1;
          if (meio === 'ESPECIE') entEsp += paidVal;
          else if (meio === 'PIX') entPix += paidVal;
          else { entCardBruto += paidVal; entCardLiq += liq; }
        }

        if (status === 'ENTREGUE' && rng() < 0.08) {
          const rN = rng();
          const nota = rN < 0.7 ? 3 : (rN < 0.9 ? 2 : 1);
          const cls = nota === 3 ? 'PROMOTOR' : (nota === 2 ? 'NEUTRO' : 'DETRATOR');
          insNps.run(osId, cid, nota, cls, 'Atendimento simulado', `${iso} 18:00:00`);
        }
        if (status === 'PRONTO' && rng() < 0.5) {
          insWpp.run(cid, osId, '+5531999990000', `${iso} 15:00:00`);
        }

        if (status === 'ENTREGUE' && !isCortesia && totalOs < MAX_ORDERS_CAP && rng() * 100 < params.taxa_retrabalho_pct) {
          osSeq += 1;
          const rwCode = `SIM-${cur.getUTCFullYear()}-${String(osSeq).padStart(5, '0')}`;
          const rwId = Number(insOs.run(
            rwCode, cid, null, fallbackOpId, fallbackOpId, dom, 'ENTREGUE', 'URGENTE', brand, mat,
            1, osId, pick(REWORK_CAUSES), unitCost, 0, 0, 0, 0, 0,
            tsOpen, tsOpen, tsOpen, `${iso} 18:00:00`, null, null
          ).lastInsertRowid);
          insItem.run(rwId, svc.id, `[Garantia] ${svc.nome_tecnico}`, dom, 0, 0, unitCost);
          totalOs += 1;
          totalReworks += 1;
        }
      }

      updSess.run(entEsp, entPix, entCardBruto, entCardLiq, dayPa, dayPa, sessId);

      if (!monthsVisited.has(ym)) {
        monthsVisited.add(ym);
        const isCurrentMonth = ym === todayIso.slice(0, 7);
        for (const bt of BILL_TEMPLATES) {
          const val = roundMoney(params.custo_fixo_mensal * bt.share);
          if (val <= 0) continue;
          const venc = `${ym}-${pad2(bt.day)}`;
          const isPaid = !isCurrentMonth || (params.incluir_alertas ? bt.day <= today.getDate() - 3 : venc <= todayIso);
          let ledgerId = null;
          if (isPaid) {
            ledgerId = Number(insLedger.run(sessId, null, fallbackOpId, 'DESPESA_FIXA', bt.cat, 'GERAL', 'PIX', val, 1, 0, val, bt.desc, venc, `${venc} 12:00:00`).lastInsertRowid);
            totalLedger += 1;
          }
          insPayable.run(bt.desc, bt.cat, val, venc, isPaid ? 'PAGO' : 'PENDENTE', isPaid ? `${venc} 12:00:00` : null, ledgerId, fallbackOpId);
          totalPayables += 1;
        }
      }
    }

    demoDb.exec(`
      UPDATE clientes SET
        total_os = COALESCE((SELECT COUNT(*) FROM ordens_servico o WHERE o.cliente_id = clientes.id AND o.ativo = 1 AND o.status != 'CANCELADA' AND o.eh_garantia = 0), 0),
        ltv_acumulado = COALESCE((SELECT ROUND(SUM(o.valor_pago), 2) FROM ordens_servico o WHERE o.cliente_id = clientes.id AND o.ativo = 1 AND o.status != 'CANCELADA'), 0),
        ultima_visita_em = (SELECT MAX(COALESCE(o.entregue_em, o.criado_em)) FROM ordens_servico o WHERE o.cliente_id = clientes.id AND o.ativo = 1 AND o.status != 'CANCELADA')
      WHERE telefone_e164 != '+5500000000000'
    `);

    if (params.incluir_alertas) {
      demoDb.exec("UPDATE catalogo_itens SET estoque_atual = CASE WHEN id % 3 = 0 THEN 0 ELSE 1 END, estoque_minimo = 5 WHERE tipo = 'INSUMO' AND ativo = 1");
      const soon = new Date(todayUtc); soon.setUTCDate(soon.getUTCDate() - 2);
      const okDt = new Date(todayUtc); okDt.setUTCDate(okDt.getUTCDate() + 45);
      demoDb.prepare('INSERT INTO equipamentos_manutencao (nome, categoria, intervalo_dias, custo_estimado, ultima_manutencao_em, proxima_manutencao_em) VALUES (?, ?, 90, 220, ?, ?)').run('Máquina de Solda Laser', 'OFICINA', todayIso, fmtIso(soon));
      demoDb.prepare('INSERT INTO equipamentos_manutencao (nome, categoria, intervalo_dias, custo_estimado, ultima_manutencao_em, proxima_manutencao_em) VALUES (?, ?, 60, 110, ?, ?)').run('Ultrassom Limpeza', 'OFICINA', todayIso, fmtIso(okDt));
    }

    const avgMonthlyGoal = Math.max(4000, Math.round((params.os_por_dia * 24 * 68) / 500) * 500);
    demoDb.prepare(
      `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em) VALUES ('monthly_goals', ?, 'Metas sim', datetime('now', 'localtime'))
       ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = datetime('now', 'localtime')`
    ).run(JSON.stringify({ faturamento_meta: avgMonthlyGoal, horas_jornada_dia: 8 }));

    return {
      clientes: clientIds.length,
      telefones_extras: extraPhonesCount,
      ordens: totalOs,
      retrabalhos: totalReworks,
      sessoes_caixa: totalSessions,
      lancamentos_caixa: totalLedger,
      contas_pagar: totalPayables,
      meses: monthsVisited.size,
      atingiu_limite: totalOs >= MAX_ORDERS_CAP,
      duracao_ms: Date.now() - t0
    };
  })();
}

function enterSimMode({ db, dataDir, rawParams, fallbackOpId }) {
  const params = normalizeParams(rawParams);
  const { realDbPath, demoDbPath, markerPath } = getPaths(dataDir);
  const wasInSim = Boolean(readSimMarker(dataDir));

  let snapshotSrc = db;
  let openedTempReal = null;
  if (wasInSim && fs.existsSync(realDbPath)) {
    const temp = initDatabase({ dataDir, dbPath: realDbPath });
    snapshotSrc = temp.db;
    openedTempReal = temp.db;
  }

  if (wasInSim) db.reopen(realDbPath);
  removeDbFiles(demoDbPath);

  const demoInit = initDatabase({ dataDir, dbPath: demoDbPath });
  try {
    copyAuthAndUiConfig(snapshotSrc, demoInit.db);
  } finally {
    if (openedTempReal) openedTempReal.close();
  }

  const summary = generateProceduralData(demoInit.db, params, fallbackOpId || 1);
  demoInit.db.close();

  fs.writeFileSync(markerPath, JSON.stringify({ active: true, params, summary, generated_at: new Date().toISOString() }, null, 2), 'utf8');
  db.reopen(demoDbPath);
  return getSimStatus(dataDir);
}

function exitSimMode({ db, dataDir }) {
  const { realDbPath, markerPath } = getPaths(dataDir);
  if (fs.existsSync(markerPath)) { try { fs.unlinkSync(markerPath); } catch (_err) { /* noop */ } }
  db.reopen(realDbPath);
  return getSimStatus(dataDir);
}

function deleteSimDb({ db, dataDir }) {
  const { realDbPath, demoDbPath, markerPath } = getPaths(dataDir);
  if (readSimMarker(dataDir)) db.reopen(realDbPath);
  if (fs.existsSync(markerPath)) { try { fs.unlinkSync(markerPath); } catch (_err) { /* noop */ } }
  removeDbFiles(demoDbPath);
  return getSimStatus(dataDir);
}

module.exports = { PRESETS, MAX_ORDERS_CAP, getPaths, readSimMarker, getSimStatus, enterSimMode, exitSimMode, deleteSimDb };
