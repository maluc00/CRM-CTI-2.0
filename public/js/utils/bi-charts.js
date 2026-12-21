(function attachBiCharts(global) {
  'use strict';

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function formatCompactMoney(v) {
    const num = Number(v || 0);
    const abs = Math.abs(num);
    const sign = num < 0 ? '-' : '';
    if (abs >= 1000000) return `${sign}R$ ${(abs / 1000000).toFixed(1).replace('.', ',')}M`;
    if (abs >= 1000) return `${sign}R$ ${(abs / 1000).toFixed(abs >= 10000 ? 0 : 1).replace('.', ',')}k`;
    return `${sign}R$ ${Math.round(abs)}`;
  }

  function formatDateBr(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateBr(v) : String(v || '-');
  }

  function formatShortDate(v) {
    const br = formatDateBr(v);
    return br && br.length >= 5 ? br.slice(0, 5) : br;
  }

  function formatPct(v, decimals = 1) {
    return `${Number(v || 0).toFixed(decimals).replace('.', ',')}%`;
  }

  function renderGoalRhythmStrip(goals = {}) {
    const { escapeHtml } = global.CTI_UI;
    const rec = Math.max(0, Number(goals.receita_acumulada || 0));
    const meta = Math.max(0, Number(goals.faturamento_meta || 0));
    const eq = Math.max(0, Number(goals.ponto_equilibrio || 0));
    const scaleMax = Math.max(100, meta, eq, rec);
    const recPct = Math.min(100, (rec / scaleMax) * 100);
    const eqPct = Math.min(100, (eq / scaleMax) * 100);
    const metaPct = meta > 0 ? Math.min(100, (meta / scaleMax) * 100) : 0;
    const metaHitPct = Number(goals.atingimento_meta_pct || 0);
    const eqHitPct = Number(goals.atingimento_equilibrio_pct || 0);
    const diasRest = Number(goals.dias_uteis_restantes || 0);
    const faltaDia = Number(goals.falta_por_dia_util_meta || 0);
    const eqPaid = Boolean(goals.custos_fixos_pagos);

    const statusBadge = metaHitPct >= 100
      ? '<span class="badge badge-ok">Meta batida</span>'
      : (eqPaid
        ? '<span class="badge badge-ok">Custos fixos pagos</span>'
        : `<span class="badge badge-warn">Equilíbrio: ${formatPct(eqHitPct)}</span>`);

    const subMessage = metaHitPct >= 100
      ? `Meta do período superada em ${formatMoney(Math.max(0, rec - meta))}.`
      : (diasRest > 0
        ? `Faltam ${formatMoney(goals.falta_para_meta)} em ${diasRest} dia(s) útil(is) (${formatMoney(faltaDia)}/dia).`
        : escapeHtml(goals.mensagem_didatica || 'Período encerrado.'));

    return `
      <section class="card bi-rhythm-strip">
        <div class="bi-rhythm-top">
          <div class="bi-rhythm-headline">
            <span class="eyebrow">Ritmo do Período</span>
            <div class="bi-rhythm-numbers">
              <strong class="mono bi-rhythm-main">${formatMoney(rec)}</strong>
              <span class="form-hint mono">de ${formatMoney(meta)} (${formatPct(metaHitPct)})</span>
            </div>
          </div>
          <div class="bi-rhythm-pills">
            ${statusBadge}
            <span class="badge mono">Falta/dia: ${formatMoney(faltaDia)}</span>
            <span class="badge mono">Equilíbrio: ${formatMoney(eq)}</span>
          </div>
        </div>
        <div class="bi-dual-track" role="progressbar" aria-valuenow="${Math.round(metaHitPct)}" aria-valuemin="0" aria-valuemax="100">
          <div class="bi-dual-fill bi-anim-width" style="width:${recPct.toFixed(1)}%;"></div>
          ${eq > 0 && eqPct < 99 ? `<span class="bi-dual-marker is-eq" style="left:${eqPct.toFixed(1)}%;" title="Ponto de Equilíbrio: ${formatMoney(eq)}"></span>` : ''}
          ${meta > 0 && metaPct < 99.5 ? `<span class="bi-dual-marker is-meta" style="left:${metaPct.toFixed(1)}%;" title="Meta: ${formatMoney(meta)}"></span>` : ''}
        </div>
        <div class="bi-rhythm-foot">
          <span class="form-hint">${subMessage}</span>
          <span class="bi-compare-legend">
            <span class="bi-compare-legend-item"><span class="dash-legend-dot" style="background:var(--accent-color);"></span>Realizado</span>
            <span class="bi-compare-legend-item"><span class="dash-legend-dot" style="background:var(--status-warn);"></span>Equilíbrio</span>
            <span class="bi-compare-legend-item"><span class="dash-legend-dot" style="background:var(--text-primary);"></span>Meta</span>
          </span>
        </div>
      </section>
    `;
  }

  function renderRevenueCurveSvg(curvaDiaria = [], pontoEquilibrio = 0) {
    const { escapeHtml } = global.CTI_UI;
    if (!Array.isArray(curvaDiaria) || curvaDiaria.length === 0) {
      return '<div class="empty-state"><span>Sem dados diários para desenhar a curva.</span></div>';
    }
    const w = 680;
    const h = 216;
    const padL = 56;
    const padR = 18;
    const padT = 18;
    const padB = 28;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const maxSeries = Math.max(100, ...curvaDiaria.map((d) => Math.max(Number(d.acumulado || 0), Number(d.meta_acumulada || 0))));
    const showEq = Number(pontoEquilibrio || 0) > 0 && Number(pontoEquilibrio) <= maxSeries * 1.35;
    const maxVal = showEq ? Math.max(maxSeries, Number(pontoEquilibrio)) : maxSeries;

    const toX = (idx) => padL + (curvaDiaria.length <= 1 ? 0 : (idx / (curvaDiaria.length - 1)) * plotW);
    const toY = (val) => padT + plotH - (Math.max(0, Number(val || 0)) / maxVal) * plotH;

    const realPts = curvaDiaria.map((d, i) => `${toX(i).toFixed(1)},${toY(d.acumulado).toFixed(1)}`).join(' ');
    const metaPts = curvaDiaria.map((d, i) => `${toX(i).toFixed(1)},${toY(d.meta_acumulada).toFixed(1)}`).join(' ');
    const firstX = toX(0).toFixed(1);
    const lastX = toX(curvaDiaria.length - 1).toFixed(1);
    const baseAxisY = (padT + plotH).toFixed(1);
    const areaPath = `M ${firstX},${baseAxisY} L ${realPts.replace(/ /g, ' L ')} L ${lastX},${baseAxisY} Z`;

    const eqYNum = toY(pontoEquilibrio);
    const eqLabelY = (eqYNum < padT + 14 ? eqYNum + 12 : eqYNum - 5).toFixed(1);
    const showDots = curvaDiaria.length <= 35;
    const lastPt = curvaDiaria[curvaDiaria.length - 1];
    const midPt = curvaDiaria[Math.floor((curvaDiaria.length - 1) / 2)];

    const yTicks = [0, 0.5, 1].map((f) => {
      const gy = (padT + plotH * (1 - f)).toFixed(1);
      return `
        <line x1="${padL}" y1="${gy}" x2="${w - padR}" y2="${gy}" stroke="currentColor" stroke-opacity="${f === 0 ? '0.2' : '0.08'}" stroke-dasharray="${f === 0 ? '' : '3 3'}" />
        <text x="${padL - 8}" y="${(Number(gy) + 3.5).toFixed(1)}" text-anchor="end" fill="currentColor" fill-opacity="0.58" font-size="9.5" font-family="var(--font-mono)">${formatCompactMoney(maxVal * f)}</text>
      `;
    }).join('');

    const pointMarkers = curvaDiaria.map((d, i) => {
      const cx = toX(i).toFixed(1);
      const cy = toY(d.acumulado).toFixed(1);
      const tip = `${escapeHtml(formatDateBr(d.data))}: Realizado ${formatMoney(d.acumulado)} | Meta ${formatMoney(d.meta_acumulada)}`;
      return `<circle cx="${cx}" cy="${cy}" r="${showDots ? '2.8' : '6'}" fill="${showDots && Number(d.receita_dia || 0) > 0 ? 'var(--accent-color)' : 'transparent'}" stroke="${showDots && Number(d.receita_dia || 0) > 0 ? 'var(--bg-card)' : 'none'}" stroke-width="1.2"><title>${tip}</title></circle>`;
    }).join('');

    return `
      <div class="bi-chart-box">
        <svg class="bi-chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Curva acumulada de faturamento versus meta">
          <defs>
            <linearGradient id="biAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="var(--accent-color)" stop-opacity="0.22" />
              <stop offset="100%" stop-color="var(--accent-color)" stop-opacity="0.01" />
            </linearGradient>
          </defs>
          ${yTicks}
          ${showEq ? `<line x1="${padL}" y1="${eqYNum.toFixed(1)}" x2="${w - padR}" y2="${eqYNum.toFixed(1)}" stroke="var(--status-warn)" stroke-dasharray="5 4" stroke-width="1.3" />` : ''}
          ${showEq ? `<text x="${w - padR}" y="${eqLabelY}" text-anchor="end" fill="var(--status-warn)" font-size="9.5" font-weight="600" font-family="var(--font-mono)">Equilíbrio ${formatCompactMoney(pontoEquilibrio)}</text>` : ''}
          <path class="bi-anim-area" d="${areaPath}" fill="url(#biAreaGrad)" />
          <polyline fill="none" stroke="currentColor" stroke-opacity="0.32" stroke-dasharray="4 4" stroke-width="1.6" points="${metaPts}" />
          <polyline class="bi-anim-line" pathLength="1000" fill="none" stroke="var(--accent-color)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${realPts}" />
          ${pointMarkers}
          <circle cx="${lastX}" cy="${toY(lastPt.acumulado).toFixed(1)}" r="4.5" fill="var(--accent-color)" stroke="var(--bg-card)" stroke-width="1.5" />
          <text x="${padL}" y="${(h - 8).toFixed(1)}" text-anchor="start" fill="currentColor" fill-opacity="0.58" font-size="9.5" font-family="var(--font-mono)">${escapeHtml(formatShortDate(curvaDiaria[0].data))}</text>
          ${curvaDiaria.length > 2 ? `<text x="${(padL + plotW / 2).toFixed(1)}" y="${(h - 8).toFixed(1)}" text-anchor="middle" fill="currentColor" fill-opacity="0.58" font-size="9.5" font-family="var(--font-mono)">${escapeHtml(formatShortDate(midPt.data))}</text>` : ''}
          <text x="${w - padR}" y="${(h - 8).toFixed(1)}" text-anchor="end" fill="currentColor" fill-opacity="0.58" font-size="9.5" font-family="var(--font-mono)">${escapeHtml(formatShortDate(lastPt.data))}</text>
        </svg>
        <div class="bi-compare-legend" style="margin-top:4px;">
          <span class="bi-compare-legend-item"><span class="dash-legend-dot" style="background:var(--accent-color);"></span>Realizado</span>
          <span class="bi-compare-legend-item"><span class="dash-legend-dot" style="background:var(--border-strong);"></span>Ritmo da meta</span>
          ${showEq ? `<span class="bi-compare-legend-item"><span class="dash-legend-dot" style="background:var(--status-warn);"></span>Equilíbrio</span>` : `<span class="form-hint">Equilíbrio do período: <strong class="mono">${formatMoney(pontoEquilibrio)}</strong></span>`}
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
      <div class="bi-weekday-chart">
        ${mapaSemana.map((d) => {
          const val = Number(d.receita_media || 0);
          const pct = val > 0 ? Math.max(10, Number(d.intensidade_pct || 0)) : 4;
          const isZero = val <= 0;
          return `
            <div class="bi-wd-col ${d.eh_pico ? 'is-peak' : ''} ${isZero ? 'is-zero' : ''}" title="${escapeHtml(d.label)}: ${formatMoney(val)}/dia · ${d.pa_media} atend. méd. (${d.dias_amostra}d)">
              <span class="bi-wd-val mono">${isZero ? '—' : formatCompactMoney(val)}</span>
              <div class="bi-wd-track">
                <div class="bi-wd-bar bi-anim-bar" style="height:${pct}%;"></div>
              </div>
              <strong class="bi-wd-lbl">${escapeHtml(d.label)}</strong>
              <span class="bi-wd-sub mono">${isZero ? '0d' : `${Math.round(Number(d.pa_media || 0))} OS`}</span>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderAbcBarsHtml(abc = {}) {
    const res = abc.resumo_classes || {};
    const descriptions = {
      A: 'Carro-chefe do caixa',
      B: 'Complemento constante',
      C: 'Baixo giro / apoio'
    };
    return `
      <div class="bi-abc-pills">
        ${['A', 'B', 'C'].map((cls) => {
          const info = res[cls] || {};
          const badge = cls === 'A' ? 'badge-ok' : (cls === 'B' ? 'badge-warn' : '');
          const pct = Number(info.pct_participacao || 0);
          return `
            <article class="card bi-abc-pill">
              <div class="list-card-top">
                <span class="badge ${badge}">Classe ${cls}</span>
                <span class="form-hint">${descriptions[cls]}</span>
                <strong class="mono">${formatPct(pct, 1)}</strong>
              </div>
              <div class="heatmap-bar-track"><div class="heatmap-bar-fill bi-anim-width" style="width:${Math.max(3, pct)}%; background:${cls === 'A' ? 'var(--status-ok)' : (cls === 'B' ? 'var(--status-warn)' : 'var(--border-strong)')};"></div></div>
              <div class="list-card-top form-hint mono">
                <strong>${formatMoney(info.valor_metrica)}</strong>
                <span>${info.itens_count || 0} item(ns) · ${info.qnt || 0} un.</span>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderDispersionRangeHtml(d, globalMax) {
    const maxRef = Math.max(1, Number(globalMax || d.max || 1));
    const minV = Number(d.min || 0);
    const medV = Number(d.mediana || 0);
    const maxV = Number(d.max || 0);
    const leftPct = Math.max(0, Math.min(100, (minV / maxRef) * 100));
    const rightPct = Math.max(leftPct, Math.min(100, (maxV / maxRef) * 100));
    const medPct = Math.max(leftPct, Math.min(rightPct, (medV / maxRef) * 100));
    const widthPct = Math.max(1.5, rightPct - leftPct);
    const hasSpread = (maxV - minV) > 0.01;
    return `
      <div class="bi-range-cell" title="Mín: ${formatMoney(minV)} | Mediana: ${formatMoney(medV)} | Máx: ${formatMoney(maxV)}">
        <div class="bi-range-track">
          <div class="bi-range-span ${hasSpread ? '' : 'is-flat'}" style="left:${leftPct.toFixed(1)}%; width:${widthPct.toFixed(1)}%;"></div>
          <span class="bi-range-dot is-med" style="left:${medPct.toFixed(1)}%;"></span>
        </div>
        <div class="bi-range-labels mono">
          <span>${formatMoney(minV)}</span>
          <strong>${formatMoney(medV)}</strong>
          <span>${formatMoney(maxV)}</span>
        </div>
      </div>
    `;
  }

  global.CTI_BI_CHARTS = {
    renderGoalRhythmStrip,
    renderRevenueCurveSvg,
    renderWeekdayHeatmapHtml,
    renderAbcBarsHtml,
    renderDispersionRangeHtml
  };
})(window);
