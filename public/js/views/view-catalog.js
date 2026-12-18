(function attachCatalogView(global) {
  'use strict';

  let currentTab = 'servicos';

  const TIPO_LABELS = {
    SERVICO: 'Serviço',
    PRODUTO: 'Produto',
    INSUMO: 'Insumo'
  };

  const MOV_LABELS = {
    ENTRADA_COMPRA: 'Compra (CMP)',
    BAIXA_BOM: 'Baixa BOM (OS)',
    VENDA_PDV: 'Venda PDV',
    AJUSTE_MANUAL: 'Ajuste Manual',
    ESTORNO_OS: 'Estorno OS',
    ESTORNO_PDV: 'Estorno PDV'
  };

  function pMoney(v) {
    if (global.CTI_FMT) return global.CTI_FMT.parseMoney(v);
    const n = Number(String(v ?? '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }

  function pQty(v) {
    const clean = String(v ?? '').trim().replace(',', '.');
    if (!clean) return NaN;
    return Number(clean);
  }

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function fmtMoneyIn(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatMoneyInput(v) : Number(v || 0).toFixed(2).replace('.', ',');
  }

  function fmtDateTime(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateTimeBr(v) : String(v || '-').slice(0, 16);
  }

  function fmtPct(v) {
    return `${Number(v || 0).toFixed(1).replace('.', ',')}%`;
  }

  function openItemModal(item, insumos, opMode, onDone) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const isEdit = Boolean(item && item.id);
    const tipo = item?.tipo || (currentTab === 'estoque' ? 'INSUMO' : 'SERVICO');
    const bomMap = new Map((item?.bom_itens || []).map((b) => [b.insumo_id, b.quantidade_consumida]));
    const domDefault = opMode === 'CUTLERY_ONLY' ? 'CUTELARIA' : 'OPTICA';

    ModalManager.open({
      size: 'md',
      title: isEdit ? `Editar ${item.nome_tecnico}` : 'Novo Item do Catálogo',
      guardDirty: true,
      bodyHtml: `
        <form id="form-cat-item" class="auth-form">
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cat-tipo">Tipo</label>
              <select id="cat-tipo" class="form-select" ${isEdit ? 'disabled' : ''}>
                <option value="SERVICO" ${tipo === 'SERVICO' ? 'selected' : ''}>Serviço</option>
                <option value="PRODUTO" ${tipo === 'PRODUTO' ? 'selected' : ''}>Produto Balcão</option>
                <option value="INSUMO" ${tipo === 'INSUMO' ? 'selected' : ''}>Insumo (BOM)</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="cat-dom">Domínio</label>
              <select id="cat-dom" class="form-select">
                ${opMode !== 'CUTLERY_ONLY' ? `<option value="OPTICA" ${(item?.dominio || domDefault) === 'OPTICA' ? 'selected' : ''}>Óptica</option>` : ''}
                ${opMode !== 'OPTICAL_ONLY' ? `<option value="CUTELARIA" ${(item?.dominio || domDefault) === 'CUTELARIA' ? 'selected' : ''}>Cutelaria</option>` : ''}
                <option value="AMBOS" ${item?.dominio === 'AMBOS' ? 'selected' : ''}>Ambos</option>
              </select>
            </div>
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cat-nome">Nome Técnico</label>
              <input id="cat-nome" class="form-control" type="text" value="${escapeHtml(item?.nome_tecnico || '')}" data-autofocus required />
            </div>
            <div class="form-group">
              <label class="form-label" for="cat-abrev">Abreviação Balcão</label>
              <input id="cat-abrev" class="form-control" type="text" value="${escapeHtml(item?.abreviacao_balcao || '')}" />
            </div>
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cat-preco">Preço Venda (R$)</label>
              <input id="cat-preco" class="form-control mono" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" autocomplete="off" value="${fmtMoneyIn(item?.preco_venda ?? 0)}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="cat-cmp">Custo / CMP (R$)</label>
              <input id="cat-cmp" class="form-control mono" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" autocomplete="off" value="${fmtMoneyIn(item?.custo_medio_ponderado ?? 0)}" />
            </div>
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cat-est">Estoque Atual</label>
              <input id="cat-est" class="form-control mono" type="text" inputmode="decimal" autocomplete="off" value="${item?.estoque_atual ?? 0}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="cat-min">Estoque Mínimo</label>
              <input id="cat-min" class="form-control mono" type="text" inputmode="decimal" autocomplete="off" value="${item?.estoque_minimo ?? 0}" />
            </div>
          </div>
          ${insumos.length > 0 ? `
            <div id="cat-bom-box" class="disclosure-box" style="${tipo === 'SERVICO' ? '' : 'display:none;'}">
              <strong>Ficha Técnica BOM (insumos consumidos automaticamente por execução)</strong>
              <div class="auth-form" style="margin-top:8px; max-height:170px; overflow-y:auto;">
                ${insumos.map((ins) => `
                  <div class="list-card-top">
                    <span>${escapeHtml(ins.nome_tecnico)} (${escapeHtml(ins.unidade)})</span>
                    <input class="form-control mono" style="width:90px; min-height:32px;" type="text" inputmode="decimal" autocomplete="off" data-bom-ins="${ins.id}" value="${bomMap.get(ins.id) || ''}" placeholder="0" />
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </form>
      `,
      footerHtml: `<button type="button" class="btn" data-cat-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-cat-save>Salvar Item</button>`,
      onMount: (win, ctrl) => {
        const tipoSel = win.querySelector('#cat-tipo');
        const bomBox = win.querySelector('#cat-bom-box');
        const saveBtn = win.querySelector('[data-cat-save]');
        if (tipoSel && bomBox) {
          tipoSel.addEventListener('change', () => {
            bomBox.style.display = tipoSel.value === 'SERVICO' ? '' : 'none';
          });
        }
        const submit = async () => {
          const nomeTecnico = win.querySelector('#cat-nome').value.trim();
          if (nomeTecnico.length < 2) {
            Toast.show('Informe o nome técnico com ao menos 2 caracteres.', 'warning');
            return;
          }
          const currentTipo = tipoSel.value;
          const bom_itens = [];
          if (currentTipo === 'SERVICO') {
            for (const inp of win.querySelectorAll('[data-bom-ins]')) {
              const q = pQty(inp.value);
              if (Number.isFinite(q) && q > 0) bom_itens.push({ insumo_id: Number(inp.getAttribute('data-bom-ins')), quantidade_consumida: q });
            }
          }
          const estVal = pQty(win.querySelector('#cat-est').value);
          const minVal = pQty(win.querySelector('#cat-min').value);
          const payload = {
            tipo: currentTipo,
            dominio: win.querySelector('#cat-dom').value,
            nome_tecnico: nomeTecnico,
            abreviacao_balcao: win.querySelector('#cat-abrev').value.trim(),
            preco_venda: pMoney(win.querySelector('#cat-preco').value),
            custo_medio_ponderado: pMoney(win.querySelector('#cat-cmp').value),
            estoque_atual: Number.isFinite(estVal) ? estVal : 0,
            estoque_minimo: Number.isFinite(minVal) ? minVal : 0,
            bom_itens
          };
          const origLabel = saveBtn.textContent;
          saveBtn.disabled = true;
          saveBtn.textContent = 'Salvando...';
          try {
            if (isEdit) await global.CTI_API.put(`/api/catalog/items/${item.id}`, payload);
            else await global.CTI_API.post('/api/catalog/items', payload);
            ctrl.markClean();
            ctrl.close();
            Toast.show('Item salvo no catálogo.', 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
            saveBtn.textContent = origLabel;
          }
        };
        win.querySelector('[data-cat-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', submit);
        win.querySelector('#form-cat-item').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      }
    });
  }

  function openPurchaseModal(stockItems, onDone) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    ModalManager.open({
      size: 'sm',
      title: 'Registrar Compra (CMP)',
      subtitle: 'Recalcula Custo Médio Ponderado e propaga para Ficha BOM',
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
              <input id="buy-qty" class="form-control mono" type="text" inputmode="decimal" placeholder="Ex: 10 ou 2,5" autocomplete="off" required />
            </div>
            <div class="form-group">
              <label class="form-label" for="buy-val">Valor Total Pago (R$)</label>
              <input id="buy-val" class="form-control mono" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" autocomplete="off" required />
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
        const goBtn = win.querySelector('[data-buy-go]');
        const submit = async () => {
          const quantidade = pQty(win.querySelector('#buy-qty').value);
          const valor_pago = pMoney(win.querySelector('#buy-val').value);
          if (!Number.isFinite(quantidade) || quantidade <= 0) {
            Toast.show('Informe uma quantidade comprada maior que zero.', 'warning');
            return;
          }
          const origLabel = goBtn.textContent;
          goBtn.disabled = true;
          goBtn.textContent = 'Registrando...';
          try {
            const res = await global.CTI_API.post('/api/catalog/purchase', {
              item_id: Number(win.querySelector('#buy-item').value),
              quantidade,
              valor_pago,
              observacao: win.querySelector('#buy-obs').value.trim()
            });
            ctrl.markClean();
            ctrl.close();
            Toast.show(`Compra salva. Novo CMP: ${formatMoney(res.item.custo_medio_ponderado)}`, 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
            goBtn.disabled = false;
            goBtn.textContent = origLabel;
          }
        };
        win.querySelector('[data-buy-cancel]').addEventListener('click', () => ModalManager.closeTop());
        goBtn.addEventListener('click', submit);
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
              <label class="form-label" for="cmb-preco">Preço Combo (R$)</label>
              <input id="cmb-preco" class="form-control mono" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" autocomplete="off" required />
            </div>
          </div>
          ${opMode === 'HYBRID' ? `
            <div class="form-group">
              <label class="form-label" for="cmb-dom">Domínio do Combo</label>
              <select id="cmb-dom" class="form-select">
                <option value="OPTICA">Óptica</option>
                <option value="CUTELARIA">Cutelaria</option>
                <option value="AMBOS">Ambos</option>
              </select>
            </div>
          ` : ''}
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
        const saveBtn = win.querySelector('[data-cmb-save]');
        const submit = async () => {
          const nome = win.querySelector('#cmb-nome').value.trim();
          const itens = [];
          for (const inp of win.querySelectorAll('[data-cmb-item]')) {
            const q = Number(inp.value || 0);
            if (q > 0) itens.push({ item_id: Number(inp.getAttribute('data-cmb-item')), quantidade: q });
          }
          if (nome.length < 2) {
            Toast.show('Informe o nome do combo (mínimo 2 caracteres).', 'warning');
            return;
          }
          if (itens.length === 0) {
            Toast.show('Selecione ao menos 1 item para compor o combo.', 'warning');
            return;
          }
          const origLabel = saveBtn.textContent;
          saveBtn.disabled = true;
          saveBtn.textContent = 'Salvando...';
          try {
            await global.CTI_API.post('/api/catalog/combos', {
              nome,
              dominio: win.querySelector('#cmb-dom')?.value || domDefault,
              preco_combo: pMoney(win.querySelector('#cmb-preco').value),
              itens
            });
            ctrl.markClean();
            ctrl.close();
            Toast.show('Combo cadastrado.', 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
            saveBtn.textContent = origLabel;
          }
        };
        win.querySelector('[data-cmb-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', submit);
        win.querySelector('#form-cat-combo').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      }
    });
  }

  async function renderCatalogView(container) {
    const { icon } = global.CTI_ICONS;
    const { escapeHtml, ActionDialog, Toast } = global.CTI_UI;
    const navTarget = global.CTI_STATE?.state?.navTabTarget;
    if (navTarget?.route === 'catalogo' && navTarget.tab) {
      currentTab = navTarget.tab;
      global.CTI_STATE.setState({ navTabTarget: null });
    }
    container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando Catálogo, Ficha BOM e Kardex...');

    try {
      const data = await global.CTI_API.get('/api/catalog');
      const items = data.items || [];
      const servicos = items.filter((i) => i.tipo === 'SERVICO');
      const estoque = items.filter((i) => i.tipo !== 'SERVICO');
      const insumos = items.filter((i) => i.tipo === 'INSUMO');
      const combos = data.combos || [];
      const movs = data.recentMovements || [];
      const scopeLabel = data.operation_mode === 'CUTLERY_ONLY'
        ? 'Somente Cutelaria'
        : (data.operation_mode === 'HYBRID' ? 'Híbrido (Óptica + Cutelaria)' : 'Somente Óptica');

      container.innerHTML = `
        <div class="module-toolbar">
          <div class="module-tabs" style="border-bottom:none; padding-bottom:0;">
            <button type="button" class="module-tab-btn ${currentTab === 'servicos' ? 'active' : ''}" data-cat-tab="servicos">Serviços & BOM (${servicos.length})</button>
            <button type="button" class="module-tab-btn ${currentTab === 'estoque' ? 'active' : ''}" data-cat-tab="estoque">Produtos & Insumos (${estoque.length})</button>
            <button type="button" class="module-tab-btn ${currentTab === 'combos' ? 'active' : ''}" data-cat-tab="combos">Combos (${combos.length})</button>
            <button type="button" class="module-tab-btn ${currentTab === 'kardex' ? 'active' : ''}" data-cat-tab="kardex">Kardex (${movs.length})</button>
          </div>
          <div class="module-actions">
            <span class="badge ${data.kpis.rupturas > 0 ? 'badge-warn' : 'badge-ok'} mono" title="${escapeHtml(scopeLabel)}">Rupturas: ${data.kpis.rupturas}</span>
            <button type="button" class="btn" id="btn-cat-buy">Registrar Compra (CMP)</button>
            <button type="button" class="btn" id="btn-cat-combo">+ Combo</button>
            <button type="button" class="btn btn-accent" id="btn-cat-new"><span class="icon">${icon('plus')}</span><span>Novo Item</span></button>
          </div>
        </div>

        ${currentTab === 'servicos' ? `
          <section class="card">
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>SKU</th><th>Serviço</th><th>Preço</th><th>Custo BOM</th><th>Margem</th><th>BOM</th><th>Ação</th></tr></thead>
              <tbody>
                ${servicos.map((s) => `
                  <tr>
                    <td class="mono">${escapeHtml(s.codigo_sku)}</td>
                    <td><strong>${escapeHtml(s.nome_tecnico)}</strong></td>
                    <td class="mono">${formatMoney(s.preco_venda)}</td>
                    <td class="mono">${formatMoney(s.custo_efetivo)}</td>
                    <td><span class="badge ${s.margem_pct >= 60 ? 'badge-ok' : 'badge-warn'} mono">${fmtPct(s.margem_pct)}</span></td>
                    <td class="form-hint">${s.bom_itens.map((b) => `${b.quantidade_consumida}x ${escapeHtml(b.insumo_abrev)}`).join(', ') || '-'}</td>
                    <td><button type="button" class="btn btn-sm" data-edit-cat="${s.id}">Editar</button></td>
                  </tr>
                `).join('') || '<tr><td colspan="7" class="form-hint">Nenhum serviço cadastrado ainda.</td></tr>'}
              </tbody>
            </table></div>
            <div class="list-cards-mobile">
              ${servicos.map((s) => `
                <article class="card list-card">
                  <div class="list-card-top">
                    <div>
                      <span class="eyebrow mono">${escapeHtml(s.codigo_sku)}</span>
                      <div><strong>${escapeHtml(s.nome_tecnico)}</strong></div>
                    </div>
                    <span class="badge ${s.margem_pct >= 60 ? 'badge-ok' : 'badge-warn'} mono">${fmtPct(s.margem_pct)}</span>
                  </div>
                  <div class="row-between form-hint mono">
                    <span>Preço: <strong>${formatMoney(s.preco_venda)}</strong></span>
                    <span>BOM: ${formatMoney(s.custo_efetivo)}</span>
                  </div>
                  <p class="form-hint">Insumos: ${s.bom_itens.map((b) => `${b.quantidade_consumida}x ${escapeHtml(b.insumo_abrev)}`).join(', ') || 'Sem BOM'}</p>
                  <div class="list-card-actions"><button type="button" class="btn btn-sm" data-edit-cat="${s.id}">Editar Serviço</button></div>
                </article>
              `).join('') || '<div class="empty-state"><strong>Nenhum serviço</strong><span>Cadastre o primeiro serviço clicando em Novo Item.</span></div>'}
            </div>
          </section>
        ` : ''}

        ${currentTab === 'estoque' ? `
          <section class="card">
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>SKU</th><th>Item</th><th>Tipo</th><th>Estoque</th><th>Mínimo</th><th>CMP</th><th>Ações</th></tr></thead>
              <tbody>
                ${estoque.map((s) => `
                  <tr>
                    <td class="mono">${escapeHtml(s.codigo_sku)}</td>
                    <td><strong>${escapeHtml(s.nome_tecnico)}</strong></td>
                    <td><span class="badge">${escapeHtml(TIPO_LABELS[s.tipo] || s.tipo)}</span></td>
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
                `).join('') || '<tr><td colspan="7" class="form-hint">Nenhum produto ou insumo cadastrado ainda.</td></tr>'}
              </tbody>
            </table></div>
            <div class="list-cards-mobile">
              ${estoque.map((s) => `
                <article class="card list-card">
                  <div class="list-card-top">
                    <div>
                      <span class="eyebrow mono">${escapeHtml(s.codigo_sku)} | ${escapeHtml(TIPO_LABELS[s.tipo] || s.tipo)}</span>
                      <div><strong>${escapeHtml(s.nome_tecnico)}</strong></div>
                    </div>
                    <span class="badge ${s.alerta_ruptura ? 'badge-danger' : 'badge-ok'} mono">${s.estoque_atual} ${escapeHtml(s.unidade)}</span>
                  </div>
                  <div class="row-between form-hint mono">
                    <span>Mínimo: ${s.estoque_minimo}</span>
                    <span>CMP: <strong>${formatMoney(s.custo_medio_ponderado)}</strong></span>
                  </div>
                  <div class="list-card-actions">
                    <button type="button" class="btn btn-sm" data-edit-cat="${s.id}">Editar</button>
                    <button type="button" class="btn btn-sm btn-accent" data-adj-cat="${s.id}">Ajustar</button>
                  </div>
                </article>
              `).join('') || '<div class="empty-state"><strong>Sem produtos ou insumos</strong><span>Cadastre itens ou registre uma compra.</span></div>'}
            </div>
          </section>
        ` : ''}

        ${currentTab === 'combos' ? `
          <section class="cards-grid">
            ${combos.map((c) => `
              <article class="card card-pad auth-form">
                <div class="list-card-top">
                  <strong>${escapeHtml(c.nome)}</strong>
                  <span class="badge badge-ok mono">${fmtPct(c.margem_liquida_pct)} margem</span>
                </div>
                <p class="form-hint">${c.itens.map((i) => `${i.quantidade}x ${escapeHtml(i.abreviacao_balcao)}`).join(' + ')}</p>
                <div class="list-card-top">
                  <span class="mono">Avulso: ${formatMoney(c.soma_original)}</span>
                  <strong class="mono">Combo: ${formatMoney(c.preco_combo)}</strong>
                </div>
              </article>
            `).join('') || '<div class="card card-pad empty-state"><span>Nenhum combo ativo.</span></div>'}
          </section>
        ` : ''}

        ${currentTab === 'kardex' ? `
          <section class="card">
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>Data/Hora</th><th>Item</th><th>Movimento</th><th>Qtd</th><th>Antes -> Depois</th><th>CMP</th><th>Motivo</th></tr></thead>
              <tbody>
                ${movs.map((m) => `
                  <tr>
                    <td class="mono">${escapeHtml(fmtDateTime(m.criado_em))}</td>
                    <td><strong>${escapeHtml(m.abreviacao_balcao)}</strong></td>
                    <td><span class="badge">${escapeHtml(MOV_LABELS[m.tipo_movimento] || m.tipo_movimento)}</span></td>
                    <td class="mono">${m.quantidade}</td>
                    <td class="mono">${m.estoque_anterior} -> ${m.estoque_posterior}</td>
                    <td class="mono">${formatMoney(m.cmp_novo)}</td>
                    <td class="form-hint">${escapeHtml(m.observacao || '')}</td>
                  </tr>
                `).join('') || '<tr><td colspan="7" class="form-hint">Sem movimentações ainda.</td></tr>'}
              </tbody>
            </table></div>
            <div class="list-cards-mobile">
              ${movs.map((m) => `
                <article class="card list-card">
                  <div class="list-card-top">
                    <strong>${escapeHtml(m.abreviacao_balcao)}</strong>
                    <span class="badge">${escapeHtml(MOV_LABELS[m.tipo_movimento] || m.tipo_movimento)}</span>
                  </div>
                  <div class="row-between form-hint mono">
                    <span>${escapeHtml(fmtDateTime(m.criado_em))}</span>
                    <span>Qtd: ${m.quantidade} (${m.estoque_anterior} -> ${m.estoque_posterior})</span>
                  </div>
                  <div class="row-between form-hint">
                    <span>${escapeHtml(m.observacao || 'Sem observação')}</span>
                    <strong class="mono">CMP ${formatMoney(m.cmp_novo)}</strong>
                  </div>
                </article>
              `).join('') || '<div class="empty-state"><strong>Sem movimentações</strong><span>As entradas e baixas de estoque aparecerão aqui.</span></div>'}
            </div>
          </section>
        ` : ''}
      `;

      const reload = () => renderCatalogView(container);
      for (const b of container.querySelectorAll('[data-cat-tab]')) {
        b.addEventListener('click', () => { currentTab = b.getAttribute('data-cat-tab'); reload(); });
      }
      container.querySelector('#btn-cat-new').addEventListener('click', () => openItemModal(null, insumos, data.operation_mode, reload));
      container.querySelector('#btn-cat-buy').addEventListener('click', () => {
        if (estoque.length === 0) {
          Toast.show('Cadastre um produto ou insumo antes de registrar uma compra.', 'warning');
          return;
        }
        openPurchaseModal(estoque, reload);
      });
      container.querySelector('#btn-cat-combo').addEventListener('click', () => {
        const sellable = items.filter((i) => i.tipo !== 'INSUMO');
        if (sellable.length === 0) {
          Toast.show('Cadastre ao menos um serviço ou produto antes de criar um combo.', 'warning');
          return;
        }
        openComboModal(sellable, data.operation_mode, reload);
      });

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
          const nova = await ActionDialog.prompt({
            title: `Ajustar ${it.nome_tecnico}`,
            label: `Nova quantidade em estoque (atual: ${it.estoque_atual} ${it.unidade})`,
            inputType: 'text',
            placeholder: 'Ex: 10 ou 2,5',
            minLength: 1
          });
          if (nova === null) return;
          const novaQtd = pQty(nova);
          if (!Number.isFinite(novaQtd) || novaQtd < 0) {
            Toast.show('Quantidade inválida para ajuste de estoque.', 'warning');
            return;
          }
          const motivo = await ActionDialog.prompt({ title: 'Motivo do Ajuste', label: 'Justificativa (mín. 3 caracteres)', minLength: 3 });
          if (!motivo) return;
          b.disabled = true;
          try {
            await global.CTI_API.post('/api/catalog/adjust', { item_id: it.id, nova_quantidade: novaQtd, motivo });
            Toast.show('Estoque ajustado.', 'ok');
            reload();
          } catch (err) {
            Toast.show(err.message, 'danger');
            b.disabled = false;
          }
        });
      }
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  global.CTI_VIEW_CATALOG = { renderCatalogView };
})(window);
