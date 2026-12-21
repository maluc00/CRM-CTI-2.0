(function attachThermalPrinter(global) {
  'use strict';

  const DOC_TYPE_TABS = [
    { id: 'CLIENT_PRINT', label: 'Cliente' },
    { id: 'WORKSHOP_ORDER', label: 'Oficina' },
    { id: 'COMBINED_STUB', label: 'c/ Picote' }
  ];

  const PAPER_SIZES = ['80mm', '76mm', '58mm', '50x30mm', 'A4'];

  function applyDynamicPageSize(paper) {
    let styleEl = document.getElementById('cti-dynamic-page-style');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'cti-dynamic-page-style';
      document.head.appendChild(styleEl);
    }
    const sizeMap = {
      '80mm': '80mm auto',
      '76mm': '76mm auto',
      '58mm': '58mm auto',
      '50x30mm': '50mm 30mm',
      A4: 'A4 portrait'
    };
    const ruleSize = sizeMap[paper] || '80mm auto';
    styleEl.textContent = `@media print { @page { size: ${ruleSize}; margin: ${paper === 'A4' ? '8mm' : '2mm'}; } }`;
  }

  function triggerBrowserPrint(payload) {
    const { escapeHtml } = global.CTI_UI;
    let sheet = document.getElementById('print-sheet-root');
    if (!sheet) {
      sheet = document.createElement('div');
      sheet.id = 'print-sheet-root';
      document.body.appendChild(sheet);
    }

    const paper = payload.paper_width || '80mm';
    applyDynamicPageSize(paper);
    sheet.className = `paper-${paper}`;
    const qrHtml = payload.qr_svg
      ? `<div class="print-qr-wrap"><div>${payload.qr_svg}</div><div style="font-size:9px;">${escapeHtml(payload.codigo_os || '')}</div></div>`
      : '';
    sheet.innerHTML = `<pre>${escapeHtml((payload.lines || []).join('\n'))}</pre>${qrHtml}`;
    global.print();
  }

  function openPrintPreviewModal(osId, initialPayload) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const isGestao = global.CTI_STATE?.state?.operator?.perfil === 'GESTAO' || Boolean(global.CTI_STATE?.state?.gestaoElevated);
    let currentPayload = initialPayload;
    let activePaper = currentPayload.paper_width || currentPayload.default_paper_width || '80mm';
    let activeDocType = currentPayload.doc_type === 'CLIENT_DIGITAL'
      ? 'CLIENT_PRINT'
      : (currentPayload.doc_type || currentPayload.default_doc_type || 'COMBINED_STUB');

    ModalManager.open({
      size: 'md',
      title: `Comprovante ${currentPayload.codigo_os}`,
      subtitle: 'Escolha a via (Cliente ou Oficina) e o papel. O padrão é aplicado automaticamente.',
      bodyHtml: `
        <div class="auth-form" style="gap:10px;">
          <div class="module-actions" style="justify-content:space-between; flex-wrap:wrap; gap:8px;">
            <div class="segmented" id="print-doc-tabs">
              ${DOC_TYPE_TABS.map((d) => `
                <button type="button" class="segmented-btn ${activeDocType === d.id ? 'is-active' : ''}" data-doc-type="${d.id}">${d.label}</button>
              `).join('')}
            </div>
            <div class="module-actions" style="gap:6px;">
              ${isGestao ? `<button type="button" class="btn btn-sm" id="btn-prn-set-default" title="Usar este papel e via automaticamente em toda a oficina">Marcar como padrão</button>` : ''}
              ${isGestao ? `<button type="button" class="btn btn-sm btn-ghost" id="btn-prn-edit-layout">Editar Layout</button>` : ''}
            </div>
          </div>
          <div class="module-actions" style="justify-content:space-between; flex-wrap:wrap; gap:8px;">
            <div class="segmented" id="print-paper-tabs">
              ${PAPER_SIZES.map((w) => `
                <button type="button" class="segmented-btn ${activePaper === w ? 'is-active' : ''}" data-paper="${w}">${w}</button>
              `).join('')}
            </div>
            <span class="badge mono" id="print-col-badge">${currentPayload.columns} col</span>
          </div>
          <div id="print-preview-stage"></div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn" data-prn-wpp>
          <span class="icon">${icon('send')}</span><span>Comprovante PNG</span>
        </button>
        <button type="button" class="btn" data-prn-direct>
          <span class="icon">${icon('bolt')}</span><span>Enviar Direto (ESC/POS)</span>
        </button>
        <button type="button" class="btn btn-accent" data-prn-browser>
          <span class="icon">${icon('printer')}</span><span>Imprimir pelo Navegador</span>
        </button>
      `,
      onMount: (win) => {
        const stage = win.querySelector('#print-preview-stage');
        const colBadge = win.querySelector('#print-col-badge');
        const defBtn = win.querySelector('#btn-prn-set-default');

        function syncDefaultBtn() {
          if (!defBtn) return;
          const cfg = global.CTI_STATE?.state?.settings?.printer_config || {};
          const curDefPaper = cfg.paper_width || currentPayload.default_paper_width || '80mm';
          const curDefDoc = cfg.default_doc_type || currentPayload.default_doc_type || 'COMBINED_STUB';
          const isDefault = activePaper === curDefPaper && activeDocType === curDefDoc;
          defBtn.textContent = isDefault ? 'Padrão atual' : 'Marcar como padrão';
          defBtn.disabled = isDefault;
        }

        function renderStage() {
          const w = currentPayload.paper_width || '80mm';
          colBadge.textContent = `${currentPayload.columns} col`;
          const qrBlock = currentPayload.qr_svg
            ? `<div style="display:flex; flex-direction:column; align-items:center; margin-top:10px; gap:4px;"><div>${currentPayload.qr_svg}</div><span style="font-size:10px;">Rastreio: ${escapeHtml(currentPayload.codigo_os)}</span></div>`
            : '';
          stage.innerHTML = `<div class="receipt-preview width-${escapeHtml(w)}"><pre>${escapeHtml((currentPayload.lines || []).join('\n'))}</pre>${qrBlock}</div>`;
          syncDefaultBtn();
        }

        async function reloadPreview() {
          try {
            const qs = new URLSearchParams({ paper_width: activePaper, doc_type: activeDocType });
            const res = await global.CTI_API.get(`/api/printer/os/${osId}/preview?${qs.toString()}`);
            currentPayload = res.payload;
            renderStage();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        }

        for (const btn of win.querySelectorAll('[data-doc-type]')) {
          btn.addEventListener('click', () => {
            activeDocType = btn.getAttribute('data-doc-type');
            for (const b of win.querySelectorAll('[data-doc-type]')) b.classList.toggle('is-active', b === btn);
            reloadPreview();
          });
        }

        for (const btn of win.querySelectorAll('[data-paper]')) {
          btn.addEventListener('click', () => {
            activePaper = btn.getAttribute('data-paper');
            for (const b of win.querySelectorAll('[data-paper]')) b.classList.toggle('is-active', b === btn);
            reloadPreview();
          });
        }

        defBtn?.addEventListener('click', async () => {
          defBtn.disabled = true;
          const curCfg = global.CTI_STATE?.state?.settings?.printer_config || {};
          const nextPrinter = { ...curCfg, paper_width: activePaper, default_doc_type: activeDocType };
          try {
            const res = await global.CTI_API.put('/api/system/settings', { printer_config: nextPrinter });
            global.CTI_STATE.setState({ settings: res.settings });
            Toast.show(`Padrão atualizado: ${activePaper} (${DOC_TYPE_TABS.find((x) => x.id === activeDocType)?.label || activeDocType}).`, 'ok');
            syncDefaultBtn();
          } catch (err) {
            Toast.show(err.message, 'danger');
            defBtn.disabled = false;
          }
        });

        win.querySelector('#btn-prn-edit-layout')?.addEventListener('click', () => {
          global.CTI_PRINT_COMPOSER?.open(global.CTI_STATE?.state?.settings || {}, () => reloadPreview());
        });

        win.querySelector('[data-prn-wpp]')?.addEventListener('click', () => global.CTI_RECEIPT_IMAGE?.openReceiptShareModal(osId));
        win.querySelector('[data-prn-browser]').addEventListener('click', () => triggerBrowserPrint(currentPayload));

        const directBtn = win.querySelector('[data-prn-direct]');
        directBtn.addEventListener('click', async () => {
          directBtn.disabled = true;
          try {
            const res = await global.CTI_API.post(`/api/printer/os/${osId}/print`, {
              paper_width: activePaper,
              doc_type: activeDocType
            });
            if (res.printed_direct) {
              Toast.show(`Enviado direto para impressora (${res.driver_used}).`, 'ok');
            } else {
              Toast.show(res.fallback_reason || 'Impressora direta não configurada; usando navegador.', 'info');
              triggerBrowserPrint(res.payload);
            }
          } catch (err) {
            Toast.show(err.message, 'danger');
          } finally {
            directBtn.disabled = false;
          }
        });

        win.addEventListener('keydown', (ev) => {
          if (ev.target && ev.target.matches('input, select, textarea')) return;
          if (['1', '2', '3', '4', '5'].includes(ev.key)) {
            const nextPaper = PAPER_SIZES[Number(ev.key) - 1];
            if (!nextPaper) return;
            activePaper = nextPaper;
            for (const b of win.querySelectorAll('[data-paper]')) b.classList.toggle('is-active', b.getAttribute('data-paper') === nextPaper);
            reloadPreview();
          } else if (ev.ctrlKey && ev.key === 'Enter') {
            ev.preventDefault();
            triggerBrowserPrint(currentPayload);
          }
        });

        renderStage();
      }
    });
  }

  async function printOrderById(osId, opts = {}) {
    const { Toast } = global.CTI_UI;
    try {
      if (opts.previewOnly) {
        const qs = new URLSearchParams();
        if (opts.paper_width) qs.set('paper_width', opts.paper_width);
        if (opts.doc_type) qs.set('doc_type', opts.doc_type);
        const res = await global.CTI_API.get(`/api/printer/os/${osId}/preview${qs.toString() ? `?${qs.toString()}` : ''}`);
        openPrintPreviewModal(osId, res.payload);
        return;
      }
      const res = await global.CTI_API.post(`/api/printer/os/${osId}/print`, opts);
      if (res.printed_direct) {
        Toast.show(`Enviado direto para impressora térmica (${res.driver_used}).`, 'ok');
        return;
      }
      openPrintPreviewModal(osId, res.payload);
    } catch (err) {
      Toast.show(err.message, 'danger');
    }
  }

  function openPrintBlocksEditorModal(currentPrinterCfg = {}, onSaved) {
    if (global.CTI_PRINT_COMPOSER) {
      const settings = { ...(global.CTI_STATE?.state?.settings || {}), printer_config: currentPrinterCfg };
      global.CTI_PRINT_COMPOSER.open(settings, onSaved);
      return;
    }
  }

  global.CTI_PRINTER = {
    printOrderById,
    openPrintPreviewModal,
    openPrintBlocksEditorModal
  };
})(window);
