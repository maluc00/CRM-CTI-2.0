(function attachGestaoMainView(global) {
  'use strict';

  const CONFIG_TABS = [
    { id: 'oficina', label: 'Minha Oficina', icon: 'sliders', keywords: 'dominio optica cutelaria nome slogan tema cor impressora bobina ia ollama parceiros' },
    { id: 'financeiro', label: 'Financeiro', icon: 'wallet', keywords: 'pix chave taxa maquininha debito credito parcelado parcelas' },
    { id: 'equipe', label: 'Equipe & Acesso', icon: 'shield', keywords: 'operadores senha login pin auditoria rede wifi lan qr code celular badges etiquetas' },
    { id: 'backup', label: 'Backup & Sistema', icon: 'database', keywords: 'backup restaurar cofre nuvem s3 webdav atualizacoes git zip simulador demo diagnostico sqlite' }
  ];

  const LEGACY_CONFIG_ROUTE_MAP = {
    ajustes: { tab: 'oficina' },
    geral: { tab: 'oficina' },
    oficina: { tab: 'oficina' },
    financeiro: { tab: 'financeiro' },
    pix: { tab: 'financeiro' },
    taxas: { tab: 'financeiro' },
    equipe: { tab: 'equipe', sub: 'operadores' },
    operadores: { tab: 'equipe', sub: 'operadores' },
    rede: { tab: 'equipe', sub: 'rede' },
    badges: { tab: 'equipe', sub: 'badges' },
    backup: { tab: 'backup', advOpen: false, advTab: 'cofre' },
    cofre: { tab: 'backup', advOpen: true, advTab: 'cofre' },
    updater: { tab: 'backup', advOpen: true, advTab: 'updater' },
    atualizacoes: { tab: 'backup', advOpen: true, advTab: 'updater' },
    simulador: { tab: 'backup', advOpen: true, advTab: 'simulador' },
    diagnostico: { tab: 'backup', advOpen: true, advTab: 'diagnostico' }
  };

  const savedCfgPrefs = global.CTI_SHELL_HELPERS?.loadLocalUiPrefs?.() || {};
  let activeConfigTab = CONFIG_TABS.some((t) => t.id === savedCfgPrefs.activeConfigTab) ? savedCfgPrefs.activeConfigTab : 'oficina';
  let activeEquipeSubTab = ['operadores', 'rede', 'badges'].includes(savedCfgPrefs.activeEquipeSubTab) ? savedCfgPrefs.activeEquipeSubTab : 'operadores';
  let activeBackupOpts = { advOpen: false, advTab: 'cofre' };

  const PERFIL_LABELS = { GESTAO: 'Gestão', BALCAO: 'Balcão' };

  function fmtDateTime(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateTimeBr(v) : String(v || '-');
  }

  function applyLegacyTarget(rawKey) {
    const target = LEGACY_CONFIG_ROUTE_MAP[rawKey];
    if (!target) return false;
    activeConfigTab = target.tab;
    if (target.sub) activeEquipeSubTab = target.sub;
    global.CTI_SHELL_HELPERS?.saveLocalUiPrefs?.({ activeConfigTab, activeEquipeSubTab });
    if (target.tab === 'backup') {
      activeBackupOpts = {
        advOpen: Boolean(target.advOpen),
        advTab: target.advTab || 'cofre'
      };
    }
    return true;
  }

  function getGestaoNavItems(settings = {}) {
    const items = [
      { id: 'bi', label: 'BI & Planejamento', icon: 'chart', shortcut: 'F6' },
      { id: 'catalogo', label: 'Serviços & Estoque', icon: 'layers', shortcut: '' },
      { id: 'contas-pagar', label: 'Contas & DRE', icon: 'calendar', shortcut: '' },
      { id: 'configuracoes', label: 'Configurações', icon: 'sliders', shortcut: '' }
    ];
    if (settings.partners_mode_enabled) {
      items.splice(3, 0, { id: 'comissoes', label: 'Comissões', icon: 'users', shortcut: '' });
    }
    return items;
  }

  function resolveGestaoRoute(routeId) {
    const raw = String(routeId || '').trim();
    if (!raw) return raw;
    if (raw === 'configuracoes') return 'configuracoes';
    if (raw.startsWith('configuracoes:') || raw.startsWith('configuracoes/')) {
      const key = raw.slice('configuracoes'.length + 1);
      applyLegacyTarget(key);
      return 'configuracoes';
    }
    if (applyLegacyTarget(raw)) return 'configuracoes';
    return raw;
  }

  function getGestaoSpotlightCommands() {
    const main = CONFIG_TABS.map((tab) => ({
      id: `nav:configuracoes:${tab.id}`,
      label: `Configurações: ${tab.label}`,
      hint: 'Seção de configurações',
      icon: tab.icon,
      keywords: `configuracoes ajustes ${tab.keywords}`
    }));
    const quick = [
      { id: 'nav:configuracoes:rede', label: 'Configurações: Rede LAN & Celular', hint: 'Equipe & Acesso', icon: 'wifi', keywords: 'rede wifi lan qr code celular' },
      { id: 'nav:configuracoes:badges', label: 'Configurações: Badges de Clientes', hint: 'Equipe & Acesso', icon: 'users', keywords: 'badges etiquetas vip fiel' },
      { id: 'nav:configuracoes:updater', label: 'Configurações: Atualizações (Git / ZIP)', hint: 'Backup & Sistema', icon: 'refresh', keywords: 'atualizacao git zip versao' },
      { id: 'nav:configuracoes:simulador', label: 'Configurações: Simulador (Dados Demo)', hint: 'Backup & Sistema', icon: 'bolt', keywords: 'simulador demo sandbox' },
      { id: 'nav:configuracoes:diagnostico', label: 'Configurações: Diagnóstico SQLite', hint: 'Backup & Sistema', icon: 'activity', keywords: 'diagnostico sqlite wal raiox' }
    ];
    return [...main, ...quick];
  }

  function openNewOperatorModal(onDone) {
    const { ModalManager, Toast } = global.CTI_UI;
    const { newIdempotencyKey } = global.CTI_API;
    let idemKey = newIdempotencyKey('op');

    ModalManager.open({
      size: 'sm',
      title: 'Novo Operador',
      subtitle: 'Login pessoal vinculado a trilha de auditoria',
      guardDirty: true,
      bodyHtml: `
        <form id="form-new-op" class="auth-form">
          <div class="form-group">
            <label class="form-label" for="op-nome">Nome completo</label>
            <input id="op-nome" class="form-control" type="text" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="op-login">Login</label>
            <input id="op-login" class="form-control" type="text" placeholder="Ex: maria" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="op-senha">Senha pessoal (mín. 4 caracteres)</label>
            <input id="op-senha" class="form-control" type="password" minlength="4" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="op-perfil">Perfil de acesso</label>
            <select id="op-perfil" class="form-select">
              <option value="BALCAO">Balcão (expediente enxuto)</option>
              <option value="GESTAO">Gestão (acesso completo)</option>
            </select>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn" data-op-cancel>Cancelar</button>
        <button type="button" class="btn btn-accent" data-op-save>Criar Operador</button>
      `,
      onMount: (win, ctrl) => {
        const saveBtn = win.querySelector('[data-op-save]');
        const submit = async () => {
          const nome = win.querySelector('#op-nome').value.trim();
          const login = win.querySelector('#op-login').value.trim();
          const senha = win.querySelector('#op-senha').value;
          if (nome.length < 2 || login.length < 2 || senha.length < 4) {
            Toast.show('Preencha nome, login (mín. 2 chars) e senha (mín. 4 chars).', 'warning');
            return;
          }
          const origLabel = saveBtn.textContent;
          saveBtn.disabled = true;
          saveBtn.textContent = 'Criando...';
          try {
            await global.CTI_API.post('/api/auth/operadores', {
              nome,
              login,
              senha,
              perfil: win.querySelector('#op-perfil').value
            }, { idempotencyKey: idemKey });
            ctrl.markClean();
            ctrl.close();
            Toast.show('Operador cadastrado com sucesso.', 'ok');
            if (onDone) onDone();
          } catch (err) {
            idemKey = newIdempotencyKey('op');
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
            saveBtn.textContent = origLabel;
          }
        };
        win.querySelector('[data-op-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', submit);
        win.querySelector('#form-new-op').addEventListener('submit', (ev) => { ev.preventDefault(); submit(); });
      }
    });
  }

  async function renderOperadores(container, opts = {}) {
    const { escapeHtml, ActionDialog, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando operadores, sessões e auditoria...');

    try {
      let auditPage = 1;
      let auditPageSize = 20;
      let auditDateFrom = '';
      let auditDateTo = '';
      let auditSearch = '';

      const [opRes, sessRes, auditRes] = await Promise.all([
        global.CTI_API.get('/api/auth/operadores'),
        global.CTI_API.get('/api/auth/sessoes'),
        global.CTI_API.get(`/api/auth/auditoria?page=${auditPage}&pageSize=${auditPageSize}`)
      ]);
      if (opts.expectedSeq !== undefined && container.dataset.equipeSeq !== String(opts.expectedSeq)) return;

      const ops = opRes.operadores || [];
      const sessoes = sessRes.sessoes || [];

      function renderAuditSlotHtml(resData) {
        const logs = resData.auditoria || [];
        return `
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Data/Hora</th><th>Operador</th><th>Módulo</th><th>Ação</th><th>Resumo</th><th class="col-hide-compact">IP</th></tr></thead>
              <tbody>
                ${logs.map((l) => `
                  <tr>
                    <td class="mono">${escapeHtml(fmtDateTime(l.criado_em))}</td>
                    <td><strong>${escapeHtml(l.operador_nome)}</strong></td>
                    <td><span class="badge">${escapeHtml(l.modulo)}</span></td>
                    <td class="mono">${escapeHtml(l.acao)}</td>
                    <td>${escapeHtml(l.resumo)}</td>
                    <td class="mono col-hide-compact">${escapeHtml(l.ip_origem)}</td>
                  </tr>
                `).join('') || '<tr><td colspan="6" class="form-hint">Nenhum registro neste filtro/período.</td></tr>'}
              </tbody>
            </table>
          </div>
          <div class="list-cards-mobile">
            ${logs.map((l) => `
              <article class="card list-card">
                <div class="list-card-top">
                  <strong>${escapeHtml(l.operador_nome)}</strong>
                  <span class="badge">${escapeHtml(l.modulo)}</span>
                </div>
                <p>${escapeHtml(l.resumo)}</p>
                <span class="form-hint mono">${escapeHtml(fmtDateTime(l.criado_em))}</span>
              </article>
            `).join('') || '<div class="empty-state"><span>Nenhum registro neste filtro.</span></div>'}
          </div>
          ${global.CTI_PAGINATION ? global.CTI_PAGINATION.renderHtml({
            page: resData.page || auditPage,
            pageSize: resData.pageSize || auditPageSize,
            total: resData.total ?? logs.length
          }) : ''}
        `;
      }

      const actionButtonsHtml = `
        <div class="module-actions">
          <button type="button" class="btn" id="btn-change-gestao-pin">
            <span class="icon">${icon('key')}</span><span>Alterar PIN Gestão</span>
          </button>
          <button type="button" class="btn btn-accent" id="btn-new-operator">
            <span class="icon">${icon('plus')}</span><span>Novo Operador</span>
          </button>
        </div>
      `;

      const headerHtml = `<div class="settings-subbar"><h2 class="settings-subbar-title">Operadores, PIN de Gestão & Auditoria</h2>${actionButtonsHtml}</div>`;

      container.innerHTML = `
        ${headerHtml}
        <section class="grid-2">
          <div class="card card-pad">
            <h2 class="modal-title" style="margin-bottom:10px;">Operadores Cadastrados (${ops.length})</h2>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Nome</th><th>Login</th><th>Perfil</th><th>Status</th><th>Ação</th></tr></thead>
                <tbody>
                  ${ops.map((o) => `
                    <tr>
                      <td><strong>${escapeHtml(o.nome)}</strong></td>
                      <td class="mono">${escapeHtml(o.login)}</td>
                      <td><span class="badge ${o.perfil === 'GESTAO' ? 'badge-accent' : ''}">${escapeHtml(PERFIL_LABELS[o.perfil] || o.perfil)}</span></td>
                      <td><span class="badge ${o.ativo ? 'badge-ok' : 'badge-danger'}">${o.ativo ? 'Ativo' : 'Inativo'}</span></td>
                      <td>
                        <button type="button" class="btn btn-sm" data-toggle-op="${o.id}" data-cur-active="${o.ativo}">
                          ${o.ativo ? 'Desativar' : 'Reativar'}
                        </button>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
            <div class="list-cards-mobile">
              ${ops.map((o) => `
                <article class="card list-card">
                  <div class="list-card-top">
                    <strong>${escapeHtml(o.nome)}</strong>
                    <span class="badge ${o.perfil === 'GESTAO' ? 'badge-accent' : ''}">${escapeHtml(PERFIL_LABELS[o.perfil] || o.perfil)}</span>
                  </div>
                  <p class="mono form-hint">${escapeHtml(o.login)} - ${o.ativo ? 'Ativo' : 'Inativo'}</p>
                  <div class="list-card-actions">
                    <button type="button" class="btn btn-sm" data-toggle-op="${o.id}" data-cur-active="${o.ativo}">
                      ${o.ativo ? 'Desativar' : 'Reativar'}
                    </button>
                  </div>
                </article>
              `).join('')}
            </div>
          </div>

          <div class="card card-pad">
            <h2 class="modal-title" style="margin-bottom:10px;">Sessões Conectadas (${sessoes.length})</h2>
            <div style="display:flex; flex-direction:column; gap:8px;">
              ${sessoes.map((s) => `
                <div class="card card-pad" style="padding:12px;">
                  <div class="list-card-top">
                    <div>
                      <strong>${escapeHtml(s.nome)}</strong>
                      <span class="badge">${escapeHtml(PERFIL_LABELS[s.perfil] || s.perfil)}</span>
                      ${s.is_current ? '<span class="badge badge-ok">Esta sessão</span>' : ''}
                      <div class="form-hint mono">IP: ${escapeHtml(s.ip)}</div>
                    </div>
                    ${s.is_current ? '' : `<button type="button" class="btn btn-sm btn-danger" data-revoke-sid="${escapeHtml(s.sessionId)}">Revogar</button>`}
                  </div>
                </div>
              `).join('') || '<p class="form-hint">Nenhuma sessão ativa.</p>'}
            </div>
          </div>
        </section>

        <section class="card card-pad">
          <div class="settings-subbar" style="margin-bottom:10px;">
            <h2 class="modal-title" style="margin:0;">Logs de Auditoria do Sistema</h2>
            <div class="module-actions" style="gap:6px; flex-wrap:wrap;">
              <input id="audit-search" class="form-control" style="width:175px; min-height:34px;" type="search" placeholder="Operador, ação..." value="${escapeHtml(auditSearch)}" />
              <input id="audit-date-from" class="form-control mono" style="width:136px; min-height:34px;" type="date" title="Data inicial" value="${escapeHtml(auditDateFrom)}" />
              <input id="audit-date-to" class="form-control mono" style="width:136px; min-height:34px;" type="date" title="Data final" value="${escapeHtml(auditDateTo)}" />
              <button type="button" class="btn btn-sm" id="btn-audit-clear">Limpar</button>
            </div>
          </div>
          <div id="audit-logs-slot">${renderAuditSlotHtml(auditRes)}</div>
        </section>
      `;

      const auditSlot = container.querySelector('#audit-logs-slot');
      let auditCtrl = null;
      async function loadAuditLogs() {
        if (auditCtrl) auditCtrl.abort();
        auditCtrl = new AbortController();
        const qs = new URLSearchParams({ page: String(auditPage), pageSize: String(auditPageSize) });
        if (auditDateFrom) qs.set('date_from', auditDateFrom);
        if (auditDateTo) qs.set('date_to', auditDateTo);
        if (auditSearch) qs.set('search', auditSearch);
        try {
          const nextRes = await global.CTI_API.get(`/api/auth/auditoria?${qs.toString()}`, { signal: auditCtrl.signal });
          auditPage = nextRes.page || auditPage;
          if (auditSlot) auditSlot.innerHTML = renderAuditSlotHtml(nextRes);
        } catch (err) {
          if (err && (err.name === 'AbortError' || err.isAbort)) return;
          Toast.show(err.message, 'danger');
        }
      }

      if (auditSlot && global.CTI_PAGINATION) {
        global.CTI_PAGINATION.bind(auditSlot, {
          onPageChange: (p) => { auditPage = p; loadAuditLogs(); },
          onPageSizeChange: (sz) => { auditPageSize = sz; auditPage = 1; loadAuditLogs(); }
        });
      }
      let auditTimer = null;
      container.querySelector('#audit-search')?.addEventListener('input', (ev) => {
        auditSearch = ev.target.value.trim();
        clearTimeout(auditTimer);
        auditTimer = setTimeout(() => { auditPage = 1; loadAuditLogs(); }, 220);
      });
      container.querySelector('#audit-date-from')?.addEventListener('change', (ev) => { auditDateFrom = ev.target.value; auditPage = 1; loadAuditLogs(); });
      container.querySelector('#audit-date-to')?.addEventListener('change', (ev) => { auditDateTo = ev.target.value; auditPage = 1; loadAuditLogs(); });
      container.querySelector('#btn-audit-clear')?.addEventListener('click', () => {
        auditSearch = ''; auditDateFrom = ''; auditDateTo = ''; auditPage = 1;
        container.querySelector('#audit-search').value = '';
        container.querySelector('#audit-date-from').value = '';
        container.querySelector('#audit-date-to').value = '';
        loadAuditLogs();
      });

      container.querySelector('#btn-new-operator').addEventListener('click', () => {
        openNewOperatorModal(() => renderOperadores(container, opts));
      });

      container.querySelector('#btn-change-gestao-pin').addEventListener('click', async () => {
        const pin = await ActionDialog.prompt({
          title: 'Alterar PIN de Gestão',
          label: 'Novo PIN numérico (4 a 8 dígitos)',
          inputType: 'password',
          placeholder: 'Somente números (ex: 4321)',
          minLength: 4,
          confirmLabel: 'Salvar Novo PIN'
        });
        if (!pin) return;
        const cleanPin = String(pin).trim();
        if (!/^\d{4,8}$/.test(cleanPin)) {
          Toast.show('O PIN de Gestão deve ter entre 4 e 8 dígitos numéricos.', 'warning');
          return;
        }
        try {
          await global.CTI_API.put('/api/auth/gestao-pin', { pin: cleanPin });
          Toast.show('PIN de Gestão atualizado.', 'ok');
          renderOperadores(container, opts);
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });

      for (const btn of container.querySelectorAll('[data-toggle-op]')) {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-toggle-op');
          const curActive = btn.getAttribute('data-cur-active') === '1';
          if (curActive) {
            const ok = await ActionDialog.confirm({
              title: 'Desativar Operador?',
              message: 'O operador não poderá mais entrar no sistema e suas sessões abertas serão encerradas.',
              confirmLabel: 'Desativar',
              danger: true
            });
            if (!ok) return;
          }
          btn.disabled = true;
          try {
            await global.CTI_API.put(`/api/auth/operadores/${id}`, { ativo: !curActive });
            Toast.show('Operador atualizado.', 'ok');
            renderOperadores(container, opts);
          } catch (err) {
            Toast.show(err.message, 'danger');
            btn.disabled = false;
          }
        });
      }

      for (const btn of container.querySelectorAll('[data-revoke-sid]')) {
        btn.addEventListener('click', async () => {
          const sid = btn.getAttribute('data-revoke-sid');
          const ok = await ActionDialog.confirm({
            title: 'Revogar Sessão?',
            message: 'Este dispositivo será desconectado imediatamente e precisará fazer login novamente.',
            confirmLabel: 'Revogar Sessão',
            danger: true
          });
          if (!ok) return;
          btn.disabled = true;
          try {
            await global.CTI_API.del(`/api/auth/sessoes/${sid}`);
            Toast.show('Sessão revogada imediatamente.', 'ok');
            renderOperadores(container, opts);
          } catch (err) {
            Toast.show(err.message, 'danger');
            btn.disabled = false;
          }
        });
      }
    } catch (err) {
      if (opts.expectedSeq !== undefined && container.dataset.equipeSeq !== String(opts.expectedSeq)) return;
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  let equipeSubSeq = 0;

  function renderEquipeHub(bodyEl) {
    const { escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const subTabs = [
      { id: 'operadores', label: 'Operadores & Auditoria', icon: 'shield' },
      { id: 'rede', label: 'Rede LAN & Celular', icon: 'wifi' },
      { id: 'badges', label: 'Badges de Clientes', icon: 'users' }
    ];
    bodyEl.innerHTML = `
      <div class="settings-sub-pills" role="tablist" aria-label="Subseções de equipe e acesso">
        ${subTabs.map((t) => `
          <button type="button" class="chip-btn ${activeEquipeSubTab === t.id ? 'is-active' : ''}" data-equipe-sub="${t.id}">
            <span class="icon">${icon(t.icon)}</span><span>${escapeHtml(t.label)}</span>
          </button>
        `).join('')}
      </div>
      <div id="settings-equipe-slot"></div>
    `;
    const slot = bodyEl.querySelector('#settings-equipe-slot');
    const loadSub = () => {
      const seq = ++equipeSubSeq;
      slot.dataset.equipeSeq = String(seq);
      slot.dataset.equipeSub = activeEquipeSubTab;
      const opts = { embedded: true, expectedSeq: seq };
      if (activeEquipeSubTab === 'rede') return global.CTI_VIEW_GESTAO_CFG.renderRedeLan(slot, opts);
      if (activeEquipeSubTab === 'badges') return global.CTI_CLIENT_BADGES.renderBadgesManager(slot, opts);
      return renderOperadores(slot, opts);
    };
    for (const btn of bodyEl.querySelectorAll('[data-equipe-sub]')) {
      btn.addEventListener('click', () => {
        const nextSub = btn.getAttribute('data-equipe-sub') || 'operadores';
        if (nextSub === activeEquipeSubTab) return;
        activeEquipeSubTab = nextSub;
        global.CTI_SHELL_HELPERS?.saveLocalUiPrefs?.({ activeEquipeSubTab });
        for (const item of bodyEl.querySelectorAll('[data-equipe-sub]')) {
          item.classList.toggle('is-active', item.getAttribute('data-equipe-sub') === activeEquipeSubTab);
        }
        loadSub();
      });
    }
    loadSub();
  }

  function renderConfigTabBody(bodyEl, tabId, ctx) {
    const opts = { embedded: true };
    if (tabId === 'financeiro') return global.CTI_VIEW_GESTAO_CFG.renderFinanceiroConfig(bodyEl, ctx, opts);
    if (tabId === 'equipe') return renderEquipeHub(bodyEl);
    if (tabId === 'backup') {
      const bOpts = { ...opts, openAdvanced: activeBackupOpts.advOpen, advTab: activeBackupOpts.advTab };
      activeBackupOpts = { advOpen: false, advTab: 'cofre' };
      return global.CTI_VIEW_GESTAO_VAULT.renderCofreView(bodyEl, bOpts);
    }
    return global.CTI_VIEW_GESTAO_CFG.renderAjustes(bodyEl, ctx, opts);
  }

  function renderConfiguracoesHub(container, ctx, initialTab) {
    const { escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    if (initialTab) applyLegacyTarget(initialTab);

    container.innerHTML = `
      <nav class="settings-hub-tabs" aria-label="Seções de configurações">
        ${CONFIG_TABS.map((tab) => `
          <button type="button" class="settings-hub-tab ${activeConfigTab === tab.id ? 'is-active' : ''}" data-cfg-tab="${tab.id}">
            <span class="icon">${icon(tab.icon)}</span>
            <span>${escapeHtml(tab.label)}</span>
          </button>
        `).join('')}
      </nav>
      <div id="settings-hub-body"></div>
    `;

    const bodyEl = container.querySelector('#settings-hub-body');
    const tabBtns = container.querySelectorAll('[data-cfg-tab]');
    for (const btn of tabBtns) {
      btn.addEventListener('click', () => {
        const nextTab = btn.getAttribute('data-cfg-tab');
        if (!nextTab || nextTab === activeConfigTab) return;
        activeConfigTab = nextTab;
        global.CTI_SHELL_HELPERS?.saveLocalUiPrefs?.({ activeConfigTab });
        for (const item of tabBtns) {
          item.classList.toggle('is-active', item.getAttribute('data-cfg-tab') === nextTab);
        }
        renderConfigTabBody(bodyEl, activeConfigTab, ctx);
      });
    }

    renderConfigTabBody(bodyEl, activeConfigTab, ctx);
  }

  function renderGestaoRoute(route, container, ctx) {
    const normalized = resolveGestaoRoute(route);
    if (normalized === 'configuracoes') return renderConfiguracoesHub(container, ctx);
    if (normalized === 'contas-pagar') return global.CTI_VIEW_GESTAO_FINANCE.renderContasPagar(container);
    if (normalized === 'comissoes') return global.CTI_VIEW_GESTAO_FINANCE.renderComissoes(container);
    if (normalized === 'bi') return global.CTI_VIEW_BI.renderBiView(container);
    if (normalized === 'catalogo') return global.CTI_VIEW_CATALOG.renderCatalogView(container);

    return global.CTI_VIEW_BI.renderBiView(container);
  }

  global.CTI_VIEW_GESTAO = {
    getGestaoNavItems,
    resolveGestaoRoute,
    getGestaoSpotlightCommands,
    renderConfiguracoesHub,
    renderGestaoRoute
  };
})(window);
