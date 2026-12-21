(function attachPaginationBar(global) {
  'use strict';

  const PAGE_SIZES = [10, 15, 20, 25, 50, 100];
  const MIN_PAGE_SIZE = 1;
  const MAX_PAGE_SIZE = 100;

  function clampPageSize(val, fallback = 20) {
    const n = Math.round(Number(val));
    if (!Number.isFinite(n) || n < MIN_PAGE_SIZE) return fallback;
    return Math.min(MAX_PAGE_SIZE, n);
  }

  function renderHtml({ page = 1, pageSize = 20, total = 0 } = {}) {
    const totalNum = Math.max(0, Number(total || 0));
    const size = clampPageSize(pageSize, 20);
    const totalPages = Math.max(1, Math.ceil(totalNum / size));
    const curPage = Math.max(1, Math.min(totalPages, Number(page || 1)));
    const startIdx = totalNum === 0 ? 0 : (curPage - 1) * size + 1;
    const endIdx = Math.min(totalNum, curPage * size);

    return `
      <div class="pagination-bar">
        <span class="form-hint mono">${totalNum === 0 ? 'Nenhum registro encontrado' : `Exibindo ${startIdx}-${endIdx} de ${totalNum}`}</span>
        <div class="pagination-controls">
          <label class="form-hint" style="display:inline-flex; align-items:center; gap:6px;" title="Digite de 1 a 100 ou escolha uma sugestão (Enter para aplicar)">
            <span>Por página</span>
            <input class="form-control mono" type="number" inputmode="numeric" min="${MIN_PAGE_SIZE}" max="${MAX_PAGE_SIZE}" step="1" data-pg-size list="cti-pg-size-presets" value="${size}" style="width:72px; min-height:32px; padding:4px 8px;" />
            <datalist id="cti-pg-size-presets">
              ${PAGE_SIZES.map((n) => `<option value="${n}"></option>`).join('')}
            </datalist>
          </label>
          <button type="button" class="btn btn-sm" data-pg-prev="${curPage - 1}" ${curPage <= 1 ? 'disabled' : ''}>Anterior</button>
          <span class="mono form-hint">Pág. ${curPage} / ${totalPages}</span>
          <button type="button" class="btn btn-sm" data-pg-next="${curPage + 1}" ${curPage >= totalPages ? 'disabled' : ''}>Próxima</button>
        </div>
      </div>
    `;
  }

  function bind(rootEl, { onPageChange, onPageSizeChange } = {}) {
    if (!rootEl || rootEl.dataset.pgBound === '1') return;
    rootEl.dataset.pgBound = '1';

    const applySize = (inp) => {
      const next = clampPageSize(inp.value, 20);
      inp.value = String(next);
      onPageSizeChange?.(next);
    };

    rootEl.addEventListener('click', (ev) => {
      const prevBtn = ev.target.closest('[data-pg-prev]');
      if (prevBtn && !prevBtn.disabled) {
        onPageChange?.(Number(prevBtn.getAttribute('data-pg-prev')));
        return;
      }
      const nextBtn = ev.target.closest('[data-pg-next]');
      if (nextBtn && !nextBtn.disabled) {
        onPageChange?.(Number(nextBtn.getAttribute('data-pg-next')));
      }
    });

    rootEl.addEventListener('change', (ev) => {
      if (ev.target && ev.target.hasAttribute('data-pg-size')) {
        applySize(ev.target);
      }
    });

    rootEl.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && ev.target && ev.target.hasAttribute('data-pg-size')) {
        ev.preventDefault();
        applySize(ev.target);
      }
    });
  }

  global.CTI_PAGINATION = {
    PAGE_SIZES,
    MIN_PAGE_SIZE,
    MAX_PAGE_SIZE,
    clampPageSize,
    renderHtml,
    bind
  };
})(window);
