(function attachReceiptImageUtil(global) {
  'use strict';

  const FONT_SANS = '"Segoe UI", system-ui, -apple-system, sans-serif';
  const FONT_MONO = 'Consolas, "Courier New", monospace';

  function fmtBrl(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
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

  function wrapCanvasText(ctx, text, maxWidth) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    const lines = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (!cur || ctx.measureText(next).width <= maxWidth) {
        cur = next;
      } else {
        lines.push(cur);
        cur = w;
      }
    }
    if (cur) lines.push(cur);
    return lines;
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function drawReceiptCard(ctx, payload, opts = {}) {
    const width = opts.width || 600;
    const outerPad = 20;
    const cardX = outerPad;
    const cardW = width - outerPad * 2;
    const padX = 28;
    const innerW = cardW - padX * 2;
    const leftX = cardX + padX;
    const rightX = cardX + cardW - padX;

    const accent = opts.accentColor || global.CTI_STATE?.state?.settings?.accent_color || '#0F766E';
    const accentInfo = global.CTI_THEME?.computeLuminance ? global.CTI_THEME.computeLuminance(accent) : { contrastText: '#FFFFFF', luminance: 80 };
    const headerInk = accentInfo.contrastText || '#FFFFFF';
    const headerMuted = accentInfo.luminance >= 155 ? 'rgba(18,19,22,0.74)' : 'rgba(255,255,255,0.88)';
    const headerBadgeBg = accentInfo.luminance >= 155 ? 'rgba(18,19,22,0.12)' : 'rgba(255,255,255,0.18)';
    const profile = payload.profile || {};
    const brandName = String(payload.brand_name || opts.brandName || global.CTI_STATE?.state?.settings?.brand_name || 'CTI Pro Oficina');
    const brandSlogan = String(payload.brand_slogan || opts.brandSlogan || global.CTI_STATE?.state?.settings?.brand_slogan || '');
    const subtitle = String(payload.header_title || 'Comprovante Digital de Atendimento');
    const codigoOs = String(payload.codigo_os || '');
    const statusText = String(payload.status || '').replace(/_/g, ' ');
    const items = Array.isArray(payload.itens) ? payload.itens : [];
    const showValues = profile.show_values !== false;
    const showPiece = profile.show_piece_info !== false;
    const pieceLine = [payload.marca_modelo, payload.material_peca, payload.medida_aro_ponte_haste].filter(Boolean).join(' · ');
    const saldo = Number(payload.saldo_devedor || 0);
    const descEf = Number(payload.desconto_efetivo || 0);
    const taxaEnt = payload.coleta_entrega ? Number(payload.taxa_entrega || 0) : 0;
    const contact = payload.company_contact || {};
    const riskList = Array.isArray(payload.estado_lentes) ? payload.estado_lentes : [];
    const showRisk = Boolean(profile.show_lens_risk !== false && payload.has_lens_risk && riskList.length > 0);
    const showPix = Boolean(profile.show_pix !== false && payload.pix_key && saldo > 0.009);

    const footerLines = [];
    if (payload.footer_note) footerLines.push(...wrapCanvasText(ctx, payload.footer_note, innerW));
    const contactParts = [];
    if (profile.show_contact !== false && contact.telefone) contactParts.push(`Tel/WPP: ${contact.telefone}`);
    if (profile.show_contact !== false && contact.instagram) contactParts.push(contact.instagram);
    if (profile.show_document_id !== false && contact.cnpj_cpf) contactParts.push(`Doc: ${contact.cnpj_cpf}`);
    const addressLine = profile.show_address !== false && contact.endereco ? contact.endereco : '';
    const hoursLine = profile.show_hours !== false && contact.horario ? `Horário: ${contact.horario}` : '';

    // Pre-medir altura total para 2a passada exata
    ctx.font = `600 13.5px ${FONT_SANS}`;
    const itemBlocks = items.map((it) => {
      const desc = `${it.quantidade || 1}x ${it.descricao || 'Serviço'}`;
      return {
        lines: wrapCanvasText(ctx, desc, showValues ? innerW - 110 : innerW),
        val: fmtBrl(it.valor_total || 0)
      };
    });
    const itemsH = Math.max(36, itemBlocks.reduce((s, b) => s + b.lines.length * 19 + 14, 0));

    ctx.font = `400 12px ${FONT_SANS}`;
    const riskText = showRisk ? `Avarias prévias: ${riskList.join(', ')}. Cliente ciente do risco inerente ao desmonte/aquecimento.` : '';
    const riskLines = showRisk ? wrapCanvasText(ctx, riskText, innerW - 24) : [];
    const riskH = showRisk ? riskLines.length * 17 + 44 : 0;
    const pixH = showPix ? 58 : 0;

    let finRows = 0;
    if (showValues) {
      finRows = 3 + (descEf > 0 ? 1 : 0) + (taxaEnt > 0 ? 1 : 0);
    }
    const finH = showValues ? finRows * 24 + 34 : 0;

    const headerH = 122;
    const clientH = pieceLine && showPiece ? 94 : 66;
    const footerContactCount = (contactParts.length ? 1 : 0) + (addressLine ? 1 : 0) + (hoursLine ? 1 : 0);
    const footerH = 26
      + (payload.thanks_note ? 26 : 0)
      + (footerLines.length * 16 + (footerLines.length ? 8 : 0))
      + (footerContactCount * 16 + (footerContactCount ? 10 : 0));

    const totalCardH = headerH + 18 + clientH + 18 + 26 + itemsH + 16
      + (finH ? finH + 14 : 0)
      + (pixH ? pixH + 14 : 0)
      + (riskH ? riskH + 14 : 0)
      + footerH + 16;

    const totalH = totalCardH + outerPad * 2;
    return {
      width,
      height: totalH,
      draw: (g) => {
        // Fundo neutro suave + cartao branco arredondado
        g.fillStyle = '#F3F0EA';
        g.fillRect(0, 0, width, totalH);

        g.fillStyle = '#FFFFFF';
        roundRectPath(g, cardX, outerPad, cardW, totalCardH, 16);
        g.fill();
        g.strokeStyle = '#E2DDD3';
        g.lineWidth = 1.25;
        g.stroke();

        // Faixa superior na cor da marca (clip arredondado)
        g.save();
        roundRectPath(g, cardX, outerPad, cardW, headerH, 16);
        g.clip();
        g.fillStyle = accent;
        g.fillRect(cardX, outerPad, cardW, headerH);
        // Alinhar base reta da faixa
        g.fillRect(cardX, outerPad + headerH - 20, cardW, 20);
        g.restore();

        // Marca e slogan
        g.fillStyle = headerInk;
        g.font = `700 22px ${FONT_SANS}`;
        g.fillText(brandName.slice(0, 32), leftX, outerPad + 42);

        if (profile.show_slogan !== false && brandSlogan) {
          g.fillStyle = headerMuted;
          g.font = `400 12.5px ${FONT_SANS}`;
          g.fillText(brandSlogan.slice(0, 52), leftX, outerPad + 64);
        }

        // Badge OS no topo direito
        if (codigoOs) {
          g.font = `700 13px ${FONT_MONO}`;
          const badgeW = Math.max(108, g.measureText(codigoOs).width + 24);
          g.fillStyle = headerBadgeBg;
          roundRectPath(g, rightX - badgeW, outerPad + 22, badgeW, 30, 8);
          g.fill();
          g.fillStyle = headerInk;
          g.textAlign = 'center';
          g.fillText(codigoOs, rightX - badgeW / 2, outerPad + 42);
          g.textAlign = 'left';
        }

        // Subtitulo + data + status
        g.fillStyle = headerMuted;
        g.font = `600 11px ${FONT_SANS}`;
        g.fillText(subtitle.toUpperCase().slice(0, 44), leftX, outerPad + 98);
        if (payload.criado_em_br || statusText) {
          g.textAlign = 'right';
          g.font = `600 11px ${FONT_SANS}`;
          const metaRight = [payload.criado_em_br, statusText].filter(Boolean).join(' · ');
          g.fillText(metaRight.slice(0, 34), rightX, outerPad + 98);
          g.textAlign = 'left';
        }

        let y = outerPad + headerH + 18;

        // Bloco Cliente & Peca
        g.fillStyle = '#F8F6F2';
        roundRectPath(g, leftX, y, innerW, clientH, 10);
        g.fill();
        g.strokeStyle = '#E8E3D9';
        g.lineWidth = 1;
        g.stroke();

        g.fillStyle = '#6B7280';
        g.font = `700 10px ${FONT_SANS}`;
        g.fillText('CLIENTE', leftX + 14, y + 20);
        g.fillStyle = '#18181B';
        g.font = `700 15px ${FONT_SANS}`;
        g.fillText(String(payload.cliente_nome || 'Consumidor').slice(0, 38), leftX + 14, y + 40);
        if (payload.cliente_telefone) {
          g.textAlign = 'right';
          g.fillStyle = '#52525B';
          g.font = `500 12px ${FONT_MONO}`;
          g.fillText(String(payload.cliente_telefone), rightX - 14, y + 40);
          g.textAlign = 'left';
        }
        if (pieceLine && showPiece) {
          g.fillStyle = '#6B7280';
          g.font = `700 10px ${FONT_SANS}`;
          g.fillText('PEÇA / ARMAÇÃO', leftX + 14, y + 64);
          g.fillStyle = '#27272A';
          g.font = `500 12.5px ${FONT_SANS}`;
          g.fillText(pieceLine.slice(0, 62), leftX + 14, y + 81);
        }
        y += clientH + 18;

        // Cabecalho da tabela de servicos
        g.fillStyle = '#6B7280';
        g.font = `700 10.5px ${FONT_SANS}`;
        g.fillText('SERVIÇOS / ITENS', leftX, y + 10);
        if (showValues) {
          g.textAlign = 'right';
          g.fillText('VALOR', rightX, y + 10);
          g.textAlign = 'left';
        }
        g.strokeStyle = '#DDD7CC';
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(leftX, y + 18);
        g.lineTo(rightX, y + 18);
        g.stroke();
        y += 26;

        // Linhas dos itens
        if (itemBlocks.length === 0) {
          g.fillStyle = '#71717A';
          g.font = `400 13px ${FONT_SANS}`;
          g.fillText('Nenhum item listado nesta ordem.', leftX, y + 20);
          y += 36;
        } else {
          for (let i = 0; i < itemBlocks.length; i += 1) {
            const b = itemBlocks[i];
            g.fillStyle = '#18181B';
            g.font = `600 13.5px ${FONT_SANS}`;
            b.lines.forEach((ln, li) => {
              g.fillText(ln, leftX, y + 15 + li * 19);
            });
            if (showValues) {
              g.textAlign = 'right';
              g.font = `600 13.5px ${FONT_MONO}`;
              g.fillText(b.val, rightX, y + 15);
              g.textAlign = 'left';
            }
            y += b.lines.length * 19 + 14;
            if (i < itemBlocks.length - 1) {
              g.strokeStyle = '#EFECE6';
              g.beginPath();
              g.moveTo(leftX, y - 5);
              g.lineTo(rightX, y - 5);
              g.stroke();
            }
          }
        }
        y += 12;

        // Resumo financeiro destacado
        if (showValues) {
          g.fillStyle = '#F8F6F2';
          roundRectPath(g, leftX, y, innerW, finH, 10);
          g.fill();
          g.strokeStyle = '#E2DDD3';
          g.stroke();

          let fy = y + 24;
          const drawFinRow = (label, val, bold = false, valColor = '#18181B') => {
            g.fillStyle = bold ? '#18181B' : '#52525B';
            g.font = `${bold ? '700' : '500'} ${bold ? 14 : 12.5}px ${FONT_SANS}`;
            g.fillText(label, leftX + 14, fy);
            g.textAlign = 'right';
            g.fillStyle = valColor;
            g.font = `${bold ? '700' : '600'} ${bold ? 15 : 13}px ${FONT_MONO}`;
            g.fillText(val, rightX - 14, fy);
            g.textAlign = 'left';
            fy += 24;
          };

          if (descEf > 0) drawFinRow('Desconto', `- ${fmtBrl(descEf)}`, false, '#B45309');
          if (taxaEnt > 0) drawFinRow('Taxa de Entrega', fmtBrl(taxaEnt));
          drawFinRow('Total da Ordem', fmtBrl(payload.valor_total || 0), true);
          drawFinRow('Valor Pago', fmtBrl(payload.valor_pago || 0), false, '#0F766E');

          if (saldo > 0.009) {
            drawFinRow('Saldo a Pagar', fmtBrl(saldo), true, '#B45309');
          } else {
            drawFinRow('Situação', 'QUITADO', true, '#15803D');
          }
          y += finH + 14;
        }

        // Bloco PIX
        if (showPix) {
          g.fillStyle = '#ECFDF5';
          roundRectPath(g, leftX, y, innerW, pixH, 10);
          g.fill();
          g.strokeStyle = '#A7F3D0';
          g.stroke();
          g.fillStyle = '#065F46';
          g.font = `700 10px ${FONT_SANS}`;
          g.fillText('PIX PARA PAGAMENTO DO SALDO', leftX + 14, y + 20);
          g.font = `700 13.5px ${FONT_MONO}`;
          g.fillText(String(payload.pix_key).slice(0, 48), leftX + 14, y + 41);
          y += pixH + 14;
        }

        // Termo de ciencia em lentes
        if (showRisk) {
          g.fillStyle = '#FFFBEB';
          roundRectPath(g, leftX, y, innerW, riskH, 10);
          g.fill();
          g.strokeStyle = '#FCD34D';
          g.stroke();
          g.fillStyle = '#92400E';
          g.font = `700 10px ${FONT_SANS}`;
          g.fillText('TERMO DE CIÊNCIA — LENTES', leftX + 12, y + 20);
          g.font = `400 11.5px ${FONT_SANS}`;
          riskLines.forEach((ln, idx) => {
            g.fillText(ln, leftX + 12, y + 38 + idx * 17);
          });
          y += riskH + 14;
        }

        // Rodape
        g.strokeStyle = '#E5E0D6';
        g.beginPath();
        g.moveTo(leftX, y);
        g.lineTo(rightX, y);
        g.stroke();
        y += 22;

        g.textAlign = 'center';
        const centerX = cardX + cardW / 2;
        if (footerLines.length > 0) {
          g.fillStyle = '#52525B';
          g.font = `400 11.5px ${FONT_SANS}`;
          footerLines.forEach((ln) => {
            g.fillText(ln, centerX, y);
            y += 16;
          });
          y += 6;
        }
        if (payload.thanks_note) {
          g.fillStyle = accent;
          g.font = `700 13px ${FONT_SANS}`;
          g.fillText(String(payload.thanks_note).slice(0, 52), centerX, y);
          y += 22;
        }
        g.fillStyle = '#71717A';
        g.font = `400 11px ${FONT_SANS}`;
        if (contactParts.length > 0) {
          g.fillText(contactParts.join(' · ').slice(0, 70), centerX, y);
          y += 16;
        }
        if (addressLine) {
          g.fillText(addressLine.slice(0, 70), centerX, y);
          y += 16;
        }
        if (hoursLine) {
          g.fillText(hoursLine.slice(0, 70), centerX, y);
        }
        g.textAlign = 'left';
      }
    };
  }

  async function renderReceiptCanvas(payload, opts = {}) {
    const scale = 2;
    const probeCanvas = document.createElement('canvas');
    const probeCtx = probeCanvas.getContext('2d');
    const layout = drawReceiptCard(probeCtx, payload, opts);

    const canvas = document.createElement('canvas');
    canvas.width = layout.width * scale;
    canvas.height = layout.height * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    layout.draw(ctx);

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
    const order = opts.order || null;
    const hasPhone = Boolean(order?.cliente_telefone && !/\+550000000000/.test(order.cliente_telefone));
    const isMobile = /Android|iPhone|iPad|iPod/i.test(global.navigator?.userAgent || '')
      || (Number(global.navigator?.maxTouchPoints || 0) > 1 && global.innerWidth < 900);

    let isClosed = false;
    let payload = null;
    let rendered = null;

    ModalManager.open({
      size: 'md',
      title: `Comprovante WhatsApp${order?.codigo_os ? ` — ${order.codigo_os}` : ''}`,
      subtitle: 'Cartão digital em alta resolução pronto para enviar ou colar (Ctrl+V)',
      guardDirty: false,
      bodyHtml: `
        <div id="rcp-body-mount" style="display:flex; flex-direction:column; align-items:center; gap:12px;">
          <div class="card card-pad" style="width:100%; max-width:360px; text-align:center; background:var(--bg-elevated);">
            <span class="form-hint">Gerando comprovante...</span>
          </div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-sm" data-rcp-dl disabled><span class="icon">${icon('download')}</span><span>Baixar PNG</span></button>
        <button type="button" class="btn btn-sm" data-rcp-copy disabled><span class="icon">${icon('copy')}</span><span>Copiar Imagem</span></button>
        <button type="button" class="btn btn-accent" data-rcp-wpp disabled data-autofocus ${order && !hasPhone ? 'title="Cliente sem telefone celular"' : ''}><span class="icon">${icon('send')}</span><span>Enviar no WhatsApp</span></button>
      `,
      onClose: () => {
        isClosed = true;
      },
      onMount: async (win, ctrl) => {
        const bodyMount = win.querySelector('#rcp-body-mount');
        const titleEl = win.querySelector('.modal-title');
        const dlBtn = win.querySelector('[data-rcp-dl]');
        const copyBtn = win.querySelector('[data-rcp-copy]');
        const wppBtn = win.querySelector('[data-rcp-wpp]');

        const runFallbackApiSend = async () => {
          const res = await global.CTI_API.post('/api/whatsapp/send', {
            os_id: osId,
            gatilho: 'COMPROVANTE_INICIO',
            media_base64: rendered.dataUrl,
            media_filename: `Comprovante-${payload.codigo_os || osId}.png`
          });
          if (String(res.dispatched_via || '').startsWith('API_')) {
            Toast.show(`Comprovante PNG enviado via ${res.dispatched_via}!`, 'ok');
            ctrl.close();
            return;
          }
          const copied = await copyReceiptImage(rendered.blob);
          if (res.wa_url) global.open(res.wa_url, '_blank', 'noopener');
          Toast.show(
            copied ? 'Cartão copiado! Cole (Ctrl+V) no WhatsApp do cliente.' : 'WhatsApp aberto! Baixe o PNG para anexar.',
            'ok',
            4200
          );
          ctrl.close();
        };

        dlBtn.addEventListener('click', () => {
          if (!rendered) return;
          downloadReceiptPng(rendered.dataUrl, payload?.codigo_os);
          Toast.show('PNG baixado.', 'ok', 2000);
        });

        copyBtn.addEventListener('click', async () => {
          if (!rendered) return;
          const ok = await copyReceiptImage(rendered.blob);
          Toast.show(ok ? 'Imagem copiada! Cole com Ctrl+V.' : 'Use "Baixar PNG" neste navegador.', ok ? 'ok' : 'warn');
        });

        wppBtn.addEventListener('click', async () => {
          if (!rendered || !payload) return;
          wppBtn.disabled = true;
          try {
            if (isMobile && rendered.blob && typeof global.File === 'function' && typeof global.navigator?.canShare === 'function') {
              const safeCode = String(payload.codigo_os || osId).replace(/[^a-zA-Z0-9_-]/g, '');
              const pngFile = new global.File([rendered.blob], `Comprovante-${safeCode}.png`, { type: 'image/png' });
              if (global.navigator.canShare({ files: [pngFile] })) {
                try {
                  await global.navigator.share({
                    files: [pngFile],
                    title: `Comprovante ${payload.codigo_os || osId}`
                  });
                  Toast.show('Comprovante compartilhado.', 'ok', 2600);
                  ctrl.close();
                  return;
                } catch (_shareErr) {
                  // Fallback para envio via API / wa_url se o usuário cancelar ou navegador recusar
                }
              }
            }
            await runFallbackApiSend();
          } catch (err) {
            Toast.show(err.message, 'danger');
            if (!isClosed) wppBtn.disabled = false;
          }
        });

        try {
          const previewRes = await global.CTI_API.get(`/api/printer/os/${osId}/preview?paper_width=80mm&doc_type=CLIENT_DIGITAL`);
          if (isClosed) return;
          payload = previewRes.payload || {};
          rendered = await renderReceiptCanvas(payload);
          if (isClosed) return;
          if (titleEl) titleEl.textContent = `Comprovante WhatsApp — ${payload.codigo_os || ''}`;
          if (bodyMount) {
            bodyMount.innerHTML = `
              <div style="max-height:62vh; overflow:auto; border:1px solid var(--border-subtle); border-radius:12px; background:#F3F0EA; padding:6px;">
                <img src="${rendered.dataUrl}" alt="Comprovante ${escapeHtml(payload.codigo_os || '')}" style="max-width:360px; width:100%; height:auto; display:block; border-radius:8px;" />
              </div>
              <span class="form-hint">${isMobile ? 'No celular, o botão abre o compartilhamento nativo da imagem PNG.' : 'Ao clicar em "Enviar no WhatsApp", o cartão PNG é copiado para sua área de transferência.'}</span>
            `;
          }
          dlBtn.disabled = false;
          copyBtn.disabled = false;
          if (!order || hasPhone) {
            wppBtn.disabled = false;
            if (!isMobile) setTimeout(() => { if (!isClosed) wppBtn.focus(); }, 20);
          }
        } catch (err) {
          if (isClosed) return;
          if (bodyMount) {
            bodyMount.innerHTML = `<p class="form-error">${escapeHtml(err.message || 'Falha ao gerar comprovante.')}</p>`;
          }
          Toast.show(err.message || 'Falha ao gerar comprovante.', 'danger');
        }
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
