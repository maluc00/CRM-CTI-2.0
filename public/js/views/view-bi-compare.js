(function attachBiCompareView(global) {
  'use strict';

  const MONTHS_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

  let state = {
    preset: 'mom',
    showThird: false,
    periods: null,
    lastResult: null,
    loading: false,
    error: ''
  };

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function fmtPct(v) {
    const n = Number(v || 0);
    return `${n >= 0 ? '+' : ''}${n.toFixed(1).replace('.', ',')}%`;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function lastDayIso(y, m) {
    return `${y}-${pad2(m)}-${pad2(new Date(y, m, 0).getDate())}`;
  }

  function shiftMonth(year, month, delta) {
    const dt = new Date(Date.UTC(year, month - 1 + delta, 1));
    return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1 };
  }

  function buildPresetPeriods(presetId, curYear, curMonth) {
    const curQ = Math.ceil(curMonth / 3);
    if (presetId === 'yoy') {
      return [
        { mode: 'MONTH', year: curYear - 1, month: curMonth },
        { mode: 'MONTH', year: curYear, month: curMonth }
      ];
    }
    if (presetId === 'qoq') {
      const prevQ = curQ === 1 ? 4 : curQ - 1;
      const prevQY = curQ === 1 ? curYear - 1 : curYear;
      return [
        { mode: 'QUARTER', year: prevQY, quarter: prevQ },
        { mode: 'QUARTER', year: curYear, quarter: curQ }
      ];
    }
    if (presetId === 'yoy_year') {
      return [
        { mode: 'YEAR', year: curYear - 1 },
        { mode: 'YEAR', year: curYear }
      ];
    }
    if (presetId === 'last3') {
      const m2 = shiftMonth(curYear, curMonth, -2);
      const m1 = shiftMonth(curYear, curMonth, -1);
      return [
        { mode: 'MONTH', year: m2.year, month: m2.month },
        { mode: 'MONTH', year: m1.year, month: m1.month },
        { mode: 'MONTH', year: curYear, month: curMonth }
      ];
    }
    if (presetId === 'custom') {
      const m1 = shiftMonth(curYear, curMonth, -1);
      return [
        { mode: 'CUSTOM', start: `${m1.year}-${pad2(m1.month)}-01`, end: lastDayIso(m1.year, m1.month) },
        { mode: 'CUSTOM', start: `${curYear}-${pad2(curMonth)}-01`, end: lastDayIso(curYear, curMonth) }
      ];
    }
    const prev = shiftMonth(curYear, curMonth, -1);
    return [
      { mode: 'MONTH', year: prev.year, month: prev.month },
      { mode: 'MONTH', year: curYear, month: curMonth }
    ];
  }

  function ensurePeriods(currentFilters) {
    const now = new Date();
    const curY = Number(currentFilters?.year || now.getFullYear());
    const curM = Number(currentFilters?.month || (now.getMonth() + 1));
    if (!state.periods) {
      state.periods = buildPresetPeriods(state.preset, curY, curM);
    }
  }

  function renderPeriodPicker(p, idx, years) {
    const labels = ['Período A (Base)', 'Período B', 'Período C'];
    const colors = ['var(--text-tertiary)', 'var(--accent-color)', 'var(--status-info)'];
    const mode = p.mode || 'MONTH';
    const yearOpts = Array.from(new Set([...years, Number(p.year || new Date().getFullYear()), new Date().getFullYear() - 1])).sort((a, b) => a - b);

    return `
      <div class="bi-cmp-slot" style="border-left: 3px solid ${colors[idx]};">
        <span class="eyebrow">${labels[idx]}</span>
        <div class="bi-cmp-slot-controls">
          <select class="form-select bi-cmp-mode" data-idx="${idx}">
            <option value="MONTH" ${mode === 'MONTH' ? 'selected' : ''}>Mês</option>
            <option value="QUARTER" ${mode === 'QUARTER' ? 'selected' : ''}>Trimestre</option>
            <option value="SEMESTER" ${mode === 'SEMESTER' ? 'selected' : ''}>Semestre</option>
            <option value="YEAR" ${mode === 'YEAR' ? 'selected' : ''}>Ano</option>
            <option value="CUSTOM" ${mode === 'CUSTOM' ? 'selected' : ''}>Datas</option>
          </select>
          ${mode === 'MONTH' ? `
            <select class="form-select mono bi-cmp-month" data-idx="${idx}">${MONTHS_PT.map((l, i) => `<option value="${i + 1}" ${Number(p.month || 1) === i + 1 ? 'selected' : ''}>${l}</option>`).join('')}</select>
          ` : ''}
          ${mode === 'QUARTER' ? `
            <select class="form-select mono bi-cmp-quarter" data-idx="${idx}">${[1, 2, 3, 4].map((q) => `<option value="${q}" ${Number(p.quarter || 1) === q ? 'selected' : ''}>${q}º Trim.</option>`).join('')}</select>
          ` : ''}
          ${mode === 'SEMESTER' ? `
            <select class="form-select mono bi-cmp-semester" data-idx="${idx}">${[1, 2].map((s) => `<option value="${s}" ${Number(p.semester || 1) === s ? 'selected' : ''}>${s}º Sem.</option>`).join('')}</select>
          ` : ''}
          ${mode !== 'CUSTOM' ? `
            <select class="form-select mono bi-cmp-year" data-idx="${idx}">${yearOpts.map((y) => `<option value="${y}" ${Number(p.year || new Date().getFullYear()) === Number(y) ? 'selected' : ''}>${y}</option>`).join('')}</select>
          ` : `
            <input type="date" class="form-control mono bi-cmp-start" data-idx="${idx}" value="${p.start || ''}" />
            <input type="date" class="form-control mono bi-cmp-end" data-idx="${idx}" value="${p.end || ''}" />
          `}
        </div>
      </div>
    `;
  }

  function renderDeltaCards(comparacoes = []) {
    if (comparacoes.length < 2) return '';
    const base = comparacoes[0];
    const target = comparacoes[comparacoes.length - 1];
    const pct = (cur, old) => (old > 0 ? ((cur - old) / old) * 100 : (cur > 0 ? 100 : 0));
    const rows = [
      { label: 'Faturamento', cur: target.receita_bruta, old: base.receita_bruta, fmt: formatMoney },
      { label: 'Resultado', cur: target.lucro_liquido_real, old: base.lucro_liquido_real, fmt: formatMoney },
      { label: 'Atendimentos (OS)', cur: target.pa, old: base.pa, fmt: (v) => String(Math.round(v || 0)) },
      { label: 'Ticket Médio', cur: target.ticket_medio_pa, old: base.ticket_medio_pa, fmt: formatMoney },
      { label: 'Média / Dia', cur: target.tmd, old: base.tmd, fmt: formatMoney }
    ];

    return `
      <div class="bi-cmp-deltas">
        ${rows.map((r) => {
          const diff = Number(r.cur || 0) - Number(r.old || 0);
          const p = pct(Number(r.cur || 0), Number(r.old || 0));
          const isZero = Math.abs(diff) < 0.005;
          const cls = isZero ? '' : (diff > 0 ? 'badge-ok' : 'badge-danger');
          return `
            <article class="card bi-cmp-delta-card">
              <div class="list-card-top">
                <span class="eyebrow">${r.label}</span>
                <span class="badge mono ${cls}">${isZero ? '0,0%' : fmtPct(p)}</span>
              </div>
              <strong class="mono bi-cmp-delta-val">${r.fmt(r.cur)}</strong>
              <span class="form-hint mono">vs ${r.fmt(r.old)} (${diff >= 0 ? '+' : ''}${r.fmt(diff)})</span>
            </article>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderResultInner() {
    const { escapeHtml } = global.CTI_UI;
    if (state.loading) {
      return '<div class="card card-pad"><span class="form-hint">Comparando períodos...</span></div>';
    }
    if (state.error) {
      return `<div class="card card-pad"><p class="form-error">${escapeHtml(state.error)}</p></div>`;
    }
    const res = state.lastResult;
    if (!res || !Array.isArray(res.comparacoes) || res.comparacoes.length < 2) {
      return '<div class="card card-pad empty-state"><span>Escolha dois períodos acima para comparar.</span></div>';
    }
    return `
      <section class="card bi-cmp-verdict">
        <div>
          <span class="eyebrow">Resumo da Comparação</span>
          <strong>${escapeHtml(res.resumo?.mensagem || '')}</strong>
        </div>
        <span class="badge badge-accent mono">${escapeHtml(res.comparacoes[0].label)} → ${escapeHtml(res.comparacoes[res.comparacoes.length - 1].label)}</span>
      </section>
      ${renderDeltaCards(res.comparacoes)}
      <div class="bi-bento-2col">
        <section class="card bi-card">
          <div class="list-card-top">
            <strong>Ritmo Acumulado Dia a Dia</strong>
            <span class="form-hint">Dia 1 até o fim de cada período</span>
          </div>
          ${global.CTI_DASH_SVG.renderCompareCurvesSvg(res.comparacoes)}
        </section>
        <section class="card bi-card">
          <div class="list-card-top">
            <strong>Lado a Lado</strong>
            <span class="form-hint">Faturamento, resultado e média diária</span>
          </div>
          ${global.CTI_DASH_SVG.renderBattleBarsSvg(res.comparacoes)}
        </section>
      </div>
    `;
  }

  function renderCompareTab({ anosDisponiveis, currentFilters }) {
    ensurePeriods(currentFilters);
    const years = anosDisponiveis && anosDisponiveis.length ? anosDisponiveis : [currentFilters.year];
    const activePeriods = state.showThird && state.periods.length >= 3 ? state.periods.slice(0, 3) : state.periods.slice(0, 2);

    const presets = [
      ['mom', 'Mês ant. vs Atual'],
      ['yoy', 'Ano passado (mês)'],
      ['qoq', 'Trimestre vs Ant.'],
      ['yoy_year', 'Ano vs Anterior'],
      ['last3', 'Últimos 3 meses'],
      ['custom', 'Personalizado']
    ];

    const html = `
      <section class="card bi-card" style="gap:10px;">
        <div class="list-card-top" style="flex-wrap:wrap; gap:8px;">
          <div class="bi-preset-pills">
            ${presets.map(([id, lbl]) => `
              <button type="button" class="bi-pill-btn ${state.preset === id ? 'is-active' : ''}" data-cmp-preset="${id}">${lbl}</button>
            `).join('')}
          </div>
          <div class="module-actions" style="gap:6px;">
            <button type="button" class="btn btn-sm" id="btn-cmp-swap">Inverter A ↔ B</button>
            <button type="button" class="btn btn-sm" id="btn-cmp-third">${state.showThird ? 'Remover 3º' : '+ 3º período'}</button>
          </div>
        </div>
        <div class="bi-cmp-slots ${activePeriods.length === 3 ? 'has-three' : ''}">
          ${activePeriods.map((p, idx) => renderPeriodPicker(p, idx, years)).join('')}
        </div>
      </section>
      <div id="bi-cmp-result" class="bi-cmp-result-wrap">${renderResultInner()}</div>
    `;

    function runCompare(container, dominio) {
      const resultEl = container.querySelector('#bi-cmp-result');
      const toSend = (state.showThird && state.periods.length >= 3 ? state.periods.slice(0, 3) : state.periods.slice(0, 2)).map((p) => ({ ...p }));
      for (const p of toSend) {
        if (p.mode === 'CUSTOM' && (!p.start || !p.end)) return;
      }
      state.loading = true;
      state.error = '';
      if (resultEl) resultEl.innerHTML = renderResultInner();

      global.CTI_API.post('/api/bi/compare', {
        dominio: dominio || undefined,
        periods: toSend
      }).then((res) => {
        state.lastResult = res;
        state.error = '';
      }).catch((err) => {
        state.error = err.message || 'Erro ao comparar períodos.';
      }).finally(() => {
        state.loading = false;
        const mount = container.querySelector('#bi-cmp-result');
        if (mount) mount.innerHTML = renderResultInner();
      });
    }

    function bind(container, rerender) {
      const now = new Date();
      const curY = Number(currentFilters?.year || now.getFullYear());
      const curM = Number(currentFilters?.month || (now.getMonth() + 1));
      const dom = currentFilters?.dominio;

      if (!state.lastResult && !state.loading) {
        runCompare(container, dom);
      }

      for (const b of container.querySelectorAll('[data-cmp-preset]')) {
        b.addEventListener('click', () => {
          const next = b.getAttribute('data-cmp-preset');
          state.preset = next;
          state.periods = buildPresetPeriods(next, curY, curM);
          state.showThird = state.periods.length >= 3;
          state.lastResult = null;
          rerender();
        });
      }

      container.querySelector('#btn-cmp-swap')?.addEventListener('click', () => {
        if (state.periods.length >= 2) {
          const tmp = state.periods[0];
          state.periods[0] = state.periods[1];
          state.periods[1] = tmp;
          state.lastResult = null;
          rerender();
        }
      });

      container.querySelector('#btn-cmp-third')?.addEventListener('click', () => {
        state.showThird = !state.showThird;
        if (state.showThird && state.periods.length < 3) {
          const m2 = shiftMonth(curY, curM, -2);
          state.periods.push({ mode: 'MONTH', year: m2.year, month: m2.month });
        }
        state.lastResult = null;
        rerender();
      });

      const updateSlot = (idx, patch, shouldRerender) => {
        state.preset = 'custom-mix';
        state.periods[idx] = { ...state.periods[idx], ...patch };
        state.lastResult = null;
        if (shouldRerender) rerender();
        else runCompare(container, dom);
      };

      for (const sel of container.querySelectorAll('.bi-cmp-mode')) {
        sel.addEventListener('change', () => {
          const idx = Number(sel.getAttribute('data-idx'));
          const m = sel.value;
          if (m === 'CUSTOM') updateSlot(idx, { mode: 'CUSTOM', start: `${curY}-${pad2(curM)}-01`, end: lastDayIso(curY, curM) }, true);
          else if (m === 'QUARTER') updateSlot(idx, { mode: 'QUARTER', year: curY, quarter: Math.ceil(curM / 3) }, true);
          else if (m === 'SEMESTER') updateSlot(idx, { mode: 'SEMESTER', year: curY, semester: curM <= 6 ? 1 : 2 }, true);
          else if (m === 'YEAR') updateSlot(idx, { mode: 'YEAR', year: curY }, true);
          else updateSlot(idx, { mode: 'MONTH', year: curY, month: curM }, true);
        });
      }
      for (const el of container.querySelectorAll('.bi-cmp-month')) {
        el.addEventListener('change', () => updateSlot(Number(el.getAttribute('data-idx')), { month: Number(el.value) }, false));
      }
      for (const el of container.querySelectorAll('.bi-cmp-quarter')) {
        el.addEventListener('change', () => updateSlot(Number(el.getAttribute('data-idx')), { quarter: Number(el.value) }, false));
      }
      for (const el of container.querySelectorAll('.bi-cmp-semester')) {
        el.addEventListener('change', () => updateSlot(Number(el.getAttribute('data-idx')), { semester: Number(el.value) }, false));
      }
      for (const el of container.querySelectorAll('.bi-cmp-year')) {
        el.addEventListener('change', () => updateSlot(Number(el.getAttribute('data-idx')), { year: Number(el.value) }, false));
      }
      for (const el of container.querySelectorAll('.bi-cmp-start')) {
        el.addEventListener('change', () => updateSlot(Number(el.getAttribute('data-idx')), { start: el.value }, false));
      }
      for (const el of container.querySelectorAll('.bi-cmp-end')) {
        el.addEventListener('change', () => updateSlot(Number(el.getAttribute('data-idx')), { end: el.value }, false));
      }
    }

    return { html, bind };
  }

  function resetCache() {
    state.lastResult = null;
  }

  global.CTI_BI_COMPARE = {
    renderCompareTab,
    resetCache
  };
})(window);
