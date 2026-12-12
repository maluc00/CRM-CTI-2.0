(function attachOsCheckinModal(global) {
  'use strict';

  function formatMoney(v) {
    return `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  async function open(initialOpts = {}) {
    const { ModalManager, escapeHtml, Toast, ActionDialog } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const { state } = global.CTI_STATE;
    const idemKey = global.CTI_API.newIdempotencyKey('os-create');

    const defaultDom = state.settings?.operation_mode === 'CUTLERY_ONLY' ? 'CUTELARIA' : 'OPTICA';
    let mode = initialOpts.mode || 'EXPRESS';
    let dominio = initialOpts.dominio || defaultDom;
    let selectedClient = initialOpts.client || null;
    let cart = [];
    let batchRows = [{ descricao: '', item_id: null, quantidade: 1, valor_unitario: 0 }];
    let pendingPhotos = [];
    let selectedLocais = [];
    let selectedLentes = [];

    const [catData, matAttrs, locAttrs, lenAttrs, nextCodeRes] = await Promise.all([
      global.CTI_API.get(`/api/catalog/lookup?dominio=${encodeURIComponent(dominio)}&limit=30`),
      global.CTI_API.get(`/api/catalog/attributes?categoria=MATERIAL&dominio=${encodeURIComponent(dominio)}`),
      global.CTI_API.get(`/api/catalog/attributes?categoria=LOCAL_AVARIA&dominio=${encodeURIComponent(dominio)}`),
      global.CTI_API.get('/api/catalog/attributes?categoria=ESTADO_LENTE&dominio=OPTICA'),
      global.CTI_API.get('/api/os/next-code')
    ]);

    const catalogItems = [
      ...(catData.itens || []).map((i) => ({ value: `I:${i.id}`, label: `${i.abreviacao_balcao} - ${i.nome_tecnico}`, meta: formatMoney(i.preco_venda), raw: i, kind: 'ITEM' })),
      ...(catData.combos || []).map((c) => ({ value: `C:${c.id}`, label: `[Combo] ${c.nome}`, meta: formatMoney(c.preco_combo), raw: c, kind: 'COMBO' }))
    ];

    ModalManager.open({
      size: 'lg',
      title: `Nova Ordem de Servico (${nextCodeRes.codigo_os || 'Nova'})`,
      subtitle: 'Entrada rapida de balcao com Spotlight e revelacao progressiva',
      guardDirty: true,
      bodyHtml: `<div id="checkin-mount"></div>`,
      footerHtml: `
        <button type="button" class="btn" data-chk-cancel>Cancelar</button>
        <button type="button" class="btn btn-accent" data-chk-save>Salvar Ordem de Servico</button>
      `,
      onMount: (win, ctrl) => {
        const mount = win.querySelector('#checkin-mount');
        const saveBtn = win.querySelector('[data-chk-save]');
        let avulso = false;
        let payMode = 'RETIRADA';
        let payMethod = 'PIX';
        let payValue = 0;
        let cashGiven = 0;
        let discType = 'VALOR';
        let discVal = 0;
        let courtesy = false;
        let sendBench = true;
        let printOnSave = Boolean(state.settings?.printer_config?.auto_print_os);
        let isOrcamento = false;
        let phoneVal = selectedClient?.telefone_formatado || selectedClient?.telefone_e164 || '';
        let nomeVal = selectedClient?.nome || '';
        let marcaVal = '';
        let materialVal = '';
        let medidaVal = '';
        let localizadorVal = '';
        let tipoLenteVal = 'N/A';
        let slaVal = 'PADRAO';
        let coletaEntrega = false;
        let taxaEntrega = 0;
        let obsVal = '';
        let warranties = [];

        function calcTotals() {
          const sub = cart.reduce((acc, it) => acc + Number(it.valor_unitario) * Number(it.quantidade), 0);
          const d = discType === 'PERCENTUAL' ? sub * (Math.min(100, Math.max(0, discVal)) / 100) : Math.min(sub, Math.max(0, discVal));
          const deliv = coletaEntrega ? Number(taxaEntrega || 0) : 0;
          const total = courtesy ? 0 : Math.max(0, sub - d) + deliv;
          return { sub, total };
        }

        function updateTotalsDom() {
          const { total } = calcTotals();
          const totalEl = mount.querySelector('#chk-total-val');
          if (totalEl) totalEl.textContent = formatMoney(total);
          const paidNow = payMode === 'QUITADO' ? total : (payMode === 'SINAL' ? Math.min(total, Number(payValue || 0)) : 0);
          const saldoEl = mount.querySelector('#chk-saldo-val');
          if (saldoEl) saldoEl.textContent = formatMoney(Math.max(0, total - paidNow));
          const trocoEl = mount.querySelector('#chk-troco-val');
          if (trocoEl) trocoEl.textContent = formatMoney(Math.max(0, Number(cashGiven || 0) - paidNow));
        }

        function renderCartHtml() {
          if (cart.length === 0) return '<p class="form-hint">Use o Spotlight acima para adicionar servicos ou produtos.</p>';
          return cart.map((c, idx) => `
            <div class="cart-line">
              <div class="cart-line-meta">
                <strong>${escapeHtml(c.descricao)}</strong>
                <div class="form-hint mono">${formatMoney(c.valor_unitario)} cada</div>
              </div>
              <div class="cart-line-controls">
                <input type="number" class="form-control mono" style="width:74px;" min="1" step="1" value="${c.quantidade}" data-cart-qty="${idx}" />
                <span class="mono"><strong>${formatMoney(c.valor_unitario * c.quantidade)}</strong></span>
                <button type="button" class="btn btn-sm btn-ghost" data-cart-del="${idx}">x</button>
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
            if (res.client) {
              selectedClient = res.client;
              nomeVal = res.client.nome;
              const nomeInput = mount.querySelector('#chk-client-nome');
              if (nomeInput) nomeInput.value = nomeVal;
            }
            const warnBox = mount.querySelector('#chk-warranty-box');
            if (warnBox) {
              if (warranties.length > 0) {
                warnBox.classList.remove('hidden');
                warnBox.innerHTML = `<span>Garantia ativa: ${escapeHtml(warranties[0].codigo_os)} (${escapeHtml(warranties[0].marca_modelo || 'servico recente')})</span>`;
              } else {
                warnBox.classList.add('hidden');
              }
            }
          } catch (_err) {}
        }

        async function openQuickNewItem() {
          const nome = await ActionDialog.prompt({ title: 'Novo Item Rapido', label: 'Nome do servico ou produto', minLength: 2, confirmLabel: 'Proximo' });
          if (!nome) return;
          const precoStr = await ActionDialog.prompt({ title: 'Preco de Venda', label: `Valor para "${nome}" (ex: 45.00)`, confirmLabel: 'Criar e Adicionar' });
          if (precoStr === null) return;
          const preco = Number(String(precoStr).replace(',', '.')) || 0;
          try {
            const res = await global.CTI_API.post('/api/catalog/quick-item', {
              nome_tecnico: nome,
              abreviacao_balcao: nome.slice(0, 28),
              preco_venda: preco,
              dominio
            });
            const item = res.item;
            catalogItems.unshift({ value: `I:${item.id}`, label: `${item.abreviacao_balcao} - ${item.nome_tecnico}`, meta: formatMoney(item.preco_venda), raw: item, kind: 'ITEM' });
            cart.push({ item_id: item.id, combo_id: null, tipo: item.tipo, dominio: item.dominio, descricao: item.nome_tecnico, quantidade: 1, valor_unitario: item.preco_venda });
            render();
            Toast.show('Item adicionado ao catalogo e na OS.', 'ok');
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        }

        function render() {
          const isHybrid = state.settings?.operation_mode === 'HYBRID';
          const { total } = calcTotals();

          mount.innerHTML = `
            <div style="display:flex; flex-direction:column; gap:14px;">
              <div class="module-actions" style="justify-content:space-between;">
                <div class="segmented">
                  <button type="button" class="segmented-btn ${mode === 'EXPRESS' ? 'is-active' : ''}" data-chk-mode="EXPRESS">Express</button>
                  <button type="button" class="segmented-btn ${mode === 'COMPLETO' ? 'is-active' : ''}" data-chk-mode="COMPLETO">Completo</button>
                  <button type="button" class="segmented-btn ${mode === 'LOTE' ? 'is-active' : ''}" data-chk-mode="LOTE">Lote Rapido</button>
                </div>
                ${isHybrid ? `
                  <div class="segmented">
                    <button type="button" class="segmented-btn ${dominio === 'OPTICA' ? 'is-active' : ''}" data-chk-dom="OPTICA">Optica</button>
                    <button type="button" class="segmented-btn ${dominio === 'CUTELARIA' ? 'is-active' : ''}" data-chk-dom="CUTELARIA">Cutelaria</button>
                  </div>
                ` : ''}
              </div>

              ${mode === 'LOTE' ? `
                <p class="form-hint">Planilha express para entradas rapidas ja quitadas/entregues no balcao.</p>
                <div class="cart-list" id="chk-batch-list">
                  ${batchRows.map((r, i) => `
                    <div class="cart-line">
                      <input type="text" class="form-control" placeholder="Servico / peca" value="${escapeHtml(r.descricao)}" data-batch-desc="${i}" />
                      <input type="number" class="form-control mono" style="width:76px;" min="1" value="${r.quantidade}" data-batch-qty="${i}" />
                      <input type="number" class="form-control mono" style="width:96px;" step="0.01" min="0" value="${r.valor_unitario}" data-batch-val="${i}" />
                    </div>
                  `).join('')}
                </div>
                <div class="module-actions" style="justify-content:space-between;">
                  <button type="button" class="btn btn-sm" id="btn-add-batch-row">+ Linha</button>
                  <div class="form-group" style="width:180px;">
                    <select id="chk-batch-pay" class="form-select">
                      <option value="PIX">PIX</option>
                      <option value="ESPECIE">Especie</option>
                      <option value="CARTAO_DEBITO">Debito</option>
                      <option value="CARTAO_CREDITO">Credito</option>
                    </select>
                  </div>
                </div>
              ` : `
                <div class="grid-2">
                  <div class="form-group">
                    <label class="form-label" for="chk-client-phone">WhatsApp / Telefone</label>
                    <input id="chk-client-phone" class="form-control mono" type="text" placeholder="(11) 99999-9999" value="${escapeHtml(phoneVal)}" ${avulso ? 'disabled' : ''} data-autofocus />
                  </div>
                  <div class="form-group">
                    <label class="form-label" for="chk-client-nome">Nome do Cliente</label>
                    <input id="chk-client-nome" class="form-control" type="text" placeholder="Nome completo" value="${escapeHtml(nomeVal)}" ${avulso ? 'disabled' : ''} />
                  </div>
                </div>

                <div class="module-actions" style="justify-content:space-between;">
                  <label class="chip-btn ${avulso ? 'is-active' : ''}" style="display:inline-flex; align-items:center; gap:6px;">
                    <input type="checkbox" id="chk-avulso" ${avulso ? 'checked' : ''} style="display:none;" />
                    <span>Atendimento Avulso (sem cadastro)</span>
                  </label>
                  <div id="chk-warranty-box" class="warranty-alert-box ${warranties.length > 0 ? '' : 'hidden'}"></div>
                </div>

                <div class="form-group">
                  <div class="list-card-top">
                    <label class="form-label">Adicionar Servico, Produto ou Combo (Spotlight)</label>
                    <button type="button" class="btn btn-sm btn-ghost" id="btn-inline-catalog">+ Novo Item</button>
                  </div>
                  <div id="chk-item-spotlight"></div>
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
                          <label class="form-label">Material da Peca (Auto-aprendizado)</label>
                          <div id="chk-material-spot"></div>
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
                              <option value="N/A" ${tipoLenteVal === 'N/A' ? 'selected' : ''}>Nao se aplica</option>
                              <option value="MULTIFOCAL" ${tipoLenteVal === 'MULTIFOCAL' ? 'selected' : ''}>Multifocal</option>
                              <option value="VISAO_SIMPLES" ${tipoLenteVal === 'VISAO_SIMPLES' ? 'selected' : ''}>Visao Simples</option>
                              <option value="SOLAR" ${tipoLenteVal === 'SOLAR' ? 'selected' : ''}>Solar</option>
                              <option value="SEM_LENTE" ${tipoLenteVal === 'SEM_LENTE' ? 'selected' : ''}>Sem Lente</option>
                            </select>
                          </div>
                          <div class="form-group">
                            <label class="form-label" for="chk-sla">Prazo / SLA</label>
                            <select id="chk-sla" class="form-select">
                              <option value="PADRAO" ${slaVal === 'PADRAO' ? 'selected' : ''}>Padrao</option>
                              <option value="URGENTE" ${slaVal === 'URGENTE' ? 'selected' : ''}>Urgente</option>
                              <option value="AGENDADO" ${slaVal === 'AGENDADO' ? 'selected' : ''}>Agendado</option>
                            </select>
                          </div>
                        </div>
                        <div class="form-group">
                          <label class="form-label">Estado das Lentes (Resguardo tecnico)</label>
                          <div class="chip-grid">
                            ${(lenAttrs.attributes || []).map((a) => `
                              <button type="button" class="chip-btn ${selectedLentes.includes(a.valor) ? 'is-active' : ''}" data-len-chip="${escapeHtml(a.valor)}">${escapeHtml(a.valor)}</button>
                            `).join('')}
                          </div>
                        </div>
                      ` : ''}
                      <div class="grid-2">
                        <div class="form-group">
                          <label class="form-label" for="chk-obs">Observacoes Tecnicas</label>
                          <input id="chk-obs" class="form-control" type="text" value="${escapeHtml(obsVal)}" placeholder="Notas de bancada" />
                        </div>
                        <div class="form-group">
                          <label class="form-label" for="chk-photo-antes">Foto Antes (WebP comprimida)</label>
                          <input id="chk-photo-antes" class="form-control" type="file" accept="image/*" capture="environment" />
                        </div>
                      </div>
                      <div class="module-actions">
                        <label class="chip-btn ${coletaEntrega ? 'is-active' : ''}">
                          <input type="checkbox" id="chk-coleta" ${coletaEntrega ? 'checked' : ''} style="display:none;" /> Coleta/Entrega
                        </label>
                        ${coletaEntrega ? `<input id="chk-taxa-deliv" class="form-control mono" style="width:120px;" type="number" step="0.01" placeholder="Taxa R$" value="${taxaEntrega}" />` : ''}
                        <label class="chip-btn ${isOrcamento ? 'is-active' : ''}">
                          <input type="checkbox" id="chk-orcamento" ${isOrcamento ? 'checked' : ''} style="display:none;" /> Salvar como Orcamento
                        </label>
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
                    <div style="display:flex; gap:6px; align-items:center;">
                      <select id="chk-disc-type" class="form-select" style="width:86px; min-height:32px; padding:4px 8px;">
                        <option value="VALOR" ${discType === 'VALOR' ? 'selected' : ''}>R$</option>
                        <option value="PERCENTUAL" ${discType === 'PERCENTUAL' ? 'selected' : ''}>%</option>
                      </select>
                      <input id="chk-disc-val" class="form-control mono" style="width:88px; min-height:32px;" type="number" step="0.01" min="0" value="${discVal}" placeholder="Desc." />
                      <button type="button" class="chip-btn ${courtesy ? 'is-active' : ''}" id="chk-courtesy-btn">Cortesia</button>
                    </div>
                  </div>

                  ${payMode !== 'RETIRADA' && !isOrcamento ? `
                    <div class="module-actions">
                      <select id="chk-pay-method" class="form-select" style="width:160px;">
                        <option value="PIX" ${payMethod === 'PIX' ? 'selected' : ''}>PIX</option>
                        <option value="ESPECIE" ${payMethod === 'ESPECIE' ? 'selected' : ''}>Especie</option>
                        <option value="CARTAO_DEBITO" ${payMethod === 'CARTAO_DEBITO' ? 'selected' : ''}>Cartao Debito</option>
                        <option value="CARTAO_CREDITO" ${payMethod === 'CARTAO_CREDITO' ? 'selected' : ''}>Cartao Credito</option>
                      </select>
                      ${payMode === 'SINAL' ? `<input id="chk-pay-val" class="form-control mono" style="width:120px;" type="number" step="0.01" min="0" value="${payValue}" placeholder="Valor Sinal" />` : ''}
                      ${payMethod === 'ESPECIE' ? `<input id="chk-cash-given" class="form-control mono" style="width:130px;" type="number" step="0.01" min="0" value="${cashGiven}" placeholder="Recebido R$" /><span>Troco: <strong id="chk-troco-val" class="mono">R$ 0,00</strong></span>` : ''}
                    </div>
                  ` : ''}

                  <div class="list-card-top">
                    <div class="module-actions">
                      <label class="chip-btn ${sendBench ? 'is-active' : ''}">
                        <input type="checkbox" id="chk-send-bench" ${sendBench ? 'checked' : ''} style="display:none;" /> Enviar direto para Bancada
                      </label>
                      <label class="chip-btn ${printOnSave ? 'is-active' : ''}">
                        <input type="checkbox" id="chk-print-save" ${printOnSave ? 'checked' : ''} style="display:none;" /> Imprimir ao salvar
                      </label>
                    </div>
                    <div class="mono">
                      Total: <strong id="chk-total-val">${formatMoney(total)}</strong> | Saldo: <strong id="chk-saldo-val"></strong>
                    </div>
                  </div>
                </div>
              `}
            </div>
          `;

          bindEvents();
          updateTotalsDom();
        }

        function bindEvents() {
          for (const b of mount.querySelectorAll('[data-chk-mode]')) {
            b.addEventListener('click', () => { mode = b.getAttribute('data-chk-mode'); render(); });
          }
          for (const b of mount.querySelectorAll('[data-chk-dom]')) {
            b.addEventListener('click', () => { dominio = b.getAttribute('data-chk-dom'); render(); });
          }

          if (mode === 'LOTE') {
            mount.querySelector('#btn-add-batch-row')?.addEventListener('click', () => {
              batchRows.push({ descricao: '', item_id: null, quantidade: 1, valor_unitario: 0 });
              render();
            });
            for (const el of mount.querySelectorAll('[data-batch-desc]')) {
              el.addEventListener('input', () => { batchRows[Number(el.getAttribute('data-batch-desc'))].descricao = el.value; });
            }
            for (const el of mount.querySelectorAll('[data-batch-qty]')) {
              el.addEventListener('input', () => { batchRows[Number(el.getAttribute('data-batch-qty'))].quantidade = Number(el.value || 1); });
            }
            for (const el of mount.querySelectorAll('[data-batch-val]')) {
              el.addEventListener('input', () => { batchRows[Number(el.getAttribute('data-batch-val'))].valor_unitario = Number(el.value || 0); });
            }
            return;
          }

          const phoneInput = mount.querySelector('#chk-client-phone');
          const nomeInput = mount.querySelector('#chk-client-nome');
          phoneInput?.addEventListener('input', () => { phoneVal = phoneInput.value; if (phoneVal.replace(/\D/g, '').length >= 10) lookupPhone(phoneVal); });
          phoneInput?.addEventListener('blur', () => lookupPhone(phoneVal));
          nomeInput?.addEventListener('input', () => { nomeVal = nomeInput.value; });
          mount.querySelector('#chk-avulso')?.addEventListener('change', (ev) => { avulso = ev.target.checked; render(); });

          mount.querySelector('#btn-inline-catalog')?.addEventListener('click', openQuickNewItem);

          const spotEl = mount.querySelector('#chk-item-spotlight');
          if (spotEl) {
            global.CTI_SPOTLIGHT.createSpotlightSelect(spotEl, {
              items: catalogItems,
              placeholder: 'Buscar servico, produto ou combo...',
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
                render();
              }
            });
          }

          for (const el of mount.querySelectorAll('[data-cart-qty]')) {
            el.addEventListener('input', () => {
              cart[Number(el.getAttribute('data-cart-qty'))].quantidade = Math.max(1, Number(el.value || 1));
              updateTotalsDom();
            });
          }
          for (const el of mount.querySelectorAll('[data-cart-del]')) {
            el.addEventListener('click', () => {
              cart.splice(Number(el.getAttribute('data-cart-del')), 1);
              render();
            });
          }

          const matEl = mount.querySelector('#chk-material-spot');
          if (matEl) {
            const matSel = global.CTI_SPOTLIGHT.createSpotlightSelect(matEl, {
              items: (matAttrs.attributes || []).map((a) => ({ value: a.valor, label: a.valor })),
              placeholder: 'Ex: Titanio, Acetato...',
              allowCreate: true,
              onSelect: (p) => { materialVal = p.value; },
              onCreate: async (term) => {
                await global.CTI_API.post('/api/catalog/attributes', { categoria: 'MATERIAL', dominio, valor: term });
                materialVal = term;
                return { value: term, label: term };
              }
            });
            matSel.getInput().value = materialVal;
            matSel.getInput().addEventListener('input', () => { materialVal = matSel.getInput().value; });
          }

          mount.querySelector('#chk-marca')?.addEventListener('input', (e) => { marcaVal = e.target.value; });
          mount.querySelector('#chk-medida')?.addEventListener('input', (e) => { medidaVal = e.target.value; });
          mount.querySelector('#chk-localizador')?.addEventListener('input', (e) => { localizadorVal = e.target.value; });
          mount.querySelector('#chk-tipo-lente')?.addEventListener('change', (e) => { tipoLenteVal = e.target.value; });
          mount.querySelector('#chk-sla')?.addEventListener('change', (e) => { slaVal = e.target.value; });
          mount.querySelector('#chk-obs')?.addEventListener('input', (e) => { obsVal = e.target.value; });
          mount.querySelector('#chk-coleta')?.addEventListener('change', (e) => { coletaEntrega = e.target.checked; render(); });
          mount.querySelector('#chk-taxa-deliv')?.addEventListener('input', (e) => { taxaEntrega = Number(e.target.value || 0); updateTotalsDom(); });
          mount.querySelector('#chk-orcamento')?.addEventListener('change', (e) => { isOrcamento = e.target.checked; render(); });

          for (const b of mount.querySelectorAll('[data-loc-chip]')) {
            b.addEventListener('click', () => {
              const v = b.getAttribute('data-loc-chip');
              selectedLocais = selectedLocais.includes(v) ? selectedLocais.filter((x) => x !== v) : [...selectedLocais, v];
              render();
            });
          }
          for (const b of mount.querySelectorAll('[data-len-chip]')) {
            b.addEventListener('click', () => {
              const v = b.getAttribute('data-len-chip');
              selectedLentes = selectedLentes.includes(v) ? selectedLentes.filter((x) => x !== v) : [...selectedLentes, v];
              render();
            });
          }

          mount.querySelector('#chk-photo-antes')?.addEventListener('change', async (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            try {
              const b64 = await global.CTI_WEBP.compressFileToWebP(file);
              pendingPhotos.push({ momento: 'ANTES', content_base64: b64 });
              Toast.show('Foto WebP pronta para gravar com a OS.', 'ok', 2200);
            } catch (err) {
              Toast.show(err.message, 'danger');
            }
          });

          for (const b of mount.querySelectorAll('[data-pay-mode]')) {
            b.addEventListener('click', () => { payMode = b.getAttribute('data-pay-mode'); render(); });
          }
          mount.querySelector('#chk-disc-type')?.addEventListener('change', (e) => { discType = e.target.value; updateTotalsDom(); });
          mount.querySelector('#chk-disc-val')?.addEventListener('input', (e) => { discVal = Number(e.target.value || 0); updateTotalsDom(); });
          mount.querySelector('#chk-courtesy-btn')?.addEventListener('click', () => { courtesy = !courtesy; render(); });
          mount.querySelector('#chk-pay-method')?.addEventListener('change', (e) => { payMethod = e.target.value; render(); });
          mount.querySelector('#chk-pay-val')?.addEventListener('input', (e) => { payValue = Number(e.target.value || 0); updateTotalsDom(); });
          mount.querySelector('#chk-cash-given')?.addEventListener('input', (e) => { cashGiven = Number(e.target.value || 0); updateTotalsDom(); });
          mount.querySelector('#chk-send-bench')?.addEventListener('change', (e) => { sendBench = e.target.checked; render(); });
          mount.querySelector('#chk-print-save')?.addEventListener('change', (e) => { printOnSave = e.target.checked; render(); });
        }

        win.querySelector('[data-chk-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', async () => {
          saveBtn.disabled = true;
          try {
            if (mode === 'LOTE') {
              const validRows = batchRows.filter((r) => r.descricao.trim() && Number(r.valor_unitario) >= 0);
              const meio = mount.querySelector('#chk-batch-pay')?.value || 'PIX';
              const res = await global.CTI_API.post('/api/os/batch', { dominio, meio_pagamento: meio, rows: validRows }, { idempotencyKey: idemKey });
              ctrl.markClean();
              ctrl.close();
              Toast.show(`${res.count} OS(s) lancadas em lote.`, 'ok');
              if (initialOpts.onCreated) initialOpts.onCreated(res.orders?.[0]);
              return;
            }

            const { total } = calcTotals();
            const paidVal = payMode === 'QUITADO' ? total : (payMode === 'SINAL' ? Math.min(total, Number(payValue || 0)) : 0);
            const pagamentos = paidVal > 0 && !isOrcamento
              ? [{ meio_pagamento: payMethod, valor: paidVal, valor_recebido: payMethod === 'ESPECIE' ? cashGiven : undefined }]
              : [];

            const res = await global.CTI_API.post('/api/os', {
              avulso,
              cliente_id: !avulso && selectedClient ? selectedClient.id : undefined,
              cliente_telefone: avulso ? undefined : phoneVal,
              cliente_nome: avulso ? undefined : nomeVal,
              dominio,
              modo_abertura: mode,
              eh_orcamento: isOrcamento,
              enviar_direto_bancada: sendBench,
              marca_modelo: marcaVal,
              material_peca: materialVal,
              medida_aro_ponte_haste: medidaVal,
              localizador_fisico: localizadorVal,
              locais_avaria: selectedLocais,
              tipo_lente: tipoLenteVal,
              estado_lentes: selectedLentes,
              prioridade_sla: slaVal,
              coleta_entrega: coletaEntrega,
              taxa_entrega: taxaEntrega,
              observacoes: obsVal,
              desconto_tipo: discType,
              desconto_valor: discVal,
              eh_cortesia: courtesy,
              itens: cart,
              pagamentos
            }, { idempotencyKey: idemKey });

            for (const ph of pendingPhotos) {
              await global.CTI_API.post(`/api/os/${res.order.id}/fotos`, ph);
            }

            ctrl.markClean();
            ctrl.close();
            Toast.show(`${res.order.codigo_os} criada com sucesso.`, 'ok');
            if (res.stockAlerts && res.stockAlerts.length > 0) {
              Toast.show(`Alerta BOM: ${res.stockAlerts.map((a) => `${a.nome} (${a.estoque_atual})`).join(', ')}`, 'danger', 4800);
            }
            if (printOnSave) global.CTI_PRINTER.printOrderById(res.order.id);
            if (initialOpts.onCreated) initialOpts.onCreated(res.order);
          } catch (err) {
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
          }
        });

        render();
      }
    });
  }

  global.CTI_MODAL_CHECKIN = { open };
})(window);
