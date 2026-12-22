(function attachCatalogOpsModals(global) {
  'use strict';

  function fmtMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }
  function fmtMoneyIn(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatMoneyInput(v) : Number(v || 0).toFixed(2).replace('.', ',');
  }
  function pMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.parseMoney(v) : Number(String(v ?? '').replace(',', '.')) || 0;
  }
  function pQty(v) {
    const clean = String(v ?? '').trim().replace(',', '.');
    return clean ? Number(clean) : NaN;
  }

  function openPurchaseBatchModal(stockItems, onDone) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const lines = [];

    ModalManager.open({
      size: 'lg',
      title: 'Registrar Compra (em Lote)',
      subtitle: 'Adicione um ou vários itens de uma vez para atualizar estoque e custo médio',
      guardDirty: true,
      bodyHtml: `
        <div class="auth-form">
          <div class="cat-picker">
            <label class="form-label" for="batch-search">Buscar item para adicionar</label>
            <input id="batch-search" class="form-control" type="text" autocomplete="off" data-autofocus placeholder="Digite nome ou código (ex: parafuso, plaqueta, solda)..." />
            <div id="batch-results" class="cat-picker-results"></div>
          </div>

          <div class="row-between" style="font-size:12px; color:var(--text-tertiary); padding:0 4px;">
            <span>Itens selecionados para entrada</span>
            <span>Qtd | Valor Total (R$) | Novo custo médio</span>
          </div>
          <div id="batch-lines" class="cat-lines-list"></div>

          <div class="form-group">
            <label class="form-label" for="batch-obs">Observação geral (opcional)</label>
            <input id="batch-obs" class="form-control" type="text" maxlength="140" placeholder="Ex: Reposição semanal ou nome do fornecedor" />
          </div>
        </div>
      `,
      footerHtml: `
        <div class="row-between" style="width:100%; gap:10px; flex-wrap:wrap;">
          <strong class="mono" id="batch-summary">0 item(ns) | Total: R$ 0,00</strong>
          <div class="module-actions">
            <button type="button" class="btn" data-batch-cancel>Cancelar</button>
            <button type="button" class="btn btn-accent" data-batch-go>Salvar Entrada</button>
          </div>
        </div>
      `,
      onMount: (win, ctrl) => {
        const linesEl = win.querySelector('#batch-lines');
        const summaryEl = win.querySelector('#batch-summary');
        const goBtn = win.querySelector('[data-batch-go]');
        const searchEl = win.querySelector('#batch-search');
        const markBatchDirty = () => win.querySelector('#batch-obs')?.dispatchEvent(new Event('input', { bubbles: true }));

        const calcNewCmp = (line) => {
          if (!(line.qty > 0)) return line.cmpAtual;
          if (line.estAtual <= 0) return line.total / line.qty;
          return ((line.estAtual * line.cmpAtual) + line.total) / (line.estAtual + line.qty);
        };

        const updateSummary = () => {
          const total = lines.reduce((acc, l) => acc + (Number.isFinite(l.total) ? l.total : 0), 0);
          summaryEl.textContent = `${lines.length} item(ns) | Total: ${fmtMoney(total)}`;
        };

        const renderLines = () => {
          if (lines.length === 0) {
            linesEl.innerHTML = '<div class="empty-state" style="padding:18px;"><strong>Nenhum item na lista</strong><span>Digite acima para ir adicionando produtos ou insumos (ex.: 20 tipos de parafusos).</span></div>';
            updateSummary();
            return;
          }
          linesEl.innerHTML = lines.map((l, idx) => `
            <div class="cat-batch-row" data-batch-idx="${idx}">
              <div>
                <strong>${escapeHtml(l.nome)}</strong>
                <div class="form-hint mono">${escapeHtml(l.sku || '')} | Atual: ${l.estAtual} ${escapeHtml(l.unidade)} | Custo: ${fmtMoney(l.cmpAtual)}</div>
              </div>
              <input type="text" inputmode="decimal" class="form-control mono" style="min-height:34px;" placeholder="Qtd" data-b-qty="${idx}" value="${l.qtyRaw}" />
              <input type="text" inputmode="decimal" data-mask="money" class="form-control mono" style="min-height:34px;" placeholder="Total R$" data-b-val="${idx}" value="${l.valRaw}" />
              <span class="mono form-hint" data-b-prev="${idx}" title="Novo custo médio estimado">Méd: ${fmtMoney(calcNewCmp(l))}</span>
              <button type="button" class="btn btn-sm" data-b-rm="${idx}" title="Remover">${icon('close')}</button>
            </div>
          `).join('');
          updateSummary();
        };

        global.CTI_CATALOG_CTRL.createSmartPicker(searchEl, win.querySelector('#batch-results'), {
          getOptions: () => stockItems.map((it) => ({
            ...it,
            searchText: `${it.nome_tecnico} ${it.abreviacao_balcao} ${it.codigo_sku || ''}`
          })),
          renderOption: (it) => `<span><strong>${escapeHtml(it.nome_tecnico)}</strong> <span class="form-hint mono">${escapeHtml(it.codigo_sku || '')}</span></span><span class="mono form-hint">${it.estoque_atual} ${escapeHtml(it.unidade)}</span>`,
          onPick: (it) => {
            const existingIdx = lines.findIndex((l) => l.item_id === it.id);
            if (existingIdx >= 0) {
              linesEl.querySelector(`[data-b-qty="${existingIdx}"]`)?.focus();
              return;
            }
            lines.push({
              item_id: it.id,
              sku: it.codigo_sku,
              nome: it.nome_tecnico,
              unidade: it.unidade,
              estAtual: Number(it.estoque_atual || 0),
              cmpAtual: Number(it.custo_medio_ponderado || 0),
              qty: 1,
              qtyRaw: '1',
              total: 0,
              valRaw: '0,00'
            });
            renderLines();
            markBatchDirty();
            setTimeout(() => linesEl.querySelector(`[data-b-qty="${lines.length - 1}"]`)?.select(), 20);
          }
        });

        linesEl.addEventListener('input', (ev) => {
          const qInp = ev.target.closest('[data-b-qty]');
          const vInp = ev.target.closest('[data-b-val]');
          if (!qInp && !vInp) return;
          const idx = Number((qInp || vInp).getAttribute(qInp ? 'data-b-qty' : 'data-b-val'));
          const line = lines[idx];
          if (!line) return;
          if (qInp) { line.qtyRaw = qInp.value; line.qty = pQty(qInp.value); }
          if (vInp) { line.valRaw = vInp.value; line.total = pMoney(vInp.value); }
          const prevEl = linesEl.querySelector(`[data-b-prev="${idx}"]`);
          if (prevEl) prevEl.textContent = `Méd: ${fmtMoney(calcNewCmp(line))}`;
          updateSummary();
        });

        linesEl.addEventListener('click', (ev) => {
          const rm = ev.target.closest('[data-b-rm]');
          if (!rm) return;
          lines.splice(Number(rm.getAttribute('data-b-rm')), 1);
          renderLines();
          markBatchDirty();
        });

        const submit = async () => {
          if (lines.length === 0) {
            Toast.show('Adicione ao menos 1 item para registrar a compra.', 'warning');
            return;
          }
          const itens = [];
          for (let i = 0; i < lines.length; i += 1) {
            const l = lines[i];
            if (!Number.isFinite(l.qty) || l.qty <= 0) {
              Toast.show(`Informe quantidade maior que zero em "${l.nome}".`, 'warning');
              return;
            }
            itens.push({ item_id: l.item_id, quantidade: l.qty, valor_pago: Number.isFinite(l.total) ? l.total : 0 });
          }
          const orig = goBtn.textContent;
          goBtn.disabled = true;
          goBtn.textContent = 'Salvando...';
          try {
            const res = await global.CTI_API.post('/api/catalog/purchase-batch', {
              itens,
              observacao_geral: win.querySelector('#batch-obs').value.trim()
            });
            ctrl.markClean();
            ctrl.close();
            Toast.show(`Compra salva: ${res.count} item(ns), total ${fmtMoney(res.total_pago)}.`, 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
            goBtn.disabled = false;
            goBtn.textContent = orig;
          }
        };

        win.querySelector('[data-batch-cancel]').addEventListener('click', () => ModalManager.closeTop());
        goBtn.addEventListener('click', submit);
        renderLines();
      }
    });
  }

  function openComboModal(combo, sellableItems, opMode, onDone) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const isEdit = Boolean(combo && combo.id);
    const domDefault = opMode === 'CUTLERY_ONLY' ? 'CUTELARIA' : 'OPTICA';
    const itemMap = new Map(sellableItems.map((it) => [it.id, it]));
    const selected = (combo?.itens || []).map((ci) => {
      const ref = itemMap.get(ci.item_id);
      return {
        item_id: ci.item_id,
        nome: ci.nome_tecnico || ref?.nome_tecnico || 'Item',
        tipo: ci.tipo || ref?.tipo || 'SERVICO',
        preco: Number(ref?.preco_venda ?? ci.preco_unitario ?? 0),
        custo: Number(ref?.custo_efetivo ?? ci.custo_unitario_efetivo ?? 0),
        quantidade: Number(ci.quantidade || 1)
      };
    });

    ModalManager.open({
      size: 'lg',
      title: isEdit ? `Editar Combo: ${combo.nome}` : 'Novo Combo Promocional',
      subtitle: 'Busque serviços ou produtos digitando e acompanhe a margem em tempo real',
      guardDirty: true,
      bodyHtml: `
        <form id="form-cat-combo" class="auth-form">
          <div class="grid-3">
            <div class="form-group">
              <label class="form-label" for="cmb-nome">Nome do Combo</label>
              <input id="cmb-nome" class="form-control" type="text" value="${escapeHtml(combo?.nome || '')}" required data-autofocus />
            </div>
            <div class="form-group">
              <label class="form-label" for="cmb-preco">Preço do Combo (R$)</label>
              <input id="cmb-preco" class="form-control mono" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" value="${fmtMoneyIn(combo?.preco_combo ?? 0)}" required />
            </div>
            ${opMode === 'HYBRID' ? `
              <div class="form-group">
                <label class="form-label" for="cmb-dom">Área</label>
                <select id="cmb-dom" class="form-select">
                  <option value="OPTICA" ${(combo?.dominio || domDefault) === 'OPTICA' ? 'selected' : ''}>Óptica</option>
                  <option value="CUTELARIA" ${combo?.dominio === 'CUTELARIA' ? 'selected' : ''}>Cutelaria</option>
                  <option value="AMBOS" ${combo?.dominio === 'AMBOS' ? 'selected' : ''}>Ambos</option>
                </select>
              </div>
            ` : `<div class="form-group"><label class="form-label" for="cmb-abrev">Nome Curto</label><input id="cmb-abrev" class="form-control" type="text" value="${escapeHtml(combo?.abreviacao || '')}" /></div>`}
          </div>

          <div class="cat-picker">
            <label class="form-label" for="cmb-search">Adicionar serviço ou produto</label>
            <input id="cmb-search" class="form-control" type="text" autocomplete="off" placeholder="Digite para buscar (ex: solda, limpeza, spray)..." />
            <div id="cmb-results" class="cat-picker-results"></div>
          </div>

          <div id="cmb-lines" class="cat-lines-list"></div>

          <div class="cat-summary-strip" id="cmb-metrics"></div>
        </form>
      `,
      footerHtml: `<button type="button" class="btn" data-cmb-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-cmb-save>${isEdit ? 'Salvar Alterações' : 'Salvar Combo'}</button>`,
      onMount: (win, ctrl) => {
        const linesEl = win.querySelector('#cmb-lines');
        const metricsEl = win.querySelector('#cmb-metrics');
        const precoEl = win.querySelector('#cmb-preco');
        const saveBtn = win.querySelector('[data-cmb-save]');
        const markComboDirty = () => win.querySelector('#cmb-nome')?.dispatchEvent(new Event('input', { bubbles: true }));

        const updateMetrics = () => {
          const soma = selected.reduce((acc, s) => acc + (s.preco * s.quantidade), 0);
          const custo = selected.reduce((acc, s) => acc + (s.custo * s.quantidade), 0);
          const preco = pMoney(precoEl.value);
          const eco = Math.max(0, soma - preco);
          const lucro = preco - custo;
          const margem = preco > 0 ? (lucro / preco) * 100 : 0;
          const badgeClass = margem >= 40 ? 'badge-ok' : (margem >= 15 ? 'badge-warn' : 'badge-danger');
          metricsEl.innerHTML = `
            <div class="cat-summary-cell"><span class="eyebrow">Soma avulsa</span><strong class="mono">${fmtMoney(soma)}</strong></div>
            <div class="cat-summary-cell"><span class="eyebrow">Custo estimado</span><strong class="mono">${fmtMoney(custo)}</strong></div>
            <div class="cat-summary-cell"><span class="eyebrow">Economia cliente</span><strong class="mono">${fmtMoney(eco)}</strong></div>
            <div class="cat-summary-cell"><span class="eyebrow">Margem líquida</span><strong class="mono"><span class="badge ${badgeClass}">${margem.toFixed(1).replace('.', ',')}% (${fmtMoney(lucro)})</span></strong></div>
          `;
        };

        const renderSelected = () => {
          if (selected.length === 0) {
            linesEl.innerHTML = '<div class="empty-state" style="padding:16px;"><strong>Nenhum item adicionado</strong><span>Use o campo acima para escolher serviços ou produtos.</span></div>';
            updateMetrics();
            return;
          }
          linesEl.innerHTML = selected.map((s, idx) => `
            <div class="cat-combo-row">
              <div><strong>${escapeHtml(s.nome)}</strong><div class="form-hint">${s.tipo === 'PRODUTO' ? 'Produto' : 'Serviço'} | Avulso: ${fmtMoney(s.preco)}</div></div>
              <input type="number" step="1" min="1" class="form-control mono" style="min-height:34px;" data-c-qty="${idx}" value="${s.quantidade}" />
              <span class="mono form-hint" data-c-sub="${idx}">${fmtMoney(s.preco * s.quantidade)}</span>
              <button type="button" class="btn btn-sm" data-c-rm="${idx}" title="Remover">${icon('close')}</button>
            </div>
          `).join('');
          updateMetrics();
        };

        global.CTI_CATALOG_CTRL.createSmartPicker(win.querySelector('#cmb-search'), win.querySelector('#cmb-results'), {
          getOptions: () => sellableItems.map((it) => ({
            ...it,
            searchText: `${it.nome_tecnico} ${it.abreviacao_balcao} ${it.codigo_sku || ''}`
          })),
          renderOption: (it) => `<span><strong>${escapeHtml(it.nome_tecnico)}</strong> <span class="form-hint">${it.tipo === 'PRODUTO' ? 'Produto' : 'Serviço'}</span></span><span class="mono form-hint">${fmtMoney(it.preco_venda)}</span>`,
          onPick: (it) => {
            const idx = selected.findIndex((s) => s.item_id === it.id);
            if (idx >= 0) selected[idx].quantidade += 1;
            else selected.push({ item_id: it.id, nome: it.nome_tecnico, tipo: it.tipo, preco: Number(it.preco_venda || 0), custo: Number(it.custo_efetivo || 0), quantidade: 1 });
            renderSelected();
            markComboDirty();
          }
        });

        precoEl.addEventListener('input', updateMetrics);
        linesEl.addEventListener('input', (ev) => {
          const inp = ev.target.closest('[data-c-qty]');
          if (!inp) return;
          const idx = Number(inp.getAttribute('data-c-qty'));
          const q = Number(inp.value || 1);
          if (selected[idx] && q > 0) {
            selected[idx].quantidade = q;
            const subEl = linesEl.querySelector(`[data-c-sub="${idx}"]`);
            if (subEl) subEl.textContent = fmtMoney(selected[idx].preco * q);
            updateMetrics();
          }
        });
        linesEl.addEventListener('click', (ev) => {
          const rm = ev.target.closest('[data-c-rm]');
          if (!rm) return;
          selected.splice(Number(rm.getAttribute('data-c-rm')), 1);
          renderSelected();
          markComboDirty();
        });

        const submit = async () => {
          const nome = win.querySelector('#cmb-nome').value.trim();
          if (nome.length < 2) { Toast.show('Informe o nome do combo.', 'warning'); return; }
          if (selected.length === 0) { Toast.show('Adicione ao menos 1 serviço ou produto.', 'warning'); return; }
          const payload = {
            nome,
            abreviacao: win.querySelector('#cmb-abrev')?.value.trim() || nome,
            dominio: win.querySelector('#cmb-dom')?.value || combo?.dominio || domDefault,
            preco_combo: pMoney(precoEl.value),
            itens: selected.map((s) => ({ item_id: s.item_id, quantidade: s.quantidade }))
          };
          const orig = saveBtn.textContent;
          saveBtn.disabled = true;
          saveBtn.textContent = 'Salvando...';
          try {
            if (isEdit) await global.CTI_API.put(`/api/catalog/combos/${combo.id}`, payload);
            else await global.CTI_API.post('/api/catalog/combos', payload);
            ctrl.markClean();
            ctrl.close();
            Toast.show(isEdit ? 'Combo atualizado.' : 'Combo cadastrado.', 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
            saveBtn.textContent = orig;
          }
        };

        win.querySelector('[data-cmb-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', submit);
        win.querySelector('#form-cat-combo').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
        renderSelected();
      }
    });
  }

  global.CTI_MODAL_CATALOG_OPS = { openPurchaseBatchModal, openComboModal };
})(window);
