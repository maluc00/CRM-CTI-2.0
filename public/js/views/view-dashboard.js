(function attachDashboardView(global) {
  'use strict';

  const REASON_META = {
    URGENTE: { label: 'URGENTE', badge: 'badge-danger' },
    GARANTIA: { label: 'GARANTIA', badge: 'badge-warn' },
    PRONTO_SEM_AVISO: { label: 'PRONTO S/ AVISO', badge: 'badge-accent' },
    AGUARDANDO_RETIRADA: { label: 'P/ RETIRADA', badge: 'badge-ok' },
    AGUARDANDO_PECA: { label: 'EM PRODUÇÃO', badge: 'badge-warn' },
    EM_ANDAMENTO: { label: 'OFICINA', badge: '' }
  };

  const STATUS_LABELS = {
    FILA: 'Na Fila',
    BANCADA: 'Em Produção',
    AGUARDANDO_PECA: 'Em Produção',
    PRONTO: 'Pronto'
  };

  const SEMAFORO_LABELS = {
    CONFORTAVEL: 'Confortável',
    APERTO: 'Aperto',
    RISCO: 'Risco'
  };

  let queueFilter = '';
  let lastDashboardData = null;

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function formatPct(v) {
    return `${Number(v || 0).toFixed(1).replace('.', ',')}%`;
  }

  function formatDateBr(iso) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateBr(iso) : (iso || '');
  }

  function canonicalText(v) {
    return global.CTI_FMT ? global.CTI_FMT.canonicalKey(v) : String(v || '').toLowerCase();
  }

  function formatOpenAge(dias) {
    const d = Math.max(0, Number(dias || 0));
    if (d === 0) return 'Aberta hoje';
    if (d === 1) return 'Aberta há 1 dia';
    return `Aberta há ${d} dias`;
  }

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
            <button type="button" class="btn btn-sm" data-dash-nav="bi" data-dash-tab="dre">Abrir Super BI</button>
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
          <button type="button" class="btn btn-sm" data-dash-nav="catalogo" data-dash-tab="estoque">Abrir Estoque / BOM</button>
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
    const { escapeHtml } = global.CTI_UI;
    const q = canonicalText(queueFilter);
    const filtered = q
      ? queue.filter((os) => {
          const rm = REASON_META[os.motivo_atencao] || REASON_META.EM_ANDAMENTO;
          const stLabel = STATUS_LABELS[os.status] || os.status;
          return canonicalText(`${os.codigo_os} ${os.cliente_nome} ${os.servicos} ${os.marca_modelo} ${rm.label} ${stLabel}`).includes(q);
        })
      : queue;

    if (filtered.length === 0) {
      return `
        <div class="empty-state">
          <span>${q ? 'Nenhuma OS na fila corresponde ao filtro digitado.' : 'Nenhuma OS pendente na fila de atenção neste momento.'}</span>
          ${q ? '<button type="button" class="btn btn-sm" id="dash-clear-filter">Limpar Filtro</button>' : ''}
        </div>
      `;
    }

    return `
      <div class="list-cards" style="display:flex; flex-direction:column; gap:8px;">
        ${filtered.map((os) => {
          const rm = REASON_META[os.motivo_atencao] || REASON_META.EM_ANDAMENTO;
          const showStatusBadge = os.motivo_atencao === 'URGENTE' || os.motivo_atencao === 'GARANTIA' || os.motivo_atencao === 'EM_ANDAMENTO';
          const statusLabel = STATUS_LABELS[os.status] || os.status;
          const hasBalance = Number(os.saldo_devedor) > 0.009;
          return `
            <div class="dash-attention-item" data-open-os="${os.id}">
              <div class="dash-attention-main">
                <div class="module-actions" style="gap:8px;">
                  <strong class="mono">${escapeHtml(os.codigo_os)}</strong>
                  <span class="badge ${rm.badge}">${rm.label}</span>
                  ${showStatusBadge ? `<span class="badge">${escapeHtml(statusLabel)}</span>` : ''}
                </div>
                <div><strong>${escapeHtml(os.cliente_nome)}</strong> — ${escapeHtml(os.servicos)}</div>
                <span class="form-hint">${escapeHtml(os.marca_modelo)} | ${formatOpenAge(os.dias_em_aberto)}</span>
              </div>
              <div class="dash-attention-actions">
                <strong class="mono ${hasBalance ? 'dash-balance-due' : ''}">${hasBalance ? `Falta ${formatMoney(os.saldo_devedor)}` : formatMoney(os.valor_total)}</strong>
                <button type="button" class="btn btn-sm" data-dash-print="${os.id}">Imprimir</button>
                ${os.status === 'PRONTO' && !os.ja_avisado_wpp ? (os.pode_avisar_wpp !== false
                  ? `<button type="button" class="btn btn-sm" data-dash-wpp="${os.id}">Avisar</button>`
                  : '<span class="badge" title="Telefone fixo ou cadastro sem WhatsApp">Sem WPP</span>') : ''}
                ${os.status === 'PRONTO' ? `
                  <button type="button" class="btn btn-sm btn-accent" data-dash-deliver="${os.id}">${hasBalance ? 'Quitar e Entregar' : 'Entregar'}</button>
                ` : ''}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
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
    const emExecucao = Number(k.em_bancada || 0) + Number(k.aguardando_peca || 0);
    const totalEmAberto = Number(k.total_em_aberto ?? queue.length);
    const showSeeAll = totalEmAberto > queue.length;

    return `
      <section class="dash-kpi-grid">
        <button type="button" class="card kpi-card dash-kpi-btn" data-dash-nav="bancada" data-dash-tab="ativa">
          <span class="eyebrow">Na Fila</span>
          <strong class="kpi-value mono">${k.na_fila || 0}</strong>
          <span class="kpi-foot">Aguardando iniciar na bancada</span>
        </button>
        <button type="button" class="card kpi-card dash-kpi-btn" data-dash-nav="bancada" data-dash-tab="ativa">
          <span class="eyebrow">Em Produção</span>
          <strong class="kpi-value mono">${emExecucao}</strong>
          <span class="kpi-foot">${emExecucao} ordem(ns) em bancada</span>
        </button>
        <button type="button" class="card kpi-card dash-kpi-btn" data-dash-nav="whatsapp">
          <span class="eyebrow">Prontos p/ Retirada</span>
          <strong class="kpi-value mono">${k.prontos_retirada || 0}</strong>
          <span class="kpi-foot">${k.prontos_sem_aviso_wpp || 0} sem aviso no WhatsApp</span>
        </button>
        <button type="button" class="card kpi-card dash-kpi-btn" data-dash-nav="bancada" data-dash-tab="historico">
          <span class="eyebrow">Entregas Hoje</span>
          <strong class="kpi-value mono">${k.entregas_hoje || 0}</strong>
          <span class="kpi-foot">Finalizados em ${escapeHtml(formatDateBr(op.data_referencia) || '')}</span>
        </button>
      </section>

      <section class="card card-pad auth-form">
        <div class="dash-queue-header">
          <div>
            <strong>Fila de Atenção & Retirada</strong>
            <p class="form-hint">Prioridade para urgências, garantias e serviços prontos para entrega.</p>
          </div>
          <div class="dash-queue-tools">
            <input id="dash-queue-filter" class="form-control dash-queue-filter" type="search" placeholder="Filtrar fila rápida..." value="${escapeHtml(queueFilter)}" />
            ${showSeeAll
              ? `<span class="badge mono">Top ${queue.length} de ${totalEmAberto}</span><button type="button" class="btn btn-sm" data-dash-nav="bancada" data-dash-tab="ativa">Ver todas</button>`
              : `<span class="badge mono">${queue.length} em aberto</span>`}
            <button type="button" class="btn btn-accent btn-sm" id="dash-btn-nova-os"><span class="icon">${icon('plus')}</span><span>Nova OS</span><span class="kbd">F4</span></button>
          </div>
        </div>
        <div id="dash-queue-mount">${buildQueueHtml(queue)}</div>
      </section>

      ${isGestao ? renderExecutiveSection(data.executive, isMobile) : ''}
    `;
  }

  function bindDashboardRoot(rootEl, getContext) {
    if (rootEl.dataset.dashBound === '1') return;
    rootEl.dataset.dashBound = '1';

    rootEl.addEventListener('input', (ev) => {
      if (ev.target && ev.target.id === 'dash-queue-filter') {
        queueFilter = ev.target.value;
        const mount = rootEl.querySelector('#dash-queue-mount');
        const queue = lastDashboardData?.operational?.attention_queue || [];
        if (mount && global.CTI_DOM) global.CTI_DOM.morphHtml(mount, buildQueueHtml(queue));
      }
    });

    rootEl.addEventListener('click', async (ev) => {
      const { container, ctx, reloadSilent } = getContext();
      const { Toast } = global.CTI_UI;
      const queue = lastDashboardData?.operational?.attention_queue || [];

      if (ev.target.closest('#dash-clear-filter')) {
        queueFilter = '';
        const inp = rootEl.querySelector('#dash-queue-filter');
        if (inp) inp.value = '';
        const mount = rootEl.querySelector('#dash-queue-mount');
        if (mount && global.CTI_DOM) global.CTI_DOM.morphHtml(mount, buildQueueHtml(queue));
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
        if (targetTab && global.CTI_STATE?.setState) {
          global.CTI_STATE.setState({ navTabTarget: { route: targetRoute, tab: targetTab } });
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
        if (!osObj) return;
        if (Number(osObj.saldo_devedor) > 0.009) {
          global.CTI_MODAL_OS_DETAIL.openSettlementModal(osObj, reloadSilent);
        } else {
          deliverBtn.disabled = true;
          try {
            await global.CTI_API.post(`/api/os/${osObj.id}/status`, { status: 'ENTREGUE' });
            Toast.show(`${osObj.codigo_os} entregue.`, 'ok');
            reloadSilent();
          } catch (err) {
            Toast.show(err.message, 'danger');
            deliverBtn.disabled = false;
          }
        }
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
    const dom = state.domainFilter && state.domainFilter !== 'ALL' ? state.domainFilter : 'ALL';
    const existingRoot = container.querySelector('#dash-root');

    if (!ctx.silent && !existingRoot) {
      container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando atendimento e pulso da oficina...');
    }

    try {
      const data = await global.CTI_API.get(`/api/dashboard/pulse?dominio=${encodeURIComponent(dom)}`);
      lastDashboardData = data;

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
      Toast.show(err.message, 'danger');
      if (!existingRoot) {
        container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
      }
    }
  }

  global.CTI_VIEW_DASHBOARD = {
    renderDashboardView,
    getLatestQueueOrderId: () => lastDashboardData?.operational?.ultima_os_id || lastDashboardData?.operational?.attention_queue?.[0]?.id || null
  };
})(window);
