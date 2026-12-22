(function attachCtiShellHelpers(global) {
  'use strict';

  const UI_PREFS_KEY = 'cti_ui_prefs';
  const SIM_DISMISS_KEY = 'cti_sim_banner_dismissed_v1';

  function isSimBannerDismissed() {
    try { return Boolean(global.sessionStorage && global.sessionStorage.getItem(SIM_DISMISS_KEY) === '1'); } catch (_e) { return false; }
  }

  function setSimBannerDismissed(flag) {
    try {
      if (!global.sessionStorage) return;
      if (flag) global.sessionStorage.setItem(SIM_DISMISS_KEY, '1');
      else global.sessionStorage.removeItem(SIM_DISMISS_KEY);
    } catch (_e) { /* noop */ }
  }

  const ROUTE_META = {
    atendimento: {
      title: 'Atendimento & Pulso da Oficina',
      desc: 'Fila prioritária de atenção, retiradas em 1 clique, impressão térmica e termômetro do dia.'
    },
    bancada: {
      title: 'Bancada de Produção',
      desc: 'Esteira de OS (Kanban, Lista ou Cards) com Undo de 5s (Ctrl+Z), alerta de estoque e Modo Cirúrgico.'
    },
    clientes: {
      title: 'Carteira de Clientes',
      desc: 'Busca rápida por nome, telefone ou CPF/CNPJ e prontuário completo com LTV e garantias.'
    },
    caixa: {
      title: 'Caixa em 3 Colunas & PDV',
      desc: 'Controle de Espécie, PIX e Cartão por turno, baixas rápidas, suprimentos, sangrias e fechamento cego.'
    },
    whatsapp: {
      title: 'WhatsApp & Disparo de Mensagens',
      desc: 'Avisos da bancada, campanhas automáticas de retorno, histórico e estúdio Spintax.'
    },
    bi: {
      title: 'Super BI, DRE & Análise Histórica',
      desc: 'Lucro real, ponto de equilíbrio, liquidez, simuladores What-If e histórico consolidado.'
    },
    catalogo: {
      title: 'Serviços & Estoque',
      desc: 'Serviços, peças, combos, custo médio ponderado e controle de ruptura de estoque.'
    },
    'contas-pagar': {
      title: 'Contas a Pagar & Projeção 15 Dias',
      desc: 'Controle de despesas, recorrência mensal e semáforo de liquidez cruzando caixa e OS a receber.'
    },
    comissoes: {
      title: 'Comissões & Acertos Técnicos',
      desc: 'Apuração de repasses por parceiro sobre OS entregues e pagas com trava anti-pagamento duplo.'
    },
    configuracoes: {
      title: 'Configurações do Sistema',
      desc: 'Aparência, impressora térmica, operadores, rede Wi-Fi/QR, cofre de backup, atualizações e diagnóstico.'
    }
  };

  function getRouteInfo(routeId, fallbackLabel = '') {
    const key = String(routeId || '').trim();
    const meta = ROUTE_META[key];
    if (meta) return meta;
    return {
      title: fallbackLabel || 'CTI Pro CRM',
      desc: 'Módulo operacional da oficina.'
    };
  }

  function loadLocalUiPrefs() {
    try {
      const raw = global.localStorage ? global.localStorage.getItem(UI_PREFS_KEY) : null;
      return raw ? JSON.parse(raw) : {};
    } catch (_err) {
      return {};
    }
  }

  function saveLocalUiPrefs(patch = {}) {
    try {
      if (!global.localStorage) return;
      const cur = loadLocalUiPrefs();
      const next = { ...cur, ...patch };
      global.localStorage.setItem(UI_PREFS_KEY, JSON.stringify(next));
    } catch (_err) {
      // Ignora indisponibilidade de storage local
    }
  }

  let lanQrLoading = false;

  async function openLanQrModal() {
    if (lanQrLoading) return;
    lanQrLoading = true;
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
            <p class="form-hint">Conecte o celular no mesmo Wi-Fi e aponte a câmera para o QR Code.</p>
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
    } finally {
      lanQrLoading = false;
    }
  }

  function openMobileDrawer({ nav, state, navigate, toggleBalcaoGestaoMode, openLanQrModal: openQr, openPdvModal, triggerSpotlight, openNewOs, doLogout }) {
    const { ModalManager, escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const balcaoItems = nav.balcaoItems || [];
    const gestaoItems = nav.gestaoItems || [];

    ModalManager.open({
      size: 'sm',
      title: 'Menu Rápido no Celular',
      subtitle: `Modo atual: ${state.activeMode === 'GESTAO' ? 'Gestão' : 'Balcão'}`,
      bodyHtml: `
        <div class="auth-form">
          <div class="grid-2">
            <button type="button" class="btn btn-accent" id="drawer-nova-os"><span class="icon">${icon('plus')}</span><span>Nova OS</span></button>
            <button type="button" class="btn" id="drawer-pdv"><span class="icon">${icon('bolt')}</span><span>PDV / Baixa</span></button>
          </div>
          <button type="button" class="btn" id="drawer-spotlight"><span class="icon">${icon('search')}</span><span>Buscar OS / Cliente</span></button>
          <p class="eyebrow">Operação Diária (Recomendado no Celular)</p>
          <div class="nav-group">
            ${balcaoItems.map((item) => `
              <button type="button" class="nav-item ${state.currentRoute === item.id ? 'is-active' : ''}" data-drawer-nav="${item.id}">
                <span class="nav-item-main"><span class="icon">${icon(item.icon)}</span><span>${escapeHtml(item.label)}</span></span>
              </button>
            `).join('')}
          </div>
          ${gestaoItems.length > 0 ? `
            <hr style="border:none; border-top:1px solid var(--border-subtle);" />
            <p class="eyebrow">Gestão e BI (Recomendado no Tablet ou PC)</p>
            <div class="nav-group">
              ${gestaoItems.map((item) => `
                <button type="button" class="nav-item ${state.currentRoute === item.id ? 'is-active' : ''}" data-drawer-nav="${item.id}">
                  <span class="nav-item-main"><span class="icon">${icon(item.icon)}</span><span>${escapeHtml(item.label)}</span></span>
                </button>
              `).join('')}
            </div>
          ` : ''}
          <hr style="border:none; border-top:1px solid var(--border-subtle);" />
          <button type="button" class="btn" id="drawer-toggle-mode">${state.activeMode === 'GESTAO' ? 'Voltar ao Modo Balcão' : 'Entrar no Modo Gestão'}</button>
          <button type="button" class="btn" id="drawer-open-qr">QR Code Celular</button>
          <button type="button" class="btn btn-danger" id="drawer-logout">Sair / Trocar Operador</button>
        </div>
      `,
      onMount: (win, ctrl) => {
        win.querySelector('#drawer-nova-os').addEventListener('click', () => { ctrl.close(); openNewOs(); });
        win.querySelector('#drawer-pdv').addEventListener('click', () => { ctrl.close(); openPdvModal({ tab: 'pendencias' }); });
        win.querySelector('#drawer-spotlight')?.addEventListener('click', () => { ctrl.close(); if (triggerSpotlight) triggerSpotlight(); });
        for (const btn of win.querySelectorAll('[data-drawer-nav]')) {
          btn.addEventListener('click', () => {
            ctrl.close();
            navigate(btn.getAttribute('data-drawer-nav'));
          });
        }
        win.querySelector('#drawer-toggle-mode').addEventListener('click', () => { ctrl.close(); toggleBalcaoGestaoMode(); });
        win.querySelector('#drawer-open-qr').addEventListener('click', () => { ctrl.close(); openQr(); });
        win.querySelector('#drawer-logout').addEventListener('click', () => { ctrl.close(); doLogout(); });
      }
    });
  }

  function renderMobileGestaoGate(container, { routeLabel, onGoBack, onForceOpen }) {
    const { escapeHtml } = global.CTI_UI;
    container.innerHTML = `
      <section class="card mobile-desktop-notice">
        <p class="eyebrow">Modo Celular Simplificado</p>
        <h1 class="module-title">${escapeHtml(routeLabel || 'Painel de Gestão')}</h1>
        <p class="form-hint">
          No celular mantemos apenas o mínimo confortável da operação diária (Atendimento, Bancada, Clientes, Caixa e Avisos).
          Gráficos complexos, BI, catálogo técnico e configurações avançadas funcionam melhor no Tablet ou PC.
        </p>
        <div class="module-actions">
          <button type="button" class="btn btn-accent" id="btn-mobile-gate-back">Voltar ao Balcão</button>
          <button type="button" class="btn" id="btn-mobile-gate-force">Abrir mesmo assim</button>
        </div>
      </section>
    `;
    container.querySelector('#btn-mobile-gate-back').addEventListener('click', onGoBack);
    container.querySelector('#btn-mobile-gate-force').addEventListener('click', onForceOpen);
  }

  function ensureSidebarTooltipEl() {
    let tip = document.getElementById('cti-sidebar-tooltip');
    if (!tip) {
      tip = document.createElement('div');
      tip.id = 'cti-sidebar-tooltip';
      tip.className = 'sidebar-hover-tooltip';
      tip.setAttribute('role', 'tooltip');
      document.body.appendChild(tip);
    }
    return tip;
  }

  function bindCollapsedSidebarTooltip(root) {
    if (!root || root.dataset.tipBound === '1') return;
    root.dataset.tipBound = '1';
    const hide = () => ensureSidebarTooltipEl().classList.remove('is-visible');
    const showFor = (target) => {
      const shell = root.querySelector('.app-shell');
      if (!shell || !shell.classList.contains('is-sidebar-collapsed') || global.innerWidth < 768) {
        hide();
        return;
      }
      const btn = target && target.closest ? target.closest('[data-nav-tooltip]') : null;
      if (!btn) { hide(); return; }
      const text = btn.getAttribute('data-nav-tooltip');
      if (!text) { hide(); return; }
      const tip = ensureSidebarTooltipEl();
      const rect = btn.getBoundingClientRect();
      tip.textContent = text;
      tip.style.left = `${Math.round(rect.right + 10)}px`;
      tip.style.top = `${Math.round(rect.top + rect.height / 2)}px`;
      tip.classList.add('is-visible');
    };
    root.addEventListener('pointerover', (ev) => showFor(ev.target));
    root.addEventListener('pointerout', (ev) => {
      const leaving = ev.target && ev.target.closest ? ev.target.closest('[data-nav-tooltip]') : null;
      const entering = ev.relatedTarget && ev.relatedTarget.closest ? ev.relatedTarget.closest('[data-nav-tooltip]') : null;
      if (leaving && leaving !== entering) hide();
    });
    root.addEventListener('focusin', (ev) => showFor(ev.target));
    root.addEventListener('focusout', hide);
    root.addEventListener('click', hide);
  }

  function bindShellDelegatedEvents(root, handlers) {
    if (!root || root.dataset.shellBound === '1') return;
    root.dataset.shellBound = '1';
    bindCollapsedSidebarTooltip(root);
    document.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape') return;
      const routeWrap = root.querySelector('#topbar-route-wrap');
      const userWrap = root.querySelector('#user-menu-wrap');
      if (routeWrap?.classList.contains('is-open')) {
        routeWrap.classList.remove('is-open');
        root.querySelector('#btn-route-info')?.setAttribute('aria-expanded', 'false');
      }
      if (userWrap?.classList.contains('is-open')) {
        userWrap.classList.remove('is-open');
        root.querySelector('#btn-user-menu')?.setAttribute('aria-expanded', 'false');
      }
    });
    root.addEventListener('click', async (ev) => {
      const routeWrap = root.querySelector('#topbar-route-wrap');
      const userWrap = root.querySelector('#user-menu-wrap');
      const routeBtn = ev.target.closest('#btn-route-info');
      if (routeBtn && routeWrap) {
        userWrap?.classList.remove('is-open');
        root.querySelector('#btn-user-menu')?.setAttribute('aria-expanded', 'false');
        const opened = routeWrap.classList.toggle('is-open');
        routeBtn.setAttribute('aria-expanded', opened ? 'true' : 'false');
        return;
      }
      if (routeWrap && !ev.target.closest('#topbar-route-wrap')) {
        routeWrap.classList.remove('is-open');
        root.querySelector('#btn-route-info')?.setAttribute('aria-expanded', 'false');
      }

      const userBtn = ev.target.closest('#btn-user-menu');
      if (userBtn && userWrap) {
        routeWrap?.classList.remove('is-open');
        root.querySelector('#btn-route-info')?.setAttribute('aria-expanded', 'false');
        const opened = userWrap.classList.toggle('is-open');
        userBtn.setAttribute('aria-expanded', opened ? 'true' : 'false');
        return;
      }
      if (userWrap && !ev.target.closest('#user-menu-wrap')) {
        userWrap.classList.remove('is-open');
        root.querySelector('#btn-user-menu')?.setAttribute('aria-expanded', 'false');
      }

      const navBtn = ev.target.closest('[data-nav]');
      if (navBtn) return handlers.navigate(navBtn.getAttribute('data-nav'));

      const domBtn = ev.target.closest('[data-dom-filter]');
      if (domBtn) {
        const nextDom = domBtn.getAttribute('data-dom-filter');
        saveLocalUiPrefs({ domainFilter: nextDom });
        return global.CTI_STATE.setState({ domainFilter: nextDom }, { reason: 'domain' });
      }

      const btn = ev.target.closest('button');
      if (!btn || !btn.id) return;
      const { state, setState } = global.CTI_STATE;
      const s = state.settings || {};
      const closeUserMenu = () => {
        userWrap?.classList.remove('is-open');
        root.querySelector('#btn-user-menu')?.setAttribute('aria-expanded', 'false');
      };

      if (btn.id === 'btn-toggle-sidebar') {
        const nextCollapsed = !state.sidebarCollapsed;
        saveLocalUiPrefs({ sidebarCollapsed: nextCollapsed });
        setState({ sidebarCollapsed: nextCollapsed }, { reason: 'sidebar' });
      }
      else if (btn.id === 'btn-spotlight-mobile') handlers.triggerSpotlight();
      else if (btn.id === 'btn-top-pdv-mob') handlers.openPdvModal({ tab: 'pendencias' });
      else if (btn.id === 'btn-top-update-alert') handlers.openUpdateAlert();
      else if (btn.id === 'btn-top-backup-alert') handlers.navigate('cofre');
      else if (btn.id === 'btn-top-nova-os-mob' || btn.id === 'btn-sidebar-nova-os') handlers.openNewOs();
      else if (btn.id === 'btn-toggle-mode') handlers.toggleBalcaoGestaoMode();
      else if (btn.id === 'btn-top-qr') openLanQrModal();
      else if (btn.id === 'btn-mobile-more') handlers.openMobileDrawer();
      else if (btn.id === 'btn-user-toggle-mode') { closeUserMenu(); handlers.toggleBalcaoGestaoMode(); }
      else if (btn.id === 'btn-user-qr') { closeUserMenu(); openLanQrModal(); }
      else if (btn.id === 'btn-user-focus') { closeUserMenu(); handlers.toggleFocusShortcut?.(); }
      else if (btn.id === 'btn-user-shortcuts' || btn.id === 'btn-sidebar-shortcuts') { closeUserMenu(); global.CTI_KEYBOARD?.openShortcutsGuideModal?.(state.currentRoute); }
      else if (btn.id === 'btn-user-logout') { closeUserMenu(); handlers.doLogout(); }
      else if (btn.id === 'btn-brand-theme') {
        const curIsDark = global.CTI_THEME?.isDarkTheme(s.theme_mode);
        const prefs = loadLocalUiPrefs();
        const favLight = prefs.lastLightTheme && !global.CTI_THEME?.isDarkTheme(prefs.lastLightTheme) ? prefs.lastLightTheme : 'warm-atelier';
        const favDark = prefs.lastDarkTheme && global.CTI_THEME?.isDarkTheme(prefs.lastDarkTheme) ? prefs.lastDarkTheme : 'titanium-dark';
        const nextTheme = curIsDark ? favLight : favDark;
        const nextSettings = { ...s, theme_mode: nextTheme };
        saveLocalUiPrefs({ theme_mode: nextTheme, ...(curIsDark ? { lastDarkTheme: s.theme_mode } : { lastLightTheme: s.theme_mode }) });
        global.CTI_THEME.applyThemeSettings(nextSettings);
        setState({ settings: nextSettings }, { reason: 'theme' });
        if (!prefs.localOnlyTheme && (state.operator?.perfil === 'GESTAO' || state.gestaoElevated)) {
          try { await global.CTI_API.put('/api/system/settings', { theme_mode: nextTheme }); } catch (_err) {}
        }
      }
    });
  }

  function openGlobalSpotlight({ nav, state, navigate, openPdvModal, toggleBalcaoGestaoMode, toggleFocusShortcut, refreshShell }) {
    const gestaoCfgCmds = state.activeMode === 'GESTAO' ? global.CTI_VIEW_GESTAO.getGestaoSpotlightCommands() : [];
    const wppCmds = global.CTI_VIEW_WHATSAPP.getWhatsappSpotlightCommands(state.activeMode === 'GESTAO');
    const commands = [
      { id: 'act:pdv', label: 'PDV / Baixa Rápida de Pendência', hint: 'Quitar OS pendente ou venda avulsa', icon: 'bolt', shortcut: 'Ctrl+Y', keywords: 'pdv pagar receber baixa pendencia pix' },
      ...nav.all.map((n) => ({ id: `nav:${n.id}`, label: n.label, hint: 'Ir para tela', icon: n.icon, shortcut: n.shortcut })),
      ...wppCmds,
      ...gestaoCfgCmds,
      ...(state.activeMode === 'GESTAO' ? [{ id: 'act:ai', label: 'Assistente IA de Gestão', hint: 'Resumo, margem e alavancas (sem PII)', icon: 'bolt', shortcut: 'Alt+A', keywords: 'ia gemini openai assistente resumo analise margem' }] : []),
      { id: 'act:nova-os', label: 'Nova Ordem de Serviço', hint: 'Atendimento rápido', icon: 'plus', shortcut: 'F4' },
      { id: 'act:mode', label: 'Alternar Modo Balcão / Gestão', hint: 'Revelação progressiva', icon: 'lock', shortcut: '' },
      { id: 'act:focus', label: 'Alternar Modo Foco', hint: 'Baixa distração / OLED', icon: 'eye', shortcut: 'F8' },
      { id: 'act:qr', label: 'Conectar Celular (QR Code LAN)', hint: 'Pareamento Wi-Fi', icon: 'qrcode', shortcut: 'F7' }
    ];

    const footerShortcuts = state.currentRoute === 'bancada'
      ? [
          { key: 'J/K', label: 'Navegar' },
          { key: '1-4', label: 'Estágio' },
          { key: 'Espaço', label: 'Abrir OS' },
          { key: 'P', label: 'Imprimir' },
          { key: 'Ctrl+Z', label: 'Desfazer' },
          { key: 'F4', label: 'Nova OS', cmdId: 'act:nova-os' },
          { key: 'F8', label: 'Foco', cmdId: 'act:focus' }
        ]
      : [
          { key: 'F4', label: 'Nova OS', cmdId: 'act:nova-os' },
          { key: 'Ctrl+Y', label: 'PDV', cmdId: 'act:pdv' },
          { key: 'Ctrl+Z', label: 'Desfazer' },
          { key: 'F7', label: 'Celular', cmdId: 'act:qr' },
          { key: 'F8', label: 'Foco', cmdId: 'act:focus' },
          ...(state.activeMode === 'GESTAO' ? [{ key: 'F6', label: 'BI & DRE', cmdId: 'nav:bi' }] : [])
        ];

    const fmtBrl = (v) => (global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`);

    global.CTI_SPOTLIGHT.openSpotlight({
      commands,
      footerShortcuts,
      asyncFetchPending: async () => {
        const res = await global.CTI_API.get('/api/cash/pending-orders?limit=8');
        return (res.orders || []).map((o) => ({
          id: `payos:${o.id}`,
          osId: o.id,
          label: `Receber ${o.codigo_os} - ${o.cliente_nome}`,
          hint: `${o.status} | ${(o.itens || []).map((i) => i.descricao).slice(0, 2).join(', ')}`,
          icon: 'wallet',
          badge: fmtBrl(o.saldo_devedor),
          badgeClass: o.status === 'PRONTO' ? 'badge-ok' : 'badge-warn',
          keywords: `pagar receber baixa pendencia ${o.codigo_os} ${o.cliente_nome} ${o.cliente_telefone || ''}`
        }));
      },
      asyncSearch: async (query, signal) => {
        const q = encodeURIComponent(query);
        const [osSettled, cliSettled, catSettled] = await Promise.allSettled([
          global.CTI_API.get(`/api/os?scope=all&search=${q}&limit=5`, { signal }),
          global.CTI_API.get(`/api/clients?search=${q}&limit=5`, { signal }),
          global.CTI_API.get(`/api/catalog/lookup?search=${q}&limit=4`, { signal })
        ]);
        if (signal?.aborted) return [];
        const osRes = osSettled.status === 'fulfilled' ? osSettled.value : null;
        const cliRes = cliSettled.status === 'fulfilled' ? cliSettled.value : null;
        const catRes = catSettled.status === 'fulfilled' ? catSettled.value : null;
        const osItems = (osRes?.orders || []).map((o) => ({
          id: `os:${o.id}`,
          osId: o.id,
          label: `${o.codigo_os} — ${o.cliente_nome}`,
          hint: `${o.marca_modelo || o.dominio} | Saldo ${fmtBrl(o.saldo_devedor)}`,
          icon: 'clipboard',
          badge: o.eh_orcamento ? 'ORÇAMENTO' : o.status,
          badgeClass: o.status === 'PRONTO' ? 'badge-ok' : ''
        }));
        const cliItems = (cliRes?.clients || []).map((c) => ({
          id: `cli:${c.id}`,
          clientId: c.id,
          label: c.nome,
          hint: `Cliente | ${c.telefone_formatado || ''}`,
          icon: 'users',
          badge: `${c.total_os || 0} OS`,
          badgeClass: ''
        }));
        const catItems = (catRes?.itens || []).map((it) => ({
          id: `cat:${it.id}`,
          item: it,
          label: it.nome_tecnico,
          hint: `${it.tipo} | Catálogo`,
          icon: 'layers',
          badge: fmtBrl(it.preco_venda),
          badgeClass: ''
        }));
        return [...osItems, ...cliItems, ...catItems];
      },
      onExecute: (cmd) => {
        if (cmd.id.startsWith('payos:')) return openPdvModal({ tab: 'pendencias', preselectOsId: cmd.osId });
        if (cmd.id.startsWith('os:')) return global.CTI_MODAL_OS_DETAIL.open(cmd.osId, { onUpdated: refreshShell });
        if (cmd.id.startsWith('cli:')) return global.CTI_VIEW_CLIENTS.openClientDossierModal(cmd.clientId, refreshShell);
        if (cmd.id.startsWith('cat:')) return state.activeMode === 'GESTAO' ? navigate('catalogo') : global.CTI_MODAL_CHECKIN.open({ onCreated: refreshShell });
        if (cmd.id.startsWith('nav:')) return navigate(cmd.id.slice(4));
        if (cmd.id === 'act:nova-os') return global.CTI_MODAL_CHECKIN.open({ onCreated: refreshShell });
        if (cmd.id === 'act:pdv') return openPdvModal({ tab: 'pendencias' });
        if (cmd.id === 'act:ai') return global.CTI_AI_ASSISTANT?.open({ modulo: state.currentRoute });
        if (cmd.id === 'act:mode') return toggleBalcaoGestaoMode();
        if (cmd.id === 'act:focus') return toggleFocusShortcut();
        if (cmd.id === 'act:qr') return openLanQrModal();
        if (cmd.id === 'act:prefs') return state.activeMode === 'GESTAO' ? navigate('configuracoes') : document.getElementById('user-menu-wrap')?.classList.toggle('is-open');
      }
    });
  }

  function renderUserMenuHtml({ operator, settings, isGestao, wsConnected, connectedClients }) {
    const { escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const clientsCount = Number(connectedClients || 0);
    return `
      <div class="user-menu-wrap is-sidebar-user" id="user-menu-wrap">
        <button type="button" class="sidebar-user-btn" id="btn-user-menu" aria-haspopup="true" aria-expanded="false" title="${escapeHtml(operator?.nome || 'Operador')} — Conta e LAN">
          <span class="icon">${icon('users')}</span>
          <span class="sidebar-user-meta">
            <strong>${escapeHtml(operator?.nome || 'Operador')}</strong>
            <small><span class="led ${isGestao ? 'led-accent' : 'led-green'}" style="display:inline-block; vertical-align:middle; margin-right:4px;"></span>${isGestao ? 'Modo Gestão' : 'Modo Balcão'}</small>
          </span>
        </button>
        <div class="user-menu-popover" role="menu">
          <div class="user-menu-head">
            <strong>${escapeHtml(operator?.nome || 'Operador')}</strong>
            <span>Perfil ${operator?.perfil === 'GESTAO' ? 'Gestão' : 'Balcão'}</span>
          </div>
          <button type="button" class="user-menu-item" id="btn-user-toggle-mode" role="menuitem">
            <span>${isGestao ? 'Ir para Modo Balcão' : 'Entrar no Modo Gestão'}</span>
          </button>
          <button type="button" class="user-menu-item" id="btn-user-qr" role="menuitem" title="Abrir QR Code para parear celular (F7)">
            <span style="display:inline-flex; align-items:center; gap:6px;">
              <span class="led ${wsConnected ? 'led-green' : 'led-amber'}"></span>
              <span>${wsConnected ? 'LAN Conectado' : 'Reconectando'} (${clientsCount})</span>
            </span>
            <span class="kbd">QR</span>
          </button>
          <button type="button" class="user-menu-item" id="btn-user-focus" role="menuitem">
            <span>${settings?.focus_mode ? 'Desativar Modo Foco' : 'Ativar Modo Foco'}</span>
            <span class="kbd">F8</span>
          </button>
          <button type="button" class="user-menu-item" id="btn-user-shortcuts" role="menuitem">
            <span>Atalhos de Teclado</span>
            <span class="kbd">?</span>
          </button>
          <hr class="user-menu-sep" />
          <button type="button" class="user-menu-item is-danger" id="btn-user-logout" role="menuitem">
            <span>Sair / Trocar Operador</span>
            <span class="icon">${icon('logout')}</span>
          </button>
        </div>
      </div>
    `;
  }

  global.CTI_SHELL_HELPERS = {
    getRouteInfo,
    renderUserMenuHtml,
    loadLocalUiPrefs,
    saveLocalUiPrefs,
    isSimBannerDismissed,
    setSimBannerDismissed,
    openLanQrModal,
    openMobileDrawer,
    renderMobileGestaoGate,
    bindShellDelegatedEvents,
    openGlobalSpotlight
  };
})(window);
