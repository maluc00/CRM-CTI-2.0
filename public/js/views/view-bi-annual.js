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
    const months = data?.months || [];
    const quarters = data?.quarters || [];
    const semesters = data?.semesters || [];
    const annual = data?.annual || {};
    const ranking = data?.ranking || [];
    const aRec = data?.a_receber || { qtd: 0, total: 0 };
    const domRows = data?.domains_breakdown || [];
    const maxRank = Math.max(1, ...ranking.map((r) => Number(r.receita || 0)));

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
        <section class="card bi-card">
          <div class="list-card-top" style="margin-bottom:8px;">
            <div>
              <strong>Fechamento Mensal — ${data.ano}</strong>
              <span class="form-hint">Consolidado ao vivo + histórico importado</span>
            </div>
            <span class="badge mono">${escapeHtml(data.dominio === 'ALL' ? 'Todos' : (data.dominio === 'CUTELARIA' ? 'Cutelaria / Alicate' : 'Óptica'))}</span>
          </div>
          <div class="table-wrap">
            <table class="data-table bi-annual-table">
              <thead>
                <tr>
                  <th>Mês</th><th>DT</th><th>Trim.</th><th>Sem.</th><th>PA</th>
                  <th>Total Mês</th><th>Méd. Mês</th><th>Custo</th><th>Lucro</th><th>Margem</th>
                </tr>
              </thead>
              <tbody>
                ${months.map((m) => `
                  <tr class="${m.receita <= 0 ? 'is-muted-row' : ''}">
                    <td><strong>${escapeHtml(m.nome)}</strong></td>
                    <td class="mono">${m.dt}</td>
                    <td class="mono">${m.trimestre}º</td>
                    <td class="mono">${m.semestre}º</td>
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
                  <td class="mono"><strong>${annual.dt || 0}</strong></td>
                  <td class="mono">—</td>
                  <td class="mono">—</td>
                  <td class="mono"><strong>${annual.pa || 0}</strong></td>
                  <td class="mono"><strong>${fmtMoney(annual.receita)}</strong></td>
                  <td class="mono"><strong>${fmtMoney(annual.ticket_medio)}</strong></td>
                  <td class="mono"><strong>${fmtMoney(annual.custos)}</strong></td>
                  <td class="mono"><strong>${fmtMoney(annual.lucro)}</strong></td>
                  <td class="mono"><strong>${fmtPct(annual.margem_pct)}</strong></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        <div class="auth-form" style="gap:12px;">
          <section class="card bi-card">
            <strong style="font-size:13px;">Total por Trimestre</strong>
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
            <strong style="font-size:13px;">Total por Semestre</strong>
            <div class="table-wrap" style="margin-top:6px;">
              <table class="data-table">
                <thead><tr><th>Sem.</th><th>Total</th><th>PA</th><th>Média</th></tr></thead>
                <tbody>
                  ${semesters.map((s) => `<tr><td><strong>${escapeHtml(s.label)}</strong></td><td class="mono">${fmtMoney(s.receita)}</td><td class="mono">${s.pa}</td><td class="mono">${fmtMoney(s.ticket_medio)}</td></tr>`).join('')}
                </tbody>
              </table>
            </div>
          </section>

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

      ${domRows.length > 0 ? `
        <section class="card bi-card">
          <strong style="font-size:13px;">Comparativo por Área — ${data.ano}</strong>
          <div class="table-wrap" style="margin-top:6px;">
            <table class="data-table">
              <thead><tr><th>Área</th><th>PA</th><th>Faturado</th><th>Custos</th><th>Lucro</th></tr></thead>
              <tbody>
                ${domRows.map((d) => `
                  <tr class="${d.dominio === 'ALL' ? 'bi-annual-total-row' : ''}">
                    <td><strong>${escapeHtml(d.label)}</strong></td>
                    <td class="mono">${d.pa}</td>
                    <td class="mono">${fmtMoney(d.receita)}</td>
                    <td class="mono">${fmtMoney(d.custos)}</td>
                    <td class="mono">${fmtMoney(d.lucro)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>
      ` : ''}
    `;
  }

  global.CTI_BI_ANNUAL = { renderHtml };
})(window);
