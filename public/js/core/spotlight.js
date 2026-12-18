(function attachCtiSpotlight(global) {
  'use strict';

  function normalizeText(str) {
    return String(str || '')
      .replace(/\s+/g, ' ')
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  function openSpotlight({ commands = [], asyncFetchPending = null, asyncSearch = null, footerShortcuts = [], onExecute }) {
    const { ModalManager, escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    let selectedIdx = 0;
    let dynamicItems = [];
    let searchItems = [];
    let currentQuery = '';
    let isClosed = false;
    let searchTimer = null;
    let searchAbort = null;

    function getFilteredList() {
      const q = normalizeText(currentQuery);
      const baseMatches = q
        ? commands.filter((c) => normalizeText(`${c.label} ${c.hint || ''} ${c.keywords || ''}`).includes(q))
        : commands.slice();
      const pendMatches = q
        ? dynamicItems.filter((c) => normalizeText(`${c.label} ${c.hint || ''} ${c.keywords || ''}`).includes(q))
        : dynamicItems.slice(0, 5);

      if (!q) {
        return [baseMatches[0], ...pendMatches, ...baseMatches.slice(1)].filter(Boolean);
      }

      const seen = new Set();
      const merged = [];
      for (const item of [...pendMatches, ...searchItems, ...baseMatches]) {
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        merged.push(item);
      }
      return merged;
    }

    const shortcutsHtml = Array.isArray(footerShortcuts) && footerShortcuts.length > 0
      ? `<div class="spotlight-shortcuts-bar">${footerShortcuts.map((sc) => (
          sc.cmdId
            ? `<button type="button" class="spotlight-shortcut-chip" data-spot-shortcut="${escapeHtml(sc.cmdId)}"><span class="kbd">${escapeHtml(sc.key)}</span><span>${escapeHtml(sc.label)}</span></button>`
            : `<span class="hud-item"><span class="kbd">${escapeHtml(sc.key)}</span><span>${escapeHtml(sc.label)}</span></span>`
        )).join('')}</div>`
      : '';

    ModalManager.open({
      title: 'Comando Rápido & Busca Global (Ctrl+K)',
      subtitle: 'Busque cliente, OS, serviço do catálogo, pendência ou comando do sistema',
      bodyHtml: `
        <div class="form-group">
          <input id="spotlight-query-input" class="form-control" type="text" placeholder="Digite nome, telefone, OS-2026-..., serviço ou comando..." data-autofocus />
        </div>
        <div class="spotlight-list" id="spotlight-results-list"></div>
      `,
      footerHtml: shortcutsHtml,
      onClose: () => {
        isClosed = true;
        clearTimeout(searchTimer);
        if (searchAbort) searchAbort.abort();
      },
      onMount: (win, ctrl) => {
        const input = win.querySelector('#spotlight-query-input');
        const listEl = win.querySelector('#spotlight-results-list');

        function executeItem(item) {
          if (!item) return;
          isClosed = true;
          clearTimeout(searchTimer);
          if (searchAbort) searchAbort.abort();
          ctrl.close();
          if (onExecute) onExecute(item);
        }

        function renderList() {
          const filtered = getFilteredList();
          if (filtered.length === 0) {
            listEl.innerHTML = `<div class="empty-state"><span>Nenhum comando, cliente ou OS encontrado.</span></div>`;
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
                  ${cmd.hint ? `<span class="form-hint"> — ${escapeHtml(cmd.hint)}</span>` : ''}
                </span>
              </span>
              ${cmd.badge ? `<span class="badge ${cmd.badgeClass || 'badge-accent'} mono">${escapeHtml(cmd.badge)}</span>` : (cmd.shortcut ? `<span class="kbd">${escapeHtml(cmd.shortcut)}</span>` : '')}
            </button>
          `).join('');

          const activeEl = listEl.querySelector('.spotlight-item.is-selected');
          if (activeEl && typeof activeEl.scrollIntoView === 'function') {
            activeEl.scrollIntoView({ block: 'nearest' });
          }

          for (const btn of listEl.querySelectorAll('[data-spot-idx]')) {
            btn.addEventListener('click', () => {
              const item = filtered[Number(btn.getAttribute('data-spot-idx'))];
              executeItem(item);
            });
          }
        }

        input.addEventListener('input', () => {
          currentQuery = input.value.trim();
          selectedIdx = 0;
          clearTimeout(searchTimer);
          if (searchAbort) searchAbort.abort();

          if (currentQuery.length < 2 || typeof asyncSearch !== 'function') {
            searchItems = [];
            renderList();

        for (const scBtn of win.querySelectorAll('[data-spot-shortcut]')) {
          scBtn.addEventListener('click', () => {
            const targetId = scBtn.getAttribute('data-spot-shortcut');
            const cmd = commands.find((c) => c.id === targetId);
            if (cmd) executeItem(cmd);
          });
        }
            return;
          }

          renderList();

        for (const scBtn of win.querySelectorAll('[data-spot-shortcut]')) {
          scBtn.addEventListener('click', () => {
            const targetId = scBtn.getAttribute('data-spot-shortcut');
            const cmd = commands.find((c) => c.id === targetId);
            if (cmd) executeItem(cmd);
          });
        }
          searchTimer = setTimeout(async () => {
            searchAbort = new AbortController();
            try {
              const results = await asyncSearch(currentQuery, searchAbort.signal);
              if (isClosed || !Array.isArray(results)) return;
              searchItems = results;
              renderList();

        for (const scBtn of win.querySelectorAll('[data-spot-shortcut]')) {
          scBtn.addEventListener('click', () => {
            const targetId = scBtn.getAttribute('data-spot-shortcut');
            const cmd = commands.find((c) => c.id === targetId);
            if (cmd) executeItem(cmd);
          });
        }
            } catch (_err) {
              // Ignora abort/erro transitório de busca
            }
          }, 150);
        });

        input.addEventListener('keydown', (ev) => {
          const filtered = getFilteredList();
          if (ev.key === 'ArrowDown') {
            ev.preventDefault();
            selectedIdx = (selectedIdx + 1) % Math.max(1, filtered.length);
            renderList();

        for (const scBtn of win.querySelectorAll('[data-spot-shortcut]')) {
          scBtn.addEventListener('click', () => {
            const targetId = scBtn.getAttribute('data-spot-shortcut');
            const cmd = commands.find((c) => c.id === targetId);
            if (cmd) executeItem(cmd);
          });
        }
          } else if (ev.key === 'ArrowUp') {
            ev.preventDefault();
            selectedIdx = (selectedIdx - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length);
            renderList();

        for (const scBtn of win.querySelectorAll('[data-spot-shortcut]')) {
          scBtn.addEventListener('click', () => {
            const targetId = scBtn.getAttribute('data-spot-shortcut');
            const cmd = commands.find((c) => c.id === targetId);
            if (cmd) executeItem(cmd);
          });
        }
          } else if (ev.key === 'Enter' && filtered[selectedIdx]) {
            ev.preventDefault();
            executeItem(filtered[selectedIdx]);
          }
        });

        renderList();

        for (const scBtn of win.querySelectorAll('[data-spot-shortcut]')) {
          scBtn.addEventListener('click', () => {
            const targetId = scBtn.getAttribute('data-spot-shortcut');
            const cmd = commands.find((c) => c.id === targetId);
            if (cmd) executeItem(cmd);
          });
        }

        if (typeof asyncFetchPending === 'function') {
          asyncFetchPending()
            .then((items) => {
              if (isClosed || !Array.isArray(items)) return;
              dynamicItems = items;
              renderList();

        for (const scBtn of win.querySelectorAll('[data-spot-shortcut]')) {
          scBtn.addEventListener('click', () => {
            const targetId = scBtn.getAttribute('data-spot-shortcut');
            const cmd = commands.find((c) => c.id === targetId);
            if (cmd) executeItem(cmd);
          });
        }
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
    let isOpen = false;
    let currentActions = [];

    container.classList.add('spotlight-select');
    container.innerHTML = `
      <input type="text" class="form-control" placeholder="${escapeHtml(opts.placeholder || 'Buscar ou adicionar...')}" autocomplete="off" />
      <div class="spotlight-dropdown hidden"></div>
    `;
    const input = container.querySelector('input');
    const dropdown = container.querySelector('.spotlight-dropdown');

    function closeDropdown() {
      isOpen = false;
      dropdown.classList.add('hidden');
    }

    async function runAction(action) {
      if (!action) return;
      closeDropdown();
      if (action.kind === 'pick') {
        input.value = action.item.label;
        if (opts.onSelect) opts.onSelect(action.item);
        return;
      }
      if (action.kind === 'create' && opts.onCreate) {
        const created = await opts.onCreate(action.term);
        if (created) {
          const normCreated = normalizeText(created.label);
          const idx = items.findIndex((it) => normalizeText(it.label) === normCreated);
          if (idx >= 0) items[idx] = created;
          else items.unshift(created);
          input.value = created.label;
          if (opts.onSelect) opts.onSelect(created);
        }
      }
    }

    function renderDropdown() {
      const rawQuery = input.value.trim();
      const q = normalizeText(rawQuery);
      const matches = q
        ? items.filter((it) => normalizeText(it.label).includes(q))
        : items.slice(0, 10);

      const exactExists = items.some((it) => normalizeText(it.label) === q);
      currentActions = matches.map((it) => ({ kind: 'pick', item: it }));
      if (opts.allowCreate && rawQuery.length >= 2 && !exactExists) {
        currentActions.push({ kind: 'create', term: rawQuery });
      }

      if (selectedIdx >= currentActions.length) selectedIdx = 0;
      if (selectedIdx < 0) selectedIdx = Math.max(0, currentActions.length - 1);

      const rows = currentActions.map((act, idx) => {
        const selCls = idx === selectedIdx ? 'is-selected' : '';
        if (act.kind === 'create') {
          return `
            <button type="button" class="spotlight-item ${selCls}" data-act-idx="${idx}">
              <span>+ Adicionar "${escapeHtml(act.term)}"</span>
            </button>
          `;
        }
        return `
          <button type="button" class="spotlight-item ${selCls}" data-act-idx="${idx}">
            <span>${escapeHtml(act.item.label)}</span>
            ${act.item.meta ? `<span class="form-hint mono">${escapeHtml(act.item.meta)}</span>` : ''}
          </button>
        `;
      });

      dropdown.innerHTML = rows.join('') || '<div class="form-hint card-pad">Sem resultados</div>';
      dropdown.classList.remove('hidden');
      isOpen = true;

      const activeEl = dropdown.querySelector('.spotlight-item.is-selected');
      if (activeEl && typeof activeEl.scrollIntoView === 'function') {
        activeEl.scrollIntoView({ block: 'nearest' });
      }

      for (const btn of dropdown.querySelectorAll('[data-act-idx]')) {
        btn.addEventListener('mousedown', (ev) => {
          ev.preventDefault();
          const act = currentActions[Number(btn.getAttribute('data-act-idx'))];
          runAction(act);
        });
      }
    }

    input.addEventListener('focus', () => {
      selectedIdx = 0;
      renderDropdown();
    });
    input.addEventListener('input', () => {
      selectedIdx = 0;
      renderDropdown();
    });
    input.addEventListener('keydown', (ev) => {
      if (!isOpen && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
        ev.preventDefault();
        renderDropdown();
        return;
      }
      if (!isOpen) return;

      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        selectedIdx = (selectedIdx + 1) % Math.max(1, currentActions.length);
        renderDropdown();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        selectedIdx = (selectedIdx - 1 + Math.max(1, currentActions.length)) % Math.max(1, currentActions.length);
        renderDropdown();
      } else if (ev.key === 'Enter' && currentActions[selectedIdx]) {
        ev.preventDefault();
        runAction(currentActions[selectedIdx]);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        closeDropdown();
      }
    });
    input.addEventListener('blur', () => setTimeout(closeDropdown, 120));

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
