(function attachThermalPrinter(global) {
  'use strict';

  function triggerBrowserPrint(payload) {
    const { escapeHtml } = global.CTI_UI;
    let sheet = document.getElementById('print-sheet-root');
    if (!sheet) {
      sheet = document.createElement('div');
      sheet.id = 'print-sheet-root';
      document.body.appendChild(sheet);
    }

    const paper = payload.paper_width || '80mm';
    sheet.className = `paper-${paper}`;
    sheet.innerHTML = `
      <pre>${escapeHtml((payload.lines || []).join('\n'))}</pre>
      <div class="print-qr-wrap">
        <div>${payload.qr_svg || ''}</div>
        <div style="font-size:9px;">${escapeHtml(payload.codigo_os || '')}</div>
      </div>
    `;
    global.print();
  }

  function openPrintPreviewModal(osId, initialPayload) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    let currentPayload = initialPayload;

    ModalManager.open({
      size: 'md',
      title: `Comprovante ${currentPayload.codigo_os}`,
      subtitle: 'Layout adaptativo automático conforme tamanho de papel',
      bodyHtml: `
        <div class="module-actions" style="justify-content:space-between;">
          <div class="segmented" id="print-paper-tabs">
            ${['80mm', '76mm', '58mm', '50x30mm', 'A4'].map((w) => `
              <button type="button" class="segmented-btn ${currentPayload.paper_width === w ? 'is-active' : ''}" data-paper="${w}">${w}</button>
            `).join('')}
          </div>
          <span class="badge mono" id="print-col-badge">${currentPayload.columns} col</span>
        </div>
        <div id="print-preview-stage"></div>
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

        function renderStage() {
          const w = currentPayload.paper_width || '80mm';
          colBadge.textContent = `${currentPayload.columns} col`;
          stage.innerHTML = `
            <div class="receipt-preview width-${escapeHtml(w)}">
              <pre>${escapeHtml((currentPayload.lines || []).join('\n'))}</pre>
              <div style="display:flex; flex-direction:column; align-items:center; margin-top:10px; gap:4px;">
                <div>${currentPayload.qr_svg || ''}</div>
                <span style="font-size:10px;">Rastreio: ${escapeHtml(currentPayload.codigo_os)}</span>
              </div>
            </div>
          `;
        }

        for (const btn of win.querySelectorAll('[data-paper]')) {
          btn.addEventListener('click', async () => {
            const paper = btn.getAttribute('data-paper');
            for (const b of win.querySelectorAll('[data-paper]')) b.classList.toggle('is-active', b === btn);
            try {
              const res = await global.CTI_API.get(`/api/printer/os/${osId}/preview?paper_width=${encodeURIComponent(paper)}`);
              currentPayload = res.payload;
              renderStage();
            } catch (err) {
              Toast.show(err.message, 'danger');
            }
          });
        }

        win.querySelector('[data-prn-wpp]')?.addEventListener('click', () => global.CTI_RECEIPT_IMAGE?.openReceiptShareModal(osId));
        win.querySelector('[data-prn-browser]').addEventListener('click', () => triggerBrowserPrint(currentPayload));
        const directBtn = win.querySelector('[data-prn-direct]');
        directBtn.addEventListener('click', async () => {
          directBtn.disabled = true;
          try {
            const res = await global.CTI_API.post(`/api/printer/os/${osId}/print`, {
              paper_width: currentPayload.paper_width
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

        renderStage();
      }
    });
  }

  async function printOrderById(osId, opts = {}) {
    const { Toast } = global.CTI_UI;
    try {
      if (opts.previewOnly) {
        const res = await global.CTI_API.get(`/api/printer/os/${osId}/preview`);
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
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const b = currentPrinterCfg.blocks || {};

    ModalManager.open({
      size: 'sm',
      title: 'Personalizar Blocos do Recibo',
      subtitle: 'Ligue ou desligue seções exibidas na impressão térmica e A4',
      guardDirty: true,
      bodyHtml: `
        <div class="auth-form">
          <div class="list-card-top">
            <span>Exibir slogan abaixo da marca</span>
            <label class="switch"><input type="checkbox" id="blk-slogan" ${b.show_slogan !== false ? 'checked' : ''} /><span class="switch-track"></span></label>
          </div>
          <div class="list-card-top">
            <span>Dados da peça (marca, material, medida)</span>
            <label class="switch"><input type="checkbox" id="blk-piece" ${b.show_piece_info !== false ? 'checked' : ''} /><span class="switch-track"></span></label>
          </div>
          <div class="list-card-top">
            <span>Exibir localizador / gaveta</span>
            <label class="switch"><input type="checkbox" id="blk-loc" ${b.show_locator !== false ? 'checked' : ''} /><span class="switch-track"></span></label>
          </div>
          <div class="list-card-top">
            <span>Termo de risco em lentes frágeis</span>
            <label class="switch"><input type="checkbox" id="blk-risk" ${b.show_lens_risk !== false ? 'checked' : ''} /><span class="switch-track"></span></label>
          </div>
          <div class="list-card-top">
            <span>Canhoto do cliente com picote</span>
            <label class="switch"><input type="checkbox" id="blk-stub" ${b.show_client_stub !== false ? 'checked' : ''} /><span class="switch-track"></span></label>
          </div>
          <div class="form-group">
            <label class="form-label" for="blk-footer">Texto de rodapé / garantia no canhoto</label>
            <input id="blk-footer" class="form-control" type="text" maxlength="120" value="${escapeHtml(b.footer_note || 'Garantia técnica de 90 dias no serviço.')}" />
          </div>
        </div>
      `,
      footerHtml: `<button type="button" class="btn" data-blk-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-blk-save>Salvar Layout</button>`,
      onMount: (win, ctrl) => {
        const saveBtn = win.querySelector('[data-blk-save]');
        win.querySelector('[data-blk-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', async () => {
          saveBtn.disabled = true;
          const nextBlocks = {
            show_slogan: win.querySelector('#blk-slogan').checked,
            show_piece_info: win.querySelector('#blk-piece').checked,
            show_locator: win.querySelector('#blk-loc').checked,
            show_lens_risk: win.querySelector('#blk-risk').checked,
            show_client_stub: win.querySelector('#blk-stub').checked,
            footer_note: win.querySelector('#blk-footer').value.trim() || 'Garantia técnica de 90 dias no serviço.'
          };
          const nextPrinter = { ...currentPrinterCfg, blocks: nextBlocks };
          try {
            const res = await global.CTI_API.put('/api/system/settings', { printer_config: nextPrinter });
            global.CTI_STATE.setState({ settings: res.settings });
            ctrl.markClean();
            ctrl.close();
            Toast.show('Blocos de impressão atualizados.', 'ok');
            if (onSaved) onSaved(nextPrinter);
          } catch (err) {
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
          }
        });
      }
    });
  }

  global.CTI_PRINTER = {
    printOrderById,
    openPrintPreviewModal,
    openPrintBlocksEditorModal
  };
})(window);
