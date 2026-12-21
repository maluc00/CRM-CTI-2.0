(function attachBenchKpiStrip(global) {
  'use strict';

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function computeMetrics(orders = [], pulseKpis = null, scope = 'ativa') {
    const active = scope === 'ativa'
      ? orders.filter((o) => o.status !== 'ENTREGUE' && o.status !== 'CANCELADA')
      : [];

    const filaFromOrders = active.filter((o) => o.status === 'FILA').length;
    const prodFromOrders = active.filter((o) => o.status === 'BANCADA' || o.status === 'AGUARDANDO_PECA').length;
    const prontosFromOrders = active.filter((o) => o.status === 'PRONTO').length;
    const urgentes = active.filter((o) => o.prioridade_sla === 'URGENTE' || Number(o.eh_garantia) === 1).length;
    const aReceber = active.reduce((sum, o) => sum + Math.max(0, Number(o.saldo_devedor || 0)), 0);

    const k = pulseKpis || {};
    return {
      na_fila: pulseKpis ? Number(k.na_fila || 0) : filaFromOrders,
      em_producao: pulseKpis ? (Number(k.em_bancada || 0) + Number(k.aguardando_peca || 0)) : prodFromOrders,
      prontos: pulseKpis ? Number(k.prontos_retirada || 0) : prontosFromOrders,
      prontos_sem_aviso: pulseKpis ? Number(k.prontos_sem_aviso_wpp || 0) : 0,
      entregas_hoje: pulseKpis ? Number(k.entregas_hoje || 0) : 0,
      urgentes,
      a_receber: aReceber
    };
  }

  function renderHtml({ orders = [], pulseKpis = null, scope = 'ativa', activeFilter = '' } = {}) {
    const m = computeMetrics(orders, pulseKpis, scope);
    const pill = (id, label, value, extra = '', cls = '', title = '') => `
      <button type="button" class="bench-kpi-pill ${cls} ${activeFilter === id ? 'is-active' : ''}" data-bench-kpi="${id}" title="${title || label}">
        <span class="bench-kpi-label">${label}</span>
        <strong class="mono bench-kpi-val">${value}</strong>
        ${extra ? `<span class="bench-kpi-extra mono">${extra}</span>` : ''}
      </button>
    `;

    return `
      <div class="bench-kpi-strip" role="region" aria-label="Indicadores rápidos da bancada">
        ${pill('FILA', 'Fila', m.na_fila, '', '', 'Filtrar ordens Na Fila')}
        ${pill('PRODUCAO', 'Prod.', m.em_producao, '', '', 'Filtrar ordens Em Produção')}
        ${pill('PRONTO', 'Prontos', m.prontos, m.prontos_sem_aviso > 0 ? `${m.prontos_sem_aviso} s/ aviso` : '', m.prontos_sem_aviso > 0 ? 'is-warn' : '', 'Filtrar ordens Prontas para retirada')}
        ${scope === 'ativa' ? pill('URGENTE', 'Urg.', m.urgentes, '', m.urgentes > 0 ? 'is-danger' : '', 'Filtrar ordens Urgentes e Garantias') : ''}
        ${activeFilter ? `<button type="button" class="bench-kpi-clear" data-bench-kpi="" title="Limpar filtro rápido">Limpar ×</button>` : ''}
      </div>
    `;
  }

  function filterOrders(orders = [], activeFilter = '') {
    if (!activeFilter) return orders;
    if (activeFilter === 'FILA') return orders.filter((o) => o.status === 'FILA');
    if (activeFilter === 'PRODUCAO') return orders.filter((o) => o.status === 'BANCADA' || o.status === 'AGUARDANDO_PECA');
    if (activeFilter === 'PRONTO') return orders.filter((o) => o.status === 'PRONTO');
    if (activeFilter === 'URGENTE') return orders.filter((o) => o.prioridade_sla === 'URGENTE' || Number(o.eh_garantia) === 1);
    return orders;
  }

  function resolveKpiClick(targetEl, currentFilter, currentScope) {
    const kpiBtn = targetEl && targetEl.closest ? targetEl.closest('[data-bench-kpi]') : null;
    if (!kpiBtn) return null;
    const k = kpiBtn.getAttribute('data-bench-kpi') || '';
    if (k === 'HOJE') return { scope: 'historico', filter: '', preset: 'today', reload: true };
    const nextFilter = (k && currentFilter !== k) ? k : '';
    const needActive = currentScope !== 'ativa' && Boolean(nextFilter);
    return { scope: needActive ? 'ativa' : currentScope, filter: nextFilter, preset: null, reload: needActive };
  }

  global.CTI_BENCH_KPI = {
    renderHtml,
    filterOrders,
    resolveKpiClick
  };
})(window);
