(function attachCatalogControls(global) {
  'use strict';

  const PREFS_KEY = 'cti_cat_prefs_v1';

  const COLUMN_DEFS = {
    servicos: [
      { id: 'foto', label: 'Foto', defaultOn: true },
      { id: 'sku', label: 'Código / SKU', defaultOn: true },
      { id: 'abrev', label: 'Abreviação balcão', defaultOn: false },
      { id: 'preco', label: 'Preço', defaultOn: true },
      { id: 'custo', label: 'Custo materiais', defaultOn: true },
      { id: 'margem', label: 'Margem', defaultOn: true },
      { id: 'materiais', label: 'Materiais usados', defaultOn: true },
      { id: 'giro_30d', label: 'Executados (30d)', defaultOn: false },
      { id: 'garantia', label: 'Garantia', defaultOn: false },
      { id: 'tempo', label: 'Tempo médio', defaultOn: false }
    ],
    estoque: [
      { id: 'foto', label: 'Foto', defaultOn: true },
      { id: 'sku', label: 'Código / SKU', defaultOn: true },
      { id: 'tipo', label: 'Tipo', defaultOn: true },
      { id: 'estoque', label: 'Estoque', defaultOn: true },
      { id: 'minimo', label: 'Mínimo', defaultOn: true },
      { id: 'custo', label: 'Custo médio', defaultOn: true },
      { id: 'preco', label: 'Preço venda', defaultOn: false },
      { id: 'capital', label: 'Capital investido', defaultOn: false },
      { id: 'giro_30d', label: 'Saídas (30d)', defaultOn: false }
    ],
    combos: [
      { id: 'codigo', label: 'Código', defaultOn: false },
      { id: 'itens', label: 'Itens inclusos', defaultOn: true },
      { id: 'avulso', label: 'Soma avulsa', defaultOn: true },
      { id: 'preco', label: 'Preço combo', defaultOn: true },
      { id: 'economia', label: 'Economia', defaultOn: true },
      { id: 'margem', label: 'Margem', defaultOn: true }
    ],
    kardex: [
      { id: 'data', label: 'Data/Hora', defaultOn: true },
      { id: 'sku', label: 'Código / SKU', defaultOn: false },
      { id: 'item', label: 'Item', defaultOn: true },
      { id: 'movimento', label: 'Movimento', defaultOn: true },
      { id: 'qtd', label: 'Qtd', defaultOn: true },
      { id: 'saldos', label: 'Antes -> Depois', defaultOn: true },
      { id: 'custo', label: 'Custo médio', defaultOn: true },
      { id: 'motivo', label: 'Motivo / OS', defaultOn: true }
    ]
  };

  function normText(v) {
    return String(v || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function defaultColumnsFor(tab) {
    return (COLUMN_DEFS[tab] || []).filter((c) => c.defaultOn).map((c) => c.id);
  }

  function loadPrefs() {
    let saved = {};
    try {
      saved = JSON.parse(global.localStorage?.getItem(PREFS_KEY) || '{}') || {};
    } catch (_err) {
      saved = {};
    }
    const columnsByTab = {};
    for (const tab of Object.keys(COLUMN_DEFS)) {
      const validIds = new Set(COLUMN_DEFS[tab].map((c) => c.id));
      const list = Array.isArray(saved.columnsByTab?.[tab])
        ? saved.columnsByTab[tab].filter((id) => validIds.has(id))
        : [];
      columnsByTab[tab] = list.length > 0 ? list : defaultColumnsFor(tab);
    }
    const viewMode = ['table', 'cards', 'compact'].includes(saved.viewMode) ? saved.viewMode : 'table';
    const rawSize = Math.round(Number(saved.pageSize));
    const pageSize = Number.isFinite(rawSize) && rawSize >= 1 ? Math.min(100, rawSize) : 20;
    return {
      viewMode,
      pageSize,
      columnsByTab,
      sortByTab: saved.sortByTab && typeof saved.sortByTab === 'object' ? saved.sortByTab : {}
    };
  }

  function savePrefs(prefs) {
    try {
      global.localStorage?.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (_err) {
      // Ignora erro de quota
    }
  }

  function getSort(prefs, tab, fallbackBy = 'nome', fallbackDir = 'asc') {
    const s = prefs.sortByTab?.[tab];
    return {
      by: s?.by || fallbackBy,
      dir: s?.dir === 'desc' ? 'desc' : (s?.dir === 'asc' ? 'asc' : fallbackDir)
    };
  }

  function filterAndSort(list, query, sortState, { searchText, getValue }) {
    const q = normText(query);
    const out = q ? list.filter((it) => normText(searchText(it)).includes(q)) : list.slice();
    const dir = sortState.dir === 'desc' ? -1 : 1;
    out.sort((a, b) => {
      const va = getValue(a, sortState.by);
      const vb = getValue(b, sortState.by);
      if (typeof va === 'number' && typeof vb === 'number') {
        if (va !== vb) return (va - vb) * dir;
        return 0;
      }
      const sa = normText(va);
      const sb = normText(vb);
      if (sa < sb) return -1 * dir;
      if (sa > sb) return 1 * dir;
      return 0;
    });
    return out;
  }

  function renderSortHeader(label, key, sortState) {
    const active = sortState.by === key;
    const arrow = active ? (sortState.dir === 'asc' ? '▲' : '▼') : '';
    return `<button type="button" class="th-sort-btn ${active ? 'is-sorted' : ''}" data-cat-sort="${key}"><span>${label}</span>${arrow ? `<span class="cat-sort-arrow">${arrow}</span>` : ''}</button>`;
  }

  function renderColumnsPanel(tab, prefs) {
    const defs = COLUMN_DEFS[tab] || [];
    const active = new Set(prefs.columnsByTab[tab] || defaultColumnsFor(tab));
    return `
      <div class="cat-cols-panel" data-cat-cols-panel>
        <strong class="eyebrow">Colunas visíveis</strong>
        ${defs.map((c) => `
          <label class="cat-col-opt">
            <input type="checkbox" data-cat-col-toggle="${c.id}" ${active.has(c.id) ? 'checked' : ''} />
            <span>${c.label}</span>
          </label>
        `).join('')}
        <button type="button" class="btn btn-sm" data-cat-col-reset style="margin-top:4px;">Restaurar padrão</button>
      </div>
    `;
  }

  function createSmartPicker(inputEl, resultsEl, { getOptions, renderOption, onPick, emptyLabel = 'Nenhum item encontrado.' }) {
    let matches = [];
    let activeIdx = 0;

    function close() {
      resultsEl.classList.remove('is-open');
      resultsEl.innerHTML = '';
      matches = [];
    }

    function render() {
      const q = normText(inputEl.value);
      const pool = getOptions() || [];
      matches = q
        ? pool.filter((it) => normText(it.searchText || it.nome_tecnico || it.nome || '').includes(q)).slice(0, 12)
        : pool.slice(0, 10);
      if (activeIdx >= matches.length) activeIdx = 0;

      if (matches.length === 0) {
        resultsEl.innerHTML = `<div class="cat-picker-opt" style="cursor:default; opacity:0.75;">${emptyLabel}</div>`;
      } else {
        resultsEl.innerHTML = matches.map((it, idx) => `
          <button type="button" class="cat-picker-opt ${idx === activeIdx ? 'is-active' : ''}" data-pick-idx="${idx}">
            ${renderOption(it)}
          </button>
        `).join('');
      }
      resultsEl.classList.add('is-open');
    }

    function pick(idx) {
      const item = matches[idx];
      if (!item) return;
      inputEl.value = '';
      close();
      onPick(item);
    }

    inputEl.addEventListener('input', () => { activeIdx = 0; render(); });
    inputEl.addEventListener('focus', () => { render(); });
    inputEl.addEventListener('keydown', (ev) => {
      if (!resultsEl.classList.contains('is-open')) {
        if (ev.key === 'ArrowDown') { render(); ev.preventDefault(); }
        return;
      }
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        if (matches.length > 0) { activeIdx = (activeIdx + 1) % matches.length; render(); }
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (matches.length > 0) { activeIdx = (activeIdx - 1 + matches.length) % matches.length; render(); }
      } else if (ev.key === 'Enter') {
        if (matches.length > 0) { ev.preventDefault(); pick(activeIdx); }
      } else if (ev.key === 'Escape') {
        ev.stopPropagation();
        close();
      }
    });

    resultsEl.addEventListener('mousedown', (ev) => {
      const btn = ev.target.closest('[data-pick-idx]');
      if (!btn) return;
      ev.preventDefault();
      pick(Number(btn.getAttribute('data-pick-idx')));
    });

    inputEl.addEventListener('blur', () => { setTimeout(close, 120); });
    return { close, refresh: render };
  }

  global.CTI_CATALOG_CTRL = {
    COLUMN_DEFS,
    normText,
    defaultColumnsFor,
    loadPrefs,
    savePrefs,
    getSort,
    filterAndSort,
    renderSortHeader,
    renderColumnsPanel,
    createSmartPicker
  };
})(window);
