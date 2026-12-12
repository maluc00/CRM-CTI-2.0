(function attachCatalogView(global) {
  'use strict';

  let currentTab = 'servicos';

  function formatMoney(v) {
    return `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function openItemModal(item, insumos, opMode, onDone) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const isEdit = Boolean(item && item.id);
    const tipo = item?.tipo || (currentTab === 'estoque' ? 'INSUMO' : 'SERVICO');
    const bomMap = new Map((item?.bom_itens || []).map((b) => [b.insumo_id, b.quantidade_consumida]));
    const domDefault = opMode === 'CUTLERY_ONLY' ? 'CUTELARIA' : 'OPTICA';

    ModalManager.open({
      size: 'md',
      title: isEdit ? `Editar ${item.nome_tecnico}` : 'Novo Item do Catalogo',
      guardDirty: true,
      bodyHtml: `
        <form id="form-cat-item" class="auth-form">
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cat-tipo">Tipo</label>
              <select id="cat-tipo" class="form-select" ${isEdit ? 'disabled' : ''}>
                <option value="SERVICO" ${tipo === 'SERVICO' ? 'selected' : ''}>Servico</option>
                <option value="PRODUTO" ${tipo === 'PRODUTO' ? 'selected' : ''}>Produto Balcao</option>
                <option value="INSUMO" ${tipo === 'INSUMO' ? 'selected' : ''}>Insumo (BOM)</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="cat-dom">Dominio</label>
              <select id="cat-dom" class="form-select">
                ${opMode !== 'CUTLERY_ONLY' ? `<option value="OPTICA" ${(item?.dominio || domDefault) === 'OPTICA' ? 'selected' : ''}>Optica</option>` : ''}
                ${opMode !== 'OPTICAL_ONLY' ? `<option value="CUTELARIA" ${(item?.dominio || domDefault) === 'CUTELARIA' ? 'selected' : ''}>Cutelaria</option>` : ''}
                <option value="AMBOS" ${item?.dominio === 'AMBOS' ? 'selected' : ''}>Ambos</option>
              </select>
            </div>
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cat-nome">Nome Tecnico</label>
              <input id="cat-nome" class="form-control" type="text" value="${escapeHtml(item?.nome_tecnico || '')}" data-autofocus required />
            </div>
            <div class="form-group">
              <label class="form-label" for="cat-abrev">Abreviacao Balcao</label>
              <input id="cat-abrev" class="form-control" type="text" value="${escapeHtml(item?.abreviacao_balcao || '')}" />
            </div>
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cat-preco">Preco Venda (R$)</label>
              <input id="cat-preco" class="form-control mono" type="number" step="0.01" min="0" value="${item?.preco_venda ?? 0}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="cat-cmp">Custo / CMP (R$)</label>
              <input id="cat-cmp" class="form-control mono" type="number" step="0.01" min="0" value="${item?.custo_medio_ponderado ?? 0}" />
            </div>
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cat-est">Estoque Atual</label>
              <input id="cat-est" class="form-control mono" type="number" step="0.01" value="${item?.estoque_atual ?? 0}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="cat-min">Estoque Minimo</label>
              <input id="cat-min" class="form-control mono" type="number" step="0.01" value="${item?.estoque_minimo ?? 0}" />
            </div>
          </div>
          ${tipo === 'SERVICO' && insumos.length > 0 ? `
            <div class="disclosure-box">
              <strong>Ficha Tecnica BOM (insumos consumidos automaticamente por execucao)</strong>
              <div class="auth-form" style="margin-top:8px; max-height:170px; overflow-y:auto;">
                ${insumos.map((ins) => `
                  <div class="list-card-top">
                    <span>${escapeHtml(ins.nome_tecnico)} (${escapeHtml(ins.unidade)})</span>
                    <input class="form-control mono" style="width:90px; min-height:32px;" type="number" step="0.1" min="0" data-bom-ins="${ins.id}" value="${bomMap.get(ins.id) || ''}" placeholder="0" />
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </form>
      `,
      footerHtml: `<button type="button" class="btn" data-cat-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-cat-save>Salvar Item</button>`,
      onMount: (win, ctrl) => {
        const submit = async () => {
          const bom_itens = [];
          for (const inp of win.querySelectorAll('[data-bom-ins]')) {
            const q = Number(inp.value || 0);
            if (q > 0) bom_itens.push({ insumo_id: Number(inp.getAttribute('data-bom-ins')), quantidade_consumida: q });
          }
          const payload = {
            tipo: win.querySelector('#cat-tipo').value,
            dominio: win.querySelector('#cat-dom').value,
            nome_tecnico: win.querySelector('#cat-nome').value.trim(),
            abreviacao_balcao: win.querySelector('#cat-abrev').value.trim(),
            preco_venda: Number(win.querySelector('#cat-preco').value || 0),
            custo_medio_ponderado: Number(win.querySelector('#cat-cmp').value || 0),
            estoque_atual: Number(win.querySelector('#cat-est').value || 0),
            estoque_minimo: Number(win.querySelector('#cat-min').value || 0),
            bom_itens
          };
          try {
            if (isEdit) await global.CTI_API.put(`/api/catalog/items/${item.id}`, payload);
            else await global.CTI_API.post('/api/catalog/items', payload);
            ctrl.markClean();
            ctrl.close();
            Toast.show('Item salvo no catalogo.', 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        };
        win.querySelector('[data-cat-cancel]').addEventListener('click', () => ModalManager.closeTop());
        win.querySelector('[data-cat-save]').addEventListener('click', submit);
        win.querySelector('#form-cat-item').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      }
    });
  }

  function openPurchaseModal(stockItems, onDone) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    ModalManager.open({
      size: 'sm',
      title: 'Registrar Compra (CMP)',
      subtitle: 'Recalcula Custo Medio Ponderado e propaga para Ficha BOM',
      guardDirty: true,
      bodyHtml: `
        <form id="form-cat-buy" class="auth-form">
          <div class="form-group">
            <label class="form-label" for="buy-item">Insumo ou Produto</label>
            <select id="buy-item" class="form-select">
              ${stockItems.map((i) => `<option value="${i.id}">${escapeHtml(i.nome_tecnico)} (Atual: ${i.estoque_atual} ${escapeHtml(i.unidade)})</option>`).join('')}
            </select>
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="buy-qty">Quantidade Comprada</label>
              <input id="buy-qty" class="form-control mono" type="number" step="0.01" min="0.01" required />
            </div>
            <div class="form-group">
              <label class="form-label" for="buy-val">Valor Total Pago (R$)</label>
              <input id="buy-val" class="form-control mono" type="number" step="0.01" min="0" required />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="buy-obs">Nota / Fornecedor (opcional)</label>
            <input id="buy-obs" class="form-control" type="text" placeholder="Ex: NF 1244 Distribuidora" />
          </div>
        </form>
      `,
      footerHtml: `<button type="button" class="btn" data-buy-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-buy-go>Registrar Entrada</button>`,
      onMount: (win, ctrl) => {
        const submit = async () => {
          try {
            const res = await global.CTI_API.post('/api/catalog/purchase', {
              item_id: Number(win.querySelector('#buy-item').value),
              quantidade: Number(win.querySelector('#buy-qty').value),
              valor_pago: Number(win.querySelector('#buy-val').value),
              observacao: win.querySelector('#buy-obs').value.trim()
            });
            ctrl.markClean();
            ctrl.close();
            Toast.show(`Compra salva. Novo CMP: ${formatMoney(res.item.custo_medio_ponderado)}`, 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        };
        win.querySelector('[data-buy-cancel]').addEventListener('click', () => ModalManager.closeTop());
        win.querySelector('[data-buy-go]').addEventListener('click', submit);
        win.querySelector('#form-cat-buy').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      }
    });
  }

  function openComboModal(sellableItems, opMode, onDone) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const domDefault = opMode === 'CUTLERY_ONLY' ? 'CUTELARIA' : 'OPTICA';
    ModalManager.open({
      size: 'md',
      title: 'Novo Combo Promocional',
      guardDirty: true,
      bodyHtml: `
        <form id="form-cat-combo" class="auth-form">
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cmb-nome">Nome do Combo</label>
              <input id="cmb-nome" class="form-control" type="text" required data-autofocus />
            </div>
            <div class="form-group">
              <label class="form-label" for="cmb-preco">Preco Combo (R$)</label>
              <input id="cmb-preco" class="form-control mono" type="number" step="0.01" min="0" required />
            </div>
          </div>
          <div class="disclosure-box">
            <strong>Itens Inclusos no Combo</strong>
            <div class="auth-form" style="margin-top:8px; max-height:190px; overflow-y:auto;">
              ${sellableItems.map((it) => `
                <div class="list-card-top">
                  <span>${escapeHtml(it.nome_tecnico)} (${formatMoney(it.preco_venda)})</span>
                  <input class="form-control mono" style="width:84px; min-height:32px;" type="number" step="1" min="0" data-cmb-item="${it.id}" placeholder="0" />
                </div>
              `).join('')}
            </div>
          </div>
        </form>
      `,
      footerHtml: `<button type="button" class="btn" data-cmb-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-cmb-save>Salvar Combo</button>`,
      onMount: (win, ctrl) => {
        const submit = async () => {
          const itens = [];
          for (const inp of win.querySelectorAll('[data-cmb-item]')) {
            const q = Number(inp.value || 0);
            if (q > 0) itens.push({ item_id: Number(inp.getAttribute('data-cmb-item')), quantidade: q });
          }
          try {
            await global.CTI_API.post('/api/catalog/combos', {
              nome: win.querySelector('#cmb-nome').value.trim(),
              dominio: domDefault,
              preco_combo: Number(win.querySelector('#cmb-preco').value || 0),
              itens
            });
            ctrl.markClean();
            ctrl.close();
            Toast.show('Combo cadastrado.', 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        };
        win.querySelector('[data-cmb-cancel]').addEventListener('click', () => ModalManager.closeTop());
        win.querySelector('[data-cmb-save]').addEventListener('click', submit);
        win.querySelector('#form-cat-combo').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      }
    });
  }

  async function renderCatalogView(container) {
    const { icon } = global.CTI_ICONS;
    const { escapeHtml, ActionDialog, Toast } = global.CTI_UI;
    container.innerHTML = `<div class="card card-pad"><p class="form-hint">Carregando Catalogo, Ficha BOM e Kardex...</p></div>`;

    try {
      const data = await global.CTI_API.get('/api/catalog');
      const items = data.items || [];
      const servicos = items.filter((i) => i.tipo === 'SERVICO');
      const estoque = items.filter((i) => i.tipo !== 'SERVICO');
      const insumos = items.filter((i) => i.tipo === 'INSUMO');
      const combos = data.combos || [];
      const movs = data.recentMovements || [];

      container.innerHTML = `
        <div class="module-header">
          <div>
            <p class="eyebrow">Modo Gestao - Engenharia & Estoque</p>
            <h1 class="module-title">Catalogo, Ficha BOM, CMP & Kardex</h1>
            <p class="module-subtitle">Escopo: ${escapeHtml(data.operation_mode)} | Rupturas em alerta: <strong class="mono">${data.kpis.rupturas}</strong></p>
          </div>
          <div class="module-actions">
            <button type="button" class="btn" id="btn-cat-buy">Registrar Compra (CMP)</button>
            <button type="button" class="btn" id="btn-cat-combo">+ Combo</button>
            <button type="button" class="btn btn-accent" id="btn-cat-new"><span class="icon">${icon('plus')}</span><span>Novo Item</span></button>
          </div>
        </div>

        <div class="module-tabs">
          <button type="button" class="module-tab-btn ${currentTab === 'servicos' ? 'active' : ''}" data-cat-tab="servicos">Servicos & BOM (${servicos.length})</button>
          <button type="button" class="module-tab-btn ${currentTab === 'estoque' ? 'active' : ''}" data-cat-tab="estoque">Produtos & Insumos (${estoque.length})</button>
          <button type="button" class="module-tab-btn ${currentTab === 'combos' ? 'active' : ''}" data-cat-tab="combos">Combos (${combos.length})</button>
          <button type="button" class="module-tab-btn ${currentTab === 'kardex' ? 'active' : ''}" data-cat-tab="kardex">Kardex (${movs.length})</button>
        </div>

        ${currentTab === 'servicos' ? `
          <section class="card"><div class="table-wrap"><table class="data-table">
            <thead><tr><th>SKU</th><th>Servico</th><th>Preco</th><th>Custo BOM</th><th>Margem</th><th>BOM</th><th>Acao</th></tr></thead>
            <tbody>
              ${servicos.map((s) => `
                <tr>
                  <td class="mono">${escapeHtml(s.codigo_sku)}</td>
                  <td><strong>${escapeHtml(s.nome_tecnico)}</strong></td>
                  <td class="mono">${formatMoney(s.preco_venda)}</td>
                  <td class="mono">${formatMoney(s.custo_efetivo)}</td>
                  <td><span class="badge ${s.margem_pct >= 60 ? 'badge-ok' : 'badge-warn'} mono">${s.margem_pct}%</span></td>
                  <td class="form-hint">${s.bom_itens.map((b) => `${b.quantidade_consumida}x ${b.insumo_abrev}`).join(', ') || '-'}</td>
                  <td><button type="button" class="btn btn-sm" data-edit-cat="${s.id}">Editar</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table></div></section>
        ` : ''}

        ${currentTab === 'estoque' ? `
          <section class="card"><div class="table-wrap"><table class="data-table">
            <thead><tr><th>SKU</th><th>Item</th><th>Tipo</th><th>Estoque</th><th>Minimo</th><th>CMP</th><th>Acoes</th></tr></thead>
            <tbody>
              ${estoque.map((s) => `
                <tr>
                  <td class="mono">${escapeHtml(s.codigo_sku)}</td>
                  <td><strong>${escapeHtml(s.nome_tecnico)}</strong></td>
                  <td><span class="badge">${escapeHtml(s.tipo)}</span></td>
                  <td class="mono"><span class="badge ${s.alerta_ruptura ? 'badge-danger' : 'badge-ok'}">${s.estoque_atual} ${escapeHtml(s.unidade)}</span></td>
                  <td class="mono">${s.estoque_minimo}</td>
                  <td class="mono">${formatMoney(s.custo_medio_ponderado)}</td>
                  <td>
                    <div class="module-actions">
                      <button type="button" class="btn btn-sm" data-edit-cat="${s.id}">Editar</button>
                      <button type="button" class="btn btn-sm" data-adj-cat="${s.id}">Ajustar</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table></div></section>
        ` : ''}

        ${currentTab === 'combos' ? `
          <section class="cards-grid">
            ${combos.map((c) => `
              <article class="card card-pad auth-form">
                <div class="list-card-top">
                  <strong>${escapeHtml(c.nome)}</strong>
                  <span class="badge badge-ok mono">${c.margem_liquida_pct}% margem</span>
                </div>
                <p class="form-hint">${c.itens.map((i) => `${i.quantidade}x ${i.abreviacao_balcao}`).join(' + ')}</p>
                <div class="list-card-top">
                  <span class="mono">Avulso: ${formatMoney(c.soma_original)}</span>
                  <strong class="mono">Combo: ${formatMoney(c.preco_combo)}</strong>
                </div>
              </article>
            `).join('') || '<div class="card card-pad empty-state"><span>Nenhum combo ativo.</span></div>'}
          </section>
        ` : ''}

        ${currentTab === 'kardex' ? `
          <section class="card"><div class="table-wrap"><table class="data-table">
            <thead><tr><th>Data/Hora</th><th>Item</th><th>Movimento</th><th>Qtd</th><th>Antes -> Depois</th><th>CMP</th><th>Motivo</th></tr></thead>
            <tbody>
              ${movs.map((m) => `
                <tr>
                  <td class="mono">${escapeHtml(String(m.criado_em || '').slice(0, 16))}</td>
                  <td><strong>${escapeHtml(m.abreviacao_balcao)}</strong></td>
                  <td><span class="badge">${escapeHtml(m.tipo_movimento)}</span></td>
                  <td class="mono">${m.quantidade}</td>
                  <td class="mono">${m.estoque_anterior} -> ${m.estoque_posterior}</td>
                  <td class="mono">${formatMoney(m.cmp_novo)}</td>
                  <td class="form-hint">${escapeHtml(m.observacao || '')}</td>
                </tr>
              `).join('') || '<tr><td colspan="7" class="form-hint">Sem movimentacoes ainda.</td></tr>'}
            </tbody>
          </table></div></section>
        ` : ''}
      `;

      const reload = () => renderCatalogView(container);
      for (const b of container.querySelectorAll('[data-cat-tab]')) {
        b.addEventListener('click', () => { currentTab = b.getAttribute('data-cat-tab'); reload(); });
      }
      container.querySelector('#btn-cat-new').addEventListener('click', () => openItemModal(null, insumos, data.operation_mode, reload));
      container.querySelector('#btn-cat-buy').addEventListener('click', () => openPurchaseModal(estoque, reload));
      container.querySelector('#btn-cat-combo').addEventListener('click', () => openComboModal(items.filter((i) => i.tipo !== 'INSUMO'), data.operation_mode, reload));

      for (const b of container.querySelectorAll('[data-edit-cat]')) {
        b.addEventListener('click', () => {
          const it = items.find((x) => x.id === Number(b.getAttribute('data-edit-cat')));
          if (it) openItemModal(it, insumos, data.operation_mode, reload);
        });
      }
      for (const b of container.querySelectorAll('[data-adj-cat]')) {
        b.addEventListener('click', async () => {
          const it = items.find((x) => x.id === Number(b.getAttribute('data-adj-cat')));
          if (!it) return;
          const nova = await ActionDialog.prompt({ title: `Ajustar ${it.nome_tecnico}`, label: 'Nova quantidade em estoque', inputType: 'number', minLength: 1 });
          if (nova === null) return;
          const motivo = await ActionDialog.prompt({ title: 'Motivo do Ajuste', label: 'Justificativa (min. 3 caracteres)', minLength: 3 });
          if (!motivo) return;
          try {
            await global.CTI_API.post('/api/catalog/adjust', { item_id: it.id, nova_quantidade: Number(nova), motivo });
            Toast.show('Estoque ajustado.', 'ok');
            reload();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });
      }
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  global.CTI_VIEW_CATALOG = { renderCatalogView };
})(window);
