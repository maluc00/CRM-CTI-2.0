(function attachCtiSpotlight(global) {
  'use strict';

  function normalizeText(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  function openSpotlight({ commands = [], asyncFetchPending = null, onExecute }) {
    const { ModalManager, escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    let selectedIdx = 0;
    let dynamicItems = [];
    let currentQuery = '';
    let isClosed = false;

    function getFilteredList() {
      const q = normalizeText(currentQuery);
      const baseMatches = q
        ? commands.filter((c) => normalizeText(`${c.label} ${c.hint || ''} ${c.keywords || ''}`).includes(q))
        : commands.slice();
      const pendMatches = q
        ? dynamicItems.filter((c) => normalizeText(`${c.label} ${c.hint || ''} ${c.keywords || ''}`).includes(q))
        : dynamicItems.slice(0, 5);

      return q ? [...pendMatches, ...baseMatches] : [baseMatches[0], ...pendMatches, ...baseMatches.slice(1)].filter(Boolean);
    }

    ModalManager.open({
      title: 'Comando Rapido & Baixa PDV (Ctrl+K)',
      subtitle: 'Digite o cliente, codigo da OS ou comando para acionar na hora',
      bodyHtml: `
        <div class="form-group">
          <input id="spotlight-query-input" class="form-control" type="text" placeholder="Buscar pendencia, cliente, OS ou comando..." data-autofocus />
        </div>
        <div class="spotlight-list" id="spotlight-results-list"></div>
      `,
      onMount: (win, ctrl) => {
        const input = win.querySelector('#spotlight-query-input');
        const listEl = win.querySelector('#spotlight-results-list');

        function renderList() {
          const filtered = getFilteredList();
          if (filtered.length === 0) {
            listEl.innerHTML = `<div class="empty-state"><span>Nenhum comando ou pendencia encontrado.</span></div>`;
            return;
          }
          if (selectedIdx >= filtered.length) selectedIdx = 0;
          if (selectedIdx < 0) selectedIdx = filtered.length - 1;

          listEl.innerHTML = filtered.map((cmd, idx) => `
            <button type="button" class="spotlight-item ${idx === selectedIdx ? 'is-selected' : ''}" data-spot-idx="${idx}">
              <span class="nav-item-main">
                <span class="icon">${icon(cmd.icon || 'bolt')}</span>
                <span>
                  <strong>${escapeHtml(cmd.label)}</strong>
                  ${cmd.hint ? `<span class="form-hint"> - ${escapeHtml(cmd.hint)}</span>` : ''}
                </span>
              </span>
              ${cmd.badge ? `<span class="badge ${cmd.badgeClass || 'badge-accent'} mono">${escapeHtml(cmd.badge)}</span>` : (cmd.shortcut ? `<span class="kbd">${escapeHtml(cmd.shortcut)}</span>` : '')}
            </button>
          `).join('');

          for (const btn of listEl.querySelectorAll('[data-spot-idx]')) {
            btn.addEventListener('click', () => {
              const item = filtered[Number(btn.getAttribute('data-spot-idx'))];
              isClosed = true;
              ctrl.close();
              if (item && onExecute) onExecute(item);
            });
          }
        }

        input.addEventListener('input', () => {
          currentQuery = input.value.trim();
          selectedIdx = 0;
          renderList();
        });

        input.addEventListener('keydown', (ev) => {
          const filtered = getFilteredList();
          if (ev.key === 'ArrowDown') {
            ev.preventDefault();
            selectedIdx = (selectedIdx + 1) % Math.max(1, filtered.length);
            renderList();
          } else if (ev.key === 'ArrowUp') {
            ev.preventDefault();
            selectedIdx = (selectedIdx - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length);
            renderList();
          } else if (ev.key === 'Enter' && filtered[selectedIdx]) {
            ev.preventDefault();
            const chosen = filtered[selectedIdx];
            isClosed = true;
            ctrl.close();
            if (onExecute) onExecute(chosen);
          }
        });

        renderList();

        if (typeof asyncFetchPending === 'function') {
          asyncFetchPending()
            .then((items) => {
              if (isClosed || !Array.isArray(items)) return;
              dynamicItems = items;
              renderList();
            })
            .catch(() => {});
        }
      }
    });
  }

  function createSpotlightSelect(container, opts = {}) {
    const { escapeHtml } = global.CTI_UI;
    let items = Array.isArray(opts.items) ? opts.items.slice() : [];
    let selectedIdx = 0;

    container.classList.add('spotlight-select');
    container.innerHTML = `
      <input type="text" class="form-control" placeholder="${escapeHtml(opts.placeholder || 'Buscar ou adicionar...')}" />
      <div class="spotlight-dropdown hidden"></div>
    `;
    const input = container.querySelector('input');
    const dropdown = container.querySelector('.spotlight-dropdown');

    function renderDropdown() {
      const rawQuery = input.value.trim();
      const q = normalizeText(rawQuery);
      const matches = q
        ? items.filter((it) => normalizeText(it.label).includes(q))
        : items.slice(0, 10);

      const exactExists = items.some((it) => normalizeText(it.label) === q);
      const rows = matches.map((it, idx) => `
        <button type="button" class="spotlight-item ${idx === selectedIdx ? 'is-selected' : ''}" data-pick-id="${escapeHtml(it.value)}">
          <span>${escapeHtml(it.label)}</span>
          ${it.meta ? `<span class="form-hint mono">${escapeHtml(it.meta)}</span>` : ''}
        </button>
      `);

      if (opts.allowCreate && rawQuery.length >= 2 && !exactExists) {
        rows.push(`
          <button type="button" class="spotlight-item" data-create-term="${escapeHtml(rawQuery)}">
            <span>+ Adicionar "${escapeHtml(rawQuery)}"</span>
          </button>
        `);
      }

      dropdown.innerHTML = rows.join('') || '<div class="form-hint card-pad">Sem resultados</div>';
      dropdown.classList.remove('hidden');

      for (const btn of dropdown.querySelectorAll('[data-pick-id]')) {
        btn.addEventListener('mousedown', (ev) => {
          ev.preventDefault();
          const val = btn.getAttribute('data-pick-id');
          const picked = items.find((i) => String(i.value) === val);
          dropdown.classList.add('hidden');
          if (picked) {
            input.value = picked.label;
            if (opts.onSelect) opts.onSelect(picked);
          }
        });
      }

      const createBtn = dropdown.querySelector('[data-create-term]');
      if (createBtn) {
        createBtn.addEventListener('mousedown', async (ev) => {
          ev.preventDefault();
          const term = createBtn.getAttribute('data-create-term');
          dropdown.classList.add('hidden');
          if (opts.onCreate) {
            const created = await opts.onCreate(term);
            if (created) {
              items.unshift(created);
              input.value = created.label;
              if (opts.onSelect) opts.onSelect(created);
            }
          }
        });
      }
    }

    input.addEventListener('focus', renderDropdown);
    input.addEventListener('input', () => { selectedIdx = 0; renderDropdown(); });
    input.addEventListener('blur', () => setTimeout(() => dropdown.classList.add('hidden'), 120));

    return {
      setItems(next) { items = Array.isArray(next) ? next.slice() : []; },
      getInput() { return input; }
    };
  }

  global.CTI_SPOTLIGHT = {
    openSpotlight,
    createSpotlightSelect
  };
})(window);
