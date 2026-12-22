(function attachCardFeesEditor(global) {
  'use strict';

  function fmtPct(v) {
    if (v === undefined || v === null || v === '') return '';
    const n = Number(String(v).replace(',', '.'));
    return Number.isFinite(n) ? n.toFixed(2).replace('.', ',') : '';
  }

  function parsePct(v) {
    const clean = String(v ?? '').trim().replace(',', '.');
    if (!clean) return null;
    const n = Number(clean);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.round(Math.min(49.99, n) * 100) / 100;
  }

  function renderHtml(fees = {}) {
    const f = fees && typeof fees === 'object' ? fees : {};
    const parcelas = f.credito_parcelas && typeof f.credito_parcelas === 'object' ? f.credito_parcelas : {};
    const customCount = Object.keys(parcelas).filter((k) => parcelas[k] !== undefined && parcelas[k] !== null && parcelas[k] !== '').length;

    return `
      <div class="auth-form" style="gap:10px;" data-card-fees-root="1">
        <div class="grid-2">
          <div class="form-group">
            <label class="form-label" for="cfg-fee-deb">Débito (%)</label>
            <input id="cfg-fee-deb" class="form-control mono" type="text" inputmode="decimal" placeholder="1,49" autocomplete="off" value="${fmtPct(f.debito_pct ?? 1.49)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="cfg-fee-pix">PIX (% — opcional)</label>
            <input id="cfg-fee-pix" class="form-control mono" type="text" inputmode="decimal" placeholder="0,00" autocomplete="off" value="${fmtPct(f.pix_pct ?? 0)}" />
          </div>
        </div>
        <div class="grid-2">
          <div class="form-group">
            <label class="form-label" for="cfg-fee-cred1">Crédito à vista 1x (%)</label>
            <input id="cfg-fee-cred1" class="form-control mono" type="text" inputmode="decimal" placeholder="3,19" autocomplete="off" value="${fmtPct(f.credito_1x_pct ?? 3.19)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="cfg-fee-credp">Parcelado padrão (%)</label>
            <input id="cfg-fee-credp" class="form-control mono" type="text" inputmode="decimal" placeholder="4,99" autocomplete="off" value="${fmtPct(f.credito_parcelado_pct ?? 4.99)}" />
          </div>
        </div>
        <details class="disclosure-box">
          <summary style="cursor:pointer; font-weight:600; font-size:12.5px;">
            Tabela detalhada por parcela (2x a 12x)${customCount > 0 ? ` · ${customCount} definida(s)` : ' · usa o padrão se vazio'}
          </summary>
          <div style="margin-top:10px; display:grid; grid-template-columns:repeat(auto-fill, minmax(92px, 1fr)); gap:8px;">
            ${Array.from({ length: 11 }, (_, idx) => {
              const p = idx + 2;
              const val = parcelas[String(p)];
              return `
                <label class="form-group" style="gap:3px; margin:0;">
                  <span class="form-hint mono" style="font-weight:600;">${p}x (%)</span>
                  <input class="form-control mono" style="min-height:32px; padding:4px 8px;" type="text" inputmode="decimal" placeholder="${fmtPct(f.credito_parcelado_pct ?? 4.99)}" data-fee-parc="${p}" value="${val !== undefined && val !== null ? fmtPct(val) : ''}" />
                </label>
              `;
            }).join('')}
          </div>
        </details>
      </div>
    `;
  }

  function readValues(rootEl, fallback = {}) {
    const base = fallback && typeof fallback === 'object' ? fallback : {};
    const valOf = (sel, fb) => {
      const el = rootEl?.querySelector(sel);
      if (!el) return Number(fb || 0);
      const parsed = parsePct(el.value);
      return parsed === null ? 0 : parsed;
    };
    const creditoParcelas = {};
    if (rootEl) {
      for (const inp of rootEl.querySelectorAll('[data-fee-parc]')) {
        const p = inp.getAttribute('data-fee-parc');
        const parsed = parsePct(inp.value);
        if (parsed !== null) creditoParcelas[p] = parsed;
      }
    }
    return {
      ...base,
      pix_pct: valOf('#cfg-fee-pix', base.pix_pct ?? 0),
      debito_pct: valOf('#cfg-fee-deb', base.debito_pct ?? 1.49),
      credito_1x_pct: valOf('#cfg-fee-cred1', base.credito_1x_pct ?? 3.19),
      credito_parcelado_pct: valOf('#cfg-fee-credp', base.credito_parcelado_pct ?? 4.99),
      credito_parcelas: creditoParcelas
    };
  }

  function estimateRatePct(fees = {}, meio = 'PIX', parcelas = 1) {
    const f = fees && typeof fees === 'object' ? fees : {};
    const m = String(meio || 'PIX').toUpperCase();
    if (m === 'PIX') return Number(f.pix_pct || 0);
    if (m === 'CARTAO_DEBITO') return Number(f.debito_pct || 0);
    if (m === 'CARTAO_CREDITO') {
      const p = Math.max(1, Math.min(12, Math.round(Number(parcelas || 1))));
      if (p <= 1) return Number(f.credito_1x_pct || 0);
      const tbl = f.credito_parcelas || {};
      if (tbl[String(p)] !== undefined && tbl[String(p)] !== null && tbl[String(p)] !== '') {
        return Number(tbl[String(p)]);
      }
      return Number(f.credito_parcelado_pct || 0);
    }
    return 0;
  }

  global.CTI_CARD_FEES = {
    renderHtml,
    readValues,
    estimateRatePct
  };
})(window);
