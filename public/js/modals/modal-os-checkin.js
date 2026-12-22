(function attachOsCheckinModal(global) {
  'use strict';

  const formatMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`);
  const pMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.parseMoney(v) : Number(v || 0) || 0);

  function open(initialOpts = {}) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const { state } = global.CTI_STATE;
    const parts = global.CTI_CHECKIN_PARTS;
    let idemKey = global.CTI_API.newIdempotencyKey('os-create');

    const defaultDom = state.settings?.operation_mode === 'CUTLERY_ONLY' ? 'CUTELARIA' : 'OPTICA';
    let mode = initialOpts.mode || 'EXPRESS';
    let dominio = initialOpts.dominio || defaultDom;
    let selectedClient = initialOpts.client || null;
    let cart = [];
    const batchRows = [{ descricao: '', item_id: null, quantidade: 1, valor_unitario: 0 }];
    let pendingPhotos = [];
    let selectedLocais = [];
    let selectedLentes = [];

    let catalogItems = parts.getCachedCatalog(dominio) || [];
    let matAttrs = parts.getCachedAttr('MATERIAL', dominio) || { attributes: [] };
    let locAttrs = parts.getCachedAttr('LOCAL_AVARIA', dominio) || { attributes: [] };
    let lenAttrs = parts.getCachedAttr('ESTADO_LENTE', 'OPTICA') || { attributes: [] };
    let fullAttrsLoadedDom = null, isClosed = false, lookupTimer = null, lookupAbort = null, lastLookedDigits = '', lastLookupData = null, docKeyHandler = null;

    ModalManager.open({
      size: 'lg',
      title: 'Nova Ordem de Serviço (Carregando...)',
      subtitle: 'Entrada rápida de balcão com Spotlight e revelação progressiva',
      guardDirty: true,
      bodyHtml: `<div id="checkin-mount"></div>`,
      footerHtml: `
        <button type="button" class="btn" data-chk-cancel>Cancelar</button>
        <button type="button" class="btn btn-sm" data-chk-save-new title="Salvar e abrir nova OS (Ctrl+Shift+Enter)">Salvar e Nova</button>
        <button type="button" class="btn btn-accent" data-chk-save title="Salvar Ordem de Serviço (Ctrl+Enter)">Salvar Ordem de Serviço</button>
      `,
      onClose: () => {
        isClosed = true;
        clearTimeout(lookupTimer);
        if (lookupAbort) lookupAbort.abort();
        if (docKeyHandler) { document.removeEventListener('keydown', docKeyHandler, true); docKeyHandler = null; }
      },
      onMount: (win, ctrl) => {
        const mount = win.querySelector('#checkin-mount');
        const titleEl = win.querySelector('.modal-title');
        const saveBtn = win.querySelector('[data-chk-save]');
        const saveNewBtn = win.querySelector('[data-chk-save-new]');
        const DEFAULT_SAVE_TXT = 'Salvar Ordem de Serviço';
        let avulso = false, payMode = 'RETIRADA', payValue = 0, lastFrame = null;
        const payWidgetState = global.CTI_PAYMENT_WIDGET ? global.CTI_PAYMENT_WIDGET.createState(0) : null;
        let discType = 'VALOR', discVal = 0, courtesy = false, sendBench = true;
        let printOnSave = Boolean(state.settings?.printer_config?.auto_print_os);
        let shareWppImg = parts.loadShareWppPref();
        let phoneVal = global.CTI_FMT ? global.CTI_FMT.maskPhoneBr(selectedClient?.telefone_formatado || selectedClient?.telefone_e164 || '') : (selectedClient?.telefone_formatado || selectedClient?.telefone_e164 || '');
        let nomeVal = selectedClient?.nome || '', marcaVal = '', materialVal = '', medidaVal = '', localizadorVal = '';
        let tipoLenteVal = 'N/A', slaVal = 'PADRAO', coletaEntrega = false, taxaEntrega = 0, obsVal = '';
        let showQuickObs = false, showDiscount = false, newItemOpen = false, newItemName = '', newItemPrice = '';
        let warranties = [], itemSpotCtrl = null, matSpotCtrl = null;

        async function loadCatalogFor(dom) {
          try {
            const items = await parts.fetchCatalog(dom);
            if (isClosed || dom !== dominio) return;
            catalogItems = items;
            itemSpotCtrl?.setItems(catalogItems);
            render();
          } catch (_err) {}
        }

        async function ensureFullAttrs(dom) {
          if (fullAttrsLoadedDom === dom && matAttrs.attributes?.length && locAttrs.attributes?.length) return;
          try {
            const [mats, locs, lens] = await Promise.all([
              parts.fetchAttr('MATERIAL', dom),
              parts.fetchAttr('LOCAL_AVARIA', dom),
              dom === 'OPTICA' ? parts.fetchAttr('ESTADO_LENTE', 'OPTICA') : Promise.resolve(lenAttrs)
            ]);
            if (isClosed || dom !== dominio) return;
            matAttrs = mats;
            locAttrs = locs;
            if (dom === 'OPTICA') lenAttrs = lens;
            fullAttrsLoadedDom = dom;
            matSpotCtrl?.setItems((matAttrs.attributes || []).map((a) => ({ value: a.valor, label: a.valor })));
            render();
          } catch (_err) {}
        }

        global.CTI_API.get('/api/os/next-code')
          .then((r) => { if (!isClosed && titleEl) titleEl.textContent = `Nova Ordem de Serviço (${r?.codigo_os || 'Nova'})`; })
          .catch(() => { if (!isClosed && titleEl) titleEl.textContent = 'Nova Ordem de Serviço'; });

        if (catalogItems.length === 0) loadCatalogFor(dominio);
        if (mode === 'COMPLETO') ensureFullAttrs(dominio);

        function calcTotals() {
          const sub = cart.reduce((acc, it) => acc + Number(it.valor_unitario) * Number(it.quantidade), 0);
          const d = discType === 'PERCENTUAL' ? sub * (Math.min(100, Math.max(0, discVal)) / 100) : Math.min(sub, Math.max(0, discVal));
          const deliv = coletaEntrega ? Number(taxaEntrega || 0) : 0;
          const total = courtesy ? 0 : Math.max(0, sub - d) + deliv;
          return { sub, total };
        }

        function getPaidNow(total) {
          return payMode === 'QUITADO' ? total : (payMode === 'SINAL' ? Math.min(total, Number(payValue || 0)) : 0);
        }

        function renderPayWidget() {
          const wMount = mount.querySelector('#chk-pay-widget-mount');
          if (!wMount || !global.CTI_PAYMENT_WIDGET || !payWidgetState) return;
          const paidNow = getPaidNow(calcTotals().total);
          global.CTI_PAYMENT_WIDGET.syncTarget(payWidgetState, paidNow);
          const wh = global.CTI_PAYMENT_WIDGET.renderHtml(payWidgetState, paidNow);
          if (global.CTI_DOM) global.CTI_DOM.morphHtml(wMount, wh);
          else wMount.innerHTML = wh;
          global.CTI_PAYMENT_WIDGET.bindAndRefresh(wMount, payWidgetState, paidNow, 'NOVA-OS', renderPayWidget);
        }

        function updateTotalsDom() {
          const { total } = calcTotals();
          const totalEl = mount.querySelector('#chk-total-val');
          if (totalEl) totalEl.textContent = formatMoney(total);
          const paidNow = getPaidNow(total);
          const saldoEl = mount.querySelector('#chk-saldo-val');
          if (saldoEl) saldoEl.textContent = formatMoney(Math.max(0, total - paidNow));
          if (payWidgetState && global.CTI_PAYMENT_WIDGET) global.CTI_PAYMENT_WIDGET.syncTarget(payWidgetState, paidNow);
        }

        function focusItemSpotlightIfSafe() {
          const active = document.activeElement;
          if (!active || active === document.body || active.id === 'chk-client-phone' || active.id === 'chk-client-nome') {
            setTimeout(() => { if (!isClosed) itemSpotCtrl?.getInput()?.focus(); }, 15);
          }
        }

        function addCatalogPickedToCart(picked) {
          if (!picked || !picked.raw) return;
          const raw = picked.raw;
          const isCombo = picked.kind === 'COMBO';
          const existing = cart.find((c) => (isCombo ? c.combo_id === raw.id : c.item_id === raw.id));
          if (existing) {
            existing.quantidade = Number(existing.quantidade || 1) + 1;
          } else {
            cart.push({
              item_id: isCombo ? null : raw.id,
              combo_id: isCombo ? raw.id : null,
              tipo: isCombo ? 'COMBO' : raw.tipo,
              dominio: raw.dominio === 'AMBOS' ? dominio : raw.dominio,
              descricao: isCombo ? raw.nome : raw.nome_tecnico,
              quantidade: 1,
              valor_unitario: isCombo ? Number(raw.preco_combo || 0) : Number(raw.preco_venda || 0)
            });
          }
          render();
        }

        function clearSelectedClientDom() {
          selectedClient = null;
          lastFrame = null;
          warranties = [];
          nomeVal = '';
          const nomeEl = mount.querySelector('#chk-client-nome');
          if (nomeEl) { nomeEl.value = ''; nomeEl.readOnly = false; nomeEl.style.background = ''; nomeEl.style.cursor = ''; }
          mount.querySelector('#chk-client-badge')?.remove();
          mount.querySelector('#chk-unlock-client')?.remove();
          mount.querySelector('#chk-use-last-frame')?.remove();
          const warnBox = mount.querySelector('#chk-warranty-box');
          if (warnBox) { warnBox.classList.add('hidden'); warnBox.innerHTML = ''; }
        }

        function applyWarrantyBox() {
          const warnBox = mount.querySelector('#chk-warranty-box');
          if (!warnBox) return;
          warnBox.classList.toggle('hidden', warranties.length === 0);
          if (warranties.length > 0) {
            warnBox.innerHTML = `<span>Garantia ativa: ${escapeHtml(warranties[0].codigo_os)} (${escapeHtml(warranties[0].marca_modelo || 'serviço recente')})</span>`;
          }
        }

        function scheduleLookupPhone(raw, { immediate = false, skipClientRender = false } = {}) {
          clearTimeout(lookupTimer);
          const digits = String(raw || '').replace(/\D/g, '');
          if (digits.length < 8) return;

          const runLookup = async () => {
            if (isClosed) return;
            if (digits === lastLookedDigits && lastLookupData) {
              warranties = lastLookupData.active_warranties || [];
              lastFrame = lastLookupData.last_frame || null;
              applyWarrantyBox();
              return;
            }
            if (lookupAbort) lookupAbort.abort();
            lookupAbort = new AbortController();
            try {
              const res = await global.CTI_API.get(`/api/clients/lookup-phone?telefone=${encodeURIComponent(raw)}`, { signal: lookupAbort.signal });
              if (isClosed) return;
              lastLookedDigits = digits;
              lastLookupData = res;
              warranties = res.active_warranties || [];
              lastFrame = res.last_frame || null;
              if (res.client) {
                const alreadySame = selectedClient && selectedClient.id === res.client.id;
                selectedClient = res.client;
                nomeVal = res.client.nome;
                if (!skipClientRender && !alreadySame) render();
                else applyWarrantyBox();
                focusItemSpotlightIfSafe();
                return;
              }
              if (selectedClient && !skipClientRender) {
                clearSelectedClientDom();
                render();
                return;
              }
              applyWarrantyBox();
            } catch (_err) {}
          };

          if (immediate) runLookup();
          else lookupTimer = setTimeout(runLookup, 180);
        }

        async function submitQuickNewItem() {
          const nameEl = mount.querySelector('#chk-new-item-name');
          const priceEl = mount.querySelector('#chk-new-item-price');
          const nome = String(nameEl?.value || '').trim();
          const preco = pMoney(priceEl?.value || '0');
          if (nome.length < 2) {
            Toast.show('Informe o nome do item (mínimo 2 letras).', 'danger');
            nameEl?.focus();
            return;
          }
          const btn = mount.querySelector('#btn-new-item-save');
          if (btn) btn.disabled = true;
          try {
            const res = await global.CTI_API.post('/api/catalog/quick-item', { nome_tecnico: nome, abreviacao_balcao: nome.slice(0, 28), preco_venda: preco, dominio });
            const item = res.item;
            catalogItems.unshift(parts.putCatalogItem(dominio, item));
            itemSpotCtrl?.setItems(catalogItems);
            newItemOpen = false; newItemName = ''; newItemPrice = '';
            cart.push({ item_id: item.id, combo_id: null, tipo: item.tipo, dominio: item.dominio, descricao: item.nome_tecnico, quantidade: 1, valor_unitario: item.preco_venda });
            render();
            Toast.show('Item adicionado ao catálogo e na OS.', 'ok');
            itemSpotCtrl?.getInput()?.focus();
          } catch (err) {
            Toast.show(err.message, 'danger');
            if (btn) btn.disabled = false;
          }
        }

        function ensureSpotlightsMounted() {
          const spotEl = mount.querySelector('#chk-item-spotlight');
          if (spotEl && spotEl.dataset.spotInit !== '1') {
            spotEl.dataset.spotInit = '1';
            spotEl.setAttribute('data-morph-skip', 'true');
            itemSpotCtrl = global.CTI_SPOTLIGHT.createSpotlightSelect(spotEl, {
              items: catalogItems,
              placeholder: 'Buscar serviço, produto ou combo...',
              keepFocusOnSelect: true,
              clearOnSelect: true,
              onSelect: (picked) => addCatalogPickedToCart(picked)
            });
          }

          const matEl = mount.querySelector('#chk-material-spot');
          if (matEl && matEl.dataset.spotInit !== '1') {
            matEl.dataset.spotInit = '1';
            matEl.setAttribute('data-morph-skip', 'true');
            matSpotCtrl = global.CTI_SPOTLIGHT.createSpotlightSelect(matEl, {
              items: (matAttrs.attributes || []).map((a) => ({ value: a.valor, label: a.valor })),
              placeholder: 'Ex: Titânio, Acetato...',
              allowCreate: true,
              onSelect: (p) => { materialVal = p.value; },
              onCreate: async (term) => {
                await global.CTI_API.post('/api/catalog/attributes', { categoria: 'MATERIAL', dominio, valor: term });
                parts.invalidateAttr('MATERIAL', dominio);
                materialVal = term;
                return { value: term, label: term };
              }
            });
            matSpotCtrl.getInput().value = materialVal;
            matSpotCtrl.getInput().addEventListener('input', () => { materialVal = matSpotCtrl.getInput().value; });
          }
        }

        function render() {
          const isHybrid = state.settings?.operation_mode === 'HYBRID';
          const { total } = calcTotals();
          const discExpanded = mode !== 'EXPRESS' || showDiscount || Number(discVal) > 0 || courtesy;

          const bodyContent = mode === 'LOTE'
            ? parts.renderBatchModeHtml(batchRows)
            : `
              ${parts.renderClientBlockHtml({ selectedClient, avulso, phoneVal, nomeVal, lastFrame, warranties })}
              <div class="form-group">
                <div class="list-card-top">
                  <label class="form-label">Adicionar Serviço, Produto ou Combo (Spotlight)</label>
                  <button type="button" class="btn btn-sm btn-ghost" id="btn-inline-catalog">+ Novo Item</button>
                </div>
                ${parts.renderQuickNewItemHtml(newItemOpen, newItemName, newItemPrice)}
                ${parts.renderQuickChipsHtml(catalogItems)}
                <div id="chk-item-spotlight" data-morph-skip="true"></div>
              </div>
              <div class="cart-list" id="chk-cart-list">${parts.renderCartHtml(cart)}</div>
              ${mode === 'EXPRESS'
                ? parts.renderExpressQuickBarHtml({ showQuickObs, obsVal, pendingPhotos })
                : parts.renderFullDetailsHtml({
                    dominio, marcaVal, medidaVal, localizadorVal, locAttrs, lenAttrs,
                    selectedLocais, selectedLentes, tipoLenteVal, slaVal, obsVal,
                    pendingPhotos, coletaEntrega, taxaEntrega
                  })}
              ${parts.renderPaymentBlockHtml({ payMode, payValue, discExpanded, discType, discVal, courtesy, sendBench, printOnSave, shareWppImg, avulso, total })}
            `;

          const html = `<div style="display:flex; flex-direction:column; gap:14px;">${parts.renderModeBarHtml({ mode, dominio, isHybrid })}${bodyContent}</div>`;

          if (global.CTI_DOM) global.CTI_DOM.morphHtml(mount, html);
          else mount.innerHTML = html;

          ensureSpotlightsMounted();
          bindEventsOnce();
          updateTotalsDom();
          renderPayWidget();
        }

        function setSavingState(saving, label = DEFAULT_SAVE_TXT) {
          saveBtn.disabled = saving;
          saveNewBtn.disabled = saving;
          saveBtn.textContent = label;
        }

        async function handleSave(reopenAfter = false) {
          if (saveBtn.disabled) return;
          const check = parts.validateBeforeSave({ mode, batchRows, cart, avulso, selectedClient, phoneVal, nomeVal });
          if (!check.ok) {
            Toast.show(check.msg, 'danger');
            if (check.focus === 'item') itemSpotCtrl?.getInput()?.focus();
            else if (check.focus === 'phone') mount.querySelector('#chk-client-phone')?.focus();
            return;
          }

          setSavingState(true, 'Salvando...');
          try {
            if (mode === 'LOTE') {
              const meio = mount.querySelector('#chk-batch-pay')?.value || 'PIX';
              const res = await global.CTI_API.post('/api/os/batch', { dominio, meio_pagamento: meio, rows: check.validRows }, { idempotencyKey: idemKey });
              ctrl.markClean(); ctrl.close();
              Toast.show(`${res.count} OS(s) lançadas em lote.`, 'ok');
              if (initialOpts.onCreated) initialOpts.onCreated(res.orders?.[0]);
              if (reopenAfter) open({ ...initialOpts, mode, dominio, client: null });
              return;
            }

            const paidVal = getPaidNow(calcTotals().total);
            const pagamentos = paidVal > 0 && global.CTI_PAYMENT_WIDGET && payWidgetState
              ? global.CTI_PAYMENT_WIDGET.buildPayload(payWidgetState, paidVal)
              : [];

            const res = await global.CTI_API.post('/api/os', {
              avulso, dominio, modo_abertura: mode, eh_orcamento: false,
              cliente_id: !avulso && selectedClient ? selectedClient.id : undefined,
              cliente_telefone: avulso ? undefined : phoneVal, cliente_nome: avulso ? undefined : nomeVal,
              enviar_direto_bancada: sendBench,
              marca_modelo: marcaVal, material_peca: materialVal, medida_aro_ponte_haste: medidaVal,
              localizador_fisico: localizadorVal, locais_avaria: selectedLocais, tipo_lente: tipoLenteVal,
              estado_lentes: selectedLentes, prioridade_sla: slaVal, coleta_entrega: coletaEntrega,
              taxa_entrega: taxaEntrega, observacoes: obsVal, desconto_tipo: discType,
              desconto_valor: discVal, eh_cortesia: courtesy, itens: cart, pagamentos
            }, { idempotencyKey: idemKey });

            if (pendingPhotos.length > 0) {
              setSavingState(true, 'Enviando fotos...');
              const failed = await parts.uploadPendingPhotos(res.order.id, pendingPhotos);
              if (failed > 0) Toast.show(`${failed} foto(s) falharam ao enviar. Anexe pelo prontuário.`, 'danger', 4200);
            }

            ctrl.markClean(); ctrl.close();
            Toast.show(`${res.order.codigo_os} criada com sucesso.`, 'ok');
            if (res.stockAlerts?.length > 0) Toast.show(`Alerta de Estoque: ${res.stockAlerts.map((a) => `${a.nome} (${a.estoque_atual})`).join(', ')}`, 'danger', 4800);
            if (printOnSave) global.CTI_PRINTER.printOrderById(res.order.id);
            if (!reopenAfter && shareWppImg && !avulso && res.order?.id) global.CTI_RECEIPT_IMAGE?.openReceiptShareModal(res.order.id, { order: res.order });
            if (initialOpts.onCreated) initialOpts.onCreated(res.order);
            if (reopenAfter) open({ ...initialOpts, mode, dominio, client: null });
          } catch (err) {
            idemKey = global.CTI_API.newIdempotencyKey('os-create');
            Toast.show(err.message, 'danger');
            setSavingState(false, DEFAULT_SAVE_TXT);
          }
        }

        function bindEventsOnce() {
          if (mount.dataset.chkBound === '1') return;
          mount.dataset.chkBound = '1';
          const pickClientByName = (picked) => {
            selectedClient = picked;
            nomeVal = picked.nome || '';
            phoneVal = global.CTI_FMT ? global.CTI_FMT.maskPhoneBr(picked.telefone_formatado || picked.telefone_e164 || '') : (picked.telefone_formatado || picked.telefone_e164 || '');
            render();
            scheduleLookupPhone(phoneVal, { immediate: true, skipClientRender: true });
            focusItemSpotlightIfSafe();
          };
          mount._onPickClientByName = pickClientByName;
          global.CTI_CLIENT_NAME_SUGGEST?.bindBlurClose(mount);

          docKeyHandler = (ev) => {
            if (isClosed) return;
            const backdrop = win.closest('.modal-backdrop');
            const modalRoot = document.getElementById('modal-root');
            if (!backdrop || !modalRoot || modalRoot.lastElementChild !== backdrop) return;
            if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
              ev.preventDefault();
              ev.stopPropagation();
              handleSave(ev.shiftKey);
            }
          };
          document.addEventListener('keydown', docKeyHandler, true);

          win.addEventListener('keydown', (ev) => {
            if (newItemOpen && ev.target?.closest?.('#chk-inline-new-box')) {
              if (ev.key === 'Enter' && !ev.ctrlKey && !ev.metaKey) { ev.preventDefault(); submitQuickNewItem(); }
              else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); newItemOpen = false; render(); }
            }
          });

          mount.addEventListener('click', async (ev) => {
            const modeBtn = ev.target.closest('[data-chk-mode]');
            if (modeBtn) {
              mode = modeBtn.getAttribute('data-chk-mode');
              render();
              if (mode === 'COMPLETO') ensureFullAttrs(dominio);
              return;
            }
            const domBtn = ev.target.closest('[data-chk-dom]');
            if (domBtn) {
              const nextDom = domBtn.getAttribute('data-chk-dom');
              if (nextDom && nextDom !== dominio) {
                dominio = nextDom;
                selectedLocais = [];
                selectedLentes = [];
                fullAttrsLoadedDom = null;
                catalogItems = parts.getCachedCatalog(dominio) || [];
                matAttrs = parts.getCachedAttr('MATERIAL', dominio) || { attributes: [] };
                locAttrs = parts.getCachedAttr('LOCAL_AVARIA', dominio) || { attributes: [] };
                itemSpotCtrl?.setItems(catalogItems);
                render();
                if (catalogItems.length === 0) loadCatalogFor(dominio);
                if (mode === 'COMPLETO') ensureFullAttrs(dominio);
              }
              return;
            }
            const quickAdd = ev.target.closest('[data-quick-add]');
            if (quickAdd) {
              const val = quickAdd.getAttribute('data-quick-add');
              const found = catalogItems.find((it) => it.value === val);
              if (found) addCatalogPickedToCart(found);
              return;
            }
            if (ev.target.closest('#chk-disc10-btn')) { const isTen = discType === 'PERCENTUAL' && Number(discVal) === 10 && !courtesy; discType = isTen ? 'VALOR' : 'PERCENTUAL'; discVal = isTen ? 0 : 10; courtesy = false; render(); return; }
            if (ev.target.closest('#chk-toggle-disc')) { showDiscount = true; render(); setTimeout(() => mount.querySelector('#chk-disc-val')?.focus(), 20); return; }
            if (ev.target.closest('#chk-unlock-client')) { clearSelectedClientDom(); phoneVal = ''; lastLookedDigits = ''; lastLookupData = null; render(); setTimeout(() => mount.querySelector('#chk-client-phone')?.focus(), 20); return; }
            if (ev.target.closest('#chk-use-last-frame') && lastFrame) { marcaVal = lastFrame.marca_modelo || ''; materialVal = lastFrame.material_peca || ''; medidaVal = lastFrame.medida || ''; if (mode === 'EXPRESS') { mode = 'COMPLETO'; ensureFullAttrs(dominio); } render(); Toast.show('Armação anterior aplicada.', 'ok', 2000); return; }
            if (ev.target.closest('#btn-add-batch-row')) { batchRows.push({ descricao: '', item_id: null, quantidade: 1, valor_unitario: 0 }); render(); return; }
            if (ev.target.closest('#btn-inline-catalog')) { newItemOpen = !newItemOpen; render(); if (newItemOpen) setTimeout(() => mount.querySelector('#chk-new-item-name')?.focus(), 20); return; }
            if (ev.target.closest('#btn-new-item-cancel')) { newItemOpen = false; newItemName = ''; newItemPrice = ''; render(); return; }
            if (ev.target.closest('#btn-new-item-save')) { submitQuickNewItem(); return; }
            if (ev.target.closest('#chk-express-photo-btn')) { mount.querySelector('#chk-photo-antes-express')?.click(); return; }
            if (ev.target.closest('#chk-express-obs-toggle')) { showQuickObs = !showQuickObs; render(); if (showQuickObs) setTimeout(() => mount.querySelector('#chk-obs')?.focus(), 20); return; }
            const decCart = ev.target.closest('[data-cart-dec]');
            if (decCart) { const i = Number(decCart.getAttribute('data-cart-dec')); cart[i].quantidade = Math.max(1, Number(cart[i].quantidade || 1) - 1); render(); return; }
            const incCart = ev.target.closest('[data-cart-inc]');
            if (incCart) { const i = Number(incCart.getAttribute('data-cart-inc')); cart[i].quantidade = Number(cart[i].quantidade || 1) + 1; render(); return; }
            const delCart = ev.target.closest('[data-cart-del]');
            if (delCart) { cart.splice(Number(delCart.getAttribute('data-cart-del')), 1); render(); return; }
            const delPhoto = ev.target.closest('[data-del-pending-photo]');
            if (delPhoto) { pendingPhotos.splice(Number(delPhoto.getAttribute('data-del-pending-photo')), 1); render(); return; }
            const locChip = ev.target.closest('[data-loc-chip]');
            if (locChip) { const v = locChip.getAttribute('data-loc-chip'); selectedLocais = selectedLocais.includes(v) ? selectedLocais.filter((x) => x !== v) : [...selectedLocais, v]; render(); return; }
            const lenChip = ev.target.closest('[data-len-chip]');
            if (lenChip) { const v = lenChip.getAttribute('data-len-chip'); selectedLentes = selectedLentes.includes(v) ? selectedLentes.filter((x) => x !== v) : [...selectedLentes, v]; render(); return; }
            const payBtn = ev.target.closest('[data-pay-mode]');
            if (payBtn) { payMode = payBtn.getAttribute('data-pay-mode'); render(); return; }
            if (ev.target.closest('#chk-courtesy-btn')) { courtesy = !courtesy; render(); }
          });

          mount.addEventListener('input', (ev) => {
            const t = ev.target;
            if (!t) return;
            if (t.hasAttribute('data-batch-desc')) batchRows[Number(t.getAttribute('data-batch-desc'))].descricao = t.value;
            else if (t.hasAttribute('data-batch-qty')) batchRows[Number(t.getAttribute('data-batch-qty'))].quantidade = Number(t.value || 1);
            else if (t.hasAttribute('data-batch-val')) batchRows[Number(t.getAttribute('data-batch-val'))].valor_unitario = pMoney(t.value);
            else if (t.id === 'chk-new-item-name') newItemName = t.value;
            else if (t.id === 'chk-new-item-price') newItemPrice = t.value;
            else if (t.id === 'chk-client-phone') {
              phoneVal = t.value;
              const d = phoneVal.replace(/\D/g, '');
              if (selectedClient) {
                const selD = String(selectedClient.telefone_e164 || '').replace(/\D/g, '');
                if (d.length === 0 || selD.slice(-Math.min(11, d.length)) !== d.slice(-Math.min(11, d.length))) {
                  lastLookedDigits = '';
                  lastLookupData = null;
                  clearSelectedClientDom();
                }
              }
              if (d.length >= 10) scheduleLookupPhone(phoneVal);
              else clearTimeout(lookupTimer);
            }
            else if (t.id === 'chk-client-nome') {
              if (!selectedClient && !avulso) {
                nomeVal = t.value;
                global.CTI_CLIENT_NAME_SUGGEST?.searchByName(t, nomeVal, pickClientByName);
              } else if (avulso) {
                nomeVal = t.value;
              }
            }
            else if (t.hasAttribute('data-cart-qty')) {
              const i = Number(t.getAttribute('data-cart-qty'));
              cart[i].quantidade = Math.max(1, Number(t.value || 1));
              const lineEl = mount.querySelector(`[data-cart-line-total="${i}"]`);
              if (lineEl) lineEl.innerHTML = `<strong>${formatMoney(Number(cart[i].valor_unitario) * Number(cart[i].quantidade))}</strong>`;
              updateTotalsDom();
              renderPayWidget();
            }
            else if (t.hasAttribute('data-cart-price')) {
              const i = Number(t.getAttribute('data-cart-price'));
              cart[i].valor_unitario = Math.max(0, pMoney(t.value));
              const lineEl = mount.querySelector(`[data-cart-line-total="${i}"]`);
              if (lineEl) lineEl.innerHTML = `<strong>${formatMoney(Number(cart[i].valor_unitario) * Number(cart[i].quantidade))}</strong>`;
              updateTotalsDom();
              renderPayWidget();
            }
            else if (t.id === 'chk-marca') marcaVal = t.value;
            else if (t.id === 'chk-medida') medidaVal = t.value;
            else if (t.id === 'chk-localizador') localizadorVal = t.value;
            else if (t.id === 'chk-obs') obsVal = t.value;
            else if (t.id === 'chk-taxa-deliv') { taxaEntrega = pMoney(t.value); updateTotalsDom(); renderPayWidget(); }
            else if (t.id === 'chk-disc-val') { discVal = discType === 'PERCENTUAL' ? Math.max(0, Number(t.value || 0)) : pMoney(t.value); updateTotalsDom(); renderPayWidget(); }
            else if (t.id === 'chk-pay-val') { payValue = pMoney(t.value); updateTotalsDom(); renderPayWidget(); }
          });

          mount.addEventListener('change', async (ev) => {
            const t = ev.target;
            if (!t) return;
            if (t.id === 'chk-avulso') { avulso = t.checked; render(); }
            else if (t.id === 'chk-tipo-lente') tipoLenteVal = t.value;
            else if (t.id === 'chk-sla') slaVal = t.value;
            else if (t.id === 'chk-coleta') { coletaEntrega = t.checked; render(); }
            else if (t.id === 'chk-disc-type') { discType = t.value; discVal = 0; render(); }
            else if (t.id === 'chk-send-bench') { sendBench = t.checked; render(); }
            else if (t.id === 'chk-print-save') { printOnSave = t.checked; render(); }
            else if (t.id === 'chk-share-wpp') { shareWppImg = t.checked; parts.saveShareWppPref(shareWppImg); render(); }
            else if (t.id === 'chk-photo-antes' || t.id === 'chk-photo-antes-express') {
              const file = t.files && t.files[0];
              if (!file) return;
              try {
                const b64 = await global.CTI_WEBP.compressFileToWebP(file);
                pendingPhotos.push({ momento: 'ANTES', content_base64: b64 });
                t.value = '';
                render();
                Toast.show('Foto WebP anexada à OS.', 'ok', 2200);
              } catch (err) {
                Toast.show(err.message, 'danger');
              }
            }
          });

          mount.addEventListener('focusout', (ev) => {
            if (ev.target && ev.target.id === 'chk-client-phone' && phoneVal.replace(/\D/g, '').length >= 8) {
              scheduleLookupPhone(phoneVal);
            }
          });
        }

        win.querySelector('[data-chk-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', () => handleSave(false));
        saveNewBtn.addEventListener('click', () => handleSave(true));
        render();
        if (selectedClient && phoneVal) scheduleLookupPhone(phoneVal, { immediate: true, skipClientRender: true });
      }
    });
  }
  global.CTI_MODAL_CHECKIN = { open };
})(window);
