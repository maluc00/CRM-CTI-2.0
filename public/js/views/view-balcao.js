(function attachBalcaoViews(global) {
  'use strict';

  let benchViewMode = 'kanban';
  let benchScope = 'ativa';
  let benchSearch = '';
  let focusWorkbench = false;
  let selectedIdx = 0;
  let latestOrders = [];
  let searchAbort = null;

  const STAGE_LABEL = {
    FILA: 'Na Fila',
    BANCADA: 'Na Bancada',
    AGUARDANDO_PECA: 'Aguardando Peca',
    PRONTO: 'Pronto Retirada',
    ENTREGUE: 'Entregue',
    CANCELADA: 'Cancelada',
    ORCAMENTO: 'Orcamento'
  };

  const NEXT_STATUS = {
    FILA: 'BANCADA',
    BANCADA: 'PRONTO',
    AGUARDANDO_PECA: 'BANCADA'
  };

  function formatMoney(v) {
    return `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function getBalcaoNavItems() {
    return [
      { id: 'atendimento', label: 'Atendimento', icon: 'clipboard', shortcut: 'F4' },
      { id: 'bancada', label: 'Bancada', icon: 'wrench', shortcut: '' },
      { id: 'clientes', label: 'Clientes', icon: 'users', shortcut: '' },
      { id: 'caixa', label: 'Caixa / PDV', icon: 'wallet', shortcut: 'F2' },
      { id: 'whatsapp', label: 'WhatsApp & Mensagens', icon: 'send', shortcut: 'F3' }
    ];
  }

  function getDomainQuery() {
    const f = global.CTI_STATE.state.domainFilter;
    return f && f !== 'ALL' ? `&dominio=${encodeURIComponent(f)}` : '';
  }

  async function renderAtendimento(container, ctx) {
    const { icon } = global.CTI_ICONS;
    const { escapeHtml, Toast } = global.CTI_UI;
    const op = ctx.operator || {};

    container.innerHTML = `<div class="card card-pad"><p class="form-hint">Carregando resumo do balcao...</p></div>`;

    try {
      const res = await global.CTI_API.get(`/api/os?scope=ativa&limit=50${getDomainQuery()}`);
      const orders = res.orders || [];
      latestOrders = orders;
      const filaCount = orders.filter((o) => o.status === 'FILA').length;
      const bancadaCount = orders.filter((o) => o.status === 'BANCADA').length;
      const prontos = orders.filter((o) => o.status === 'PRONTO');

      container.innerHTML = `
        <div class="module-header">
          <div>
            <p class="eyebrow">Modo Balcao - Expediente Rapido</p>
            <h1 class="module-title">Atendimento ao Cliente</h1>
            <p class="module-subtitle">Operador: ${escapeHtml(op.nome || 'Balcao')}. Fluxo direto com impressao termica e 1-clique.</p>
          </div>
          <div class="module-actions">
            <button type="button" class="btn btn-accent" data-balcao-action="nova-os">
              <span class="icon">${icon('plus')}</span><span>Nova OS</span><span class="kbd">F4</span>
            </button>
            <button type="button" class="btn" data-balcao-action="pdv">
              <span class="icon">${icon('bolt')}</span><span>PDV Express</span><span class="kbd">Ctrl+Y</span>
            </button>
            <button type="button" class="btn" data-balcao-action="print" ${orders[0] ? '' : 'disabled'}>
              <span class="icon">${icon('printer')}</span><span>Imprimir Ultima OS</span><span class="kbd">P</span>
            </button>
          </div>
        </div>

        <section class="kpi-grid">
          <article class="card kpi-card"><span class="eyebrow">Na Fila</span><strong class="kpi-value mono">${filaCount}</strong><span class="kpi-foot">Aguardando entrada em bancada</span></article>
          <article class="card kpi-card"><span class="eyebrow">Em Reparo na Bancada</span><strong class="kpi-value mono">${bancadaCount}</strong><span class="kpi-foot">Baixa flexivel de BOM ativa</span></article>
          <article class="card kpi-card"><span class="eyebrow">Prontos para Retirada</span><strong class="kpi-value mono">${prontos.length}</strong><span class="kpi-foot">1 clique para quitar e entregar</span></article>
          <article class="card kpi-card"><span class="eyebrow">Total Ativo (72h)</span><strong class="kpi-value mono">${orders.length}</strong><span class="kpi-foot">Inclui entregues nas ultimas 72h</span></article>
        </section>

        <section class="card card-pad">
          <div class="module-header" style="margin-bottom:12px;">
            <div>
              <h2 class="modal-title">Fila de Retirada (Prontos)</h2>
              <p class="module-subtitle">Receba o saldo e entregue sem sair da tela inicial.</p>
            </div>
            <button type="button" class="btn btn-sm" data-nav-target="bancada">Abrir Bancada Completa</button>
          </div>
          ${prontos.length === 0
            ? `<div class="empty-state"><span>Nenhuma OS pronta aguardando retirada no momento.</span></div>`
            : `<div class="cart-list">
                ${prontos.map((o) => `
                  <div class="cart-line">
                    <div class="cart-line-meta">
                      <strong class="mono">${escapeHtml(o.codigo_os)}</strong> - <strong>${escapeHtml(o.cliente_nome)}</strong>
                      <div class="form-hint">${escapeHtml((o.itens || []).map((i) => i.descricao).join(', '))} | Saldo: <span class="mono">${formatMoney(o.saldo_devedor)}</span></div>
                    </div>
                    <div class="cart-line-controls">
                      <button type="button" class="btn btn-sm" data-at-print="${o.id}">Imprimir</button>
                      <button type="button" class="btn btn-sm btn-accent" data-at-deliver="${o.id}">Entregar</button>
                    </div>
                  </div>
                `).join('')}
              </div>`}
        </section>
      `;

      container.querySelector('[data-balcao-action="nova-os"]').addEventListener('click', () => {
        global.CTI_MODAL_CHECKIN.open({ onCreated: () => renderAtendimento(container, ctx) });
      });
      container.querySelector('[data-balcao-action="pdv"]').addEventListener('click', () => {
        global.CTI_MODAL_PDV.open({ tab: 'pendencias', onCompleted: () => renderAtendimento(container, ctx) });
      });
      container.querySelector('[data-balcao-action="print"]').addEventListener('click', () => {
        if (orders[0]) global.CTI_PRINTER.printOrderById(orders[0].id);
        else Toast.show('Nenhuma OS disponivel para imprimir.', 'info');
      });
      container.querySelector('[data-nav-target="bancada"]').addEventListener('click', () => ctx.navigate('bancada'));

      for (const b of container.querySelectorAll('[data-at-print]')) {
        b.addEventListener('click', () => global.CTI_PRINTER.printOrderById(Number(b.getAttribute('data-at-print'))));
      }
      for (const b of container.querySelectorAll('[data-at-deliver]')) {
        b.addEventListener('click', () => {
          const osObj = prontos.find((x) => x.id === Number(b.getAttribute('data-at-deliver')));
          if (!osObj) return;
          if (Number(osObj.saldo_devedor) > 0.009) {
            global.CTI_MODAL_OS_DETAIL.openSettlementModal(osObj, () => renderAtendimento(container, ctx));
          } else {
            global.CTI_API.post(`/api/os/${osObj.id}/status`, { status: 'ENTREGUE' }).then(() => {
              Toast.show(`${osObj.codigo_os} entregue.`, 'ok');
              renderAtendimento(container, ctx);
            }).catch((err) => Toast.show(err.message, 'danger'));
          }
        });
      }
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  function scheduleStatusWithUndo(osObj, targetStatus, rerender) {
    const { UndoManager, Toast } = global.CTI_UI;
    const prevStatus = osObj.status;
    osObj.status = targetStatus;
    rerender();

    UndoManager.schedule({
      label: `${osObj.codigo_os} -> ${STAGE_LABEL[targetStatus]}`,
      durationMs: 5000,
      onUndo: () => {
        osObj.status = prevStatus;
        rerender();
      },
      onCommit: async () => {
        try {
          const res = await global.CTI_API.post(`/api/os/${osObj.id}/status`, { status: targetStatus });
          if (res.stockAlerts && res.stockAlerts.length > 0) {
            Toast.show(`Alerta BOM: ${res.stockAlerts.map((a) => `${a.nome} (${a.estoque_atual})`).join(', ')}`, 'danger', 4600);
          }
          rerender(true);
        } catch (err) {
          Toast.show(err.message, 'danger');
          osObj.status = prevStatus;
          rerender();
        }
      }
    });
  }

  function renderOrderActionButton(os) {
    if (os.eh_orcamento === 1) {
      return `<button type="button" class="btn btn-sm btn-accent" data-os-approve="${os.id}">Aprovar Orcamento</button>`;
    }
    if (os.status === 'PRONTO') {
      return `<button type="button" class="btn btn-sm btn-accent" data-os-deliver="${os.id}">Entregar</button>`;
    }
    const next = NEXT_STATUS[os.status];
    if (!next) return '';
    return `<button type="button" class="btn btn-sm btn-accent" data-os-adv="${os.id}" data-next="${next}">${next === 'BANCADA' ? 'Bancada' : 'Pronto'}</button>`;
  }

  async function renderBancada(container, forceReload = true) {
    const { icon } = global.CTI_ICONS;
    const { escapeHtml, Toast } = global.CTI_UI;

    if (forceReload) {
      if (searchAbort) searchAbort.abort();
      searchAbort = new AbortController();
      try {
        const qs = new URLSearchParams({ scope: benchScope, limit: '80' });
        if (benchSearch) qs.set('search', benchSearch);
        const f = global.CTI_STATE.state.domainFilter;
        if (f && f !== 'ALL') qs.set('dominio', f);
        const res = await global.CTI_API.get(`/api/os?${qs.toString()}`, { signal: searchAbort.signal });
        latestOrders = res.orders || [];
        if (selectedIdx >= latestOrders.length) selectedIdx = 0;
      } catch (err) {
        if (err.name === 'AbortError') return;
        container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
        return;
      }
    }

    const rerender = (reload = false) => renderBancada(container, reload);
    const cols = benchScope === 'aguardando' ? ['AGUARDANDO_PECA'] : (benchScope === 'historico' ? ['ENTREGUE', 'CANCELADA'] : ['FILA', 'BANCADA', 'PRONTO', 'ENTREGUE']);

    let bodyHtml = '';
    if (focusWorkbench && latestOrders.length > 0) {
      const cur = latestOrders[selectedIdx] || latestOrders[0];
      bodyHtml = `
        <section class="card surgical-hud-card">
          <div class="list-card-top">
            <div>
              <span class="eyebrow">Modo Foco Cirurgico (J/K navega | 1:Fila 2:Bancada 3:Pronto | P:Imprimir | Espaco:Detalhes)</span>
              <h2 class="surgical-title mono">${escapeHtml(cur.codigo_os)} - ${escapeHtml(cur.cliente_nome)}</h2>
            </div>
            <span class="badge ${cur.eh_garantia ? 'badge-danger' : 'badge-accent'}">${STAGE_LABEL[cur.estagio_operacional] || cur.status}</span>
          </div>
          <p><strong>${escapeHtml(cur.marca_modelo || cur.dominio)}</strong> | Material: ${escapeHtml(cur.material_peca || '-')} | Medida: <span class="mono">${escapeHtml(cur.medida_aro_ponte_haste || '-')}</span></p>
          <p>Servicos: ${escapeHtml((cur.itens || []).map((i) => `${i.quantidade}x ${i.descricao}`).join(' | '))}</p>
          ${(cur.estado_lentes || []).length > 0 ? `<div class="warranty-alert-box"><span>Risco em lentes: ${escapeHtml(cur.estado_lentes.join(', '))}</span></div>` : ''}
          <div class="os-card-actions">
            <div class="module-actions">
              <button type="button" class="btn btn-sm" data-os-open="${cur.id}">Prontuario Completo</button>
              <button type="button" class="btn btn-sm" data-os-print="${cur.id}">Imprimir</button>
            </div>
            ${renderOrderActionButton(cur)}
          </div>
        </section>
      `;
    } else if (benchViewMode === 'kanban' && benchScope === 'ativa') {
      bodyHtml = `
        <div class="kanban-grid">
          ${cols.map((col) => {
            const list = latestOrders.filter((o) => o.status === col);
            return `
              <div class="card kanban-col">
                <div class="kanban-col-head">
                  <strong>${STAGE_LABEL[col]}</strong>
                  <span class="badge mono">${list.length}</span>
                </div>
                ${list.map((os) => `
                  <article class="card os-card card-interactive ${os.eh_garantia ? 'is-rework' : ''}" data-card-id="${os.id}">
                    <div class="list-card-top">
                      <span class="mono"><strong>${escapeHtml(os.codigo_os)}</strong></span>
                      ${os.eh_garantia ? '<span class="badge badge-danger">Garantia</span>' : `<span class="badge">${escapeHtml(os.localizador_fisico || os.prioridade_sla)}</span>`}
                    </div>
                    <div>
                      <strong>${escapeHtml(os.cliente_nome)}</strong>
                      <p class="form-hint">${escapeHtml((os.itens || []).map((i) => i.descricao).join(', '))}</p>
                    </div>
                    <div class="os-card-actions">
                      <span class="mono">${formatMoney(os.saldo_devedor)}</span>
                      <div class="module-actions">
                        <button type="button" class="btn btn-sm btn-ghost" data-os-print="${os.id}" title="Imprimir"><span class="icon">${icon('printer')}</span></button>
                        <button type="button" class="btn btn-sm" data-os-open="${os.id}">Abrir</button>
                        ${renderOrderActionButton(os)}
                      </div>
                    </div>
                  </article>
                `).join('') || '<p class="form-hint">Vazio</p>'}
              </div>
            `;
          }).join('')}
        </div>
      `;
    } else if (benchViewMode === 'cards') {
      bodyHtml = `
        <div class="cards-grid">
          ${latestOrders.map((os, idx) => `
            <article class="card os-card ${idx === selectedIdx ? 'is-selected' : ''} ${os.eh_garantia ? 'is-rework' : ''}">
              <div class="list-card-top">
                <strong class="mono">${escapeHtml(os.codigo_os)}</strong>
                <span class="badge badge-accent">${STAGE_LABEL[os.estagio_operacional] || os.status}</span>
              </div>
              <strong>${escapeHtml(os.cliente_nome)}</strong>
              <p class="form-hint">${escapeHtml(os.marca_modelo || os.dominio)} - ${escapeHtml((os.itens || []).map((i) => i.descricao).join(', '))}</p>
              <div class="os-card-actions">
                <span class="mono">Saldo: ${formatMoney(os.saldo_devedor)}</span>
                <div class="module-actions">
                  <button type="button" class="btn btn-sm" data-os-print="${os.id}">Imprimir</button>
                  <button type="button" class="btn btn-sm" data-os-open="${os.id}">Abrir</button>
                  ${renderOrderActionButton(os)}
                </div>
              </div>
            </article>
          `).join('') || '<div class="card card-pad empty-state"><span>Nenhuma OS nesta visao.</span></div>'}
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="card">
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Codigo</th><th>Cliente</th><th class="col-hide-compact">Servicos</th><th>Estagio</th><th>Saldo</th><th>Acoes</th></tr></thead>
              <tbody>
                ${latestOrders.map((os) => `
                  <tr>
                    <td class="mono"><strong>${escapeHtml(os.codigo_os)}</strong></td>
                    <td>${escapeHtml(os.cliente_nome)}</td>
                    <td class="col-hide-compact">${escapeHtml((os.itens || []).map((i) => i.descricao).join(', '))}</td>
                    <td><span class="badge badge-accent">${STAGE_LABEL[os.estagio_operacional] || os.status}</span></td>
                    <td class="mono">${formatMoney(os.saldo_devedor)}</td>
                    <td>
                      <div class="module-actions">
                        <button type="button" class="btn btn-sm" data-os-print="${os.id}">Imprimir</button>
                        <button type="button" class="btn btn-sm" data-os-open="${os.id}">Abrir</button>
                        ${renderOrderActionButton(os)}
                      </div>
                    </td>
                  </tr>
                `).join('') || '<tr><td colspan="6" class="form-hint">Nenhuma OS encontrada.</td></tr>'}
              </tbody>
            </table>
          </div>
          <div class="list-cards-mobile card-pad">
            ${latestOrders.map((os) => `
              <article class="card list-card">
                <div class="list-card-top">
                  <strong class="mono">${escapeHtml(os.codigo_os)}</strong>
                  <span class="badge badge-accent">${STAGE_LABEL[os.estagio_operacional] || os.status}</span>
                </div>
                <strong>${escapeHtml(os.cliente_nome)}</strong>
                <p class="form-hint">${escapeHtml((os.itens || []).map((i) => i.descricao).join(', '))} - ${formatMoney(os.saldo_devedor)}</p>
                <div class="list-card-actions">
                  <button type="button" class="btn btn-sm" data-os-open="${os.id}">Abrir</button>
                  ${renderOrderActionButton(os)}
                </div>
              </article>
            `).join('')}
          </div>
        </div>
      `;
    }

    container.innerHTML = `
      <div class="module-header">
        <div>
          <p class="eyebrow">Bancada Tecnica</p>
          <h1 class="module-title">Esteira de Producao</h1>
          <p class="module-subtitle">Avanco em 1 clique com Undo 5s (Ctrl+Z), Trava Flexivel de BOM e Modo Foco Cirurgico.</p>
        </div>
        <div class="module-actions">
          <div class="segmented">
            <button type="button" class="segmented-btn ${benchViewMode === 'kanban' ? 'is-active' : ''}" data-bench-mode="kanban">Kanban</button>
            <button type="button" class="segmented-btn ${benchViewMode === 'lista' ? 'is-active' : ''}" data-bench-mode="lista">Lista</button>
            <button type="button" class="segmented-btn ${benchViewMode === 'cards' ? 'is-active' : ''}" data-bench-mode="cards">Cards</button>
          </div>
          <button type="button" class="btn ${focusWorkbench ? 'btn-accent' : ''}" data-toggle-focus-bench>
            <span class="icon">${icon('eye')}</span><span>${focusWorkbench ? 'Sair Cirurgico' : 'Modo Cirurgico'}</span>
          </button>
        </div>
      </div>

      <div class="module-actions" style="justify-content:space-between;">
        <div class="module-tabs" style="border-bottom:none; padding-bottom:0;">
          <button type="button" class="module-tab-btn ${benchScope === 'ativa' ? 'active' : ''}" data-scope="ativa">Esteira Ativa (72h)</button>
          <button type="button" class="module-tab-btn ${benchScope === 'aguardando' ? 'active' : ''}" data-scope="aguardando">Aguardando Peca</button>
          <button type="button" class="module-tab-btn ${benchScope === 'orcamentos' ? 'active' : ''}" data-scope="orcamentos">Orcamentos</button>
          <button type="button" class="module-tab-btn ${benchScope === 'historico' ? 'active' : ''}" data-scope="historico">Historico</button>
        </div>
        <input id="bench-search-input" class="form-control" style="max-width:280px;" type="search" placeholder="Filtrar OS, cliente ou peca..." value="${escapeHtml(benchSearch)}" />
      </div>

      ${bodyHtml}
    `;

    for (const b of container.querySelectorAll('[data-bench-mode]')) {
      b.addEventListener('click', () => { benchViewMode = b.getAttribute('data-bench-mode'); rerender(false); });
    }
    for (const b of container.querySelectorAll('[data-scope]')) {
      b.addEventListener('click', () => { benchScope = b.getAttribute('data-scope'); rerender(true); });
    }
    container.querySelector('[data-toggle-focus-bench]').addEventListener('click', () => {
      focusWorkbench = !focusWorkbench;
      rerender(false);
    });

    const searchInput = container.querySelector('#bench-search-input');
    searchInput.addEventListener('input', () => {
      benchSearch = searchInput.value.trim();
      rerender(true);
    });

    for (const b of container.querySelectorAll('[data-os-open]')) {
      b.addEventListener('click', () => global.CTI_MODAL_OS_DETAIL.open(Number(b.getAttribute('data-os-open')), { onUpdated: () => rerender(true) }));
    }
    for (const b of container.querySelectorAll('[data-os-print]')) {
      b.addEventListener('click', () => global.CTI_PRINTER.printOrderById(Number(b.getAttribute('data-os-print'))));
    }
    for (const b of container.querySelectorAll('[data-os-adv]')) {
      b.addEventListener('click', () => {
        const osObj = latestOrders.find((x) => x.id === Number(b.getAttribute('data-os-adv')));
        if (osObj) scheduleStatusWithUndo(osObj, b.getAttribute('data-next'), rerender);
      });
    }
    for (const b of container.querySelectorAll('[data-os-approve]')) {
      b.addEventListener('click', () => {
        const osObj = latestOrders.find((x) => x.id === Number(b.getAttribute('data-os-approve')));
        if (osObj) {
          global.CTI_API.post(`/api/os/${osObj.id}/status`, { status: 'FILA' })
            .then(() => { Toast.show(`${osObj.codigo_os} convertida para Fila.`, 'ok'); rerender(true); })
            .catch((e) => Toast.show(e.message, 'danger'));
        }
      });
    }
    for (const b of container.querySelectorAll('[data-os-deliver]')) {
      b.addEventListener('click', () => {
        const osObj = latestOrders.find((x) => x.id === Number(b.getAttribute('data-os-deliver')));
        if (!osObj) return;
        if (Number(osObj.saldo_devedor) > 0.009) {
          global.CTI_MODAL_OS_DETAIL.openSettlementModal(osObj, () => rerender(true));
        } else {
          global.CTI_API.post(`/api/os/${osObj.id}/status`, { status: 'ENTREGUE' })
            .then(() => { Toast.show(`${osObj.codigo_os} entregue.`, 'ok'); rerender(true); })
            .catch((e) => Toast.show(e.message, 'danger'));
        }
      });
    }
  }

  function handleBenchHotkey(key, rerender) {
    if (latestOrders.length === 0) return false;
    const k = key.toLowerCase();
    if (k === 'j') { selectedIdx = (selectedIdx + 1) % latestOrders.length; rerender(false); return true; }
    if (k === 'k') { selectedIdx = (selectedIdx - 1 + latestOrders.length) % latestOrders.length; rerender(false); return true; }
    const cur = latestOrders[selectedIdx] || latestOrders[0];
    if (!cur) return false;
    if (k === 'p') { global.CTI_PRINTER.printOrderById(cur.id); return true; }
    if (k === ' ' && focusWorkbench) { global.CTI_MODAL_OS_DETAIL.open(cur.id, { onUpdated: () => rerender(true) }); return true; }
    if (focusWorkbench && ['1', '2', '3'].includes(k)) {
      const target = k === '1' ? 'FILA' : (k === '2' ? 'BANCADA' : 'PRONTO');
      scheduleStatusWithUndo(cur, target, rerender);
      return true;
    }
    return false;
  }

  function renderBalcaoRoute(route, container, ctx) {
    if (route === 'atendimento') return renderAtendimento(container, ctx);
    if (route === 'bancada') return renderBancada(container, true);
    if (route === 'clientes') return global.CTI_VIEW_CLIENTS.renderClientsView(container, ctx);
    if (route === 'caixa') return global.CTI_VIEW_CASH.renderCashView(container, ctx);
    if (route === 'whatsapp' || route === 'whatsapp-avisos') return global.CTI_VIEW_WHATSAPP.renderWhatsappHub(container, ctx);
    return renderAtendimento(container, ctx);
  }

  global.CTI_VIEW_BALCAO = {
    getBalcaoNavItems,
    renderBalcaoRoute,
    handleBenchHotkey,
    getLatestOrderId: () => latestOrders[selectedIdx]?.id || latestOrders[0]?.id || null
  };
})(window);
