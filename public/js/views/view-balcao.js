(function attachBalcaoViews(global) {
  'use strict';

  let benchViewMode = 'kanban', benchScope = 'ativa', benchSearch = '', benchKpiFilter = '', pulseKpis = null;
  let focusWorkbench = false, selectedIdx = 0, latestOrders = [], totalOrders = 0;
  let histPage = 1, histPageSize = 20, activePage = 1, activePageSize = 20, histDateFrom = '', histDateTo = '';
  let histSort = 'recentes', histPreset = 'all', searchAbort = null, draggingId = null;

  const STAGE_LABEL = { FILA: 'Na Fila', BANCADA: 'Em Produção', AGUARDANDO_PECA: 'Em Produção', PRONTO: 'Pronto Retirada', ENTREGUE: 'Entregue', CANCELADA: 'Cancelada' };
  const DOMAIN_LABEL = { OPTICA: 'Óptica', CUTELARIA: 'Cutelaria' };
  const NEXT_STATUS = { FILA: 'BANCADA', BANCADA: 'PRONTO', AGUARDANDO_PECA: 'BANCADA' };
  const KANBAN_COLS = ['FILA', 'BANCADA', 'PRONTO', 'ENTREGUE'];

  function formatMoney(v) { return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`; }
  function formatDateBr(iso) { return global.CTI_FMT ? global.CTI_FMT.formatDateBr(iso) : (iso || '-'); }
  function formatShortAge(os) {
    let d = os.dias_em_aberto;
    if (d === undefined || d === null) {
      const ts = Date.parse(String(os.criado_em || '').replace(' ', 'T'));
      d = Number.isFinite(ts) ? Math.floor((Date.now() - ts) / 86400000) : 0;
    }
    d = Math.max(0, Number(d || 0));
    return d === 0 ? 'Hoje' : `${d}d`;
  }
  function getVisibleOrders() {
    const base = (benchScope === 'ativa' && benchKpiFilter && global.CTI_BENCH_KPI)
      ? global.CTI_BENCH_KPI.filterOrders(latestOrders, benchKpiFilter)
      : latestOrders;
    if (benchScope === 'ativa' && benchViewMode === 'kanban' && !focusWorkbench) {
      return KANBAN_COLS.flatMap((col) => base.filter((o) => o.status === col));
    }
    return base;
  }

  function renderFinancialTag(os) {
    if (Number(os.saldo_devedor) > 0.009) {
      return `<span class="mono dash-balance-due" title="Saldo pendente">Falta ${formatMoney(os.saldo_devedor)}</span>`;
    }
    if (os.eh_cortesia === 1) return '<span class="badge">Cortesia</span>';
    if (os.eh_garantia === 1) return '<span class="badge badge-warn">Garantia</span>';
    return `<span class="mono form-hint" title="Valor total quitado">Quitada (${formatMoney(os.valor_total)})</span>`;
  }

  function renderCardPriorityBadge(os, escapeHtml) {
    if (os.eh_garantia) return '<span class="badge badge-danger">Garantia</span>';
    if (os.prioridade_sla === 'URGENTE') return '<span class="badge badge-danger">Urgente</span>';
    if (os.localizador_fisico) return `<span class="badge">${escapeHtml(os.localizador_fisico)}</span>`;
    if (os.prioridade_sla === 'AGENDADO') return '<span class="badge badge-warn">Agendado</span>';
    return '';
  }

  function renderGestaoCardMeta(os, isGestao, escapeHtml) {
    if (!isGestao) return '';
    const parts = [`Aberta em ${formatDateBr(os.criado_em)}`];
    if (Number(os.total_fotos || 0) > 0) parts.push(`${os.total_fotos} foto(s)`);
    if (Number(os.saldo_devedor) > 0.009 && Number(os.valor_total) > 0) parts.push(`Total ${formatMoney(os.valor_total)}`);
    return `<div class="os-card-meta-gestao mono">${escapeHtml(parts.join(' | '))}</div>`;
  }

  function getBalcaoNavItems() {
    return [
      { id: 'atendimento', label: 'Atendimento', icon: 'clipboard', shortcut: '' },
      { id: 'bancada', label: 'Bancada', icon: 'wrench', shortcut: '' },
      { id: 'clientes', label: 'Clientes', icon: 'users', shortcut: '' },
      { id: 'caixa', label: 'Caixa / PDV', icon: 'wallet', shortcut: 'F2' },
      { id: 'whatsapp', label: 'WhatsApp', icon: 'send', shortcut: 'F3' }
    ];
  }

  function scheduleStatusWithUndo(osObj, targetStatus, rerender, extraPayload = {}) {
    const { UndoManager, Toast } = global.CTI_UI;
    const prevStatus = osObj.status;
    osObj.status = targetStatus;
    rerender(false);

    UndoManager.schedule({
      label: `${osObj.codigo_os} -> ${STAGE_LABEL[targetStatus]}`,
      durationMs: 5000,
      onUndo: () => {
        osObj.status = prevStatus;
        rerender(false);
      },
      onCommit: async () => {
        try {
          const res = await global.CTI_API.post(`/api/os/${osObj.id}/status`, { status: targetStatus, ...extraPayload });
          if (res.stockAlerts && res.stockAlerts.length > 0) {
            Toast.show(`Alerta de Estoque: ${res.stockAlerts.map((a) => `${a.nome} (${a.estoque_atual})`).join(', ')}`, 'danger', 4600);
          }
          rerender(true);
        } catch (err) {
          Toast.show(err.message, 'danger');
          osObj.status = prevStatus;
          rerender(false);
        }
      }
    });
  }

  function renderOrderActionButtons(os) {
    const hasSaldo = Number(os.saldo_devedor) > 0.009;
    if (os.status === 'PRONTO') {
      const lbl = hasSaldo ? 'Quitar e Entregar' : 'Entregar';
      const wppBtn = !os.ja_avisado_wpp ? `<button type="button" class="btn btn-sm" data-os-wpp="${os.id}">Avisar</button>` : '';
      return `${wppBtn}<button type="button" class="btn btn-sm btn-accent" data-os-deliver="${os.id}">${lbl}</button>`;
    }
    const payBtn = hasSaldo && (os.status === 'FILA' || os.status === 'BANCADA') ? `<button type="button" class="btn btn-sm" data-os-pay="${os.id}">Pagar</button>` : '';
    if (os.status === 'BANCADA') return `${payBtn}<button type="button" class="btn btn-sm btn-accent" data-os-adv="${os.id}" data-next="PRONTO">Pronto</button>`;
    const next = NEXT_STATUS[os.status];
    if (!next) return '';
    return `${payBtn}<button type="button" class="btn btn-sm btn-accent" data-os-adv="${os.id}" data-next="${next}">${os.status === 'AGUARDANDO_PECA' ? 'Retomar' : 'Produzir'}</button>`;
  }

  function applyHistPreset(preset) {
    histPreset = preset;
    const now = new Date();
    const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const today = fmt(now);
    if (preset === 'today') { histDateFrom = today; histDateTo = today; }
    else if (preset === '7d') { const d7 = new Date(now); d7.setDate(now.getDate() - 6); histDateFrom = fmt(d7); histDateTo = today; }
    else if (preset === 'month') { histDateFrom = `${today.slice(0, 8)}01`; histDateTo = today; }
    else { histDateFrom = ''; histDateTo = ''; }
    histPage = 1;
  }

  async function fetchBenchOrders() {
    if (searchAbort) searchAbort.abort();
    searchAbort = new AbortController();
    const qs = new URLSearchParams({ scope: benchScope });
    if (benchScope === 'historico') {
      qs.set('page', String(histPage)); qs.set('pageSize', String(histPageSize)); qs.set('sort', histSort);
      if (histDateFrom) qs.set('date_from', histDateFrom);
      if (histDateTo) qs.set('date_to', histDateTo);
    } else qs.set('limit', '120');
    if (benchSearch) qs.set('search', benchSearch);
    const f = global.CTI_STATE.state.domainFilter;
    if (f && f !== 'ALL') qs.set('dominio', f);
    const domPulse = f && f !== 'ALL' ? f : 'ALL';
    const wantPulse = benchScope === 'ativa' && !benchSearch;
    const [res, pulseRes] = await Promise.all([
      global.CTI_API.get(`/api/os?${qs.toString()}`, { signal: searchAbort.signal }),
      wantPulse ? global.CTI_API.get(`/api/dashboard/pulse?dominio=${encodeURIComponent(domPulse)}`, { signal: searchAbort.signal }).catch(() => null) : Promise.resolve(null)
    ]);
    latestOrders = res.orders || [];
    totalOrders = Number(res.total ?? latestOrders.length);
    if (pulseRes?.operational?.kpis) pulseKpis = pulseRes.operational.kpis;
    if (res.page) histPage = Number(res.page);
    if (selectedIdx >= latestOrders.length) selectedIdx = 0;
  }

  function buildBenchResultsHtml() {
    const { icon } = global.CTI_ICONS;
    const { escapeHtml } = global.CTI_UI;
    const isGestao = global.CTI_STATE.state.activeMode === 'GESTAO';
    const effectiveMode = (benchViewMode === 'kanban' && benchScope !== 'ativa') ? 'lista' : benchViewMode;
    const visibleOrders = getVisibleOrders();
    const cols = KANBAN_COLS;

    if (focusWorkbench && global.CTI_SURGICAL_MODE) {
      return global.CTI_SURGICAL_MODE.renderHtml({
        orders: latestOrders,
        selectedId: latestOrders[selectedIdx]?.id,
        scope: benchScope,
        stageLabels: STAGE_LABEL,
        domainLabels: DOMAIN_LABEL,
        renderFinancialTag,
        renderActions: renderOrderActionButtons,
        formatDateBr
      });
    }

    if (effectiveMode === 'kanban') {
      const selectedId = latestOrders[selectedIdx]?.id;
      return `
        <div class="kanban-grid">
          ${cols.map((col) => {
            const list = visibleOrders.filter((o) => o.status === col);
            return `
              <div class="card kanban-col" data-col-status="${col}">
                <div class="kanban-col-head">
                  <strong>${STAGE_LABEL[col]}</strong>
                  <span class="badge mono">${list.length}</span>
                </div>
                ${list.map((os) => {
                  const canDrag = os.status !== 'ENTREGUE' && os.status !== 'CANCELADA';
                  const urgentCls = os.prioridade_sla === 'URGENTE' ? 'is-urgent' : '';
                  const reworkCls = os.eh_garantia ? 'is-rework' : '';
                  return `
                    <article class="card os-card card-interactive ${os.id === selectedId ? 'is-selected' : ''} ${urgentCls} ${reworkCls}" data-card-id="${os.id}" draggable="${canDrag ? 'true' : 'false'}">
                      <div class="list-card-top">
                        <span class="mono"><strong>${escapeHtml(os.codigo_os)}</strong> <span class="form-hint" style="font-size:11px;">${formatShortAge(os)}</span></span>
                        ${renderCardPriorityBadge(os, escapeHtml)}
                      </div>
                      <div>
                        <strong>${escapeHtml(os.cliente_nome)}</strong>
                        <p class="form-hint">${escapeHtml((os.itens || []).map((i) => i.descricao).join(', '))}</p>
                        ${renderGestaoCardMeta(os, isGestao, escapeHtml)}
                      </div>
                      <div class="os-card-actions">
                        ${renderFinancialTag(os)}
                        <div class="module-actions">
                          <button type="button" class="btn btn-sm btn-ghost" data-os-print="${os.id}" title="Imprimir" aria-label="Imprimir ${escapeHtml(os.codigo_os)}"><span class="icon">${icon('printer')}</span></button>
                          <button type="button" class="btn btn-sm" data-os-open="${os.id}">Abrir</button>
                          ${renderOrderActionButtons(os)}
                        </div>
                      </div>
                    </article>
                  `;
                }).join('') || '<p class="form-hint">Vazio</p>'}
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    const histBarHtml = benchScope === 'historico' ? `
      <div class="card card-pad" style="margin-bottom:12px; display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; align-items:center;">
        <div class="chip-grid">
          ${[['all', 'Todo Período'], ['today', 'Hoje'], ['7d', '7 dias'], ['month', 'Este Mês']].map(([k, l]) => `<button type="button" class="chip-btn ${histPreset === k ? 'is-active' : ''}" data-hist-preset="${k}">${l}</button>`).join('')}
        </div>
        <div class="module-actions" style="gap:6px; flex-wrap:wrap;">
          <input id="hist-date-from" class="form-control mono" style="width:136px; min-height:32px;" type="date" title="Data inicial" value="${escapeHtml(histDateFrom)}" />
          <input id="hist-date-to" class="form-control mono" style="width:136px; min-height:32px;" type="date" title="Data final" value="${escapeHtml(histDateTo)}" />
          <select id="hist-sort" class="form-select" style="width:155px; min-height:32px; padding:4px 8px;">
            ${[['recentes', 'Mais recentes'], ['antigas', 'Mais antigas'], ['maior_valor', 'Maior valor'], ['menor_valor', 'Menor valor'], ['cliente_az', 'Cliente A-Z'], ['status', 'Status']].map(([v, l]) => `<option value="${v}" ${histSort === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>
      </div>
    ` : '';

    const isHist = benchScope === 'historico';
    const pgTotal = isHist ? totalOrders : visibleOrders.length;
    const pgSize = isHist ? histPageSize : activePageSize;
    const pgMax = Math.max(1, Math.ceil(pgTotal / Math.max(1, pgSize)));
    if (!isHist && activePage > pgMax) activePage = pgMax;
    const pgCur = isHist ? histPage : activePage;
    const pagedOrders = isHist ? visibleOrders : visibleOrders.slice((pgCur - 1) * pgSize, pgCur * pgSize);

    return `
      ${histBarHtml}
      <div class="card">
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Código</th><th>Cliente</th><th class="col-hide-compact">Serviços</th><th class="col-hide-compact">Entrada</th><th>Estágio</th><th>Financeiro</th><th>Ações</th></tr></thead>
            <tbody>
              ${pagedOrders.map((os) => `
                <tr class="row-clickable ${os.id === latestOrders[selectedIdx]?.id ? 'is-selected' : ''}" data-row-id="${os.id}" style="cursor:pointer;">
                  <td class="mono"><strong>${escapeHtml(os.codigo_os)}</strong></td>
                  <td>${escapeHtml(os.cliente_nome)}</td>
                  <td class="col-hide-compact">${escapeHtml((os.itens || []).map((i) => i.descricao).join(', '))}</td>
                  <td class="col-hide-compact mono">${escapeHtml(formatDateBr(os.criado_em))}</td>
                  <td><span class="badge badge-accent">${STAGE_LABEL[os.estagio_operacional] || os.status}</span></td>
                  <td>${renderFinancialTag(os)}</td>
                  <td><div class="module-actions"><button type="button" class="btn btn-sm" data-os-print="${os.id}">Imprimir</button><button type="button" class="btn btn-sm" data-os-open="${os.id}">Abrir</button>${renderOrderActionButtons(os)}</div></td>
                </tr>
              `).join('') || '<tr><td colspan="7" class="form-hint">Nenhuma OS encontrada.</td></tr>'}
            </tbody>
          </table>
        </div>
        <div class="list-cards-mobile card-pad">
          ${pagedOrders.map((os) => `
            <article class="card list-card card-interactive ${os.id === latestOrders[selectedIdx]?.id ? 'is-selected' : ''}" data-card-id="${os.id}">
              <div class="list-card-top"><strong class="mono">${escapeHtml(os.codigo_os)}</strong><span class="badge badge-accent">${STAGE_LABEL[os.estagio_operacional] || os.status}</span></div>
              <strong>${escapeHtml(os.cliente_nome)}</strong>
              <p class="form-hint">${escapeHtml((os.itens || []).map((i) => i.descricao).join(', '))}</p>
              <div class="list-card-top">${renderFinancialTag(os)}<span class="form-hint mono">${escapeHtml(formatDateBr(os.criado_em))}</span></div>
              <div class="list-card-actions"><button type="button" class="btn btn-sm" data-os-print="${os.id}">Imprimir</button><button type="button" class="btn btn-sm" data-os-open="${os.id}">Abrir</button>${renderOrderActionButtons(os)}</div>
            </article>
          `).join('') || '<div class="empty-state"><span>Nenhuma OS encontrada neste filtro.</span></div>'}
        </div>
        ${global.CTI_PAGINATION && pgTotal > 0 ? `<div class="card-pad" style="padding-top:0;">${global.CTI_PAGINATION.renderHtml({ page: pgCur, pageSize: pgSize, total: pgTotal })}</div>` : ''}
      </div>
    `;
  }

  function bindBenchRootEvents(benchRoot, getRerender) {
    if (benchRoot.dataset.benchBound === '1') return;
    benchRoot.dataset.benchBound = '1';
    const { Toast } = global.CTI_UI;
    let searchTimer = null;

    if (global.CTI_PAGINATION) {
      global.CTI_PAGINATION.bind(benchRoot, {
        onPageChange: (p) => { if (benchScope === 'historico') { histPage = p; getRerender()(true); } else { activePage = p; getRerender()(false); } },
        onPageSizeChange: (sz) => { if (benchScope === 'historico') { histPageSize = sz; histPage = 1; getRerender()(true); } else { activePageSize = sz; activePage = 1; getRerender()(false); } }
      });
    }

    benchRoot.addEventListener('change', (ev) => {
      const t = ev.target;
      if (!t) return;
      if (t.id === 'hist-date-from') { histDateFrom = t.value; histPreset = 'custom'; histPage = 1; getRerender()(true); }
      else if (t.id === 'hist-date-to') { histDateTo = t.value; histPreset = 'custom'; histPage = 1; getRerender()(true); }
      else if (t.id === 'hist-sort') { histSort = t.value; histPage = 1; getRerender()(true); }
    });

    benchRoot.addEventListener('input', (ev) => {
      if (!ev.target || ev.target.id !== 'bench-search-input') return;
      benchSearch = ev.target.value.trim();
      histPage = 1;
      activePage = 1;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(async () => {
        try {
          await fetchBenchOrders();
          const mountEl = benchRoot.querySelector('#bench-results-mount');
          if (mountEl && global.CTI_DOM) global.CTI_DOM.morphHtml(mountEl, buildBenchResultsHtml());
        } catch (err) {
          if (err.name !== 'AbortError') {
            const mountEl = benchRoot.querySelector('#bench-results-mount');
            if (mountEl) mountEl.innerHTML = `<div class="card card-pad"><p class="form-error">${global.CTI_UI.escapeHtml(err.message)}</p></div>`;
          }
        }
      }, 160);
    });

    benchRoot.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || !ev.target || ev.target.id !== 'bench-search-input') return;
      const q = ev.target.value.trim().toLowerCase();
      const vis = getVisibleOrders();
      const exact = q ? vis.find((o) => String(o.codigo_os || '').toLowerCase() === q) : null;
      const pick = exact || (vis.length === 1 ? vis[0] : null);
      if (pick) {
        ev.preventDefault();
        global.CTI_MODAL_OS_DETAIL.open(pick.id, { onUpdated: () => getRerender()(true) });
      }
    });

    benchRoot.addEventListener('click', (ev) => {
      const rerender = getRerender();

      if (global.CTI_SURGICAL_MODE?.handleClick(ev.target)) {
        selectedIdx = 0;
        rerender(false);
        return;
      }

      const pickSurg = ev.target.closest('[data-surgical-pick]');
      if (pickSurg) {
        const idx = latestOrders.findIndex((x) => x.id === Number(pickSurg.getAttribute('data-surgical-pick')));
        if (idx >= 0) { selectedIdx = idx; rerender(false); }
        return;
      }

      const presetBtn = ev.target.closest('[data-hist-preset]');
      if (presetBtn) { applyHistPreset(presetBtn.getAttribute('data-hist-preset')); rerender(true); return; }
      const modeBtn = ev.target.closest('[data-bench-mode]');
      if (modeBtn) { benchViewMode = modeBtn.getAttribute('data-bench-mode'); rerender(false); return; }
      const kpiAction = global.CTI_BENCH_KPI?.resolveKpiClick(ev.target, benchKpiFilter, benchScope);
      if (kpiAction) {
        benchScope = kpiAction.scope; benchKpiFilter = kpiAction.filter; activePage = 1;
        if (kpiAction.preset) applyHistPreset(kpiAction.preset);
        rerender(kpiAction.reload);
        return;
      }
      const scopeBtn = ev.target.closest('[data-scope]');
      if (scopeBtn) { benchScope = scopeBtn.getAttribute('data-scope'); benchKpiFilter = ''; histPage = 1; rerender(true); return; }
      if (ev.target.closest('[data-toggle-focus-bench]')) { focusWorkbench = !focusWorkbench; rerender(false); return; }

      if (ev.target.closest('[data-surgical-prev]') || ev.target.closest('[data-surgical-next]')) {
        const isPrev = Boolean(ev.target.closest('[data-surgical-prev]'));
        const list = (focusWorkbench && global.CTI_SURGICAL_MODE) ? global.CTI_SURGICAL_MODE.getFilteredOrders(latestOrders, benchScope) : latestOrders;
        if (list.length > 0) {
          const curPos = Math.max(0, list.findIndex((o) => o.id === latestOrders[selectedIdx]?.id));
          const nextObj = list[(curPos + (isPrev ? -1 : 1) + list.length) % list.length];
          const realIdx = latestOrders.findIndex((o) => o.id === nextObj.id);
          if (realIdx >= 0) { selectedIdx = realIdx; rerender(false); }
        }
        return;
      }

      if (ev.target.closest('#bench-btn-nova-os')) { global.CTI_MODAL_CHECKIN.open({ onCreated: () => rerender(true) }); return; }

    const wppBtn = ev.target.closest('[data-os-wpp]');
      if (wppBtn) {
        const id = Number(wppBtn.getAttribute('data-os-wpp'));
        global.CTI_RECEIPT_IMAGE?.openReceiptShareModal(id, { order: latestOrders.find((x) => x.id === id) || null });
        return;
      }
      const openBtn = ev.target.closest('[data-os-open]');
      if (openBtn) { global.CTI_MODAL_OS_DETAIL.open(Number(openBtn.getAttribute('data-os-open')), { onUpdated: () => rerender(true) }); return; }
      const printBtn = ev.target.closest('[data-os-print]');
      if (printBtn) { global.CTI_PRINTER.printOrderById(Number(printBtn.getAttribute('data-os-print'))); return; }
      const advBtn = ev.target.closest('[data-os-adv]');
      if (advBtn) {
        const osObj = latestOrders.find((x) => x.id === Number(advBtn.getAttribute('data-os-adv')));
        if (osObj) scheduleStatusWithUndo(osObj, advBtn.getAttribute('data-next'), rerender);
        return;
      }

      const payBtn = ev.target.closest('[data-os-pay]');
      if (payBtn) {
        const osObj = latestOrders.find((x) => x.id === Number(payBtn.getAttribute('data-os-pay')));
        if (osObj) global.CTI_MODAL_OS_DETAIL.openSettlementModal(osObj, () => rerender(true), { deliverDefault: false });
        return;
      }
      const delivBtn = ev.target.closest('[data-os-deliver]');
      if (delivBtn) {
        const osObj = latestOrders.find((x) => x.id === Number(delivBtn.getAttribute('data-os-deliver')));
        if (!osObj) return;
        if (Number(osObj.saldo_devedor) > 0.009) {
          global.CTI_MODAL_OS_DETAIL.openSettlementModal(osObj, () => rerender(true));
        } else {
          delivBtn.disabled = true;
          global.CTI_API.post(`/api/os/${osObj.id}/status`, { status: 'ENTREGUE' })
            .then(() => { Toast.show(`${osObj.codigo_os} entregue.`, 'ok'); rerender(true); })
            .catch((e) => { Toast.show(e.message, 'danger'); delivBtn.disabled = false; });
        }
        return;
      }
      if (!ev.target.closest('button, a, input, select, textarea, label')) {
        const bodyCard = ev.target.closest('.os-card[data-card-id], .list-card[data-card-id], tr[data-row-id]');
        if (bodyCard) {
          const id = Number(bodyCard.getAttribute('data-card-id') || bodyCard.getAttribute('data-row-id'));
          if (id) global.CTI_MODAL_OS_DETAIL.open(id, { onUpdated: () => rerender(true) });
        }
      }
    });
    benchRoot.addEventListener('dragstart', (ev) => {
      const card = ev.target.closest('.os-card[data-card-id]');
      if (!card) return;
      draggingId = Number(card.getAttribute('data-card-id'));
      card.classList.add('is-dragging');
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = 'move';
        ev.dataTransfer.setData('text/plain', String(draggingId));
      }
    });

    benchRoot.addEventListener('dragend', () => {
      draggingId = null;
      for (const el of benchRoot.querySelectorAll('.is-dragging, .is-drop-target')) {
        el.classList.remove('is-dragging', 'is-drop-target');
      }
    });

    benchRoot.addEventListener('dragover', (ev) => {
      const col = ev.target.closest('.kanban-col[data-col-status]');
      if (!col || !draggingId) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      for (const c of benchRoot.querySelectorAll('.kanban-col.is-drop-target')) {
        if (c !== col) c.classList.remove('is-drop-target');
      }
      col.classList.add('is-drop-target');
    });

    benchRoot.addEventListener('dragleave', (ev) => {
      const col = ev.target.closest('.kanban-col[data-col-status]');
      if (col && (!ev.relatedTarget || !col.contains(ev.relatedTarget))) {
        col.classList.remove('is-drop-target');
      }
    });

    benchRoot.addEventListener('drop', (ev) => {
      const col = ev.target.closest('.kanban-col[data-col-status]');
      if (!col) return;
      ev.preventDefault();
      col.classList.remove('is-drop-target');
      const id = draggingId || Number(ev.dataTransfer?.getData('text/plain') || 0);
      draggingId = null;
      const osObj = latestOrders.find((x) => x.id === id);
      const targetStatus = col.getAttribute('data-col-status');
      if (!osObj || !targetStatus || osObj.status === targetStatus) return;
      if (osObj.status === 'ENTREGUE' || osObj.status === 'CANCELADA') return;

      const rerender = getRerender();
      if (targetStatus === 'ENTREGUE' && Number(osObj.saldo_devedor) > 0.009) {
        global.CTI_MODAL_OS_DETAIL.openSettlementModal(osObj, () => rerender(true));
        return;
      }
      scheduleStatusWithUndo(osObj, targetStatus, rerender);
    });
  }

  async function renderBancada(container, forceReload = true, silent = false) {
    const { icon } = global.CTI_ICONS;
    const { escapeHtml } = global.CTI_UI;
    if (silent && draggingId !== null) return;
    const navTarget = global.CTI_STATE?.state?.navTabTarget;
    if (navTarget?.route === 'bancada') {
      if (navTarget.tab) benchScope = navTarget.tab === 'historico' ? 'historico' : 'ativa';
      benchKpiFilter = navTarget.filter || '';
      if (navTarget.preset) applyHistPreset(navTarget.preset);
      global.CTI_STATE.state.navTabTarget = null;
    }
    if (benchScope !== 'ativa' && benchScope !== 'historico') benchScope = 'ativa';
    if (benchViewMode === 'cards') benchViewMode = 'kanban';
    const existingRoot = container.querySelector('#bench-root');

    if (forceReload) {
      if (!silent && !existingRoot) {
        container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando esteira de produção...');
      }
      try {
        await fetchBenchOrders();
      } catch (err) {
        if (err.name === 'AbortError') return;
        if (!existingRoot) container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
        return;
      }
    }

    const rerender = (reload = false) => renderBancada(container, reload, true);
    const bodyHtml = buildBenchResultsHtml();

    let benchRoot = container.querySelector('#bench-root');
    if (!benchRoot) {
      container.innerHTML = `<div id="bench-root" class="auth-form" style="gap:16px;"></div>`;
      benchRoot = container.querySelector('#bench-root');
    }
    benchRoot._benchRerender = rerender;
    bindBenchRootEvents(benchRoot, () => benchRoot._benchRerender);

    const effectiveMode = (benchViewMode === 'kanban' && benchScope !== 'ativa') ? 'lista' : benchViewMode;
    const html = `
      <div class="bench-sticky-head">
        <div class="bench-toolbar-row">
          <div class="bench-toolbar-left">
            <div class="module-tabs bench-inline-tabs">
              <button type="button" class="module-tab-btn ${benchScope === 'ativa' ? 'active' : ''}" data-scope="ativa">Ativas</button>
              <button type="button" class="module-tab-btn ${benchScope === 'historico' ? 'active' : ''}" data-scope="historico">Histórico</button>
            </div>
            ${global.CTI_BENCH_KPI ? global.CTI_BENCH_KPI.renderHtml({ orders: latestOrders, pulseKpis, scope: benchScope, activeFilter: benchKpiFilter }) : ''}
          </div>
          <div class="bench-toolbar-right">
            <input id="bench-search-input" class="form-control bench-search-compact" type="search" placeholder="Filtrar OS, cliente ou peça... (/)" value="${escapeHtml(benchSearch)}" />
            <div class="segmented">
              <button type="button" class="segmented-btn ${effectiveMode === 'kanban' ? 'is-active' : ''}" data-bench-mode="kanban" ${benchScope !== 'ativa' ? 'disabled title="Kanban disponível em Ativas"' : ''}>Kanban</button>
              <button type="button" class="segmented-btn ${effectiveMode === 'lista' ? 'is-active' : ''}" data-bench-mode="lista">Lista</button>
            </div>
            <button type="button" class="btn btn-sm ${focusWorkbench ? 'btn-accent' : ''}" data-toggle-focus-bench title="Alternar Modo Cirúrgico (F)">
              <span class="icon">${icon('eye')}</span><span class="bench-surgical-label">${focusWorkbench ? 'Sair' : 'Cirúrgico'}</span>
            </button>
            <button type="button" class="btn btn-sm btn-accent" id="bench-btn-nova-os" title="Nova Ordem de Serviço (F4)"><span class="icon">${icon('plus')}</span><span>Nova OS</span></button>
          </div>
        </div>
      </div>

      <div id="bench-results-mount">${bodyHtml}</div>
    `;

    if (global.CTI_DOM) global.CTI_DOM.morphHtml(benchRoot, html, { scrollContainer: global });
    else benchRoot.innerHTML = html;
  }

  function handleBenchHotkey(key, rerender) {
    if (!global.CTI_BENCH_HOTKEYS) return false;
    const localRerender = document.getElementById('bench-root')?._benchRerender || rerender;
    return global.CTI_BENCH_HOTKEYS.handle({
      key,
      rerender: localRerender,
      getState: () => ({ latestOrders, visibleOrders: getVisibleOrders(), selectedIdx, focusWorkbench, benchScope, benchViewMode }),
      setState: (patch) => {
        if (patch.benchViewMode !== undefined) benchViewMode = patch.benchViewMode;
        if (patch.focusWorkbench !== undefined) focusWorkbench = patch.focusWorkbench;
        if (patch.selectedIdx !== undefined) selectedIdx = patch.selectedIdx;
      },
      scheduleStatusWithUndo
    });
  }

  function renderBalcaoRoute(route, container, ctx) {
    if (route === 'dashboard' || route === 'atendimento') return global.CTI_VIEW_DASHBOARD.renderDashboardView(container, ctx);
    if (route === 'bancada') return renderBancada(container, true, Boolean(ctx.silent));
    if (route === 'clientes') return global.CTI_VIEW_CLIENTS.renderClientsView(container, ctx);
    if (route === 'caixa') return global.CTI_VIEW_CASH.renderCashView(container, ctx);
    if (route === 'whatsapp' || route === 'whatsapp-avisos') return global.CTI_VIEW_WHATSAPP.renderWhatsappHub(container, ctx);
    return global.CTI_VIEW_DASHBOARD.renderDashboardView(container, ctx);
  }

  global.CTI_VIEW_BALCAO = {
    getBalcaoNavItems,
    renderBalcaoRoute,
    handleBenchHotkey,
    getLatestOrderId: () => latestOrders[selectedIdx]?.id || latestOrders[0]?.id || global.CTI_VIEW_DASHBOARD?.getLatestQueueOrderId?.() || null
  };
})(window);
