(function attachKeyboardShortcuts(global) {
  'use strict';

  const GO_MAP = {
    a: { route: 'atendimento', label: 'Atendimento', gestaoOnly: false },
    b: { route: 'bancada', label: 'Bancada', gestaoOnly: false },
    c: { route: 'clientes', label: 'Clientes', gestaoOnly: false },
    x: { route: 'caixa', label: 'Caixa / PDV', gestaoOnly: false },
    w: { route: 'whatsapp', label: 'WhatsApp', gestaoOnly: false },
    i: { route: 'bi', label: 'BI & Resumo', gestaoOnly: true },
    e: { route: 'catalogo', label: 'Serviços & Estoque', gestaoOnly: true },
    p: { route: 'contas-pagar', label: 'Contas a Pagar', gestaoOnly: true },
    ',': { route: 'configuracoes', label: 'Configurações', gestaoOnly: true }
  };

  const GUIDE_SECTIONS = {
    global: [
      ['Ctrl+K', 'Comando rápido e busca global'],
      ['Alt+A / Ctrl+Shift+I', 'Assistente IA de Gestão (Modo Gestão)'],
      ['/', 'Focar campo de busca da tela atual'],
      ['? ou F1', 'Abrir este guia rápido de atalhos'],
      ['G → A / B / C / X / W', 'Ir para Atendimento, Bancada, Clientes, Caixa ou WhatsApp'],
      ['G → I / E / P / ,', 'Ir para BI, Estoque, Contas ou Config (Modo Gestão)'],
      ['F4 / Ctrl+Y / Ctrl+Z', 'Nova OS / PDV rápido / Desfazer última ação'],
      ['F2 / F3 / F6 / F7 / F8', 'Caixa / WPP / BI / QR LAN / Modo Foco']
    ],
    atendimento: [
      ['J / K ou ↓ / ↑', 'Mover seleção na Fila de Atenção'],
      ['Espaço / Enter', 'Expandir ou recolher detalhes da OS'],
      ['Shift+Enter', 'Abrir prontuário completo da OS'],
      ['P / W', 'Imprimir / Comprovante PNG WhatsApp'],
      ['E', 'Entregar / Quitar OS pronta'],
      ['H', 'Ocultar OS da fila hoje'],
      ['[ / ]', 'Página anterior / próxima da fila']
    ],
    bancada: [
      ['J / K ou ↓ / ↑', 'Selecionar OS no Kanban, Lista ou Cirúrgico'],
      ['Enter / Espaço', 'Abrir detalhes da OS selecionada'],
      ['1 / 2 / 3', 'Mover: Na Fila / Produção / Pronto'],
      ['P / W / E', 'Imprimir / Comprovante WPP / Entregar ou Quitar'],
      ['V / F', 'Alternar Kanban-Lista / Modo Cirúrgico']
    ],
    clientes: [
      ['/', 'Focar busca de cliente (nome, telefone, CPF)'],
      ['Esc', 'Fechar modal ou limpar foco']
    ]
  };

  let gPrefixTimer = null;
  let gPrefixActive = false;

  function ensureIndicatorEl() {
    let el = document.getElementById('cti-kbd-chord-hint');
    if (!el) {
      el = document.createElement('div');
      el.id = 'cti-kbd-chord-hint';
      el.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:110;padding:6px 12px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-card);color:var(--text-primary);font-size:12px;font-weight:600;box-shadow:0 8px 20px rgba(0,0,0,0.18);display:none;';
      document.body.appendChild(el);
    }
    return el;
  }

  function clearGPrefix() {
    gPrefixActive = false;
    clearTimeout(gPrefixTimer);
    const el = document.getElementById('cti-kbd-chord-hint');
    if (el) el.style.display = 'none';
  }

  function activateGPrefix(isGestao) {
    gPrefixActive = true;
    clearTimeout(gPrefixTimer);
    const el = ensureIndicatorEl();
    el.textContent = isGestao
      ? 'Ir para... A (Atend.) · B (Banc.) · C (Cli.) · X (Caixa) · W (WPP) · I (BI) · E (Est.) · P (Contas) · , (Cfg)'
      : 'Ir para... A (Atend.) · B (Banc.) · C (Cli.) · X (Caixa) · W (WPP)';
    el.style.display = 'block';
    gPrefixTimer = setTimeout(clearGPrefix, 1200);
  }

  function focusCurrentSearchInput() {
    const view = document.getElementById('view-container') || document;
    const candidates = view.querySelectorAll('input[type="search"]:not([disabled]), input[placeholder*="Filtrar"]:not([disabled]), input[placeholder*="Buscar"]:not([disabled])');
    for (const inp of candidates) {
      if (inp.offsetParent !== null) {
        inp.focus();
        inp.select?.();
        return true;
      }
    }
    return false;
  }

  function openShortcutsGuideModal(currentRoute = 'atendimento') {
    const { ModalManager, escapeHtml } = global.CTI_UI;
    const renderRows = (rows) => rows.map(([k, desc]) => `
      <div class="list-card-top" style="padding:5px 0; border-bottom:1px solid var(--border-subtle); font-size:12.5px;">
        <span>${escapeHtml(desc)}</span>
        <span class="kbd mono">${escapeHtml(k)}</span>
      </div>
    `).join('');

    const ctxRows = GUIDE_SECTIONS[currentRoute];
    const ctxTitle = currentRoute === 'atendimento' ? 'Atendimento & Fila'
      : (currentRoute === 'bancada' ? 'Bancada de Produção'
        : (currentRoute === 'clientes' ? 'Carteira de Clientes' : ''));

    ModalManager.open({
      size: 'md',
      title: 'Guia Rápido de Atalhos (?)',
      subtitle: 'Atalhos de tecla simples ficam pausados automaticamente ao digitar em campos.',
      bodyHtml: `
        <div class="auth-form" style="gap:14px;">
          ${ctxRows ? `<div><p class="eyebrow" style="margin-bottom:6px;">Nesta tela (${escapeHtml(ctxTitle)})</p>${renderRows(ctxRows)}</div>` : ''}
          <div><p class="eyebrow" style="margin-bottom:6px;">Navegação & Globais</p>${renderRows(GUIDE_SECTIONS.global)}</div>
        </div>
      `,
      footerHtml: '<button type="button" class="btn btn-accent" data-kbd-close>Fechar</button>',
      onMount: (win, ctrl) => {
        win.querySelector('[data-kbd-close]').addEventListener('click', () => ctrl.close());
      }
    });
  }

  function handleKeyEvent(ev, handlers = {}) {
    const state = global.CTI_STATE?.state || {};
    if (!state.operator) return false;
    const active = document.activeElement;
    const isTyping = Boolean(active && active.matches('input, select, textarea, [contenteditable="true"]'));
    const hasModal = Boolean(global.CTI_UI?.ModalManager?.hasOpen?.());

    if (ev.key === 'F1') {
      ev.preventDefault();
      if (!hasModal) openShortcutsGuideModal(state.currentRoute);
      return true;
    }

    if (
      state.activeMode === 'GESTAO'
      && !hasModal
      && ((ev.altKey && !ev.ctrlKey && !ev.metaKey && ev.key.toLowerCase() === 'a')
        || (ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === 'i'))
    ) {
      ev.preventDefault();
      global.CTI_AI_ASSISTANT?.open({ modulo: state.currentRoute });
      return true;
    }

    if (isTyping || hasModal || ev.ctrlKey || ev.metaKey || ev.altKey) {
      clearGPrefix();
      return false;
    }

    const k = ev.key.toLowerCase();
    if (gPrefixActive) {
      clearGPrefix();
      const target = GO_MAP[k];
      if (target && (!target.gestaoOnly || state.activeMode === 'GESTAO')) {
        ev.preventDefault();
        handlers.navigate?.(target.route);
        return true;
      }
      return false;
    }

    if (ev.key === '?') {
      ev.preventDefault();
      openShortcutsGuideModal(state.currentRoute);
      return true;
    }
    if (ev.key === '/') {
      if (focusCurrentSearchInput()) {
        ev.preventDefault();
        return true;
      }
      return false;
    }
    if (k === 'g') {
      ev.preventDefault();
      activateGPrefix(state.activeMode === 'GESTAO');
      return true;
    }

    if (state.currentRoute === 'atendimento' || state.currentRoute === 'dashboard') {
      if (global.CTI_VIEW_DASHBOARD?.handleDashboardHotkey?.(ev.key, ev)) {
        ev.preventDefault();
        return true;
      }
    }
    if (state.currentRoute === 'bancada') {
      if (global.CTI_VIEW_BALCAO?.handleBenchHotkey?.(ev.key, handlers.refreshView)) {
        ev.preventDefault();
        return true;
      }
    }
    return false;
  }

  global.CTI_KEYBOARD = {
    handleKeyEvent,
    openShortcutsGuideModal,
    focusCurrentSearchInput,
    GUIDE_SECTIONS
  };
})(window);
