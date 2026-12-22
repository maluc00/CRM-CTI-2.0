(function attachSurgicalMode(global) {
  'use strict';

  const TYPE_RULES = [
    ['Solda', /solda/],
    ['Mola', /mola/],
    ['Plaqueta', /plaquet/],
    ['Haste', /haste/],
    ['Ponteira', /ponteir/],
    ['Parafuso', /parafus|charn/],
    ['Ajuste', /ajust|alinh|desemp/],
    ['Limpeza', /limpez|higien/],
    ['Restauração', /restaur|banho/],
    ['Afiação', /afiac|alicat|cutel|mundial|staleks/]
  ];

  let stageFilter = 'ALL';
  let typeFilter = 'ALL';
  let priorityFilter = 'ALL';
  let lastActiveId = null;

  function norm(txt) {
    return String(txt || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  function extractCategories(os) {
    const text = norm(`${(os.itens || []).map((i) => i.descricao).join(' ')} ${os.dominio === 'CUTELARIA' ? 'afiacao' : ''}`);
    const found = new Set();
    for (const [label, rx] of TYPE_RULES) {
      if (rx.test(text)) found.add(label);
    }
    if (found.size === 0) found.add('Outros');
    return found;
  }

  function getBaseOrders(orders, scope) {
    const list = Array.isArray(orders) ? orders : [];
    if (scope === 'historico') return list;
    return list.filter((o) => o.status !== 'ENTREGUE' && o.status !== 'CANCELADA');
  }

  function getFilteredOrders(orders, scope = 'ativa') {
    const base = getBaseOrders(orders, scope);
    return base.filter((o) => {
      if (stageFilter !== 'ALL' && o.status !== stageFilter) return false;
      if (priorityFilter === 'URGENT' && o.prioridade_sla !== 'URGENTE' && !o.eh_garantia) return false;
      if (priorityFilter === 'PENDING_PAY' && Number(o.saldo_devedor) <= 0.009) return false;
      if (typeFilter !== 'ALL' && !extractCategories(o).has(typeFilter)) return false;
      return true;
    });
  }

  function resetFilters() {
    stageFilter = 'ALL';
    typeFilter = 'ALL';
    priorityFilter = 'ALL';
  }

  function handleClick(target) {
    const stageBtn = target.closest('[data-surg-stage]');
    if (stageBtn) {
      const v = stageBtn.getAttribute('data-surg-stage');
      stageFilter = stageFilter === v ? 'ALL' : v;
      return true;
    }
    const typeBtn = target.closest('[data-surg-type]');
    if (typeBtn) {
      const v = typeBtn.getAttribute('data-surg-type');
      typeFilter = typeFilter === v ? 'ALL' : v;
      return true;
    }
    const prioBtn = target.closest('[data-surg-prio]');
    if (prioBtn) {
      const v = prioBtn.getAttribute('data-surg-prio');
      priorityFilter = priorityFilter === v ? 'ALL' : v;
      return true;
    }
    if (target.closest('[data-surg-reset]')) {
      resetFilters();
      return true;
    }
    return false;
  }

  function renderHtml({ orders, selectedId, scope, stageLabels, domainLabels, renderFinancialTag, renderActions, formatDateBr }) {
    const { escapeHtml } = global.CTI_UI;
    const base = getBaseOrders(orders, scope);
    const filtered = getFilteredOrders(orders, scope);

    const stageCounts = {
      FILA: base.filter((o) => o.status === 'FILA').length,
      BANCADA: base.filter((o) => o.status === 'BANCADA').length,
      PRONTO: base.filter((o) => o.status === 'PRONTO').length
    };
    const typeCounts = new Map();
    for (const o of base) {
      for (const cat of extractCategories(o)) {
        typeCounts.set(cat, (typeCounts.get(cat) || 0) + 1);
      }
    }

    const filterBarHtml = `
      <div class="card card-pad surgical-filters">
        <div class="module-actions" style="justify-content:space-between; flex-wrap:wrap;">
          <div class="chip-grid">
            ${scope !== 'historico' ? `
              <button type="button" class="chip-btn ${stageFilter === 'ALL' ? 'is-active' : ''}" data-surg-stage="ALL">Ativas (${base.length})</button>
              <button type="button" class="chip-btn ${stageFilter === 'FILA' ? 'is-active' : ''}" data-surg-stage="FILA">Na Fila (${stageCounts.FILA})</button>
              <button type="button" class="chip-btn ${stageFilter === 'BANCADA' ? 'is-active' : ''}" data-surg-stage="BANCADA">Em Produção (${stageCounts.BANCADA})</button>
              <button type="button" class="chip-btn ${stageFilter === 'PRONTO' ? 'is-active' : ''}" data-surg-stage="PRONTO">Pronto (${stageCounts.PRONTO})</button>
            ` : `<span class="badge">Histórico (${base.length})</span>`}
          </div>
          <div class="chip-grid">
            <button type="button" class="chip-btn ${priorityFilter === 'URGENT' ? 'is-active' : ''}" data-surg-prio="URGENT">Urgentes / Garantia</button>
            <button type="button" class="chip-btn ${priorityFilter === 'PENDING_PAY' ? 'is-active' : ''}" data-surg-prio="PENDING_PAY">Com Saldo</button>
          </div>
        </div>
        ${typeCounts.size > 1 ? `
          <div class="chip-grid" style="margin-top:8px;">
            <span class="form-hint" style="align-self:center; margin-right:4px;">Tipo:</span>
            ${Array.from(typeCounts.entries()).map(([cat, cnt]) => `
              <button type="button" class="chip-btn ${typeFilter === cat ? 'is-active' : ''}" data-surg-type="${escapeHtml(cat)}">${escapeHtml(cat)} (${cnt})</button>
            `).join('')}
          </div>
        ` : ''}
      </div>
    `;

    if (filtered.length === 0) {
      return `
        ${filterBarHtml}
        <section class="card card-pad empty-state" style="margin-top:12px;">
          <span>Nenhuma OS neste filtro do Modo Cirúrgico.</span>
          <div class="module-actions" style="justify-content:center; margin-top:8px;">
            <button type="button" class="btn btn-sm" data-surg-reset>Limpar Filtros</button>
            <button type="button" class="btn btn-sm" data-toggle-focus-bench>Sair do Modo Cirúrgico</button>
          </div>
        </section>
      `;
    }

    const activeIdx = Math.max(0, filtered.findIndex((o) => o.id === selectedId));
    const cur = filtered[activeIdx] || filtered[0];
    if (cur && cur.id !== lastActiveId) {
      lastActiveId = cur.id;
      setTimeout(() => {
        const el = document.querySelector('.surgical-queue-item.is-active');
        if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
      }, 0);
    }

    return `
      ${filterBarHtml}
      <div class="surgical-layout">
        <aside class="card surgical-queue">
          ${filtered.map((o) => `
            <button type="button" class="surgical-queue-item ${o.id === cur.id ? 'is-active' : ''}" data-surgical-pick="${o.id}">
              <div class="list-card-top">
                <strong class="mono">${escapeHtml(o.codigo_os)}</strong>
                <span class="badge ${o.eh_garantia || o.prioridade_sla === 'URGENTE' ? 'badge-danger' : 'badge-accent'}">${escapeHtml(stageLabels[o.status] || o.status)}</span>
              </div>
              <div style="font-weight:600;">${escapeHtml(o.cliente_nome)}</div>
              <div class="form-hint">${escapeHtml((o.itens || []).map((i) => i.descricao).join(', ') || o.marca_modelo || '-')}</div>
            </button>
          `).join('')}
        </aside>

        <section class="card surgical-hud-card">
          <div class="list-card-top">
            <div>
              <span class="eyebrow">Modo Cirúrgico (${activeIdx + 1} de ${filtered.length} | J/K navega | 1-3 estágio | P imprimir | W WPP | Espaço detalhe)</span>
              <h2 class="surgical-title mono">${escapeHtml(cur.codigo_os)} - ${escapeHtml(cur.cliente_nome)}</h2>
              <p class="form-hint">${escapeHtml(domainLabels[cur.dominio] || cur.dominio)} | Entrada: ${escapeHtml(formatDateBr(cur.criado_em))}${Number(cur.total_fotos || 0) > 0 ? ` | ${cur.total_fotos} foto(s)` : ''}</p>
            </div>
            <div class="module-actions">
              ${renderFinancialTag(cur)}
              <span class="badge ${cur.eh_garantia ? 'badge-danger' : 'badge-accent'}">${escapeHtml(stageLabels[cur.status] || cur.status)}</span>
            </div>
          </div>

          <div class="grid-2">
            <div class="card card-pad" style="background:var(--bg-subtle);">
              <p class="eyebrow">Ficha da Peça</p>
              <p style="margin-top:4px;"><strong>${escapeHtml(cur.marca_modelo || domainLabels[cur.dominio] || cur.dominio)}</strong></p>
              <p class="form-hint">Material: ${escapeHtml(cur.material_peca || '-')} | Medida: <span class="mono">${escapeHtml(cur.medida_aro_ponte_haste || '-')}</span></p>
              <p class="form-hint">Localizador: <strong class="mono">${escapeHtml(cur.localizador_fisico || '-')}</strong></p>
              ${cur.observacoes ? `<p class="form-hint" style="margin-top:4px;">Obs: ${escapeHtml(cur.observacoes)}</p>` : ''}
            </div>
            <div class="card card-pad" style="background:var(--bg-subtle);">
              <p class="eyebrow">Serviços & Itens</p>
              <div style="margin-top:6px; display:flex; flex-direction:column; gap:4px;">
                ${(cur.itens || []).map((i) => `<div class="list-card-top"><span>${i.quantidade}x ${escapeHtml(i.descricao)}</span></div>`).join('') || '<span class="form-hint">Sem itens</span>'}
              </div>
            </div>
          </div>

          ${(cur.estado_lentes || []).length > 0 ? `<div class="warranty-alert-box"><span>Risco em lentes: ${escapeHtml(cur.estado_lentes.join(', '))}</span></div>` : ''}

          <div class="os-card-actions surgical-actions-bar">
            <div class="module-actions">
              <button type="button" class="btn btn-sm" data-surgical-prev>Anterior (K)</button>
              <button type="button" class="btn btn-sm" data-surgical-next>Próxima (J)</button>
              <button type="button" class="btn btn-sm" data-os-open="${cur.id}">Prontuário</button>
              <button type="button" class="btn btn-sm" data-os-print="${cur.id}">Imprimir</button>
              <button type="button" class="btn btn-sm" data-os-wpp="${cur.id}">WPP</button>
            </div>
            <div class="module-actions">${renderActions(cur)}</div>
          </div>
        </section>
      </div>
    `;
  }

  global.CTI_SURGICAL_MODE = {
    getFilteredOrders,
    renderHtml,
    handleClick,
    resetFilters
  };
})(window);
