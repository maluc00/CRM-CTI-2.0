'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');
const { buildPixPayload, computeCrc16 } = require('../src/utils/pix-brcode');

function createTempDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cti-final-phase4-'));
}

function removeDirSafe(dirPath) {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true });
  } catch (_err) {
    // Ignora cleanup no Windows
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
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_err) { json = null; }
    return { status: res.status, headers: res.headers, text, json };
  }
}

test('Fase 4 - Caixa 3 Colunas, PDV Baixa Rapida, PIX BRCode, Estorno, Fechamento Cego, Contas a Pagar e Comissoes', async (t) => {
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

  // 1. PIX BRCode unitario e endpoint /api/cash/pix-qr
  const qrEmpty = await gestor.req('GET', '/api/cash/pix-qr?amount=50&txid=OS1');
  assert.equal(qrEmpty.status, 200);
  assert.equal(qrEmpty.json.configured, false);

  const samplePix = buildPixPayload({
    pixKey: '11999998888',
    merchantName: 'Otica Teste',
    merchantCity: 'Sao Paulo',
    amount: 125.5,
    txid: 'OS20260001'
  });
  assert.ok(samplePix.includes('br.gov.bcb.pix'));
  assert.ok(samplePix.includes('5406125.50'));
  const bodyNoCrc = samplePix.slice(0, -4);
  assert.equal(samplePix.slice(-4), computeCrc16(bodyNoCrc));

  const setPix = await gestor.req('PUT', '/api/system/settings', {
    pix_key: '11999998888',
    partners_mode_enabled: true,
    card_fees: { debito_pct: 1.5, credito_1x_pct: 3.0, credito_parcelado_pct: 5.0 }
  });
  assert.equal(setPix.status, 200);

  const qrOk = await gestor.req('GET', '/api/cash/pix-qr?amount=125.50&txid=OS20260001');
  assert.equal(qrOk.status, 200);
  assert.equal(qrOk.json.configured, true);
  assert.ok(qrOk.json.qrSvg.includes('<svg'));

  // 2. Abertura de Caixa, bloqueio dupla abertura, Sangria & Suprimento
  const openRes = await gestor.req('POST', '/api/cash/open', {
    saldo_inicial_especie: 100,
    observacoes: 'Turno manha'
  });
  assert.equal(openRes.status, 201);
  assert.equal(openRes.json.aberto, true);
  assert.equal(openRes.json.colunas.gaveta_especie.saldo_esperado, 100);

  const dupOpen = await gestor.req('POST', '/api/cash/open', { saldo_inicial_especie: 50 });
  assert.equal(dupOpen.status, 400);

  const supRes = await gestor.req('POST', '/api/cash/movement', {
    tipo_movimento: 'SUPRIMENTO',
    valor: 50,
    descricao: 'Reforco de troco'
  });
  assert.equal(supRes.status, 201);

  const sanRes = await gestor.req('POST', '/api/cash/movement', {
    tipo_movimento: 'SANGRIA',
    valor: 20,
    descricao: 'Compra embalagem'
  });
  assert.equal(sanRes.status, 201);
  assert.equal(sanRes.json.dashboard.colunas.gaveta_especie.saldo_esperado, 130);

  // 3. PDV Popup: Baixa Rapida de Pendencia (parcial + total com entregar_agora e troco)
  const cli = await gestor.req('POST', '/api/clients', {
    nome: 'Carlos Pendencia',
    telefone: '(11) 97777-6666'
  });
  assert.equal(cli.status, 201);

  const catLookup = await gestor.req('GET', '/api/catalog/lookup');
  const solda = catLookup.json.itens.find((i) => i.codigo_sku === 'OPT-SRV-SOLDA');
  assert.ok(solda);

  const partnerRes = await gestor.req('POST', '/api/partners', {
    nome: 'Marcos Tecnico',
    optica_pct: 30,
    cutelaria_pct: 40
  });
  assert.equal(partnerRes.status, 201);
  const partnerId = partnerRes.json.partner.id;

  const osCreate = await gestor.req('POST', '/api/os', {
    cliente_id: cli.json.client.id,
    parceiro_id: partnerId,
    dominio: 'OPTICA',
    modo_abertura: 'EXPRESS',
    marca_modelo: 'Ray-Ban Titanium',
    itens: [{ item_id: solda.id, quantidade: 1, valor_unitario: 120 }]
  });
  assert.equal(osCreate.status, 201);
  const osId = osCreate.json.order.id;

  await gestor.req('POST', `/api/os/${osId}/status`, { status: 'PRONTO' });

  const pendList = await gestor.req('GET', '/api/cash/pending-orders?search=Carlos');
  assert.equal(pendList.status, 200);
  assert.equal(pendList.json.orders.length, 1);
  assert.equal(pendList.json.orders[0].saldo_devedor, 120);

  const pendByMaskedPhone = await gestor.req('GET', `/api/cash/pending-orders?search=${encodeURIComponent('(11) 97777-6666')}`);
  assert.equal(pendByMaskedPhone.status, 200);
  assert.equal(pendByMaskedPhone.json.orders.length, 1);
  assert.equal(pendByMaskedPhone.json.orders[0].id, osId);

  // Bloqueia troco em PIX
  const badPix = await gestor.req('POST', `/api/cash/pdv/pay-order/${osId}`, {
    pagamentos: [{ meio_pagamento: 'PIX', valor: 50, valor_recebido: 100 }]
  });
  assert.equal(badPix.status, 400);

  // Baixa parcial R$ 50 em PIX
  const partPay = await gestor.req('POST', `/api/cash/pdv/pay-order/${osId}`, {
    pagamentos: [{ meio_pagamento: 'PIX', valor: 50 }],
    entregar_agora: true
  }, { 'x-idempotency-key': 'pdv-part-1' });
  assert.equal(partPay.status, 200);
  assert.equal(partPay.json.quitada, false);
  assert.equal(partPay.json.entregue, false);
  assert.equal(partPay.json.order.saldo_devedor, 70);

  // Baixa final R$ 70 em Dinheiro com nota de R$ 100 (troco R$ 30) e entregar_agora
  const finalPay = await gestor.req('POST', `/api/cash/pdv/pay-order/${osId}`, {
    pagamentos: [{ meio_pagamento: 'ESPECIE', valor: 70, valor_recebido: 100 }],
    entregar_agora: true
  }, { 'x-idempotency-key': 'pdv-final-1' });
  assert.equal(finalPay.status, 200);
  assert.equal(finalPay.json.quitada, true);
  assert.equal(finalPay.json.entregue, true);
  assert.equal(finalPay.json.troco_total, 30);
  assert.equal(finalPay.json.order.status, 'ENTREGUE');

  // 4. Venda Balcao Avulsa (PDV direct-sale) com desconto + split + baixa BOM
  const prodRes = await gestor.req('POST', '/api/catalog/quick-item', {
    tipo: 'PRODUTO',
    dominio: 'OPTICA',
    nome_tecnico: 'Spray Limpa Lentes 60ml',
    abreviacao_balcao: 'Spray 60ml',
    preco_venda: 35
  });
  assert.equal(prodRes.status, 201);
  const sprayId = prodRes.json.item.id;
  server.db.prepare('UPDATE catalogo_itens SET estoque_atual = 2, estoque_minimo = 5 WHERE id = ?').run(sprayId);

  const saleRes = await gestor.req('POST', '/api/cash/pdv/direct-sale', {
    itens: [{ item_id: sprayId, quantidade: 1, valor_unitario: 35 }],
    desconto_valor: 5,
    desconto_tipo: 'VALOR',
    pagamentos: [
      { meio_pagamento: 'CARTAO_DEBITO', valor: 20 },
      { meio_pagamento: 'ESPECIE', valor: 10, valor_recebido: 20 }
    ]
  }, { 'x-idempotency-key': 'pdv-sale-1' });
  assert.equal(saleRes.status, 201);
  assert.equal(saleRes.json.venda.total, 30);
  assert.equal(saleRes.json.venda.troco_total, 10);
  assert.ok(saleRes.json.stockAlerts.some((a) => a.item_id === sprayId));

  // 5. Conciliacao PIX e Estorno Imutavel (requer GESTAO, bloqueia duplicado)
  const dashMid = await gestor.req('GET', '/api/cash/dashboard');
  const pixEntry = dashMid.json.lancamentos.find((l) => l.meio_pagamento === 'PIX' && l.os_id === osId);
  const cardEntry = dashMid.json.lancamentos.find((l) => l.meio_pagamento === 'CARTAO_DEBITO');
  assert.ok(pixEntry && cardEntry);

  const recRes = await gestor.req('POST', `/api/cash/reconcile/${pixEntry.id}`, {});
  assert.equal(recRes.status, 200);
  assert.equal(recRes.json.conciliado, true);

  // Operador Balcao nao pode estornar nem ver Contas a Pagar
  await gestor.req('POST', '/api/auth/operadores', {
    nome: 'Julia Balcao',
    login: 'julia',
    senha: 'pass-balcao',
    perfil: 'BALCAO'
  });
  const balcao = new CookieClient(baseUrl);
  await balcao.req('POST', '/api/auth/login', { login: 'julia', senha: 'pass-balcao' });
  const deniedEstorno = await balcao.req('POST', `/api/cash/estorno/${cardEntry.id}`, { justificativa: 'Tentativa' });
  assert.equal(deniedEstorno.status, 403);
  const deniedPayables = await balcao.req('GET', '/api/payables');
  assert.equal(deniedPayables.status, 403);

  // Gestor estorna lancamento da venda cartao
  const estOk = await gestor.req('POST', `/api/cash/estorno/${cardEntry.id}`, {
    justificativa: 'Cliente desistiu da compra no balcao'
  });
  assert.equal(estOk.status, 201);
  assert.equal(estOk.json.estorno.tipo_movimento, 'ESTORNO');

  const estDup = await gestor.req('POST', `/api/cash/estorno/${cardEntry.id}`, {
    justificativa: 'Duplicado'
  });
  assert.equal(estDup.status, 409);
  assert.equal(estDup.json.code, 'ESTORNO_DUPLICADO');

  // 6. Contas a Pagar + Recorrencia + Semaforo 15d
  const todayIso = new Date().toISOString().slice(0, 10);
  const cpRes = await gestor.req('POST', '/api/payables', {
    descricao: 'Internet Fibra Oficina',
    categoria: 'DESPESA_FIXA',
    valor: 150,
    data_vencimento: todayIso,
    recorrente_mensal: true
  });
  assert.equal(cpRes.status, 201);
  const cpId = cpRes.json.conta.id;

  const cpPay = await gestor.req('POST', `/api/payables/${cpId}/pay`, {
    meio_pagamento: 'PIX'
  });
  assert.equal(cpPay.status, 200);
  assert.equal(cpPay.json.conta.status, 'PAGO');
  assert.ok(cpPay.json.proxima_recorrente && cpPay.json.proxima_recorrente.status === 'PENDENTE');

  const cpList = await gestor.req('GET', '/api/payables?status=ALL');
  assert.equal(cpList.status, 200);
  assert.ok(['CONFORTAVEL', 'APERTO', 'RISCO'].includes(cpList.json.projecao.semaforo));

  // 7. Comissoes de Parceiros (BRUTO vs LIQUIDO_BOM + bloqueio pagamento duplo)
  const commBruto = await gestor.req('GET', '/api/partners/commissions?base=BRUTO');
  assert.equal(commBruto.status, 200);
  const marcos = commBruto.json.parceiros.find((p) => p.parceiro.id === partnerId);
  assert.ok(marcos);
  assert.equal(marcos.comissao_pendente, 36); // 30% de 120 = 36

  const payComm = await gestor.req('POST', '/api/partners/commissions/pay', {
    parceiro_id: partnerId,
    meio_pagamento: 'PIX',
    base: 'BRUTO'
  });
  assert.equal(payComm.status, 201);
  assert.equal(payComm.json.recibo.valor_pago, 36);

  const dupComm = await gestor.req('POST', '/api/partners/commissions/pay', {
    parceiro_id: partnerId,
    meio_pagamento: 'PIX',
    base: 'BRUTO'
  });
  assert.equal(dupComm.status, 400);

  // 8. Fechamento Cego: exige justificativa quando houver quebra, depois fecha e aparece no historico/Raio-X
  // Esperado na gaveta = 100 (inicial) + 50 (sup) - 20 (san) + 70 (OS) + 10 (PDV) = 210
  const closeMismatch = await gestor.req('POST', '/api/cash/close', {
    contagem_denominacoes: { '100': 2 }, // R$ 200 => quebra de -10
    conferencia_pix_ok: true,
    conferencia_cartao_ok: true,
    observacoes: ''
  });
  assert.equal(closeMismatch.status, 409);
  assert.equal(closeMismatch.json.code, 'JUSTIFICATIVA_QUEBRA_OBRIGATORIA');
  assert.equal(closeMismatch.json.esperado_especie, 210);
  assert.equal(closeMismatch.json.quebra_sobra, -10);

  const closeOk = await gestor.req('POST', '/api/cash/close', {
    contagem_denominacoes: { '100': 2 },
    conferencia_pix_ok: true,
    conferencia_cartao_ok: true,
    observacoes: 'Nota de 10 usada para cafe do entregador'
  });
  assert.equal(closeOk.status, 200);
  assert.equal(closeOk.json.sessao.status, 'FECHADO');
  assert.equal(closeOk.json.sessao.quebra_sobra_valor, -10);

  const histRes = await gestor.req('GET', '/api/cash/history');
  assert.equal(histRes.status, 200);
  assert.equal(histRes.json.shifts.length, 1);

  // 8b. Etapa 2: lookup-phone com last_frame + 3 formas de pagamento + desconto pos-aceite em PRONTO
  const lookupRes = await gestor.req('GET', `/api/clients/lookup-phone?telefone=${encodeURIComponent('(11) 97777-6666')}`);
  assert.equal(lookupRes.status, 200);
  assert.equal(lookupRes.json.client.nome, 'Carlos Pendencia');
  assert.equal(lookupRes.json.last_frame?.marca_modelo, 'Ray-Ban Titanium');

  assert.equal((await gestor.req('POST', '/api/cash/open', { saldo_inicial_especie: 0 })).status, 201);
  const osSplitRes = await gestor.req('POST', '/api/os', {
    cliente_id: cli.json.client.id,
    dominio: 'OPTICA',
    modo_abertura: 'EXPRESS',
    itens: [{ item_id: solda.id, quantidade: 1, valor_unitario: 120 }]
  });
  assert.equal(osSplitRes.status, 201);
  const osSplitId = osSplitRes.json.order.id;
  await gestor.req('POST', `/api/os/${osSplitId}/status`, { status: 'PRONTO' });

  const splitDiscountPay = await gestor.req('POST', `/api/cash/pdv/pay-order/${osSplitId}`, {
    desconto_tipo: 'PERCENTUAL',
    desconto_valor: 10,
    entregar_agora: false,
    pagamentos: [
      { meio_pagamento: 'PIX', valor: 38 },
      { meio_pagamento: 'ESPECIE', valor: 30, valor_recebido: 30 },
      { meio_pagamento: 'CARTAO_DEBITO', valor: 40 }
    ]
  }, { 'x-idempotency-key': 'pdv-split-3x' });
  assert.equal(splitDiscountPay.status, 200);
  assert.equal(splitDiscountPay.json.order.valor_total, 108);
  assert.equal(splitDiscountPay.json.order.saldo_devedor, 0);
  assert.equal(splitDiscountPay.json.quitada, true);
  assert.equal(splitDiscountPay.json.entregue, false);
  assert.equal(splitDiscountPay.json.order.status, 'PRONTO');

  // 8c. Etapa 1 Custos: Reposicao sugerida, manutencao de equipamentos e fechamento mensal
  const restockRes = await gestor.req('GET', '/api/costs/restock-suggestions');
  assert.equal(restockRes.status, 200);
  assert.ok(restockRes.json.items.some((it) => it.item_id === sprayId && it.qtd_sugerida >= 1));

  const schedRes = await gestor.req('POST', `/api/costs/restock-suggestions/${sprayId}/schedule`, { quantidade: 4, valor: 60 });
  assert.equal(schedRes.status, 201);
  assert.equal(schedRes.json.conta.categoria, 'REPOSICAO_ESTOQUE');

  const eqCreate = await gestor.req('POST', '/api/costs/equipment', { nome: 'Maquina de Solda', intervalo_dias: 60, custo_estimado: 80 });
  assert.equal(eqCreate.status, 201);
  const maintRes = await gestor.req('POST', `/api/costs/equipment/${eqCreate.json.equipamento.id}/maintenance`, {
    custo: 80,
    meio_pagamento: 'PIX',
    pagar_agora: true,
    observacao: 'Troca de ponteira'
  });
  assert.equal(maintRes.status, 201);
  assert.equal(maintRes.json.conta.status, 'PAGO');

  const closingPrev = await gestor.req('GET', '/api/costs/monthly-closing');
  assert.equal(closingPrev.status, 200);
  assert.ok(closingPrev.json.entradas.receita_bruta > 0);
  assert.ok(closingPrev.json.saidas.despesas_pagas >= 80);

  const closingSave = await gestor.req('POST', '/api/costs/monthly-closing', { competencia: closingPrev.json.competencia, observacoes: 'Fechamento teste' });
  assert.equal(closingSave.status, 201);
  assert.ok(closingSave.json.fechamento_salvo);
  assert.equal(closingSave.json.historico.length, 1);

  // 9. Integridade dos ativos HTML/CSS/JS da Fase 4 e Auditoria
  for (const asset of [
    '/css/finance-views.css',
    '/js/utils/payment-widget.js',
    '/js/modals/modal-pdv.js',
    '/js/modals/modal-cash-close.js',
    '/js/views/view-cash.js',
    '/js/views/view-gestao-closing.js',
    '/js/views/view-gestao-finance.js'
  ]) {
    const assetRes = await gestor.req('GET', asset);
    assert.equal(assetRes.status, 200);
  }

  const auditRes = await gestor.req('GET', '/api/auth/auditoria?limit=30');
  assert.equal(auditRes.status, 200);
  const actions = new Set(auditRes.json.auditoria.map((a) => a.acao));
  assert.ok(actions.has('ABRIR_CAIXA'));
  assert.ok(actions.has('BAIXA_PENDENCIA_OS'));
  assert.ok(actions.has('VENDA_BALCAO'));
  assert.ok(actions.has('ESTORNO_LEDGER'));
  assert.ok(actions.has('PAGAR_CONTA'));
  assert.ok(actions.has('PAGAR_COMISSAO'));
  assert.ok(actions.has('FECHAR_CAIXA'));
});
