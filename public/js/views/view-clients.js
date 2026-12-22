(function attachClientsView(global) {
  'use strict';

  const PREFS_KEY = 'cti_cli_list_prefs_v2';
  const DEFAULT_PREFS = {
    pageSize: 20,
    sort: 'recente',
    columns: ['telefone', 'ultima_visita', 'total_gasto']
  };

  const OPTIONAL_COLUMNS = [
    { id: 'badges', label: 'Badges' },
    { id: 'telefone', label: 'Telefone' },
    { id: 'ultima_visita', label: 'Última visita' },
    { id: 'total_gasto', label: 'Total gasto' },
    { id: 'total_os', label: 'Atendimentos (OS)' },
    { id: 'ticket_medio', label: 'Ticket médio' },
    { id: 'score', label: 'Nota (1–5)' },
    { id: 'aniversario', label: 'Aniversário' },
    { id: 'cpf_cnpj', label: 'CPF / CNPJ' },
    { id: 'apelido', label: 'Apelido / Ref.' }
  ];

  const SORT_OPTIONS = [
    { id: 'recente', label: 'Mais recente' },
    { id: 'sumido', label: 'Mais sumido' },
    { id: 'ltv_desc', label: 'Maior gasto total' },
    { id: 'os_desc', label: 'Mais atendimentos' },
    { id: 'ticket_desc', label: 'Maior ticket médio' },
    { id: 'score_desc', label: 'Maior nota (1–5)' },
    { id: 'nome_asc', label: 'Nome (A–Z)' }
  ];

  function loadPrefs() {
    try {
      const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
      const cols = Array.isArray(raw.columns) ? raw.columns.filter((id) => OPTIONAL_COLUMNS.some((c) => c.id === id)) : DEFAULT_PREFS.columns;
      const pageSize = Number(raw.pageSize);
      return {
        pageSize: Number.isFinite(pageSize) && pageSize >= 1 && pageSize <= 100 ? Math.round(pageSize) : DEFAULT_PREFS.pageSize,
        sort: SORT_OPTIONS.some((s) => s.id === raw.sort) ? raw.sort : DEFAULT_PREFS.sort,
        columns: cols.length ? cols : DEFAULT_PREFS.columns
      };
    } catch (_e) {
      return { ...DEFAULT_PREFS, columns: [...DEFAULT_PREFS.columns] };
    }
  }

  function savePrefs(p) {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(p));
    } catch (_e) { /* noop */ }
  }

  let searchCtrl = null;
  let searchTimer = null;
  let currentSearch = '';
  let currentLetter = '';
  let currentBadge = '';
  let currentPage = 1;
  let prefs = loadPrefs();
  let lastBadges = [];
  let lastRows = [];
  let activeLoadList = null;
  let docPopoversBound = false;

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function formatDateBr(iso) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateBr(iso) : (iso || '-');
  }

  function formatLastVisit(days) {
    if (days === null || days === undefined) return 'Nunca';
    if (days === 0) return 'Hoje';
    if (days === 1) return 'Há 1d';
    return `Há ${days}d`;
  }

  function openClientFormModal(client, onSaved) {
    const { ModalManager, Toast, escapeHtml } = global.CTI_UI;
    const isEdit = Boolean(client && client.id);
    let idemKey = global.CTI_API.newIdempotencyKey('client');

    ModalManager.open({
      size: 'md',
      title: isEdit ? `Editar Cliente: ${client.nome}` : 'Novo Cliente',
      subtitle: isEdit ? 'Atualize dados cadastrais, telefone ou aniversário' : 'Cadastro rápido (5 segundos) com normalização automática E.164',
      guardDirty: true,
      bodyHtml: `
        <form id="form-new-client" class="auth-form">
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cli-nome">Nome Completo</label>
              <input id="cli-nome" class="form-control" type="text" value="${escapeHtml(client?.nome || '')}" required data-autofocus />
            </div>
            <div class="form-group">
              <label class="form-label" for="cli-tel">WhatsApp / Telefone</label>
              <input id="cli-tel" class="form-control mono" type="tel" inputmode="tel" maxlength="16" data-mask="phone" autocomplete="off" placeholder="(11) 99999-9999" value="${escapeHtml(global.CTI_FMT ? global.CTI_FMT.maskPhoneBr(client?.telefone_formatado || client?.telefone_e164 || '') : (client?.telefone_formatado || client?.telefone_e164 || ''))}" required />
              <span id="cli-tel-hint" class="form-hint"></span>
            </div>
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cli-apelido">Referência / Apelido</label>
              <input id="cli-apelido" class="form-control" type="text" value="${escapeHtml(client?.apelido_referencia || '')}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="cli-cpf">CPF / CNPJ (opcional)</label>
              <input id="cli-cpf" class="form-control mono" type="text" inputmode="numeric" maxlength="18" data-mask="cpf-cnpj" placeholder="000.000.000-00 ou CNPJ" autocomplete="off" value="${escapeHtml(global.CTI_FMT ? global.CTI_FMT.maskCpfCnpj(client?.cpf_cnpj || '') : (client?.cpf_cnpj || ''))}" />
              <span id="cli-cpf-hint" class="form-hint"></span>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="cli-nasc">Data de Nascimento (opcional)</label>
            <input id="cli-nasc" class="form-control mono" type="date" value="${escapeHtml(client?.data_nascimento || '')}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="cli-obs">Cuidados Anatômicos / Observações Técnicas</label>
            <textarea id="cli-obs" class="form-textarea" placeholder="Ex: Alergia a níquel, septo sensível...">${escapeHtml(client?.observacoes_tecnicas || '')}</textarea>
          </div>
        </form>
      `,
      footerHtml: `<button type="button" class="btn" data-cli-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-cli-save>${isEdit ? 'Salvar Alterações' : 'Salvar Cliente'}</button>`,
      onMount: (win, ctrl) => {
        const saveBtn = win.querySelector('[data-cli-save]');
        const telInput = win.querySelector('#cli-tel');
        const telHint = win.querySelector('#cli-tel-hint');
        const cpfInput = win.querySelector('#cli-cpf');
        const cpfHint = win.querySelector('#cli-cpf-hint');

        const updatePhoneHint = () => {
          const d = global.CTI_FMT ? global.CTI_FMT.digitsOnly(telInput.value) : telInput.value.replace(/\D/g, '');
          if (!d) { telHint.textContent = ''; return; }
          if (d.length === 10 || (d.length === 11 && d[2] !== '9')) telHint.textContent = 'Linha fixa: WhatsApp bloqueado.';
          else if (d.length === 11 && d[2] === '9') telHint.textContent = 'WhatsApp / Celular válido.';
          else telHint.textContent = 'Informe DDD + número (10 ou 11 dígitos).';
        };
        const updateCpfHint = () => {
          const d = global.CTI_FMT ? global.CTI_FMT.digitsOnly(cpfInput.value) : cpfInput.value.replace(/\D/g, '');
          if (!d) { cpfHint.textContent = ''; cpfHint.className = 'form-hint'; return; }
          if (d.length === 11 || d.length === 14) {
            const ok = global.CTI_FMT ? global.CTI_FMT.isValidCpfCnpj(d) : true;
            cpfHint.textContent = ok ? (d.length === 11 ? 'CPF válido.' : 'CNPJ válido.') : 'CPF/CNPJ inválido.';
            cpfHint.className = ok ? 'form-hint' : 'form-error';
          } else {
            cpfHint.textContent = `${d.length} dígito(s) informado(s).`;
            cpfHint.className = 'form-hint';
          }
        };
        telInput.addEventListener('input', updatePhoneHint);
        cpfInput.addEventListener('input', updateCpfHint);
        updatePhoneHint();
        updateCpfHint();

        const submit = async () => {
          saveBtn.disabled = true;
          const payload = {
            nome: win.querySelector('#cli-nome').value.trim(),
            telefone: win.querySelector('#cli-tel').value.trim(),
            apelido_referencia: win.querySelector('#cli-apelido').value.trim(),
            cpf_cnpj: win.querySelector('#cli-cpf').value.trim(),
            data_nascimento: win.querySelector('#cli-nasc').value.trim() || null,
            observacoes_tecnicas: win.querySelector('#cli-obs').value.trim()
          };
          if (payload.cpf_cnpj && global.CTI_FMT && !global.CTI_FMT.isValidCpfCnpj(payload.cpf_cnpj)) {
            Toast.show('CPF/CNPJ inválido. Confira os dígitos.', 'danger');
            saveBtn.disabled = false;
            return;
          }
          try {
            const res = isEdit
              ? await global.CTI_API.put(`/api/clients/${client.id}`, payload, { idempotencyKey: idemKey })
              : await global.CTI_API.post('/api/clients', payload, { idempotencyKey: idemKey });
            ctrl.markClean();
            ctrl.close();
            Toast.show(isEdit ? 'Dados do cliente atualizados.' : 'Cliente cadastrado.', 'ok');
            if (onSaved) onSaved(res.client);
          } catch (err) {
            idemKey = global.CTI_API.newIdempotencyKey('client');
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
          }
        };
        win.querySelector('[data-cli-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', submit);
        win.querySelector('#form-new-client').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      }
    });
  }

  function openNewClientModal(onSaved) { return openClientFormModal(null, onSaved); }
  function openEditClientModal(client, onSaved) { return openClientFormModal(client, onSaved); }
  function openClientDossierModal(clientId, onAnyChange) {
    return global.CTI_MODAL_CLIENT_DOSSIER.openClientDossierModal(clientId, onAnyChange);
  }

  function renderBadgeFilterOptions(badges) {
    const { escapeHtml } = global.CTI_UI;
    const visibleBadges = (badges || []).filter((b) => b.ativo && b.mostrar_filtro);
    return `
      <option value="" ${currentBadge === '' ? 'selected' : ''}>Todas badges</option>
      ${visibleBadges.map((b) => `<option value="${escapeHtml(b.codigo)}" ${currentBadge === b.codigo ? 'selected' : ''}>${escapeHtml(b.nome)}</option>`).join('')}
    `;
  }

  function renderTableCell(c, colId) {
    const { escapeHtml } = global.CTI_UI;
    if (colId === 'telefone') return `<td class="mono">${escapeHtml(c.telefone_formatado)}</td>`;
    if (colId === 'ultima_visita') return `<td class="mono">${escapeHtml(formatLastVisit(c.dias_sem_voltar))}</td>`;
    if (colId === 'total_gasto') return `<td class="mono">${formatMoney(c.ltv_acumulado)}</td>`;
    if (colId === 'total_os') return `<td class="mono">${c.total_os || 0}</td>`;
    if (colId === 'ticket_medio') return `<td class="mono">${formatMoney(c.ticket_medio)}</td>`;
    if (colId === 'score') return `<td class="mono">${c.score_efetivo}/5</td>`;
    if (colId === 'aniversario') return `<td class="mono">${escapeHtml(c.data_nascimento ? formatDateBr(c.data_nascimento).slice(0, 5) : '-')}</td>`;
    if (colId === 'cpf_cnpj') return `<td class="mono">${escapeHtml(c.cpf_cnpj || '-')}</td>`;
    if (colId === 'apelido') return `<td>${escapeHtml(c.apelido_referencia || '-')}</td>`;
    return '';
  }

  async function renderClientsView(container, ctx = {}) {
    const { escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    prefs = loadPrefs();

    if (!ctx.silent || !container.querySelector('#cli-list-mount')) {
      container.innerHTML = `
        <section class="card card-pad" style="display:flex; flex-direction:column; gap:12px;">
          <div class="cli-toolbar-row">
            <input id="cli-search-input" class="form-control" style="flex:1 1 250px; max-width:380px;" type="search" placeholder="Buscar nome, telefone, CPF ou nota..." value="${escapeHtml(currentSearch)}" />
            <div class="cli-toolbar-controls">
              <select id="cli-badge-select" class="form-select" style="width:146px; min-height:34px; padding:4px 8px;" aria-label="Filtrar por badge">
                ${renderBadgeFilterOptions(lastBadges)}
              </select>
              <select id="cli-sort-select" class="form-select" style="width:162px; min-height:34px; padding:4px 8px;" aria-label="Ordenar clientes">
                ${SORT_OPTIONS.map((s) => `<option value="${s.id}" ${prefs.sort === s.id ? 'selected' : ''}>${s.label}</option>`).join('')}
              </select>

              <details class="cli-popover-wrap" id="cli-az-details">
                <summary class="btn btn-sm">${currentLetter ? `A–Z: ${escapeHtml(currentLetter)} ▾` : 'A–Z ▾'}</summary>
                <div class="card cli-az-popover">
                  <div class="az-bar">
                    <button type="button" class="az-btn ${currentLetter === '' ? 'is-active' : ''}" data-az="">Todos</button>
                    ${letters.map((l) => `<button type="button" class="az-btn ${currentLetter === l ? 'is-active' : ''}" data-az="${l}">${l}</button>`).join('')}
                  </div>
                </div>
              </details>

              <details class="cli-popover-wrap" id="cli-cols-details">
                <summary class="btn btn-sm">Colunas ▾</summary>
                <div class="card cli-cols-popover">
                  ${OPTIONAL_COLUMNS.map((col) => `
                    <label class="cli-chk-line">
                      <input type="checkbox" data-cli-col="${col.id}" ${prefs.columns.includes(col.id) ? 'checked' : ''} />
                      <span>${col.label}</span>
                    </label>
                  `).join('')}
                </div>
              </details>

              <button type="button" class="btn btn-sm" id="btn-cli-badges">Badges</button>
              <button type="button" class="btn btn-accent" id="btn-cli-new">
                <span class="icon">${icon('plus')}</span><span>Novo Cliente</span>
              </button>
            </div>
          </div>

          <div id="cli-list-mount"></div>
          <div id="cli-pg-mount"></div>
        </section>
      `;
    }

    async function loadList() {
      const listMount = container.querySelector('#cli-list-mount');
      const badgeSel = container.querySelector('#cli-badge-select');
      const pgMount = container.querySelector('#cli-pg-mount');
      if (!listMount) return;
      if (searchCtrl) searchCtrl.abort();
      searchCtrl = new AbortController();
      try {
        const qs = new URLSearchParams({
          page: String(currentPage),
          pageSize: String(prefs.pageSize),
          sort: prefs.sort
        });
        if (currentSearch) qs.set('search', currentSearch);
        if (currentLetter) qs.set('letter', currentLetter);
        if (currentBadge) qs.set('badge', currentBadge);

        const res = await global.CTI_API.get(`/api/clients?${qs.toString()}`, { signal: searchCtrl.signal });
        const rows = res.clients || [];
        lastRows = rows;
        lastBadges = res.badges || lastBadges;
        if (badgeSel) badgeSel.innerHTML = renderBadgeFilterOptions(lastBadges);

        if (rows.length === 0) {
          listMount.innerHTML = `
            <div class="empty-state">
              <strong>Nenhum cliente encontrado</strong>
              <span>Cadastre um novo cliente ou ajuste a busca e os filtros.</span>
              ${currentSearch || currentLetter || currentBadge ? '<button type="button" class="btn btn-sm" id="btn-cli-clear-filter">Limpar Filtros</button>' : ''}
            </div>
          `;
          if (pgMount) pgMount.innerHTML = '';
          return;
        }

        const showBadges = prefs.columns.includes('badges');
        const listBadges = (c) => (c.badges || []).filter((b) => String(b.codigo).toLowerCase() !== 'garantia-ativa');
        const activeCols = OPTIONAL_COLUMNS.filter((col) => col.id !== 'badges' && prefs.columns.includes(col.id));

        listMount.innerHTML = `
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Cliente</th>
                  ${activeCols.map((col) => `<th>${col.label}</th>`).join('')}
                  <th>Ação</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((c) => {
                  const rowBadges = showBadges ? listBadges(c).slice(0, 3) : [];
                  return `
                  <tr data-open-dossier="${c.id}" style="cursor:pointer;">
                    <td>
                      <div class="cli-name-cell">
                        <strong>${escapeHtml(c.nome)}</strong>
                        ${c.is_landline ? '<span class="badge badge-warn">Fixo</span>' : ''}
                        ${rowBadges.map((b) => global.CTI_CLIENT_BADGES.renderBadgePill(b)).join('')}
                      </div>
                    </td>
                    ${activeCols.map((col) => renderTableCell(c, col.id)).join('')}
                    <td>
                      <div class="module-actions" style="gap:6px;">
                        <button type="button" class="btn btn-sm btn-accent" data-quick-os="${c.id}">+ OS</button>
                        <button type="button" class="btn btn-sm" data-open-dossier="${c.id}">Prontuário</button>
                      </div>
                    </td>
                  </tr>
                `;
                }).join('')}
              </tbody>
            </table>
          </div>
          <div class="list-cards-mobile">
            ${rows.map((c) => {
              const cardBadges = showBadges ? listBadges(c).slice(0, 4) : [];
              return `
              <article class="card list-card" data-open-dossier="${c.id}">
                <div class="list-card-top">
                  <strong>${escapeHtml(c.nome)}${c.is_landline ? ' <span class="badge badge-warn">Fixo</span>' : ''}</strong>
                  <span class="badge mono">${formatMoney(c.ltv_acumulado)}</span>
                </div>
                ${cardBadges.length ? `<div class="dos-hero-badges">${cardBadges.map((b) => global.CTI_CLIENT_BADGES.renderBadgePill(b)).join('')}</div>` : ''}
                <p class="mono form-hint">${escapeHtml(c.telefone_formatado)} · ${c.total_os || 0} OS · ${escapeHtml(formatLastVisit(c.dias_sem_voltar))}</p>
                <div class="list-card-actions">
                  <button type="button" class="btn btn-sm btn-accent" data-quick-os="${c.id}">+ OS</button>
                  <button type="button" class="btn btn-sm" data-open-dossier="${c.id}">Prontuário</button>
                </div>
              </article>
            `;
            }).join('')}
          </div>
        `;

        if (pgMount && global.CTI_PAGINATION) {
          pgMount.innerHTML = global.CTI_PAGINATION.renderHtml({
            page: res.page || currentPage,
            pageSize: res.pageSize || prefs.pageSize,
            total: res.total ?? rows.length
          });
        }

        for (const el of listMount.querySelectorAll('[data-quick-os]')) {
          el.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const id = Number(el.getAttribute('data-quick-os'));
            const client = lastRows.find((r) => Number(r.id) === id);
            if (client) global.CTI_MODAL_CHECKIN.open({ client, onCreated: () => activeLoadList?.() });
          });
        }

        for (const el of listMount.querySelectorAll('[data-open-dossier]')) {
          el.addEventListener('click', (ev) => {
            if (ev.target && ev.target.closest && ev.target.closest('[data-quick-os]')) return;
            ev.stopPropagation();
            openClientDossierModal(Number(el.getAttribute('data-open-dossier')), () => activeLoadList?.());
          });
        }
      } catch (err) {
        if (err && (err.name === 'AbortError' || err.isAbort)) return;
        listMount.innerHTML = `<p class="form-error">${escapeHtml(err.message)}</p>`;
      }
    }

    activeLoadList = loadList;
    const pgMountEl = container.querySelector('#cli-pg-mount');
    if (pgMountEl && global.CTI_PAGINATION) {
      global.CTI_PAGINATION.bind(pgMountEl, {
        onPageChange: (p) => { currentPage = p; activeLoadList?.(); },
        onPageSizeChange: (sz) => {
          prefs.pageSize = sz;
          savePrefs(prefs);
          currentPage = 1;
          activeLoadList?.();
        }
      });
    }

    if (!docPopoversBound) {
      docPopoversBound = true;
      document.addEventListener('click', (ev) => {
        const azDet = document.getElementById('cli-az-details');
        const colsDet = document.getElementById('cli-cols-details');
        if (azDet?.open && !ev.target.closest('#cli-az-details')) azDet.open = false;
        if (colsDet?.open && !ev.target.closest('#cli-cols-details')) colsDet.open = false;
      });
    }

    if (container.dataset.cliBound !== '1') {
      container.dataset.cliBound = '1';
      container.addEventListener('toggle', (ev) => {
        const t = ev.target;
        if (!t || !t.open) return;
        if (t.id === 'cli-az-details') {
          const other = container.querySelector('#cli-cols-details');
          if (other?.open) other.open = false;
        } else if (t.id === 'cli-cols-details') {
          const other = container.querySelector('#cli-az-details');
          if (other?.open) other.open = false;
        }
      }, true);

      container.addEventListener('click', (ev) => {
        if (ev.target.closest('#btn-cli-new')) {
          openNewClientModal(() => activeLoadList?.());
          return;
        }
        if (ev.target.closest('#btn-cli-badges')) {
          global.CTI_CLIENT_BADGES.openBadgesManagerModal(() => activeLoadList?.());
          return;
        }
        if (ev.target.closest('#btn-cli-clear-letter')) {
          currentLetter = '';
          currentPage = 1;
          const summary = container.querySelector('#cli-az-details > summary');
          if (summary) summary.textContent = 'A–Z ▾';
          for (const b of container.querySelectorAll('[data-az]')) b.classList.toggle('is-active', b.getAttribute('data-az') === '');
          activeLoadList?.();
          return;
        }
        if (ev.target.closest('#btn-cli-clear-filter')) {
          currentSearch = ''; currentLetter = ''; currentBadge = ''; currentPage = 1;
          const inp = container.querySelector('#cli-search-input');
          if (inp) inp.value = '';
          const curBadgeSel = container.querySelector('#cli-badge-select');
          if (curBadgeSel) curBadgeSel.value = '';
          const summary = container.querySelector('#cli-az-details > summary');
          if (summary) summary.textContent = 'A–Z ▾';
          for (const b of container.querySelectorAll('[data-az]')) b.classList.toggle('is-active', b.getAttribute('data-az') === '');
          activeLoadList?.();
          return;
        }
        const badgeBtn = ev.target.closest('[data-cli-badge]');
        if (badgeBtn) {
          currentBadge = badgeBtn.getAttribute('data-cli-badge');
          currentPage = 1;
          activeLoadList?.();
          return;
        }
        const azBtn = ev.target.closest('[data-az]');
        if (azBtn) {
          currentLetter = azBtn.getAttribute('data-az');
          currentPage = 1;
          for (const b of container.querySelectorAll('[data-az]')) b.classList.toggle('is-active', b.getAttribute('data-az') === currentLetter);
          const det = container.querySelector('#cli-az-details');
          if (det) {
            const summary = det.querySelector('summary');
            if (summary) summary.textContent = currentLetter ? `A–Z: ${currentLetter} ▾` : 'A–Z ▾';
            det.open = false;
          }
          activeLoadList?.();
        }
      });

      container.addEventListener('change', (ev) => {
        if (ev.target && ev.target.id === 'cli-badge-select') {
          currentBadge = ev.target.value;
          currentPage = 1;
          activeLoadList?.();
          return;
        }
        if (ev.target && ev.target.id === 'cli-sort-select') {
          prefs.sort = ev.target.value;
          savePrefs(prefs);
          currentPage = 1;
          activeLoadList?.();
          return;
        }
        if (ev.target && ev.target.hasAttribute('data-cli-col')) {
          const checked = [...container.querySelectorAll('[data-cli-col]:checked')].map((el) => el.getAttribute('data-cli-col'));
          prefs.columns = checked.length ? checked : ['telefone'];
          savePrefs(prefs);
          activeLoadList?.();
        }
      });

      container.addEventListener('input', (ev) => {
        if (ev.target && ev.target.id === 'cli-search-input') {
          currentSearch = ev.target.value.trim();
          currentPage = 1;
          clearTimeout(searchTimer);
          searchTimer = setTimeout(() => activeLoadList?.(), 160);
        }
      });
    }

    loadList();
  }

  global.CTI_VIEW_CLIENTS = {
    renderClientsView,
    openClientDossierModal,
    openNewClientModal,
    openEditClientModal
  };
})(window);
