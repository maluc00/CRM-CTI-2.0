(function attachBiCharts(global) {
  'use strict';

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function formatDateBr(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateBr(v) : String(v || '-');
  }

  function formatPct(v, decimals = 1) {
    return `${Number(v || 0).toFixed(decimals).replace('.', ',')}%`;
  }

  function renderRevenueCurveSvg(curvaDiaria = [], pontoEquilibrio = 0) {
    const { escapeHtml } = global.CTI_UI;
    if (!Array.isArray(curvaDiaria) || curvaDiaria.length === 0) {
      return '<div class="empty-state"><span>Sem dados diários para desenhar curva.</span></div>';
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
    const firstX = toX(0).toFixed(1);
    const lastX = toX(curvaDiaria.length - 1).toFixed(1);
    const baseAxisY = (padY + plotH).toFixed(1);
    const areaPath = `M ${firstX},${baseAxisY} L ${realPts.replace(/ /g, ' L ')} L ${lastX},${baseAxisY} Z`;
    const eqYNum = toY(pontoEquilibrio);
    const eqY = eqYNum.toFixed(1);
    const eqLabelY = (eqYNum < 28 ? eqYNum + 12 : eqYNum - 5).toFixed(1);
    const showDots = curvaDiaria.length <= 35;
    const lastPt = curvaDiaria[curvaDiaria.length - 1];
    const pointMarkers = curvaDiaria.map((d, i) => {
      const cx = toX(i).toFixed(1);
      const cy = toY(d.acumulado).toFixed(1);
      const tip = `${escapeHtml(formatDateBr(d.data))}: Realizado ${formatMoney(d.acumulado)} | Meta ${formatMoney(d.meta_acumulada)}`;
      return `<circle cx="${cx}" cy="${cy}" r="${showDots ? '3' : '6'}" fill="${showDots ? 'var(--accent-color)' : 'transparent'}" stroke="${showDots ? 'var(--bg-card)' : 'none'}" stroke-width="1.2"><title>${tip}</title></circle>`;
    }).join('');

    const gridLines = [0.25, 0.5, 0.75].map((f) => {
      const gy = (padY + plotH * (1 - f)).toFixed(1);
      return `<line x1="${padX}" y1="${gy}" x2="${w - padX}" y2="${gy}" stroke="currentColor" stroke-opacity="0.08" />`;
    }).join('');

    return `
      <div class="bi-chart-box">
        <svg class="bi-chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Curva acumulada de faturamento versus meta e break-even">
          <defs>
            <linearGradient id="biAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="var(--accent-color)" stop-opacity="0.26" />
              <stop offset="100%" stop-color="var(--accent-color)" stop-opacity="0.01" />
            </linearGradient>
          </defs>
          ${gridLines}
          <line x1="${padX}" y1="${baseAxisY}" x2="${w - padX}" y2="${baseAxisY}" stroke="currentColor" stroke-opacity="0.2" />
          ${pontoEquilibrio > 0 ? `<line x1="${padX}" y1="${eqY}" x2="${w - padX}" y2="${eqY}" stroke="var(--status-warn)" stroke-dasharray="5 4" stroke-width="1.4" />` : ''}
          <path class="bi-anim-area" d="${areaPath}" fill="url(#biAreaGrad)" />
          <polyline fill="none" stroke="currentColor" stroke-opacity="0.32" stroke-dasharray="4 4" stroke-width="1.7" points="${metaPts}" />
          <polyline class="bi-anim-line" pathLength="1000" fill="none" stroke="var(--accent-color)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" points="${realPts}" />
          ${pointMarkers}
          <circle cx="${lastX}" cy="${toY(lastPt.acumulado).toFixed(1)}" r="5" fill="var(--accent-color)" fill-opacity="0.24" />
          <text x="${padX}" y="13" fill="currentColor" fill-opacity="0.65" font-size="10">Topo: ${formatMoney(maxVal)}</text>
          ${pontoEquilibrio > 0 ? `<text x="${w - padX}" y="${eqLabelY}" text-anchor="end" fill="var(--status-warn)" font-size="10" font-weight="600">Equilíbrio: ${formatMoney(pontoEquilibrio)}</text>` : ''}
        </svg>
        <div class="list-card-top" style="margin-top:4px;">
          <span class="form-hint">Realizado acumulado vs Meta (tracejada) e Equilíbrio (âmbar)</span>
          <span class="form-hint mono">${escapeHtml(formatDateBr(curvaDiaria[0].data))} -&gt; ${escapeHtml(formatDateBr(lastPt.data))}</span>
        </div>
      </div>
    `;
  }

  function renderWeekdayHeatmapHtml(mapaSemana = []) {
    const { escapeHtml } = global.CTI_UI;
    if (!Array.isArray(mapaSemana) || mapaSemana.length === 0) {
      return '<p class="form-hint">Sem amostra semanal disponível neste período.</p>';
    }
    return `
      <div class="heatmap-grid">
        ${mapaSemana.map((d) => `
          <div class="heatmap-cell ${d.eh_pico ? 'is-peak' : ''}">
            <div class="list-card-top">
              <strong>${escapeHtml(d.label)}</strong>
              ${d.eh_pico ? '<span class="badge badge-accent">PICO</span>' : `<span class="form-hint mono">${formatPct(d.intensidade_pct, 0)}</span>`}
            </div>
            <strong class="mono">${formatMoney(d.receita_media)}/dia</strong>
            <div class="heatmap-bar-track"><div class="heatmap-bar-fill bi-anim-width" style="width:${Math.max(4, d.intensidade_pct)}%;"></div></div>
            <span class="form-hint mono">PA méd: ${d.pa_media} | ${d.dias_amostra}d</span>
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
            <article class="card card-pad" style="padding:11px 13px;">
              <div class="list-card-top">
                <span class="badge ${badge}">Classe ${cls}</span>
                <strong class="mono">${formatPct(info.pct_participacao, 1)}</strong>
              </div>
              <strong class="kpi-value mono" style="margin-top:4px; font-size:18px;">${formatMoney(info.valor_metrica)}</strong>
              <div class="heatmap-bar-track" style="margin:6px 0 4px;"><div class="heatmap-bar-fill bi-anim-width" style="width:${Math.max(4, Number(info.pct_participacao || 0))}%;"></div></div>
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
