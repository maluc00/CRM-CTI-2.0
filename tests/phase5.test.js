'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');
const { parseXlsxBuffer } = require('../src/utils/xlsx-lite');
const { fnv1aHash, renderSpintax, isWithinBusinessHours } = require('../src/services/whatsapp-antiban-service');
const { dispatchSmartMessage } = require('../src/services/whatsapp-crm-service');
const { stripPii, analyzeWithLocalAi } = require('../src/services/local-ai-service');

function createTempDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cti-final-phase5-'));
}

function removeDirSafe(dirPath) {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true });
  } catch (_err) {
    // Ignora cleanup Windows
  }
}

class CookieClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
  }

  _absorb(res) {
    const rawList = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of rawList) {
      const first = String(raw || '').split(';')[0];
      const eq = first.indexOf('=');
      if (eq <= 0) continue;
      const k = first.slice(0, eq).trim();
      const v = first.slice(eq + 1).trim();
      if (!v || /Max-Age=0/i.test(raw)) this.cookies.delete(k);
      else this.cookies.set(k, v);
    }
  }

  async req(method, urlPath, body = undefined, extraHeaders = {}) {
    const headers = { ...extraHeaders };
    const cookieStr = Array.from(this.cookies.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
    if (cookieStr) headers.Cookie = cookieStr;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${this.baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    this._absorb(res);
    const buf = Buffer.from(await res.arrayBuffer());
    const text = buf.toString('utf8');
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_err) { json = null; }
    return { status: res.status, headers: res.headers, text, buf, json };
  }
}

test('Fase 5 - Catalogo BOM/CMP/Kardex, Importacao CTI2025 -> usuario historico, Super BI/Forecast/Exports, WhatsApp 6 Reguas/NPS e IA Local', async (t) => {
  const dataDir = createTempDataDir();
  const server = createAppServer({ dataDir, port: 0, enforceLanPinOnLoopback: false });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.stop();
    removeDirSafe(dataDir);
  });

  const gestor = new CookieClient(baseUrl);
  await gestor.req('POST', '/api/auth/setup', {
    nome: 'Allan Gestor',
    login: 'allan',
    senha: 'pass-gestor',
    gestao_pin: '4321'
  });

  // 1. Catalogo Completo, BOM, Compra CMP, Ajuste Kardex e Combo
  const insRes = await gestor.req('POST', '/api/catalog/items', {
    tipo: 'INSUMO',
    dominio: 'OPTICA',
    nome_tecnico: 'Solda Prata Micro',
    abreviacao_balcao: 'Solda Micro',
    custo_medio_ponderado: 10,
    estoque_atual: 10,
    estoque_minimo: 4,
    unidade: 'UN'
  });
  assert.equal(insRes.status, 201);
  const insumoId = insRes.json.item.id;

  const srvRes = await gestor.req('POST', '/api/catalog/items', {
    tipo: 'SERVICO',
    dominio: 'OPTICA',
    nome_tecnico: 'Micro Solda Especial',
    abreviacao_balcao: 'Micro Solda',
    preco_venda: 90,
    bom_itens: [{ insumo_id: insumoId, quantidade_consumida: 2 }]
  });
  assert.equal(srvRes.status, 201);
  assert.equal(srvRes.json.item.custo_bom, 20);

  // Compra: 10 unidades a R$ 200 (R$ 20/un). CMP: ((10*10)+200)/20 = 15 -> servico BOM vira 30
  const buyRes = await gestor.req('POST', '/api/catalog/purchase', {
    item_id: insumoId,
    quantidade: 10,
    valor_pago: 200
  });
  assert.equal(buyRes.status, 201);
  assert.equal(buyRes.json.item.custo_medio_ponderado, 15);
  assert.equal(buyRes.json.item.estoque_atual, 20);

  const adjRes = await gestor.req('POST', '/api/catalog/adjust', {
    item_id: insumoId,
    nova_quantidade: 18,
    motivo: 'Conferencia fisica de prateleira'
  });
  assert.equal(adjRes.status, 201);
  assert.equal(adjRes.json.item.estoque_atual, 18);

  const comboRes = await gestor.req('POST', '/api/catalog/combos', {
    nome: 'Pacote Solda + Revisao',
    dominio: 'OPTICA',
    preco_combo: 75,
    itens: [{ item_id: srvRes.json.item.id, quantidade: 1 }]
  });
  assert.equal(comboRes.status, 201);
  assert.equal(comboRes.json.combo.economia_gerada, 15);

  const catList = await gestor.req('GET', '/api/catalog');
  assert.equal(catList.status, 200);
  const updatedSrv = catList.json.items.find((i) => i.id === srvRes.json.item.id);
  assert.equal(updatedSrv.custo_bom, 30);
  assert.ok(catList.json.recentMovements.length >= 2);

  // 2. Importacao REAL de CTI2025.xlsx (ou CSV sintetico equivalente em ambiente CI isolado) para usuario "historico"
  const legInit = await gestor.req('GET', '/api/bi/legacy');
  assert.equal(legInit.status, 200);
  const hasWorkspaceXlsx = Boolean(legInit.json.workspace_cti2025_disponivel);

  if (hasWorkspaceXlsx) {
    const partialImport = await gestor.req('POST', '/api/bi/import', {
      use_workspace_default: true,
      dryRun: true,
      start_date: '2025-03-01',
      end_date: '2025-05-31'
    });
    assert.equal(partialImport.status, 200);
    assert.equal(partialImport.json.dry_run, true);
    assert.equal(partialImport.json.usuario_destino, 'historico');
    assert.equal(partialImport.json.periodos_importados, 3);

    const fullImport = await gestor.req('POST', '/api/bi/import', {
      use_workspace_default: true,
      dryRun: false
    });
    assert.equal(fullImport.status, 200);
    assert.equal(fullImport.json.usuario_destino, 'historico');
    assert.ok(fullImport.json.ano_summary['2025'].meses === 12);
    assert.ok(fullImport.json.ano_summary['2024'].meses === 12);
    assert.ok(fullImport.json.relatorio_higienizacao.some((h) => h.higienizado === 'AJUSTE'));
  } else {
    const ciCsvLegacy = [
      'data;servico;valor;p.a;dominio',
      '2024-06-10;AJUSTES;600,00;10;OPTICA',
      '2024-12-10;SOLDA METAL;900,00;12;OPTICA',
      '2025-12-01;SOLDA METAL;320,00;4;OPTICA',
      '2025-12-02;AJUSTES;150,00;3;OPTICA',
      '2025-12-03;PLAQUETAS;120,00;4;OPTICA',
      '2025-12-04;HASTES;400,00;2;OPTICA',
      '2025-12-05;MOLA FLEX;250,00;3;OPTICA',
      '2025-12-06;LIMPEZA GERAL;180,00;3;OPTICA'
    ].join('\n');
    const ciImport = await gestor.req('POST', '/api/bi/import', {
      fileName: 'historico_ci_2024_2025.csv',
      csvText: ciCsvLegacy
    });
    assert.equal(ciImport.status, 200);
    assert.equal(ciImport.json.usuario_destino, 'historico');
    assert.ok(ciImport.json.ano_summary['2025'].receita_bruta >= 1400);
    assert.ok(ciImport.json.ano_summary['2024'].receita_bruta >= 1500);
  }

  // Importa tambem CSV generico de outro periodo (2026) provando suporte a qualquer periodo
  const csv2026 = 'data;servico;valor;p.a;dominio\n2026-07-15;SOLDA LASER;180,00;2;OPTICA\n2026-07-16;AJUSTES;40,00;1;OPTICA\n';
  const imp2026 = await gestor.req('POST', '/api/bi/import', {
    fileName: 'movimento_2026.csv',
    csvText: csv2026
  });
  assert.equal(imp2026.status, 200);
  assert.equal(imp2026.json.ano_summary['2026'].receita_bruta, 220);

  // Confere cliente "Historico" e seu prontuario enriquecido
  const histClients = await gestor.req('GET', '/api/clients?search=Historico');
  const histClient = histClients.json.clients.find((c) => c.telefone_e164 === '+5500000000001');
  assert.ok(histClient);
  assert.ok(histClient.ltv_acumulado > (hasWorkspaceXlsx ? 100000 : 1000));
  assert.ok(histClient.total_os > (hasWorkspaceXlsx ? 1000 : 15));

  const histDossier = await gestor.req('GET', `/api/clients/${histClient.id}/dossier`);
  assert.equal(histDossier.status, 200);
  assert.ok(histDossier.json.historico_legado);
  assert.ok(histDossier.json.historico_legado.periodos.length >= (hasWorkspaceXlsx ? 25 : 4));
  assert.ok(histDossier.json.historico_legado.top_servicos_historicos.length > 0);

  // 3. Super BI, DRE, ABC, Battle Mode, Forecast & Exportacoes Zero-Dep
  const bi2025 = await gestor.req('GET', '/api/bi/dashboard?mode=YEAR&year=2025');
  assert.equal(bi2025.status, 200);
  assert.ok(bi2025.json.kpis.receita_bruta > (hasWorkspaceXlsx ? 80000 : 1000));
  assert.ok(bi2025.json.kpis.pa > (hasWorkspaceXlsx ? 2000 : 10));
  assert.ok(bi2025.json.abc.itens.length >= 5);
  assert.ok(bi2025.json.insights.mapa_calor_semana.length >= 6);
  assert.ok(bi2025.json.insights.custo_oportunidade_hora.valor_hora > 0);

  const biAll = await gestor.req('GET', '/api/bi/dashboard?mode=ALL');
  assert.equal(biAll.status, 200);
  assert.ok(biAll.json.kpis.receita_bruta > bi2025.json.kpis.receita_bruta);

  const cmpRes = await gestor.req('POST', '/api/bi/compare', {
    periods: [
      { mode: 'YEAR', year: 2024, label: '2024' },
      { mode: 'YEAR', year: 2025, label: '2025' }
    ]
  });
  assert.equal(cmpRes.status, 200);
  assert.equal(cmpRes.json.comparacoes.length, 2);

  const simRes = await gestor.req('POST', '/api/bi/simulate', {
    delta_reais: 5,
    query: { mode: 'YEAR', year: 2025 }
  });
  assert.equal(simRes.status, 200);
  assert.ok(simRes.json.impacto_anual > 0);

  const fcRes = await gestor.req('GET', '/api/bi/forecast?mode=MONTH&year=2025&month=12');
  assert.equal(fcRes.status, 200);
  assert.ok(fcRes.json.cenarios.realista.receita_projetada > 0);

  const pdfRes = await gestor.req('GET', '/api/bi/export/pdf?mode=YEAR&year=2025');
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.buf.slice(0, 8).toString('ascii'), '%PDF-1.4');

  const xlsxRes = await gestor.req('GET', '/api/bi/export/xlsx?mode=YEAR&year=2025');
  assert.equal(xlsxRes.status, 200);
  const parsedExport = parseXlsxBuffer(xlsxRes.buf);
  assert.equal(parsedExport.sheets.length, 4);

  const csvRes = await gestor.req('GET', '/api/bi/export/csv?mode=YEAR&year=2025');
  assert.equal(csvRes.status, 200);
  assert.ok(csvRes.text.includes('SECAO;RESUMO_KPIS'));

  // 4. WhatsApp Anti-Ban, 6 Reguas, Linha Fixa & NPS Protetivo
  const sp1 = renderSpintax('{Ola|Oi} {cliente}, {tudo bem|como vai}?', { cliente: 'Maria' }, 0);
  const sp2 = renderSpintax('{Ola|Oi} {cliente}, {tudo bem|como vai}?', { cliente: 'Maria' }, 1);
  assert.notEqual(fnv1aHash(sp1), fnv1aHash(sp2));
  assert.equal(isWithinBusinessHours('2026-12-12 10:00:00', { janela_inicio: '08:30', janela_fim: '19:30' }), true);
  assert.equal(isWithinBusinessHours('2026-12-12 22:00:00', { janela_inicio: '08:30', janela_fim: '19:30' }), false);

  const cliMov = await gestor.req('POST', '/api/clients', { nome: 'Renata Movel', telefone: '(11) 98888-7777' });
  const cliFixo = await gestor.req('POST', '/api/clients', { nome: 'Loja Fixo', telefone: '(11) 3222-4444' });

  const osMov = await gestor.req('POST', '/api/os', {
    cliente_id: cliMov.json.client.id,
    dominio: 'OPTICA',
    itens: [{ item_id: srvRes.json.item.id, quantidade: 1 }]
  });
  const osFixo = await gestor.req('POST', '/api/os', {
    cliente_id: cliFixo.json.client.id,
    dominio: 'OPTICA',
    itens: [{ item_id: srvRes.json.item.id, quantidade: 1 }]
  });

  await gestor.req('POST', `/api/os/${osMov.json.order.id}/status`, { status: 'PRONTO' });
  await gestor.req('POST', `/api/os/${osFixo.json.order.id}/status`, { status: 'PRONTO' });

  const rulersRes = await gestor.req('POST', '/api/whatsapp/run-rulers', {});
  assert.equal(rulersRes.status, 200);
  assert.ok(rulersRes.json.enfileirados >= 1);
  assert.ok(rulersRes.json.ignorados_fixo >= 1);

  const qRes = await gestor.req('GET', '/api/whatsapp/queue');
  const itemMov = qRes.json.items.find((w) => w.os_id === osMov.json.order.id);
  const itemFixo = qRes.json.items.find((w) => w.os_id === osFixo.json.order.id);
  assert.equal(itemFixo.status_envio, 'IGNORADO_FIXO');

  const blockedFixo = await gestor.req('POST', `/api/whatsapp/queue/${itemFixo.id}/dispatch`, {});
  assert.equal(blockedFixo.status, 400);

  const sentMov = await gestor.req('POST', `/api/whatsapp/queue/${itemMov.id}/dispatch`, {});
  assert.equal(sentMov.status, 200);
  assert.ok(sentMov.json.wa_url.startsWith('https://wa.me/5511988887777?text='));

  // 4b. Etapa 3: Comprovante PNG no gatilho COMPROVANTE_INICIO via API Evolution mockada
  await gestor.req('PUT', '/api/whatsapp/config', {
    api_enabled: true,
    api_provider: 'EVOLUTION',
    api_base_url: 'http://127.0.0.1:19999',
    api_instance: 'cti'
  });
  let capturedMediaCall = null;
  const mediaRes = await dispatchSmartMessage(server.db, {
    os_id: osMov.json.order.id,
    gatilho: 'COMPROVANTE_INICIO',
    media_base64: 'data:image/png;base64,iVBORw0KGgo=',
    media_filename: 'Comprovante-OS.png',
    fetchImpl: async (url, opts) => {
      capturedMediaCall = { url, body: JSON.parse(opts.body) };
      return { ok: true, status: 200 };
    }
  }, { nome: 'Gestor' });
  assert.equal(mediaRes.dispatched_via, 'API_EVOLUTION');
  assert.equal(mediaRes.has_media, true);
  assert.ok(capturedMediaCall?.url.endsWith('/message/sendMedia/cti'));
  assert.equal(capturedMediaCall?.body.mediatype, 'image');
  assert.equal(capturedMediaCall?.body.fileName, 'Comprovante-OS.png');
  await gestor.req('PUT', '/api/whatsapp/config', { api_enabled: false });

  // NPS Protetivo
  await gestor.req('PUT', '/api/whatsapp/config', { google_review_url: 'https://g.page/r/oti-teste' });
  const npsProm = await gestor.req('POST', '/api/whatsapp/nps', { os_id: osMov.json.order.id, nota: 3, comentario: 'Excelente' });
  assert.equal(npsProm.status, 201);
  assert.equal(npsProm.json.google_review_bloqueado, false);
  assert.equal(npsProm.json.google_review_url, 'https://g.page/r/oti-teste');

  const npsDet = await gestor.req('POST', '/api/whatsapp/nps', { os_id: osFixo.json.order.id, nota: 1, comentario: 'Ficou torto' });
  assert.equal(npsDet.status, 201);
  assert.equal(npsDet.json.google_review_bloqueado, true);
  assert.equal(npsDet.json.google_review_url, null);
  assert.equal(npsDet.json.acao_recomendada, 'CONTENCAO_IMEDIATA');

  const npsResolve = await gestor.req('POST', `/api/whatsapp/nps/${npsDet.json.nps.id}/resolve`, {});
  assert.equal(npsResolve.status, 200);
  assert.equal(npsResolve.json.nps.alerta_resolvido, 1);

  // 5. IA Local Opcional (stripPii + degradacao offline segura)
  const sanitized = stripPii('Cliente CPF 123.456.789-00 tel (11) 98888-7777 email a@b.com');
  assert.ok(!sanitized.includes('123.456.789-00') && !sanitized.includes('98888-7777') && !sanitized.includes('a@b.com'));

  await gestor.req('PUT', '/api/ai-local/config', {
    enabled: true, provider: 'ollama', endpoint: 'http://127.0.0.1:59999', model: 'llama3.2'
  });
  const aiOffline = await analyzeWithLocalAi(server.db, { custom_question: 'Resumo' }, {}, async () => {
    throw new Error('ECONNREFUSED');
  });
  assert.equal(aiOffline.ok, false);
  assert.equal(aiOffline.offline, true);

  // 6. Ativos estaticos da Fase 5 e auditoria
  for (const asset of [
    '/css/bi-catalog-wpp.css',
    '/js/utils/audio-synth.js',
    '/js/utils/receipt-image.js',
    '/js/utils/bi-charts.js',
    '/js/views/view-catalog.js',
    '/js/views/view-bi.js',
    '/js/views/view-whatsapp.js'
  ]) {
    const res = await gestor.req('GET', asset);
    assert.equal(res.status, 200);
  }

  const auditRes = await gestor.req('GET', '/api/auth/auditoria?limit=40');
  const histLogs = auditRes.json.auditoria.filter((a) => a.operador_nome === 'Historico' && a.acao === 'IMPORTAR_PLANILHA_HISTORICO');
  assert.ok(histLogs.length >= 2);
});
