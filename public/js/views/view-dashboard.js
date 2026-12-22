(function attachDashboardView(global) {
  'use strict';

  const SEMAFORO_LABELS = {
    CONFORTAVEL: 'Confortável',
    APERTO: 'Aperto',
    RISCO: 'Risco'
  };

  const savedDashPrefs = global.CTI_SHELL_HELPERS?.loadLocalUiPrefs?.() || {};
  let activeDashTab = savedDashPrefs.activeDashTab === 'fechamento' ? 'fechamento' : 'fila';
  let queueFilter = '', queuePage = 1, queuePageSize = 10, showHiddenToday = false;
  let queueCollapsed = Boolean(savedDashPrefs.queueCollapsed), expandedIds = new Set(), selectedQueueIdx = 0;
  let lastDashboardData = null, searchTimer = null, pulseAbort = null, deliverLock = false;

  async function deliverOrderDirect(osObj, reloadFn, btn = null) {
    if (!osObj || deliverLock) return;
    if (Number(osObj.saldo_devedor) > 0.009) {
      deliverLock = true;
      setTimeout(() => { deliverLock = false; }, 600);
      global.CTI_MODAL_OS_DETAIL.openSettlementModal(osObj, reloadFn);
      return;
    }
    deliverLock = true;
    if (btn) btn.disabled = true;
    try {
      await global.CTI_API.post(`/api/os/${osObj.id}/status`, { status: 'ENTREGUE' });
      global.CTI_UI.Toast.show(`${osObj.codigo_os} entregue.`, 'ok');
      reloadFn();
    } catch (err) {
      global.CTI_UI.Toast.show(err.message, 'danger');
      if (btn) btn.disabled = false;
    } finally {
      deliverLock = false;
    }
  }

  const formatMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`);
  const formatPct = (v) => `${Number(v || 0).toFixed(1).replace('.', ',')}%`;
  const formatDateBr = (iso) => (global.CTI_FMT ? global.CTI_FMT.formatDateBr(iso) : (iso || ''));

  function renderExecutiveSection(exec, isMobile) {
    const { escapeHtml } = global.CTI_UI;
    if (!exec) return '';

    const liq = exec.liquidez_15d || {};
    const semClass = liq.semaforo === 'RISCO' ? 'badge-danger' : (liq.semaforo === 'APERTO' ? 'badge-warn' : 'badge-ok');
    const semLabel = SEMAFORO_LABELS[liq.semaforo] || 'Confortável';

    if (isMobile) {
      return `
        <section class="card card-pad auth-form">
          <div class="list-card-top">
            <strong>Resumo Rápido Gestão</strong>
            <span class="badge ${semClass}">Liquidez 15d: ${escapeHtml(semLabel)}</span>
          </div>
          <div class="list-card-top">
            <span>Faturamento Hoje</span>
            <strong class="mono">${formatMoney(exec.faturamento_hoje?.receita_bruta)}</strong>
          </div>
          <p class="form-hint">Gráficos e simuladores completos disponíveis no Tablet ou PC.</p>
        </section>
      `;
    }

    const hoje = exec.faturamento_hoje || {};
    const term = exec.termometro_mes || {};
    const al = exec.alertas || {};
    const rup = al.ruptura_estoque || {};
    const ret = al.retrabalhos_mes || {};
    const wpp = al.oportunidades_whatsapp || {};
    const hojeBar = Math.max(0, Math.min(100, Number(hoje.progresso_pct || 0)));

    return `
      <section class="dash-cockpit-grid">
        <article class="card card-pad auth-form">
          <div class="list-card-top">
            <div>
              <p class="eyebrow">Termômetro Mensal (${escapeHtml(term.periodo_label || '')})</p>
              <strong>Faturamento & Ponto de Equilíbrio</strong>
            </div>
            <span class="badge ${term.break_even_atingido ? 'badge-ok' : 'badge-warn'}">
              ${term.break_even_atingido ? 'Equilíbrio Atingido' : `Equilíbrio: ${formatMoney(term.ponto_equilibrio)}`}
            </span>
          </div>
          ${global.CTI_DASH_SVG.renderGoalGaugeSvg({
            atual: term.faturamento_mes,
            meta: term.meta_mes,
            pct: term.progresso_pct,
            label: 'Meta Mensal'
          })}
          <div class="auth-form" style="gap:4px;">
            <div class="list-card-top">
              <span class="form-hint">Hoje vs Meta Diária (${formatPct(hoje.progresso_pct)})</span>
              <strong class="mono">${formatMoney(hoje.receita_bruta)} / ${formatMoney(hoje.meta_diaria)}</strong>
            </div>
            <div class="heatmap-bar-track"><div class="heatmap-bar-fill" style="width:${hojeBar.toFixed(1)}%;"></div></div>
          </div>
          <div class="list-card-top">
            <span class="form-hint">Lucro Real Mês: <strong class="mono">${formatMoney(term.lucro_liquido_real)} (${formatPct(term.margem_liquida_pct)})</strong></span>
            <button type="button" class="btn btn-sm" data-dash-nav="bi" data-dash-tab="metas">Abrir Planejamento BI</button>
          </div>
        </article>

        <article class="card card-pad auth-form">
          <div class="list-card-top">
            <div>
              <p class="eyebrow">Saúde Financeira</p>
              <strong>Liquidez 15 Dias & Mix de Pagamentos</strong>
            </div>
            <span class="badge ${semClass}">${escapeHtml(semLabel)}</span>
          </div>
          <div class="dash-liq-summary">
            <div><span class="form-hint">Caixa Atual</span><strong class="mono">${formatMoney(liq.caixa_liquido_atual)}</strong></div>
            <div><span class="form-hint">A Receber OS</span><strong class="mono">${formatMoney(liq.a_receber_os)}</strong></div>
            <div><span class="form-hint">Contas 15d</span><strong class="mono">${formatMoney(liq.contas_15d)}</strong></div>
            <div><span class="form-hint">Projetado 15d</span><strong class="mono">${formatMoney(liq.saldo_projetado)}</strong></div>
          </div>
          ${global.CTI_DASH_SVG.renderDonutSvg(exec.mix_pagamentos || [], {
            centerLabel: 'Taxas Mês',
            centerValue: formatMoney(exec.total_taxas_mes || 0),
            valueKey: 'valor_bruto',
            emptyMsg: 'Sem recebimentos registrados neste mês ainda.'
          })}
        </article>
      </section>

      <section class="dash-alerts-grid">
        <article class="card card-pad auth-form dash-alert-card">
          <div class="list-card-top">
            <span class="eyebrow">Ruptura de Estoque</span>
            <span class="badge ${rup.criticos > 0 ? 'badge-danger' : (rup.atencao > 0 ? 'badge-warn' : 'badge-ok')}">${rup.criticos || 0} crítico(s)</span>
          </div>
          <p class="form-hint">${rup.atencao || 0} item(ns) em atenção. ${(rup.top_itens || []).length ? `Prioridade: ${escapeHtml(rup.top_itens.join(', '))}.` : 'Estoque equilibrado.'}</p>
          <button type="button" class="btn btn-sm" data-dash-nav="catalogo" data-dash-tab="estoque">Abrir Estoque</button>
        </article>

        <article class="card card-pad auth-form dash-alert-card">
          <div class="list-card-top">
            <span class="eyebrow">Qualidade & Garantias</span>
            <span class="badge ${ret.qtd > 0 ? 'badge-warn' : 'badge-ok'}">${ret.qtd || 0} retrabalho(s)</span>
          </div>
          <p class="form-hint">Custo de não-qualidade no mês: <strong class="mono">${formatMoney(ret.custo_nao_qualidade)}</strong>.</p>
          <button type="button" class="btn btn-sm" data-dash-nav="bi" data-dash-tab="ops">Ver Raio-X no BI</button>
        </article>

        <article class="card card-pad auth-form dash-alert-card">
          <div class="list-card-top">
            <span class="eyebrow">Oportunidades WhatsApp</span>
            <span class="badge ${wpp.total > 0 ? 'badge-accent' : 'badge-ok'}">${wpp.total || 0} contato(s)</span>
          </div>
          <p class="form-hint">${wpp.prontos_sem_aviso || 0} pronto(s) sem aviso e ${wpp.campanhas_pendentes || 0} campanhas CRM.</p>
          <button type="button" class="btn btn-sm" data-dash-nav="whatsapp">Abrir Fila WhatsApp</button>
        </article>
      </section>
    `;
  }

  function buildQueueHtml(queue) {
    if (global.CTI_QUEUE_ACCORDION) {
      const selectedId = queue[selectedQueueIdx]?.id || null;
      return global.CTI_QUEUE_ACCORDION.renderQueueRowsHtml(queue, {
        expandedIds,
        selectedId,
        hasFilter: Boolean(queueFilter.trim()),
        formatMoney
      });
    }
    return '';
  }

  function renderHtml(data) {
    const { escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const { state } = global.CTI_STATE;
    const isGestao = state.activeMode === 'GESTAO';
    const isMobile = global.innerWidth < 768;
    const op = data.operational || {};
    const k = op.kpis || {};
    const queue = op.attention_queue || [];
    const qMeta = op.queue_meta || { page: queuePage, pageSize: queuePageSize, total: queue.length, hidden_today_count: 0, show_hidden: showHiddenToday };
    const emExecucao = Number(k.em_bancada || 0) + Number(k.aguardando_peca || 0);
    const hiddenCount = Number(qMeta.hidden_today_count || 0);
    const paginationHtml = (!queueCollapsed && global.CTI_PAGINATION && Number(qMeta.total || 0) > 0)
      ? `<div style="margin-top:8px;">${global.CTI_PAGINATION.renderHtml({ page: qMeta.page, pageSize: qMeta.pageSize, total: qMeta.total })}</div>`
      : '';

    const subTabsHtml = isGestao
      ? `
        <nav class="dash-subtabs" aria-label="Visões do atendimento">
          <button type="button" class="settings-hub-tab ${activeDashTab === 'fila' ? 'is-active' : ''}" data-dash-subtab="fila">Fila do Dia</button>
          <button type="button" class="settings-hub-tab ${activeDashTab === 'fechamento' ? 'is-active' : ''}" data-dash-subtab="fechamento">Fechamento & Resumo</button>
        </nav>
      `
      : '';

    return `
      ${subTabsHtml}
      <section class="dash-kpi-grid">
        <button type="button" class="card kpi-card dash-kpi-btn" data-dash-nav="bancada" data-dash-tab="ativa" data-dash-filter="FILA">
          <span class="eyebrow">Na Fila</span>
          <strong class="kpi-value mono">${k.na_fila || 0}</strong>
          <span class="kpi-foot">Aguardando iniciar na bancada</span>
        </button>
        <button type="button" class="card kpi-card dash-kpi-btn" data-dash-nav="bancada" data-dash-tab="ativa" data-dash-filter="PRODUCAO">
          <span class="eyebrow">Em Produção</span>
          <strong class="kpi-value mono">${emExecucao}</strong>
          <span class="kpi-foot">${emExecucao} ordem(ns) em bancada</span>
        </button>
        <button type="button" class="card kpi-card dash-kpi-btn" data-dash-nav="bancada" data-dash-tab="ativa" data-dash-filter="PRONTO">
          <span class="eyebrow">Prontos p/ Retirada</span>
          <strong class="kpi-value mono">${k.prontos_retirada || 0}</strong>
          <span class="kpi-foot">${k.prontos_sem_aviso_wpp || 0} sem aviso no WhatsApp</span>
        </button>
        <button type="button" class="card kpi-card dash-kpi-btn" data-dash-nav="bancada" data-dash-tab="historico" data-dash-preset="today">
          <span class="eyebrow">Entregas Hoje</span>
          <strong class="kpi-value mono">${k.entregas_hoje || 0}</strong>
          <span class="kpi-foot">Finalizados em ${escapeHtml(formatDateBr(op.data_referencia) || '')}</span>
        </button>
      </section>

      <section class="card card-pad auth-form">
        <div class="dash-queue-header">
          <div style="display:flex; align-items:center; gap:10px; min-width:0;">
            <button type="button" class="btn btn-sm btn-ghost" id="dash-toggle-queue-panel" title="${queueCollapsed ? 'Expandir Fila de Atenção' : 'Recolher Fila de Atenção'}" aria-expanded="${queueCollapsed ? 'false' : 'true'}">${queueCollapsed ? '▸' : '▾'}</button>
            <div>
              <strong>Fila de Atenção & Retirada</strong>
              <p class="form-hint">Clique em uma ordem para expandir detalhes e ações.</p>
            </div>
          </div>
          <div class="dash-queue-tools" style="flex-wrap:wrap;">
            ${!queueCollapsed ? `<input id="dash-queue-filter" class="form-control dash-queue-filter" type="search" placeholder="Filtrar fila... (/)" value="${escapeHtml(queueFilter)}" />` : ''}
            ${hiddenCount > 0 ? `<button type="button" class="btn btn-sm ${showHiddenToday ? 'btn-accent' : ''}" id="dash-toggle-hidden" title="Mostrar ou ocultar ordens dispensadas hoje">${showHiddenToday ? `Mostrando ocultas (${hiddenCount})` : `Ver ocultas (${hiddenCount})`}</button>` : ''}
            ${showHiddenToday && hiddenCount > 0 ? `<button type="button" class="btn btn-sm" id="dash-unhide-all">Restaurar todas</button>` : ''}
            <span class="badge mono">${qMeta.total} na fila</span>
            <button type="button" class="btn btn-accent btn-sm" id="dash-btn-nova-os"><span class="icon">${icon('plus')}</span><span>Nova OS</span><span class="kbd">F4</span></button>
          </div>
        </div>
        ${queueCollapsed ? '' : `<div id="dash-queue-mount">${buildQueueHtml(queue)}</div>${paginationHtml}`}
      </section>

      ${isGestao ? renderExecutiveSection(data.executive, isMobile) : ''}
    `;
  }

  function bindDashboardRoot(rootEl, getContext) {
    if (rootEl.dataset.dashBound === '1') return;
    rootEl.dataset.dashBound = '1';

    if (global.CTI_PAGINATION) {
      global.CTI_PAGINATION.bind(rootEl, {
        onPageChange: (p) => { queuePage = p; selectedQueueIdx = 0; getContext().reloadSilent(); },
        onPageSizeChange: (sz) => { queuePageSize = sz; queuePage = 1; selectedQueueIdx = 0; getContext().reloadSilent(); }
      });
    }

    rootEl.addEventListener('input', (ev) => {
      if (ev.target && ev.target.id === 'dash-queue-filter') {
        queueFilter = ev.target.value;
        queuePage = 1;
        selectedQueueIdx = 0;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => getContext().reloadSilent(), 180);
      }
    });

    rootEl.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || !ev.target || ev.target.id !== 'dash-queue-filter') return;
      const queue = lastDashboardData?.operational?.attention_queue || [];
      const q = ev.target.value.trim().toLowerCase();
      const exact = q ? queue.find((o) => String(o.codigo_os || '').toLowerCase() === q) : null;
      const pick = exact || (queue.length === 1 ? queue[0] : null);
      if (!pick) return;
      ev.preventDefault();
      if (expandedIds.has(pick.id)) {
        global.CTI_MODAL_OS_DETAIL.open(pick.id, { onUpdated: getContext().reloadSilent });
      } else {
        expandedIds.add(pick.id);
        const mount = rootEl.querySelector('#dash-queue-mount');
        if (mount && global.CTI_DOM) global.CTI_DOM.morphHtml(mount, buildQueueHtml(queue));
      }
    });

    rootEl.addEventListener('click', async (ev) => {
      const { container, ctx, reloadSilent } = getContext();
      const { Toast } = global.CTI_UI;
      const queue = lastDashboardData?.operational?.attention_queue || [];

      const subTabBtn = ev.target.closest('[data-dash-subtab]');
      if (subTabBtn) {
        const nextSub = subTabBtn.getAttribute('data-dash-subtab') || 'fila';
        if (nextSub !== activeDashTab) {
          activeDashTab = nextSub;
          global.CTI_SHELL_HELPERS?.saveLocalUiPrefs?.({ activeDashTab });
          renderDashboardView(container, ctx);
        }
        return;
      }

      if (ev.target.closest('#dash-toggle-queue-panel')) {
        queueCollapsed = !queueCollapsed;
        global.CTI_SHELL_HELPERS?.saveLocalUiPrefs?.({ queueCollapsed });
        if (lastDashboardData && global.CTI_DOM) global.CTI_DOM.morphHtml(rootEl, renderHtml(lastDashboardData, ctx));
        return;
      }

      if (ev.target.closest('#dash-toggle-hidden')) {
        showHiddenToday = !showHiddenToday;
        queuePage = 1;
        selectedQueueIdx = 0;
        reloadSilent();
        return;
      }

      if (ev.target.closest('#dash-unhide-all')) {
        try {
          await global.CTI_API.post('/api/dashboard/queue/unhide-all', {});
          showHiddenToday = false;
          queuePage = 1;
          Toast.show('Ordens ocultadas hoje foram restauradas na fila.', 'ok');
          reloadSilent();
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
        return;
      }

      if (ev.target.closest('#dash-clear-filter')) {
        queueFilter = '';
        queuePage = 1;
        const inp = rootEl.querySelector('#dash-queue-filter');
        if (inp) inp.value = '';
        reloadSilent();
        return;
      }

      const hideBtn = ev.target.closest('[data-dash-hide]');
      if (hideBtn) {
        ev.stopPropagation();
        const osId = Number(hideBtn.getAttribute('data-dash-hide'));
        hideBtn.disabled = true;
        try {
          await global.CTI_API.post(`/api/dashboard/queue/${osId}/hide-today`, {});
          expandedIds.delete(osId);
          Toast.show('Ocultada da fila hoje (reaparece amanhã ou ao mudar de status).', 'info', 3400);
          reloadSilent();
        } catch (err) {
          Toast.show(err.message, 'danger');
          hideBtn.disabled = false;
        }
        return;
      }

      const unhideBtn = ev.target.closest('[data-dash-unhide]');
      if (unhideBtn) {
        ev.stopPropagation();
        const osId = Number(unhideBtn.getAttribute('data-dash-unhide'));
        unhideBtn.disabled = true;
        try {
          await global.CTI_API.post(`/api/dashboard/queue/${osId}/unhide`, {});
          Toast.show('Ordem restaurada na fila.', 'ok', 2400);
          reloadSilent();
        } catch (err) {
          Toast.show(err.message, 'danger');
          unhideBtn.disabled = false;
        }
        return;
      }

      const toggleRowBtn = ev.target.closest('[data-dash-toggle-row]');
      if (toggleRowBtn) {
        const osId = Number(toggleRowBtn.getAttribute('data-dash-toggle-row'));
        const idx = queue.findIndex((x) => x.id === osId);
        if (idx >= 0) selectedQueueIdx = idx;
        if (expandedIds.has(osId)) expandedIds.delete(osId);
        else expandedIds.add(osId);
        const mount = rootEl.querySelector('#dash-queue-mount');
        if (mount && global.CTI_DOM) global.CTI_DOM.morphHtml(mount, buildQueueHtml(queue));
        return;
      }

      const wppImgBtn = ev.target.closest('[data-dash-wpp-img]');
      if (wppImgBtn) {
        ev.stopPropagation();
        const osId = Number(wppImgBtn.getAttribute('data-dash-wpp-img'));
        const osObj = queue.find((x) => x.id === osId);
        global.CTI_RECEIPT_IMAGE?.openReceiptShareModal(osId, { order: osObj || null });
        return;
      }

      if (ev.target.closest('#dash-btn-nova-os')) {
        global.CTI_MODAL_CHECKIN.open({ onCreated: reloadSilent });
        return;
      }

      const navBtn = ev.target.closest('[data-dash-nav]');
      if (navBtn) {
        const targetRoute = navBtn.getAttribute('data-dash-nav');
        const targetTab = navBtn.getAttribute('data-dash-tab');
        const targetFilter = navBtn.getAttribute('data-dash-filter') || '';
        const targetPreset = navBtn.getAttribute('data-dash-preset') || '';
        if ((targetTab || targetFilter || targetPreset) && global.CTI_STATE?.state) {
          global.CTI_STATE.state.navTabTarget = { route: targetRoute, tab: targetTab, filter: targetFilter, preset: targetPreset };
        }
        ctx.navigate(targetRoute);
        return;
      }

      const printBtn = ev.target.closest('[data-dash-print]');
      if (printBtn) {
        ev.stopPropagation();
        global.CTI_PRINTER.printOrderById(Number(printBtn.getAttribute('data-dash-print')));
        return;
      }

      const wppBtn = ev.target.closest('[data-dash-wpp]');
      if (wppBtn) {
        ev.stopPropagation();
        const osId = Number(wppBtn.getAttribute('data-dash-wpp'));
        const osObj = queue.find((x) => x.id === osId);
        if (!osObj) return;
        wppBtn.disabled = true;
        try {
          const res = await global.CTI_API.post('/api/whatsapp/send', {
            os_id: osObj.id,
            cliente_id: osObj.cliente_id,
            gatilho: 'AO_MARCAR_PRONTO'
          });
          if ((res.dispatched_via === 'WHATSAPP_WEB' || res.dispatched_via === 'WEB_FALLBACK') && res.wa_url) {
            window.open(res.wa_url, '_blank', 'noopener');
            Toast.show('Mensagem pronta e WhatsApp Web aberto.', 'ok');
          } else {
            Toast.show(`Aviso enviado via ${res.dispatched_via || 'WhatsApp'}.`, 'ok');
          }
          reloadSilent();
        } catch (err) {
          Toast.show(err.message, 'danger');
          wppBtn.disabled = false;
        }
        return;
      }

      const deliverBtn = ev.target.closest('[data-dash-deliver]');
      if (deliverBtn) {
        ev.stopPropagation();
        const osObj = queue.find((x) => x.id === Number(deliverBtn.getAttribute('data-dash-deliver')));
        await deliverOrderDirect(osObj, reloadSilent, deliverBtn);
        return;
      }

      const row = ev.target.closest('[data-open-os]');
      if (row) {
        const osId = Number(row.getAttribute('data-open-os'));
        global.CTI_MODAL_OS_DETAIL.open(osId, { onUpdated: reloadSilent });
      }
    });
  }

  async function renderDashboardView(container, ctx) {
    const { escapeHtml, Toast } = global.CTI_UI;
    const { state } = global.CTI_STATE;
    const isGestao = state.activeMode === 'GESTAO';
    if (!isGestao) activeDashTab = 'fila';

    if (isGestao && activeDashTab === 'fechamento') {
      if (ctx.silent && container.querySelector('#dash-closing-slot')) return;
      container.innerHTML = `
        <div id="dash-root" class="auth-form" style="gap:16px;">
          <nav class="dash-subtabs" aria-label="Visões do atendimento">
            <button type="button" class="settings-hub-tab" data-dash-subtab="fila">Fila do Dia</button>
            <button type="button" class="settings-hub-tab is-active" data-dash-subtab="fechamento">Fechamento & Resumo</button>
          </nav>
          <div id="dash-closing-slot"></div>
        </div>
      `;
      const dashRoot = container.querySelector('#dash-root');
      dashRoot._dashCtx = { container, ctx, reloadSilent: () => renderDashboardView(container, { ...ctx, silent: true }) };
      bindDashboardRoot(dashRoot, () => dashRoot._dashCtx);
      const slot = container.querySelector('#dash-closing-slot');
      if (global.CTI_VIEW_CLOSING_SUMMARY) {
        return global.CTI_VIEW_CLOSING_SUMMARY.renderClosingSummary(slot);
      }
      slot.innerHTML = '<div class="card card-pad"><p class="form-error">Módulo de fechamento indisponível.</p></div>';
      return;
    }

    const dom = state.domainFilter && state.domainFilter !== 'ALL' ? state.domainFilter : 'ALL';
    const existingRoot = container.querySelector('#dash-root');

    if (!ctx.silent && !existingRoot) {
      container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando atendimento e pulso da oficina...');
    }

    try {
      if (pulseAbort) pulseAbort.abort();
      pulseAbort = new AbortController();
      const qs = new URLSearchParams({
        dominio: dom,
        page: String(queuePage),
        pageSize: String(queuePageSize),
        showHidden: showHiddenToday ? '1' : '0'
      });
      if (queueFilter.trim()) qs.set('search', queueFilter.trim());
      const data = await global.CTI_API.get(`/api/dashboard/pulse?${qs.toString()}`, { signal: pulseAbort.signal });
      lastDashboardData = data;
      const qLen = (data?.operational?.attention_queue || []).length;
      if (data?.operational?.queue_meta?.page) queuePage = Number(data.operational.queue_meta.page);
      if (selectedQueueIdx >= qLen) selectedQueueIdx = Math.max(0, qLen - 1);

      let dashRoot = container.querySelector('#dash-root');
      if (!dashRoot) {
        container.innerHTML = `<div id="dash-root" class="auth-form" style="gap:18px;"></div>`;
        dashRoot = container.querySelector('#dash-root');
      }
      const ctxRef = {
        container,
        ctx,
        reloadSilent: () => renderDashboardView(container, { ...ctx, silent: true })
      };
      dashRoot._dashCtx = ctxRef;
      bindDashboardRoot(dashRoot, () => dashRoot._dashCtx);

      const html = renderHtml(data, ctx);
      if (global.CTI_DOM) global.CTI_DOM.morphHtml(dashRoot, html, { scrollContainer: global });
      else dashRoot.innerHTML = html;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      Toast.show(err.message, 'danger');
      if (!existingRoot) {
        container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
      }
    }
  }

  function handleDashboardHotkey(key, ev) {
    const queue = lastDashboardData?.operational?.attention_queue || [];
    const k = key.toLowerCase();
    const dashRoot = document.getElementById('dash-root');
    if (!dashRoot || queueCollapsed || activeDashTab !== 'fila') return false;
    const meta = lastDashboardData?.operational?.queue_meta || {};
    const totalPages = Math.max(1, Math.ceil(Number(meta.total || 0) / Math.max(1, Number(meta.pageSize || 10))));
    if (k === '[' && queuePage > 1) { queuePage -= 1; selectedQueueIdx = 0; dashRoot._dashCtx?.reloadSilent?.(); return true; }
    if (k === ']' && queuePage < totalPages) { queuePage += 1; selectedQueueIdx = 0; dashRoot._dashCtx?.reloadSilent?.(); return true; }
    if (queue.length === 0) return false;
    const cur = queue[selectedQueueIdx] || queue[0];
    if (k === 'j' || k === 'arrowdown') {
      selectedQueueIdx = (selectedQueueIdx + 1) % queue.length;
      const mount = dashRoot.querySelector('#dash-queue-mount');
      if (mount && global.CTI_DOM) global.CTI_DOM.morphHtml(mount, buildQueueHtml(queue));
      mount?.querySelector('.dash-acc-row.is-selected')?.scrollIntoView?.({ block: 'nearest' });
      return true;
    }
    if (k === 'k' || k === 'arrowup') {
      selectedQueueIdx = (selectedQueueIdx - 1 + queue.length) % queue.length;
      const mount = dashRoot.querySelector('#dash-queue-mount');
      if (mount && global.CTI_DOM) global.CTI_DOM.morphHtml(mount, buildQueueHtml(queue));
      mount?.querySelector('.dash-acc-row.is-selected')?.scrollIntoView?.({ block: 'nearest' });
      return true;
    }
    if ((k === ' ' || k === 'enter') && !ev.shiftKey) {
      if (expandedIds.has(cur.id)) expandedIds.delete(cur.id);
      else expandedIds.add(cur.id);
      const mount = dashRoot.querySelector('#dash-queue-mount');
      if (mount && global.CTI_DOM) global.CTI_DOM.morphHtml(mount, buildQueueHtml(queue));
      return true;
    }
    if (k === 'enter' && ev.shiftKey) {
      global.CTI_MODAL_OS_DETAIL.open(cur.id, { onUpdated: () => dashRoot._dashCtx?.reloadSilent?.() });
      return true;
    }
    if (k === 'p') { global.CTI_PRINTER.printOrderById(cur.id); return true; }
    if (k === 'w') { global.CTI_RECEIPT_IMAGE?.openReceiptShareModal(cur.id, { order: cur }); return true; }
    if (k === 'h' && !cur.oculta_hoje) {
      global.CTI_API.post(`/api/dashboard/queue/${cur.id}/hide-today`, {}).then(() => {
        expandedIds.delete(cur.id);
        global.CTI_UI.Toast.show('Ocultada da fila hoje.', 'info', 2800);
        dashRoot._dashCtx?.reloadSilent?.();
      }).catch((err) => global.CTI_UI.Toast.show(err.message, 'danger'));
      return true;
    }
    if (k === 'e' && cur.status === 'PRONTO') {
      deliverOrderDirect(cur, () => dashRoot._dashCtx?.reloadSilent?.());
      return true;
    }
    return false;
  }

  global.CTI_VIEW_DASHBOARD = {
    renderDashboardView,
    handleDashboardHotkey,
    getLatestQueueOrderId: () => lastDashboardData?.operational?.ultima_os_id || lastDashboardData?.operational?.attention_queue?.[0]?.id || null
  };
})(window);
