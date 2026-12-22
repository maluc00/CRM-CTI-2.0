(function attachClientDossierModal(global) {
  'use strict';

  const PG_STORAGE_KEY = 'cti_cli_dossier_pg_size';
  let openingClientId = null;
  const STATUS_LABELS = {
    FILA: 'Na Fila',
    BANCADA: 'Em Bancada',
    PRONTO: 'Pronto',
    ENTREGUE: 'Entregue',
    CANCELADA: 'Cancelada'
  };
  const DOMAIN_LABELS = { OPTICA: 'Óptica', CUTELARIA: 'Cutelaria' };

  function loadPageSize() {
    try {
      const v = Number(localStorage.getItem(PG_STORAGE_KEY));
      if (Number.isFinite(v) && v >= 1 && v <= 100) return Math.round(v);
    } catch (_e) { /* noop */ }
    return 10;
  }

  function savePageSize(v) {
    try {
      localStorage.setItem(PG_STORAGE_KEY, String(v));
    } catch (_e) { /* noop */ }
  }

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function formatDateBr(iso) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateBr(iso) : (iso || '-');
  }

  function formatDateTimeBr(iso) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateTimeBr(iso) : (iso || '-');
  }

  function formatLastVisit(days) {
    if (days === null || days === undefined) return 'Nunca';
    if (days === 0) return 'Hoje';
    if (days === 1) return 'Há 1 dia';
    return `Há ${days} dias`;
  }

  function waHref(e164) {
    const digits = String(e164 || '').replace(/\D/g, '');
    return digits.length >= 10 ? `https://wa.me/${digits}` : '';
  }

  async function openClientDossierModal(clientId, onAnyChange) {
    if (openingClientId === clientId) return;
    openingClientId = clientId;
    const { ModalManager, ActionDialog, escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;

    let activeTab = 'servicos';
    let ordersSearch = '';
    let ordersStatus = 'ALL';
    let ordersPage = 1;
    let ordersPageSize = loadPageSize();
    let searchTimer = null;
    let ordersCtrl = null;

    async function fetchDossier() {
      if (ordersCtrl) ordersCtrl.abort();
      ordersCtrl = new AbortController();
      const qs = new URLSearchParams({
        ordersPage: String(ordersPage),
        ordersPageSize: String(ordersPageSize)
      });
      if (ordersSearch) qs.set('ordersSearch', ordersSearch);
      if (ordersStatus && ordersStatus !== 'ALL') qs.set('ordersStatus', ordersStatus);
      return global.CTI_API.get(`/api/clients/${clientId}/dossier?${qs.toString()}`, { signal: ordersCtrl.signal });
    }

    let dossier;
    try {
      dossier = await fetchDossier();
    } catch (err) {
      if (!err || (err.name !== 'AbortError' && !err.isAbort)) Toast.show(err.message, 'danger');
      return;
    } finally {
      openingClientId = null;
    }

    const renderBadgesRow = (badges = []) => badges.map((b) => global.CTI_CLIENT_BADGES.renderBadgePill(b)).join('');

    function renderOrdersListHtml(d) {
      const orders = d.orders || [];
      const meta = d.orders_meta || { total: orders.length, page: 1, pageSize: ordersPageSize, totalPages: 1 };
      return `
        <div class="dos-orders-list">
          ${orders.map((o) => `
            <article class="card dos-order-card">
              <div class="list-card-top" style="flex-wrap:wrap; gap:6px;">
                <div class="module-actions" style="gap:8px;">
                  <strong class="mono">${escapeHtml(o.codigo_os)}</strong>
                  <span class="badge ${o.eh_garantia ? 'badge-danger' : 'badge-accent'}">${escapeHtml(o.eh_garantia ? 'Garantia' : (STATUS_LABELS[o.status] || o.status))}</span>
                  <span class="form-hint">${escapeHtml(DOMAIN_LABELS[o.dominio] || o.dominio)}</span>
                </div>
                <strong class="mono">${formatMoney(o.valor_total)}</strong>
              </div>
              <p class="dos-order-desc"><strong>${escapeHtml(o.marca_modelo || 'Sem marca informada')}</strong> — ${escapeHtml((o.itens || []).map((i) => i.descricao).join(', ') || 'Sem itens')}</p>
              <div class="list-card-top" style="flex-wrap:wrap; gap:8px;">
                <span class="form-hint mono">${escapeHtml(formatDateTimeBr(o.criado_em))}${o.total_fotos > 0 ? ` · ${o.total_fotos} foto(s)` : ''}</span>
                <div class="module-actions" style="gap:6px;">
                  <button type="button" class="btn btn-sm" data-dos-print="${o.id}">2ª Via</button>
                  <button type="button" class="btn btn-sm" data-dos-open="${o.id}">Detalhes</button>
                  ${o.status === 'ENTREGUE' && !o.eh_garantia ? `<button type="button" class="btn btn-sm btn-danger" data-dos-rework="${o.id}">Retrabalho</button>` : ''}
                </div>
              </div>
            </article>
          `).join('') || `<div class="empty-state"><span>${ordersSearch || ordersStatus !== 'ALL' ? 'Nenhuma ordem encontrada para esse filtro.' : 'Nenhuma ordem registrada para este cliente.'}</span></div>`}
        </div>
        ${global.CTI_PAGINATION ? global.CTI_PAGINATION.renderHtml({ page: meta.page, pageSize: meta.pageSize, total: meta.total }) : ''}
      `;
    }

    function buildHeaderSubtitle(c) {
      const bits = [c.telefone_formatado];
      if (c.apelido_referencia) bits.push(`"${c.apelido_referencia}"`);
      if (c.is_landline) bits.push('Fixo');
      bits.push(`Nota ${c.score_efetivo}/5`);
      return bits.join(' · ');
    }

    function buildHeaderActions(c) {
      const wa = !c.is_landline ? waHref(c.telefone_e164) : '';
      return `
        <div class="dos-header-actions">
          ${wa ? `<a class="btn btn-sm" href="${wa}" target="_blank" rel="noopener"><span class="icon">${icon('send')}</span><span>WhatsApp</span></a>` : ''}
          <button type="button" class="btn btn-sm" id="dos-edit-client"><span class="icon">${icon('edit')}</span><span>Editar</span></button>
          <button type="button" class="btn btn-sm btn-accent" id="dos-new-os"><span class="icon">${icon('plus')}</span><span>Nova OS</span></button>
        </div>
      `;
    }

    function buildModalBody(d) {
      const c = d.client;
      const extraPhones = d.extra_phones || [];
      const warranties = d.active_warranties || [];
      const allBadges = d.badges_catalog || [];
      const manualSet = new Set((c.manual_badge_codes || []).map((x) => String(x).toLowerCase()));
      const autoMap = new Map((c.badges || []).filter((b) => b.origem !== 'MANUAL').map((b) => [b.codigo.toLowerCase(), b]));
      const totalOrders = d.orders_meta?.total ?? (d.orders || []).length;
      const warrantyPill = warranties.length > 0
        ? `<button type="button" class="dos-warranty-chip dos-tab-warranty" id="dos-warranty-jump" title="Garantias ativas (90d): ${escapeHtml(warranties.map((w) => w.codigo_os).join(', '))}">Garantia · ${warranties.length}</button>`
        : '';
      const totalOsNum = Number(c.total_os || 0);
      const ticketMedioVal = c.ticket_medio !== undefined ? Number(c.ticket_medio) : (totalOsNum > 0 ? Number(c.ltv_acumulado || 0) / totalOsNum : 0);

      return `
        <div class="dos-shell">
          ${c.observacoes_tecnicas ? `
            <div class="dos-meta-inline">
              <span class="dos-note-inline" title="${escapeHtml(c.observacoes_tecnicas)}"><strong>Nota:</strong> ${escapeHtml(c.observacoes_tecnicas)}</span>
            </div>
          ` : ''}

          <div class="dos-stats-strip">
            <div class="dos-stat"><span class="eyebrow">Total gasto</span><strong class="mono">${formatMoney(c.ltv_acumulado)}</strong></div>
            <div class="dos-stat"><span class="eyebrow">Atendimentos</span><strong class="mono">${totalOsNum} OS</strong></div>
            <div class="dos-stat"><span class="eyebrow">Ticket médio</span><strong class="mono">${formatMoney(ticketMedioVal)}</strong></div>
            <div class="dos-stat"><span class="eyebrow">Última visita</span><strong class="mono">${escapeHtml(formatLastVisit(c.dias_sem_voltar))}</strong></div>
          </div>

          <div class="module-tabs dos-tabs-bar" style="padding-bottom:0;">
            <button type="button" class="module-tab-btn ${activeTab === 'servicos' ? 'active' : ''}" data-dos-tab="servicos">Serviços Feitos (${totalOsNum || totalOrders})</button>
            <button type="button" class="module-tab-btn ${activeTab === 'cadastro' ? 'active' : ''}" data-dos-tab="cadastro">Cadastro & Telefones</button>
            <button type="button" class="module-tab-btn ${activeTab === 'badges' ? 'active' : ''}" data-dos-tab="badges">Badges (${(c.badges || []).length})</button>
            ${d.historico_legado ? `<button type="button" class="module-tab-btn ${activeTab === 'legado' ? 'active' : ''}" data-dos-tab="legado">Histórico Importado (${d.historico_legado.total_periodos})</button>` : ''}
            ${warrantyPill}
          </div>

          <div class="dos-tab-body">
            ${activeTab === 'servicos' ? `
              <div class="dos-search-bar">
                <input id="dos-order-search" class="form-control" type="search" placeholder="Buscar por serviço, marca, peça, nº OS ou observação..." value="${escapeHtml(ordersSearch)}" />
                <select id="dos-order-status" class="form-select" style="max-width:190px;">
                  <option value="ALL" ${ordersStatus === 'ALL' ? 'selected' : ''}>Todas as ordens</option>
                  <option value="ABERTAS" ${ordersStatus === 'ABERTAS' ? 'selected' : ''}>Em aberto</option>
                  <option value="ENTREGUE" ${ordersStatus === 'ENTREGUE' ? 'selected' : ''}>Entregues</option>
                  <option value="GARANTIA" ${ordersStatus === 'GARANTIA' ? 'selected' : ''}>Garantia / Retrabalho</option>
                  <option value="CANCELADA" ${ordersStatus === 'CANCELADA' ? 'selected' : ''}>Canceladas</option>
                </select>
              </div>
              <div id="dos-orders-slot">${renderOrdersListHtml(d)}</div>
            ` : ''}

            ${activeTab === 'cadastro' ? `
              <div class="grid-2">
                <div class="card card-pad auth-form" style="gap:8px;">
                  <p class="eyebrow">Dados do Cliente</p>
                  <div class="list-card-top"><span>Apelido / Ref.</span><strong>${escapeHtml(c.apelido_referencia || '-')}</strong></div>
                  <div class="list-card-top"><span>CPF / CNPJ</span><strong class="mono">${escapeHtml(c.cpf_cnpj || '-')}</strong></div>
                  <div class="list-card-top"><span>Nascimento</span><strong class="mono">${escapeHtml(c.data_nascimento ? formatDateBr(c.data_nascimento) : '-')}</strong></div>
                  <div class="list-card-top"><span>Mais feitos</span><strong>${escapeHtml((d.top_services || []).map((s) => `${s.vezes}x ${s.descricao}`).join(', ') || '-')}</strong></div>
                  ${c.observacoes_tecnicas ? `<div class="form-hint" style="padding-top:6px; border-top:1px solid var(--border-subtle);"><strong>Cuidados / Notas:</strong> ${escapeHtml(c.observacoes_tecnicas)}</div>` : ''}
                </div>
                <div class="card card-pad auth-form" style="gap:8px;">
                  <div class="list-card-top">
                    <p class="eyebrow" style="margin:0;">Telefones Adicionais</p>
                    <button type="button" class="chip-btn" id="dos-add-phone">+ Telefone</button>
                  </div>
                  <div class="chip-grid">
                    ${extraPhones.map((p) => `
                      <span class="badge mono" style="gap:6px;">
                        ${escapeHtml(p.telefone_formatado)}
                        ${p.is_landline ? '<span class="badge badge-warn">Fixo</span>' : ''}
                        <button type="button" class="btn-ghost" data-del-phone="${p.id}" aria-label="Remover telefone" style="border:none; cursor:pointer; padding:2px; display:inline-flex; align-items:center;"><span class="icon" style="width:12px;height:12px;">${icon('close')}</span></button>
                      </span>
                    `).join('') || '<span class="form-hint">Nenhum telefone extra cadastrado.</span>'}
                  </div>
                </div>
              </div>
            ` : ''}

            ${activeTab === 'badges' ? `
              <p class="form-hint">Clique em uma badge manual para ligar ou desligar neste cliente. Badges automáticas atualizam sozinhas conforme os gastos e visitas.</p>
              <div class="cli-dossier-badges">
                ${allBadges.map((b) => {
                  const isManual = manualSet.has(b.codigo.toLowerCase());
                  const autoInfo = autoMap.get(b.codigo.toLowerCase());
                  const isActive = isManual || Boolean(autoInfo);
                  return `
                    <div class="card cli-dos-badge-row ${isActive ? 'is-on' : ''}">
                      <div class="cli-dos-badge-info">
                        ${global.CTI_CLIENT_BADGES.renderBadgePill(b)}
                        <span class="form-hint">${autoInfo ? `Auto: ${escapeHtml(autoInfo.motivo)}` : (isManual ? 'Aplicada manualmente' : escapeHtml(b.descricao || 'Inativa neste cliente'))}</span>
                      </div>
                      ${b.permitir_manual ? `
                        <button type="button" class="btn btn-sm ${isManual ? 'btn-danger' : 'btn-accent'}" data-dos-toggle-badge="${escapeHtml(b.codigo)}" data-active="${isManual ? '0' : '1'}">
                          ${isManual ? 'Remover manual' : 'Aplicar manual'}
                        </button>
                      ` : '<span class="badge">Somente auto</span>'}
                    </div>
                  `;
                }).join('') || '<div class="empty-state"><span>Nenhuma badge configurada.</span></div>'}
              </div>
            ` : ''}

            ${activeTab === 'legado' && d.historico_legado ? `
              <div class="card card-pad" style="margin-bottom:10px;">
                <div class="list-card-top">
                  <strong>Total importado: <span class="mono">${formatMoney(d.historico_legado.receita_total)}</span></strong>
                  <span class="badge badge-ok mono">${d.historico_legado.pa_total} atend. · ${d.historico_legado.qnt_total} serv.</span>
                </div>
                <p class="form-hint" style="margin-top:6px;">Principais: ${(d.historico_legado.top_servicos_historicos || []).map((s) => `${escapeHtml(s.descricao)} (${s.vezes}x)`).join(', ') || '-'}</p>
              </div>
              <div class="dos-orders-list">
                ${(d.historico_legado.periodos || []).map((p) => `
                  <article class="card dos-order-card">
                    <div class="list-card-top"><strong class="mono">${escapeHtml(p.codigo_periodo)}</strong><strong class="mono">${formatMoney(p.receita_bruta)}</strong></div>
                    <span class="form-hint mono">Fonte: ${escapeHtml(p.fonte_arquivo)} · ${p.pessoas_atendidas_pa} atend. · ${p.quantidade_servicos_qnt} serv.</span>
                  </article>
                `).join('')}
              </div>
            ` : ''}
          </div>
        </div>
      `;
    }

    ModalManager.open({
      size: 'lg',
      title: dossier.client.nome,
      subtitle: buildHeaderSubtitle(dossier.client),
      headerActionsHtml: buildHeaderActions(dossier.client),
      bodyHtml: `<div id="dos-mount">${buildModalBody(dossier)}</div>`,
      onMount: (win, ctrl) => {
        const mount = win.querySelector('#dos-mount');
        const headerTitle = win.querySelector('.modal-title');
        const headerSub = win.querySelector('.modal-subtitle');

        function bindHeaderActions() {
          win.querySelector('#dos-new-os')?.addEventListener('click', () => {
            ctrl.close();
            global.CTI_MODAL_CHECKIN.open({ client: dossier.client, onCreated: onAnyChange });
          });
          win.querySelector('#dos-edit-client')?.addEventListener('click', () => {
            global.CTI_VIEW_CLIENTS.openEditClientModal(dossier.client, () => {
              refreshFull();
              onAnyChange?.();
            });
          });
        }

        async function refreshFull() {
          try {
            dossier = await fetchDossier();
            if (headerTitle) headerTitle.textContent = dossier.client.nome;
            if (headerSub) headerSub.textContent = buildHeaderSubtitle(dossier.client);
            const hdrActions = win.querySelector('.dos-header-actions');
            if (hdrActions) hdrActions.outerHTML = buildHeaderActions(dossier.client);
            bindHeaderActions();
            mount.innerHTML = buildModalBody(dossier);
            bindDynamic();
          } catch (err) {
            if (err && (err.name === 'AbortError' || err.isAbort)) return;
            Toast.show(err.message, 'danger');
          }
        }

        async function refreshOrdersOnly() {
          try {
            dossier = await fetchDossier();
            const slot = mount.querySelector('#dos-orders-slot');
            if (slot) {
              slot.innerHTML = renderOrdersListHtml(dossier);
              bindOrderEvents(slot);
            }
          } catch (err) {
            if (err && (err.name === 'AbortError' || err.isAbort)) return;
            Toast.show(err.message, 'danger');
          }
        }

        function bindOrderEvents(scope) {
          for (const b of scope.querySelectorAll('[data-dos-print]')) {
            b.addEventListener('click', () => global.CTI_PRINTER.printOrderById(Number(b.getAttribute('data-dos-print')), { previewOnly: true }));
          }
          for (const b of scope.querySelectorAll('[data-dos-open]')) {
            b.addEventListener('click', () => {
              ctrl.close();
              global.CTI_MODAL_OS_DETAIL.open(Number(b.getAttribute('data-dos-open')), { onUpdated: onAnyChange });
            });
          }
          for (const b of scope.querySelectorAll('[data-dos-rework]')) {
            b.addEventListener('click', () => {
              const osObj = (dossier.orders || []).find((o) => o.id === Number(b.getAttribute('data-dos-rework')));
              if (!osObj) return;
              ctrl.close();
              global.CTI_MODAL_OS_DETAIL.openReworkModal(osObj, onAnyChange);
            });
          }
          if (global.CTI_PAGINATION) {
            const pgSlot = scope.querySelector('.pagination-bar')?.parentElement || scope;
            delete pgSlot.dataset.pgBound;
            global.CTI_PAGINATION.bind(pgSlot, {
              onPageChange: (p) => { ordersPage = p; refreshOrdersOnly(); },
              onPageSizeChange: (sz) => { ordersPageSize = sz; savePageSize(sz); ordersPage = 1; refreshOrdersOnly(); }
            });
          }
        }

        function bindDynamic() {
          mount.querySelector('#dos-warranty-jump')?.addEventListener('click', () => {
            activeTab = 'servicos';
            ordersStatus = 'GARANTIA';
            ordersPage = 1;
            mount.innerHTML = buildModalBody(dossier);
            bindDynamic();
            refreshOrdersOnly();
          });
          for (const t of mount.querySelectorAll('[data-dos-tab]')) {
            t.addEventListener('click', () => {
              activeTab = t.getAttribute('data-dos-tab');
              mount.innerHTML = buildModalBody(dossier);
              bindDynamic();
            });
          }
          mount.querySelector('#dos-order-search')?.addEventListener('input', (ev) => {
            ordersSearch = ev.target.value.trim();
            ordersPage = 1;
            clearTimeout(searchTimer);
            searchTimer = setTimeout(refreshOrdersOnly, 180);
          });
          mount.querySelector('#dos-order-status')?.addEventListener('change', (ev) => {
            ordersStatus = ev.target.value;
            ordersPage = 1;
            refreshOrdersOnly();
          });
          const ordersSlot = mount.querySelector('#dos-orders-slot');
          if (ordersSlot) bindOrderEvents(ordersSlot);

          mount.querySelector('#dos-add-phone')?.addEventListener('click', async () => {
            const tel = await ActionDialog.prompt({
              title: 'Adicionar Telefone Secundário',
              label: 'WhatsApp ou telefone adicional',
              inputType: 'tel',
              inputMode: 'tel',
              maxLength: 16,
              mask: 'phone',
              placeholder: '(11) 99999-9999',
              minLength: 8,
              confirmLabel: 'Adicionar'
            });
            if (!tel) return;
            try {
              await global.CTI_API.post(`/api/clients/${dossier.client.id}/phones`, { telefone: tel });
              Toast.show('Telefone adicionado.', 'ok');
              await refreshFull();
              onAnyChange?.();
            } catch (err) {
              Toast.show(err.message, 'danger');
            }
          });
          for (const b of mount.querySelectorAll('[data-del-phone]')) {
            b.addEventListener('click', async () => {
              const ok = await ActionDialog.confirm({
                title: 'Remover Telefone Adicional?',
                message: 'Deseja remover este telefone secundário do cadastro?',
                confirmLabel: 'Remover',
                danger: true
              });
              if (!ok) return;
              try {
                await global.CTI_API.del(`/api/clients/${dossier.client.id}/phones/${b.getAttribute('data-del-phone')}`);
                Toast.show('Telefone removido.', 'ok');
                await refreshFull();
                onAnyChange?.();
              } catch (err) {
                Toast.show(err.message, 'danger');
              }
            });
          }
          for (const b of mount.querySelectorAll('[data-dos-toggle-badge]')) {
            b.addEventListener('click', async () => {
              const codigo = b.getAttribute('data-dos-toggle-badge');
              const active = b.getAttribute('data-active') === '1';
              b.disabled = true;
              try {
                await global.CTI_API.post(`/api/clients/${dossier.client.id}/badges`, { codigo, active });
                Toast.show(active ? 'Badge aplicada.' : 'Badge removida.', 'ok');
                await refreshFull();
                onAnyChange?.();
              } catch (err) {
                Toast.show(err.message, 'danger');
                b.disabled = false;
              }
            });
          }
        }

        bindHeaderActions();
        bindDynamic();
      }
    });
  }

  global.CTI_MODAL_CLIENT_DOSSIER = { openClientDossierModal };
})(window);
