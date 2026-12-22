(function attachCatalogView(global) {
  'use strict';

  let currentTab = 'servicos';
  let searchText = '';
  let estoqueFilter = 'ALL';
  let movTipoFilter = 'ALL';
  let movDateFrom = '';
  let movDateTo = '';
  let currentPage = 1;
  let colsOpen = false;
  let movSearchTimer = null;
  let movCtrl = null;
  let cachedCatalog = null;
  let cachedMovs = { items: [], total: 0, page: 1, pageSize: 20 };

  const SORT_OPTIONS = {
    servicos: [['nome', 'Nome'], ['sku', 'Código'], ['preco', 'Preço'], ['custo', 'Custo'], ['margem', 'Margem'], ['giro_30d', 'Executados 30d']],
    estoque: [['nome', 'Nome'], ['sku', 'Código'], ['estoque', 'Estoque'], ['minimo', 'Mínimo'], ['custo', 'Custo médio'], ['capital', 'Capital'], ['giro_30d', 'Saídas 30d']],
    combos: [['nome', 'Nome'], ['avulso', 'Soma avulsa'], ['preco', 'Preço combo'], ['economia', 'Economia'], ['margem', 'Margem']],
    kardex: [['criado_em', 'Data/Hora'], ['item', 'Item'], ['tipo_movimento', 'Movimento'], ['quantidade', 'Quantidade'], ['cmp_novo', 'Custo médio']]
  };

  const pQty = (v) => { const c = String(v ?? '').trim().replace(',', '.'); return c ? Number(c) : NaN; };

  function colSet(prefs, tab) {
    return new Set(prefs.columnsByTab[tab] || global.CTI_CATALOG_CTRL.defaultColumnsFor(tab));
  }

  function paginateClient(list, page, pageSize) {
    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const cur = Math.max(1, Math.min(totalPages, page));
    return { slice: list.slice((cur - 1) * pageSize, cur * pageSize), page: cur, total };
  }

  function onOutsideColsClick(ev) {
    if (!colsOpen) return;
    if (ev.target.closest('.cat-cols-anchor')) return;
    colsOpen = false;
    const slot = document.querySelector('#cat-cols-slot');
    if (slot) slot.innerHTML = '';
  }

  document.addEventListener('click', onOutsideColsClick);

  async function renderCatalogView(container, opts = {}) {
    const { icon } = global.CTI_ICONS;
    const { escapeHtml, ActionDialog, Toast } = global.CTI_UI;
    const ctrl = global.CTI_CATALOG_CTRL;
    const rnd = global.CTI_CATALOG_RENDER;
    const prefs = ctrl.loadPrefs();

    const navTarget = global.CTI_STATE?.state?.navTabTarget;
    if (navTarget?.route === 'catalogo' && navTarget.tab) {
      currentTab = navTarget.tab;
      currentPage = 1;
      global.CTI_STATE.setState({ navTabTarget: null });
    }

    const fetchMovements = async () => {
      if (movCtrl) movCtrl.abort();
      movCtrl = new AbortController();
      const sort = ctrl.getSort(prefs, 'kardex', 'criado_em', 'desc');
      const qs = new URLSearchParams({
        page: String(currentPage),
        pageSize: String(prefs.pageSize),
        search: searchText,
        tipo: movTipoFilter,
        sortBy: sort.by,
        sortDir: sort.dir
      });
      if (movDateFrom) qs.set('dateFrom', movDateFrom);
      if (movDateTo) qs.set('dateTo', movDateTo);
      try {
        cachedMovs = await global.CTI_API.get(`/api/catalog/movements?${qs.toString()}`, { signal: movCtrl.signal });
        return true;
      } catch (err) {
        if (err && (err.name === 'AbortError' || err.isAbort)) return false;
        Toast.show(err.message, 'danger');
        return false;
      }
    };

    const skipCatalogFetch = Boolean(opts.useCache && cachedCatalog);
    if (!cachedCatalog) container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando Serviços & Estoque...');

    try {
      if (!skipCatalogFetch) cachedCatalog = await global.CTI_API.get('/api/catalog');
      if (currentTab === 'kardex') await fetchMovements();
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
      return;
    }

    const paintList = () => {
      const listSlot = container.querySelector('#cat-list-slot');
      const pgSlot = container.querySelector('#cat-pg-slot');
      if (!listSlot || !pgSlot || !cachedCatalog) return;

      const items = cachedCatalog.items || [];
      const servicos = items.filter((i) => i.tipo === 'SERVICO');
      let estoque = items.filter((i) => i.tipo !== 'SERVICO');
      if (estoqueFilter === 'RUPTURA') estoque = estoque.filter((i) => i.alerta_ruptura);
      else if (estoqueFilter === 'PRODUTO') estoque = estoque.filter((i) => i.tipo === 'PRODUTO');
      else if (estoqueFilter === 'INSUMO') estoque = estoque.filter((i) => i.tipo === 'INSUMO');

      const combos = cachedCatalog.combos || [];
      const cols = colSet(prefs, currentTab);
      const effectiveMode = global.innerWidth < 768 && prefs.viewMode === 'table' ? 'cards' : prefs.viewMode;
      let total = 0;

      if (currentTab === 'servicos') {
        const sort = ctrl.getSort(prefs, 'servicos', 'nome', 'asc');
        const filtered = ctrl.filterAndSort(servicos, searchText, sort, {
          searchText: (s) => `${s.nome_tecnico} ${s.abreviacao_balcao} ${s.codigo_sku} ${s.bom_itens.map((b) => b.insumo_nome).join(' ')}`,
          getValue: (s, k) => ({ sku: s.codigo_sku, nome: s.nome_tecnico, preco: s.preco_venda, custo: s.custo_efetivo, margem: s.margem_pct, giro_30d: s.giro_30d }[k] ?? s.nome_tecnico)
        });
        const pg = paginateClient(filtered, currentPage, prefs.pageSize);
        currentPage = pg.page; total = pg.total;
        listSlot.innerHTML = rnd.renderServicos(pg.slice, cols, sort, effectiveMode);
      } else if (currentTab === 'estoque') {
        const sort = ctrl.getSort(prefs, 'estoque', 'nome', 'asc');
        const filtered = ctrl.filterAndSort(estoque, searchText, sort, {
          searchText: (s) => `${s.nome_tecnico} ${s.abreviacao_balcao} ${s.codigo_sku} ${rnd.TIPO_LABELS[s.tipo] || ''}`,
          getValue: (s, k) => ({
            sku: s.codigo_sku, nome: s.nome_tecnico, estoque: s.estoque_atual, minimo: s.estoque_minimo,
            custo: s.custo_medio_ponderado, capital: Math.max(0, s.estoque_atual) * s.custo_medio_ponderado, giro_30d: s.giro_30d
          }[k] ?? s.nome_tecnico)
        });
        const pg = paginateClient(filtered, currentPage, prefs.pageSize);
        currentPage = pg.page; total = pg.total;
        listSlot.innerHTML = rnd.renderEstoque(pg.slice, cols, sort, effectiveMode);
      } else if (currentTab === 'combos') {
        const sort = ctrl.getSort(prefs, 'combos', 'nome', 'asc');
        const filtered = ctrl.filterAndSort(combos, searchText, sort, {
          searchText: (c) => `${c.nome} ${c.codigo_combo || ''} ${c.itens.map((i) => i.nome_tecnico).join(' ')}`,
          getValue: (c, k) => ({ nome: c.nome, avulso: c.soma_original, preco: c.preco_combo, economia: c.economia_gerada, margem: c.margem_liquida_pct }[k] ?? c.nome)
        });
        const pg = paginateClient(filtered, currentPage, prefs.pageSize);
        currentPage = pg.page; total = pg.total;
        listSlot.innerHTML = rnd.renderCombos(pg.slice, cols, sort, effectiveMode);
      } else {
        const sort = ctrl.getSort(prefs, 'kardex', 'criado_em', 'desc');
        total = Number(cachedMovs.total || 0);
        currentPage = Number(cachedMovs.page || 1);
        listSlot.innerHTML = rnd.renderMovs(cachedMovs.items || [], cols, sort, effectiveMode);
      }

      pgSlot.innerHTML = global.CTI_PAGINATION
        ? global.CTI_PAGINATION.renderHtml({ page: currentPage, pageSize: prefs.pageSize, total })
        : '';

      const reload = () => renderCatalogView(container);
      const insumos = items.filter((i) => i.tipo === 'INSUMO');
      const sellable = items.filter((i) => i.tipo !== 'INSUMO');

      for (const btn of listSlot.querySelectorAll('[data-cat-sort]')) {
        btn.addEventListener('click', async () => {
          const key = btn.getAttribute('data-cat-sort');
          const cur = ctrl.getSort(prefs, currentTab, currentTab === 'kardex' ? 'criado_em' : 'nome', currentTab === 'kardex' ? 'desc' : 'asc');
          prefs.sortByTab[currentTab] = { by: key, dir: cur.by === key && cur.dir === 'asc' ? 'desc' : 'asc' };
          ctrl.savePrefs(prefs);
          currentPage = 1;
          if (currentTab === 'kardex') await fetchMovements();
          const sortSel = container.querySelector('#cat-sort-sel');
          if (sortSel) sortSel.value = `${prefs.sortByTab[currentTab].by}:${prefs.sortByTab[currentTab].dir}`;
          paintList();
        });
      }
      for (const img of listSlot.querySelectorAll('[data-zoom-img]')) {
        img.addEventListener('click', () => global.CTI_MODAL_CATALOG_ITEM.openPhotoZoom(img.getAttribute('data-zoom-img'), img.getAttribute('data-zoom-title')));
      }
      for (const b of listSlot.querySelectorAll('[data-edit-cat]')) {
        b.addEventListener('click', () => {
          const it = items.find((x) => x.id === Number(b.getAttribute('data-edit-cat')));
          if (it) global.CTI_MODAL_CATALOG_ITEM.open({ item: it, insumos, opMode: cachedCatalog.operation_mode, initialTab: 'editar', onDone: reload });
        });
      }
      for (const b of listSlot.querySelectorAll('[data-hist-cat]')) {
        b.addEventListener('click', () => {
          const it = items.find((x) => x.id === Number(b.getAttribute('data-hist-cat')));
          if (it) global.CTI_MODAL_CATALOG_ITEM.open({ item: it, insumos, opMode: cachedCatalog.operation_mode, initialTab: 'historico', onDone: reload });
        });
      }
      for (const b of listSlot.querySelectorAll('[data-adj-cat]')) {
        b.addEventListener('click', async () => {
          const it = items.find((x) => x.id === Number(b.getAttribute('data-adj-cat')));
          if (!it || b.disabled) return;
          b.disabled = true;
          const nova = await ActionDialog.prompt({ title: `Ajustar ${it.nome_tecnico}`, label: `Nova quantidade (atual: ${it.estoque_atual} ${it.unidade})`, inputType: 'text', placeholder: 'Ex: 10 ou 2,5', minLength: 1 });
          if (nova === null) { b.disabled = false; return; }
          const novaQtd = pQty(nova);
          if (!Number.isFinite(novaQtd) || novaQtd < 0) { Toast.show('Quantidade inválida.', 'warning'); b.disabled = false; return; }
          const motivo = await ActionDialog.prompt({ title: 'Motivo do Ajuste', label: 'Justificativa (mín. 3 caracteres)', minLength: 3 });
          if (!motivo) { b.disabled = false; return; }
          try {
            await global.CTI_API.post('/api/catalog/adjust', { item_id: it.id, nova_quantidade: novaQtd, motivo });
            Toast.show('Estoque ajustado.', 'ok');
            reload();
          } catch (err) { Toast.show(err.message, 'danger'); b.disabled = false; }
        });
      }
      for (const b of listSlot.querySelectorAll('[data-edit-combo]')) {
        b.addEventListener('click', () => {
          const c = combos.find((x) => x.id === Number(b.getAttribute('data-edit-combo')));
          if (c) global.CTI_MODAL_CATALOG_OPS.openComboModal(c, sellable, cachedCatalog.operation_mode, reload);
        });
      }
      for (const b of listSlot.querySelectorAll('[data-del-combo]')) {
        b.addEventListener('click', async () => {
          const c = combos.find((x) => x.id === Number(b.getAttribute('data-del-combo')));
          if (!c || b.disabled) return;
          b.disabled = true;
          const ok = await ActionDialog.confirm({ title: 'Desativar Combo', message: `Desativar "${c.nome}"?`, confirmLabel: 'Desativar', danger: true });
          if (!ok) { b.disabled = false; return; }
          try {
            await global.CTI_API.del(`/api/catalog/combos/${c.id}`);
            Toast.show('Combo desativado.', 'ok');
            reload();
          } catch (err) { Toast.show(err.message, 'danger'); b.disabled = false; }
        });
      }
    };

    const items = cachedCatalog.items || [];
    const k = cachedCatalog.kpis || {};
    const curSort = ctrl.getSort(prefs, currentTab, currentTab === 'kardex' ? 'criado_em' : 'nome', currentTab === 'kardex' ? 'desc' : 'asc');
    const sortOpts = SORT_OPTIONS[currentTab] || SORT_OPTIONS.servicos;

    container.innerHTML = `
      <div class="module-toolbar">
        <div class="module-tabs" style="border-bottom:none; padding-bottom:0;">
          <button type="button" class="module-tab-btn ${currentTab === 'servicos' ? 'active' : ''}" data-cat-tab="servicos">Serviços & Materiais (${k.totalServicos || 0})</button>
          <button type="button" class="module-tab-btn ${currentTab === 'estoque' ? 'active' : ''}" data-cat-tab="estoque">Produtos & Insumos (${(k.totalProdutos || 0) + (k.totalInsumos || 0)})</button>
          <button type="button" class="module-tab-btn ${currentTab === 'combos' ? 'active' : ''}" data-cat-tab="combos">Combos (${k.totalCombos || 0})</button>
          <button type="button" class="module-tab-btn ${currentTab === 'kardex' ? 'active' : ''}" data-cat-tab="kardex">Movimentações (${k.totalMovimentacoes || 0})</button>
        </div>
        <div class="module-actions">
          ${k.rupturas > 0
            ? `<button type="button" class="badge badge-warn mono" id="btn-cat-ruptura" style="cursor:pointer;" title="Ver itens em falta">Em falta: ${k.rupturas}</button>`
            : `<span class="badge badge-ok mono">Em falta: 0</span>`}
          <button type="button" class="btn" id="btn-cat-buy">Registrar Compra</button>
          <button type="button" class="btn" id="btn-cat-combo">+ Combo</button>
          <button type="button" class="btn btn-accent" id="btn-cat-new"><span class="icon">${icon('plus')}</span><span>Novo Item</span></button>
        </div>
      </div>

      <section class="card">
        <div class="cat-control-bar">
          <div class="cat-search-group">
            <div class="cat-search-wrap">
              <span class="cat-search-ico">${icon('search')}</span>
              <input id="cat-search-inp" class="form-control" type="search" value="${escapeHtml(searchText)}" placeholder="Buscar nome, código ou material..." />
            </div>
            ${currentTab === 'estoque' ? `
              <select id="cat-est-filter" class="form-select" style="width:auto; min-width:140px;">
                <option value="ALL" ${estoqueFilter === 'ALL' ? 'selected' : ''}>Todos os itens</option>
                <option value="RUPTURA" ${estoqueFilter === 'RUPTURA' ? 'selected' : ''}>Em falta / baixo</option>
                <option value="PRODUTO" ${estoqueFilter === 'PRODUTO' ? 'selected' : ''}>Só Produtos</option>
                <option value="INSUMO" ${estoqueFilter === 'INSUMO' ? 'selected' : ''}>Só Insumos</option>
              </select>
            ` : ''}
            ${currentTab === 'kardex' ? `
              <select id="cat-mov-tipo" class="form-select" style="width:auto; min-width:135px;">
                <option value="ALL" ${movTipoFilter === 'ALL' ? 'selected' : ''}>Todos tipos</option>
                ${Object.entries(rnd.MOV_LABELS).map(([val, lbl]) => `<option value="${val}" ${movTipoFilter === val ? 'selected' : ''}>${lbl}</option>`).join('')}
              </select>
              <input id="cat-mov-from" type="date" class="form-control mono" style="width:auto;" value="${escapeHtml(movDateFrom)}" title="Data inicial" />
              <input id="cat-mov-to" type="date" class="form-control mono" style="width:auto;" value="${escapeHtml(movDateTo)}" title="Data final" />
            ` : ''}
          </div>
          <div class="cat-tools-group">
            <select id="cat-sort-sel" class="form-select" style="width:auto; min-width:155px;" title="Ordenar por">
              ${sortOpts.map(([val, lbl]) => `
                <option value="${val}:asc" ${curSort.by === val && curSort.dir === 'asc' ? 'selected' : ''}>${lbl} (A-Z / menor)</option>
                <option value="${val}:desc" ${curSort.by === val && curSort.dir === 'desc' ? 'selected' : ''}>${lbl} (Z-A / maior)</option>
              `).join('')}
            </select>
            <div class="cat-cols-anchor">
              <button type="button" class="btn btn-sm" id="btn-cat-cols"><span class="icon">${icon('columns')}</span><span>Colunas</span></button>
              <div id="cat-cols-slot">${colsOpen ? ctrl.renderColumnsPanel(currentTab, prefs) : ''}</div>
            </div>
            <div class="cat-view-toggle" role="group" aria-label="Modo de exibição">
              <button type="button" class="cat-view-btn ${prefs.viewMode === 'table' ? 'is-active' : ''}" data-cat-mode="table" title="Tabela"><span class="icon">${icon('table')}</span></button>
              <button type="button" class="cat-view-btn ${prefs.viewMode === 'cards' ? 'is-active' : ''}" data-cat-mode="cards" title="Cards"><span class="icon">${icon('grid')}</span></button>
              <button type="button" class="cat-view-btn ${prefs.viewMode === 'compact' ? 'is-active' : ''}" data-cat-mode="compact" title="Lista compacta"><span class="icon">${icon('list')}</span></button>
            </div>
          </div>
        </div>
        <div id="cat-list-slot"></div>
        <div id="cat-pg-slot" class="cat-pagination-wrap"></div>
      </section>
    `;

    const reload = () => renderCatalogView(container);
    const insumos = items.filter((i) => i.tipo === 'INSUMO');
    const estoqueAll = items.filter((i) => i.tipo !== 'SERVICO');
    const sellable = items.filter((i) => i.tipo !== 'INSUMO');

    for (const b of container.querySelectorAll('[data-cat-tab]')) {
      b.addEventListener('click', () => {
        const nextTab = b.getAttribute('data-cat-tab');
        if (!nextTab || nextTab === currentTab) return;
        currentTab = nextTab;
        currentPage = 1;
        colsOpen = false;
        renderCatalogView(container, { useCache: true });
      });
    }
    container.querySelector('#btn-cat-ruptura')?.addEventListener('click', () => {
      currentTab = 'estoque';
      estoqueFilter = 'RUPTURA';
      currentPage = 1;
      colsOpen = false;
      renderCatalogView(container, { useCache: true });
    });
    container.querySelector('#btn-cat-new').addEventListener('click', () => {
      global.CTI_MODAL_CATALOG_ITEM.open({ insumos, opMode: cachedCatalog.operation_mode, defaultTipo: currentTab === 'estoque' ? 'INSUMO' : 'SERVICO', onDone: reload });
    });
    container.querySelector('#btn-cat-buy').addEventListener('click', () => {
      if (estoqueAll.length === 0) { Toast.show('Cadastre um produto ou insumo antes de registrar uma compra.', 'warning'); return; }
      global.CTI_MODAL_CATALOG_OPS.openPurchaseBatchModal(estoqueAll, reload);
    });
    container.querySelector('#btn-cat-combo').addEventListener('click', () => {
      if (sellable.length === 0) { Toast.show('Cadastre ao menos um serviço ou produto antes de criar um combo.', 'warning'); return; }
      global.CTI_MODAL_CATALOG_OPS.openComboModal(null, sellable, cachedCatalog.operation_mode, reload);
    });

    const searchEl = container.querySelector('#cat-search-inp');
    searchEl.addEventListener('input', () => {
      searchText = searchEl.value;
      currentPage = 1;
      if (currentTab === 'kardex') {
        clearTimeout(movSearchTimer);
        movSearchTimer = setTimeout(async () => { await fetchMovements(); paintList(); }, 180);
      } else {
        paintList();
      }
    });

    container.querySelector('#cat-est-filter')?.addEventListener('change', (ev) => { estoqueFilter = ev.target.value; currentPage = 1; paintList(); });
    container.querySelector('#cat-mov-tipo')?.addEventListener('change', async (ev) => { movTipoFilter = ev.target.value; currentPage = 1; await fetchMovements(); paintList(); });
    container.querySelector('#cat-mov-from')?.addEventListener('change', async (ev) => { movDateFrom = ev.target.value; currentPage = 1; await fetchMovements(); paintList(); });
    container.querySelector('#cat-mov-to')?.addEventListener('change', async (ev) => { movDateTo = ev.target.value; currentPage = 1; await fetchMovements(); paintList(); });
    container.querySelector('#cat-sort-sel').addEventListener('change', async (ev) => {
      const [by, dir] = String(ev.target.value).split(':');
      prefs.sortByTab[currentTab] = { by, dir };
      ctrl.savePrefs(prefs);
      currentPage = 1;
      if (currentTab === 'kardex') await fetchMovements();
      paintList();
    });

    for (const b of container.querySelectorAll('[data-cat-mode]')) {
      b.addEventListener('click', () => {
        prefs.viewMode = b.getAttribute('data-cat-mode');
        ctrl.savePrefs(prefs);
        for (const x of container.querySelectorAll('[data-cat-mode]')) x.classList.toggle('is-active', x === b);
        paintList();
      });
    }

    const bindColsPanel = () => {
      const slot = container.querySelector('#cat-cols-slot');
      if (!slot) return;
      for (const chk of slot.querySelectorAll('[data-cat-col-toggle]')) {
        chk.addEventListener('change', () => {
          const id = chk.getAttribute('data-cat-col-toggle');
          const cur = new Set(prefs.columnsByTab[currentTab] || ctrl.defaultColumnsFor(currentTab));
          if (chk.checked) cur.add(id);
          else if (cur.size > 1) cur.delete(id);
          else chk.checked = true;
          prefs.columnsByTab[currentTab] = Array.from(cur);
          ctrl.savePrefs(prefs);
          paintList();
        });
      }
      slot.querySelector('[data-cat-col-reset]')?.addEventListener('click', () => {
        prefs.columnsByTab[currentTab] = ctrl.defaultColumnsFor(currentTab);
        ctrl.savePrefs(prefs);
        slot.innerHTML = ctrl.renderColumnsPanel(currentTab, prefs);
        bindColsPanel();
        paintList();
      });
    };
    container.querySelector('#btn-cat-cols').addEventListener('click', (ev) => {
      ev.stopPropagation();
      colsOpen = !colsOpen;
      const slot = container.querySelector('#cat-cols-slot');
      slot.innerHTML = colsOpen ? ctrl.renderColumnsPanel(currentTab, prefs) : '';
      if (colsOpen) bindColsPanel();
    });
    if (colsOpen) bindColsPanel();

    const pgSlot = container.querySelector('#cat-pg-slot');
    if (global.CTI_PAGINATION && pgSlot) {
      global.CTI_PAGINATION.bind(pgSlot, {
        onPageChange: async (p) => { currentPage = p; if (currentTab === 'kardex') await fetchMovements(); paintList(); },
        onPageSizeChange: async (sz) => { prefs.pageSize = sz; ctrl.savePrefs(prefs); currentPage = 1; if (currentTab === 'kardex') await fetchMovements(); paintList(); }
      });
    }

    paintList();
  }

  global.CTI_VIEW_CATALOG = { renderCatalogView };
})(window);
