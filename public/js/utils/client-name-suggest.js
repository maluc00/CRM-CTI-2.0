(function attachClientNameSuggest(global) {
  'use strict';

  let activeTimer = null;
  let activeAbort = null;
  let activeItems = [];
  let activeIdx = 0;

  function closeList(box) {
    if (box) {
      box.innerHTML = '';
      box.style.display = 'none';
    }
    activeItems = [];
    activeIdx = 0;
  }

  function ensureSuggestBox(inputEl) {
    const parent = inputEl.parentElement;
    if (!parent) return null;
    if (global.getComputedStyle(parent).position === 'static') {
      parent.style.position = 'relative';
    }
    let box = parent.querySelector('.chk-name-suggest');
    if (!box) {
      box = document.createElement('div');
      box.className = 'card chk-name-suggest';
      box.style.cssText = 'position:absolute;left:0;right:0;top:100%;margin-top:4px;z-index:80;max-height:220px;overflow-y:auto;padding:4px;display:none;box-shadow:0 10px 24px rgba(0,0,0,0.16);';
      parent.appendChild(box);
    }
    return box;
  }

  function renderSuggestBox(box, items, onPick) {
    const { escapeHtml } = global.CTI_UI;
    activeItems = items || [];
    if (activeItems.length === 0) {
      closeList(box);
      return;
    }
    if (activeIdx >= activeItems.length) activeIdx = 0;
    box.innerHTML = activeItems.map((c, idx) => `
      <button type="button" class="spotlight-item ${idx === activeIdx ? 'is-selected' : ''}" data-pick-cli-idx="${idx}" style="width:100%;text-align:left;padding:7px 9px;">
        <span style="display:flex;flex-direction:column;gap:1px;min-width:0;">
          <strong>${escapeHtml(c.nome)}</strong>
          <span class="form-hint mono">${escapeHtml(c.telefone_formatado || c.telefone_e164 || '')} · ${Number(c.total_os || 0)} OS</span>
        </span>
      </button>
    `).join('');
    box.style.display = 'block';
    for (const btn of box.querySelectorAll('[data-pick-cli-idx]')) {
      let startY = null;
      btn.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
      });
      btn.addEventListener('pointerdown', (ev) => {
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        startY = ev.clientY;
      });
      btn.addEventListener('pointercancel', () => {
        startY = null;
      });
      btn.addEventListener('pointerup', (ev) => {
        if (startY === null) return;
        const deltaY = Math.abs(ev.clientY - startY);
        startY = null;
        if (deltaY >= 8) return;
        const picked = activeItems[Number(btn.getAttribute('data-pick-cli-idx'))];
        closeList(box);
        if (picked && onPick) onPick(picked);
      });
    }
  }

  function searchByName(inputEl, term, onPick) {
    const clean = String(term || '').trim();
    const box = ensureSuggestBox(inputEl);
    if (!box) return;
    clearTimeout(activeTimer);
    if (activeAbort) activeAbort.abort();
    if (clean.length < 2) {
      closeList(box);
      return;
    }
    activeTimer = setTimeout(async () => {
      activeAbort = new AbortController();
      try {
        const res = await global.CTI_API.get(`/api/clients?search=${encodeURIComponent(clean)}&pageSize=6&page=1`, { signal: activeAbort.signal });
        renderSuggestBox(box, res.clients || [], onPick);
      } catch (_err) {
        // Ignora abort de digitação rápida
      }
    }, 160);
  }

  function bindBlurClose(rootEl) {
    if (!rootEl || rootEl.dataset.cliSugBound === '1') return;
    rootEl.dataset.cliSugBound = '1';
    rootEl.addEventListener('focusout', (ev) => {
      if (ev.target && ev.target.id === 'chk-client-nome') {
        const box = ev.target.parentElement?.querySelector('.chk-name-suggest');
        setTimeout(() => closeList(box), 140);
      }
    });
    rootEl.addEventListener('keydown', (ev) => {
      if (!ev.target || ev.target.id !== 'chk-client-nome') return;
      const box = ev.target.parentElement?.querySelector('.chk-name-suggest');
      if (!box || box.style.display === 'none' || activeItems.length === 0) return;
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        activeIdx = (activeIdx + 1) % activeItems.length;
        renderSuggestBox(box, activeItems, rootEl._onPickClientByName);
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        activeIdx = (activeIdx - 1 + activeItems.length) % activeItems.length;
        renderSuggestBox(box, activeItems, rootEl._onPickClientByName);
      } else if (ev.key === 'Enter' && !ev.ctrlKey && !ev.metaKey) {
        ev.preventDefault();
        const picked = activeItems[activeIdx];
        closeList(box);
        if (picked && rootEl._onPickClientByName) rootEl._onPickClientByName(picked);
      } else if (ev.key === 'Escape') {
        ev.stopPropagation();
        closeList(box);
      }
    });
  }

  global.CTI_CLIENT_NAME_SUGGEST = {
    searchByName,
    bindBlurClose,
    closeAll: (rootEl) => rootEl?.querySelectorAll('.chk-name-suggest').forEach(closeList)
  };
})(window);
