(function attachBiCharts(global) {
  'use strict';

  function formatMoney(v) {
    return `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function renderRevenueCurveSvg(curvaDiaria = [], pontoEquilibrio = 0) {
    if (!Array.isArray(curvaDiaria) || curvaDiaria.length === 0) {
      return '<div class="empty-state"><span>Sem dados diarios para desenhar curva.</span></div>';
    }
    const w = 680;
    const h = 210;
    const padX = 36;
    const padY = 20;
    const plotW = w - padX * 2;
    const plotH = h - padY * 2;
    const maxVal = Math.max(
      100,
      Number(pontoEquilibrio || 0),
      ...curvaDiaria.map((d) => Math.max(Number(d.acumulado || 0), Number(d.meta_acumulada || 0)))
    );

    const toX = (idx) => padX + (curvaDiaria.length <= 1 ? 0 : (idx / (curvaDiaria.length - 1)) * plotW);
    const toY = (val) => padY + plotH - (Math.max(0, Number(val || 0)) / maxVal) * plotH;

    const realPts = curvaDiaria.map((d, i) => `${toX(i).toFixed(1)},${toY(d.acumulado).toFixed(1)}`).join(' ');
    const metaPts = curvaDiaria.map((d, i) => `${toX(i).toFixed(1)},${toY(d.meta_acumulada).toFixed(1)}`).join(' ');
    const eqY = toY(pontoEquilibrio).toFixed(1);

    return `
      <div class="bi-chart-box">
        <svg class="bi-chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Curva acumulada de faturamento versus meta e break-even">
          <line x1="${padX}" y1="${padY + plotH}" x2="${w - padX}" y2="${padY + plotH}" stroke="currentColor" stroke-opacity="0.2" />
          ${pontoEquilibrio > 0 ? `<line x1="${padX}" y1="${eqY}" x2="${w - padX}" y2="${eqY}" stroke="#B45309" stroke-dasharray="5 4" stroke-width="1.4" />` : ''}
          <polyline fill="none" stroke="currentColor" stroke-opacity="0.32" stroke-dasharray="4 4" stroke-width="1.8" points="${metaPts}" />
          <polyline fill="none" stroke="var(--accent-color)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" points="${realPts}" />
          <text x="${padX}" y="13" fill="currentColor" fill-opacity="0.65" font-size="10">Topo: ${formatMoney(maxVal)}</text>
          ${pontoEquilibrio > 0 ? `<text x="${w - padX - 150}" y="${Math.max(14, Number(eqY) - 5)}" fill="#B45309" font-size="10">Break-Even: ${formatMoney(pontoEquilibrio)}</text>` : ''}
        </svg>
        <div class="list-card-top" style="margin-top:6px;">
          <span class="form-hint">Linha continua: Realizado acumulado | Tracejada cinza: Meta | Ambar: Equilibrio</span>
          <span class="form-hint mono">${curvaDiaria[0].data} -> ${curvaDiaria[curvaDiaria.length - 1].data}</span>
        </div>
      </div>
    `;
  }

  function renderWeekdayHeatmapHtml(mapaSemana = []) {
    const { escapeHtml } = global.CTI_UI;
    if (!Array.isArray(mapaSemana) || mapaSemana.length === 0) {
      return '<p class="form-hint">Sem amostra semanal disponivel neste periodo.</p>';
    }
    return `
      <div class="heatmap-grid">
        ${mapaSemana.map((d) => `
          <div class="heatmap-cell ${d.eh_pico ? 'is-peak' : ''}">
            <div class="list-card-top">
              <strong>${escapeHtml(d.label)}</strong>
              ${d.eh_pico ? '<span class="badge badge-accent">PICO</span>' : `<span class="form-hint mono">${d.intensidade_pct}%</span>`}
            </div>
            <strong class="mono">${formatMoney(d.receita_media)}/dia</strong>
            <div class="heatmap-bar-track"><div class="heatmap-bar-fill" style="width:${Math.max(4, d.intensidade_pct)}%;"></div></div>
            <span class="form-hint mono">PA med: ${d.pa_media} | ${d.dias_amostra}d</span>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderAbcBarsHtml(abc = {}) {
    const res = abc.resumo_classes || {};
    return `
      <div class="abc-summary-grid">
        ${['A', 'B', 'C'].map((cls) => {
          const info = res[cls] || {};
          const badge = cls === 'A' ? 'badge-ok' : (cls === 'B' ? 'badge-warn' : '');
          return `
            <article class="card card-pad">
              <div class="list-card-top">
                <span class="badge ${badge}">Classe ${cls}</span>
                <strong class="mono">${Number(info.pct_participacao || 0).toFixed(1)}%</strong>
              </div>
              <strong class="kpi-value mono" style="margin-top:6px;">${formatMoney(info.valor_metrica)}</strong>
              <span class="form-hint">${info.itens_count || 0} item(ns) | ${info.qnt || 0} un.</span>
            </article>
          `;
        }).join('')}
      </div>
    `;
  }

  global.CTI_BI_CHARTS = {
    renderRevenueCurveSvg,
    renderWeekdayHeatmapHtml,
    renderAbcBarsHtml
  };
})(window);
