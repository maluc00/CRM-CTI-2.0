(function attachCtiUiDialogs(global) {
  'use strict';

  const modalRoot = () => document.getElementById('modal-root');
  const toastRoot = () => document.getElementById('toast-root');
  const stack = [];
  let activeUndo = null;
  let modalSeq = 0;

  function escapeHtml(raw) {
    return String(raw ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  const Toast = {
    show(message, type = 'info', durationMs = 3400) {
      const root = toastRoot();
      if (!root) return null;
      const common = Array.from(root.querySelectorAll('.toast-pill')).filter((n) => !n.querySelector('[data-undo-btn]'));
      while (common.length >= 3) {
        common.shift().remove();
      }
      const el = document.createElement('div');
      const cls = type === 'danger' ? 'is-danger' : (type === 'ok' ? 'is-ok' : '');
      const ledCls = type === 'danger' ? 'led-red' : (type === 'ok' ? 'led-green' : 'led-accent');
      el.className = `toast-pill ${cls}`;
      el.setAttribute('role', 'status');
      el.innerHTML = `<span class="led ${ledCls}"></span><span>${escapeHtml(message)}</span>`;
      root.appendChild(el);
      if (durationMs > 0) {
        setTimeout(() => el.remove(), durationMs);
      }
      return el;
    }
  };

  function focusFirstControl(win) {
    setTimeout(() => {
      if (!document.contains(win) || stack[stack.length - 1]?.win !== win) return;
      const target = win.querySelector('[data-autofocus], input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button.btn-accent');
      if (target && typeof target.focus === 'function') target.focus();
    }, 25);
  }

  function getFocusableElements(win) {
    const nodes = win.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    return Array.from(nodes).filter((el) => (el.offsetParent !== null || el === document.activeElement) && !el.closest('.hidden, [hidden]'));
  }

  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Tab' || stack.length === 0) return;
    const top = stack[stack.length - 1];
    if (!top || !top.win) return;
    const focusables = getFocusableElements(top.win);
    if (focusables.length === 0) {
      ev.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!active || !top.win.contains(active)) {
      ev.preventDefault();
      (ev.shiftKey ? last : first).focus();
      return;
    }
    if (ev.shiftKey && active === first) {
      ev.preventDefault();
      last.focus();
    } else if (!ev.shiftKey && active === last) {
      ev.preventDefault();
      first.focus();
    }
  }, true);

  const ModalManager = {
    hasOpen() {
      return stack.length > 0;
    },

    open(opts = {}) {
      const root = modalRoot();
      if (!root) return null;

      modalSeq += 1;
      const titleId = `modal-title-${modalSeq}`;
      const previousFocus = document.activeElement;
      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop';
      const sizeClass = opts.size === 'sm' ? 'modal-sm' : (opts.size === 'lg' ? 'modal-lg' : '');
      const footerHtml = opts.footerHtml
        ? `<div class="modal-footer">${opts.footerHtml}</div>`
        : '';

      backdrop.innerHTML = `
        <div class="modal-window ${sizeClass}" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
          <div class="modal-header">
            <div style="min-width:0; flex:1 1 auto;">
              <h2 class="modal-title" id="${titleId}">${escapeHtml(opts.title || 'Diálogo')}</h2>
              ${opts.subtitle ? `<p class="modal-subtitle">${escapeHtml(opts.subtitle)}</p>` : ''}
            </div>
            <div class="modal-header-right">
              ${opts.headerActionsHtml || ''}
              <button type="button" class="btn btn-ghost btn-icon btn-sm" data-modal-close aria-label="Fechar">
                <span class="icon">${global.CTI_ICONS.icon('close')}</span>
              </button>
            </div>
          </div>
          <div class="modal-body">${opts.bodyHtml || ''}</div>
          ${footerHtml}
        </div>
      `;

      root.appendChild(backdrop);
      const win = backdrop.querySelector('.modal-window');
      const entry = {
        backdrop,
        win,
        previousFocus,
        dirty: false,
        guardDirty: Boolean(opts.guardDirty),
        onClose: opts.onClose
      };
      stack.push(entry);

      if (entry.guardDirty) {
        const markDirty = (ev) => {
          if (ev.target && ev.target.matches('input, select, textarea')) {
            entry.dirty = true;
          }
        };
        win.addEventListener('input', markDirty);
        win.addEventListener('change', markDirty);
      }

      const requestClose = () => this.requestCloseEntry(entry);
      backdrop.querySelector('[data-modal-close]').addEventListener('click', requestClose);
      let backdropMouseDown = false;
      backdrop.addEventListener('mousedown', (ev) => {
        backdropMouseDown = ev.target === backdrop;
      });
      backdrop.addEventListener('click', (ev) => {
        const shouldClose = backdropMouseDown && ev.target === backdrop;
        backdropMouseDown = false;
        if (shouldClose) requestClose();
      });

      if (typeof opts.onMount === 'function') {
        opts.onMount(win, {
          close: () => this.forceCloseEntry(entry),
          markClean: () => { entry.dirty = false; }
        });
      }
      focusFirstControl(win);

      return {
        el: win,
        close: () => this.forceCloseEntry(entry),
        markClean: () => { entry.dirty = false; }
      };
    },

    async requestCloseEntry(entry) {
      if (entry.confirmingClose) return false;
      if (entry.guardDirty && entry.dirty) {
        entry.confirmingClose = true;
        try {
          const discard = await ActionDialog.confirm({
            title: 'Descartar alterações?',
            message: 'Você alterou dados neste formulário. Deseja fechar sem salvar?',
            confirmLabel: 'Descartar',
            cancelLabel: 'Continuar Editando',
            danger: true
          });
          if (!discard) return false;
        } finally {
          entry.confirmingClose = false;
        }
      }
      this.forceCloseEntry(entry);
      return true;
    },

    forceCloseEntry(entry) {
      const idx = stack.indexOf(entry);
      if (idx === -1) return;
      stack.splice(idx, 1);
      entry.backdrop.remove();
      if (typeof entry.onClose === 'function') entry.onClose();
      if (entry.previousFocus && document.contains(entry.previousFocus) && typeof entry.previousFocus.focus === 'function') {
        entry.previousFocus.focus();
      }
    },

    closeTop() {
      if (stack.length === 0) return false;
      this.requestCloseEntry(stack[stack.length - 1]);
      return true;
    }
  };

  const ActionDialog = {
    confirm(opts = {}) {
      return new Promise((resolve) => {
        let settled = false;
        const done = (val) => {
          if (settled) return;
          settled = true;
          resolve(val);
        };
        const btnCls = opts.danger ? 'btn btn-danger' : 'btn btn-accent';
        ModalManager.open({
          size: 'sm',
          title: opts.title || 'Confirmar ação',
          bodyHtml: `<p>${escapeHtml(opts.message || '')}</p>`,
          footerHtml: `
            <button type="button" class="btn" data-dlg-cancel ${opts.danger ? 'data-autofocus' : ''}>${escapeHtml(opts.cancelLabel || 'Cancelar')}</button>
            <button type="button" class="${btnCls}" data-dlg-ok ${opts.danger ? '' : 'data-autofocus'}>${escapeHtml(opts.confirmLabel || 'Confirmar')}</button>
          `,
          onClose: () => done(false),
          onMount: (win, ctrl) => {
            win.querySelector('[data-dlg-cancel]').addEventListener('click', () => { done(false); ctrl.close(); });
            win.querySelector('[data-dlg-ok]').addEventListener('click', () => { done(true); ctrl.close(); });
          }
        });
      });
    },

    prompt(opts = {}) {
      return new Promise((resolve) => {
        let settled = false;
        const minLen = Number(opts.minLength || 0);
        const done = (val) => {
          if (settled) return;
          settled = true;
          resolve(val);
        };
        ModalManager.open({
          size: 'sm',
          title: opts.title || 'Informar valor',
          subtitle: opts.subtitle || '',
          bodyHtml: `
            ${opts.message ? `<p class="form-hint">${escapeHtml(opts.message)}</p>` : ''}
            <form data-dlg-form class="auth-form">
              <div class="form-group">
                <label class="form-label" for="dlg-prompt-input">${escapeHtml(opts.label || 'Valor')}</label>
                <input id="dlg-prompt-input" class="form-control" type="${escapeHtml(opts.inputType || 'text')}" ${opts.inputMode ? `inputmode="${escapeHtml(opts.inputMode)}"` : ''} ${opts.maxLength ? `maxlength="${Number(opts.maxLength)}"` : ''} ${opts.mask ? `data-mask="${escapeHtml(opts.mask)}"` : ''} placeholder="${escapeHtml(opts.placeholder || '')}" data-autofocus />
                ${minLen > 0 ? `<span class="form-hint" data-dlg-counter>Mínimo ${minLen} caracteres (0/${minLen})</span>` : ''}
                <span class="form-error hidden" data-dlg-err></span>
              </div>
            </form>
          `,
          footerHtml: `
            <button type="button" class="btn" data-dlg-cancel>${escapeHtml(opts.cancelLabel || 'Cancelar')}</button>
            <button type="button" class="btn btn-accent" data-dlg-ok>${escapeHtml(opts.confirmLabel || 'Confirmar')}</button>
          `,
          onClose: () => done(null),
          onMount: (win, ctrl) => {
            const input = win.querySelector('#dlg-prompt-input');
            const counter = win.querySelector('[data-dlg-counter]');
            const errEl = win.querySelector('[data-dlg-err]');
            const submit = () => {
              const val = input.value.trim();
              if (minLen > 0 && val.length < minLen) {
                errEl.textContent = `Informe ao menos ${minLen} caracteres.`;
                errEl.classList.remove('hidden');
                input.focus();
                return;
              }
              done(val);
              ctrl.close();
            };
            input.addEventListener('input', () => {
              errEl.classList.add('hidden');
              if (counter) counter.textContent = `Mínimo ${minLen} caracteres (${input.value.trim().length}/${minLen})`;
            });
            win.querySelector('[data-dlg-form]').addEventListener('submit', (ev) => { ev.preventDefault(); submit(); });
            win.querySelector('[data-dlg-ok]').addEventListener('click', submit);
            win.querySelector('[data-dlg-cancel]').addEventListener('click', () => { done(null); ctrl.close(); });
          }
        });
      });
    }
  };

  const UndoManager = {
    schedule({ label, durationMs = 5000, onUndo, onCommit }) {
      this.flushNow();
      const root = toastRoot();
      if (!root) return;

      const el = document.createElement('div');
      el.className = 'toast-pill';
      el.innerHTML = `
        <span class="led led-amber"></span>
        <span>${escapeHtml(label)}</span>
        <button type="button" class="btn btn-sm btn-accent" data-undo-btn>
          <span class="icon">${global.CTI_ICONS.icon('undo')}</span>
          <span>Desfazer (Ctrl+Z)</span>
        </button>
        <div class="undo-progress-track"><div class="undo-progress-fill"></div></div>
      `;
      root.appendChild(el);

      const fill = el.querySelector('.undo-progress-fill');
      fill.style.transition = `transform ${durationMs}ms linear`;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        fill.style.transform = 'scaleX(0)';
      }));

      const timer = setTimeout(() => {
        if (!activeUndo || activeUndo.el !== el) return;
        const commitFn = activeUndo.onCommit;
        activeUndo = null;
        el.remove();
        if (typeof commitFn === 'function') {
          try { Promise.resolve(commitFn()).catch(() => {}); } catch (_err) {}
        }
      }, durationMs);

      activeUndo = { el, timer, onUndo, onCommit };
      el.querySelector('[data-undo-btn]').addEventListener('click', () => this.undoActive());
    },

    undoActive() {
      if (!activeUndo) return false;
      clearTimeout(activeUndo.timer);
      const undoFn = activeUndo.onUndo;
      activeUndo.el.remove();
      activeUndo = null;
      if (typeof undoFn === 'function') {
        try { Promise.resolve(undoFn()).catch(() => {}); } catch (_err) {}
      }
      Toast.show('Ação desfeita.', 'ok', 2200);
      return true;
    },

    flushNow() {
      if (!activeUndo) return;
      clearTimeout(activeUndo.timer);
      const commitFn = activeUndo.onCommit;
      activeUndo.el.remove();
      activeUndo = null;
      if (typeof commitFn === 'function') {
        try { Promise.resolve(commitFn()).catch(() => {}); } catch (_err) {}
      }
    }
  };

  function renderViewSkeleton(label = 'Carregando...') {
    return `
      <div class="view-skeleton" aria-busy="true" aria-label="${escapeHtml(label)}">
        <div class="card card-pad stack-sm">
          <div class="skeleton-block skeleton-line-sm"></div>
          <div class="skeleton-block skeleton-line" style="width:64%;"></div>
          <span class="form-hint">${escapeHtml(label)}</span>
        </div>
        <div class="kpi-grid">
          <div class="card skeleton-card"><div class="skeleton-block skeleton-line-sm"></div><div class="skeleton-block skeleton-line"></div></div>
          <div class="card skeleton-card"><div class="skeleton-block skeleton-line-sm"></div><div class="skeleton-block skeleton-line"></div></div>
          <div class="card skeleton-card"><div class="skeleton-block skeleton-line-sm"></div><div class="skeleton-block skeleton-line"></div></div>
          <div class="card skeleton-card"><div class="skeleton-block skeleton-line-sm"></div><div class="skeleton-block skeleton-line"></div></div>
        </div>
        <div class="card card-pad stack-sm">
          <div class="skeleton-block skeleton-line"></div>
          <div class="skeleton-block skeleton-line" style="width:88%;"></div>
          <div class="skeleton-block skeleton-line" style="width:74%;"></div>
        </div>
      </div>
    `;
  }

  global.CTI_UI = {
    escapeHtml,
    renderViewSkeleton,
    ModalManager,
    ActionDialog,
    Toast,
    UndoManager
  };
})(window);
