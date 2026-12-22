(function attachAnnualTablesUtil(global) {
  'use strict';

  function fmtMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function fmtPct(v) {
    return `${Number(v || 0).toFixed(1).replace('.', ',')}%`;
  }

  function renderMonthlyTableHtml(ann, opts = {}) {
    const { escapeHtml } = global.CTI_UI;
    const months = ann?.months || [];
    const total = ann?.annual || {};
    const showTrimSem = Boolean(opts.showTrimSem);
    const badgeHtml = opts.badgeText ? `<span class="badge mono">${escapeHtml(opts.badgeText)}</span>` : '<span class="form-hint">Consolidado ao vivo + histórico</span>';

    return `
      <section class="card bi-card">
        <div class="list-card-top" style="margin-bottom:8px;">
          <div>
            <strong>Fechamento Mensal — ${ann.ano}</strong>
            ${opts.subtitle ? `<span class="form-hint">${escapeHtml(opts.subtitle)}</span>` : ''}
          </div>
          ${badgeHtml}
        </div>
        <div class="table-wrap">
          <table class="data-table bi-annual-table">
            <thead>
              <tr>
                <th>Mês</th><th>DT</th>
                ${showTrimSem ? '<th>Trim.</th><th>Sem.</th>' : ''}
                <th>PA</th><th>Faturado</th><th>Média</th><th>Custo</th><th>Lucro</th><th>Margem</th>
              </tr>
            </thead>
            <tbody>
              ${months.map((m) => `
                <tr class="${m.receita <= 0 ? 'is-muted-row' : ''}">
                  <td><strong>${escapeHtml(m.nome)}</strong></td>
                  <td class="mono">${m.dt}</td>
                  ${showTrimSem ? `<td class="mono">${m.trimestre}º</td><td class="mono">${m.semestre}º</td>` : ''}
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
                ${showTrimSem ? '<td class="mono">—</td><td class="mono">—</td>' : ''}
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
    `;
  }

  function renderQuartersAndSemestersHtml(ann) {
    const { escapeHtml } = global.CTI_UI;
    const quarters = ann?.quarters || [];
    const semesters = ann?.semesters || [];
    return `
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
    `;
  }

  function renderDomainsBreakdownHtml(domRows = [], ano = '') {
    if (!Array.isArray(domRows) || domRows.length === 0) return '';
    const { escapeHtml } = global.CTI_UI;
    return `
      <section class="card bi-card">
        <strong style="font-size:13px;">Comparativo por Área${ano ? ` — ${ano}` : ''}</strong>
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
    `;
  }

  global.CTI_ANNUAL_TABLES = {
    renderMonthlyTableHtml,
    renderQuartersAndSemestersHtml,
    renderDomainsBreakdownHtml
  };
})(window);
