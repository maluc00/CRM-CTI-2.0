(function attachGestaoMainView(global) {
  'use strict';

  const CONFIG_TABS = [
    { id: 'geral', label: 'Geral & Impressora', icon: 'sliders', keywords: 'dominio optica cutelaria tema cor impressora bobina pix taxas ia ollama' },
    { id: 'operadores', label: 'Operadores & Auditoria', icon: 'shield', keywords: 'usuarios senha login pin gestao sessoes auditoria' },
    { id: 'rede', label: 'Rede LAN & Celular', icon: 'wifi', keywords: 'wifi ip porta qr code celular servidor rede' },
    { id: 'cofre', label: 'Cofre & Atualizacoes', icon: 'database', keywords: 'backup nuvem drive onedrive restaurar git release zip atualizar' },
    { id: 'diagnostico', label: 'Diagnostico Sistema', icon: 'activity', keywords: 'sqlite wal pragma integridade websocket raiox' }
  ];

  const LEGACY_CONFIG_ROUTE_MAP = {
    ajustes: 'geral',
    geral: 'geral',
    operadores: 'operadores',
    rede: 'rede',
    cofre: 'cofre',
    diagnostico: 'diagnostico'
  };

  let activeConfigTab = 'geral';

  function getGestaoNavItems(settings = {}) {
    const items = [
      { id: 'bi', label: 'BI & DRE', icon: 'chart', shortcut: 'F6' },
      { id: 'catalogo', label: 'Catalogo & BOM', icon: 'layers', shortcut: '' },
      { id: 'contas-pagar', label: 'Contas a Pagar', icon: 'calendar', shortcut: '' },
      { id: 'configuracoes', label: 'Configuracoes', icon: 'sliders', shortcut: '' }
    ];
    if (settings.partners_mode_enabled) {
      items.splice(3, 0, { id: 'comissoes', label: 'Comissoes', icon: 'users', shortcut: '' });
    }
    return items;
  }

  function resolveGestaoRoute(routeId) {
    const raw = String(routeId || '').trim();
    if (!raw) return raw;
    if (raw === 'configuracoes') return 'configuracoes';
    if (raw.startsWith('configuracoes:') || raw.startsWith('configuracoes/')) {
      const tab = raw.slice('configuracoes'.length + 1);
      if (LEGACY_CONFIG_ROUTE_MAP[tab]) activeConfigTab = LEGACY_CONFIG_ROUTE_MAP[tab];
      return 'configuracoes';
    }
    if (LEGACY_CONFIG_ROUTE_MAP[raw]) {
      activeConfigTab = LEGACY_CONFIG_ROUTE_MAP[raw];
      return 'configuracoes';
    }
    return raw;
  }

  function getGestaoSpotlightCommands() {
    return CONFIG_TABS.map((tab) => ({
      id: `nav:configuracoes:${tab.id}`,
      label: `Configuracoes: ${tab.label}`,
      hint: 'Secao do hub de configuracoes',
      icon: tab.icon,
      keywords: `configuracoes ajustes ${tab.keywords}`
    }));
  }

  function openNewOperatorModal(onDone) {
    const { ModalManager, Toast } = global.CTI_UI;
    const { newIdempotencyKey } = global.CTI_API;
    const idemKey = newIdempotencyKey('op');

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
            <label class="form-label" for="op-senha">Senha pessoal (min. 4 caracteres)</label>
            <input id="op-senha" class="form-control" type="password" minlength="4" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="op-perfil">Perfil de acesso</label>
            <select id="op-perfil" class="form-select">
              <option value="BALCAO">Balcao (expediente enxuto)</option>
              <option value="GESTAO">Gestao (acesso completo)</option>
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
          saveBtn.disabled = true;
          try {
            await global.CTI_API.post('/api/auth/operadores', {
              nome: win.querySelector('#op-nome').value.trim(),
              login: win.querySelector('#op-login').value.trim(),
              senha: win.querySelector('#op-senha').value,
              perfil: win.querySelector('#op-perfil').value
            }, { idempotencyKey: idemKey });
            ctrl.markClean();
            ctrl.close();
            Toast.show('Operador cadastrado com sucesso.', 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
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
    container.innerHTML = `<div class="card card-pad"><p class="form-hint">Carregando operadores, sessoes e auditoria...</p></div>`;

    try {
      const [opRes, sessRes, auditRes] = await Promise.all([
        global.CTI_API.get('/api/auth/operadores'),
        global.CTI_API.get('/api/auth/sessoes'),
        global.CTI_API.get('/api/auth/auditoria?limit=25')
      ]);

      const ops = opRes.operadores || [];
      const sessoes = sessRes.sessoes || [];
      const logs = auditRes.auditoria || [];

      const actionButtonsHtml = `
        <div class="module-actions">
          <button type="button" class="btn" id="btn-change-gestao-pin">
            <span class="icon">${icon('key')}</span><span>Alterar PIN Gestao</span>
          </button>
          <button type="button" class="btn btn-accent" id="btn-new-operator">
            <span class="icon">${icon('plus')}</span><span>Novo Operador</span>
          </button>
        </div>
      `;

      const headerHtml = opts.embedded
        ? `<div class="settings-subbar"><h2 class="settings-subbar-title">Operadores, PIN de Gestao & Auditoria</h2>${actionButtonsHtml}</div>`
        : `
          <div class="module-header">
            <div>
              <p class="eyebrow">Modo Gestao - Seguranca</p>
              <h1 class="module-title">Operadores, PIN de Gestao & Auditoria</h1>
              <p class="module-subtitle">Cada alteracao no sistema fica gravada com usuario, data/hora e IP.</p>
            </div>
            ${actionButtonsHtml}
          </div>
        `;

      container.innerHTML = `
        ${headerHtml}

        <section class="grid-2">
          <div class="card card-pad">
            <h2 class="modal-title" style="margin-bottom:10px;">Operadores Cadastrados (${ops.length})</h2>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Nome</th><th>Login</th><th>Perfil</th><th>Status</th><th>Acao</th></tr></thead>
                <tbody>
                  ${ops.map((o) => `
                    <tr>
                      <td><strong>${escapeHtml(o.nome)}</strong></td>
                      <td class="mono">${escapeHtml(o.login)}</td>
                      <td><span class="badge ${o.perfil === 'GESTAO' ? 'badge-accent' : ''}">${escapeHtml(o.perfil)}</span></td>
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
                    <span class="badge ${o.perfil === 'GESTAO' ? 'badge-accent' : ''}">${escapeHtml(o.perfil)}</span>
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
            <h2 class="modal-title" style="margin-bottom:10px;">Sessoes Conectadas (${sessoes.length})</h2>
            <div style="display:flex; flex-direction:column; gap:8px;">
              ${sessoes.map((s) => `
                <div class="card card-pad" style="padding:12px;">
                  <div class="list-card-top">
                    <div>
                      <strong>${escapeHtml(s.nome)}</strong>
                      <span class="badge">${escapeHtml(s.perfil)}</span>
                      ${s.is_current ? '<span class="badge badge-ok">Esta sessao</span>' : ''}
                      <div class="form-hint mono">IP: ${escapeHtml(s.ip)}</div>
                    </div>
                    ${s.is_current ? '' : `<button type="button" class="btn btn-sm btn-danger" data-revoke-sid="${escapeHtml(s.sessionId)}">Revogar</button>`}
                  </div>
                </div>
              `).join('') || '<p class="form-hint">Nenhuma sessao ativa.</p>'}
            </div>
          </div>
        </section>

        <section class="card card-pad">
          <h2 class="modal-title" style="margin-bottom:10px;">Ultimas Acoes Auditadas</h2>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Data/Hora</th><th>Operador</th><th>Modulo</th><th>Acao</th><th>Resumo</th><th class="col-hide-compact">IP</th></tr></thead>
              <tbody>
                ${logs.map((l) => `
                  <tr>
                    <td class="mono">${escapeHtml(l.criado_em)}</td>
                    <td><strong>${escapeHtml(l.operador_nome)}</strong></td>
                    <td><span class="badge">${escapeHtml(l.modulo)}</span></td>
                    <td class="mono">${escapeHtml(l.acao)}</td>
                    <td>${escapeHtml(l.resumo)}</td>
                    <td class="mono col-hide-compact">${escapeHtml(l.ip_origem)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
          <div class="list-cards-mobile">
            ${logs.slice(0, 10).map((l) => `
              <article class="card list-card">
                <div class="list-card-top">
                  <strong>${escapeHtml(l.operador_nome)}</strong>
                  <span class="badge">${escapeHtml(l.modulo)}</span>
                </div>
                <p>${escapeHtml(l.resumo)}</p>
                <span class="form-hint mono">${escapeHtml(l.criado_em)}</span>
              </article>
            `).join('')}
          </div>
        </section>
      `;

      container.querySelector('#btn-new-operator').addEventListener('click', () => {
        openNewOperatorModal(() => renderOperadores(container, opts));
      });

      container.querySelector('#btn-change-gestao-pin').addEventListener('click', async () => {
        const pin = await ActionDialog.prompt({
          title: 'Alterar PIN de Gestao',
          label: 'Novo PIN numerico (4 a 8 digitos)',
          inputType: 'password',
          minLength: 4,
          confirmLabel: 'Salvar Novo PIN'
        });
        if (!pin) return;
        try {
          await global.CTI_API.put('/api/auth/gestao-pin', { pin });
          Toast.show('PIN de Gestao atualizado.', 'ok');
          renderOperadores(container, opts);
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });

      for (const btn of container.querySelectorAll('[data-toggle-op]')) {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-toggle-op');
          const curActive = btn.getAttribute('data-cur-active') === '1';
          try {
            await global.CTI_API.put(`/api/auth/operadores/${id}`, { ativo: !curActive });
            Toast.show('Operador atualizado.', 'ok');
            renderOperadores(container, opts);
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });
      }

      for (const btn of container.querySelectorAll('[data-revoke-sid]')) {
        btn.addEventListener('click', async () => {
          const sid = btn.getAttribute('data-revoke-sid');
          try {
            await global.CTI_API.del(`/api/auth/sessoes/${sid}`);
            Toast.show('Sessao revogada imediatamente.', 'ok');
            renderOperadores(container, opts);
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });
      }
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  function renderConfigTabBody(bodyEl, tabId, ctx) {
    const opts = { embedded: true };
    if (tabId === 'operadores') return renderOperadores(bodyEl, opts);
    if (tabId === 'rede') return global.CTI_VIEW_GESTAO_CFG.renderRedeLan(bodyEl, opts);
    if (tabId === 'cofre') return global.CTI_VIEW_GESTAO_VAULT.renderCofreView(bodyEl, opts);
    if (tabId === 'diagnostico') return global.CTI_VIEW_GESTAO_CFG.renderDiagnostico(bodyEl, opts);
    return global.CTI_VIEW_GESTAO_CFG.renderAjustes(bodyEl, ctx, opts);
  }

  function renderConfiguracoesHub(container, ctx, initialTab) {
    const { escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    if (initialTab && LEGACY_CONFIG_ROUTE_MAP[initialTab]) {
      activeConfigTab = LEGACY_CONFIG_ROUTE_MAP[initialTab];
    }

    container.innerHTML = `
      <div class="module-header">
        <div>
          <p class="eyebrow">Modo Gestao - Central Unificada</p>
          <h1 class="module-title">Configuracoes do Sistema</h1>
          <p class="module-subtitle">Aparencia, impressora, operadores, rede Wi-Fi/QR, cofre em nuvem, atualizacoes e diagnostico em um unico lugar.</p>
        </div>
      </div>

      <nav class="settings-hub-tabs" aria-label="Secoes de configuracoes">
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
        if (!nextTab || !LEGACY_CONFIG_ROUTE_MAP[nextTab]) return;
        activeConfigTab = nextTab;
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
