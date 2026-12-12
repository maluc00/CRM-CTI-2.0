(function bootstrapCtiApp(global) {
  'use strict';

  const appRoot = () => document.getElementById('app-root');

  function getNavConfig() {
    const { state } = global.CTI_STATE;
    const isGestaoView = state.activeMode === 'GESTAO';
    const balcaoItems = global.CTI_VIEW_BALCAO.getBalcaoNavItems();
    const gestaoItems = isGestaoView ? global.CTI_VIEW_GESTAO.getGestaoNavItems(state.settings) : [];
    return { balcaoItems, gestaoItems, all: [...balcaoItems, ...gestaoItems] };
  }

  function resolveAppRoute(routeId) {
    const wppResolved = global.CTI_VIEW_WHATSAPP.resolveWhatsappRoute(routeId);
    return global.CTI_VIEW_GESTAO.resolveGestaoRoute(wppResolved);
  }

  function navigate(routeId) {
    const { setState } = global.CTI_STATE;
    const nav = getNavConfig();
    const resolved = resolveAppRoute(routeId);
    const valid = nav.all.some((i) => i.id === resolved);
    const target = valid ? resolved : 'atendimento';
    setState({ currentRoute: target });
    if (global.location.hash !== `#${target}`) {
      global.location.hash = `#${target}`;
    }
  }

  async function toggleBalcaoGestaoMode() {
    const { state, setState } = global.CTI_STATE;
    const { ActionDialog, Toast } = global.CTI_UI;

    if (state.activeMode === 'GESTAO') {
      const balcaoIds = new Set(global.CTI_VIEW_BALCAO.getBalcaoNavItems().map((i) => i.id));
      setState({
        activeMode: 'BALCAO',
        currentRoute: balcaoIds.has(state.currentRoute) ? state.currentRoute : 'atendimento'
      });
      Toast.show('Modo Balcao ativado (interface limpa).', 'ok', 2200);
      return;
    }

    if (state.operator?.perfil === 'GESTAO' || state.gestaoElevated) {
      setState({ activeMode: 'GESTAO' });
      Toast.show('Modo Gestao ativado.', 'ok', 2200);
      return;
    }

    const pin = await ActionDialog.prompt({
      title: 'PIN de Gestao Obrigatorio',
      subtitle: 'Operador atual possui perfil Balcao',
      label: 'Informe o PIN de Gestao',
      inputType: 'password',
      minLength: 4,
      confirmLabel: 'Desbloquear Gestao'
    });
    if (!pin) return;

    try {
      await global.CTI_API.post('/api/auth/verify-gestao-pin', { pin });
      setState({ gestaoElevated: true, activeMode: 'GESTAO' });
      Toast.show('Modo Gestao desbloqueado.', 'ok');
    } catch (err) {
      Toast.show(err.message, 'danger');
    }
  }

  async function openLanQrModal() {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    try {
      const info = await global.CTI_API.get('/api/system/lan');
      ModalManager.open({
        size: 'sm',
        title: 'Conectar Celular na Rede Local',
        subtitle: `Servidor HTTP: ${info.baseUrl}`,
        bodyHtml: `
          <div style="display:flex; flex-direction:column; align-items:center; gap:12px; text-align:center;">
            <div class="qr-box">${info.qrSvg || ''}</div>
            <p class="mono"><strong>${escapeHtml(info.baseUrl)}</strong></p>
            ${info.pinEnabled && info.pinCode ? `<p class="form-hint">PIN de Rede: <strong class="mono">${escapeHtml(info.pinCode)}</strong></p>` : ''}
            <p class="form-hint">Conecte o celular no mesmo Wi-Fi e aponte a camera para o QR Code.</p>
          </div>
        `,
        footerHtml: `<button type="button" class="btn btn-accent" data-qr-copy><span class="icon">${icon('copy')}</span><span>Copiar Link</span></button>`,
        onMount: (win) => {
          win.querySelector('[data-qr-copy]').addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(info.lanUrl || info.baseUrl);
              Toast.show('Link LAN copiado.', 'ok');
            } catch (_err) {
              Toast.show(info.lanUrl || info.baseUrl, 'info');
            }
          });
        }
      });
    } catch (err) {
      Toast.show(err.message, 'danger');
    }
  }

  function openPreferencesF9Modal() {
    const { ModalManager, Toast } = global.CTI_UI;
    const { state, setState } = global.CTI_STATE;
    const sw = (state.settings && state.settings.switches) || {};

    ModalManager.open({
      size: 'sm',
      title: 'Central de Preferencias (F9)',
      subtitle: 'Alternadores rapidos da ergonomia do posto de trabalho',
      bodyHtml: `
        <div class="auth-form">
          <div class="list-card-top">
            <span>Tema Escuro (Titanium Dark)</span>
            <label class="switch"><input type="checkbox" id="f9-dark" ${state.settings.theme_mode === 'titanium-dark' ? 'checked' : ''} /><span class="switch-track"></span></label>
          </div>
          <div class="list-card-top">
            <span>Modo Foco (F8)</span>
            <label class="switch"><input type="checkbox" id="f9-focus" ${state.settings.focus_mode ? 'checked' : ''} /><span class="switch-track"></span></label>
          </div>
          <div class="list-card-top">
            <span>Barra de Atalhos Inferior (HUD)</span>
            <label class="switch"><input type="checkbox" id="f9-hud" ${sw.hud_f9_visible !== false ? 'checked' : ''} /><span class="switch-track"></span></label>
          </div>
          <div class="list-card-top">
            <span>Teclas Rapidas de Troco no PDV</span>
            <label class="switch"><input type="checkbox" id="f9-change" ${sw.express_change_keys !== false ? 'checked' : ''} /><span class="switch-track"></span></label>
          </div>
        </div>
      `,
      footerHtml: `<button type="button" class="btn btn-accent" data-f9-close>Concluir</button>`,
      onMount: (win, ctrl) => {
        const savePref = async () => {
          const nextTheme = win.querySelector('#f9-dark').checked ? 'titanium-dark' : 'warm-atelier';
          const nextFocus = win.querySelector('#f9-focus').checked;
          const nextHud = win.querySelector('#f9-hud').checked;
          const nextChange = win.querySelector('#f9-change').checked;
          const nextSettings = {
            ...state.settings,
            theme_mode: nextTheme,
            focus_mode: nextFocus,
            switches: { ...sw, hud_f9_visible: nextHud, express_change_keys: nextChange }
          };
          global.CTI_THEME.applyThemeSettings(nextSettings);
          setState({ settings: nextSettings });

          if (state.operator?.perfil === 'GESTAO' || state.gestaoElevated) {
            try {
              await global.CTI_API.put('/api/system/settings', {
                theme_mode: nextTheme,
                focus_mode: nextFocus,
                switches: nextSettings.switches
              });
            } catch (err) {
              Toast.show(err.message, 'danger');
            }
          }
        };

        for (const chk of win.querySelectorAll('input[type="checkbox"]')) {
          chk.addEventListener('change', savePref);
        }
        win.querySelector('[data-f9-close]').addEventListener('click', () => ctrl.close());
      }
    });
  }

  function openPdvModal(opts = {}) {
    global.CTI_MODAL_PDV.open({
      tab: opts.tab || 'pendencias',
      preselectOsId: opts.preselectOsId || null,
      onCompleted: () => renderAppShell()
    });
  }

  function openMobileDrawer() {
    const { ModalManager, escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const nav = getNavConfig();
    const { state } = global.CTI_STATE;

    ModalManager.open({
      size: 'sm',
      title: 'Menu Completo',
      subtitle: `Modo atual: ${state.activeMode === 'GESTAO' ? 'Gestao' : 'Balcao'}`,
      bodyHtml: `
        <div class="nav-group">
          ${nav.all.map((item) => `
            <button type="button" class="nav-item ${state.currentRoute === item.id ? 'is-active' : ''}" data-drawer-nav="${item.id}">
              <span class="nav-item-main"><span class="icon">${icon(item.icon)}</span><span>${escapeHtml(item.label)}</span></span>
            </button>
          `).join('')}
        </div>
        <hr style="border:none; border-top:1px solid var(--border-subtle);" />
        <button type="button" class="btn" id="drawer-toggle-mode">${state.activeMode === 'GESTAO' ? 'Voltar ao Modo Balcao' : 'Entrar no Modo Gestao'}</button>
        <button type="button" class="btn" id="drawer-open-qr">QR Code Celular (F7)</button>
        <button type="button" class="btn btn-danger" id="drawer-logout">Sair / Trocar Operador</button>
      `,
      onMount: (win, ctrl) => {
        for (const btn of win.querySelectorAll('[data-drawer-nav]')) {
          btn.addEventListener('click', () => {
            ctrl.close();
            navigate(btn.getAttribute('data-drawer-nav'));
          });
        }
        win.querySelector('#drawer-toggle-mode').addEventListener('click', () => { ctrl.close(); toggleBalcaoGestaoMode(); });
        win.querySelector('#drawer-open-qr').addEventListener('click', () => { ctrl.close(); openLanQrModal(); });
        win.querySelector('#drawer-logout').addEventListener('click', () => { ctrl.close(); doLogout(); });
      }
    });
  }

  function triggerSpotlight() {
    const { state } = global.CTI_STATE;
    const nav = getNavConfig();
    const gestaoCfgCmds = state.activeMode === 'GESTAO' ? global.CTI_VIEW_GESTAO.getGestaoSpotlightCommands() : [];
    const wppCmds = global.CTI_VIEW_WHATSAPP.getWhatsappSpotlightCommands(state.activeMode === 'GESTAO');
    const commands = [
      { id: 'act:pdv', label: 'PDV / Baixa Rapida de Pendencia', hint: 'Quitar OS pendente ou venda avulsa', icon: 'bolt', shortcut: 'Ctrl+Y', keywords: 'pdv pagar receber baixa pendencia pix' },
      ...nav.all.map((n) => ({ id: `nav:${n.id}`, label: n.label, hint: 'Ir para tela', icon: n.icon, shortcut: n.shortcut })),
      ...wppCmds,
      ...gestaoCfgCmds,
      { id: 'act:nova-os', label: 'Nova Ordem de Servico', hint: 'Atendimento rapido', icon: 'plus', shortcut: 'F4' },
      { id: 'act:mode', label: 'Alternar Modo Balcao / Gestao', hint: 'Revelacao progressiva', icon: 'lock', shortcut: '' },
      { id: 'act:focus', label: 'Alternar Modo Foco', hint: 'Baixa distracao / OLED', icon: 'eye', shortcut: 'F8' },
      { id: 'act:qr', label: 'Conectar Celular (QR Code LAN)', hint: 'Pareamento Wi-Fi', icon: 'qrcode', shortcut: 'F7' },
      { id: 'act:prefs', label: 'Central de Preferencias', hint: 'Ajustes rapidos', icon: 'sliders', shortcut: 'F9' }
    ];

    global.CTI_SPOTLIGHT.openSpotlight({
      commands,
      asyncFetchPending: async () => {
        const res = await global.CTI_API.get('/api/cash/pending-orders?limit=8');
        return (res.orders || []).map((o) => ({
          id: `payos:${o.id}`,
          osId: o.id,
          label: `Receber ${o.codigo_os} - ${o.cliente_nome}`,
          hint: `${o.status} | ${(o.itens || []).map((i) => i.descricao).slice(0, 2).join(', ')}`,
          icon: 'wallet',
          badge: `R$ ${Number(o.saldo_devedor || 0).toFixed(2).replace('.', ',')}`,
          badgeClass: o.status === 'PRONTO' ? 'badge-ok' : 'badge-warn',
          keywords: `pagar receber baixa pendencia ${o.codigo_os} ${o.cliente_nome} ${o.cliente_telefone || ''}`
        }));
      },
      onExecute: (cmd) => {
        if (cmd.id.startsWith('payos:')) return openPdvModal({ tab: 'pendencias', preselectOsId: cmd.osId });
        if (cmd.id.startsWith('nav:')) return navigate(cmd.id.slice(4));
        if (cmd.id === 'act:nova-os') return global.CTI_MODAL_CHECKIN.open({ onCreated: () => renderAppShell() });
        if (cmd.id === 'act:pdv') return openPdvModal({ tab: 'pendencias' });
        if (cmd.id === 'act:mode') return toggleBalcaoGestaoMode();
        if (cmd.id === 'act:focus') return toggleFocusShortcut();
        if (cmd.id === 'act:qr') return openLanQrModal();
        if (cmd.id === 'act:prefs') return openPreferencesF9Modal();
      }
    });
  }

  function toggleFocusShortcut() {
    const { state, setState } = global.CTI_STATE;
    const nextSettings = { ...state.settings, focus_mode: !state.settings.focus_mode };
    global.CTI_THEME.applyThemeSettings(nextSettings);
    setState({ settings: nextSettings });
    global.CTI_UI.Toast.show(nextSettings.focus_mode ? 'Modo Foco F8 ativo.' : 'Modo Foco F8 desativado.', 'info', 2000);
  }

  async function doLogout() {
    await global.CTI_API.post('/api/auth/logout', {}, { skipAuthHook: true });
    global.CTI_STATE.disconnectWebSocket();
    await loadStatusAndBoot();
  }

  function renderAppShell() {
    const root = appRoot();
    const { state, setState } = global.CTI_STATE;
    const { escapeHtml } = global.CTI_UI;
    const { icon, getDefaultBrandSvgForMode } = global.CTI_ICONS;
    const s = state.settings || {};
    const nav = getNavConfig();
    const isGestao = state.activeMode === 'GESTAO';
    const isHybrid = s.operation_mode === 'HYBRID';
    const showHud = !s.switches || s.switches.hud_f9_visible !== false;
    const brandSvg = s.brand_icon_svg || getDefaultBrandSvgForMode(s.operation_mode);

    root.innerHTML = `
      <div class="app-shell ${state.sidebarCollapsed ? 'is-sidebar-collapsed' : ''}">
        <aside class="sidebar">
          <div class="brand-box">
            <div class="brand-mark">${brandSvg}</div>
            <div class="brand-meta">
              <div class="brand-name">${escapeHtml(s.brand_name || 'CTI Pro Oficina')}</div>
              <div class="brand-slogan">${escapeHtml(s.brand_slogan || 'Oficina de Precisao Optica')}</div>
            </div>
          </div>

          <div class="nav-scroll">
            <div class="nav-group">
              <div class="eyebrow nav-section-label">Balcao</div>
              ${nav.balcaoItems.map((item) => `
                <button type="button" class="nav-item ${state.currentRoute === item.id ? 'is-active' : ''}" data-nav="${item.id}" title="${escapeHtml(item.label)}">
                  <span class="nav-item-main">
                    <span class="icon">${icon(item.icon)}</span>
                    <span class="nav-label">${escapeHtml(item.label)}</span>
                  </span>
                  ${item.shortcut ? `<span class="kbd nav-kbd">${item.shortcut}</span>` : ''}
                </button>
              `).join('')}
            </div>

            ${isGestao ? `
              <div class="nav-group">
                <div class="eyebrow nav-section-label">Gestao</div>
                ${nav.gestaoItems.map((item) => `
                  <button type="button" class="nav-item ${state.currentRoute === item.id ? 'is-active' : ''}" data-nav="${item.id}" title="${escapeHtml(item.label)}">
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
            <div class="sync-pill" title="Sincronizacao LAN WebSocket">
              <span class="sync-pill-left">
                <span class="led ${state.wsConnected ? 'led-green' : 'led-amber'}"></span>
                <span class="sync-text">${state.wsConnected ? 'LAN Conectado' : 'Reconectando'}</span>
              </span>
              <span class="mono sync-text">${state.connectedClients || 0}</span>
            </div>
            <button type="button" class="nav-item" id="btn-logout-sidebar" title="Trocar Operador">
              <span class="nav-item-main">
                <span class="icon">${icon('logout')}</span>
                <span class="nav-label">Sair (${escapeHtml(state.operator?.login || '')})</span>
              </span>
            </button>
          </div>
        </aside>

        <div class="main-column">
          <header class="topbar">
            <div class="topbar-left">
              <button type="button" class="btn btn-icon btn-ghost hide-mobile" id="btn-toggle-sidebar" title="Recolher/Expandir barra lateral">
                <span class="icon">${icon('sidebar')}</span>
              </button>
              <span class="badge ${isGestao ? 'badge-accent' : ''}">${isGestao ? 'Gestao' : 'Balcao'}</span>
            </div>

            <div class="topbar-center">
              <button type="button" class="spotlight-trigger" id="btn-spotlight">
                <span class="spotlight-trigger-left">
                  <span class="icon">${icon('search')}</span>
                  <span>Baixa rapida, OS ou comando...</span>
                </span>
                <span class="kbd">Ctrl+K</span>
              </button>
              ${isHybrid ? `
                <div class="segmented hide-mobile">
                  <button type="button" class="segmented-btn ${state.domainFilter === 'ALL' ? 'is-active' : ''}" data-dom-filter="ALL">Todos</button>
                  <button type="button" class="segmented-btn ${state.domainFilter === 'OPTICA' ? 'is-active' : ''}" data-dom-filter="OPTICA">Optica</button>
                  <button type="button" class="segmented-btn ${state.domainFilter === 'CUTELARIA' ? 'is-active' : ''}" data-dom-filter="CUTELARIA">Afiacao</button>
                </div>
              ` : ''}
            </div>

            <div class="topbar-right">
              <button type="button" class="btn btn-sm" id="btn-top-pdv" title="PDV e Baixa Rapida de Pendencia (Ctrl+Y)">
                <span class="icon">${icon('bolt')}</span>
                <span class="topbar-label-long">PDV</span>
              </button>
              <button type="button" class="btn btn-accent btn-sm" id="btn-top-nova-os">
                <span class="icon">${icon('plus')}</span>
                <span class="topbar-label-long">Nova OS</span>
              </button>
              <button type="button" class="mode-switch-pill ${isGestao ? 'is-gestao' : ''}" id="btn-toggle-mode" title="Alternar entre Modo Balcao e Modo Gestao">
                <span class="led ${isGestao ? 'led-accent' : 'led-green'}"></span>
                <span>${isGestao ? 'Modo Gestao' : 'Modo Balcao'}</span>
              </button>
              <button type="button" class="btn btn-icon btn-sm hide-mobile" id="btn-top-qr" title="Conectar celular (F7)">
                <span class="icon">${icon('qrcode')}</span>
              </button>
              <button type="button" class="btn btn-icon btn-sm" id="btn-top-theme" title="Alternar tema claro/escuro">
                <span class="icon">${icon(s.theme_mode === 'titanium-dark' ? 'sun' : 'moon')}</span>
              </button>
              <button type="button" class="operator-pill hide-mobile" id="btn-top-prefs" title="Preferencias F9">
                <span class="icon">${icon('sliders')}</span>
                <span class="topbar-label-long">${escapeHtml(state.operator?.nome || 'Operador')}</span>
              </button>
            </div>
          </header>

          <main class="main-content">
            <div id="view-container" class="content-wrap ${state.currentRoute === 'bancada' ? 'content-wrap--kanban' : ''}"></div>
          </main>

          ${showHud ? `
            <footer class="keyboard-hud">
              <div class="hud-items">
                <span class="hud-item"><span class="kbd">F4</span> Nova OS</span>
                <span class="hud-item"><span class="kbd">Ctrl+Y</span> PDV</span>
                <span class="hud-item"><span class="kbd">Ctrl+K</span> Spotlight</span>
                <span class="hud-item"><span class="kbd">Ctrl+Z</span> Desfazer</span>
                <span class="hud-item"><span class="kbd">F7</span> Celular</span>
                <span class="hud-item"><span class="kbd">F8</span> Foco</span>
                <span class="hud-item"><span class="kbd">F9</span> Preferencias</span>
              </div>
              <span>${escapeHtml(state.operator?.nome || '')} (${escapeHtml(state.operator?.perfil || '')})</span>
            </footer>
          ` : ''}
        </div>

        <nav class="bottom-nav" aria-label="Navegacao movel">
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

    for (const btn of root.querySelectorAll('[data-nav]')) {
      btn.addEventListener('click', () => navigate(btn.getAttribute('data-nav')));
    }
    for (const btn of root.querySelectorAll('[data-dom-filter]')) {
      btn.addEventListener('click', () => setState({ domainFilter: btn.getAttribute('data-dom-filter') }));
    }

    root.querySelector('#btn-toggle-sidebar')?.addEventListener('click', () => {
      setState({ sidebarCollapsed: !state.sidebarCollapsed });
    });
    root.querySelector('#btn-spotlight').addEventListener('click', triggerSpotlight);
    root.querySelector('#btn-top-pdv').addEventListener('click', () => openPdvModal({ tab: 'pendencias' }));
    root.querySelector('#btn-top-nova-os').addEventListener('click', () => {
      global.CTI_MODAL_CHECKIN.open({ onCreated: () => renderAppShell() });
    });
    root.querySelector('#btn-toggle-mode').addEventListener('click', toggleBalcaoGestaoMode);
    root.querySelector('#btn-top-qr')?.addEventListener('click', openLanQrModal);
    root.querySelector('#btn-top-prefs')?.addEventListener('click', openPreferencesF9Modal);
    root.querySelector('#btn-mobile-more')?.addEventListener('click', openMobileDrawer);
    root.querySelector('#btn-logout-sidebar').addEventListener('click', doLogout);

    root.querySelector('#btn-top-theme').addEventListener('click', async () => {
      const nextTheme = s.theme_mode === 'titanium-dark' ? 'warm-atelier' : 'titanium-dark';
      const nextSettings = { ...s, theme_mode: nextTheme };
      global.CTI_THEME.applyThemeSettings(nextSettings);
      setState({ settings: nextSettings });
      if (state.operator?.perfil === 'GESTAO' || state.gestaoElevated) {
        try { await global.CTI_API.put('/api/system/settings', { theme_mode: nextTheme }); } catch (_err) {}
      }
    });

    const viewContainer = root.querySelector('#view-container');
    const balcaoIds = new Set(nav.balcaoItems.map((i) => i.id));
    const ctx = {
      operator: state.operator,
      settings: state.settings,
      navigate,
      openPdv: openPdvModal,
      refreshApp: loadStatusAndBoot
    };

    if (balcaoIds.has(state.currentRoute)) {
      global.CTI_VIEW_BALCAO.renderBalcaoRoute(state.currentRoute, viewContainer, ctx);
    } else if (isGestao) {
      global.CTI_VIEW_GESTAO.renderGestaoRoute(state.currentRoute, viewContainer, ctx);
    } else {
      global.CTI_VIEW_BALCAO.renderBalcaoRoute('atendimento', viewContainer, ctx);
    }
  }

  async function loadStatusAndBoot(preferredMode = null) {
    try {
      const status = await global.CTI_API.get('/api/system/status', { skipAuthHook: true });
      global.CTI_THEME.applyThemeSettings(status.settings || {});

      if (!status.lan_authorized || status.setup_required || !status.authenticated) {
        global.CTI_STATE.disconnectWebSocket();
        global.CTI_STATE.setState({ status, operator: null, settings: status.settings || {} });
        global.CTI_AUTH_SCREEN.renderAuthScreen(appRoot(), status, (chosenMode) => loadStatusAndBoot(chosenMode));
        return;
      }

      const hashRoute = (global.location.hash || '').replace(/^#/, '');
      const defaultCompact = global.innerWidth >= 768 && global.innerWidth <= 1280;
      const canGestao = status.operator?.perfil === 'GESTAO' || Boolean(status.gestao_elevated);
      const nextMode = preferredMode && canGestao
        ? preferredMode
        : (canGestao ? global.CTI_STATE.state.activeMode : 'BALCAO');
      const initialRoute = hashRoute
        ? (canGestao ? resolveAppRoute(hashRoute) : global.CTI_VIEW_WHATSAPP.resolveWhatsappRoute(hashRoute))
        : (global.CTI_STATE.state.currentRoute || 'atendimento');

      global.CTI_STATE.setState({
        status,
        operator: status.operator,
        gestaoElevated: Boolean(status.gestao_elevated),
        activeMode: nextMode,
        settings: status.settings || {},
        connectedClients: status.connected_clients || 0,
        sidebarCollapsed: global.CTI_STATE.state.operator ? global.CTI_STATE.state.sidebarCollapsed : defaultCompact,
        currentRoute: initialRoute
      });
      global.CTI_STATE.connectWebSocket();
    } catch (err) {
      appRoot().innerHTML = `<main class="auth-screen"><div class="card auth-card"><p class="form-error">${global.CTI_UI.escapeHtml(err.message)}</p></div></main>`;
    }
  }

  function bindGlobalHotkeys() {
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        if (global.CTI_UI.ModalManager.closeTop()) ev.preventDefault();
        return;
      }

      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        if (global.CTI_STATE.state.operator) triggerSpotlight();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') {
        ev.preventDefault();
        if (global.CTI_STATE.state.operator) openPdvModal({ tab: 'pendencias' });
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
        const active = document.activeElement;
        if (!active || !active.matches('input, textarea')) {
          if (global.CTI_UI.UndoManager.undoActive()) ev.preventDefault();
        }
        return;
      }

      if (!global.CTI_STATE.state.operator) return;
      if (ev.key === 'F2') { ev.preventDefault(); navigate('caixa'); }
      else if (ev.key === 'F3') { ev.preventDefault(); navigate('whatsapp'); }
      else if (ev.key === 'F4') {
        ev.preventDefault();
        global.CTI_MODAL_CHECKIN.open({ onCreated: () => renderAppShell() });
      }
      else if (ev.key === 'F6' && global.CTI_STATE.state.activeMode === 'GESTAO') { ev.preventDefault(); navigate('bi'); }
      else if (ev.key === 'F7') { ev.preventDefault(); openLanQrModal(); }
      else if (ev.key === 'F8') { ev.preventDefault(); toggleFocusShortcut(); }
      else if (ev.key === 'F9') { ev.preventDefault(); openPreferencesF9Modal(); }
      else {
        const active = document.activeElement;
        if (!active || !active.matches('input, select, textarea, [contenteditable="true"]')) {
          if (!global.CTI_UI.ModalManager.hasOpen() && global.CTI_STATE.state.currentRoute === 'bancada') {
            if (global.CTI_VIEW_BALCAO.handleBenchHotkey(ev.key, () => renderAppShell())) ev.preventDefault();
          } else if (!global.CTI_UI.ModalManager.hasOpen() && ev.key.toLowerCase() === 'p') {
            const latestId = global.CTI_VIEW_BALCAO.getLatestOrderId();
            if (latestId) { ev.preventDefault(); global.CTI_PRINTER.printOrderById(latestId); }
          }
        }
      }
    });
  }

  global.CTI_API.setOnAuthRequired(() => loadStatusAndBoot());
  global.CTI_STATE.subscribe(() => {
    if (global.CTI_STATE.state.operator) renderAppShell();
  });
  global.CTI_STATE.bindScannerCapture((osCode) => {
    if (!global.CTI_STATE.state.operator) return;
    global.CTI_MODAL_OS_DETAIL.open(osCode, {
      openSettlement: true,
      onUpdated: () => renderAppShell()
    });
  });

  bindGlobalHotkeys();
  global.addEventListener('DOMContentLoaded', () => loadStatusAndBoot());
})(window);
