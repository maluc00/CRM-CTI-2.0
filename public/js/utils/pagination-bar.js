(function attachPaginationBar(global) {
  'use strict';

  const PAGE_SIZES = [10, 20, 25, 50, 100];

  function renderHtml({ page = 1, pageSize = 20, total = 0 } = {}) {
    const totalNum = Math.max(0, Number(total || 0));
    const size = PAGE_SIZES.includes(Number(pageSize)) ? Number(pageSize) : 20;
    const totalPages = Math.max(1, Math.ceil(totalNum / size));
    const curPage = Math.max(1, Math.min(totalPages, Number(page || 1)));
    const startIdx = totalNum === 0 ? 0 : (curPage - 1) * size + 1;
    const endIdx = Math.min(totalNum, curPage * size);

    return `
      <div class="pagination-bar">
        <span class="form-hint mono">${totalNum === 0 ? 'Nenhum registro encontrado' : `Exibindo ${startIdx}-${endIdx} de ${totalNum}`}</span>
        <div class="pagination-controls">
          <label class="form-hint" style="display:inline-flex; align-items:center; gap:6px;">
            <span>Por página</span>
            <select class="form-select" data-pg-size style="width:78px; min-height:32px; padding:4px 8px;">
              ${PAGE_SIZES.map((n) => `<option value="${n}" ${n === size ? 'selected' : ''}>${n}</option>`).join('')}
            </select>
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
        onPageSizeChange?.(Number(ev.target.value || 20));
      }
    });
  }

  global.CTI_PAGINATION = {
    PAGE_SIZES,
    renderHtml,
    bind
  };
})(window);
