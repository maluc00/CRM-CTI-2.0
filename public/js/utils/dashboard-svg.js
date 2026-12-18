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

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function formatPct(v) {
    return `${Number(v || 0).toFixed(1).replace('.', ',')}%`;
  }

  function formatCompactMoney(v) {
    const num = Number(v || 0);
    const abs = Math.abs(num);
    if (abs >= 10000) {
      const prefix = num < 0 ? '-' : '';
      return `${prefix}R$ ${(abs / 1000).toFixed(1).replace('.', ',')}k`;
    }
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

  function renderDreWaterfallSvg(kpis = {}) {
    const { escapeHtml } = global.CTI_UI;
    const items = [
      { label: 'Bruta', val: Number(kpis.receita_bruta || 0), type: 'pos' },
      { label: 'Taxas', val: -Math.abs(Number(kpis.taxas_cartao || 0)), type: 'neg' },
      { label: 'BOM', val: -Math.abs(Number(kpis.custo_bom_total || 0)), type: 'neg' },
      { label: 'Fixos+Com.', val: -Math.abs(Number(kpis.despesas_fixas || 0) + Number(kpis.comissoes_pagas || 0)), type: 'neg' },
      { label: 'Não-Qual.', val: -Math.abs(Number(kpis.custo_nao_qualidade || 0)), type: 'neg' },
      { label: 'Lucro Real', val: Number(kpis.lucro_liquido_real || 0), type: Number(kpis.lucro_liquido_real || 0) >= 0 ? 'final-ok' : 'neg' }
    ];

    const maxAbs = Math.max(100, ...items.map((x) => Math.abs(x.val)));
    const w = 680;
    const h = 194;
    const baseY = 152;
    const plotH = 114;
    const colW = (w - 48) / items.length;

    const bars = items.map((it, idx) => {
      const barH = Math.max(4, (Math.abs(it.val) / maxAbs) * plotH);
      const x = 28 + idx * colW + colW * 0.18;
      const bw = colW * 0.64;
      const y = baseY - barH;
      const fill = it.type === 'final-ok'
        ? 'var(--status-ok)'
        : (it.type === 'neg' ? 'var(--status-danger)' : 'var(--accent-color)');

      const pctBruta = Number(kpis.receita_bruta || 0) > 0 ? Math.abs((it.val / Number(kpis.receita_bruta)) * 100) : 0;
      return `
        <g>
          <title>${escapeHtml(it.label)}: ${formatMoney(it.val)} (${formatPct(pctBruta)})</title>
          <rect class="bi-anim-bar" style="--i:${idx};" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${barH.toFixed(1)}" rx="5" fill="${fill}" fill-opacity="0.88" />
          <text x="${(x + bw / 2).toFixed(1)}" y="${Math.max(14, y - 6).toFixed(1)}" text-anchor="middle" fill="currentColor" font-size="9.5" font-family="var(--font-mono)">${formatCompactMoney(it.val)}</text>
          <text x="${(x + bw / 2).toFixed(1)}" y="${baseY + 18}" text-anchor="middle" fill="currentColor" fill-opacity="0.78" font-size="10.5">${it.label}</text>
        </g>
      `;
    }).join('');

    return `
      <div class="bi-chart-box">
        <svg class="bi-chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Cascata DRE Financeira">
          <line x1="20" y1="${baseY}" x2="${w - 20}" y2="${baseY}" stroke="currentColor" stroke-opacity="0.22" />
          ${bars}
        </svg>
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
        ${comparacoes.map((c) => {
          const recPct = Math.max(3, Math.min(100, (Math.max(0, Number(c.receita_bruta || 0)) / maxVal) * 100));
          const lucPct = Math.max(3, Math.min(100, (Math.max(0, Number(c.lucro_liquido_real || 0)) / maxVal) * 100));
          return `
            <div class="card card-pad auth-form" style="gap:8px;">
              <div class="list-card-top">
                <strong>${escapeHtml(c.label)}</strong>
                <span class="badge mono">${c.pa} PA | TMD ${formatMoney(c.tmd)}</span>
              </div>
              <div class="form-hint" style="display:flex;justify-content:space-between;">
                <span>Receita Bruta</span><strong class="mono">${formatMoney(c.receita_bruta)}</strong>
              </div>
              <div class="heatmap-bar-track"><div class="heatmap-bar-fill bi-anim-width" style="width:${recPct.toFixed(1)}%;"></div></div>
              <div class="form-hint" style="display:flex;justify-content:space-between;">
                <span>Lucro Líquido</span><strong class="mono">${formatMoney(c.lucro_liquido_real)}</strong>
              </div>
              <div class="heatmap-bar-track"><div class="heatmap-bar-fill bi-anim-width" style="width:${lucPct.toFixed(1)}%;background:var(--status-ok);"></div></div>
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
    const plotH = 122;
    const colW = (w - 40) / series.length;

    const bars = series.map((s, idx) => {
      const val = Number(s.receita_bruta || 0);
      const bh = val > 0 ? Math.max(6, (val / maxVal) * plotH) : 3;
      const x = 20 + idx * colW + colW * 0.16;
      const bw = colW * 0.68;
      const y = baseY - bh;
      const isPeak = val > 0 && val === maxVal;
      return `
        <g>
          <title>${escapeHtml(s.label)}: ${formatMoney(val)} (${escapeHtml(s.origem)})</title>
          <rect class="bi-anim-bar" style="--i:${idx};" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="4" fill="${isPeak ? 'var(--status-ok)' : 'var(--accent-color)'}" fill-opacity="${val > 0 ? '0.88' : '0.22'}" />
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
      </div>
    `;
  }

  global.CTI_DASH_SVG = {
    renderGoalGaugeSvg,
    renderDonutSvg,
    renderDreWaterfallSvg,
    renderBattleBarsSvg,
    renderSeasonality12mSvg
  };
})(window);
