(function attachReceiptImageUtil(global) {
  'use strict';

  function loadQrImage(svgMarkup) {
    return new Promise((resolve) => {
      if (!svgMarkup || typeof Blob === 'undefined') {
        resolve(null);
        return;
      }
      try {
        const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
          URL.revokeObjectURL(url);
          resolve(img);
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          resolve(null);
        };
        img.src = url;
      } catch (_e) {
        resolve(null);
      }
    });
  }

  function canvasToBlob(canvas) {
    return new Promise((resolve) => {
      if (typeof canvas.toBlob === 'function') {
        canvas.toBlob((blob) => resolve(blob), 'image/png');
      } else {
        resolve(null);
      }
    });
  }

  async function renderReceiptCanvas(payload, opts = {}) {
    const rawLines = Array.isArray(payload.lines) ? payload.lines : [];
    const lines = rawLines.length > 0 ? rawLines : [payload.codigo_os || 'Comprovante'];
    const accent = opts.accentColor || global.CTI_STATE?.state?.settings?.accent_color || '#0F766E';
    const brandName = opts.brandName || global.CTI_STATE?.state?.settings?.brand_name || 'CTI Pro Oficina';

    const width = 560;
    const scale = 2;
    const padX = 28;
    const lineH = 22;
    const headerH = 88;
    const qrImg = await loadQrImage(payload.qr_svg);
    const qrBoxH = qrImg ? 156 : 44;
    const bodyH = lines.length * lineH + 36;
    const height = headerH + bodyH + qrBoxH + 24;

    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);

    // Fundo claro limpo estilo comprovante digital
    ctx.fillStyle = '#FBF9F5';
    ctx.fillRect(0, 0, width, height);

    // Barra superior de marca
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, width, 10);

    // Borda externa sutil
    ctx.strokeStyle = '#E4DFD5';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(1, 1, width - 2, height - 2);

    // Cabecalho
    ctx.fillStyle = '#18181B';
    ctx.font = '700 20px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(String(brandName).slice(0, 34), padX, 42);

    ctx.fillStyle = '#6B7280';
    ctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('COMPROVANTE DIGITAL DE ATENDIMENTO', padX, 64);

    if (payload.codigo_os) {
      ctx.textAlign = 'right';
      ctx.fillStyle = accent;
      ctx.font = '700 16px Consolas, "Courier New", monospace';
      ctx.fillText(String(payload.codigo_os), width - padX, 42);
      ctx.textAlign = 'left';
    }

    ctx.strokeStyle = '#E4DFD5';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, headerH - 6);
    ctx.lineTo(width - padX, headerH - 6);
    ctx.stroke();

    // Corpo do comprovante (linhas do layout termico 80mm centralizadas/alinhadas)
    let y = headerH + 22;
    ctx.fillStyle = '#1F2937';
    for (const line of lines) {
      const txt = String(line || '');
      const isSep = /^[-=]{4,}$/.test(txt.trim());
      if (isSep) {
        ctx.strokeStyle = '#D6D3CD';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padX, y - 6);
        ctx.lineTo(width - padX, y - 6);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        const isBold = /^(OS-|TOTAL|SALDO|VALOR|PAGO|CLIENTE)/i.test(txt.trim());
        ctx.font = `${isBold ? '700' : '400'} 13.5px Consolas, "Courier New", monospace`;
        ctx.fillText(txt.slice(0, 52), padX, y);
      }
      y += lineH;
    }

    // Rodape com QR Code e codigo de rastreio
    const footerTop = headerH + bodyH - 8;
    ctx.strokeStyle = '#E4DFD5';
    ctx.beginPath();
    ctx.moveTo(padX, footerTop);
    ctx.lineTo(width - padX, footerTop);
    ctx.stroke();

    if (qrImg) {
      const qrSize = 112;
      const qrX = (width - qrSize) / 2;
      const qrY = footerTop + 14;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(qrX - 6, qrY - 6, qrSize + 12, qrSize + 12);
      ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#52525B';
      ctx.font = '600 12px Consolas, "Courier New", monospace';
      ctx.fillText(`Rastreio: ${payload.codigo_os || ''}`, width / 2, qrY + qrSize + 20);
      ctx.textAlign = 'left';
    } else {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#52525B';
      ctx.font = '600 12px Consolas, "Courier New", monospace';
      ctx.fillText(`OS: ${payload.codigo_os || ''}`, width / 2, footerTop + 26);
      ctx.textAlign = 'left';
    }

    const dataUrl = canvas.toDataURL('image/png');
    const blob = await canvasToBlob(canvas);
    return { canvas, dataUrl, blob };
  }

  async function copyReceiptImage(blob) {
    try {
      if (!blob || !global.navigator?.clipboard?.write || typeof global.ClipboardItem !== 'function') {
        return false;
      }
      await global.navigator.clipboard.write([new global.ClipboardItem({ 'image/png': blob })]);
      return true;
    } catch (_err) {
      return false;
    }
  }

  function downloadReceiptPng(dataUrl, codigoOs) {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `Comprovante-${String(codigoOs || 'OS').replace(/[^a-zA-Z0-9_-]/g, '')}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function openReceiptShareModal(osId, opts = {}) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;

    let previewRes;
    try {
      previewRes = await global.CTI_API.get(`/api/printer/os/${osId}/preview?paper_width=80mm`);
    } catch (err) {
      Toast.show(err.message, 'danger');
      return;
    }

    const payload = previewRes.payload || {};
    const order = opts.order || null;
    const rendered = await renderReceiptCanvas(payload);
    const hasPhone = Boolean(order?.cliente_telefone && !/\+550000000000/.test(order.cliente_telefone));

    ModalManager.open({
      size: 'md',
      title: `Comprovante WhatsApp — ${payload.codigo_os || ''}`,
      subtitle: 'Imagem PNG pronta para enviar direto ou colar (Ctrl+V) no WhatsApp Web',
      guardDirty: false,
      bodyHtml: `
        <div style="display:flex; flex-direction:column; align-items:center; gap:12px;">
          <div style="max-height:60vh; overflow:auto; border:1px solid var(--border-subtle); border-radius:10px; background:#FBF9F5; padding:8px;">
            <img src="${rendered.dataUrl}" alt="Comprovante ${escapeHtml(payload.codigo_os || '')}" style="max-width:340px; width:100%; height:auto; display:block; border-radius:6px;" />
          </div>
          <span class="form-hint">Se usar WhatsApp Web, ao clicar em "Enviar no WhatsApp" a imagem vai para sua área de transferência.</span>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-sm" data-rcp-dl><span class="icon">${icon('download')}</span><span>Baixar PNG</span></button>
        <button type="button" class="btn btn-sm" data-rcp-copy><span class="icon">${icon('copy')}</span><span>Copiar Imagem</span></button>
        <button type="button" class="btn btn-accent" data-rcp-wpp ${order && !hasPhone ? 'disabled title="Cliente sem telefone celular"' : ''}><span class="icon">${icon('send')}</span><span>Enviar no WhatsApp</span></button>
      `,
      onMount: (win) => {
        win.querySelector('[data-rcp-dl]').addEventListener('click', () => {
          downloadReceiptPng(rendered.dataUrl, payload.codigo_os);
          Toast.show('PNG baixado.', 'ok', 2000);
        });

        win.querySelector('[data-rcp-copy]').addEventListener('click', async () => {
          const ok = await copyReceiptImage(rendered.blob);
          Toast.show(ok ? 'Imagem copiada! Cole com Ctrl+V.' : 'Use "Baixar PNG" neste navegador.', ok ? 'ok' : 'warn');
        });

        const wppBtn = win.querySelector('[data-rcp-wpp]');
        wppBtn.addEventListener('click', async () => {
          wppBtn.disabled = true;
          try {
            const res = await global.CTI_API.post('/api/whatsapp/send', {
              os_id: osId,
              gatilho: 'COMPROVANTE_INICIO',
              media_base64: rendered.dataUrl,
              media_filename: `Comprovante-${payload.codigo_os || osId}.png`
            });
            if (String(res.dispatched_via || '').startsWith('API_')) {
              Toast.show(`Comprovante PNG enviado via ${res.dispatched_via}!`, 'ok');
            } else {
              const copied = await copyReceiptImage(rendered.blob);
              if (res.wa_url) global.open(res.wa_url, '_blank', 'noopener');
              Toast.show(
                copied ? 'Imagem copiada! Cole (Ctrl+V) no WhatsApp do cliente.' : 'WhatsApp aberto! Baixe o PNG para anexar.',
                'ok',
                4200
              );
            }
          } catch (err) {
            Toast.show(err.message, 'danger');
          } finally {
            wppBtn.disabled = false;
          }
        });
      }
    });
  }

  global.CTI_RECEIPT_IMAGE = {
    renderReceiptCanvas,
    copyReceiptImage,
    downloadReceiptPng,
    openReceiptShareModal
  };
})(window);
