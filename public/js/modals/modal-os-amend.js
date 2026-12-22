(function attachOsAmendModal(global) {
  'use strict';

  const formatMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`);
  const pMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.parseMoney(v) : Number(v || 0) || 0);
  const fmtInp = (v) => (Number(v || 0) > 0 && global.CTI_FMT ? global.CTI_FMT.formatMoneyInput(v) : '');

  function roundMoney(v) {
    return Math.round((Number(v || 0) + Number.EPSILON) * 100) / 100;
  }

  async function open(order, onSaved) {
    const { ModalManager, ActionDialog, escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    let catalogItens = [];
    let catalogCombos = [];
    try {
      const lookup = await global.CTI_API.get(`/api/catalog/lookup?dominio=${encodeURIComponent(order.dominio || 'OPTICA')}&limit=60`);
      catalogItens = lookup.itens || [];
      catalogCombos = lookup.combos || [];
    } catch (_err) {
      catalogItens = [];
      catalogCombos = [];
    }

    const items = (order.itens || []).map((i) => ({
      item_id: i.item_id || null,
      combo_id: i.combo_id || null,
      descricao: i.descricao || '',
      tipo: i.tipo || 'SERVICO',
      dominio: i.dominio || order.dominio || 'OPTICA',
      quantidade: Number(i.quantidade || 1),
      valor_unitario: Number(i.valor_unitario || 0)
    }));

    let descTipo = order.desconto_tipo === 'PERCENTUAL' ? 'PERCENTUAL' : 'VALOR';
    let descValor = Number(order.desconto_valor || 0);
    let marcaModelo = order.marca_modelo || '';
    let materialPeca = order.material_peca || '';
    let localizador = order.localizador_fisico || '';
    let observacoes = order.observacoes || '';
    const pago = roundMoney(order.valor_pago || 0);
    const taxaEntrega = order.coleta_entrega ? roundMoney(order.taxa_entrega || 0) : 0;
    let idemKey = global.CTI_API.newIdempotencyKey('os-amend');

    function calcSummary() {
      const subtotal = roundMoney(items.reduce((acc, it) => acc + roundMoney(it.quantidade * it.valor_unitario), 0));
      const desc = descTipo === 'PERCENTUAL'
        ? roundMoney(subtotal * (Math.min(100, Math.max(0, descValor)) / 100))
        : Math.min(subtotal, Math.max(0, roundMoney(descValor)));
      const total = order.eh_cortesia ? 0 : roundMoney(Math.max(0, subtotal - desc) + taxaEntrega);
      const saldo = roundMoney(Math.max(0, total - pago));
      return { subtotal, desc, total, saldo, belowPaid: total + 0.009 < pago };
    }

    ModalManager.open({
      size: 'lg',
      title: `Editar Itens e Desconto: ${order.codigo_os}`,
      subtitle: `${order.cliente_nome} | Já pago: ${formatMoney(pago)}`,
      guardDirty: true,
      bodyHtml: `<div id="amend-mount"></div>`,
      footerHtml: `
        <button type="button" class="btn" data-amend-cancel>Cancelar</button>
        <button type="button" class="btn btn-accent" data-amend-save>Salvar Alterações na OS</button>
      `,
      onMount: (win, ctrl) => {
        const mount = win.querySelector('#amend-mount');
        const saveBtn = win.querySelector('[data-amend-save]');
        let catSpotCtrl = null;
        const catalogOptions = [
          ...catalogItens.map((c) => ({ value: `item:${c.id}`, label: `${c.abreviacao_balcao || c.nome_tecnico} - ${c.nome_tecnico}`, meta: formatMoney(c.preco_venda), kind: 'item', raw: c })),
          ...catalogCombos.map((cb) => ({ value: `combo:${cb.id}`, label: `[Combo] ${cb.abreviacao || cb.nome}`, meta: formatMoney(cb.preco_combo), kind: 'combo', raw: cb }))
        ];

        function addPickedToItems(picked) {
          if (!picked || !picked.raw) return;
          const isCombo = picked.kind === 'combo';
          const raw = picked.raw;
          const existing = items.find((x) => (isCombo ? x.combo_id === raw.id : x.item_id === raw.id));
          if (existing) {
            existing.quantidade = Number(existing.quantidade || 1) + 1;
          } else {
            items.push({
              item_id: isCombo ? null : raw.id,
              combo_id: isCombo ? raw.id : null,
              descricao: isCombo ? raw.nome : raw.nome_tecnico,
              tipo: isCombo ? 'COMBO' : raw.tipo,
              dominio: raw.dominio,
              quantidade: 1,
              valor_unitario: Number((isCombo ? raw.preco_combo : raw.preco_venda) || 0)
            });
          }
          render();
        }

        function ensureSpotMounted() {
          const el = mount.querySelector('#am-cat-spot');
          if (!el || el.dataset.spotInit === '1' || !global.CTI_SPOTLIGHT) return;
          el.dataset.spotInit = '1';
          el.setAttribute('data-morph-skip', 'true');
          catSpotCtrl = global.CTI_SPOTLIGHT.createSpotlightSelect(el, {
            items: catalogOptions,
            placeholder: 'Buscar serviço, produto ou combo...',
            keepFocusOnSelect: true,
            clearOnSelect: true,
            onSelect: addPickedToItems
          });
        }

        function updateSummaryDom() {
          const sum = calcSummary();
          const setTxt = (sel, txt) => {
            const el = mount.querySelector(sel);
            if (el) el.textContent = txt;
          };
          setTxt('#am-sub-val', formatMoney(sum.subtotal));
          setTxt('#am-desc-summary', `- ${formatMoney(sum.desc)}`);
          setTxt('#am-total-val', formatMoney(sum.total));
          setTxt('#am-saldo-val', formatMoney(sum.saldo));
          const errEl = mount.querySelector('#am-below-paid-err');
          if (errEl) errEl.classList.toggle('hidden', !sum.belowPaid);
          saveBtn.disabled = sum.belowPaid;
        }

        function render() {
          const sum = calcSummary();
          const html = `
            <div class="auth-form">
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label" for="am-marca">Marca / Modelo</label>
                  <input id="am-marca" class="form-control" type="text" value="${escapeHtml(marcaModelo)}" />
                </div>
                <div class="form-group">
                  <label class="form-label" for="am-mat">Material</label>
                  <input id="am-mat" class="form-control" type="text" value="${escapeHtml(materialPeca)}" />
                </div>
              </div>
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label" for="am-loc">Localizador / Gaveta</label>
                  <input id="am-loc" class="form-control mono" type="text" value="${escapeHtml(localizador)}" />
                </div>
                <div class="form-group">
                  <label class="form-label" for="am-obs">Observações</label>
                  <input id="am-obs" class="form-control" type="text" value="${escapeHtml(observacoes)}" />
                </div>
              </div>

              <div class="card card-pad" style="display:flex; flex-direction:column; gap:10px;">
                <div class="list-card-top" style="gap:8px; flex-wrap:wrap;">
                  <strong>Itens da OS (${items.length})</strong>
                  <div class="module-actions" style="flex:1; min-width:220px; justify-content:flex-end;">
                    <div id="am-cat-spot" data-morph-skip="true" style="flex:1; max-width:300px;"></div>
                    <button type="button" class="btn btn-sm" id="am-add-custom"><span class="icon">${icon('plus')}</span><span>Avulso</span></button>
                  </div>
                </div>
                <div style="display:flex; flex-direction:column; gap:8px;">
                  ${items.map((it, idx) => `
                    <div class="list-card-top" style="gap:8px; flex-wrap:wrap; border-bottom:1px solid var(--border-subtle); padding-bottom:6px;">
                      <span style="flex:2; min-width:160px;"><strong>${escapeHtml(it.descricao)}</strong> <span class="badge">${escapeHtml(it.tipo)}</span></span>
                      <div style="display:flex; align-items:center; gap:4px;">
                        <button type="button" class="btn btn-sm btn-ghost btn-icon" data-am-dec="${idx}" aria-label="Diminuir quantidade" style="width:28px; min-height:28px; padding:0;">-</button>
                        <input type="number" step="1" min="1" class="form-control mono" style="width:58px; text-align:center;" data-am-qty="${idx}" value="${it.quantidade}" aria-label="Quantidade" />
                        <button type="button" class="btn btn-sm btn-ghost btn-icon" data-am-inc="${idx}" aria-label="Aumentar quantidade" style="width:28px; min-height:28px; padding:0;">+</button>
                      </div>
                      <input type="text" inputmode="decimal" data-mask="money" placeholder="0,00" class="form-control mono" style="width:110px;" data-am-price="${idx}" value="${escapeHtml(fmtInp(it.valor_unitario))}" aria-label="Valor unitário" />
                      <span class="mono" data-am-line-total="${idx}" style="min-width:90px; text-align:right;">${formatMoney(it.quantidade * it.valor_unitario)}</span>
                      <button type="button" class="btn btn-sm btn-danger" data-am-del="${idx}" ${items.length <= 1 ? 'disabled' : ''}>Remover</button>
                    </div>
                  `).join('')}
                </div>
              </div>

              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label" for="am-desc-tipo">Tipo de Desconto</label>
                  <select id="am-desc-tipo" class="form-select">
                    <option value="VALOR" ${descTipo === 'VALOR' ? 'selected' : ''}>Desconto em R$</option>
                    <option value="PERCENTUAL" ${descTipo === 'PERCENTUAL' ? 'selected' : ''}>Desconto em %</option>
                  </select>
                </div>
                <div class="form-group">
                  <div class="list-card-top">
                    <label class="form-label" for="am-desc-val" style="margin:0;">Valor do Desconto</label>
                    <button type="button" class="chip-btn ${descTipo === 'PERCENTUAL' && Number(descValor) === 10 ? 'is-active' : ''}" id="am-disc-10">10% PIX/Dinheiro</button>
                  </div>
                  <input id="am-desc-val" class="form-control mono" ${descTipo === 'PERCENTUAL' ? `type="number" step="0.1" min="0" max="100" placeholder="%" value="${descValor}"` : `type="text" inputmode="decimal" data-mask="money" placeholder="0,00" value="${escapeHtml(fmtInp(descValor))}"`} />
                </div>
              </div>

              <div class="pdv-total-summary">
                <div class="list-card-top"><span>Subtotal</span><span class="mono" id="am-sub-val">${formatMoney(sum.subtotal)}</span></div>
                <div class="list-card-top"><span>Desconto</span><span class="mono" id="am-desc-summary">- ${formatMoney(sum.desc)}</span></div>
                ${taxaEntrega > 0 ? `<div class="list-card-top"><span>Taxa de Entrega</span><span class="mono">+ ${formatMoney(taxaEntrega)}</span></div>` : ''}
                <div class="list-card-top"><strong>Novo Total</strong><strong class="mono" id="am-total-val">${formatMoney(sum.total)}</strong></div>
                <div class="list-card-top"><span>Novo Saldo Devedor</span><strong class="mono" id="am-saldo-val">${formatMoney(sum.saldo)}</strong></div>
                <p id="am-below-paid-err" class="form-error ${sum.belowPaid ? '' : 'hidden'}">O novo total não pode ser menor que o valor já pago (${formatMoney(pago)}).</p>
              </div>
            </div>
          `;

          if (global.CTI_DOM) global.CTI_DOM.morphHtml(mount, html);
          else mount.innerHTML = html;

          ensureSpotMounted();
          saveBtn.disabled = sum.belowPaid;
        }

        function bindEventsOnce() {
          if (mount.dataset.amendBound === '1') return;
          mount.dataset.amendBound = '1';

          mount.addEventListener('input', (ev) => {
            const t = ev.target;
            if (!t) return;
            if (t.id === 'am-marca') marcaModelo = t.value;
            else if (t.id === 'am-mat') materialPeca = t.value;
            else if (t.id === 'am-loc') localizador = t.value;
            else if (t.id === 'am-obs') observacoes = t.value;
            else if (t.hasAttribute('data-am-qty')) {
              const idx = Number(t.getAttribute('data-am-qty'));
              items[idx].quantidade = Math.max(1, Number(t.value || 1));
              const lineEl = mount.querySelector(`[data-am-line-total="${idx}"]`);
              if (lineEl) lineEl.textContent = formatMoney(items[idx].quantidade * items[idx].valor_unitario);
              updateSummaryDom();
            } else if (t.hasAttribute('data-am-price')) {
              const idx = Number(t.getAttribute('data-am-price'));
              items[idx].valor_unitario = Math.max(0, pMoney(t.value));
              const lineEl = mount.querySelector(`[data-am-line-total="${idx}"]`);
              if (lineEl) lineEl.textContent = formatMoney(items[idx].quantidade * items[idx].valor_unitario);
              updateSummaryDom();
            } else if (t.id === 'am-desc-val') {
              descValor = descTipo === 'PERCENTUAL' ? Math.max(0, Number(t.value || 0)) : Math.max(0, pMoney(t.value));
              updateSummaryDom();
            }
          });

          mount.addEventListener('change', (ev) => {
            const t = ev.target;
            if (!t) return;
            if (t.id === 'am-desc-tipo') {
              descTipo = t.value;
              descValor = 0;
              render();
            }
          });

          mount.addEventListener('click', async (ev) => {
            if (ev.target.closest('#am-disc-10')) {
              const isTen = descTipo === 'PERCENTUAL' && Number(descValor) === 10;
              descTipo = isTen ? 'VALOR' : 'PERCENTUAL';
              descValor = isTen ? 0 : 10;
              render();
              return;
            }
            const decBtn = ev.target.closest('[data-am-dec]');
            if (decBtn) {
              const i = Number(decBtn.getAttribute('data-am-dec'));
              items[i].quantidade = Math.max(1, Number(items[i].quantidade || 1) - 1);
              render();
              return;
            }
            const incBtn = ev.target.closest('[data-am-inc]');
            if (incBtn) {
              const i = Number(incBtn.getAttribute('data-am-inc'));
              items[i].quantidade = Number(items[i].quantidade || 1) + 1;
              render();
              return;
            }
            if (ev.target.closest('#am-add-custom')) {
              const desc = await ActionDialog.prompt({ title: 'Item Avulso na OS', label: 'Descrição do serviço ou peça', minLength: 2 });
              if (!desc) return;
              const rawPrice = await ActionDialog.prompt({ title: 'Valor Unitário (R$)', label: 'Preço unitário', inputType: 'text', inputMode: 'decimal', mask: 'money', placeholder: '0,00' });
              if (rawPrice === null) return;
              items.push({
                item_id: null,
                combo_id: null,
                descricao: desc,
                tipo: 'SERVICO',
                dominio: order.dominio || 'OPTICA',
                quantidade: 1,
                valor_unitario: Math.max(0, pMoney(rawPrice))
              });
              render();
              return;
            }
            const delBtn = ev.target.closest('[data-am-del]');
            if (delBtn) {
              if (items.length <= 1) return;
              items.splice(Number(delBtn.getAttribute('data-am-del')), 1);
              render();
            }
          });
        }

        bindEventsOnce();
        win.addEventListener('keydown', (ev) => {
          if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && !saveBtn.disabled) {
            ev.preventDefault();
            saveBtn.click();
          }
        });

        win.querySelector('[data-amend-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', async () => {
          saveBtn.disabled = true;
          try {
            const res = await global.CTI_API.put(`/api/os/${order.id}`, {
              marca_modelo: marcaModelo,
              material_peca: materialPeca,
              localizador_fisico: localizador,
              observacoes,
              desconto_tipo: descTipo,
              desconto_valor: descValor,
              itens: items
            }, { idempotencyKey: idemKey });
            ctrl.markClean();
            ctrl.close();
            Toast.show(`${order.codigo_os} atualizada com sucesso.`, 'ok');
            if (onSaved) onSaved(res.order);
          } catch (err) {
            idemKey = global.CTI_API.newIdempotencyKey('os-amend');
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
          }
        });

        render();
      }
    });
  }

  global.CTI_MODAL_OS_AMEND = { open };
})(window);
