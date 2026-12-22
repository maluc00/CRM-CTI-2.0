(function attachInsightsStrip(global) {
  'use strict';

  const SEV_META = {
    atencao: { label: 'Atenção', cls: 'badge-warn' },
    oportunidade: { label: 'Oportunidade', cls: 'badge-ok' },
    info: { label: 'Insight', cls: 'badge-accent' }
  };

  async function renderInto(mountEl, opts = {}) {
    if (!mountEl) return;
    const { escapeHtml, Toast } = global.CTI_UI;
    const period = opts.period || 'month';
    const ref = opts.ref || '';
    const dominio = opts.dominio || 'ALL';
    const modulo = opts.modulo || 'FECHAMENTO';
    const maxItems = Number(opts.maxItems || 2);

    try {
      const qs = new URLSearchParams({ status: 'ativo', modulo, limit: String(maxItems) });
      if (ref) qs.set('periodo_ref', ref);
      if (dominio && dominio !== 'ALL') qs.set('dominio', dominio);
      let data = await global.CTI_API.get(`/api/insights?${qs.toString()}`);
      let list = Array.isArray(data.insights) ? data.insights : [];

      if (list.length === 0 && opts.autoRefresh !== false) {
        data = await global.CTI_API.post('/api/insights/refresh', { period, ref, dominio });
        list = (Array.isArray(data.insights) ? data.insights : [])
          .filter((i) => !modulo || modulo === 'ALL' || i.modulo_alvo === modulo || i.modulo_alvo === 'GERAL')
          .slice(0, maxItems);
      }

      if (list.length === 0) {
        mountEl.innerHTML = '';
        return;
      }

      mountEl.innerHTML = `
        <div class="insights-strip-grid">
          ${list.map((it) => {
            const meta = SEV_META[it.severidade] || SEV_META.info;
            return `
              <article class="card card-pad insight-mini-card" data-insight-id="${it.id}">
                <div class="list-card-top" style="gap:8px;">
                  <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; min-width:0;">
                    <span class="badge ${meta.cls}">${escapeHtml(meta.label)}</span>
                    <strong style="font-size:13px;">${escapeHtml(it.titulo)}</strong>
                  </div>
                  <button type="button" class="btn btn-sm btn-ghost" data-insight-dismiss="${it.id}" title="Dispensar insight">Dispensar</button>
                </div>
                <p class="form-hint" style="margin:4px 0 0;">${escapeHtml(it.resumo)}</p>
                ${it.acao_sugerida ? `<p class="form-hint" style="margin:2px 0 0; color:var(--text-primary); font-weight:500;">${escapeHtml(it.acao_sugerida)}</p>` : ''}
              </article>
            `;
          }).join('')}
        </div>
      `;

      for (const btn of mountEl.querySelectorAll('[data-insight-dismiss]')) {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-insight-dismiss');
          btn.disabled = true;
          try {
            await global.CTI_API.post(`/api/insights/${id}/status`, { status: 'dispensado' });
            renderInto(mountEl, { ...opts, autoRefresh: false });
          } catch (err) {
            Toast.show(err.message, 'danger');
            btn.disabled = false;
          }
        });
      }
    } catch (_err) {
      mountEl.innerHTML = '';
    }
  }

  global.CTI_INSIGHTS_STRIP = { renderInto };
})(window);
