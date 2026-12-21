(function attachDashboardSvg(global) {
  'use strict';

  const DONUT_PALETTE = [
    'var(--accent-color)',
    'var(--status-info)',
    'var(--status-ok)',
    'var(--status-warn)',
    '#818CF8',
    '#94A3B8'
  ];

  const COMPARE_COLORS = [
    'var(--text-tertiary)',
    'var(--accent-color)',
    'var(--status-info)'
  ];

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function formatPct(v) {
    return `${Number(v || 0).toFixed(1).replace('.', ',')}%`;
  }

  function formatCompactMoney(v) {
    const num = Number(v || 0);
    const abs = Math.abs(num);
    const sign = num < 0 ? '-' : '';
    if (abs >= 1000000) return `${sign}R$ ${(abs / 1000000).toFixed(1).replace('.', ',')}M`;
    if (abs >= 10000) return `${sign}R$ ${(abs / 1000).toFixed(1).replace('.', ',')}k`;
    if (abs >= 1000) return `${sign}R$ ${(abs / 1000).toFixed(1).replace('.', ',')}k`;
    return formatMoney(num);
  }

  function renderGoalGaugeSvg({ atual = 0, meta = 0, pct = 0, label = 'Meta Mensal' } = {}) {
    const { escapeHtml } = global.CTI_UI;
    const clampedPct = Math.max(0, Math.min(100, Number(pct || 0)));
    const r = 74;
    const cx = 100;
    const cy = 94;
    const arcLen = Math.PI * r;
    const dash = (clampedPct / 100) * arcLen;
    const strokeColor = Number(pct || 0) >= 100
      ? 'var(--status-ok)'
      : (Number(pct || 0) < 55 ? 'var(--status-warn)' : 'var(--accent-color)');

    return `
      <div class="dash-gauge-box">
        <svg viewBox="0 0 200 116" class="dash-gauge-svg" role="img" aria-label="${escapeHtml(label)}">
          <path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="var(--bg-muted)" stroke-width="14" stroke-linecap="round" />
          <path class="bi-anim-gauge" d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="${strokeColor}" stroke-width="14" stroke-linecap="round" stroke-dasharray="${dash.toFixed(1)} ${arcLen.toFixed(1)}" />
          <text x="${cx}" y="${cy - 18}" text-anchor="middle" fill="currentColor" font-size="21" font-weight="700" font-family="var(--font-mono)">${formatPct(pct)}</text>
          <text x="${cx}" y="${cy + 2}" text-anchor="middle" fill="currentColor" fill-opacity="0.68" font-size="10">${escapeHtml(label)}</text>
        </svg>
        <div class="list-card-top" style="font-size:12px;">
          <span class="mono"><strong>${formatMoney(atual)}</strong></span>
          <span class="form-hint mono">Meta: ${formatMoney(meta)}</span>
        </div>
      </div>
    `;
  }

  function renderDonutSvg(items = [], { centerLabel = 'Total', centerValue = '', valueKey = 'valor_bruto', emptyMsg = 'Sem dados no período.' } = {}) {
    const { escapeHtml } = global.CTI_UI;
    const valid = (Array.isArray(items) ? items : []).filter((it) => Number(it[valueKey] || it.qtd || 0) > 0);
    if (valid.length === 0) {
      return `<p class="form-hint">${escapeHtml(emptyMsg)}</p>`;
    }

    const total = valid.reduce((s, it) => s + Number(it[valueKey] || it.qtd || 0), 0);
    const r = 46;
    const circ = 2 * Math.PI * r;
    let accOffset = 0;

    const segments = valid.map((it, idx) => {
      const val = Number(it[valueKey] || it.qtd || 0);
      const frac = total > 0 ? val / total : 0;
      const segLen = frac * circ;
      const color = DONUT_PALETTE[idx % DONUT_PALETTE.length];
      const lbl = escapeHtml(it.label || it.meio || 'Outros');
      const valTxt = valueKey === 'qtd' ? `${val} OS` : formatMoney(val);
      const pctTxt = formatPct(it.pct);
      const seg = `<circle cx="64" cy="64" r="${r}" fill="none" stroke="${color}" stroke-width="18" stroke-dasharray="${segLen.toFixed(2)} ${(circ - segLen).toFixed(2)}" stroke-dashoffset="${(-accOffset).toFixed(2)}" transform="rotate(-90 64 64)"><title>${lbl}: ${valTxt} (${pctTxt})</title></circle>`;
      accOffset += segLen;
      return { it, color, seg, val };
    });

    return `
      <div class="dash-donut-wrap">
        <svg viewBox="0 0 128 128" class="dash-donut-svg" role="img" aria-label="${escapeHtml(centerLabel)}">
          <circle cx="64" cy="64" r="${r}" fill="none" stroke="var(--bg-muted)" stroke-width="18" />
          ${segments.map((s) => s.seg).join('')}
          <text x="64" y="60" text-anchor="middle" fill="currentColor" fill-opacity="0.65" font-size="9">${escapeHtml(centerLabel)}</text>
          <text x="64" y="75" text-anchor="middle" fill="currentColor" font-size="11.5" font-weight="700" font-family="var(--font-mono)">${escapeHtml(centerValue || String(valid.length))}</text>
        </svg>
        <div class="dash-donut-legend">
          ${segments.map((s) => `
            <div class="dash-legend-row">
              <span class="dash-legend-dot" style="background:${s.color};"></span>
              <span class="dash-legend-name">${escapeHtml(s.it.label || s.it.meio || 'Outros')}</span>
              <span class="mono form-hint">${formatPct(s.it.pct)}</span>
              <strong class="mono">${valueKey === 'qtd' ? `${s.val} OS` : formatMoney(s.val)}</strong>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  /**
   * Cascata DRE real (Floating Waterfall):
   * - Receita Bruta sobe do zero
   * - Cada saída desce flutuando a partir do subtotal anterior
   * - Lucro Real sai do zero: verde para cima (>= 0), vermelho para baixo (< 0)
   */
  function renderDreWaterfallSvg(data = {}) {
    const { escapeHtml } = global.CTI_UI;
    const bruta = Math.max(0, Number(data.receita_bruta || 0));
    const taxas = Math.max(0, Number(data.taxas_cartao || 0));
    const materiais = Math.max(0, Number(data.custo_bom_total || data.custo_bom || 0));
    const contasPagas = Math.max(0, Number(data.despesas_pagas ?? data.despesas_fixas ?? 0));
    const comissoes = Math.max(0, Number(data.comissoes_pagas || 0));
    const retrabalho = Math.max(0, Number(data.custo_nao_qualidade || 0));
    const lucro = bruta - taxas - materiais - contasPagas - comissoes - retrabalho;

    const rawSteps = [
      { label: 'Entradas', val: bruta, kind: 'start' },
      { label: 'Taxas', val: -taxas, kind: 'deduct' },
      { label: 'Materiais', val: -materiais, kind: 'deduct' },
      { label: 'Contas Pagas', val: -contasPagas, kind: 'deduct' }
    ];
    if (comissoes > 0) rawSteps.push({ label: 'Comissões', val: -comissoes, kind: 'deduct' });
    if (retrabalho > 0) rawSteps.push({ label: 'Retrabalho', val: -retrabalho, kind: 'deduct' });
    rawSteps.push({ label: lucro >= 0 ? 'Sobrou' : 'Faltou', val: lucro, kind: 'final' });

    let running = 0;
    let minVal = 0;
    let maxVal = 100;
    const steps = rawSteps.map((st) => {
      let from = 0;
      let to = 0;
      if (st.kind === 'start') {
        from = 0;
        to = st.val;
        running = to;
      } else if (st.kind === 'deduct') {
        from = running;
        to = running + st.val;
        running = to;
      } else {
        from = 0;
        to = st.val;
      }
      minVal = Math.min(minVal, from, to);
      maxVal = Math.max(maxVal, from, to);
      return { ...st, from, to };
    });

    const span = Math.max(100, maxVal - minVal);
    const padTop = 30;
    const padBottom = 34;
    const padLeft = 24;
    const padRight = 24;
    const w = 700;
    const h = 230;
    const plotH = h - padTop - padBottom;
    const toY = (v) => padTop + ((maxVal - v) / span) * plotH;
    const zeroY = toY(0);
    const colW = (w - padLeft - padRight) / steps.length;

    const connectors = [];
    const bars = steps.map((st, idx) => {
      const x = padLeft + idx * colW + colW * 0.16;
      const bw = colW * 0.68;
      const yTop = toY(Math.max(st.from, st.to));
      const yBot = toY(Math.min(st.from, st.to));
      const rawH = Math.abs(yBot - yTop);
      const isZero = Math.abs(st.val) < 0.005;
      const barH = isZero ? 3 : Math.max(4, rawH);
      const drawY = isZero ? toY(st.from) - 1.5 : yTop;

      const fill = st.kind === 'start'
        ? 'var(--accent-color)'
        : (st.kind === 'final'
          ? (st.val >= 0 ? 'var(--status-ok)' : 'var(--status-danger)')
          : (isZero ? 'var(--border-strong)' : 'var(--status-danger)'));
      const opacity = st.kind === 'deduct' && !isZero ? '0.78' : '0.92';

      if (idx < steps.length - 1 && steps[idx + 1].kind !== 'final') {
        const nextX = padLeft + (idx + 1) * colW + colW * 0.16;
        const connY = toY(st.to);
        connectors.push(
          `<line x1="${(x + bw).toFixed(1)}" y1="${connY.toFixed(1)}" x2="${nextX.toFixed(1)}" y2="${connY.toFixed(1)}" stroke="currentColor" stroke-opacity="0.24" stroke-dasharray="3 3" stroke-width="1" />`
        );
      } else if (idx < steps.length - 1 && steps[idx + 1].kind === 'final') {
        const nextX = padLeft + (idx + 1) * colW + colW * 0.16;
        const connY = toY(st.to);
        connectors.push(
          `<line x1="${(x + bw).toFixed(1)}" y1="${connY.toFixed(1)}" x2="${nextX.toFixed(1)}" y2="${connY.toFixed(1)}" stroke="currentColor" stroke-opacity="0.28" stroke-dasharray="3 3" stroke-width="1.1" />`
        );
      }

      const pctBruta = bruta > 0 ? Math.abs((st.val / bruta) * 100) : 0;
      const valLabel = isZero ? 'R$ 0' : (st.kind === 'deduct' ? `-${formatCompactMoney(Math.abs(st.val))}` : formatCompactMoney(st.val));
      const labelAbove = st.kind === 'final' && st.val < 0 ? false : (drawY > 18);
      const valY = labelAbove ? Math.max(13, drawY - 6) : Math.min(h - 20, drawY + barH + 12);
      const valColor = st.kind === 'final'
        ? (st.val >= 0 ? 'var(--status-ok)' : 'var(--status-danger)')
        : 'currentColor';

      return `
        <g>
          <title>${escapeHtml(st.label)}: ${formatMoney(st.val)}${bruta > 0 ? ` (${formatPct(pctBruta)} da entrada)` : ''}</title>
          <rect class="bi-anim-bar" style="--i:${idx};" x="${x.toFixed(1)}" y="${drawY.toFixed(1)}" width="${bw.toFixed(1)}" height="${barH.toFixed(1)}" rx="5" fill="${fill}" fill-opacity="${opacity}" />
          <text x="${(x + bw / 2).toFixed(1)}" y="${valY.toFixed(1)}" text-anchor="middle" fill="${valColor}" font-size="10" font-weight="600" font-family="var(--font-mono)">${valLabel}</text>
          <text x="${(x + bw / 2).toFixed(1)}" y="${(h - 10).toFixed(1)}" text-anchor="middle" fill="currentColor" fill-opacity="0.78" font-size="10.5">${escapeHtml(st.label)}</text>
        </g>
      `;
    }).join('');

    return `
      <div class="bi-chart-box">
        <svg class="bi-chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Cascata DRE em regime de caixa">
          <line x1="${padLeft - 6}" y1="${zeroY.toFixed(1)}" x2="${w - padRight + 6}" y2="${zeroY.toFixed(1)}" stroke="currentColor" stroke-opacity="0.32" stroke-width="1.2" />
          <text x="${padLeft - 8}" y="${(zeroY + 3).toFixed(1)}" text-anchor="end" fill="currentColor" fill-opacity="0.5" font-size="9" font-family="var(--font-mono)">0</text>
          ${connectors.join('')}
          ${bars}
        </svg>
        <div class="bi-waterfall-foot">
          <span class="form-hint">Linha <strong class="mono">0</strong> separa ganho (acima, verde) de prejuízo (abaixo, vermelho).</span>
          <span class="form-hint mono">Resultado: <strong class="${lucro >= 0 ? 'bi-delta-pos' : 'bi-delta-neg'}">${formatMoney(lucro)}</strong></span>
        </div>
      </div>
    `;
  }

  function renderCompareCurvesSvg(comparacoes = []) {
    const { escapeHtml } = global.CTI_UI;
    if (!Array.isArray(comparacoes) || comparacoes.length < 2) {
      return '<div class="empty-state"><span>Selecione pelo menos 2 períodos para comparar as curvas.</span></div>';
    }
    const maxDays = Math.max(2, ...comparacoes.map((c) => (c.serie_normalizada || []).length));
    const maxVal = Math.max(100, ...comparacoes.flatMap((c) => (c.serie_normalizada || []).map((pt) => Number(pt.acumulado || 0))));
    const w = 720;
    const h = 230;
    const padL = 56;
    const padR = 20;
    const padT = 18;
    const padB = 28;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const toX = (idx) => padL + (idx / Math.max(1, maxDays - 1)) * plotW;
    const toY = (val) => padT + plotH - (Math.max(0, Number(val || 0)) / maxVal) * plotH;

    const yTicks = [0, 0.5, 1].map((f) => {
      const y = toY(maxVal * f);
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="currentColor" stroke-opacity="${f === 0 ? '0.2' : '0.09'}" stroke-dasharray="${f === 0 ? '' : '3 3'}" />
        <text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="currentColor" fill-opacity="0.58" font-size="9.5" font-family="var(--font-mono)">${formatCompactMoney(maxVal * f)}</text>
      `;
    }).join('');

    const midDay = Math.ceil(maxDays / 2);
    const xTicks = [
      { idx: 0, lbl: 'Dia 1' },
      { idx: midDay - 1, lbl: `Dia ${midDay}` },
      { idx: maxDays - 1, lbl: `Dia ${maxDays}` }
    ].map((t) => `<text x="${toX(t.idx).toFixed(1)}" y="${(h - 8).toFixed(1)}" text-anchor="${t.idx === 0 ? 'start' : (t.idx === maxDays - 1 ? 'end' : 'middle')}" fill="currentColor" fill-opacity="0.58" font-size="9.5" font-family="var(--font-mono)">${t.lbl}</text>`).join('');

    const lines = comparacoes.map((c, cIdx) => {
      const series = c.serie_normalizada || [];
      if (!series.length) return '';
      const color = COMPARE_COLORS[cIdx % COMPARE_COLORS.length];
      const dashed = cIdx === 0 ? 'stroke-dasharray="5 4"' : '';
      const width = cIdx === 1 ? '2.6' : '2.0';
      const pts = series.map((pt, i) => `${toX(i).toFixed(1)},${toY(pt.acumulado).toFixed(1)}`).join(' ');
      const last = series[series.length - 1];
      const lx = toX(series.length - 1).toFixed(1);
      const ly = toY(last.acumulado).toFixed(1);
      return `
        <g>
          <polyline class="bi-anim-line" pathLength="1000" fill="none" stroke="${color}" ${dashed} stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" points="${pts}" />
          <circle cx="${lx}" cy="${ly}" r="4.2" fill="${color}" stroke="var(--bg-card)" stroke-width="1.5">
            <title>${escapeHtml(c.label)}: ${formatMoney(last.acumulado)}</title>
          </circle>
        </g>
      `;
    }).join('');

    const legend = comparacoes.map((c, cIdx) => {
      const color = COMPARE_COLORS[cIdx % COMPARE_COLORS.length];
      return `
        <span class="bi-compare-legend-item">
          <span class="dash-legend-dot" style="background:${color};"></span>
          <span>${escapeHtml(c.label)}</span>
          <strong class="mono">${formatMoney(c.receita_bruta)}</strong>
        </span>
      `;
    }).join('');

    return `
      <div class="bi-chart-box">
        <svg class="bi-chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Comparação acumulada dia a dia">
          ${yTicks}
          ${xTicks}
          ${lines}
        </svg>
        <div class="bi-compare-legend">${legend}</div>
      </div>
    `;
  }

  function renderBattleBarsSvg(comparacoes = []) {
    const { escapeHtml } = global.CTI_UI;
    if (!Array.isArray(comparacoes) || comparacoes.length === 0) {
      return '<p class="form-hint">Selecione os períodos para comparar.</p>';
    }
    const maxVal = Math.max(100, ...comparacoes.map((c) => Math.max(Number(c.receita_bruta || 0), Math.abs(Number(c.lucro_liquido_real || 0)))));
    return `
      <div class="bi-battle-bars">
        ${comparacoes.map((c, idx) => {
          const recPct = Math.max(2, Math.min(100, (Math.max(0, Number(c.receita_bruta || 0)) / maxVal) * 100));
          const lucPct = Math.max(2, Math.min(100, (Math.abs(Number(c.lucro_liquido_real || 0)) / maxVal) * 100));
          const lucPos = Number(c.lucro_liquido_real || 0) >= 0;
          const color = COMPARE_COLORS[idx % COMPARE_COLORS.length];
          return `
            <div class="card card-pad auth-form" style="gap:8px; border-top: 3px solid ${color};">
              <div class="list-card-top">
                <strong>${escapeHtml(c.label)}</strong>
                <span class="badge mono">${c.pa} atend. · ${c.dt}d</span>
              </div>
              <div class="form-hint" style="display:flex;justify-content:space-between;">
                <span>Faturamento</span><strong class="mono">${formatMoney(c.receita_bruta)}</strong>
              </div>
              <div class="heatmap-bar-track"><div class="heatmap-bar-fill bi-anim-width" style="width:${recPct.toFixed(1)}%; background:${color};"></div></div>
              <div class="form-hint" style="display:flex;justify-content:space-between;">
                <span>Resultado</span><strong class="mono ${lucPos ? 'bi-delta-pos' : 'bi-delta-neg'}">${formatMoney(c.lucro_liquido_real)}</strong>
              </div>
              <div class="heatmap-bar-track"><div class="heatmap-bar-fill bi-anim-width" style="width:${lucPct.toFixed(1)}%; background:${lucPos ? 'var(--status-ok)' : 'var(--status-danger)'};"></div></div>
              <div class="list-card-top form-hint mono">
                <span>Ticket: ${formatMoney(c.ticket_medio_pa)}</span>
                <span>Média/dia: ${formatMoney(c.tmd)}</span>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderSeasonality12mSvg(series = []) {
    const { escapeHtml } = global.CTI_UI;
    if (!Array.isArray(series) || series.length === 0) {
      return '<p class="form-hint">Sem histórico dos últimos 12 meses.</p>';
    }
    const maxVal = Math.max(100, ...series.map((s) => Number(s.receita_bruta || 0)));
    const w = 680;
    const h = 195;
    const baseY = 154;
    const plotH = 116;
    const colW = (w - 40) / series.length;

    const bars = series.map((s, idx) => {
      const val = Number(s.receita_bruta || 0);
      const bh = val > 0 ? Math.max(6, (val / maxVal) * plotH) : 3;
      const x = 20 + idx * colW + colW * 0.16;
      const bw = colW * 0.68;
      const y = baseY - bh;
      const isPeak = val > 0 && val === maxVal;
      const isHist = s.origem === 'HISTORICO';
      const fill = isPeak ? 'var(--status-ok)' : (isHist ? 'var(--status-info)' : 'var(--accent-color)');
      return `
        <g>
          <title>${escapeHtml(s.label)}: ${formatMoney(val)} (${escapeHtml(s.origem)})</title>
          <rect class="bi-anim-bar" style="--i:${idx};" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="4" fill="${fill}" fill-opacity="${val > 0 ? '0.88' : '0.2'}" />
          <text x="${(x + bw / 2).toFixed(1)}" y="${baseY + 15}" text-anchor="middle" fill="currentColor" fill-opacity="0.72" font-size="9.5">${escapeHtml(s.label)}</text>
        </g>
      `;
    }).join('');

    return `
      <div class="bi-chart-box">
        <svg class="bi-chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Sazonalidade dos últimos 12 meses">
          <line x1="16" y1="${baseY}" x2="${w - 16}" y2="${baseY}" stroke="currentColor" stroke-opacity="0.2" />
          ${bars}
          <text x="20" y="14" fill="currentColor" fill-opacity="0.65" font-size="10">Pico 12M: ${formatMoney(maxVal)}</text>
        </svg>
        <div class="bi-compare-legend" style="margin-top:2px;">
          <span class="bi-compare-legend-item"><span class="dash-legend-dot" style="background:var(--accent-color);"></span>Ao vivo</span>
          <span class="bi-compare-legend-item"><span class="dash-legend-dot" style="background:var(--status-info);"></span>Histórico importado</span>
          <span class="bi-compare-legend-item"><span class="dash-legend-dot" style="background:var(--status-ok);"></span>Melhor mês</span>
        </div>
      </div>
    `;
  }

  global.CTI_DASH_SVG = {
    renderGoalGaugeSvg,
    renderDonutSvg,
    renderDreWaterfallSvg,
    renderCompareCurvesSvg,
    renderBattleBarsSvg,
    renderSeasonality12mSvg
  };
})(window);
