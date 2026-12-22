(function bootstrapCtiApp(global) {
  'use strict';

  const appRoot = () => document.getElementById('app-root');
  let mobileAllowFullGestao = false;
  let gestaoAlerts = { updaterData: null, weeklyReminder: null, keyMode: 'AUTO' };

  let lastViewSignature = '';

  async function refreshGestaoAlerts() {
    const { state } = global.CTI_STATE;
    const canGestao = state.operator?.perfil === 'GESTAO' || Boolean(state.gestaoElevated);
    if (!canGestao) {
      gestaoAlerts = { updaterData: null, weeklyReminder: null, keyMode: 'AUTO' };
      return;
    }
    try {
      const [updaterData, vaultData] = await Promise.all([
        global.CTI_API.get('/api/updater/status', { skipAuthHook: true }),
        global.CTI_API.get('/api/vault/backups', { skipAuthHook: true })
      ]);
      gestaoAlerts = {
        updaterData,
        weeklyReminder: vaultData?.weekly_reminder || null,
        keyMode: vaultData?.config?.key_mode || 'AUTO'
      };
      if (state.operator) renderAppShell({ reason: 'alerts' });
    } catch (_err) {
      // Ignora erro secundario de alerta
    }
  }

  function getNavConfig() {
    const { state } = global.CTI_STATE;
    const isGestaoView = state.activeMode === 'GESTAO';
    const balcaoItems = global.CTI_VIEW_BALCAO.getBalcaoNavItems();
    const gestaoItems = isGestaoView ? global.CTI_VIEW_GESTAO.getGestaoNavItems(state.settings) : [];
    return { balcaoItems, gestaoItems, all: [...balcaoItems, ...gestaoItems] };
  }

  function resolveAppRoute(routeId) {
    if (routeId === 'dashboard') return 'atendimento';
    const wppResolved = global.CTI_VIEW_WHATSAPP.resolveWhatsappRoute(routeId);
    return global.CTI_VIEW_GESTAO.resolveGestaoRoute(wppResolved);
  }

  function navigate(routeId) {
    const { setState } = global.CTI_STATE;
    const nav = getNavConfig();
    const resolved = resolveAppRoute(routeId);
    const valid = nav.all.some((i) => i.id === resolved);
    const target = valid ? resolved : 'atendimento';
    setState({ currentRoute: target }, { reason: 'nav' });
    global.CTI_TELEMETRY?.recordAction('nav', `#${target}`);
    if (global.location.hash !== `#${target}`) {
      global.location.hash = `#${target}`;
    }
  }

  async function toggleBalcaoGestaoMode() {
    const { state, setState } = global.CTI_STATE;
    const { ActionDialog, Toast } = global.CTI_UI;

    if (state.activeMode === 'GESTAO') {
      const balcaoIds = new Set(global.CTI_VIEW_BALCAO.getBalcaoNavItems().map((i) => i.id));
      mobileAllowFullGestao = false;
      global.CTI_SHELL_HELPERS.saveLocalUiPrefs({ activeMode: 'BALCAO' });
      setState({
        activeMode: 'BALCAO',
        currentRoute: balcaoIds.has(state.currentRoute) ? state.currentRoute : 'atendimento'
      });
      Toast.show('Modo Balcão ativado (interface limpa).', 'ok', 2200);
      return;
    }

    if (state.operator?.perfil === 'GESTAO' || state.gestaoElevated) {
      global.CTI_SHELL_HELPERS.saveLocalUiPrefs({ activeMode: 'GESTAO' });
      setState({ activeMode: 'GESTAO' });
      Toast.show('Modo Gestão ativado.', 'ok', 2200);
      return;
    }

    const pin = await ActionDialog.prompt({
      title: 'PIN de Gestão Obrigatório',
      subtitle: 'Operador atual possui perfil Balcão',
      label: 'Informe o PIN de Gestão',
      inputType: 'password',
      minLength: 4,
      confirmLabel: 'Desbloquear Gestão'
    });
    if (!pin) return;

    try {
      await global.CTI_API.post('/api/auth/verify-gestao-pin', { pin });
      global.CTI_SHELL_HELPERS.saveLocalUiPrefs({ activeMode: 'GESTAO' });
      setState({ gestaoElevated: true, activeMode: 'GESTAO' });
      Toast.show('Modo Gestão desbloqueado.', 'ok');
    } catch (err) {
      Toast.show(err.message, 'danger');
    }
  }

  function openLanQrModal() {
    return global.CTI_SHELL_HELPERS.openLanQrModal();
  }

  function openPdvModal(opts = {}) {
    global.CTI_MODAL_PDV.open({
      tab: opts.tab || 'pendencias',
      preselectOsId: opts.preselectOsId || null,
      onCompleted: () => renderAppShell({ forceViewRender: true, silent: true })
    });
  }

  function openNewOsModal() {
    global.CTI_MODAL_CHECKIN.open({
      onCreated: () => {
        global.CTI_STATE.markLocalAction?.(700);
        renderAppShell({ forceViewRender: true, silent: true });
      }
    });
  }

  function openMobileDrawer() {
    return global.CTI_SHELL_HELPERS.openMobileDrawer({
      nav: getNavConfig(), state: global.CTI_STATE.state, navigate, toggleBalcaoGestaoMode,
      openLanQrModal, openPdvModal, triggerSpotlight, openNewOs: openNewOsModal, doLogout
    });
  }

  function triggerSpotlight() {
    global.CTI_SHELL_HELPERS.openGlobalSpotlight({
      nav: getNavConfig(),
      state: global.CTI_STATE.state,
      navigate,
      openPdvModal,
      toggleBalcaoGestaoMode,
      toggleFocusShortcut,
      refreshShell: () => renderAppShell({ forceViewRender: true, silent: true })
    });
  }

  function toggleFocusShortcut() {
    const { state, setState } = global.CTI_STATE;
    const nextSettings = { ...state.settings, focus_mode: !state.settings.focus_mode };
    global.CTI_SHELL_HELPERS.saveLocalUiPrefs({ focus_mode: nextSettings.focus_mode });
    global.CTI_THEME.applyThemeSettings(nextSettings);
    setState({ settings: nextSettings }, { reason: 'theme' });
    global.CTI_UI.Toast.show(nextSettings.focus_mode ? 'Modo Foco F8 ativo.' : 'Modo Foco F8 desativado.', 'info', 2000);
  }

  async function doLogout() {
    lastViewSignature = '';
    await global.CTI_API.post('/api/auth/logout', {}, { skipAuthHook: true });
    global.CTI_STATE.disconnectWebSocket();
    await loadStatusAndBoot();
  }

  function bindShellEvents(root) {
    global.CTI_SHELL_HELPERS.bindShellDelegatedEvents(root, {
      navigate,
      triggerSpotlight,
      openPdvModal,
      openMobileDrawer,
      toggleBalcaoGestaoMode,
      toggleFocusShortcut,
      refreshView: () => renderAppShell({ forceViewRender: true, silent: false }),
      doLogout,
      openNewOs: openNewOsModal,
      openUpdateAlert: () => global.CTI_VIEW_GESTAO_UPDATER?.openUpdateWizardModal({
        updaterData: gestaoAlerts.updaterData,
        weeklyReminder: gestaoAlerts.weeklyReminder,
        keyMode: gestaoAlerts.keyMode,
        askVaultPassword: async () => global.CTI_UI.ActionDialog.prompt({
          title: 'Senha Mestra do Cofre',
          label: 'Informe a senha mestra do Cofre AES-256-GCM',
          inputType: 'password',
          minLength: 6,
          confirmLabel: 'Confirmar'
        }),
        onCompleted: () => refreshGestaoAlerts()
      })
    });
  }

  function renderAppShell(meta = {}) {
    const root = appRoot();
    const { state } = global.CTI_STATE;
    const { escapeHtml } = global.CTI_UI;
    const { icon, getDefaultBrandSvgForMode } = global.CTI_ICONS;
    const s = state.settings || {};
    const sw = s.switches || {};
    const nav = getNavConfig();
    const isGestao = state.activeMode === 'GESTAO';
    const isHybrid = s.operation_mode === 'HYBRID';
    const brandSvg = s.brand_icon_svg || getDefaultBrandSvgForMode(s.operation_mode);
    const hasShellMounted = Boolean(root.querySelector('.app-shell'));

    if (hasShellMounted && meta.reason === 'sidebar') {
      root.querySelector('.app-shell').classList.toggle('is-sidebar-collapsed', Boolean(state.sidebarCollapsed));
      return;
    }

    const activeNavItem = nav.all.find((i) => i.id === state.currentRoute);
    const activeRouteLabel = activeNavItem ? activeNavItem.label : 'Atendimento';
    const getRouteInfo = global.CTI_SHELL_HELPERS.getRouteInfo;
    const routeInfo = getRouteInfo(state.currentRoute, activeRouteLabel);
    const configItem = isGestao ? nav.gestaoItems.find((i) => i.id === 'configuracoes') : null;
    const gestaoMainItems = isGestao ? nav.gestaoItems.filter((i) => i.id !== 'configuracoes') : [];

    const shellHtml = `
      <div id="app-shell-root" class="app-shell ${state.sidebarCollapsed ? 'is-sidebar-collapsed' : ''}">
        <aside class="sidebar">
          <div class="sidebar-head">
            <button type="button" class="brand-box" id="btn-brand-theme" title="Clique para alternar tema Claro/Escuro">
              <div class="brand-mark">
                ${brandSvg}
                <span class="brand-theme-dot" aria-hidden="true">${icon(global.CTI_THEME?.isDarkTheme(s.theme_mode) ? 'sun' : 'moon')}</span>
              </div>
              <div class="brand-meta">
                <div class="brand-name">${escapeHtml(s.brand_name || 'CTI Pro Oficina')}</div>
                <div class="brand-slogan">${escapeHtml(s.brand_slogan || 'Oficina de Precisão Óptica')}</div>
              </div>
            </button>
            <button type="button" class="btn btn-icon btn-ghost btn-sm hide-mobile" id="btn-toggle-sidebar" aria-label="Recolher ou expandir barra lateral" title="Recolher/Expandir barra lateral">
              <span class="icon">${icon('sidebar')}</span>
            </button>
          </div>

          <div class="sidebar-quick-actions hide-mobile" style="display:flex; flex-direction:column; gap:8px;">
            <button type="button" class="btn btn-accent btn-sm" id="btn-sidebar-nova-os" data-nav-tooltip="Nova OS (F4)" style="width:100%; justify-content:center;">
              <span class="icon">${icon('plus')}</span>
              <span class="sidebar-quick-label">Nova OS</span>
            </button>
            ${isHybrid ? `
              <div class="segmented sidebar-quick-label" style="width:100%;">
                <button type="button" class="segmented-btn ${state.domainFilter === 'ALL' ? 'is-active' : ''}" data-dom-filter="ALL" style="flex:1;">Todos</button>
                <button type="button" class="segmented-btn ${state.domainFilter === 'OPTICA' ? 'is-active' : ''}" data-dom-filter="OPTICA" style="flex:1;">Óptica</button>
                <button type="button" class="segmented-btn ${state.domainFilter === 'CUTELARIA' ? 'is-active' : ''}" data-dom-filter="CUTELARIA" style="flex:1;">Afiação</button>
              </div>
            ` : ''}
          </div>

          <div class="nav-scroll">
            <div class="nav-group">
              <div class="eyebrow nav-section-label">Balcão</div>
              ${nav.balcaoItems.map((item) => `
                  <button type="button" class="nav-item ${state.currentRoute === item.id ? 'is-active' : ''}" data-nav="${item.id}" data-nav-tooltip="${escapeHtml(item.label)}" aria-label="${escapeHtml(item.label)}">
                    <span class="nav-item-main">
                      <span class="icon">${icon(item.icon)}</span>
                      <span class="nav-label">${escapeHtml(item.label)}</span>
                    </span>
                    ${item.shortcut ? `<span class="kbd nav-kbd">${item.shortcut}</span>` : ''}
                  </button>
                `).join('')}
            </div>

            ${isGestao && gestaoMainItems.length > 0 ? `
              <div class="nav-group">
                <div class="eyebrow nav-section-label">Gestão</div>
                ${gestaoMainItems.map((item) => `
                    <button type="button" class="nav-item ${state.currentRoute === item.id ? 'is-active' : ''}" data-nav="${item.id}" data-nav-tooltip="${escapeHtml(item.label)}" aria-label="${escapeHtml(item.label)}">
                      <span class="nav-item-main">
                        <span class="icon">${icon(item.icon)}</span>
                        <span class="nav-label">${escapeHtml(item.label)}</span>
                      </span>
                      ${item.shortcut ? `<span class="kbd nav-kbd">${item.shortcut}</span>` : ''}
                    </button>
                  `).join('')}
              </div>
            ` : ''}
          </div>

          <div class="sidebar-footer">
            ${isGestao && (gestaoAlerts.updaterData?.staged?.ready || gestaoAlerts.updaterData?.last_check?.update_available) ? `
              <button type="button" class="btn btn-sm badge-accent" id="btn-top-update-alert" title="Nova atualização pronta para revisar">
                <span class="led led-accent"></span>
                <span class="sidebar-quick-label">Atualização v${escapeHtml(gestaoAlerts.updaterData?.staged?.version || gestaoAlerts.updaterData?.last_check?.latest_version || '')}</span>
              </button>
            ` : (isGestao && gestaoAlerts.weeklyReminder?.due ? `
              <button type="button" class="btn btn-sm badge-warn" id="btn-top-backup-alert" title="Lembrete semanal de Backup Completo">
                <span class="led led-amber"></span>
                <span class="sidebar-quick-label">Backup Semanal</span>
              </button>
            ` : '')}
            <button type="button" class="nav-item" id="btn-sidebar-shortcuts" data-nav-tooltip="Atalhos (?)" aria-label="Atalhos de teclado">
              <span class="nav-item-main">
                <span class="icon">${icon('info')}</span>
                <span class="nav-label">Atalhos</span>
              </span>
              <span class="kbd nav-kbd">?</span>
            </button>
            ${configItem ? `
              <button type="button" class="nav-item ${state.currentRoute === configItem.id ? 'is-active' : ''}" data-nav="${configItem.id}" data-nav-tooltip="${escapeHtml(configItem.label)}" aria-label="${escapeHtml(configItem.label)}">
                <span class="nav-item-main">
                  <span class="icon">${icon(configItem.icon)}</span>
                  <span class="nav-label">${escapeHtml(configItem.label)}</span>
                </span>
                ${isGestao && gestaoAlerts.weeklyReminder?.due ? '<span class="led led-amber" title="Backup completo pendente (+7 dias)" aria-label="Backup pendente"></span>' : ''}
              </button>
            ` : ''}
            ${global.CTI_SHELL_HELPERS.renderUserMenuHtml({
              operator: state.operator,
              settings: s,
              isGestao,
              wsConnected: state.wsConnected,
              connectedClients: state.connectedClients || 0
            })}
          </div>
        </aside>

        <div class="main-column" data-morph-key="main-column">
          <header class="topbar mobile-only-topbar">
            <div class="topbar-left">
              <div class="topbar-route-wrap" id="topbar-route-wrap">
                <button type="button" class="topbar-route-btn" id="btn-route-info" aria-haspopup="true" aria-expanded="false"><span class="topbar-route-label">${escapeHtml(activeRouteLabel)}</span><span class="icon topbar-route-info-icon">${icon('info')}</span></button>
                <div class="topbar-route-popover" role="tooltip"><strong>${escapeHtml(routeInfo.title)}</strong><p>${escapeHtml(routeInfo.desc)}</p></div>
              </div>
            </div>
            <div class="topbar-right">
              <button type="button" class="btn btn-icon btn-sm" id="btn-spotlight-mobile" title="Buscar"><span class="icon">${icon('search')}</span></button>
              <button type="button" class="btn btn-sm" id="btn-top-pdv-mob" title="PDV"><span class="icon">${icon('bolt')}</span></button>
              <button type="button" class="btn btn-accent btn-sm" id="btn-top-nova-os-mob" title="Nova OS"><span class="icon">${icon('plus')}</span></button>
            </div>
          </header>

          <main class="main-content" data-morph-key="main-content">
            <div id="sim-mode-banner" class="sim-mode-banner" style="display:none;" role="status" aria-live="polite">
              <span>Modo Simulação ativo — dados fictícios (banco separado). Para sair, acesse Configurações &gt; Simulador.</span>
              <button type="button" class="sim-mode-banner-close" id="btn-dismiss-sim-banner" aria-label="Fechar aviso de simulação" title="Fechar aviso até reiniciar o aplicativo">
                <span class="icon">${icon('close')}</span>
              </button>
            </div>
            <div id="view-container" data-morph-skip="true" class="content-wrap ${state.currentRoute === 'bancada' ? 'content-wrap--kanban' : ''}"></div>
          </main>
        </div>

        <nav class="bottom-nav" aria-label="Navegação móvel">
          ${nav.balcaoItems.slice(0, 4).map((item) => `
            <button type="button" class="bottom-nav-btn ${state.currentRoute === item.id ? 'is-active' : ''}" data-nav="${item.id}">
              <span class="icon">${icon(item.icon)}</span>
              <span>${escapeHtml(item.label.split(' ')[0])}</span>
            </button>
          `).join('')}
          <button type="button" class="bottom-nav-btn" id="btn-mobile-more">
            <span class="icon">${icon('menu')}</span>
            <span>Mais</span>
          </button>
        </nav>
      </div>
    `;

    bindShellEvents(root);
    if (hasShellMounted && global.CTI_DOM) {
      global.CTI_DOM.morphHtml(root, shellHtml, { scrollContainer: null });
    } else {
      root.innerHTML = shellHtml.trim();
    }

    if (meta.reason === 'ws-status' || meta.reason === 'theme' || meta.reason === 'alerts') {
      return;
    }

    const viewSignature = [
      state.operator?.id || '',
      state.activeMode,
      state.currentRoute,
      state.domainFilter,
      s.operation_mode || '',
      Boolean(s.partners_mode_enabled),
      mobileAllowFullGestao
    ].join('|');

    const shouldRefreshView = !hasShellMounted
      || viewSignature !== lastViewSignature
      || meta.reason === 'ws-sync'
      || Boolean(meta.forceViewRender);

    if (!shouldRefreshView) return;
    lastViewSignature = viewSignature;

    const viewContainer = root.querySelector('#view-container');
    const balcaoIds = new Set(nav.balcaoItems.map((i) => i.id));
    const ctx = {
      operator: state.operator,
      settings: state.settings,
      silent: Boolean(meta.silent || meta.reason === 'ws-sync'),
      navigate,
      openPdv: openPdvModal,
      refreshApp: loadStatusAndBoot
    };

    if (balcaoIds.has(state.currentRoute)) {
      global.CTI_VIEW_BALCAO.renderBalcaoRoute(state.currentRoute, viewContainer, ctx);
    } else if (isGestao) {
      if (global.innerWidth < 768 && !mobileAllowFullGestao) {
        const navItem = nav.gestaoItems.find((i) => i.id === state.currentRoute);
        global.CTI_SHELL_HELPERS.renderMobileGestaoGate(viewContainer, {
          routeLabel: navItem ? navItem.label : 'Gestão',
          onGoBack: () => navigate('atendimento'),
          onForceOpen: () => {
            mobileAllowFullGestao = true;
            renderAppShell({ forceViewRender: true });
          }
        });
      } else {
        global.CTI_VIEW_GESTAO.renderGestaoRoute(state.currentRoute, viewContainer, ctx);
      }
    } else {
      global.CTI_VIEW_BALCAO.renderBalcaoRoute('atendimento', viewContainer, ctx);
    }
  }

  async function loadStatusAndBoot(preferredMode = null) {
    try {
      const status = await global.CTI_API.get('/api/system/status', { skipAuthHook: true });
      global.CTI_THEME.applyThemeSettings(status.settings || {});

      if (!status.lan_authorized || status.setup_required || !status.authenticated) {
        lastViewSignature = '';
        global.CTI_STATE.disconnectWebSocket();
        global.CTI_STATE.setState({ status, operator: null, settings: status.settings || {} });
        global.CTI_AUTH_SCREEN.renderAuthScreen(appRoot(), status, (chosenMode) => loadStatusAndBoot(chosenMode));
        return;
      }

      const hashRoute = (global.location.hash || '').replace(/^#/, '');
      const defaultCompact = global.innerWidth >= 768 && global.innerWidth <= 1280;
      const canGestao = status.operator?.perfil === 'GESTAO' || Boolean(status.gestao_elevated);
      const localPrefs = global.CTI_SHELL_HELPERS.loadLocalUiPrefs();
      const effectiveSettings = (!canGestao || localPrefs.localOnlyTheme)
        ? {
          ...(status.settings || {}),
          theme_mode: localPrefs.theme_mode || status.settings?.theme_mode,
          accent_color: localPrefs.accent_color || status.settings?.accent_color,
          ui_custom_theme: localPrefs.ui_custom_theme || status.settings?.ui_custom_theme,
          focus_mode: localPrefs.focus_mode !== undefined ? Boolean(localPrefs.focus_mode) : Boolean(status.settings?.focus_mode),
          switches: { ...(status.settings?.switches || {}), compact_tables: localPrefs.compact_tables !== undefined ? Boolean(localPrefs.compact_tables) : Boolean(status.settings?.switches?.compact_tables) }
        }
        : (status.settings || {});
      global.CTI_THEME.applyThemeSettings(effectiveSettings);

      const savedMode = localPrefs.activeMode === 'BALCAO' || localPrefs.activeMode === 'GESTAO' ? localPrefs.activeMode : null;
      const nextMode = preferredMode && canGestao ? preferredMode : (canGestao ? (global.CTI_STATE.state.operator ? global.CTI_STATE.state.activeMode : (savedMode || 'GESTAO')) : 'BALCAO');
      if (preferredMode && canGestao) global.CTI_SHELL_HELPERS.saveLocalUiPrefs({ activeMode: nextMode });
      const resolvedHash = hashRoute ? resolveAppRoute(hashRoute) : '';
      const initialRoute = resolvedHash
        ? (canGestao ? resolvedHash : (global.CTI_VIEW_BALCAO.getBalcaoNavItems().some((i) => i.id === resolvedHash) ? resolvedHash : 'atendimento'))
        : (global.CTI_STATE.state.currentRoute || 'atendimento');
      const nextSidebar = global.CTI_STATE.state.operator ? global.CTI_STATE.state.sidebarCollapsed : (localPrefs.sidebarCollapsed !== undefined ? Boolean(localPrefs.sidebarCollapsed) : defaultCompact);

      global.CTI_STATE.setState({
        status,
        operator: status.operator,
        gestaoElevated: Boolean(status.gestao_elevated),
        activeMode: nextMode,
        settings: effectiveSettings,
        domainFilter: global.CTI_STATE.state.operator ? global.CTI_STATE.state.domainFilter : (localPrefs.domainFilter || 'ALL'),
        connectedClients: status.connected_clients || 0,
        sidebarCollapsed: nextSidebar,
        currentRoute: initialRoute
      }, { forceViewRender: true });
      global.CTI_STATE.connectWebSocket();
      if (canGestao) refreshGestaoAlerts();
    } catch (err) {
      appRoot().innerHTML = `<main class="auth-screen"><div class="card auth-card"><p class="form-error">${global.CTI_UI.escapeHtml(err.message)}</p></div></main>`;
    }
  }

  function bindGlobalHotkeys() {
    document.addEventListener('keydown', (ev) => {
      const hasModal = Boolean(global.CTI_UI?.ModalManager?.hasOpen?.());
      if (ev.key === 'Escape') {
        if (global.CTI_UI.ModalManager.closeTop()) ev.preventDefault();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === 'd') {
        ev.preventDefault();
        if (global.CTI_STATE.state.operator) global.CTI_TELEMETRY?.openTelemetryModal();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
        const active = document.activeElement;
        if (!active || !active.matches('input, textarea')) {
          if (global.CTI_UI.UndoManager.undoActive()) ev.preventDefault();
        }
        return;
      }
      if (hasModal) {
        const low = ev.key.toLowerCase();
        if (((ev.ctrlKey || ev.metaKey) && (low === 'k' || low === 'y')) || ['F2', 'F3', 'F4', 'F6', 'F7', 'F8', 'F9'].includes(ev.key)) ev.preventDefault();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') { ev.preventDefault(); if (global.CTI_STATE.state.operator) triggerSpotlight(); return; }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') { ev.preventDefault(); if (global.CTI_STATE.state.operator) openPdvModal({ tab: 'pendencias' }); return; }
      if (!global.CTI_STATE.state.operator) return;
      if (ev.key === 'F2') { ev.preventDefault(); navigate('caixa'); }
      else if (ev.key === 'F3') { ev.preventDefault(); navigate('whatsapp'); }
      else if (ev.key === 'F4') { ev.preventDefault(); openNewOsModal(); }
      else if (ev.key === 'F6' && global.CTI_STATE.state.activeMode === 'GESTAO') { ev.preventDefault(); navigate('bi'); }
      else if (ev.key === 'F7') { ev.preventDefault(); openLanQrModal(); }
      else if (ev.key === 'F8') { ev.preventDefault(); toggleFocusShortcut(); }
      else if (ev.key === 'F9') {
        ev.preventDefault();
        if (global.CTI_STATE.state.activeMode === 'GESTAO') navigate('configuracoes');
        else document.getElementById('user-menu-wrap')?.classList.toggle('is-open');
      }
      else {
        if (global.CTI_KEYBOARD?.handleKeyEvent(ev, {
          navigate,
          refreshView: () => renderAppShell({ forceViewRender: true, silent: true })
        })) {
          return;
        }
        const active = document.activeElement;
        if (!active || !active.matches('input, select, textarea, [contenteditable="true"]')) {
          if (!global.CTI_UI.ModalManager.hasOpen() && ev.key.toLowerCase() === 'p') {
            const latestId = global.CTI_VIEW_BALCAO.getLatestOrderId();
            if (latestId) { ev.preventDefault(); global.CTI_PRINTER.printOrderById(latestId); }
          }
        }
      }
    });
  }

  let simBannerActive = false;
  let simBannerDismissed = global.CTI_SHELL_HELPERS.isSimBannerDismissed();
  function updateSimBanner(isActive) {
    simBannerActive = Boolean(isActive);
    if (!simBannerActive && simBannerDismissed) {
      simBannerDismissed = false;
      global.CTI_SHELL_HELPERS.setSimBannerDismissed(false);
    }
    const el = document.getElementById('sim-mode-banner');
    if (el) el.style.display = (simBannerActive && !simBannerDismissed) ? 'flex' : 'none';
  }
  document.addEventListener('click', (ev) => {
    if (ev.target && ev.target.closest && ev.target.closest('#btn-dismiss-sim-banner')) {
      simBannerDismissed = true;
      global.CTI_SHELL_HELPERS.setSimBannerDismissed(true);
      updateSimBanner(simBannerActive);
    }
  });
  function syncSimBannerFromServer() {
    global.CTI_API.get('/api/system/simulator/status')
      .then((res) => updateSimBanner(Boolean(res?.active)))
      .catch(() => {});
  }
  global.CTI_APP_SIM_BANNER = updateSimBanner;

  global.CTI_API.setOnAuthRequired(() => loadStatusAndBoot());
  global.CTI_STATE.subscribe((_st, meta) => {
    if (global.CTI_STATE.state.operator) {
      renderAppShell(meta);
      updateSimBanner(simBannerActive);
    }
  });
  global.CTI_STATE.onWsEvent?.((msg) => {
    if (!msg) return;
    if (msg.type === 'state:refresh') {
      syncSimBannerFromServer();
      renderAppShell({ forceViewRender: true, silent: true });
    } else if (msg.type === 'updater:available' || msg.type === 'updater:applied' || msg.type === 'vault:updated') {
      refreshGestaoAlerts();
    } else if (msg.type === 'sync:clients' && msg.payload?.action === 'join' && msg.originClientId && msg.originClientId !== global.CTI_STATE.state.clientId) {
      global.CTI_AUDIO?.playLanJoin();
      global.CTI_UI?.Toast.show(`Novo dispositivo conectado na rede LAN (${msg.connectedClients} online).`, 'info', 3000);
    } else if (msg.type === 'os:updated' && msg.payload?.status === 'PRONTO') {
      global.CTI_AUDIO?.playOrderReady();
    } else if (msg.type === 'os:updated' && msg.payload?.action === 'created') {
      global.CTI_AUDIO?.playOrderCreated();
    } else if (msg.type === 'cash:updated' && (msg.payload?.action === 'pay_order' || msg.payload?.action === 'direct_sale')) {
      global.CTI_AUDIO?.playCashIn();
    }
  });
  global.CTI_STATE.bindScannerCapture((osCode) => {
    if (!global.CTI_STATE.state.operator) return;
    if (global.CTI_UI?.ModalManager?.hasOpen?.()) {
      global.CTI_UI.Toast?.show(`Feche o modal atual antes de bipar ${osCode}.`, 'info', 2200);
      return;
    }
    global.CTI_AUDIO?.playScan();
    global.CTI_MODAL_OS_DETAIL.open(osCode, { openSettlement: true, onUpdated: () => renderAppShell({ forceViewRender: true, silent: true }) });
  });

  bindGlobalHotkeys();
  global.addEventListener('hashchange', () => {
    if (!global.CTI_STATE.state.operator) return;
    const nextHash = (global.location.hash || '').replace(/^#/, '');
    if (!nextHash) return;
    const resolved = resolveAppRoute(nextHash);
    if (resolved !== global.CTI_STATE.state.currentRoute) navigate(nextHash);
  });
  global.addEventListener('DOMContentLoaded', () => {
    loadStatusAndBoot().then?.(() => syncSimBannerFromServer());
    setTimeout(syncSimBannerFromServer, 600);
  });
})(window);
