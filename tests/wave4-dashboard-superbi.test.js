'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');

function createTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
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

  async req(method, urlPath, body = undefined) {
    const headers = {};
    const cookieStr = Array.from(this.cookies.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
    if (cookieStr) headers.Cookie = cookieStr;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${this.baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    this._absorb(res);
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_err) { json = null; }
    return { status: res.status, text, json };
  }
}

test('Onda 4 - Dashboard Operacional/Executivo, Super BI Ops/Quality, What-If, Meta Reversa e Battle Mode', async (t) => {
  const dataDir = createTempDir('cti-wave4-data-');
  const appRootDir = createTempDir('cti-wave4-app-');
  const server = createAppServer({
    dataDir,
    rootDir: appRootDir,
    port: 0,
    enforceLanPinOnLoopback: false,
    disableBackgroundJobs: true
  });
  const port = await server.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.stop();
    removeDirSafe(dataDir);
    removeDirSafe(appRootDir);
  });

  const gestor = new CookieClient(baseUrl);
  const balcao = new CookieClient(baseUrl);
  const anon = new CookieClient(baseUrl);

  const setup = await gestor.req('POST', '/api/auth/setup', {
    nome: 'Gestor Onda4',
    login: 'gestor4',
    senha: 'pass-gestor4',
    gestao_pin: '4321'
  });
  assert.equal(setup.status, 201);

  const opBalcao = await gestor.req('POST', '/api/auth/operadores', {
    nome: 'Balcao Onda4',
    login: 'balcao4',
    senha: 'pass-balcao4',
    perfil: 'BALCAO'
  });
  assert.equal(opBalcao.status, 201);
  assert.equal((await balcao.req('POST', '/api/auth/login', { login: 'balcao4', senha: 'pass-balcao4' })).status, 200);

  // Abrir caixa e criar servico no catalogo
  assert.equal((await gestor.req('POST', '/api/cash/open', { saldo_inicial_especie: 150 })).status, 201);
  const catRes = await gestor.req('GET', '/api/catalog');
  assert.equal(catRes.status, 200);
  const svc = (catRes.json.items || []).find((i) => i.tipo === 'SERVICO');
  assert.ok(svc, 'Deve existir servico seedado no catalogo');

  // Criar clientes e OS: normal (paga via PIX -> PRONTO), cortesia, garantia/retrabalho, e cliente churn > 90d
  const c1 = await gestor.req('POST', '/api/clients', { nome: 'Maria Ativa', telefone: '11991112222' });
  const cChurn = await gestor.req('POST', '/api/clients', { nome: 'Carlos Sumido', telefone: '11993334444' });
  assert.equal(c1.status, 201);
  assert.equal(cChurn.status, 201);

  const os1 = await gestor.req('POST', '/api/os', {
    cliente_id: c1.json.client.id,
    dominio: 'OPTICA',
    prioridade_sla: 'URGENTE',
    material_peca: 'TITANIO',
    marca_modelo: 'Ray-Ban Clubmaster',
    itens: [{ item_id: svc.id, tipo: 'SERVICO', quantidade: 1, valor_unitario: 180 }],
    pagamentos: [{ meio_pagamento: 'PIX', valor: 180 }]
  });
  assert.equal(os1.status, 201);
  assert.equal((await gestor.req('POST', `/api/os/${os1.json.order.id}/status`, { status: 'PRONTO' })).status, 200);

  const osCortesia = await gestor.req('POST', '/api/os', {
    cliente_id: c1.json.client.id,
    dominio: 'OPTICA',
    material_peca: 'ACETATO',
    eh_cortesia: true,
    itens: [{ item_id: svc.id, tipo: 'SERVICO', quantidade: 1, valor_unitario: 50 }]
  });
  assert.equal(osCortesia.status, 201);

  const osGarantia = await gestor.req('POST', `/api/os/${os1.json.order.id}/retrabalho`, {
    causa_raiz_retrabalho: 'SOLDA_FRACA'
  });
  assert.equal(osGarantia.status, 201);
  server.db.prepare('UPDATE ordens_servico SET custo_nao_qualidade = 22.50 WHERE id = ?').run(osGarantia.json.order.id);

  // Simular ultima visita ha 120 dias para Carlos Sumido no radar de churn
  server.db.prepare(
    "UPDATE clientes SET total_os = 2, ltv_acumulado = 340.00, ultima_visita_em = date('now', 'localtime', '-120 days') WHERE id = ?"
  ).run(cChurn.json.client.id);

  // 1. Anonimo bloqueado; BALCAO ve apenas operational; GESTAO ve executive completo
  assert.equal((await anon.req('GET', '/api/dashboard/pulse')).status, 401);

  const pulseBalcao = await balcao.req('GET', '/api/dashboard/pulse');
  assert.equal(pulseBalcao.status, 200);
  assert.equal(pulseBalcao.json.executive, null, 'BALCAO nao deve receber cockpit financeiro');
  assert.ok(pulseBalcao.json.operational.kpis.na_fila >= 1);
  assert.ok(pulseBalcao.json.operational.kpis.em_bancada >= 1);
  assert.ok(pulseBalcao.json.operational.kpis.prontos_retirada >= 1);
  assert.ok(pulseBalcao.json.operational.ultima_os_id > 0);
  assert.ok(pulseBalcao.json.operational.kpis.total_em_aberto >= pulseBalcao.json.operational.attention_queue.length);
  assert.ok(pulseBalcao.json.operational.attention_queue.length >= 2);
  assert.equal(pulseBalcao.json.operational.attention_queue[0].prioridade_sla, 'URGENTE');
  assert.equal(typeof pulseBalcao.json.operational.attention_queue[0].is_landline, 'boolean');
  assert.equal(typeof pulseBalcao.json.operational.attention_queue[0].pode_avisar_wpp, 'boolean');

  const pulseGestao = await gestor.req('GET', '/api/dashboard/pulse');
  assert.equal(pulseGestao.status, 200);
  assert.ok(pulseGestao.json.executive, 'GESTAO deve receber bloco executive');
  assert.equal(pulseGestao.json.executive.faturamento_hoje.receita_bruta, 180);
  assert.ok(pulseGestao.json.executive.liquidez_15d.semaforo);
  assert.ok(pulseGestao.json.executive.mix_pagamentos.some((m) => m.meio === 'PIX' && m.valor_bruto === 180));
  assert.equal(pulseGestao.json.executive.alertas.retrabalhos_mes.qtd, 1);
  assert.equal(pulseGestao.json.executive.alertas.retrabalhos_mes.custo_nao_qualidade, 22.5);

  // 2. Super BI: Ops & Qualidade + Sazonalidade 12M + Churn > 90d
  assert.equal((await balcao.req('GET', '/api/bi/ops-quality')).status, 403);
  const opsRes = await gestor.req('GET', '/api/bi/ops-quality?mode=MONTH');
  assert.equal(opsRes.status, 200);
  assert.ok(opsRes.json.qualidade.cortesias_qtd >= 1);
  assert.ok(opsRes.json.qualidade.retrabalhos_qtd >= 1);
  assert.equal(opsRes.json.qualidade.custo_nao_qualidade, 22.5);
  assert.equal(opsRes.json.qualidade.top_causas_retrabalho[0].causa, 'SOLDA_FRACA');
  assert.ok(opsRes.json.mix_materiais.some((m) => m.label === 'TITANIO'));
  assert.equal(opsRes.json.sazonalidade_12m.length, 12);
  assert.ok(opsRes.json.churn_90d.clientes.some((c) => c.id === cChurn.json.client.id && c.dias_sem_voltar >= 119));

  // 2b. Regra BI vs Caixa: enquanto PRONTO, BI nao contabiliza receita da OS; apos ENTREGUE, contabiliza
  const biProntoRes = await gestor.req('POST', '/api/bi/simulate-whatif', {
    reajuste_preco_pct: 10,
    variacao_insumos_pct: 0,
    variacao_volume_pct: 20,
    query: { mode: 'MONTH' }
  });
  assert.equal(biProntoRes.status, 200);
  assert.equal(biProntoRes.json.atual.receita_bruta, 0);
  assert.equal((await gestor.req('POST', `/api/os/${os1.json.order.id}/status`, { status: 'ENTREGUE' })).status, 200);

  // 3. Simulador What-If (3 alavancas)
  const wiRes = await gestor.req('POST', '/api/bi/simulate-whatif', {
    reajuste_preco_pct: 10,
    variacao_insumos_pct: 0,
    variacao_volume_pct: 20,
    query: { mode: 'MONTH' }
  });
  assert.equal(wiRes.status, 200);
  assert.equal(wiRes.json.atual.receita_bruta, 180);
  assert.equal(wiRes.json.simulado.receita_bruta, 237.6);
  assert.ok(wiRes.json.delta_lucro > 0);

  // 4. Simulador Reverso de Meta de Lucro
  assert.equal((await gestor.req('POST', '/api/bi/simulate-profit-goal', { lucro_desejado: 0 })).status, 400);
  const revGoalRes = await gestor.req('POST', '/api/bi/simulate-profit-goal', {
    lucro_desejado: 4000,
    query: { mode: 'MONTH' }
  });
  assert.equal(revGoalRes.status, 200);
  assert.ok(revGoalRes.json.receita_necessaria > 4000);
  assert.ok(revGoalRes.json.os_necessarias >= 1);

  // 5. Battle Mode (comparar 2 periodos)
  const today = new Date();
  const curY = today.getFullYear();
  const curM = today.getMonth() + 1;
  const prevM = curM > 1 ? curM - 1 : 12;
  const prevY = curM > 1 ? curY : curY - 1;
  const cmpRes = await gestor.req('POST', '/api/bi/compare', {
    periods: [
      { mode: 'MONTH', year: prevY, month: prevM },
      { mode: 'MONTH', year: curY, month: curM }
    ]
  });
  assert.equal(cmpRes.status, 200);
  assert.equal(cmpRes.json.comparacoes.length, 2);
  assert.equal(cmpRes.json.comparacoes[1].receita_bruta, 180);

  // 6. Assets estaticos da Onda 4
  for (const asset of ['/js/utils/dashboard-svg.js', '/js/views/view-dashboard.js', '/js/views/view-bi-widgets.js']) {
    const r = await gestor.req('GET', asset);
    assert.equal(r.status, 200, `Asset ${asset} deve responder 200`);
  }
});
