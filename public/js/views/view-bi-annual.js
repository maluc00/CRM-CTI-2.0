(function attachBiAnnualView(global) {
  'use strict';

  function fmtMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function fmtPct(v) {
    return `${Number(v || 0).toFixed(1).replace('.', ',')}%`;
  }

  function renderHtml(data) {
    const { escapeHtml } = global.CTI_UI;
    const annual = data?.annual || {};
    const ranking = data?.ranking || [];
    const aRec = data?.a_receber || { qtd: 0, total: 0 };
    const maxRank = Math.max(1, ...ranking.map((r) => Number(r.receita || 0)));
    const domLabel = data.dominio === 'ALL' ? 'Todos' : (data.dominio === 'CUTELARIA' ? 'Cutelaria / Alicate' : 'Óptica');
    const tbl = global.CTI_ANNUAL_TABLES;

    return `
      <section class="bi-quality-pills">
        <article class="card bi-q-pill">
          <span class="eyebrow">Faturado (${data.ano})</span>
          <strong class="mono bi-q-val">${fmtMoney(annual.receita)}</strong>
          <span class="form-hint mono">${annual.pa || 0} atend. · ${annual.dt || 0} dias</span>
        </article>
        <article class="card bi-q-pill">
          <span class="eyebrow">Custos Totais</span>
          <strong class="mono bi-q-val">${fmtMoney(annual.custos)}</strong>
          <span class="form-hint mono">Insumos, taxas e despesas</span>
        </article>
        <article class="card bi-q-pill">
          <span class="eyebrow">O Que Voltou (Lucro)</span>
          <strong class="mono bi-q-val ${Number(annual.lucro || 0) >= 0 ? 'bi-delta-pos' : 'bi-delta-neg'}">${fmtMoney(annual.lucro)}</strong>
          <span class="form-hint mono">Margem ${fmtPct(annual.margem_pct)}</span>
        </article>
        <article class="card bi-q-pill" title="Saldo pendente nas OS em aberto na oficina">
          <span class="eyebrow">A Receber em Aberto</span>
          <strong class="mono bi-q-val">${fmtMoney(aRec.total)}</strong>
          <span class="form-hint mono">${aRec.qtd || 0} OS c/ saldo pendente</span>
        </article>
      </section>

      <div class="bi-annual-layout">
        ${tbl.renderMonthlyTableHtml(data, { showTrimSem: true, subtitle: 'Consolidado ao vivo + histórico importado', badgeText: domLabel })}

        <div class="auth-form" style="gap:12px;">
          ${tbl.renderQuartersAndSemestersHtml(data)}

          <section class="card bi-card">
            <strong style="font-size:13px;">Resumo Anual</strong>
            <div class="list-card-top" style="margin-top:6px;"><span>Total Anual</span><strong class="mono">${fmtMoney(annual.receita)}</strong></div>
            <div class="list-card-top"><span>Atendimentos (PA)</span><strong class="mono">${annual.pa || 0} (méd. ${fmtMoney(annual.ticket_medio)})</strong></div>
            <div class="list-card-top"><span>Dias Trabalhados (DT)</span><strong class="mono">${annual.dt || 0} (méd. ${fmtMoney(annual.media_dia)}/dia)</strong></div>
          </section>

          <section class="card bi-card">
            <strong style="font-size:13px;">Ranking de Meses</strong>
            <div class="auth-form" style="gap:5px; margin-top:6px;">
              ${ranking.slice(0, 6).map((r, i) => `
                <div style="display:flex; flex-direction:column; gap:2px;">
                  <div class="list-card-top" style="font-size:12px;">
                    <span>${i + 1}. ${escapeHtml(r.nome)}</span>
                    <strong class="mono">${fmtMoney(r.receita)}</strong>
                  </div>
                  <div class="heatmap-bar-track"><div class="heatmap-bar-fill" style="width:${Math.max(4, (r.receita / maxRank) * 100).toFixed(1)}%;"></div></div>
                </div>
              `).join('') || '<span class="form-hint">Sem faturamento registrado neste ano.</span>'}
            </div>
          </section>
        </div>
      </div>

      ${tbl.renderDomainsBreakdownHtml(data.domains_breakdown, data.ano)}
    `;
  }

  global.CTI_BI_ANNUAL = { renderHtml };
})(window);
