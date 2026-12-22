(function attachClosingSummaryView(global) {
  'use strict';

  const uiState = {
    period: 'month',
    ref: '',
    dominio: 'ALL'
  };

  function fmtMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function fmtPct(v) {
    return `${Number(v || 0).toFixed(1).replace('.', ',')}%`;
  }

  function fmtNum(v) {
    const n = Number(v || 0);
    return Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ',');
  }

  function buildQueryParams() {
    const qs = new URLSearchParams({ period: uiState.period, dominio: uiState.dominio });
    if (uiState.ref) {
      qs.set('ref', uiState.ref);
      if (uiState.period === 'year') qs.set('year', uiState.ref.slice(0, 4));
    }
    return qs;
  }

  function renderPeriodTablesHtml(data, escapeHtml) {
    if (data.annual_data) {
      const ann = data.annual_data;
      const months = ann.months || [];
      const quarters = ann.quarters || [];
      const semesters = ann.semesters || [];
      const total = ann.annual || {};
      const domRows = ann.domains_breakdown || [];
      return `
        <div class="bi-annual-layout">
          <section class="card bi-card">
            <div class="list-card-top" style="margin-bottom:8px;">
              <strong>Fechamento Mensal — ${ann.ano}</strong>
              <span class="form-hint">Consolidado ao vivo + histórico</span>
            </div>
            <div class="table-wrap">
              <table class="data-table bi-annual-table">
                <thead>
                  <tr><th>Mês</th><th>DT</th><th>PA</th><th>Faturado</th><th>Média</th><th>Custo</th><th>Lucro</th><th>Margem</th></tr>
                </thead>
                <tbody>
                  ${months.map((m) => `
                    <tr class="${m.receita <= 0 ? 'is-muted-row' : ''}">
                      <td><strong>${escapeHtml(m.nome)}</strong></td>
                      <td class="mono">${m.dt}</td>
                      <td class="mono">${m.pa}</td>
                      <td class="mono"><strong>${fmtMoney(m.receita)}</strong></td>
                      <td class="mono">${fmtMoney(m.ticket_medio)}</td>
                      <td class="mono">${fmtMoney(m.custos)}</td>
                      <td class="mono ${m.lucro < 0 ? 'bi-delta-neg' : (m.lucro > 0 ? 'bi-delta-pos' : '')}">${fmtMoney(m.lucro)}</td>
                      <td class="mono">${fmtPct(m.margem_pct)}</td>
                    </tr>
                  `).join('')}
                </tbody>
                <tfoot>
                  <tr class="bi-annual-total-row">
                    <td><strong>TOTAL</strong></td>
                    <td class="mono"><strong>${total.dt || 0}</strong></td>
                    <td class="mono"><strong>${total.pa || 0}</strong></td>
                    <td class="mono"><strong>${fmtMoney(total.receita)}</strong></td>
                    <td class="mono"><strong>${fmtMoney(total.ticket_medio)}</strong></td>
                    <td class="mono"><strong>${fmtMoney(total.custos)}</strong></td>
                    <td class="mono"><strong>${fmtMoney(total.lucro)}</strong></td>
                    <td class="mono"><strong>${fmtPct(total.margem_pct)}</strong></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          <div class="auth-form" style="gap:12px;">
            <section class="card bi-card">
              <strong style="font-size:13px;">Trimestres</strong>
              <div class="table-wrap" style="margin-top:6px;">
                <table class="data-table">
                  <thead><tr><th>Trim.</th><th>Total</th><th>PA</th><th>Média</th></tr></thead>
                  <tbody>
                    ${quarters.map((q) => `<tr><td><strong>${escapeHtml(q.label)}</strong></td><td class="mono">${fmtMoney(q.receita)}</td><td class="mono">${q.pa}</td><td class="mono">${fmtMoney(q.ticket_medio)}</td></tr>`).join('')}
                  </tbody>
                </table>
              </div>
            </section>
            <section class="card bi-card">
              <strong style="font-size:13px;">Semestres</strong>
              <div class="table-wrap" style="margin-top:6px;">
                <table class="data-table">
                  <thead><tr><th>Sem.</th><th>Total</th><th>PA</th><th>Média</th></tr></thead>
                  <tbody>
                    ${semesters.map((s) => `<tr><td><strong>${escapeHtml(s.label)}</strong></td><td class="mono">${fmtMoney(s.receita)}</td><td class="mono">${s.pa}</td><td class="mono">${fmtMoney(s.ticket_medio)}</td></tr>`).join('')}
                  </tbody>
                </table>
              </div>
            </section>
            ${domRows.length > 0 ? `
              <section class="card bi-card">
                <strong style="font-size:13px;">Comparativo por Área</strong>
                <div class="table-wrap" style="margin-top:6px;">
                  <table class="data-table">
                    <thead><tr><th>Área</th><th>PA</th><th>Faturado</th><th>Lucro</th></tr></thead>
                    <tbody>
                      ${domRows.map((d) => `<tr><td><strong>${escapeHtml(d.label)}</strong></td><td class="mono">${d.pa}</td><td class="mono">${fmtMoney(d.receita)}</td><td class="mono">${fmtMoney(d.lucro)}</td></tr>`).join('')}
                    </tbody>
                  </table>
                </div>
              </section>
            ` : ''}
          </div>
        </div>
      `;
    }

    const days = data.daily_breakdown || [];
    if (days.length === 0) {
      return `
        <section class="card card-pad">
          <div class="empty-state"><strong>Sem movimento neste período</strong><span>Escolha outro período ou lance uma ordem/venda para ver os totais diários.</span></div>
        </section>
      `;
    }
    const maxDay = Math.max(1, ...days.map((d) => Number(d.receita || 0)));
    return `
      <section class="card bi-card">
        <div class="list-card-top" style="margin-bottom:8px;">
          <strong>Movimento Dia a Dia</strong>
          <span class="form-hint">${days.length} dia(s) com atividade</span>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Data</th><th>Dia</th><th>Atend. (PA)</th><th>Serviços</th><th style="width:36%;">Entrada</th></tr></thead>
            <tbody>
              ${days.map((d) => {
                const w = Math.max(2, Math.round((Number(d.receita || 0) / maxDay) * 100));
                return `
                  <tr>
                    <td class="mono"><strong>${escapeHtml(d.data_br)}</strong></td>
                    <td>${escapeHtml(d.dia_semana)}</td>
                    <td class="mono">${d.pa}</td>
                    <td class="mono">${d.qnt}</td>
                    <td>
                      <div class="closing-bar-cell">
                        <div class="closing-bar-track"><div class="closing-bar-fill" style="width:${w}%;"></div></div>
                        <strong class="mono">${fmtMoney(d.receita)}</strong>
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderRankingHtml(ranking, escapeHtml) {
    const items = Array.isArray(ranking) ? ranking : [];
    const maxVal = Math.max(1, ...items.map((x) => Number(x.valor_total || 0)));
    return `
      <section class="card bi-card">
        <div class="list-card-top" style="margin-bottom:8px;">
          <div>
            <strong>Ranking de Serviços</strong>
            <span class="form-hint">Agrupado sem duplicidades (nome canônico)</span>
          </div>
          <span class="badge mono">${items.length} item(ns)</span>
        </div>
        ${items.length === 0
          ? '<p class="form-hint">Nenhum serviço faturado no período selecionado.</p>'
          : `
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>#</th><th>Serviço</th><th>Qtd</th><th>Valor Total</th><th>Média</th><th style="width:20%;">% da Receita</th></tr></thead>
                <tbody>
                  ${items.map((s) => {
                    const w = Math.max(2, Math.round((Number(s.valor_total || 0) / maxVal) * 100));
                    return `
                      <tr>
                        <td class="mono">${s.rank}</td>
                        <td><strong>${escapeHtml(s.servico)}</strong></td>
                        <td class="mono">${fmtNum(s.qnt)}</td>
                        <td class="mono"><strong>${fmtMoney(s.valor_total)}</strong></td>
                        <td class="mono">${fmtMoney(s.ticket_medio)}</td>
                        <td>
                          <div class="closing-bar-cell">
                            <div class="closing-bar-track"><div class="closing-bar-fill" style="width:${w}%;"></div></div>
                            <span class="mono">${fmtPct(s.pct_receita)}</span>
                          </div>
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          `}
      </section>
    `;
  }

  function renderDeltaTag(val) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return '';
    const n = Number(val);
    const cls = n >= 0 ? 'bi-delta-pos' : 'bi-delta-neg';
    const sign = n > 0 ? '+' : '';
    return `<span class="mono ${cls}" style="font-size:11px; font-weight:600;">${sign}${n.toFixed(1).replace('.', ',')}% vs ant.</span>`;
  }

  function renderPaymentsTableHtml(meios, escapeHtml) {
    const rows = (meios?.list || []).filter((m) => m.bruto > 0 || m.taxas > 0 || m.qtd > 0);
    if (!rows.length) return '';
    return `
      <section class="card bi-card">
        <div class="list-card-top" style="margin-bottom:8px;">
          <strong>Meios de Pagamento & Taxas</strong>
          <span class="form-hint mono">Total taxas: ${fmtMoney(meios.total_taxas || 0)}</span>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Modalidade</th><th>Qtd</th><th>Bruto</th><th>Taxas</th><th>Líquido</th></tr></thead>
            <tbody>
              ${rows.map((m) => `
                <tr>
                  <td><strong>${escapeHtml(m.label)}</strong></td>
                  <td class="mono">${m.qtd}</td>
                  <td class="mono">${fmtMoney(m.bruto)}</td>
                  <td class="mono">${m.taxas > 0 ? `- ${fmtMoney(m.taxas)}` : '—'}</td>
                  <td class="mono"><strong>${fmtMoney(m.liquido)}</strong></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderSummaryHtml(data) {
    const { escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const p = data.periodo || {};
    const ind = data.indicadores || {};
    const cmp = data.comparativo_anterior || {};
    const isHybrid = data.operation_mode === 'HYBRID';
    const periods = [
      { id: 'week', label: 'Semanal' },
      { id: 'fortnight', label: 'Quinzenal' },
      { id: 'month', label: 'Mensal' },
      { id: 'year', label: 'Anual' }
    ];

    return `
      <div class="closing-toolbar card card-pad">
        <div class="closing-period-group" role="tablist" aria-label="Recorte de fechamento">
          ${periods.map((item) => `
            <button type="button" class="chip-btn ${uiState.period === item.id ? 'is-active' : ''}" data-cls-period="${item.id}">${item.label}</button>
          `).join('')}
        </div>

        <div class="closing-nav-group">
          <button type="button" class="btn btn-sm" data-cls-nav="${escapeHtml(p.prev_ref || '')}" title="Período anterior">&larr;</button>
          <strong class="closing-period-label">${escapeHtml(p.label || '')}</strong>
          <button type="button" class="btn btn-sm" data-cls-nav="${escapeHtml(p.next_ref || '')}" title="Próximo período">&rarr;</button>
        </div>

        <div class="module-actions" style="gap:8px; flex-wrap:wrap;">
          ${isHybrid ? `
            <select id="cls-dom-select" class="form-select" style="min-height:34px; width:auto;">
              <option value="ALL" ${uiState.dominio === 'ALL' ? 'selected' : ''}>Todas as áreas</option>
              <option value="OPTICA" ${uiState.dominio === 'OPTICA' ? 'selected' : ''}>Óptica</option>
              <option value="CUTELARIA" ${uiState.dominio === 'CUTELARIA' ? 'selected' : ''}>Cutelaria</option>
            </select>
          ` : ''}
          <button type="button" class="btn btn-sm" id="btn-cls-ai" title="Abrir Assistente IA com este fechamento">
            <span class="icon">${icon('bolt')}</span><span>Resumir em 3 pontos</span>
          </button>
          <button type="button" class="btn btn-accent btn-sm" id="btn-cls-pdf">
            <span class="icon">${icon('download')}</span><span>Exportar PDF</span>
          </button>
        </div>
      </div>

      <section class="dash-kpi-grid">
        <article class="card kpi-card">
          <span class="eyebrow">Faturado</span>
          <strong class="kpi-value mono">${fmtMoney(ind.faturado)}</strong>
          <span class="kpi-foot mono">${ind.pa || 0} atend. · ${ind.dt || 0} dia(s) ${renderDeltaTag(cmp.delta_faturado_pct)}</span>
        </article>
        <article class="card kpi-card">
          <span class="eyebrow">Custos Totais</span>
          <strong class="kpi-value mono">${fmtMoney(ind.custos)}</strong>
          <span class="kpi-foot mono">Taxas: ${fmtMoney(ind.taxas_maquininha)}</span>
        </article>
        <article class="card kpi-card">
          <span class="eyebrow">Sobrou no Bolso</span>
          <strong class="kpi-value mono ${Number(ind.lucro_liquido || 0) >= 0 ? 'bi-delta-pos' : 'bi-delta-neg'}">${fmtMoney(ind.lucro_liquido)}</strong>
          <span class="kpi-foot mono">Margem real: ${fmtPct(ind.margem_pct)} ${renderDeltaTag(cmp.delta_lucro_pct)}</span>
        </article>
        <article class="card kpi-card">
          <span class="eyebrow">Média Diária</span>
          <strong class="kpi-value mono">${fmtMoney(ind.media_diaria_entrada)}</strong>
          <span class="kpi-foot mono">${fmtNum(ind.media_diaria_pa)} atend./dia</span>
        </article>
      </section>

      <section class="closing-mini-strip card card-pad">
        <div><span class="form-hint">Ticket Médio</span><strong class="mono">${fmtMoney(ind.ticket_medio)}</strong></div>
        <div><span class="form-hint">Taxa de Retorno</span><strong class="mono">${fmtPct(ind.taxa_retorno_clientes_pct)}</strong><span class="form-hint">${ind.clientes_recorrentes || 0}/${ind.clientes_atendidos || 0}</span></div>
        <div><span class="form-hint">Top 3 Serviços</span><strong class="mono">${fmtPct(ind.concentracao_top3_pct)}</strong></div>
        <div><span class="form-hint">Insumos (BOM)</span><strong class="mono">${fmtMoney(ind.custo_bom)}</strong></div>
        <div><span class="form-hint">Despesas Fixas</span><strong class="mono">${fmtMoney(ind.despesas_fixas)}</strong></div>
      </section>

      <div id="cls-insights-mount"></div>

      ${renderPeriodTablesHtml(data, escapeHtml)}
      ${renderPaymentsTableHtml(data.meios_pagamento, escapeHtml)}
      ${renderRankingHtml(data.ranking_servicos, escapeHtml)}
    `;
  }

  async function renderClosingSummary(container) {
    const { escapeHtml, Toast } = global.CTI_UI;
    container.innerHTML = global.CTI_UI.renderViewSkeleton('Calculando fechamento e resumo...');

    try {
      const data = await global.CTI_API.get(`/api/closing/summary?${buildQueryParams().toString()}`);
      if (!uiState.ref && data?.periodo?.ref) uiState.ref = data.periodo.ref;
      container.innerHTML = `<div class="auth-form" style="gap:14px;">${renderSummaryHtml(data)}</div>`;
      global.CTI_INSIGHTS_STRIP?.renderInto(container.querySelector('#cls-insights-mount'), {
        modulo: 'FECHAMENTO',
        period: uiState.period,
        ref: data?.periodo?.ref || uiState.ref,
        dominio: uiState.dominio,
        maxItems: 2
      });

      for (const btn of container.querySelectorAll('[data-cls-period]')) {
        btn.addEventListener('click', () => {
          uiState.period = btn.getAttribute('data-cls-period') || 'month';
          uiState.ref = '';
          renderClosingSummary(container);
        });
      }
      for (const btn of container.querySelectorAll('[data-cls-nav]')) {
        btn.addEventListener('click', () => {
          const nextRef = btn.getAttribute('data-cls-nav');
          if (!nextRef) return;
          uiState.ref = nextRef;
          renderClosingSummary(container);
        });
      }
      container.querySelector('#cls-dom-select')?.addEventListener('change', (ev) => {
        uiState.dominio = ev.target.value || 'ALL';
        renderClosingSummary(container);
      });
      container.querySelector('#btn-cls-ai')?.addEventListener('click', () => {
        global.CTI_AI_ASSISTANT?.open({
          modulo: 'FECHAMENTO',
          query: { mode: uiState.period === 'year' ? 'YEAR' : 'CUSTOM', start: data?.periodo?.start, end: data?.periodo?.end, year: data?.periodo?.year, dominio: uiState.dominio },
          autoAsk: 'Resuma este fechamento em 3 pontos objetivos: o que melhorou, o que pesou no custo e 1 ação prática.'
        });
      });
      container.querySelector('#btn-cls-pdf')?.addEventListener('click', () => {
        const url = `/api/closing/export/pdf?${buildQueryParams().toString()}`;
        window.open(url, '_blank', 'noopener');
        Toast.show('Gerando PDF de fechamento...', 'info', 2200);
      });
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  global.CTI_VIEW_CLOSING_SUMMARY = { renderClosingSummary };
})(window);
