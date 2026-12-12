(function attachPdvModal(global) {
  'use strict';

  function formatMoney(v) {
    return `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function roundMoney(v) {
    const n = Number(v || 0);
    return Number.isFinite(n) ? Math.round((n + Number.EPSILON) * 100) / 100 : 0;
  }

  function open(opts = {}) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const { newIdempotencyKey } = global.CTI_API;

    let activeTab = opts.tab === 'avulsa' ? 'avulsa' : 'pendencias';
    let cashOpen = true;
    let pendingOrders = [];
    let pendingSearch = '';
    let selectedOsId = opts.preselectOsId ? Number(opts.preselectOsId) : null;

    let receiveAmount = 0;
    let deliverOnPay = true;
    const payState = global.CTI_PAYMENT_WIDGET.createState(0);

    // Estado Venda Balcao Avulsa
    let catalogItems = [];
    let catalogSearch = '';
    let cart = [];
    let discountValue = 0;
    let discountType = 'VALOR';
    let saleCustomerId = '';
    let customersList = [];

    let pendingTimer = null;
    let catalogTimer = null;
    let idemKey = newIdempotencyKey('pdv');

    function getSelectedOrder() {
      return pendingOrders.find((o) => Number(o.id) === Number(selectedOsId)) || pendingOrders[0] || null;
    }

    function getCartTotals() {
      const subtotal = roundMoney(cart.reduce((acc, it) => acc + roundMoney(it.valor_unitario * it.quantidade), 0));
      const disc = discountType === 'PERCENTUAL'
        ? roundMoney(subtotal * Math.min(100, Math.max(0, discountValue)) / 100)
        : Math.min(subtotal, Math.max(0, roundMoney(discountValue)));
      const total = Math.max(0, roundMoney(subtotal - disc));
      return { subtotal, disc, total };
    }

    function syncAmountDefaultsForOs(os) {
      if (!os) return;
      const saldo = roundMoney(os.saldo_devedor);
      receiveAmount = saldo;
      payState.cashReceived = saldo;
      payState.splitAmount1 = roundMoney(saldo / 2);
      deliverOnPay = os.status !== 'ENTREGUE';
    }

    ModalManager.open({
      size: 'lg',
      title: 'PDV Express & Baixa Rapida de Pendencias',
      subtitle: 'Receba OS pendentes, gere PIX QR ou lance vendas diretas do balcao',
      guardDirty: false,
      bodyHtml: `<div id="pdv-modal-mount"><div class="card card-pad"><p class="form-hint">Carregando PDV...</p></div></div>`,
      footerHtml: `
        <button type="button" class="btn" data-pdv-close>Fechar (Esc)</button>
        <button type="button" class="btn btn-accent" id="pdv-confirm-btn">Confirmar Recebimento</button>
      `,
      onMount: (win, ctrl) => {
        const mount = win.querySelector('#pdv-modal-mount');
        const confirmBtn = win.querySelector('#pdv-confirm-btn');

        function renderView() {
          const os = getSelectedOrder();
          const cartTotals = getCartTotals();
          const activeTarget = activeTab === 'pendencias' ? roundMoney(receiveAmount) : cartTotals.total;
          const canConfirm = activeTab === 'pendencias' ? Boolean(os && activeTarget > 0) : cart.length > 0;
          confirmBtn.disabled = !canConfirm;
          confirmBtn.textContent = activeTab === 'pendencias'
            ? (os ? `Receber ${formatMoney(activeTarget)}` : 'Nenhuma Pendencia')
            : `Finalizar Venda ${formatMoney(cartTotals.total)}`;

          mount.innerHTML = `
            ${!cashOpen ? `
              <div class="pdv-closed-bar">
                <div>
                  <strong>Caixa fechado no momento</strong>
                  <span class="form-hint"> - Informe o fundo de gaveta ou abra automaticamente ao receber.</span>
                </div>
                <div class="module-actions">
                  <input id="pdv-open-val" class="form-control mono" type="number" step="0.01" value="0" style="width:105px; min-height:34px;" />
                  <button type="button" class="btn btn-sm btn-accent" id="pdv-open-cash-btn">Abrir Caixa</button>
                </div>
              </div>
            ` : ''}

            <div class="module-tabs">
              <button type="button" class="module-tab-btn ${activeTab === 'pendencias' ? 'active' : ''}" data-pdv-tab="pendencias">
                Baixa Rapida de Pendencias (${pendingOrders.length})
              </button>
              <button type="button" class="module-tab-btn ${activeTab === 'avulsa' ? 'active' : ''}" data-pdv-tab="avulsa">
                Venda Balcao (Avulsa)
              </button>
            </div>

            ${activeTab === 'pendencias' ? `
              <div class="pdv-split-layout">
                <div class="auth-form">
                  <input id="pdv-pend-search" class="form-control" type="search" placeholder="Filtrar OS, cliente ou telefone..." value="${escapeHtml(pendingSearch)}" data-autofocus />
                  <div class="pdv-pending-list">
                    ${pendingOrders.map((o) => `
                      <button type="button" class="pdv-pending-card ${os && os.id === o.id ? 'is-selected' : ''}" data-pick-os="${o.id}">
                        <div class="list-card-top">
                          <strong class="mono">${escapeHtml(o.codigo_os)}</strong>
                          <span class="badge ${o.status === 'PRONTO' ? 'badge-ok' : 'badge-warn'}">${escapeHtml(o.status)}</span>
                        </div>
                        <div class="list-card-top">
                          <span><strong>${escapeHtml(o.cliente_nome)}</strong></span>
                          <strong class="mono">${formatMoney(o.saldo_devedor)}</strong>
                        </div>
                        <span class="form-hint">${escapeHtml((o.itens || []).map((i) => i.descricao).join(', ') || o.marca_modelo || o.dominio)}</span>
                      </button>
                    `).join('') || '<div class="empty-state"><strong>Nenhuma pendencia em aberto!</strong><span>Todas as OS estao quitadas.</span></div>'}
                  </div>
                </div>

                <div class="card card-pad auth-form">
                  ${os ? `
                    <div class="list-card-top">
                      <div>
                        <span class="eyebrow">${escapeHtml(os.codigo_os)}</span>
                        <h3 class="modal-title">${escapeHtml(os.cliente_nome)}</h3>
                      </div>
                      <span class="badge badge-accent mono">${formatMoney(os.saldo_devedor)}</span>
                    </div>
                    <div class="pdv-total-summary">
                      <div class="list-card-top"><span class="form-hint">Total da OS</span><span class="mono">${formatMoney(os.valor_total)}</span></div>
                      <div class="list-card-top"><span class="form-hint">Ja Pago</span><span class="mono">${formatMoney(os.valor_pago)}</span></div>
                      <div class="list-card-top"><strong>Saldo Devedor</strong><strong class="mono">${formatMoney(os.saldo_devedor)}</strong></div>
                    </div>
                    <div class="form-group">
                      <div class="list-card-top">
                        <label class="form-label" for="pdv-rec-amount">Valor a Receber (integral ou parcial)</label>
                        <button type="button" class="chip-btn mono" id="pdv-fill-total">Saldo Total</button>
                      </div>
                      <input id="pdv-rec-amount" class="form-control mono" type="number" step="0.01" max="${os.saldo_devedor}" value="${receiveAmount}" />
                    </div>
                    ${global.CTI_PAYMENT_WIDGET.renderHtml(payState, activeTarget)}
                    ${os.status !== 'ENTREGUE' && roundMoney(receiveAmount) >= roundMoney(os.saldo_devedor) - 0.01 ? `
                      <label class="list-card-top" style="cursor:pointer;">
                        <span>Marcar OS como Entregue automaticamente</span>
                        <input id="pdv-deliver-chk" type="checkbox" ${deliverOnPay ? 'checked' : ''} />
                      </label>
                    ` : ''}
                  ` : '<div class="empty-state"><span>Selecione uma OS a esquerda ou abra a aba Venda Balcao.</span></div>'}
                </div>
              </div>
            ` : `
              <div class="pdv-split-layout">
                <div class="auth-form">
                  <div class="module-actions">
                    <input id="pdv-cat-search" class="form-control" type="search" placeholder="Buscar produto ou servico..." value="${escapeHtml(catalogSearch)}" style="flex:1;" data-autofocus />
                    <button type="button" class="btn btn-sm" id="pdv-add-manual">+ Avulso</button>
                  </div>
                  <div class="chip-grid">
                    ${catalogItems.slice(0, 8).map((c) => `
                      <button type="button" class="chip-btn" data-add-cat="${c.id}">
                        + ${escapeHtml(c.abreviacao_balcao || c.nome_tecnico)} (${formatMoney(c.preco_venda)})
                      </button>
                    `).join('') || '<span class="form-hint">Sem itens encontrados no catalogo.</span>'}
                  </div>
                  <div class="form-group">
                    <label class="form-label" for="pdv-sale-client">Cliente (opcional)</label>
                    <select id="pdv-sale-client" class="form-select">
                      <option value="">Cliente Avulso (Balcao)</option>
                      ${customersList.map((c) => `<option value="${c.id}" ${String(saleCustomerId) === String(c.id) ? 'selected' : ''}>${escapeHtml(c.nome)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="cart-list">
                    ${cart.map((it, idx) => `
                      <div class="cart-line">
                        <div class="cart-line-meta">
                          <strong>${escapeHtml(it.descricao)}</strong>
                          <div class="form-hint mono">${formatMoney(it.valor_unitario)} un. = ${formatMoney(it.valor_unitario * it.quantidade)}</div>
                        </div>
                        <div class="cart-line-controls">
                          <button type="button" class="btn btn-sm" data-cart-dec="${idx}">-</button>
                          <span class="mono">${it.quantidade}</span>
                          <button type="button" class="btn btn-sm" data-cart-inc="${idx}">+</button>
                          <button type="button" class="btn btn-sm btn-danger" data-cart-rm="${idx}">x</button>
                        </div>
                      </div>
                    `).join('') || '<div class="empty-state"><span>Clique nos itens acima para montar a venda rapida.</span></div>'}
                  </div>
                </div>

                <div class="card card-pad auth-form">
                  <div class="pdv-total-summary">
                    <div class="list-card-top"><span>Subtotal</span><span class="mono">${formatMoney(cartTotals.subtotal)}</span></div>
                    <div class="grid-2">
                      <select id="pdv-disc-type" class="form-select">
                        <option value="VALOR" ${discountType === 'VALOR' ? 'selected' : ''}>Desconto R$</option>
                        <option value="PERCENTUAL" ${discountType === 'PERCENTUAL' ? 'selected' : ''}>Desconto %</option>
                      </select>
                      <input id="pdv-disc-val" class="form-control mono" type="number" step="0.01" value="${discountValue}" />
                    </div>
                    <div class="list-card-top"><strong>Total a Pagar</strong><strong class="mono" style="font-size:18px;">${formatMoney(cartTotals.total)}</strong></div>
                  </div>
                  ${global.CTI_PAYMENT_WIDGET.renderHtml(payState, cartTotals.total)}
                </div>
              </div>
            `}
          `;

          bindEvents(os, activeTarget);
          global.CTI_PAYMENT_WIDGET.bindAndRefresh(mount, payState, activeTarget, os ? os.codigo_os : 'PDVBALCAO', renderView);
        }

        function bindEvents(os, activeTarget) {

          mount.querySelector('#pdv-open-cash-btn')?.addEventListener('click', async () => {
            const val = Number(mount.querySelector('#pdv-open-val')?.value || 0);
            try {
              await global.CTI_API.post('/api/cash/open', { saldo_inicial_especie: val });
              cashOpen = true;
              Toast.show('Caixa aberto com sucesso.', 'ok');
              renderView();
            } catch (err) {
              Toast.show(err.message, 'danger');
            }
          });

          for (const b of mount.querySelectorAll('[data-pdv-tab]')) {
            b.addEventListener('click', () => {
              activeTab = b.getAttribute('data-pdv-tab');
              renderView();
            });
          }

          mount.querySelector('#pdv-pend-search')?.addEventListener('input', (e) => {
            pendingSearch = e.target.value;
            clearTimeout(pendingTimer);
            pendingTimer = setTimeout(loadPendingOrders, 160);
          });

          for (const card of mount.querySelectorAll('[data-pick-os]')) {
            card.addEventListener('click', () => {
              selectedOsId = Number(card.getAttribute('data-pick-os'));
              syncAmountDefaultsForOs(getSelectedOrder());
              renderView();
            });
          }

          mount.querySelector('#pdv-fill-total')?.addEventListener('click', () => {
            if (os) {
              receiveAmount = roundMoney(os.saldo_devedor);
              payState.cashReceived = receiveAmount;
              renderView();
            }
          });

          mount.querySelector('#pdv-rec-amount')?.addEventListener('input', (e) => {
            receiveAmount = Math.max(0, Math.min(roundMoney(os?.saldo_devedor || 0), roundMoney(e.target.value)));
            payState.cashReceived = Math.max(payState.cashReceived, receiveAmount);
            confirmBtn.textContent = `Receber ${formatMoney(receiveAmount)}`;
          });

          mount.querySelector('#pdv-deliver-chk')?.addEventListener('change', (e) => {
            deliverOnPay = e.target.checked;
          });

          mount.querySelector('#pdv-cat-search')?.addEventListener('input', (e) => {
            catalogSearch = e.target.value;
            clearTimeout(catalogTimer);
            catalogTimer = setTimeout(loadCatalog, 160);
          });

          mount.querySelector('#pdv-add-manual')?.addEventListener('click', async () => {
            const desc = await global.CTI_UI.ActionDialog.prompt({
              title: 'Item Avulso Rapido',
              label: 'Descricao do item / servico',
              minLength: 2,
              confirmLabel: 'Continuar'
            });
            if (!desc) return;
            const rawPrice = await global.CTI_UI.ActionDialog.prompt({
              title: desc,
              label: 'Valor unitario (R$)',
              inputType: 'number',
              minLength: 1,
              confirmLabel: 'Adicionar ao Carrinho'
            });
            const price = roundMoney(rawPrice || 0);
            if (price <= 0) return;
            cart.push({ item_id: null, tipo: 'PRODUTO', dominio: 'OPTICA', descricao: desc, quantidade: 1, valor_unitario: price });
            renderView();
          });

          for (const b of mount.querySelectorAll('[data-add-cat]')) {
            b.addEventListener('click', () => {
              const cat = catalogItems.find((x) => x.id === Number(b.getAttribute('data-add-cat')));
              if (!cat) return;
              const existing = cart.find((c) => c.item_id === cat.id);
              if (existing) existing.quantidade += 1;
              else {
                cart.push({
                  item_id: cat.id,
                  tipo: cat.tipo,
                  dominio: cat.dominio === 'AMBOS' ? 'OPTICA' : cat.dominio,
                  descricao: cat.nome_tecnico,
                  quantidade: 1,
                  valor_unitario: roundMoney(cat.preco_venda)
                });
              }
              renderView();
            });
          }

          mount.querySelector('#pdv-sale-client')?.addEventListener('change', (e) => { saleCustomerId = e.target.value; });
          mount.querySelector('#pdv-disc-type')?.addEventListener('change', (e) => { discountType = e.target.value; renderView(); });
          mount.querySelector('#pdv-disc-val')?.addEventListener('input', (e) => { discountValue = Number(e.target.value || 0); });
          mount.querySelector('#pdv-disc-val')?.addEventListener('blur', () => renderView());

          for (const b of mount.querySelectorAll('[data-cart-dec]')) {
            b.addEventListener('click', () => {
              const idx = Number(b.getAttribute('data-cart-dec'));
              if (cart[idx].quantidade > 1) cart[idx].quantidade -= 1;
              else cart.splice(idx, 1);
              renderView();
            });
          }
          for (const b of mount.querySelectorAll('[data-cart-inc]')) {
            b.addEventListener('click', () => { cart[Number(b.getAttribute('data-cart-inc'))].quantidade += 1; renderView(); });
          }
          for (const b of mount.querySelectorAll('[data-cart-rm]')) {
            b.addEventListener('click', () => { cart.splice(Number(b.getAttribute('data-cart-rm')), 1); renderView(); });
          }
        }

        async function loadPendingOrders() {
          try {
            const qs = pendingSearch ? `?search=${encodeURIComponent(pendingSearch)}` : '';
            const res = await global.CTI_API.get(`/api/cash/pending-orders${qs}`);
            pendingOrders = res.orders || [];
            if (pendingOrders.length > 0 && !pendingOrders.some((o) => o.id === selectedOsId)) {
              selectedOsId = pendingOrders[0].id;
            }
            syncAmountDefaultsForOs(getSelectedOrder());
            renderView();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        }

        async function loadCatalog() {
          try {
            const qs = catalogSearch ? `?search=${encodeURIComponent(catalogSearch)}&limit=12` : '?limit=12';
            const res = await global.CTI_API.get(`/api/catalog/lookup${qs}`);
            catalogItems = res.itens || [];
            renderView();
          } catch (_err) {}
        }

        win.querySelector('[data-pdv-close]').addEventListener('click', () => ctrl.close());

        confirmBtn.addEventListener('click', async () => {
          confirmBtn.disabled = true;
          try {
            if (activeTab === 'pendencias') {
              const os = getSelectedOrder();
              if (!os) return;
              const target = roundMoney(receiveAmount);
              const res = await global.CTI_API.post(`/api/cash/pdv/pay-order/${os.id}`, {
                pagamentos: global.CTI_PAYMENT_WIDGET.buildPayload(payState, target),
                entregar_agora: deliverOnPay
              }, { idempotencyKey: idemKey });
              idemKey = newIdempotencyKey('pdv');
              cashOpen = true;
              const trocoMsg = res.troco_total > 0 ? ` | Troco: ${formatMoney(res.troco_total)}` : '';
              Toast.show(`${os.codigo_os} recebida (${formatMoney(target)})${trocoMsg}`, 'ok', 4000);
              if (res.stockAlerts && res.stockAlerts.length > 0) {
                Toast.show(`Alerta BOM: ${res.stockAlerts.map((a) => `${a.nome} (${a.estoque_atual})`).join(', ')}`, 'danger', 4500);
              }
              ctrl.close();
              if (opts.onCompleted) opts.onCompleted(res);
            } else {
              const { total } = getCartTotals();
              const res = await global.CTI_API.post('/api/cash/pdv/direct-sale', {
                cliente_id: saleCustomerId ? Number(saleCustomerId) : null,
                itens: cart,
                desconto_valor: discountValue,
                desconto_tipo: discountType,
                pagamentos: global.CTI_PAYMENT_WIDGET.buildPayload(payState, total)
              }, { idempotencyKey: idemKey });
              idemKey = newIdempotencyKey('pdv');
              cashOpen = true;
              const trocoMsg = res.venda.troco_total > 0 ? ` | Troco: ${formatMoney(res.venda.troco_total)}` : '';
              Toast.show(`Venda balcao finalizada (${formatMoney(res.venda.total)})${trocoMsg}`, 'ok', 4000);
              ctrl.close();
              if (opts.onCompleted) opts.onCompleted(res);
            }
          } catch (err) {
            Toast.show(err.message, 'danger');
            confirmBtn.disabled = false;
          }
        });

        Promise.all([
          global.CTI_API.get('/api/cash/dashboard'),
          global.CTI_API.get('/api/cash/pending-orders'),
          global.CTI_API.get('/api/catalog/lookup?limit=12'),
          global.CTI_API.get('/api/clients?limit=30')
        ]).then(([dash, pend, cat, cls]) => {
          cashOpen = Boolean(dash.aberto);
          pendingOrders = pend.orders || [];
          catalogItems = cat.itens || [];
          customersList = cls.clients || [];
          if (!selectedOsId && pendingOrders[0]) selectedOsId = pendingOrders[0].id;
          syncAmountDefaultsForOs(getSelectedOrder());
          renderView();
        }).catch((err) => {
          mount.innerHTML = `<p class="form-error">${escapeHtml(err.message)}</p>`;
        });
      }
    });
  }

  global.CTI_MODAL_PDV = { open };
})(window);
