(function attachCatalogItemModal(global) {
  'use strict';

  const MOV_LABELS = {
    ENTRADA_COMPRA: 'Compra',
    BAIXA_BOM: 'Uso em OS',
    VENDA_PDV: 'Venda PDV',
    AJUSTE_MANUAL: 'Ajuste manual',
    ESTORNO: 'Estorno',
    ESTORNO_OS: 'Estorno OS',
    ESTORNO_PDV: 'Estorno PDV'
  };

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
  function fmtDateTime(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateTimeBr(v) : String(v || '-').slice(0, 16);
  }
  function fmtDate(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateBr(v) : String(v || '-').slice(0, 10);
  }

  function openPhotoZoom(url, title) {
    const { ModalManager, escapeHtml } = global.CTI_UI;
    ModalManager.open({
      size: 'md',
      title: title || 'Foto do Item',
      bodyHtml: `<div style="text-align:center;"><img src="${escapeHtml(url)}" alt="${escapeHtml(title || 'Foto')}" style="max-width:100%; max-height:68vh; border-radius:10px; border:1px solid var(--border-subtle);" /></div>`
    });
  }

  function open(opts = {}) {
    const { item = null, insumos = [], opMode = 'OPTICAL_ONLY', defaultTipo = 'SERVICO', initialTab = 'editar', onDone } = opts;
    const { ModalManager, ActionDialog, escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const isEdit = Boolean(item && item.id);
    const startTab = isEdit && initialTab === 'historico' ? 'historico' : 'editar';
    const tipo = item?.tipo || defaultTipo;
    const domDefault = opMode === 'CUTLERY_ONLY' ? 'CUTELARIA' : 'OPTICA';
    let bomLines = (item?.bom_itens || []).map((b) => ({
      insumo_id: b.insumo_id,
      nome: b.insumo_nome,
      unidade: b.insumo_unidade,
      cmp: Number(b.insumo_cmp || 0),
      quantidade: Number(b.quantidade_consumida || 1)
    }));
    let pendingPhotoBase64 = '';
    let activeTab = startTab;
    let historyData = null;

    ModalManager.open({
      size: 'lg',
      title: isEdit ? item.nome_tecnico : 'Novo Item',
      subtitle: isEdit ? `${item.codigo_sku || 'Sem código'} | ${item.tipo === 'SERVICO' ? 'Serviço' : (item.tipo === 'PRODUTO' ? 'Produto' : 'Insumo')}` : 'Cadastre serviço, produto ou insumo com código e foto opcionais',
      guardDirty: true,
      bodyHtml: `
        ${isEdit ? `
          <div class="cat-modal-tabs">
            <button type="button" class="btn btn-sm ${startTab === 'editar' ? 'btn-accent' : ''}" data-item-tab="editar">Dados / Edição</button>
            <button type="button" class="btn btn-sm ${startTab === 'historico' ? 'btn-accent' : ''}" data-item-tab="historico">Histórico, Resumo & Fotos</button>
          </div>
        ` : ''}

        <div data-item-pane="editar" style="${startTab === 'editar' ? '' : 'display:none;'}">
          <form id="form-cat-item" class="auth-form">
            <div class="grid-3">
              <div class="form-group">
                <label class="form-label" for="cat-tipo">Tipo</label>
                <select id="cat-tipo" class="form-select" ${isEdit ? 'disabled' : ''}>
                  <option value="SERVICO" ${tipo === 'SERVICO' ? 'selected' : ''}>Serviço</option>
                  <option value="PRODUTO" ${tipo === 'PRODUTO' ? 'selected' : ''}>Produto Balcão</option>
                  <option value="INSUMO" ${tipo === 'INSUMO' ? 'selected' : ''}>Insumo (uso interno)</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="cat-dom">Área</label>
                <select id="cat-dom" class="form-select">
                  ${opMode !== 'CUTLERY_ONLY' ? `<option value="OPTICA" ${(item?.dominio || domDefault) === 'OPTICA' ? 'selected' : ''}>Óptica</option>` : ''}
                  ${opMode !== 'OPTICAL_ONLY' ? `<option value="CUTELARIA" ${(item?.dominio || domDefault) === 'CUTELARIA' ? 'selected' : ''}>Cutelaria</option>` : ''}
                  <option value="AMBOS" ${item?.dominio === 'AMBOS' ? 'selected' : ''}>Ambos</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="cat-sku">Código / SKU</label>
                <input id="cat-sku" class="form-control mono" type="text" maxlength="40" placeholder="Auto se vazio" value="${escapeHtml(item?.codigo_sku || '')}" />
              </div>
            </div>

            <div class="grid-2">
              <div class="form-group">
                <label class="form-label" for="cat-nome">Nome do Item</label>
                <input id="cat-nome" class="form-control" type="text" value="${escapeHtml(item?.nome_tecnico || '')}" data-autofocus required />
              </div>
              <div class="form-group">
                <label class="form-label" for="cat-abrev">Nome Curto (Balcão)</label>
                <input id="cat-abrev" class="form-control" type="text" value="${escapeHtml(item?.abreviacao_balcao || '')}" />
              </div>
            </div>

            <div class="grid-3">
              <div class="form-group" id="cat-preco-wrap" style="${tipo === 'INSUMO' ? 'display:none;' : ''}">
                <label class="form-label" for="cat-preco">Preço de Venda (R$)</label>
                <input id="cat-preco" class="form-control mono" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" value="${fmtMoneyIn(item?.preco_venda ?? 0)}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="cat-cmp">Custo / Custo Médio (R$)</label>
                <input id="cat-cmp" class="form-control mono" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" value="${fmtMoneyIn(item?.custo_medio_ponderado ?? 0)}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="cat-unid">Unidade</label>
                <input id="cat-unid" class="form-control mono" type="text" maxlength="10" placeholder="UN, PAR, ML..." value="${escapeHtml(item?.unidade || 'UN')}" />
              </div>
            </div>

            <div class="grid-3" id="cat-stock-fields" style="${tipo === 'SERVICO' ? 'display:none;' : ''}">
              <div class="form-group">
                <label class="form-label" for="cat-est">Estoque Atual</label>
                <input id="cat-est" class="form-control mono" type="text" inputmode="decimal" value="${item?.estoque_atual ?? 0}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="cat-min">Estoque Mínimo</label>
                <input id="cat-min" class="form-control mono" type="text" inputmode="decimal" value="${item?.estoque_minimo ?? 0}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="cat-gar-p">Garantia (dias)</label>
                <input id="cat-gar-p" class="form-control mono" type="number" min="0" value="${item?.garantia_dias ?? 90}" />
              </div>
            </div>

            <div class="grid-2" id="cat-srv-extra" style="${tipo === 'SERVICO' ? '' : 'display:none;'}">
              <div class="form-group">
                <label class="form-label" for="cat-gar-s">Garantia do Serviço (dias)</label>
                <input id="cat-gar-s" class="form-control mono" type="number" min="0" value="${item?.garantia_dias ?? 90}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="cat-sla">Tempo Médio (minutos)</label>
                <input id="cat-sla" class="form-control mono" type="number" min="0" value="${item?.sla_padrao_minutos ?? 60}" />
              </div>
            </div>

            <div id="cat-bom-box" class="disclosure-box" style="${tipo === 'SERVICO' ? '' : 'display:none;'}">
              <div class="row-between" style="margin-bottom:8px;">
                <strong>Materiais usados por serviço</strong>
                <span class="form-hint mono" id="cat-bom-cost">Custo materiais: R$ 0,00</span>
              </div>
              <div class="cat-picker" style="margin-bottom:8px;">
                <input id="cat-bom-search" class="form-control" type="text" autocomplete="off" placeholder="Digite para adicionar um insumo (ex: solda, plaqueta)..." />
                <div id="cat-bom-results" class="cat-picker-results"></div>
              </div>
              <div id="cat-bom-list" class="cat-lines-list" style="max-height:160px;"></div>
            </div>

            <div class="disclosure-box">
              <div class="row-between" style="gap:10px; flex-wrap:wrap;">
                <div class="cat-item-cell">
                  <div id="cat-edit-photo-prev">
                    ${item?.foto_ativa_url
                      ? `<img src="${escapeHtml(item.foto_ativa_url)}" class="cat-card-photo" alt="Foto ativa" />`
                      : `<span class="cat-card-photo-empty">${icon('image')}</span>`}
                  </div>
                  <div>
                    <strong>Foto principal (opcional)</strong>
                    <div class="form-hint">Reduzida automaticamente em WebP leve (entra no backup).</div>
                  </div>
                </div>
                <div class="module-actions">
                  <label class="btn btn-sm" style="cursor:pointer;">
                    <span class="icon">${icon('upload')}</span>
                    <span>${item?.foto_ativa_url ? 'Trocar foto' : 'Enviar foto'}</span>
                    <input type="file" id="cat-edit-photo-file" accept="image/*" style="display:none;" />
                  </label>
                  ${isEdit ? `<button type="button" class="btn btn-sm" data-open-gallery>Gerenciar fotos (${Number(item?.total_fotos || 0)})</button>` : ''}
                </div>
              </div>
            </div>
          </form>
        </div>

        <div data-item-pane="historico" style="${startTab === 'historico' ? '' : 'display:none;'}">
          <div id="cat-hist-body" class="auth-form">
            <p class="form-hint">Carregando histórico e resumo...</p>
          </div>
        </div>
      `,
      footerHtml: `
        <div class="row-between" style="width:100%; gap:8px;">
          <div>${isEdit ? `<button type="button" class="btn btn-sm" data-cat-del style="color:var(--status-danger);">Desativar</button>` : ''}</div>
          <div class="module-actions">
            <button type="button" class="btn" data-cat-cancel>Fechar</button>
            <button type="button" class="btn btn-accent" data-cat-save style="${startTab === 'editar' ? '' : 'display:none;'}">Salvar Item</button>
          </div>
        </div>
      `,
      onMount: (win, ctrl) => {
        const tipoSel = win.querySelector('#cat-tipo');
        const saveBtn = win.querySelector('[data-cat-save]');
        const bomListEl = win.querySelector('#cat-bom-list');
        const bomCostEl = win.querySelector('#cat-bom-cost');
        const histBody = win.querySelector('#cat-hist-body');
        const markFormDirty = () => win.querySelector('#cat-nome')?.dispatchEvent(new Event('input', { bubbles: true }));

        const renderBomList = () => {
          const totalCost = bomLines.reduce((acc, b) => acc + (b.quantidade * b.cmp), 0);
          bomCostEl.textContent = `Custo materiais: ${fmtMoney(totalCost)}`;
          if (bomLines.length === 0) {
            bomListEl.innerHTML = '<span class="form-hint">Nenhum material vinculado. Busque acima se este serviço consome insumos.</span>';
            return;
          }
          bomListEl.innerHTML = bomLines.map((b, idx) => `
            <div class="cat-combo-row">
              <div><strong>${escapeHtml(b.nome)}</strong><div class="form-hint mono">${escapeHtml(b.unidade)} | Custo: ${fmtMoney(b.cmp)}</div></div>
              <input type="text" inputmode="decimal" class="form-control mono" style="min-height:32px;" data-bom-qty="${idx}" value="${String(b.quantidade).replace('.', ',')}" />
              <span class="mono form-hint">${fmtMoney(b.quantidade * b.cmp)}</span>
              <button type="button" class="btn btn-sm" data-bom-rm="${idx}" title="Remover">${icon('close')}</button>
            </div>
          `).join('');
        };

        const renderHistoryPane = (h) => {
          const r = h.resumo;
          const isSrv = r.tipo === 'SERVICO';
          const isProd = r.tipo === 'PRODUTO';
          const fotos = h.fotos || [];
          const movs = h.movimentacoes || [];
          const osList = h.ultimas_os || [];

          const cardsHtml = isSrv
            ? `
              <div class="cat-summary-cell"><span class="eyebrow">Executados (30d)</span><strong class="mono">${r.vendidos_30d}</strong><span class="form-hint">Total: ${r.total_execucoes}</span></div>
              <div class="cat-summary-cell"><span class="eyebrow">Retorno (30d)</span><strong class="mono">${fmtMoney(r.receita_30d)}</strong><span class="form-hint">Lucro: ${fmtMoney(r.lucro_30d)}</span></div>
              <div class="cat-summary-cell"><span class="eyebrow">Previsão mensal</span><strong class="mono">${r.previsao_mensal_qtd}x</strong><span class="form-hint">${fmtMoney(r.retorno_estimado_30d)}</span></div>
              <div class="cat-summary-cell"><span class="eyebrow">Custo materiais</span><strong class="mono">${fmtMoney(r.custo_unitario_atual)}</strong><span class="form-hint">Por execução</span></div>
            `
            : `
              <div class="cat-summary-cell"><span class="eyebrow">Em estoque</span><strong class="mono">${r.estoque_atual} ${escapeHtml(r.unidade)}</strong><span class="form-hint">Mínimo: ${r.estoque_minimo}</span></div>
              <div class="cat-summary-cell"><span class="eyebrow">Capital investido</span><strong class="mono">${fmtMoney(r.capital_investido)}</strong><span class="form-hint">No estoque atual</span></div>
              <div class="cat-summary-cell"><span class="eyebrow">Retorno estimado</span><strong class="mono">${isProd ? fmtMoney(r.retorno_estimado) : 'Uso interno'}</strong><span class="form-hint">${isProd ? `Lucro pot.: ${fmtMoney(r.lucro_estimado_estoque)}` : 'Consumido em serviços'}</span></div>
              <div class="cat-summary-cell"><span class="eyebrow">${isProd ? 'Vendidos (30d)' : 'Usados (30d)'}</span><strong class="mono">${r.vendidos_30d} ${escapeHtml(r.unidade)}</strong><span class="form-hint">${r.previsao_dias_estoque === null ? 'Sem consumo recente' : `Dura ~${r.previsao_dias_estoque} dia(s)`}</span></div>
            `;

          histBody.innerHTML = `
            <div class="cat-summary-strip">${cardsHtml}</div>
            <div class="disclosure-box auth-form">
              <div class="row-between" style="flex-wrap:wrap; gap:8px;">
                <strong>Fotos do Item (${fotos.length})</strong>
                <label class="btn btn-sm btn-accent" style="cursor:pointer;">
                  <span class="icon">${icon('plus')}</span>
                  <span>Adicionar foto</span>
                  <input type="file" id="cat-hist-photo-file" accept="image/*" style="display:none;" />
                </label>
              </div>
              ${fotos.length === 0
                ? '<span class="form-hint">Nenhuma foto salva ainda. Envie fotos leves (WebP automático) e escolha qual fica ativa.</span>'
                : `<div class="cat-photo-grid">
                    ${fotos.map((f) => `
                      <div class="cat-photo-tile ${f.eh_ativa ? 'is-active' : ''}">
                        <img src="${escapeHtml(f.url)}" alt="Foto" data-zoom-photo="${escapeHtml(f.url)}" />
                        <div class="cat-photo-actions">
                          ${f.eh_ativa
                            ? '<span class="badge badge-ok" style="font-size:10px;">Ativa</span>'
                            : `<button type="button" class="btn btn-sm" style="padding:2px 6px; font-size:10.5px;" data-activate-photo="${f.id}">Usar</button>`}
                          <button type="button" class="btn btn-sm" style="padding:2px 6px; color:var(--status-danger);" data-delete-photo="${f.id}" title="Excluir">${icon('trash')}</button>
                        </div>
                      </div>
                    `).join('')}
                  </div>`}
            </div>
            ${h.servicos_vinculados?.length ? `
              <div class="disclosure-box">
                <strong>Usado nos serviços</strong>
                <div class="form-hint" style="margin-top:6px;">${h.servicos_vinculados.map((s) => `${escapeHtml(s.nome_tecnico)} (${s.quantidade_consumida}x)`).join(' | ')}</div>
              </div>
            ` : ''}
            ${osList.length > 0 ? `
              <div class="disclosure-box">
                <strong>Últimas OS com este item</strong>
                <div class="table-wrap" style="margin-top:6px; max-height:170px; overflow-y:auto;">
                  <table class="data-table">
                    <thead><tr><th>OS</th><th>Cliente</th><th>Data</th><th>Qtd</th><th>Total</th></tr></thead>
                    <tbody>
                      ${osList.map((o) => `<tr><td class="mono">${escapeHtml(o.codigo_os)}</td><td>${escapeHtml(o.cliente_nome || '-')}</td><td class="mono">${fmtDate(o.entregue_em || o.criado_em)}</td><td class="mono">${o.quantidade}</td><td class="mono">${fmtMoney(o.valor_total)}</td></tr>`).join('')}
                    </tbody>
                  </table>
                </div>
              </div>
            ` : ''}
            ${!isSrv ? `
              <div class="disclosure-box">
                <strong>Histórico de Movimentações (${movs.length})</strong>
                <div class="table-wrap" style="margin-top:6px; max-height:180px; overflow-y:auto;">
                  <table class="data-table">
                    <thead><tr><th>Data</th><th>Tipo</th><th>Qtd</th><th>Antes -> Depois</th><th>Motivo</th></tr></thead>
                    <tbody>
                      ${movs.map((m) => `<tr><td class="mono">${fmtDateTime(m.criado_em)}</td><td><span class="badge">${escapeHtml(MOV_LABELS[m.tipo_movimento] || m.tipo_movimento)}</span></td><td class="mono">${m.quantidade}</td><td class="mono">${m.estoque_anterior} -> ${m.estoque_posterior}</td><td class="form-hint">${escapeHtml(m.observacao || m.codigo_os || '-')}</td></tr>`).join('') || '<tr><td colspan="5" class="form-hint">Sem movimentações ainda.</td></tr>'}
                    </tbody>
                  </table>
                </div>
              </div>
            ` : ''}
          `;

          const fileInp = histBody.querySelector('#cat-hist-photo-file');
          if (fileInp) {
            fileInp.addEventListener('change', async () => {
              const file = fileInp.files?.[0];
              if (!file) return;
              try {
                const webp = await global.CTI_WEBP.compressFileToWebP(file, 640, 0.78);
                await global.CTI_API.post(`/api/catalog/items/${item.id}/photos`, { content_base64: webp, definir_ativa: true });
                Toast.show('Foto adicionada e definida como ativa.', 'ok');
                await loadHistory(true);
                if (onDone) onDone();
              } catch (err) {
                Toast.show(err.message, 'danger');
              }
            });
          }
          for (const img of histBody.querySelectorAll('[data-zoom-photo]')) {
            img.addEventListener('click', () => openPhotoZoom(img.getAttribute('data-zoom-photo'), item.nome_tecnico));
          }
          for (const b of histBody.querySelectorAll('[data-activate-photo]')) {
            b.addEventListener('click', async () => {
              if (b.disabled) return;
              b.disabled = true;
              try {
                await global.CTI_API.post(`/api/catalog/items/${item.id}/photos/${b.getAttribute('data-activate-photo')}/activate`, {});
                Toast.show('Foto ativa atualizada.', 'ok');
                await loadHistory(true);
                if (onDone) onDone();
              } catch (err) { Toast.show(err.message, 'danger'); b.disabled = false; }
            });
          }
          for (const b of histBody.querySelectorAll('[data-delete-photo]')) {
            b.addEventListener('click', async () => {
              if (b.disabled) return;
              const ok = await ActionDialog.confirm({ title: 'Excluir Foto', message: 'Remover esta foto do item?', confirmLabel: 'Excluir', danger: true });
              if (!ok) return;
              b.disabled = true;
              try {
                await global.CTI_API.del(`/api/catalog/items/${item.id}/photos/${b.getAttribute('data-delete-photo')}`);
                Toast.show('Foto removida.', 'ok');
                await loadHistory(true);
                if (onDone) onDone();
              } catch (err) { Toast.show(err.message, 'danger'); b.disabled = false; }
            });
          }
        };

        const loadHistory = async (force = false) => {
          if (!isEdit) return;
          if (!force && historyData) { renderHistoryPane(historyData); return; }
          try {
            historyData = await global.CTI_API.get(`/api/catalog/items/${item.id}/history`);
            renderHistoryPane(historyData);
          } catch (err) {
            histBody.innerHTML = `<p class="form-error">${escapeHtml(err.message)}</p>`;
          }
        };

        const switchTab = (tab) => {
          activeTab = tab;
          for (const b of win.querySelectorAll('[data-item-tab]')) {
            b.classList.toggle('btn-accent', b.getAttribute('data-item-tab') === tab);
          }
          for (const p of win.querySelectorAll('[data-item-pane]')) {
            p.style.display = p.getAttribute('data-item-pane') === tab ? '' : 'none';
          }
          saveBtn.style.display = tab === 'editar' ? '' : 'none';
          if (tab === 'historico' && !historyData) loadHistory();
        };

        for (const b of win.querySelectorAll('[data-item-tab]')) {
          b.addEventListener('click', () => switchTab(b.getAttribute('data-item-tab')));
        }
        win.querySelector('[data-open-gallery]')?.addEventListener('click', () => switchTab('historico'));

        const syncTipoVisibility = () => {
          const t = tipoSel.value;
          win.querySelector('#cat-preco-wrap').style.display = t === 'INSUMO' ? 'none' : '';
          win.querySelector('#cat-stock-fields').style.display = t === 'SERVICO' ? 'none' : '';
          win.querySelector('#cat-srv-extra').style.display = t === 'SERVICO' ? '' : 'none';
          win.querySelector('#cat-bom-box').style.display = t === 'SERVICO' ? '' : 'none';
        };
        tipoSel.addEventListener('change', syncTipoVisibility);

        const bomSearch = win.querySelector('#cat-bom-search');
        const bomResults = win.querySelector('#cat-bom-results');
        global.CTI_CATALOG_CTRL.createSmartPicker(bomSearch, bomResults, {
          getOptions: () => insumos.map((ins) => ({
            ...ins,
            searchText: `${ins.nome_tecnico} ${ins.abreviacao_balcao} ${ins.codigo_sku}`
          })),
          renderOption: (ins) => `<span><strong>${escapeHtml(ins.nome_tecnico)}</strong> <span class="form-hint mono">${escapeHtml(ins.codigo_sku || '')}</span></span><span class="mono form-hint">${fmtMoney(ins.custo_medio_ponderado)} / ${escapeHtml(ins.unidade)}</span>`,
          onPick: (ins) => {
            const idx = bomLines.findIndex((b) => b.insumo_id === ins.id);
            if (idx >= 0) bomLines[idx].quantidade += 1;
            else bomLines.push({ insumo_id: ins.id, nome: ins.nome_tecnico, unidade: ins.unidade, cmp: Number(ins.custo_medio_ponderado || 0), quantidade: 1 });
            renderBomList();
            markFormDirty();
          }
        });

        bomListEl.addEventListener('input', (ev) => {
          const inp = ev.target.closest('[data-bom-qty]');
          if (!inp) return;
          const idx = Number(inp.getAttribute('data-bom-qty'));
          const q = pQty(inp.value);
          if (bomLines[idx] && Number.isFinite(q) && q >= 0) {
            bomLines[idx].quantidade = q;
            const totalCost = bomLines.reduce((acc, b) => acc + (b.quantidade * b.cmp), 0);
            bomCostEl.textContent = `Custo materiais: ${fmtMoney(totalCost)}`;
          }
        });
        bomListEl.addEventListener('click', (ev) => {
          const rm = ev.target.closest('[data-bom-rm]');
          if (!rm) return;
          bomLines.splice(Number(rm.getAttribute('data-bom-rm')), 1);
          renderBomList();
          markFormDirty();
        });

        win.querySelector('#cat-edit-photo-file').addEventListener('change', async (ev) => {
          const file = ev.target.files?.[0];
          if (!file) return;
          try {
            pendingPhotoBase64 = await global.CTI_WEBP.compressFileToWebP(file, 640, 0.78);
            win.querySelector('#cat-edit-photo-prev').innerHTML = `<img src="${pendingPhotoBase64}" class="cat-card-photo" alt="Prévia" />`;
            markFormDirty();
          } catch (err) { Toast.show(err.message, 'danger'); }
        });

        const submit = async () => {
          const nomeTecnico = win.querySelector('#cat-nome').value.trim();
          if (nomeTecnico.length < 2) {
            Toast.show('Informe o nome com ao menos 2 caracteres.', 'warning');
            return;
          }
          const currentTipo = tipoSel.value;
          const estVal = pQty(win.querySelector('#cat-est').value);
          const minVal = pQty(win.querySelector('#cat-min').value);
          const garVal = currentTipo === 'SERVICO' ? Number(win.querySelector('#cat-gar-s').value || 90) : Number(win.querySelector('#cat-gar-p').value || 90);
          const payload = {
            tipo: currentTipo,
            dominio: win.querySelector('#cat-dom').value,
            codigo_sku: win.querySelector('#cat-sku').value.trim(),
            nome_tecnico: nomeTecnico,
            abreviacao_balcao: win.querySelector('#cat-abrev').value.trim(),
            preco_venda: pMoney(win.querySelector('#cat-preco').value),
            custo_medio_ponderado: pMoney(win.querySelector('#cat-cmp').value),
            unidade: win.querySelector('#cat-unid').value.trim() || 'UN',
            estoque_atual: Number.isFinite(estVal) ? estVal : 0,
            estoque_minimo: Number.isFinite(minVal) ? minVal : 0,
            garantia_dias: garVal,
            sla_padrao_minutos: Number(win.querySelector('#cat-sla').value || 60),
            bom_itens: currentTipo === 'SERVICO'
              ? bomLines.filter((b) => b.quantidade > 0).map((b) => ({ insumo_id: b.insumo_id, quantidade_consumida: b.quantidade }))
              : []
          };
          const orig = saveBtn.textContent;
          saveBtn.disabled = true;
          saveBtn.textContent = 'Salvando...';
          try {
            const res = isEdit
              ? await global.CTI_API.put(`/api/catalog/items/${item.id}`, payload)
              : await global.CTI_API.post('/api/catalog/items', payload);
            const savedId = res.item?.id || item?.id;
            if (pendingPhotoBase64 && savedId) {
              await global.CTI_API.post(`/api/catalog/items/${savedId}/photos`, { content_base64: pendingPhotoBase64, definir_ativa: true });
            }
            ctrl.markClean();
            ctrl.close();
            Toast.show('Item salvo com sucesso.', 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
            saveBtn.textContent = orig;
          }
        };

        win.querySelector('[data-cat-del]')?.addEventListener('click', async (ev) => {
          const delBtn = ev.currentTarget;
          if (delBtn.disabled) return;
          const ok = await ActionDialog.confirm({ title: 'Desativar Item', message: `Desativar "${item.nome_tecnico}" da listagem? O histórico será mantido.`, confirmLabel: 'Desativar', danger: true });
          if (!ok) return;
          delBtn.disabled = true;
          try {
            await global.CTI_API.del(`/api/catalog/items/${item.id}`);
            ctrl.markClean();
            ctrl.close();
            Toast.show('Item desativado.', 'ok');
            if (onDone) onDone();
          } catch (err) { Toast.show(err.message, 'danger'); delBtn.disabled = false; }
        });

        win.querySelector('[data-cat-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', submit);
        win.querySelector('#form-cat-item').addEventListener('submit', (e) => { e.preventDefault(); submit(); });

        renderBomList();
        if (activeTab === 'historico') loadHistory();
      }
    });
  }

  global.CTI_MODAL_CATALOG_ITEM = { open, openPhotoZoom };
})(window);
