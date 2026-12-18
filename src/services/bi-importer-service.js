'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { roundMoney } = require('../utils/money');
const { hashPassword } = require('../utils/crypto-auth');
const { logAudit } = require('./audit-service');
const { ValidationError, getFullSettings } = require('./settings-service');
const { parseXlsxBuffer, parseCsvText } = require('../utils/xlsx-lite');
const {
  HYGIENE_DICTIONARY,
  pad2,
  stripDiacritics,
  sanitizeServiceName,
  classifyServiceDomain,
  parseIsoDateFlexible,
  parseMoneyFlexible,
  computeMedian,
  isDateWithinPeriodFilter,
  buildPeriodFilter,
  isMonthlySheetName,
  detectMonthlyBlockCols,
  detectTabularColumns,
  extractFechamentoAudit
} = require('../utils/cti-sheet-parser');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const HISTORICO_CLIENT_PHONE = '+5500000000001';
const HISTORICO_OP_LOGIN = 'historico';

function ensureHistoricoIdentity(db) {
  let op = db.prepare('SELECT id, nome, login FROM operadores WHERE login = ?').get(HISTORICO_OP_LOGIN);
  if (!op) {
    const lockedSecret = crypto.randomBytes(24).toString('hex');
    const res = db.prepare(
      `INSERT INTO operadores (nome, login, senha_hash, perfil, ativo)
       VALUES ('Historico', ?, ?, 'BALCAO', 0)`
    ).run(HISTORICO_OP_LOGIN, hashPassword(lockedSecret));
    op = db.prepare('SELECT id, nome, login FROM operadores WHERE id = ?').get(Number(res.lastInsertRowid));
  }

  let cli = db.prepare('SELECT * FROM clientes WHERE telefone_e164 = ?').get(HISTORICO_CLIENT_PHONE);
  if (!cli) {
    const res = db.prepare(
      `INSERT INTO clientes (nome, telefone_e164, apelido_referencia, observacoes_tecnicas, score_automatico, ativo)
       VALUES ('Historico', ?, 'Usuario Historico', 'Consolidado de dados importados de planilhas historicas (ex: CTI2025.xlsx)', 5, 1)`
    ).run(HISTORICO_CLIENT_PHONE);
    cli = db.prepare('SELECT * FROM clientes WHERE id = ?').get(Number(res.lastInsertRowid));
  } else if (cli.ativo === 0) {
    db.prepare('UPDATE clientes SET ativo = 1 WHERE id = ?').run(cli.id);
    cli = db.prepare('SELECT * FROM clientes WHERE id = ?').get(cli.id);
  }

  return { operador: op, cliente: cli };
}

function syncHistoricoClientMetrics(db, clienteId) {
  const agg = db.prepare(
    `SELECT COALESCE(SUM(receita_bruta), 0) AS ltv,
            COALESCE(SUM(pessoas_atendidas_pa), 0) AS total_pa,
            MAX(printf('%04d-%02d-01', ano, mes)) AS ultima
     FROM historico_consolidado_legado
     WHERE ativo = 1`
  ).get();

  db.prepare(
    `UPDATE clientes
     SET ltv_acumulado = ROUND(?, 2), total_os = ?, ultima_visita_em = ?
     WHERE id = ?`
  ).run(roundMoney(agg?.ltv || 0), Number(agg?.total_pa || 0), agg?.ultima || null, Number(clienteId));
}

function getOrCreateBucket(buckets, year, month, domain) {
  const key = `${year}-${pad2(month)}-${domain}`;
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { year, month, domain, codigo_periodo: key, services: new Map(), detailDays: new Map(), summaryDays: new Map() };
    buckets.set(key, bucket);
  }
  return bucket;
}

function recordHygieneEvent(hygieneMap, rawService, cleanService) {
  const rawStr = String(rawService === null || rawService === undefined ? '' : rawService).trim();
  if (!cleanService || rawStr === cleanService) return;
  const key = `${rawStr} -> ${cleanService}`;
  const existing = hygieneMap.get(key);
  if (existing) existing.ocorrencias += 1;
  else hygieneMap.set(key, { original: rawStr, higienizado: cleanService, ocorrencias: 1 });
}

function addTransactionRecord(state, { isoDate, rawService, valor, pa, qnt, explicitDomain }) {
  if (!isDateWithinPeriodFilter(isoDate, state.periodFilter)) return;
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  if (year < 2000 || year > 2100 || month < 1 || month > 12) return;

  const cleanService = sanitizeServiceName(rawService) || 'ATENDIMENTO LEGADO';
  recordHygieneEvent(state.hygieneMap, rawService, cleanService);

  const domain = classifyServiceDomain(cleanService, explicitDomain);
  const bucket = getOrCreateBucket(state.buckets, year, month, domain);

  let svc = bucket.services.get(cleanService);
  if (!svc) {
    svc = { qnt: 0, receita: 0, prices: [] };
    bucket.services.set(cleanService, svc);
  }
  const safeQnt = Math.max(1, Math.round(Number(qnt || 1)));
  const safeValor = roundMoney(valor);
  const unitPrice = roundMoney(safeValor / safeQnt);

  svc.qnt += safeQnt;
  svc.receita = roundMoney(svc.receita + safeValor);
  for (let i = 0; i < safeQnt && svc.prices.length < 2000; i += 1) svc.prices.push(unitPrice);

  let day = bucket.detailDays.get(isoDate);
  if (!day) {
    day = { valor: 0, qnt: 0, paExplicit: 0, hasPaExplicit: false };
    bucket.detailDays.set(isoDate, day);
  }
  day.valor = roundMoney(day.valor + safeValor);
  day.qnt += safeQnt;
  if (pa !== null && pa !== undefined && Number.isFinite(Number(pa)) && Number(pa) > 0) {
    day.paExplicit += Math.round(Number(pa));
    day.hasPaExplicit = true;
  }
  state.linhasLidas += 1;
}

function processMonthlySheet(state, sheet) {
  const rows = sheet.rows || [];
  const cols = detectMonthlyBlockCols(rows);

  for (let r = cols.headerIdx + 1; r < rows.length; r += 1) {
    const row = rows[r] || [];
    const isoA = parseIsoDateFlexible(row[cols.txDateCol]);
    const valA = parseMoneyFlexible(row[cols.txValCol]);
    const rawSvc = row[cols.txSvcCol];
    if (isoA && rawSvc !== null && rawSvc !== undefined && String(rawSvc).trim() !== '' && valA !== null) {
      state.detailedYearMonths.add(isoA.slice(0, 7));
      addTransactionRecord(state, { isoDate: isoA, rawService: rawSvc, valor: valA, qnt: 1 });
    }

    if (cols.sumDiaCol >= 0 && cols.sumValCol >= 0 && cols.sumPaCol >= 0) {
      const isoE = parseIsoDateFlexible(row[cols.sumDiaCol]);
      const valE = parseMoneyFlexible(row[cols.sumValCol]);
      const paE = Number(row[cols.sumPaCol]);
      if (isoE && valE !== null && Number.isFinite(paE) && paE >= 0) {
        const ymE = isoE.slice(0, 7);
        state.detailedYearMonths.add(ymE);
        if (isDateWithinPeriodFilter(isoE, state.periodFilter)) {
          state.dailySummariesByYmDay.set(`${ymE}|${isoE}`, { isoDate: isoE, valor: valE, pa: Math.round(paE) });
        }
      }
    }
  }
}

function processPlanilha2Sheet(state, sheet) {
  const rows = sheet.rows || [];
  const startRow = rows[0] && stripDiacritics(rows[0][8] || '').toUpperCase().includes('DIA') ? 1 : 0;
  for (let r = startRow; r < rows.length; r += 1) {
    const row = rows[r] || [];
    const isoI = parseIsoDateFlexible(row[8]);
    const valJ = parseMoneyFlexible(row[9]);
    if (isoI && valJ !== null && !state.detailedYearMonths.has(isoI.slice(0, 7))) {
      addTransactionRecord(state, { isoDate: isoI, rawService: 'ATENDIMENTO LEGADO', valor: valJ, qnt: 1, explicitDomain: 'OPTICA' });
    }
  }
}

function processGenericRows(state, rows) {
  if (!Array.isArray(rows) || rows.length === 0) return;
  const cols = detectTabularColumns(rows[0]);
  const startIdx = cols.hasHeader || !parseIsoDateFlexible((rows[0] || [])[cols.dateIdx]) ? 1 : 0;
  for (let r = startIdx; r < rows.length; r += 1) {
    const row = rows[r] || [];
    const isoDate = parseIsoDateFlexible(row[cols.dateIdx]);
    const valor = parseMoneyFlexible(row[cols.valueIdx]);
    if (!isoDate || valor === null) continue;
    const paVal = cols.paIdx >= 0 ? Number(row[cols.paIdx]) : null;
    const qntVal = cols.qntIdx >= 0 ? Number(row[cols.qntIdx]) : 1;
    addTransactionRecord(state, {
      isoDate,
      rawService: (cols.serviceIdx >= 0 ? row[cols.serviceIdx] : '') || 'ATENDIMENTO LEGADO',
      valor,
      pa: Number.isFinite(paVal) && paVal > 0 ? paVal : null,
      qnt: Number.isFinite(qntVal) && qntVal > 0 ? qntVal : 1,
      explicitDomain: cols.domainIdx >= 0 ? row[cols.domainIdx] : null
    });
  }
}

function finalizePeriodBuckets(state, sourceName, clienteHistoricoId) {
  const ymDomainCounts = new Map();
  for (const b of state.buckets.values()) {
    const ym = `${b.year}-${pad2(b.month)}`;
    ymDomainCounts.set(ym, (ymDomainCounts.get(ym) || 0) + 1);
  }
  for (const s of state.dailySummariesByYmDay.values()) {
    const ym = s.isoDate.slice(0, 7);
    if ((ymDomainCounts.get(ym) || 0) !== 1) continue;
    for (const b of state.buckets.values()) {
      if (`${b.year}-${pad2(b.month)}` === ym) b.summaryDays.set(s.isoDate, s);
    }
  }

  const periods = [];
  for (const b of state.buckets.values()) {
    const sortedDates = [...new Set([...b.detailDays.keys(), ...b.summaryDays.keys()])].sort();
    const dias = [];
    let receitaBruta = 0;
    let totalPa = 0;
    let totalQnt = 0;
    for (const isoDate of sortedDates) {
      const det = b.detailDays.get(isoDate);
      const sum = b.summaryDays.get(isoDate);
      const valor = sum ? sum.valor : roundMoney(det ? det.valor : 0);
      const qnt = det ? det.qnt : (sum ? sum.pa : 0);
      const pa = sum ? sum.pa : (det && det.hasPaExplicit ? det.paExplicit : qnt);
      dias.push({ data: isoDate, dia_semana: new Date(`${isoDate}T12:00:00Z`).getUTCDay(), valor, pa, qnt });
      receitaBruta = roundMoney(receitaBruta + valor);
      totalPa += pa;
      totalQnt += qnt;
    }

    const servicosObj = {};
    for (const [svcName, info] of b.services.entries()) {
      const sorted = [...info.prices].sort((a, c) => a - c);
      servicosObj[svcName] = {
        qnt: info.qnt,
        receita: roundMoney(info.receita),
        precos_amostra: sorted.length > 500 ? sorted.slice(0, 500) : sorted,
        min: sorted.length > 0 ? roundMoney(sorted[0]) : 0,
        max: sorted.length > 0 ? roundMoney(sorted[sorted.length - 1]) : 0,
        media: info.qnt > 0 ? roundMoney(info.receita / info.qnt) : 0,
        mediana: computeMedian(sorted)
      };
    }

    const dt = dias.length;
    const tmd = dt > 0 ? roundMoney(receitaBruta / dt) : 0;
    periods.push({
      codigo_periodo: b.codigo_periodo,
      ano: b.year,
      mes: b.month,
      dominio: b.domain,
      fonte_arquivo: sourceName,
      receita_bruta: receitaBruta,
      receita_liquida: receitaBruta,
      despesas_totais: 0,
      lucro_operacional: receitaBruta,
      pessoas_atendidas_pa: totalPa,
      quantidade_servicos_qnt: totalQnt,
      ticket_medio: totalPa > 0 ? roundMoney(receitaBruta / totalPa) : 0,
      dias_trabalhados_dt: dt,
      tmd,
      breakdown_servicos_json: JSON.stringify({
        usuario_destino: HISTORICO_OP_LOGIN,
        cliente_historico_id: clienteHistoricoId || null,
        dias_trabalhados_dt: dt,
        tmd,
        servicos: servicosObj,
        dias
      })
    });
  }
  return periods.sort((a, b) => (a.ano - b.ano) || (a.mes - b.mes) || a.dominio.localeCompare(b.dominio));
}

function findWorkspaceSpreadsheet(rootDir = ROOT_DIR) {
  const candidates = [
    path.join(rootDir, 'CTI2025.xlsx'),
    path.join(rootDir, 'data', 'CTI2025.xlsx'),
    path.resolve(rootDir, '..', 'CRM - Oficina - 17-11', 'CTI2025.xlsx')
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function buildInputData(opts = {}) {
  const rootDir = opts.rootDir || ROOT_DIR;
  const fromBytes = (buf, rawName) => {
    const name = path.basename(String(rawName || 'planilha.xlsx'));
    return name.toLowerCase().endsWith('.csv')
      ? { kind: 'csv', sourceName: name, csvText: buf.toString('utf8') }
      : { kind: 'xlsx', sourceName: name, buffer: buf };
  };
  if (opts.csvText !== undefined && opts.csvText !== null) {
    return { kind: 'csv', sourceName: opts.fileName || 'importacao.csv', csvText: String(opts.csvText) };
  }
  if (opts.content_base64) {
    return fromBytes(Buffer.from(String(opts.content_base64).replace(/^data:[^;]+;base64,/i, ''), 'base64'), opts.fileName);
  }
  if (opts.buffer) return fromBytes(Buffer.from(opts.buffer), opts.fileName);
  if (opts.use_workspace_default) {
    const targetPath = findWorkspaceSpreadsheet(rootDir);
    if (!targetPath) throw new ValidationError('Arquivo CTI2025.xlsx nao encontrado e nenhum arquivo foi enviado.');
    const resolved = path.resolve(targetPath);
    if (!fs.existsSync(resolved)) throw new ValidationError(`Arquivo nao encontrado: ${path.basename(resolved)}`);
    return fromBytes(fs.readFileSync(resolved), resolved);
  }
  const targetPath = opts.filePath;
  if (!targetPath) throw new ValidationError('Arquivo CTI2025.xlsx nao encontrado e nenhum arquivo foi enviado.');
  const baseRoot = path.resolve(rootDir);
  const resolved = path.resolve(baseRoot, String(targetPath));
  if (!resolved.startsWith(baseRoot + path.sep)) {
    const err = new ValidationError('Caminho de planilha fora da pasta da aplicacao nao permitido.');
    err.code = 'PATH_TRAVERSAL_BLOQUEADO';
    throw err;
  }
  const ext = path.extname(resolved).toLowerCase();
  if (ext !== '.xlsx' && ext !== '.csv') {
    throw new ValidationError('Apenas arquivos .xlsx ou .csv sao permitidos na importacao.');
  }
  if (!fs.existsSync(resolved)) throw new ValidationError(`Arquivo nao encontrado: ${path.basename(resolved)}`);
  return fromBytes(fs.readFileSync(resolved), resolved);
}

function upsertLegacyPeriods(db, periods) {
  const upsertStmt = db.prepare(`
    INSERT INTO historico_consolidado_legado (
      codigo_periodo, ano, mes, dominio, fonte_arquivo, receita_bruta, receita_liquida, despesas_totais,
      lucro_operacional, pessoas_atendidas_pa, quantidade_servicos_qnt, ticket_medio, breakdown_servicos_json, importado_em, ativo
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'), 1)
    ON CONFLICT(codigo_periodo) DO UPDATE SET
      ano=excluded.ano, mes=excluded.mes, dominio=excluded.dominio, fonte_arquivo=excluded.fonte_arquivo,
      receita_bruta=excluded.receita_bruta, receita_liquida=excluded.receita_liquida, despesas_totais=excluded.despesas_totais,
      lucro_operacional=excluded.lucro_operacional, pessoas_atendidas_pa=excluded.pessoas_atendidas_pa,
      quantidade_servicos_qnt=excluded.quantidade_servicos_qnt, ticket_medio=excluded.ticket_medio,
      breakdown_servicos_json=excluded.breakdown_servicos_json, importado_em=datetime('now', 'localtime'), ativo=1
  `);
  for (const p of periods) {
    upsertStmt.run(
      p.codigo_periodo, p.ano, p.mes, p.dominio, p.fonte_arquivo, p.receita_bruta, p.receita_liquida,
      p.despesas_totais, p.lucro_operacional, p.pessoas_atendidas_pa, p.quantidade_servicos_qnt,
      p.ticket_medio, p.breakdown_servicos_json
    );
  }
}

function importLegacySpreadsheet(db, opts = {}, actor = {}) {
  const settings = getFullSettings(db);
  const input = buildInputData(opts);
  const periodFilter = buildPeriodFilter(opts);
  const state = {
    buckets: new Map(),
    hygieneMap: new Map(),
    detailedYearMonths: new Set(),
    dailySummariesByYmDay: new Map(),
    periodFilter,
    linhasLidas: 0
  };

  let parsedSheets = [];
  if (input.kind === 'csv') {
    processGenericRows(state, parseCsvText(input.csvText));
  } else {
    parsedSheets = parseXlsxBuffer(input.buffer).sheets || [];
    const monthlySheets = parsedSheets.filter((s) => isMonthlySheetName(s.name));
    const planilha2 = parsedSheets.find((s) => stripDiacritics(s.name || '').trim().toLowerCase() === 'planilha2');
    if (monthlySheets.length > 0 || planilha2) {
      for (const sheet of monthlySheets) processMonthlySheet(state, sheet);
      if (planilha2) processPlanilha2Sheet(state, planilha2);
    } else {
      for (const sheet of parsedSheets) {
        if (stripDiacritics(sheet.name || '').trim().toLowerCase() !== 'fechamento') processGenericRows(state, sheet.rows);
      }
    }
  }

  const identityPreview = !opts.dryRun ? db.transaction(() => {
    const idn = ensureHistoricoIdentity(db);
    const periods = finalizePeriodBuckets(state, input.sourceName, idn.cliente.id);
    if (periods.length === 0) throw new ValidationError('Nenhum registro financeiro valido encontrado para o periodo informado.');
    upsertLegacyPeriods(db, periods);
    syncHistoricoClientMetrics(db, idn.cliente.id);
    logAudit(db, {
      operadorId: idn.operador.id,
      operadorNome: idn.operador.nome,
      modulo: 'BI_IMPORT',
      acao: 'IMPORTAR_PLANILHA_HISTORICO',
      entidade: 'clientes',
      entidadeId: idn.cliente.id,
      resumo: `Importados ${periods.length} periodos de ${input.sourceName} para usuario historico (${state.linhasLidas} linhas)`,
      detalhes: { fonte: input.sourceName, solicitado_por: actor.nome || 'SISTEMA', filtro: periodFilter },
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
    return { periods, idn };
  })() : null;

  const periods = identityPreview ? identityPreview.periods : finalizePeriodBuckets(state, input.sourceName, null);
  if (periods.length === 0) throw new ValidationError('Nenhum registro financeiro valido encontrado para o periodo informado.');

  const anoSummary = {};
  for (const p of periods) {
    const y = (anoSummary[p.ano] ||= { ano: p.ano, meses: 0, receita_bruta: 0, pa: 0, qnt: 0, dt: 0 });
    y.meses += 1;
    y.receita_bruta = roundMoney(y.receita_bruta + p.receita_bruta);
    y.pa += p.pessoas_atendidas_pa;
    y.qnt += p.quantidade_servicos_qnt;
    y.dt += p.dias_trabalhados_dt;
  }
  const substituicoes = [...state.hygieneMap.values()].sort((a, b) => b.ocorrencias - a.ocorrencias);

  return {
    dry_run: Boolean(opts.dryRun),
    fonte_arquivo: input.sourceName,
    usuario_destino: HISTORICO_OP_LOGIN,
    cliente_historico_id: identityPreview ? identityPreview.idn.cliente.id : null,
    operation_mode: settings.operation_mode,
    filtro_aplicado: periodFilter,
    periodos_importados: periods.length,
    periodos_detalhes: periods.map(({ breakdown_servicos_json, ...rest }) => rest),
    linhas_lidas: state.linhasLidas,
    ano_summary: anoSummary,
    relatorio_higienizacao: substituicoes,
    auditoria_planilha: anoSummary[2025] && !periodFilter.startDate && !periodFilter.month
      ? extractFechamentoAudit(parsedSheets, anoSummary[2025].pa, anoSummary[2025].receita_bruta) : null
  };
}

function listImportedLegacyPeriods(db, rootDir = ROOT_DIR) {
  const settings = getFullSettings(db);
  const allowedDomains = settings.operation_mode === 'OPTICAL_ONLY'
    ? ['OPTICA', 'GERAL']
    : (settings.operation_mode === 'CUTLERY_ONLY' ? ['CUTELARIA', 'GERAL'] : ['OPTICA', 'CUTELARIA', 'GERAL']);
  const ph = allowedDomains.map(() => '?').join(', ');
  const rows = db.prepare(
    `SELECT id, codigo_periodo, ano, mes, dominio, fonte_arquivo,
            ROUND(receita_bruta, 2) AS receita_bruta, ROUND(receita_liquida, 2) AS receita_liquida,
            ROUND(despesas_totais, 2) AS despesas_totais, ROUND(lucro_operacional, 2) AS lucro_operacional,
            pessoas_atendidas_pa, quantidade_servicos_qnt, ROUND(ticket_medio, 2) AS ticket_medio,
            breakdown_servicos_json, importado_em
     FROM historico_consolidado_legado WHERE ativo = 1 AND dominio IN (${ph})
     ORDER BY ano DESC, mes ASC, dominio ASC`
  ).all(...allowedDomains);

  const anosSet = new Set();
  const periodos = rows.map(({ breakdown_servicos_json, ...rest }) => {
    anosSet.add(rest.ano);
    let parsed = {};
    try { parsed = JSON.parse(breakdown_servicos_json || '{}'); } catch (_err) { parsed = {}; }
    return {
      ...rest,
      usuario_destino: parsed.usuario_destino || HISTORICO_OP_LOGIN,
      dias_trabalhados_dt: Number(parsed.dias_trabalhados_dt || 0),
      tmd: Number(parsed.tmd || 0)
    };
  });

  const histClient = db.prepare('SELECT id, nome, ltv_acumulado, total_os FROM clientes WHERE telefone_e164 = ?').get(HISTORICO_CLIENT_PHONE) || null;
  return {
    operation_mode: settings.operation_mode,
    anos: [...anosSet].sort((a, b) => b - a),
    periodos,
    cliente_historico: histClient,
    workspace_cti2025_disponivel: Boolean(findWorkspaceSpreadsheet(rootDir))
  };
}

function deactivateLegacyPeriod(db, legacyId, actor = {}) {
  const row = db.prepare('SELECT id, codigo_periodo FROM historico_consolidado_legado WHERE id = ? AND ativo = 1').get(Number(legacyId));
  if (!row) {
    const err = new Error('Periodo historico nao encontrado.');
    err.statusCode = 404;
    throw err;
  }
  db.transaction(() => {
    db.prepare('UPDATE historico_consolidado_legado SET ativo = 0 WHERE id = ?').run(row.id);
    const cli = db.prepare('SELECT id FROM clientes WHERE telefone_e164 = ?').get(HISTORICO_CLIENT_PHONE);
    if (cli) syncHistoricoClientMetrics(db, cli.id);
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'BI_IMPORT',
      acao: 'REMOVER_PERIODO_HISTORICO',
      entidade: 'historico_consolidado_legado',
      entidadeId: row.id,
      resumo: `Periodo historico ${row.codigo_periodo} desativado`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();
  return { ok: true, id: row.id };
}

module.exports = {
  HISTORICO_CLIENT_PHONE,
  HISTORICO_OP_LOGIN,
  ensureHistoricoIdentity,
  syncHistoricoClientMetrics,
  HYGIENE_DICTIONARY,
  sanitizeServiceName,
  classifyServiceDomain,
  importLegacySpreadsheet,
  listImportedLegacyPeriods,
  deactivateLegacyPeriod
};
