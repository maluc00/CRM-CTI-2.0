(function attachOsDetailModal(global) {
  'use strict';

  function formatMoney(v) {
    return `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function openSettlementModal(order, onUpdated) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const saldo = Number(order.saldo_devedor || 0);
    let meio = 'PIX';
    let recebido = saldo;

    ModalManager.open({
      size: 'sm',
      title: `Quitar e Entregar ${order.codigo_os}`,
      subtitle: `${order.cliente_nome} - Saldo pendente: ${formatMoney(saldo)}`,
      bodyHtml: `<div id="settle-mount"></div>`,
      footerHtml: `
        <button type="button" class="btn" data-set-cancel>Cancelar</button>
        <button type="button" class="btn btn-accent" data-set-ok>Receber e Entregar</button>
      `,
      onMount: (win, ctrl) => {
        const mount = win.querySelector('#settle-mount');
        const okBtn = win.querySelector('[data-set-ok]');

        function loadPixSlot() {
          if (meio !== 'PIX') return;
          const slot = mount.querySelector('#set-pix-slot');
          if (!slot) return;
          global.CTI_API.get(`/api/cash/pix-qr?amount=${encodeURIComponent(saldo)}&txid=${encodeURIComponent(order.codigo_os)}`)
            .then((res) => {
              if (!res.configured) {
                slot.innerHTML = '<p class="form-hint">Configure a Chave PIX em Ajustes para exibir QR automatico.</p>';
                return;
              }
              slot.innerHTML = `
                <div class="pdv-pix-card">
                  <div class="pdv-pix-qr">${res.qrSvg || ''}</div>
                  <div style="flex:1; min-width:0; display:flex; flex-direction:column; gap:6px;">
                    <strong>PIX Copia-e-Cola</strong>
                    <button type="button" class="btn btn-sm" id="set-copy-pix">Copiar Codigo</button>
                  </div>
                </div>
              `;
              slot.querySelector('#set-copy-pix')?.addEventListener('click', () => {
                navigator.clipboard?.writeText(res.payload).then(() => Toast.show('Codigo PIX copiado.', 'ok')).catch(() => {});
              });
            })
            .catch(() => {});
        }

        function render() {
          const troco = meio === 'ESPECIE' ? Math.max(0, Number(recebido || 0) - saldo) : 0;
          mount.innerHTML = `
            <div class="auth-form">
              <div class="form-group">
                <label class="form-label" for="set-method">Forma de Pagamento</label>
                <select id="set-method" class="form-select">
                  <option value="PIX" ${meio === 'PIX' ? 'selected' : ''}>PIX</option>
                  <option value="ESPECIE" ${meio === 'ESPECIE' ? 'selected' : ''}>Dinheiro (Especie)</option>
                  <option value="CARTAO_DEBITO" ${meio === 'CARTAO_DEBITO' ? 'selected' : ''}>Cartao Debito</option>
                  <option value="CARTAO_CREDITO" ${meio === 'CARTAO_CREDITO' ? 'selected' : ''}>Cartao Credito</option>
                </select>
              </div>
              ${meio === 'PIX' ? `<div id="set-pix-slot"><p class="form-hint">Gerando QR PIX...</p></div>` : ''}
              ${meio === 'ESPECIE' ? `
                <div class="form-group">
                  <label class="form-label" for="set-cash">Valor Recebido (R$)</label>
                  <input id="set-cash" class="form-control mono" type="number" step="0.01" value="${recebido}" data-autofocus />
                  <div class="chip-grid" style="margin-top:4px;">
                    ${[saldo, 20, 50, 100, 200].map((v, i) => `
                      <button type="button" class="chip-btn mono" data-quick-cash="${v}">${i === 0 ? 'Exato' : v}</button>
                    `).join('')}
                  </div>
                  <p class="form-hint">Troco a devolver: <strong id="set-troco" class="mono">${formatMoney(troco)}</strong></p>
                </div>
              ` : ''}
            </div>
          `;
          mount.querySelector('#set-method').addEventListener('change', (e) => { meio = e.target.value; render(); });
          mount.querySelector('#set-cash')?.addEventListener('input', (e) => {
            recebido = Number(e.target.value || 0);
            const t = Math.max(0, recebido - saldo);
            mount.querySelector('#set-troco').textContent = formatMoney(t);
          });
          for (const b of mount.querySelectorAll('[data-quick-cash]')) {
            b.addEventListener('click', () => {
              recebido = Number(b.getAttribute('data-quick-cash'));
              render();
            });
          }
          loadPixSlot();
        }

        win.querySelector('[data-set-cancel]').addEventListener('click', () => ctrl.close());
        okBtn.addEventListener('click', async () => {
          okBtn.disabled = true;
          try {
            const res = await global.CTI_API.post(`/api/os/${order.id}/status`, {
              status: 'ENTREGUE',
              pagamentos: [{
                meio_pagamento: meio,
                valor: saldo,
                valor_recebido: meio === 'ESPECIE' ? recebido : undefined
              }]
            }, { idempotencyKey: global.CTI_API.newIdempotencyKey('entregar') });
            ctrl.close();
            Toast.show(`${order.codigo_os} quitada e entregue.`, 'ok');
            if (onUpdated) onUpdated(res.order);
          } catch (err) {
            Toast.show(err.message, 'danger');
            okBtn.disabled = false;
          }
        });
        render();
      }
    });
  }

  function openReworkModal(order, onUpdated) {
    const { ModalManager, Toast } = global.CTI_UI;
    const causes = ['Descolamento de solda', 'Folga / regulagem', 'Peca / componente defeituoso', 'Desalinhamento', 'Risco / manuseio', 'Outro motivo tecnico'];

    ModalManager.open({
      size: 'sm',
      title: `Retorno em Garantia (${order.codigo_os})`,
      subtitle: 'Gera OS vinculada com receita R$ 0,00 e apura custo da nao-qualidade',
      guardDirty: true,
      bodyHtml: `
        <div class="auth-form">
          <div class="form-group">
            <label class="form-label" for="rw-causa">Causa Raiz Tecnica</label>
            <select id="rw-causa" class="form-select">
              ${causes.map((c) => `<option value="${c}">${c}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="rw-detalhe">Complemento (opcional)</label>
            <input id="rw-detalhe" class="form-control" type="text" placeholder="Observacao tecnica" />
          </div>
        </div>
      `,
      footerHtml: `<button type="button" class="btn" data-rw-cancel>Cancelar</button><button type="button" class="btn btn-danger" data-rw-save>Abrir Garantia</button>`,
      onMount: (win, ctrl) => {
        win.querySelector('[data-rw-cancel]').addEventListener('click', () => ModalManager.closeTop());
        win.querySelector('[data-rw-save]').addEventListener('click', async () => {
          const base = win.querySelector('#rw-causa').value;
          const extra = win.querySelector('#rw-detalhe').value.trim();
          const causa = extra ? `${base}: ${extra}` : base;
          try {
            const res = await global.CTI_API.post(`/api/os/${order.id}/retrabalho`, { causa_raiz_retrabalho: causa });
            ctrl.markClean();
            ctrl.close();
            Toast.show(`${res.order.codigo_os} aberta em garantia.`, 'ok');
            if (onUpdated) onUpdated(res.order);
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });
      }
    });
  }

  async function open(idOrCode, opts = {}) {
    const { ModalManager, escapeHtml, Toast, ActionDialog } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;

    let order;
    try {
      const res = await global.CTI_API.get(`/api/os/${encodeURIComponent(idOrCode)}`);
      order = res.order;
    } catch (err) {
      Toast.show(err.message, 'danger');
      return;
    }

    if (opts.openSettlement && order.status === 'PRONTO' && Number(order.saldo_devedor) > 0.009) {
      openSettlementModal(order, opts.onUpdated);
      return;
    }

    const canEdit = ['FILA', 'BANCADA', 'AGUARDANDO_PECA'].includes(order.status);

    ModalManager.open({
      size: 'lg',
      title: `${order.codigo_os} - ${order.cliente_nome}`,
      subtitle: `${order.estagio_operacional} | ${order.dominio}${order.origem_codigo_os ? ` | Garantia de ${order.origem_codigo_os}` : ''}`,
      guardDirty: canEdit,
      bodyHtml: `
        <div class="grid-2">
          <div class="card card-pad">
            <p class="eyebrow">Peca & Diagnostico</p>
            <p style="margin-top:6px;"><strong>${escapeHtml(order.marca_modelo || 'Armacao / Peca')}</strong></p>
            <p class="form-hint">Material: ${escapeHtml(order.material_peca || '-')} | Medida: ${escapeHtml(order.medida_aro_ponte_haste || '-')}</p>
            <p class="form-hint">Localizador: ${escapeHtml(order.localizador_fisico || '-')} | Lente: ${escapeHtml(order.tipo_lente)}</p>
            ${(order.estado_lentes || []).length > 0 ? `<p class="badge badge-warn" style="margin-top:8px;">Risco Lentes: ${escapeHtml(order.estado_lentes.join(', '))}</p>` : ''}
            ${canEdit ? `
              <div class="form-group" style="margin-top:10px;">
                <label class="form-label" for="det-obs">Observacoes / Localizador</label>
                <input id="det-obs" class="form-control" type="text" value="${escapeHtml(order.observacoes || '')}" />
              </div>
              <div class="form-group" style="margin-top:6px;">
                <input id="det-loc" class="form-control mono" type="text" value="${escapeHtml(order.localizador_fisico || '')}" placeholder="Localizador / Gaveta" />
              </div>
              <button type="button" class="btn btn-sm" id="btn-save-amend" style="margin-top:8px;">Salvar Edicao</button>
            ` : `<p class="form-hint" style="margin-top:8px;">Obs: ${escapeHtml(order.observacoes || '-')}</p>`}
          </div>

          <div class="card card-pad">
            <p class="eyebrow">Resumo Financeiro & Itens</p>
            <div style="margin-top:8px; display:flex; flex-direction:column; gap:6px;">
              ${(order.itens || []).map((i) => `
                <div class="list-card-top">
                  <span>${i.quantidade}x ${escapeHtml(i.descricao)}</span>
                  <span class="mono">${formatMoney(i.valor_total)}</span>
                </div>
              `).join('')}
            </div>
            <hr style="border:none; border-top:1px solid var(--border-subtle); margin:10px 0;" />
            <div class="list-card-top"><span>Total</span><strong class="mono">${formatMoney(order.valor_total)}</strong></div>
            <div class="list-card-top"><span>Pago</span><strong class="mono">${formatMoney(order.valor_pago)}</strong></div>
            <div class="list-card-top"><span>Saldo Devedor</span><strong class="mono">${formatMoney(order.saldo_devedor)}</strong></div>
          </div>
        </div>

        <div class="card card-pad">
          <div class="list-card-top" style="margin-bottom:10px;">
            <p class="eyebrow">Fotos WebP (Antes / Depois)</p>
            <div class="module-actions">
              <label class="btn btn-sm">+ Antes <input type="file" id="up-antes" accept="image/*" capture="environment" style="display:none;" /></label>
              <label class="btn btn-sm">+ Depois <input type="file" id="up-depois" accept="image/*" capture="environment" style="display:none;" /></label>
            </div>
          </div>
          <div class="photo-strip" id="det-photo-strip">
            ${(order.fotos || []).map((f) => `
              <div class="photo-thumb" data-open-photo="${f.id}">
                <img src="${escapeHtml(f.url)}" alt="${escapeHtml(f.momento)}" />
                <span class="photo-thumb-tag">${escapeHtml(f.momento)}</span>
              </div>
            `).join('') || '<span class="form-hint">Nenhuma foto anexada ainda.</span>'}
          </div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-sm" id="det-btn-print"><span class="icon">${icon('printer')}</span><span>Imprimir</span></button>
        ${order.status === 'ENTREGUE' ? `<button type="button" class="btn btn-sm" id="det-btn-rework">Garantia / Retrabalho</button>` : ''}
        ${order.status !== 'CANCELADA' && order.status !== 'ENTREGUE' ? `<button type="button" class="btn btn-sm btn-danger" id="det-btn-cancel">Cancelar OS</button>` : ''}
        ${order.status !== 'CANCELADA' && order.status !== 'ENTREGUE' ? `<button type="button" class="btn btn-accent" id="det-btn-deliver">${Number(order.saldo_devedor) > 0 ? 'Quitar e Entregar' : 'Marcar Entregue'}</button>` : ''}
      `,
      onMount: (win, ctrl) => {
        win.querySelector('#det-btn-print').addEventListener('click', () => global.CTI_PRINTER.printOrderById(order.id));

        win.querySelector('#btn-save-amend')?.addEventListener('click', async () => {
          try {
            const res = await global.CTI_API.put(`/api/os/${order.id}`, {
              observacoes: win.querySelector('#det-obs').value,
              localizador_fisico: win.querySelector('#det-loc').value
            });
            ctrl.markClean();
            Toast.show('OS atualizada.', 'ok');
            if (opts.onUpdated) opts.onUpdated(res.order);
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });

        async function uploadPhoto(file, momento) {
          if (!file) return;
          try {
            const b64 = await global.CTI_WEBP.compressFileToWebP(file);
            await global.CTI_API.post(`/api/os/${order.id}/fotos`, { momento, content_base64: b64 });
            Toast.show(`Foto ${momento} salva.`, 'ok');
            ctrl.close();
            open(order.id, opts);
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        }
        win.querySelector('#up-antes').addEventListener('change', (e) => uploadPhoto(e.target.files[0], 'ANTES'));
        win.querySelector('#up-depois').addEventListener('change', (e) => uploadPhoto(e.target.files[0], 'DEPOIS'));

        for (const ph of win.querySelectorAll('[data-open-photo]')) {
          ph.addEventListener('click', () => global.CTI_WEBP.openPhotoLightbox(order.fotos, Number(ph.getAttribute('data-open-photo'))));
        }

        win.querySelector('#det-btn-rework')?.addEventListener('click', () => {
          ctrl.close();
          openReworkModal(order, opts.onUpdated);
        });

        win.querySelector('#det-btn-cancel')?.addEventListener('click', async () => {
          const motivo = await ActionDialog.prompt({
            title: `Cancelar ${order.codigo_os}`,
            label: 'Motivo do cancelamento',
            minLength: 5,
            confirmLabel: 'Confirmar Cancelamento'
          });
          if (!motivo) return;
          try {
            const res = await global.CTI_API.post(`/api/os/${order.id}/status`, { status: 'CANCELADA', motivo_cancelamento: motivo });
            ctrl.markClean();
            ctrl.close();
            Toast.show(`${order.codigo_os} cancelada (BOM/Caixa estornados).`, 'ok');
            if (opts.onUpdated) opts.onUpdated(res.order);
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });

        win.querySelector('#det-btn-deliver')?.addEventListener('click', async () => {
          if (Number(order.saldo_devedor) > 0.009) {
            ctrl.markClean();
            ctrl.close();
            openSettlementModal(order, opts.onUpdated);
            return;
          }
          try {
            const res = await global.CTI_API.post(`/api/os/${order.id}/status`, { status: 'ENTREGUE' });
            ctrl.markClean();
            ctrl.close();
            Toast.show(`${order.codigo_os} marcada como Entregue.`, 'ok');
            if (opts.onUpdated) opts.onUpdated(res.order);
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });
      }
    });
  }

  global.CTI_MODAL_OS_DETAIL = {
    open,
    openSettlementModal,
    openReworkModal
  };
})(window);
