(function attachPdvModal(global) {
  'use strict';

  const STATUS_LABELS = {
    FILA: 'Na Fila',
    BANCADA: 'Em Produção',
    AGUARDANDO_PECA: 'Em Produção',
    PRONTO: 'Pronto',
    ENTREGUE: 'Entregue'
  };

  const formatMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`);
  const pMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.parseMoney(v) : Number(v || 0) || 0);
  const roundMoney = (v) => Math.round((pMoney(v) + Number.EPSILON) * 100) / 100;
  const fmtInp = (v) => (Number(v || 0) > 0 && global.CTI_FMT ? global.CTI_FMT.formatMoneyInput(v) : '');

  function open(opts = {}) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const { newIdempotencyKey } = global.CTI_API;

    let activeTab = opts.tab === 'avulsa' ? 'avulsa' : 'pendencias', cashOpen = true, pendingOrders = [], pendingSearch = '';
    let selectedOsId = opts.preselectOsId ? Number(opts.preselectOsId) : null;
    let receiveAmount = 0, deliverOnPay = true, pendShowDisc = false, pendDiscType = 'VALOR', pendDiscVal = 0;
    const payState = global.CTI_PAYMENT_WIDGET.createState(0);
    let catalogItems = [], catalogSearch = '', catalogLoaded = false, clientsLoaded = false, cart = [];
    let discountValue = 0, discountType = 'VALOR', saleCustomerId = '', customersList = [];
    let pendingTimer = null, catalogTimer = null, pendingAbort = null, catalogAbort = null, idemKey = newIdempotencyKey('pdv');
    const activeDom = global.CTI_STATE?.state?.settings?.operation_mode === 'CUTLERY_ONLY' ? 'CUTELARIA' : 'OPTICA';

    function calcPendingSaldo(os) {
      if (!os) return 0;
      const baseSaldo = roundMoney(os.saldo_devedor);
      const sub = roundMoney(os.subtotal || os.valor_total || 0);
      const d = pendDiscType === 'PERCENTUAL'
        ? roundMoney(sub * Math.min(100, Math.max(0, pendDiscVal)) / 100)
        : Math.min(sub, Math.max(0, roundMoney(pendDiscVal)));
      return Math.max(0, roundMoney(baseSaldo - d));
    }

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

    function syncAmountDefaultsForOs(os, resetDisc = true) {
      if (!os) return;
      if (resetDisc) {
        pendShowDisc = false;
        pendDiscType = 'VALOR';
        pendDiscVal = 0;
      }
      const saldo = calcPendingSaldo(os);
      receiveAmount = saldo;
      global.CTI_PAYMENT_WIDGET.syncTarget(payState, saldo);
      deliverOnPay = os.status !== 'ENTREGUE';
    }

    ModalManager.open({
      size: 'lg',
      title: 'PDV Express & Baixa Rápida de Pendências',
      subtitle: 'Receba OS pendentes, gere PIX QR ou lance vendas diretas do balcão',
      guardDirty: false,
      bodyHtml: `<div id="pdv-modal-mount"><div class="card card-pad"><p class="form-hint">Carregando PDV...</p></div></div>`,
      footerHtml: `
        <button type="button" class="btn" data-pdv-close>Fechar (Esc)</button>
        <button type="button" class="btn btn-accent" id="pdv-confirm-btn">Confirmar Recebimento</button>
      `,
      onClose: () => {
        clearTimeout(pendingTimer);
        clearTimeout(catalogTimer);
        if (pendingAbort) pendingAbort.abort();
        if (catalogAbort) catalogAbort.abort();
      },
      onMount: (win, ctrl) => {
        const mount = win.querySelector('#pdv-modal-mount');
        const confirmBtn = win.querySelector('#pdv-confirm-btn');

        function syncConfirmState() {
          const os = getSelectedOrder();
          const cartTotals = getCartTotals();
          const activeTarget = activeTab === 'pendencias' ? roundMoney(receiveAmount) : cartTotals.total;
          const payValid = !global.CTI_PAYMENT_WIDGET.isValid || global.CTI_PAYMENT_WIDGET.isValid(payState, activeTarget);
          const canConfirm = activeTab === 'pendencias' ? Boolean(os && activeTarget > 0 && payValid) : (cart.length > 0 && payValid);
          confirmBtn.disabled = !canConfirm;
          confirmBtn.textContent = activeTab === 'pendencias'
            ? (os ? `Receber ${formatMoney(activeTarget)}` : 'Nenhuma Pendência')
            : `Finalizar Venda ${formatMoney(cartTotals.total)}`;
          return { os, cartTotals, activeTarget };
        }

        function renderPayWidgetSlot(target, txid) {
          const paySlot = mount.querySelector('#pdv-pay-widget-slot');
          if (!paySlot) return;
          global.CTI_PAYMENT_WIDGET.syncTarget(payState, target);
          const wh = global.CTI_PAYMENT_WIDGET.renderHtml(payState, target);
          if (global.CTI_DOM) global.CTI_DOM.morphHtml(paySlot, wh);
          else paySlot.innerHTML = wh;
          global.CTI_PAYMENT_WIDGET.bindAndRefresh(paySlot, payState, target, txid, () => {
            renderView();
          });
        }

        function renderView() {
          const { os, cartTotals, activeTarget } = syncConfirmState();
          global.CTI_PAYMENT_WIDGET.syncTarget(payState, activeTarget);
          const pendNetSaldo = calcPendingSaldo(os);

          const pdvHtml = `
            ${!cashOpen ? `
              <div class="pdv-closed-bar">
                <div>
                  <strong>Caixa fechado no momento</strong>
                  <span class="form-hint"> — Informe o fundo de gaveta ou abra automaticamente ao receber.</span>
                </div>
                <div class="module-actions">
                  <input id="pdv-open-val" class="form-control mono" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" value="0,00" style="width:105px; min-height:34px;" />
                  <button type="button" class="btn btn-sm btn-accent" id="pdv-open-cash-btn">Abrir Caixa</button>
                </div>
              </div>
            ` : ''}

            <div class="module-tabs">
              <button type="button" class="module-tab-btn ${activeTab === 'pendencias' ? 'active' : ''}" data-pdv-tab="pendencias">
                Baixa Rápida de Pendências (${pendingOrders.length})
              </button>
              <button type="button" class="module-tab-btn ${activeTab === 'avulsa' ? 'active' : ''}" data-pdv-tab="avulsa">
                Venda Balcão (Avulsa)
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
                          <span class="badge ${o.status === 'PRONTO' ? 'badge-ok' : 'badge-warn'}">${escapeHtml(STATUS_LABELS[o.status] || o.status)}</span>
                        </div>
                        <div class="list-card-top">
                          <span><strong>${escapeHtml(o.cliente_nome)}</strong></span>
                          <strong class="mono">${formatMoney(o.saldo_devedor)}</strong>
                        </div>
                        <span class="form-hint">${escapeHtml((o.itens || []).map((i) => i.descricao).join(', ') || o.marca_modelo || o.dominio)}</span>
                      </button>
                    `).join('') || '<div class="empty-state"><strong>Nenhuma pendência em aberto!</strong><span>Todas as OS estão quitadas.</span></div>'}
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
                      <div class="list-card-top"><span class="form-hint">Já Pago</span><span class="mono">${formatMoney(os.valor_pago)}</span></div>
                      <div class="list-card-top"><strong>Saldo Devedor</strong><strong class="mono" id="pdv-pend-saldo-lbl">${formatMoney(pendNetSaldo)}</strong></div>
                      <div class="module-actions" style="justify-content:space-between; flex-wrap:wrap; gap:6px; margin-top:4px;">
                        <button type="button" class="chip-btn ${pendShowDisc || Number(pendDiscVal) > 0 ? 'is-active' : ''}" id="pdv-pend-disc-toggle">+ Desconto</button>
                        <button type="button" class="chip-btn ${pendDiscType === 'PERCENTUAL' && Number(pendDiscVal) === 10 ? 'is-active' : ''}" id="pdv-pend-disc10">10% PIX/Dinheiro</button>
                      </div>
                      ${pendShowDisc || Number(pendDiscVal) > 0 ? `
                        <div class="grid-2" style="margin-top:4px;">
                          <select id="pdv-pend-disc-type" class="form-select">
                            <option value="VALOR" ${pendDiscType === 'VALOR' ? 'selected' : ''}>Desconto R$</option>
                            <option value="PERCENTUAL" ${pendDiscType === 'PERCENTUAL' ? 'selected' : ''}>Desconto %</option>
                          </select>
                          <input id="pdv-pend-disc-val" class="form-control mono" ${pendDiscType === 'PERCENTUAL' ? `type="number" step="0.1" min="0" max="100" placeholder="%" value="${pendDiscVal}"` : `type="text" inputmode="decimal" data-mask="money" placeholder="0,00" value="${escapeHtml(fmtInp(pendDiscVal))}"`} />
                        </div>
                      ` : ''}
                    </div>
                    <div class="form-group">
                      <div class="list-card-top">
                        <label class="form-label" for="pdv-rec-amount">Valor a Receber (integral ou parcial)</label>
                        <button type="button" class="chip-btn mono" id="pdv-fill-total">Saldo Total</button>
                      </div>
                      <input id="pdv-rec-amount" class="form-control mono" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" value="${escapeHtml(fmtInp(receiveAmount))}" />
                    </div>
                    <div id="pdv-pay-widget-slot">${global.CTI_PAYMENT_WIDGET.renderHtml(payState, activeTarget)}</div>
                    ${os.status !== 'ENTREGUE' && roundMoney(receiveAmount) >= pendNetSaldo - 0.01 ? `
                      <label class="list-card-top" style="cursor:pointer;">
                        <span>Marcar OS como Entregue automaticamente</span>
                        <input id="pdv-deliver-chk" type="checkbox" ${deliverOnPay ? 'checked' : ''} />
                      </label>
                    ` : ''}
                  ` : '<div class="empty-state"><span>Selecione uma OS à esquerda ou abra a aba Venda Balcão.</span></div>'}
                </div>
              </div>
            ` : `
              <div class="pdv-split-layout">
                <div class="auth-form">
                  <div class="module-actions">
                    <input id="pdv-cat-search" class="form-control" type="search" placeholder="Buscar produto ou serviço..." value="${escapeHtml(catalogSearch)}" style="flex:1;" data-autofocus />
                    <button type="button" class="btn btn-sm" id="pdv-add-manual">+ Avulso</button>
                  </div>
                  <div class="chip-grid">
                    ${catalogItems.slice(0, 8).map((c) => `
                      <button type="button" class="chip-btn" data-add-cat="${c.id}">
                        + ${escapeHtml(c.abreviacao_balcao || c.nome_tecnico)} (${formatMoney(c.preco_venda)})
                      </button>
                    `).join('') || '<span class="form-hint">Sem itens encontrados no catálogo.</span>'}
                  </div>
                  <div class="form-group">
                    <label class="form-label" for="pdv-sale-client">Cliente (opcional)</label>
                    <select id="pdv-sale-client" class="form-select">
                      <option value="">Cliente Avulso (Balcão)</option>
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
                          <button type="button" class="btn btn-sm btn-danger btn-icon" data-cart-rm="${idx}" aria-label="Remover item"><span class="icon">${icon('close')}</span></button>
                        </div>
                      </div>
                    `).join('') || '<div class="empty-state"><span>Clique nos itens acima para montar a venda rápida.</span></div>'}
                  </div>
                </div>

                <div class="card card-pad auth-form">
                  <div class="pdv-total-summary">
                    <div class="list-card-top"><span>Subtotal</span><span class="mono">${formatMoney(cartTotals.subtotal)}</span></div>
                    <div class="module-actions" style="justify-content:space-between;">
                      <span class="form-hint">Desconto</span>
                      <button type="button" class="chip-btn ${discountType === 'PERCENTUAL' && Number(discountValue) === 10 ? 'is-active' : ''}" id="pdv-disc-10-btn">10% PIX/Dinheiro</button>
                    </div>
                    <div class="grid-2">
                      <select id="pdv-disc-type" class="form-select">
                        <option value="VALOR" ${discountType === 'VALOR' ? 'selected' : ''}>Desconto R$</option>
                        <option value="PERCENTUAL" ${discountType === 'PERCENTUAL' ? 'selected' : ''}>Desconto %</option>
                      </select>
                      <input id="pdv-disc-val" class="form-control mono" ${discountType === 'PERCENTUAL' ? `type="number" step="0.1" min="0" max="100" placeholder="%" value="${discountValue}"` : `type="text" inputmode="decimal" data-mask="money" placeholder="0,00" value="${escapeHtml(fmtInp(discountValue))}"`} />
                    </div>
                    <div class="list-card-top"><strong>Total a Pagar</strong><strong class="mono" style="font-size:18px;">${formatMoney(cartTotals.total)}</strong></div>
                  </div>
                  <div id="pdv-pay-widget-slot">${global.CTI_PAYMENT_WIDGET.renderHtml(payState, cartTotals.total)}</div>
                </div>
              </div>
            `}
          `;

          if (global.CTI_DOM) global.CTI_DOM.morphHtml(mount, pdvHtml);
          else mount.innerHTML = pdvHtml;
          bindEventsOnce();
          const paySlot = mount.querySelector('#pdv-pay-widget-slot');
          if (paySlot) {
            global.CTI_PAYMENT_WIDGET.bindAndRefresh(paySlot, payState, activeTarget, os ? os.codigo_os : 'PDVBALCAO', renderView);
          }
          syncConfirmState();
        }

        function bindEventsOnce() {
          if (mount.dataset.pdvBound === '1') return;
          mount.dataset.pdvBound = '1';

          win.addEventListener('keydown', (ev) => {
            if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && !confirmBtn.disabled) {
              ev.preventDefault();
              confirmBtn.click();
              return;
            }
            if (ev.target && ev.target.id === 'pdv-pend-search' && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
              if (pendingOrders.length === 0) return;
              ev.preventDefault();
              const curPos = Math.max(0, pendingOrders.findIndex((o) => Number(o.id) === Number(selectedOsId)));
              const nextPos = (curPos + (ev.key === 'ArrowDown' ? 1 : -1) + pendingOrders.length) % pendingOrders.length;
              selectedOsId = pendingOrders[nextPos].id;
              syncAmountDefaultsForOs(pendingOrders[nextPos]);
              renderView();
              mount.querySelector('.pdv-pending-card.is-selected')?.scrollIntoView?.({ block: 'nearest' });
            }
          });

          mount.addEventListener('input', (e) => {
            const os = getSelectedOrder();
            if (e.target.id === 'pdv-pend-search') {
              pendingSearch = e.target.value;
              clearTimeout(pendingTimer);
              pendingTimer = setTimeout(loadPendingOrders, 160);
            } else if (e.target.id === 'pdv-rec-amount') {
              receiveAmount = Math.max(0, Math.min(calcPendingSaldo(os), roundMoney(e.target.value)));
              renderPayWidgetSlot(receiveAmount, os ? os.codigo_os : 'PDVBALCAO');
              syncConfirmState();
            } else if (e.target.id === 'pdv-pend-disc-val') {
              pendDiscVal = pendDiscType === 'PERCENTUAL' ? Math.max(0, Number(e.target.value || 0)) : roundMoney(e.target.value);
              receiveAmount = calcPendingSaldo(os);
              const recInp = mount.querySelector('#pdv-rec-amount');
              if (recInp) recInp.value = fmtInp(receiveAmount);
              const lbl = mount.querySelector('#pdv-pend-saldo-lbl');
              if (lbl) lbl.textContent = formatMoney(receiveAmount);
              renderPayWidgetSlot(receiveAmount, os ? os.codigo_os : 'PDVBALCAO');
              syncConfirmState();
            } else if (e.target.id === 'pdv-cat-search') {
              catalogSearch = e.target.value;
              clearTimeout(catalogTimer);
              catalogTimer = setTimeout(loadCatalog, 160);
            } else if (e.target.id === 'pdv-disc-val') {
              discountValue = discountType === 'PERCENTUAL' ? Math.max(0, Number(e.target.value || 0)) : roundMoney(e.target.value);
              const tot = getCartTotals().total;
              renderPayWidgetSlot(tot, 'PDVBALCAO');
              syncConfirmState();
            } else if (e.target.closest('#pdv-pay-widget-slot')) {
              syncConfirmState();
            }
          });

          mount.addEventListener('change', (e) => {
            if (e.target.id === 'pdv-deliver-chk') deliverOnPay = e.target.checked;
            else if (e.target.id === 'pdv-sale-client') saleCustomerId = e.target.value;
            else if (e.target.id === 'pdv-rec-amount') renderView();
            else if (e.target.id === 'pdv-pend-disc-type') { pendDiscType = e.target.value; pendDiscVal = 0; receiveAmount = calcPendingSaldo(getSelectedOrder()); renderView(); }
            else if (e.target.id === 'pdv-pend-disc-val') renderView();
            else if (e.target.id === 'pdv-disc-type') { discountType = e.target.value; discountValue = 0; renderView(); }
            else if (e.target.id === 'pdv-disc-val') renderView();
          });

          mount.addEventListener('click', async (e) => {
            const os = getSelectedOrder();

            if (e.target.closest('#pdv-open-cash-btn')) {
              const val = Math.max(0, roundMoney(mount.querySelector('#pdv-open-val')?.value || 0));
              try {
                await global.CTI_API.post('/api/cash/open', { saldo_inicial_especie: val });
                cashOpen = true;
                Toast.show('Caixa aberto com sucesso.', 'ok');
                renderView();
              } catch (err) {
                Toast.show(err.message, 'danger');
              }
              return;
            }

            const tabBtn = e.target.closest('[data-pdv-tab]');
            if (tabBtn) {
              activeTab = tabBtn.getAttribute('data-pdv-tab');
              renderView();
              if (activeTab === 'avulsa') ensureAvulsaAssets();
              return;
            }

            const pickCard = e.target.closest('[data-pick-os]');
            if (pickCard) {
              selectedOsId = Number(pickCard.getAttribute('data-pick-os'));
              syncAmountDefaultsForOs(getSelectedOrder());
              renderView();
              return;
            }

            if (e.target.closest('#pdv-pend-disc-toggle') && os) { pendShowDisc = !pendShowDisc; renderView(); return; }
            if (e.target.closest('#pdv-pend-disc10') && os) {
              if (pendDiscType === 'PERCENTUAL' && Number(pendDiscVal) === 10) pendDiscVal = 0;
              else { pendDiscType = 'PERCENTUAL'; pendDiscVal = 10; pendShowDisc = true; }
              receiveAmount = calcPendingSaldo(os); renderView(); return;
            }
            if (e.target.closest('#pdv-fill-total') && os) {
              receiveAmount = calcPendingSaldo(os); global.CTI_PAYMENT_WIDGET.syncTarget(payState, receiveAmount); renderView(); return;
            }
            if (e.target.closest('#pdv-disc-10-btn')) {
              if (discountType === 'PERCENTUAL' && Number(discountValue) === 10) discountValue = 0;
              else { discountType = 'PERCENTUAL'; discountValue = 10; }
              renderView(); return;
            }

            if (e.target.closest('#pdv-add-manual')) {
              const desc = await global.CTI_UI.ActionDialog.prompt({
                title: 'Item Avulso Rápido',
                label: 'Descrição do item / serviço',
                minLength: 2,
                confirmLabel: 'Continuar'
              });
              if (!desc) return;
              const rawPrice = await global.CTI_UI.ActionDialog.prompt({
                title: desc,
                label: 'Valor unitário (R$)',
                inputType: 'text',
                inputMode: 'decimal',
                mask: 'money',
                placeholder: '0,00',
                minLength: 1,
                confirmLabel: 'Adicionar ao Carrinho'
              });
              const price = roundMoney(rawPrice || 0);
              if (price <= 0) return;
              cart.push({ item_id: null, tipo: 'PRODUTO', dominio: activeDom, descricao: desc, quantidade: 1, valor_unitario: price });
              renderView();
              return;
            }

            const addCat = e.target.closest('[data-add-cat]');
            if (addCat) {
              const cat = catalogItems.find((x) => x.id === Number(addCat.getAttribute('data-add-cat')));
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
              return;
            }

            const decBtn = e.target.closest('[data-cart-dec]');
            if (decBtn) {
              const idx = Number(decBtn.getAttribute('data-cart-dec'));
              if (cart[idx].quantidade > 1) cart[idx].quantidade -= 1; else cart.splice(idx, 1);
              renderView(); return;
            }
            const incBtn = e.target.closest('[data-cart-inc]');
            if (incBtn) { cart[Number(incBtn.getAttribute('data-cart-inc'))].quantidade += 1; renderView(); return; }
            const rmBtn = e.target.closest('[data-cart-rm]');
            if (rmBtn) { cart.splice(Number(rmBtn.getAttribute('data-cart-rm')), 1); renderView(); }
          });
        }

        async function loadPendingOrders() {
          if (pendingAbort) pendingAbort.abort();
          pendingAbort = new AbortController();
          try {
            const qs = pendingSearch ? `?search=${encodeURIComponent(pendingSearch)}` : '';
            const res = await global.CTI_API.get(`/api/cash/pending-orders${qs}`, { signal: pendingAbort.signal });
            pendingOrders = res.orders || [];
            if (pendingOrders.length > 0 && !pendingOrders.some((o) => o.id === selectedOsId)) {
              selectedOsId = pendingOrders[0].id;
            }
            syncAmountDefaultsForOs(getSelectedOrder());
            renderView();
          } catch (err) {
            if (err && err.name === 'AbortError') return;
            Toast.show(err.message, 'danger');
          }
        }

        async function loadCatalog() {
          if (catalogAbort) catalogAbort.abort();
          catalogAbort = new AbortController();
          try {
            const qs = catalogSearch ? `?search=${encodeURIComponent(catalogSearch)}&limit=12` : '?limit=12';
            const res = await global.CTI_API.get(`/api/catalog/lookup${qs}`, { signal: catalogAbort.signal });
            catalogItems = res.itens || [];
            catalogLoaded = true;
            renderView();
          } catch (_err) {}
        }

        function ensureAvulsaAssets() {
          const jobs = [];
          if (!catalogLoaded) jobs.push(loadCatalog());
          if (!clientsLoaded) {
            jobs.push(
              global.CTI_API.get('/api/clients?limit=30')
                .then((cls) => { customersList = cls.clients || []; clientsLoaded = true; renderView(); })
                .catch(() => {})
            );
          }
          if (jobs.length > 0) Promise.all(jobs);
        }

        win.querySelector('[data-pdv-close]').addEventListener('click', () => ctrl.close());

        confirmBtn.addEventListener('click', async () => {
          confirmBtn.disabled = true;
          try {
            if (activeTab === 'pendencias') {
              const os = getSelectedOrder();
              if (!os) return;
              const target = roundMoney(receiveAmount);
              const payload = {
                pagamentos: global.CTI_PAYMENT_WIDGET.buildPayload(payState, target),
                entregar_agora: deliverOnPay
              };
              if (Number(pendDiscVal) > 0) {
                payload.desconto_tipo = pendDiscType;
                payload.desconto_valor = pendDiscVal;
              }
              const res = await global.CTI_API.post(`/api/cash/pdv/pay-order/${os.id}`, payload, { idempotencyKey: idemKey });
              idemKey = newIdempotencyKey('pdv');
              cashOpen = true;
              const trocoMsg = res.troco_total > 0 ? ` | Troco: ${formatMoney(res.troco_total)}` : '';
              Toast.show(`${os.codigo_os} recebida (${formatMoney(target)})${trocoMsg}`, 'ok', 4000);
              if (res.stockAlerts && res.stockAlerts.length > 0) {
                Toast.show(`Alerta de Estoque: ${res.stockAlerts.map((a) => `${a.nome} (${a.estoque_atual})`).join(', ')}`, 'danger', 4500);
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
              Toast.show(`Venda balcão finalizada (${formatMoney(res.venda.total)})${trocoMsg}`, 'ok', 4000);
              ctrl.close();
              if (opts.onCompleted) opts.onCompleted(res);
            }
          } catch (err) {
            idemKey = newIdempotencyKey('pdv');
            Toast.show(err.message, 'danger');
            confirmBtn.disabled = false;
          }
        });

        const initRequests = [
          global.CTI_API.get('/api/cash/dashboard'),
          global.CTI_API.get('/api/cash/pending-orders')
        ];
        if (activeTab === 'avulsa') {
          initRequests.push(global.CTI_API.get('/api/catalog/lookup?limit=12'));
          initRequests.push(global.CTI_API.get('/api/clients?limit=30'));
        }
        Promise.all(initRequests).then(([dash, pend, cat, cls]) => {
          cashOpen = Boolean(dash.aberto);
          pendingOrders = pend.orders || [];
          if (cat) { catalogItems = cat.itens || []; catalogLoaded = true; }
          if (cls) { customersList = cls.clients || []; clientsLoaded = true; }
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
