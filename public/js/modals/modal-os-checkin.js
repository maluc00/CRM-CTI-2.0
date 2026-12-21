(function attachOsCheckinModal(global) {
  'use strict';

  const formatMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`);
  const pMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.parseMoney(v) : Number(v || 0) || 0);
  const fmtInp = (v) => (Number(v || 0) > 0 && global.CTI_FMT ? global.CTI_FMT.formatMoneyInput(v) : '');

  async function open(initialOpts = {}) {
    const { ModalManager, escapeHtml, Toast, ActionDialog } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const { state } = global.CTI_STATE;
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

    let catalogItems = [];
    let matAttrs = { attributes: [] };
    let locAttrs = { attributes: [] };
    async function loadDomainAssets(dom) {
      const [catData, mats, locs] = await Promise.all([
        global.CTI_API.get(`/api/catalog/lookup?dominio=${encodeURIComponent(dom)}&limit=30`),
        global.CTI_API.get(`/api/catalog/attributes?categoria=MATERIAL&dominio=${encodeURIComponent(dom)}`),
        global.CTI_API.get(`/api/catalog/attributes?categoria=LOCAL_AVARIA&dominio=${encodeURIComponent(dom)}`)
      ]);
      catalogItems = [
        ...(catData.itens || []).map((i) => ({ value: `I:${i.id}`, label: `${i.abreviacao_balcao} - ${i.nome_tecnico}`, meta: formatMoney(i.preco_venda), raw: i, kind: 'ITEM' })),
        ...(catData.combos || []).map((c) => ({ value: `C:${c.id}`, label: `[Combo] ${c.nome}`, meta: formatMoney(c.preco_combo), raw: c, kind: 'COMBO' }))
      ];
      matAttrs = mats;
      locAttrs = locs;
    }
    const [, lenAttrs, nextCodeRes] = await Promise.all([
      loadDomainAssets(dominio),
      global.CTI_API.get('/api/catalog/attributes?categoria=ESTADO_LENTE&dominio=OPTICA'),
      global.CTI_API.get('/api/os/next-code')
    ]);

    ModalManager.open({
      size: 'lg',
      title: `Nova Ordem de Serviço (${nextCodeRes.codigo_os || 'Nova'})`,
      subtitle: 'Entrada rápida de balcão com Spotlight e revelação progressiva',
      guardDirty: true,
      bodyHtml: `<div id="checkin-mount"></div>`,
      footerHtml: `<button type="button" class="btn" data-chk-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-chk-save>Salvar Ordem de Serviço</button>`,
      onMount: (win, ctrl) => {
        const mount = win.querySelector('#checkin-mount');
        const saveBtn = win.querySelector('[data-chk-save]');
        let avulso = false, payMode = 'RETIRADA', payValue = 0, lastFrame = null;
        const payWidgetState = global.CTI_PAYMENT_WIDGET ? global.CTI_PAYMENT_WIDGET.createState(0) : null;
        let discType = 'VALOR', discVal = 0, courtesy = false, sendBench = true;
        let printOnSave = Boolean(state.settings?.printer_config?.auto_print_os), shareWppImg = true;
        let phoneVal = global.CTI_FMT ? global.CTI_FMT.maskPhoneBr(selectedClient?.telefone_formatado || selectedClient?.telefone_e164 || '') : (selectedClient?.telefone_formatado || selectedClient?.telefone_e164 || '');
        let nomeVal = selectedClient?.nome || '', marcaVal = '', materialVal = '', medidaVal = '', localizadorVal = '';
        let tipoLenteVal = 'N/A', slaVal = 'PADRAO', coletaEntrega = false, taxaEntrega = 0, obsVal = '';
        let warranties = [], itemSpotCtrl = null, matSpotCtrl = null;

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

        function renderCartHtml() {
          if (cart.length === 0) return '<p class="form-hint">Use o Spotlight acima para adicionar serviços ou produtos.</p>';
          return cart.map((c, idx) => `
            <div class="cart-line">
              <div class="cart-line-meta">
                <strong>${escapeHtml(c.descricao)}</strong>
                <div class="form-hint mono">${formatMoney(c.valor_unitario)} cada</div>
              </div>
              <div class="cart-line-controls">
                <input type="number" class="form-control mono" style="width:74px;" min="1" step="1" value="${c.quantidade}" data-cart-qty="${idx}" />
                <span class="mono"><strong>${formatMoney(c.valor_unitario * c.quantidade)}</strong></span>
                <button type="button" class="btn btn-sm btn-ghost btn-icon" data-cart-del="${idx}" aria-label="Remover item"><span class="icon">${icon('close')}</span></button>
              </div>
            </div>
          `).join('');
        }

        async function lookupPhone(raw) {
          const digits = String(raw || '').replace(/\D/g, '');
          if (digits.length < 8) return;
          try {
            const res = await global.CTI_API.get(`/api/clients/lookup-phone?telefone=${encodeURIComponent(raw)}`);
            warranties = res.active_warranties || [];
            lastFrame = res.last_frame || null;
            if (res.client) {
              selectedClient = res.client;
              nomeVal = res.client.nome;
              render();
              return;
            }
            if (selectedClient) { selectedClient = null; render(); return; }
            const warnBox = mount.querySelector('#chk-warranty-box');
            if (warnBox) {
              warnBox.classList.toggle('hidden', warranties.length === 0);
              if (warranties.length > 0) warnBox.innerHTML = `<span>Garantia ativa: ${escapeHtml(warranties[0].codigo_os)} (${escapeHtml(warranties[0].marca_modelo || 'serviço recente')})</span>`;
            }
          } catch (_err) {}
        }

        async function openQuickNewItem() {
          const nome = await ActionDialog.prompt({ title: 'Novo Item Rápido', label: 'Nome do serviço ou produto', minLength: 2, confirmLabel: 'Próximo' });
          if (!nome) return;
          const precoStr = await ActionDialog.prompt({ title: 'Preço de Venda', label: `Valor para "${nome}"`, inputType: 'text', inputMode: 'decimal', mask: 'money', placeholder: '0,00', confirmLabel: 'Criar e Adicionar' });
          if (precoStr === null) return;
          const preco = pMoney(precoStr);
          try {
            const res = await global.CTI_API.post('/api/catalog/quick-item', {
              nome_tecnico: nome,
              abreviacao_balcao: nome.slice(0, 28),
              preco_venda: preco,
              dominio
            });
            const item = res.item;
            catalogItems.unshift({ value: `I:${item.id}`, label: `${item.abreviacao_balcao} - ${item.nome_tecnico}`, meta: formatMoney(item.preco_venda), raw: item, kind: 'ITEM' });
            itemSpotCtrl?.setItems(catalogItems);
            cart.push({ item_id: item.id, combo_id: null, tipo: item.tipo, dominio: item.dominio, descricao: item.nome_tecnico, quantidade: 1, valor_unitario: item.preco_venda });
            render();
            Toast.show('Item adicionado ao catálogo e na OS.', 'ok');
          } catch (err) {
            Toast.show(err.message, 'danger');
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
              onSelect: (picked) => {
                const raw = picked.raw;
                cart.push({
                  item_id: picked.kind === 'ITEM' ? raw.id : null,
                  combo_id: picked.kind === 'COMBO' ? raw.id : null,
                  tipo: picked.kind === 'COMBO' ? 'COMBO' : raw.tipo,
                  dominio: raw.dominio === 'AMBOS' ? dominio : raw.dominio,
                  descricao: picked.kind === 'COMBO' ? raw.nome : raw.nome_tecnico,
                  quantidade: 1,
                  valor_unitario: picked.kind === 'COMBO' ? raw.preco_combo : raw.preco_venda
                });
                if (itemSpotCtrl?.getInput()) itemSpotCtrl.getInput().value = '';
                render();
              }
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

          const html = `
            <div style="display:flex; flex-direction:column; gap:14px;">
              <div class="module-actions" style="justify-content:space-between;">
                <div class="segmented">
                  <button type="button" class="segmented-btn ${mode === 'EXPRESS' ? 'is-active' : ''}" data-chk-mode="EXPRESS">Express</button>
                  <button type="button" class="segmented-btn ${mode === 'COMPLETO' ? 'is-active' : ''}" data-chk-mode="COMPLETO">Completo</button>
                  <button type="button" class="segmented-btn ${mode === 'LOTE' ? 'is-active' : ''}" data-chk-mode="LOTE">Lote Rápido</button>
                </div>
                ${isHybrid ? `
                  <div class="segmented">
                    <button type="button" class="segmented-btn ${dominio === 'OPTICA' ? 'is-active' : ''}" data-chk-dom="OPTICA">Óptica</button>
                    <button type="button" class="segmented-btn ${dominio === 'CUTELARIA' ? 'is-active' : ''}" data-chk-dom="CUTELARIA">Cutelaria</button>
                  </div>
                ` : ''}
              </div>

              ${mode === 'LOTE' ? `
                <p class="form-hint">Planilha express para entradas rápidas já quitadas/entregues no balcão.</p>
                <div class="cart-list" id="chk-batch-list">
                  ${batchRows.map((r, i) => `
                    <div class="cart-line">
                      <input type="text" class="form-control" placeholder="Serviço / peça" value="${escapeHtml(r.descricao)}" data-batch-desc="${i}" />
                      <input type="number" class="form-control mono" style="width:76px;" min="1" value="${r.quantidade}" data-batch-qty="${i}" />
                      <input type="text" inputmode="decimal" data-mask="money" class="form-control mono" style="width:96px;" placeholder="0,00" value="${escapeHtml(fmtInp(r.valor_unitario))}" data-batch-val="${i}" />
                    </div>
                  `).join('')}
                </div>
                <div class="module-actions" style="justify-content:space-between;">
                  <button type="button" class="btn btn-sm" id="btn-add-batch-row">+ Linha</button>
                  <div class="form-group" style="width:180px;">
                    <select id="chk-batch-pay" class="form-select">
                      <option value="PIX">PIX</option>
                      <option value="ESPECIE">Espécie</option>
                      <option value="CARTAO_DEBITO">Débito</option>
                      <option value="CARTAO_CREDITO">Crédito</option>
                    </select>
                  </div>
                </div>
              ` : `
                <div class="grid-2">
                  <div class="form-group">
                    <label class="form-label" for="chk-client-phone">WhatsApp / Telefone</label>
                    <input id="chk-client-phone" class="form-control mono" type="tel" inputmode="tel" maxlength="16" data-mask="phone" autocomplete="off" placeholder="(11) 99999-9999" value="${escapeHtml(phoneVal)}" ${avulso ? 'disabled' : ''} data-autofocus />
                  </div>
                  <div class="form-group">
                    <label class="form-label" for="chk-client-nome">Nome do Cliente ${selectedClient && !avulso ? '<span class="badge badge-accent" style="margin-left:6px;">Cadastrado</span>' : ''}</label>
                    <input id="chk-client-nome" class="form-control" type="text" placeholder="Nome completo" value="${escapeHtml(nomeVal)}" ${avulso ? 'disabled' : ''} ${selectedClient && !avulso ? 'readonly style="background:var(--bg-subtle); cursor:not-allowed;"' : ''} />
                  </div>
                </div>
                <div class="module-actions" style="justify-content:space-between; flex-wrap:wrap;">
                  <div class="module-actions" style="gap:6px;">
                    <label class="chip-btn ${avulso ? 'is-active' : ''}" style="display:inline-flex; align-items:center; gap:6px;"><input type="checkbox" id="chk-avulso" ${avulso ? 'checked' : ''} style="display:none;" /><span>Atendimento Avulso</span></label>
                    ${selectedClient && !avulso ? `<button type="button" class="btn btn-sm btn-ghost" id="chk-unlock-client">Trocar cliente</button>` : ''}
                    ${selectedClient && !avulso && lastFrame ? `<button type="button" class="btn btn-sm" id="chk-use-last-frame">Usar Armação Anterior (${escapeHtml(lastFrame.marca_modelo || lastFrame.material_peca)})</button>` : ''}
                  </div>
                  <div id="chk-warranty-box" class="warranty-alert-box ${warranties.length > 0 ? '' : 'hidden'}">${warranties.length > 0 ? `<span>Garantia ativa: ${escapeHtml(warranties[0].codigo_os)} (${escapeHtml(warranties[0].marca_modelo || 'serviço recente')})</span>` : ''}</div>
                </div>

                <div class="form-group">
                  <div class="list-card-top">
                    <label class="form-label">Adicionar Serviço, Produto ou Combo (Spotlight)</label>
                    <button type="button" class="btn btn-sm btn-ghost" id="btn-inline-catalog">+ Novo Item</button>
                  </div>
                  <div id="chk-item-spotlight" data-morph-skip="true"></div>
                </div>

                <div class="cart-list" id="chk-cart-list">${renderCartHtml()}</div>

                ${mode === 'COMPLETO' ? `
                  <div class="disclosure-box">
                    <div class="disclosure-body" style="margin-top:0;">
                      <div class="grid-2">
                        <div class="form-group">
                          <label class="form-label" for="chk-marca">Marca / Modelo</label>
                          <input id="chk-marca" class="form-control" type="text" value="${escapeHtml(marcaVal)}" placeholder="Ex: Ray-Ban RB3025" />
                        </div>
                        <div class="form-group">
                          <label class="form-label" for="chk-medida">Medida (Aro-Ponte-Haste)</label>
                          <input id="chk-medida" class="form-control mono" type="text" value="${escapeHtml(medidaVal)}" placeholder="Ex: 52-18-140" />
                        </div>
                      </div>
                      <div class="grid-2">
                        <div class="form-group">
                          <label class="form-label">Material da Peça (Auto-aprendizado)</label>
                          <div id="chk-material-spot" data-morph-skip="true"></div>
                        </div>
                        <div class="form-group">
                          <label class="form-label" for="chk-localizador">Localizador / Gaveta</label>
                          <input id="chk-localizador" class="form-control mono" type="text" value="${escapeHtml(localizadorVal)}" placeholder="Ex: Gaveta B-04" />
                        </div>
                      </div>
                      <div class="form-group">
                        <label class="form-label">Locais da Avaria</label>
                        <div class="chip-grid">
                          ${(locAttrs.attributes || []).slice(0, 12).map((a) => `
                            <button type="button" class="chip-btn ${selectedLocais.includes(a.valor) ? 'is-active' : ''}" data-loc-chip="${escapeHtml(a.valor)}">${escapeHtml(a.valor)}</button>
                          `).join('')}
                        </div>
                      </div>
                      ${dominio === 'OPTICA' ? `
                        <div class="grid-2">
                          <div class="form-group">
                            <label class="form-label" for="chk-tipo-lente">Tipo de Lente</label>
                            <select id="chk-tipo-lente" class="form-select">
                              ${[['N/A', 'Não se aplica'], ['MULTIFOCAL', 'Multifocal'], ['VISAO_SIMPLES', 'Visão Simples'], ['SOLAR', 'Solar'], ['SEM_LENTE', 'Sem Lente']].map(([v, l]) => `<option value="${v}" ${tipoLenteVal === v ? 'selected' : ''}>${l}</option>`).join('')}
                            </select>
                          </div>
                          <div class="form-group">
                            <label class="form-label" for="chk-sla">Prazo / SLA</label>
                            <select id="chk-sla" class="form-select">
                              ${[['PADRAO', 'Padrão'], ['URGENTE', 'Urgente'], ['AGENDADO', 'Agendado']].map(([v, l]) => `<option value="${v}" ${slaVal === v ? 'selected' : ''}>${l}</option>`).join('')}
                            </select>
                          </div>
                        </div>
                        <div class="form-group">
                          <label class="form-label">Estado das Lentes (Resguardo técnico)</label>
                          <div class="chip-grid">
                            ${(lenAttrs.attributes || []).map((a) => `
                              <button type="button" class="chip-btn ${selectedLentes.includes(a.valor) ? 'is-active' : ''}" data-len-chip="${escapeHtml(a.valor)}">${escapeHtml(a.valor)}</button>
                            `).join('')}
                          </div>
                        </div>
                      ` : ''}
                      <div class="grid-2">
                        <div class="form-group">
                          <label class="form-label" for="chk-obs">Observações Técnicas</label>
                          <input id="chk-obs" class="form-control" type="text" value="${escapeHtml(obsVal)}" placeholder="Notas de bancada" />
                        </div>
                        <div class="form-group">
                          <label class="form-label" for="chk-photo-antes">Foto Antes (WebP comprimida)</label>
                          <input id="chk-photo-antes" class="form-control" type="file" accept="image/*" capture="environment" />
                        </div>
                      </div>
                      ${pendingPhotos.length > 0 ? `
                        <div class="photo-strip">
                          ${pendingPhotos.map((ph, idx) => `
                            <div class="photo-thumb" style="position:relative;">
                              <img src="${ph.content_base64}" alt="Foto Antes ${idx + 1}" />
                              <span class="photo-thumb-tag">ANTES #${idx + 1}</span>
                              <button type="button" class="btn btn-sm btn-icon btn-danger" data-del-pending-photo="${idx}" aria-label="Remover foto" style="position:absolute; top:3px; right:3px; width:22px; min-height:22px; padding:0;">
                                <span class="icon" style="width:12px; height:12px;">${icon('close')}</span>
                              </button>
                            </div>
                          `).join('')}
                        </div>
                      ` : ''}
                      <div class="module-actions">
                        <label class="chip-btn ${coletaEntrega ? 'is-active' : ''}">
                          <input type="checkbox" id="chk-coleta" ${coletaEntrega ? 'checked' : ''} style="display:none;" /> Coleta/Entrega
                        </label>
                        ${coletaEntrega ? `<input id="chk-taxa-deliv" class="form-control mono" style="width:120px;" type="text" inputmode="decimal" data-mask="money" placeholder="Taxa 0,00" value="${escapeHtml(fmtInp(taxaEntrega))}" />` : ''}
                      </div>
                    </div>
                  </div>
                ` : ''}

                <div class="card card-pad" style="background:var(--bg-elevated); display:flex; flex-direction:column; gap:10px;">
                  <div class="module-actions" style="justify-content:space-between;">
                    <div class="segmented">
                      <button type="button" class="segmented-btn ${payMode === 'RETIRADA' ? 'is-active' : ''}" data-pay-mode="RETIRADA">Na Retirada</button>
                      <button type="button" class="segmented-btn ${payMode === 'SINAL' ? 'is-active' : ''}" data-pay-mode="SINAL">Sinal</button>
                      <button type="button" class="segmented-btn ${payMode === 'QUITADO' ? 'is-active' : ''}" data-pay-mode="QUITADO">Quitado</button>
                    </div>
                    <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                      <select id="chk-disc-type" class="form-select" style="width:86px; min-height:32px; padding:4px 8px;">
                        <option value="VALOR" ${discType === 'VALOR' ? 'selected' : ''}>R$</option>
                        <option value="PERCENTUAL" ${discType === 'PERCENTUAL' ? 'selected' : ''}>%</option>
                      </select>
                      <input id="chk-disc-val" class="form-control mono" style="width:88px; min-height:32px;" ${discType === 'PERCENTUAL' ? `type="number" step="0.1" min="0" max="100" placeholder="%" value="${discVal}"` : `type="text" inputmode="decimal" data-mask="money" placeholder="0,00" value="${escapeHtml(fmtInp(discVal))}"`} />
                      <button type="button" class="chip-btn ${discType === 'PERCENTUAL' && Number(discVal) === 10 && !courtesy ? 'is-active' : ''}" id="chk-disc10-btn">10% PIX/Dinheiro</button>
                      <button type="button" class="chip-btn ${courtesy ? 'is-active' : ''}" id="chk-courtesy-btn">Cortesia</button>
                    </div>
                  </div>

                  ${payMode !== 'RETIRADA' ? `
                    <div style="display:flex; flex-direction:column; gap:8px;">
                      ${payMode === 'SINAL' ? `<div class="module-actions"><label class="form-label" style="margin:0;">Valor do Sinal (R$):</label><input id="chk-pay-val" class="form-control mono" style="width:130px;" type="text" inputmode="decimal" data-mask="money" value="${escapeHtml(fmtInp(payValue))}" placeholder="0,00" /></div>` : ''}
                      <div id="chk-pay-widget-mount"></div>
                    </div>
                  ` : ''}

                  <div class="list-card-top">
                    <div class="module-actions">
                      <label class="chip-btn ${sendBench ? 'is-active' : ''}">
                        <input type="checkbox" id="chk-send-bench" ${sendBench ? 'checked' : ''} style="display:none;" /> Enviar direto para Produção
                      </label>
                      <label class="chip-btn ${printOnSave ? 'is-active' : ''}">
                        <input type="checkbox" id="chk-print-save" ${printOnSave ? 'checked' : ''} style="display:none;" /> Imprimir ao salvar
                      </label>
                      ${!avulso ? `<label class="chip-btn ${shareWppImg ? 'is-active' : ''}"><input type="checkbox" id="chk-share-wpp" ${shareWppImg ? 'checked' : ''} style="display:none;" /> Comprovante WPP</label>` : ''}
                    </div>
                    <div class="mono">
                      Total: <strong id="chk-total-val">${formatMoney(total)}</strong> | Saldo: <strong id="chk-saldo-val"></strong>
                    </div>
                  </div>
                </div>
              `}
            </div>
          `;

          if (global.CTI_DOM) global.CTI_DOM.morphHtml(mount, html);
          else mount.innerHTML = html;

          ensureSpotlightsMounted();
          bindEventsOnce();
          updateTotalsDom();
          renderPayWidget();
        }

        function bindEventsOnce() {
          if (mount.dataset.chkBound === '1') return;
          mount.dataset.chkBound = '1';
          const pickClientByName = (picked) => {
            selectedClient = picked;
            nomeVal = picked.nome || '';
            phoneVal = global.CTI_FMT ? global.CTI_FMT.maskPhoneBr(picked.telefone_formatado || picked.telefone_e164 || '') : (picked.telefone_formatado || picked.telefone_e164 || '');
            render();
            lookupPhone(phoneVal);
          };
          mount._onPickClientByName = pickClientByName;
          global.CTI_CLIENT_NAME_SUGGEST?.bindBlurClose(mount);

          mount.addEventListener('click', async (ev) => {
            const modeBtn = ev.target.closest('[data-chk-mode]');
            if (modeBtn) { mode = modeBtn.getAttribute('data-chk-mode'); render(); return; }
            const domBtn = ev.target.closest('[data-chk-dom]');
            if (domBtn) {
              const nextDom = domBtn.getAttribute('data-chk-dom');
              if (nextDom && nextDom !== dominio) {
                dominio = nextDom;
                selectedLocais = [];
                selectedLentes = [];
                await loadDomainAssets(dominio);
                itemSpotCtrl?.setItems(catalogItems);
                matSpotCtrl?.setItems((matAttrs.attributes || []).map((a) => ({ value: a.valor, label: a.valor })));
                render();
              }
              return;
            }
            if (ev.target.closest('#chk-disc10-btn')) { const isTen = discType === 'PERCENTUAL' && Number(discVal) === 10 && !courtesy; discType = isTen ? 'VALOR' : 'PERCENTUAL'; discVal = isTen ? 0 : 10; courtesy = false; render(); return; }
            if (ev.target.closest('#chk-unlock-client')) { selectedClient = null; lastFrame = null; warranties = []; phoneVal = ''; nomeVal = ''; render(); setTimeout(() => mount.querySelector('#chk-client-phone')?.focus(), 20); return; }
            if (ev.target.closest('#chk-use-last-frame') && lastFrame) { marcaVal = lastFrame.marca_modelo || ''; materialVal = lastFrame.material_peca || ''; medidaVal = lastFrame.medida || ''; if (mode === 'EXPRESS') mode = 'COMPLETO'; render(); Toast.show('Armação anterior aplicada.', 'ok', 2000); return; }
            if (ev.target.closest('#btn-add-batch-row')) { batchRows.push({ descricao: '', item_id: null, quantidade: 1, valor_unitario: 0 }); render(); return; }
            if (ev.target.closest('#btn-inline-catalog')) { openQuickNewItem(); return; }
            const delCart = ev.target.closest('[data-cart-del]');
            if (delCart) { cart.splice(Number(delCart.getAttribute('data-cart-del')), 1); render(); return; }
            const delPhoto = ev.target.closest('[data-del-pending-photo]');
            if (delPhoto) { pendingPhotos.splice(Number(delPhoto.getAttribute('data-del-pending-photo')), 1); render(); return; }
            const locChip = ev.target.closest('[data-loc-chip]');
            if (locChip) {
              const v = locChip.getAttribute('data-loc-chip');
              selectedLocais = selectedLocais.includes(v) ? selectedLocais.filter((x) => x !== v) : [...selectedLocais, v];
              render();
              return;
            }
            const lenChip = ev.target.closest('[data-len-chip]');
            if (lenChip) {
              const v = lenChip.getAttribute('data-len-chip');
              selectedLentes = selectedLentes.includes(v) ? selectedLentes.filter((x) => x !== v) : [...selectedLentes, v];
              render();
              return;
            }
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
            else if (t.id === 'chk-client-phone') { phoneVal = t.value; const d = phoneVal.replace(/\D/g, ''); if (selectedClient && String(selectedClient.telefone_e164 || '').replace(/\D/g, '').slice(-Math.min(11, d.length)) !== d.slice(-Math.min(11, d.length))) { selectedClient = null; lastFrame = null; warranties = []; const nomeEl = mount.querySelector('#chk-client-nome'); if (nomeEl) { nomeEl.readOnly = false; nomeEl.style.background = ''; } } if (d.length >= 10) lookupPhone(phoneVal); }
            else if (t.id === 'chk-client-nome') {
              if (!selectedClient && !avulso) {
                nomeVal = t.value;
                global.CTI_CLIENT_NAME_SUGGEST?.searchByName(t, nomeVal, pickClientByName);
              } else if (avulso) {
                nomeVal = t.value;
              }
            }
            else if (t.hasAttribute('data-cart-qty')) { cart[Number(t.getAttribute('data-cart-qty'))].quantidade = Math.max(1, Number(t.value || 1)); updateTotalsDom(); renderPayWidget(); }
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
            else if (t.id === 'chk-share-wpp') { shareWppImg = t.checked; render(); }
            else if (t.id === 'chk-photo-antes') {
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
            if (ev.target && ev.target.id === 'chk-client-phone') lookupPhone(phoneVal);
          });
        }

        win.querySelector('[data-chk-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', async () => {
          saveBtn.disabled = true;
          try {
            if (mode === 'LOTE') {
              const validRows = batchRows.filter((r) => r.descricao.trim() && Number(r.valor_unitario) >= 0);
              if (validRows.length === 0) { Toast.show('Informe ao menos um item no Lote Rápido.', 'danger'); saveBtn.disabled = false; return; }
              const meio = mount.querySelector('#chk-batch-pay')?.value || 'PIX';
              const res = await global.CTI_API.post('/api/os/batch', { dominio, meio_pagamento: meio, rows: validRows }, { idempotencyKey: idemKey });
              ctrl.markClean();
              ctrl.close();
              Toast.show(`${res.count} OS(s) lançadas em lote.`, 'ok');
              if (initialOpts.onCreated) initialOpts.onCreated(res.orders?.[0]);
              return;
            }

            const paidVal = getPaidNow(calcTotals().total);
            const pagamentos = paidVal > 0
              ? (global.CTI_PAYMENT_WIDGET && payWidgetState ? global.CTI_PAYMENT_WIDGET.buildPayload(payWidgetState, paidVal) : [])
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

            for (const ph of pendingPhotos) {
              await global.CTI_API.post(`/api/os/${res.order.id}/fotos`, ph);
            }

            ctrl.markClean();
            ctrl.close();
            Toast.show(`${res.order.codigo_os} criada com sucesso.`, 'ok');
            if (res.stockAlerts && res.stockAlerts.length > 0) {
              Toast.show(`Alerta de Estoque: ${res.stockAlerts.map((a) => `${a.nome} (${a.estoque_atual})`).join(', ')}`, 'danger', 4800);
            }
            if (printOnSave) global.CTI_PRINTER.printOrderById(res.order.id);
            if (shareWppImg && !avulso && res.order?.id) {
              global.CTI_RECEIPT_IMAGE?.openReceiptShareModal(res.order.id, { order: res.order });
            }
            if (initialOpts.onCreated) initialOpts.onCreated(res.order);
          } catch (err) {
            idemKey = global.CTI_API.newIdempotencyKey('os-create');
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
          }
        });
        render();
        if (selectedClient && phoneVal) lookupPhone(phoneVal);
      }
    });
  }
  global.CTI_MODAL_CHECKIN = { open };
})(window);
