(function attachOsDetailModal(global) {
  'use strict';

  const STATUS_LABELS = {
    FILA: 'Na Fila', BANCADA: 'Em Produção', PRONTO: 'Pronto',
    ENTREGUE: 'Entregue', CANCELADA: 'Cancelada', ORCAMENTO: 'Orçamento'
  };
  const DOMAIN_LABELS = { OPTICA: 'Óptica', CUTELARIA: 'Cutelaria' };

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }
  const pMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.parseMoney(v) : Number(v || 0) || 0);
  const roundMoney = (v) => Math.round((Number(v || 0) + Number.EPSILON) * 100) / 100;
  const fmtInp = (v) => (Number(v || 0) > 0 && global.CTI_FMT ? global.CTI_FMT.formatMoneyInput(v) : '');

  function formatDateTimeBr(iso) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateTimeBr(iso) : (iso || '-');
  }

  function openSettlementModal(order, onUpdated, modalOpts = {}) {
    const { ModalManager, Toast, escapeHtml } = global.CTI_UI;
    let discType = order.desconto_tipo === 'PERCENTUAL' ? 'PERCENTUAL' : 'VALOR';
    let discVal = roundMoney(order.desconto_valor || 0);
    let courtesy = Boolean(order.eh_cortesia);
    const subtotal = roundMoney(order.subtotal || order.valor_total || 0);
    const taxaEntrega = order.coleta_entrega ? Math.max(0, roundMoney(order.taxa_entrega || 0)) : 0;
    const alreadyPaid = roundMoney(order.valor_pago || 0);

    function calcState() {
      const dApl = discType === 'PERCENTUAL'
        ? roundMoney(subtotal * Math.min(100, Math.max(0, discVal)) / 100)
        : Math.min(subtotal, Math.max(0, roundMoney(discVal)));
      const newTotal = courtesy ? 0 : roundMoney(Math.max(0, subtotal - dApl) + taxaEntrega);
      const newSaldo = Math.max(0, roundMoney(newTotal - alreadyPaid));
      return { dApl, newTotal, newSaldo };
    }

    let payNow = calcState().newSaldo;
    let deliverOnSettle = modalOpts.deliverDefault !== undefined ? Boolean(modalOpts.deliverDefault) : order.status !== 'ENTREGUE';
    const payState = global.CTI_PAYMENT_WIDGET.createState(payNow);
    let idemKey = global.CTI_API.newIdempotencyKey('settle');

    ModalManager.open({
      size: 'md',
      title: `Pagamentos & Descontos — ${order.codigo_os}`,
      subtitle: `${order.cliente_nome} — Já pago: ${formatMoney(alreadyPaid)}`,
      guardDirty: false,
      bodyHtml: `<div id="settle-mount"></div>`,
      footerHtml: `
        <button type="button" class="btn" data-set-cancel>Cancelar</button>
        <button type="button" class="btn btn-accent" data-set-ok data-autofocus>Confirmar</button>
      `,
      onMount: (win, ctrl) => {
        const mount = win.querySelector('#settle-mount');
        const okBtn = win.querySelector('[data-set-ok]');

        function renderPaySlot(target) {
          const wSlot = mount.querySelector('#settle-pay-widget');
          if (!wSlot) return;
          global.CTI_PAYMENT_WIDGET.syncTarget(payState, target);
          const wh = global.CTI_PAYMENT_WIDGET.renderHtml(payState, target);
          if (global.CTI_DOM) global.CTI_DOM.morphHtml(wSlot, wh);
          else wSlot.innerHTML = wh;
          global.CTI_PAYMENT_WIDGET.bindAndRefresh(wSlot, payState, target, order.codigo_os, () => {
            renderPaySlot(payNow);
            refreshSummaryDom();
          });
        }

        function refreshSummaryDom() {
          const { newTotal, newSaldo } = calcState();
          const clampedPay = Math.min(newSaldo, Math.max(0, roundMoney(payNow)));
          const afterPaySaldo = Math.max(0, roundMoney(newSaldo - clampedPay));
          const ntEl = mount.querySelector('#set-new-total');
          if (ntEl) ntEl.textContent = formatMoney(newTotal);
          const nsEl = mount.querySelector('#set-new-saldo');
          if (nsEl) nsEl.textContent = formatMoney(afterPaySaldo);
          const entregaWrap = mount.querySelector('#set-deliver-wrap');
          if (entregaWrap) entregaWrap.classList.toggle('hidden', order.status === 'ENTREGUE' || afterPaySaldo > 0.009);
          const splitOk = clampedPay <= 0 || !global.CTI_PAYMENT_WIDGET.isValid || global.CTI_PAYMENT_WIDGET.isValid(payState, clampedPay);
          okBtn.disabled = newTotal < alreadyPaid - 0.009 || !splitOk;
          okBtn.textContent = clampedPay > 0
            ? (deliverOnSettle && afterPaySaldo <= 0.009 && order.status !== 'ENTREGUE' ? `Receber ${formatMoney(clampedPay)} e Entregar` : `Receber ${formatMoney(clampedPay)}`)
            : 'Salvar Desconto';
        }

        function render() {
          const { newTotal, newSaldo } = calcState();
          payNow = Math.min(newSaldo, Math.max(0, roundMoney(payNow)));
          const invalidTotal = newTotal < alreadyPaid - 0.009;
          const html = `
            <div style="display:flex; flex-direction:column; gap:12px;">
              <div class="card card-pad" style="background:var(--bg-subtle); display:flex; justify-content:space-between; flex-wrap:wrap; gap:10px;">
                <div><span class="form-hint">Subtotal + Taxas</span><div class="mono"><strong>${formatMoney(subtotal + taxaEntrega)}</strong></div></div>
                <div><span class="form-hint">Já Pago</span><div class="mono"><strong>${formatMoney(alreadyPaid)}</strong></div></div>
                <div><span class="form-hint">Novo Total</span><div class="mono"><strong id="set-new-total">${formatMoney(newTotal)}</strong></div></div>
                <div><span class="form-hint">Saldo Após</span><div class="mono"><strong id="set-new-saldo">${formatMoney(Math.max(0, roundMoney(newSaldo - payNow)))}</strong></div></div>
              </div>
              ${invalidTotal ? `<div class="badge badge-danger">Novo total não pode ser menor que o valor já pago (${formatMoney(alreadyPaid)}).</div>` : ''}
              <div class="module-actions" style="justify-content:space-between; flex-wrap:wrap;">
                <span class="form-label" style="margin:0;">Desconto / Cortesia</span>
                <div class="module-actions" style="gap:6px;">
                  <select id="set-disc-type" class="form-select" style="width:78px; min-height:32px; padding:4px 8px;">
                    <option value="VALOR" ${discType === 'VALOR' ? 'selected' : ''}>R$</option>
                    <option value="PERCENTUAL" ${discType === 'PERCENTUAL' ? 'selected' : ''}>%</option>
                  </select>
                  <input id="set-disc-val" class="form-control mono" style="width:92px; min-height:32px;" ${discType === 'PERCENTUAL' ? `type="number" step="0.1" min="0" max="100" placeholder="%" value="${discVal}"` : `type="text" inputmode="decimal" data-mask="money" placeholder="0,00" value="${escapeHtml(fmtInp(discVal))}"`} />
                  <button type="button" class="chip-btn ${discType === 'PERCENTUAL' && Number(discVal) === 10 && !courtesy ? 'is-active' : ''}" id="set-disc10-btn">10% PIX/Dinheiro</button>
                  <button type="button" class="chip-btn ${courtesy ? 'is-active' : ''}" id="set-courtesy-btn">Cortesia</button>
                </div>
              </div>
              <div class="module-actions" style="justify-content:space-between;">
                <label class="form-label" for="set-pay-now" style="margin:0;">Receber Agora (R$ — parcial ou total)</label>
                <div class="module-actions" style="gap:6px;">
                  <input id="set-pay-now" class="form-control mono" style="width:130px;" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" value="${escapeHtml(fmtInp(payNow))}" />
                  <button type="button" class="chip-btn mono" id="set-fill-saldo">Saldo (${formatMoney(newSaldo)})</button>
                </div>
              </div>
              ${payNow > 0 ? `<div id="settle-pay-widget"></div>` : `<span class="form-hint">Valor R$ 0,00: apenas desconto/cortesia será salvo na OS.</span>`}
              <label id="set-deliver-wrap" class="list-card-top" style="cursor:pointer;">
                <span>Marcar OS como Entregue após quitar</span>
                <input id="set-deliver-chk" type="checkbox" ${deliverOnSettle ? 'checked' : ''} />
              </label>
            </div>
          `;
          if (global.CTI_DOM) global.CTI_DOM.morphHtml(mount, html);
          else mount.innerHTML = html;
          if (payNow > 0) renderPaySlot(payNow);
          refreshSummaryDom();
        }

        mount.addEventListener('click', (ev) => {
          if (ev.target.closest('#set-disc10-btn')) {
            const isTen = discType === 'PERCENTUAL' && Number(discVal) === 10 && !courtesy;
            discType = isTen ? 'VALOR' : 'PERCENTUAL';
            discVal = isTen ? 0 : 10;
            courtesy = false;
            payNow = calcState().newSaldo;
            render();
            return;
          }
          if (ev.target.closest('#set-courtesy-btn')) {
            courtesy = !courtesy;
            payNow = calcState().newSaldo;
            render();
            return;
          }
          if (ev.target.closest('#set-fill-saldo')) {
            payNow = calcState().newSaldo;
            render();
          }
        });

        mount.addEventListener('input', (ev) => {
          if (ev.target.id === 'set-disc-val') {
            discVal = discType === 'PERCENTUAL' ? Math.max(0, Number(ev.target.value || 0)) : pMoney(ev.target.value);
            payNow = calcState().newSaldo;
            const payInp = mount.querySelector('#set-pay-now');
            if (payInp) payInp.value = fmtInp(payNow);
            if (payNow <= 0) {
              const wSlot = mount.querySelector('#settle-pay-widget');
              if (wSlot) wSlot.innerHTML = '';
              refreshSummaryDom();
            } else if (!mount.querySelector('#settle-pay-widget')) {
              render();
            } else {
              renderPaySlot(payNow);
              refreshSummaryDom();
            }
          } else if (ev.target.id === 'set-pay-now') {
            const { newSaldo } = calcState();
            const hadWidget = Boolean(mount.querySelector('#settle-pay-widget'));
            payNow = Math.min(newSaldo, Math.max(0, pMoney(ev.target.value)));
            if ((payNow > 0) !== hadWidget) render();
            else {
              if (payNow > 0) renderPaySlot(payNow);
              refreshSummaryDom();
            }
          } else if (ev.target.closest('#settle-pay-widget')) {
            refreshSummaryDom();
          }
        });

        win.addEventListener('keydown', (ev) => {
          if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && !okBtn.disabled) {
            ev.preventDefault();
            okBtn.click();
          }
        });

        mount.addEventListener('change', (ev) => {
          if (ev.target.id === 'set-disc-type') {
            discType = ev.target.value;
            discVal = 0;
            payNow = calcState().newSaldo;
            render();
          } else if (ev.target.id === 'set-deliver-chk') {
            deliverOnSettle = ev.target.checked;
            refreshSummaryDom();
          }
        });

        win.querySelector('[data-set-cancel]').addEventListener('click', () => ctrl.close());
        okBtn.addEventListener('click', async () => {
          okBtn.disabled = true;
          try {
            const { newSaldo } = calcState();
            const clampedPay = Math.min(newSaldo, Math.max(0, roundMoney(payNow)));
            const afterSaldo = Math.max(0, roundMoney(newSaldo - clampedPay));
            const entregarAgora = Boolean(deliverOnSettle && order.status !== 'ENTREGUE' && afterSaldo <= 0.009);
            const pagamentos = clampedPay > 0 ? global.CTI_PAYMENT_WIDGET.buildPayload(payState, clampedPay) : [];
            const res = await global.CTI_API.post(`/api/cash/pdv/pay-order/${order.id}`, {
              desconto_tipo: discType,
              desconto_valor: discVal,
              eh_cortesia: courtesy,
              pagamentos,
              entregar_agora: entregarAgora
            }, { idempotencyKey: idemKey });
            ctrl.close();
            Toast.show(`${order.codigo_os} atualizada${entregarAgora ? ' e entregue' : ''}.`, 'ok');
            if (onUpdated) onUpdated(res.order);
          } catch (err) {
            idemKey = global.CTI_API.newIdempotencyKey('settle');
            Toast.show(err.message, 'danger');
            refreshSummaryDom();
          }
        });
        render();
      }
    });
  }

  function openReworkModal(order, onUpdated) {
    const { ModalManager, Toast, escapeHtml } = global.CTI_UI;
    const causes = ['Descolamento de solda', 'Folga / regulagem', 'Peça / componente defeituoso', 'Desalinhamento', 'Risco / manuseio', 'Outro motivo técnico'];
    const items = Array.isArray(order.itens) ? order.itens : [];
    const defaultCheck = (it) => items.length <= 1 || it.tipo === 'SERVICO';

    ModalManager.open({
      size: 'sm',
      title: `Retorno em Garantia (${order.codigo_os})`,
      subtitle: 'Gera OS vinculada com receita R$ 0,00 sem alterar a ordem original',
      guardDirty: true,
      bodyHtml: `
        <div class="auth-form">
          <div class="form-group">
            <label class="form-label" for="rw-causa">Causa Raiz Técnica</label>
            <select id="rw-causa" class="form-select">
              ${causes.map((c) => `<option value="${c}">${c}</option>`).join('')}
            </select>
          </div>
          ${items.length > 0 ? `
            <div class="form-group">
              <span class="form-label">Quais itens voltaram?</span>
              <div class="cli-badge-toggles">
                ${items.map((it) => `
                  <label class="cli-chk-line">
                    <input type="checkbox" class="rw-item-chk" value="${it.id}" ${defaultCheck(it) ? 'checked' : ''} />
                    <span>${escapeHtml(it.descricao)} <span class="form-hint">(${it.tipo === 'PRODUTO' ? 'peça' : 'serviço'})</span></span>
                  </label>
                `).join('')}
              </div>
              <span class="form-hint">Só os itens marcados darão baixa de material no estoque.</span>
            </div>
          ` : ''}
          <div class="form-group">
            <label class="form-label" for="rw-detalhe">Complemento (opcional)</label>
            <input id="rw-detalhe" class="form-control" type="text" placeholder="Observação técnica" />
          </div>
        </div>
      `,
      footerHtml: `<button type="button" class="btn" data-rw-cancel>Cancelar</button><button type="button" class="btn btn-danger" data-rw-save>Abrir Garantia</button>`,
      onMount: (win, ctrl) => {
        const rwSaveBtn = win.querySelector('[data-rw-save]');
        win.querySelector('[data-rw-cancel]').addEventListener('click', () => ModalManager.closeTop());
        rwSaveBtn.addEventListener('click', async () => {
          const base = win.querySelector('#rw-causa').value;
          const extra = win.querySelector('#rw-detalhe').value.trim();
          const causa = extra ? `${base}: ${extra}` : base;
          const itemChks = [...win.querySelectorAll('.rw-item-chk')];
          const selectedIds = itemChks.filter((el) => el.checked).map((el) => Number(el.value));
          if (itemChks.length > 0 && selectedIds.length === 0) {
            Toast.show('Marque pelo menos um item que voltou em garantia.', 'warning');
            return;
          }
          rwSaveBtn.disabled = true;
          try {
            const payload = { causa_raiz_retrabalho: causa };
            if (itemChks.length > 0) payload.item_ids = selectedIds;
            const res = await global.CTI_API.post(`/api/os/${order.id}/retrabalho`, payload);
            ctrl.markClean();
            ctrl.close();
            Toast.show(`${res.order.codigo_os} aberta em garantia.`, 'ok');
            if (onUpdated) onUpdated(res.order);
          } catch (err) {
            Toast.show(err.message, 'danger');
            rwSaveBtn.disabled = false;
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

    const canEdit = ['FILA', 'BANCADA'].includes(order.status);
    const canDeletePhoto = order.status !== 'ENTREGUE' && order.status !== 'CANCELADA';
    const statusText = STATUS_LABELS[order.estagio_operacional] || STATUS_LABELS[order.status] || order.estagio_operacional;
    const domText = DOMAIN_LABELS[order.dominio] || order.dominio;
    const openedText = formatDateTimeBr(order.criado_em);
    const autoFocusDeliver = Boolean(opts.openSettlement && order.status === 'PRONTO' && Number(order.saldo_devedor) <= 0.009);
    const buildPhotosHtml = () => (order.fotos || []).map((f) => `
      <div class="photo-thumb" data-open-photo="${f.id}" style="position:relative;">
        <img src="${escapeHtml(f.url)}" alt="${escapeHtml(f.momento)}" />
        <span class="photo-thumb-tag">${escapeHtml(f.momento)}</span>
        ${canDeletePhoto ? `<button type="button" class="btn btn-sm btn-icon btn-danger" data-del-photo="${f.id}" aria-label="Remover foto" title="Remover foto" style="position:absolute; top:3px; right:3px; width:22px; min-height:22px; padding:0;"><span class="icon" style="width:12px; height:12px;">${icon('close')}</span></button>` : ''}
      </div>
    `).join('') || '<span class="form-hint">Nenhuma foto anexada ainda.</span>';

    ModalManager.open({
      size: 'lg',
      title: `${order.codigo_os} - ${order.cliente_nome}`,
      subtitle: `${statusText} | ${domText} | Aberta em ${openedText}${order.origem_codigo_os ? ` | Garantia de ${order.origem_codigo_os}` : ''}`,
      guardDirty: canEdit,
      bodyHtml: `
        ${order.status === 'CANCELADA' && order.motivo_cancelamento ? `
          <div class="badge badge-danger" style="display:block; padding:10px 12px; margin-bottom:10px; white-space:normal;">
            Cancelada: ${escapeHtml(order.motivo_cancelamento)}
          </div>
        ` : ''}
        <div class="grid-2">
          <div class="card card-pad">
            <p class="eyebrow">Peça & Diagnóstico</p>
            <p style="margin-top:6px;"><strong>${escapeHtml(order.marca_modelo || 'Armação / Peça')}</strong></p>
            <p class="form-hint">Material: ${escapeHtml(order.material_peca || '-')} | Medida: ${escapeHtml(order.medida_aro_ponte_haste || '-')}</p>
            <p class="form-hint">Localizador: ${escapeHtml(order.localizador_fisico || '-')} | Lente: ${escapeHtml(order.tipo_lente)}</p>
            ${(order.estado_lentes || []).length > 0 ? `<p class="badge badge-warn" style="margin-top:8px;">Risco Lentes: ${escapeHtml(order.estado_lentes.join(', '))}</p>` : ''}
            ${canEdit ? `
              <div class="form-group" style="margin-top:10px;">
                <label class="form-label" for="det-obs">Observações / Localizador</label>
                <input id="det-obs" class="form-control" type="text" value="${escapeHtml(order.observacoes || '')}" />
              </div>
              <div class="form-group" style="margin-top:6px;">
                <input id="det-loc" class="form-control mono" type="text" value="${escapeHtml(order.localizador_fisico || '')}" placeholder="Localizador / Gaveta" />
              </div>
              <button type="button" class="btn btn-sm" id="btn-save-amend" style="margin-top:8px;">Salvar Edição</button>
            ` : `<p class="form-hint" style="margin-top:8px;">Obs: ${escapeHtml(order.observacoes || '-')}</p>`}
          </div>

          <div class="card card-pad">
            <div class="list-card-top">
              <p class="eyebrow">Resumo Financeiro & Itens</p>
              ${canEdit ? `<button type="button" class="chip-btn" id="btn-open-amend-full">Editar Itens / Desconto</button>` : ''}
            </div>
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
            <p class="eyebrow">Fotos WebP (Antes / Depois) <span id="det-photo-status" class="form-hint"></span></p>
            <div class="module-actions">
              <label class="btn btn-sm">+ Antes <input type="file" id="up-antes" accept="image/*" capture="environment" style="display:none;" /></label>
              <label class="btn btn-sm">+ Depois <input type="file" id="up-depois" accept="image/*" capture="environment" style="display:none;" /></label>
            </div>
          </div>
          <div class="photo-strip" id="det-photo-strip">${buildPhotosHtml()}</div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-sm" id="det-btn-print"><span class="icon">${icon('printer')}</span><span>Imprimir</span></button>
        <button type="button" class="btn btn-sm" id="det-btn-wpp-img"><span class="icon">${icon('send')}</span><span>Comprovante WPP</span></button>
        ${order.status === 'FILA' ? `<button type="button" class="btn btn-accent" id="det-btn-start-bench">Iniciar Produção</button>` : ''}
        ${order.status === 'BANCADA' ? `<button type="button" class="btn btn-accent" id="det-btn-ready">Marcar Pronto</button>` : ''}
        ${order.status === 'ENTREGUE' && !order.eh_garantia ? `<button type="button" class="btn btn-sm" id="det-btn-rework">Garantia / Retrabalho</button>` : ''}
        ${order.status !== 'CANCELADA' && (order.status !== 'ENTREGUE' || Number(order.saldo_devedor) > 0.009) ? `<button type="button" class="btn btn-sm" id="det-btn-pay-adjust">Pagamentos / Desconto</button>` : ''}
        ${order.status !== 'CANCELADA' && order.status !== 'ENTREGUE' ? `<button type="button" class="btn btn-sm btn-danger" id="det-btn-cancel">Cancelar OS</button>` : ''}
        ${order.status !== 'CANCELADA' && order.status !== 'ENTREGUE' ? `<button type="button" class="btn ${order.status === 'PRONTO' ? 'btn-accent' : 'btn-sm'}" id="det-btn-deliver" ${autoFocusDeliver ? 'data-autofocus' : ''}>${Number(order.saldo_devedor) > 0 ? 'Quitar e Entregar' : 'Marcar Entregue'}</button>` : ''}
      `,
      onMount: (win, ctrl) => {
        win.querySelector('#det-btn-print').addEventListener('click', () => global.CTI_PRINTER.printOrderById(order.id));
        win.querySelector('#det-btn-wpp-img')?.addEventListener('click', () => global.CTI_RECEIPT_IMAGE?.openReceiptShareModal(order.id, { order }));

        const bindStatusBtn = (sel, nextStatus, okMsg) => {
          const btn = win.querySelector(sel);
          btn?.addEventListener('click', async () => {
            btn.disabled = true;
            try {
              const res = await global.CTI_API.post(`/api/os/${order.id}/status`, { status: nextStatus });
              ctrl.markClean(); ctrl.close();
              Toast.show(okMsg, 'ok');
              if (opts.onUpdated) opts.onUpdated(res.order);
            } catch (err) { Toast.show(err.message, 'danger'); btn.disabled = false; }
          });
        };
        bindStatusBtn('#det-btn-start-bench', 'BANCADA', `${order.codigo_os} iniciada em Produção.`);
        bindStatusBtn('#det-btn-ready', 'PRONTO', `${order.codigo_os} marcada como Pronta.`);

        win.querySelector('#btn-open-amend-full')?.addEventListener('click', () => {
          global.CTI_MODAL_OS_AMEND.open(order, (updated) => {
            ctrl.markClean(); ctrl.close(); open(updated.id, opts);
            if (opts.onUpdated) opts.onUpdated(updated);
          });
        });

        const saveAmendBtn = win.querySelector('#btn-save-amend');
        saveAmendBtn?.addEventListener('click', async () => {
          saveAmendBtn.disabled = true;
          const nextObs = win.querySelector('#det-obs').value;
          const nextLoc = win.querySelector('#det-loc').value;
          try {
            const res = await global.CTI_API.put(`/api/os/${order.id}`, { observacoes: nextObs, localizador_fisico: nextLoc });
            order.observacoes = res.order?.observacoes ?? nextObs;
            order.localizador_fisico = res.order?.localizador_fisico ?? nextLoc;
            ctrl.markClean(); Toast.show('OS atualizada.', 'ok');
            if (opts.onUpdated) opts.onUpdated(res.order);
          } catch (err) { Toast.show(err.message, 'danger'); } finally { saveAmendBtn.disabled = false; }
        });

        const photoStrip = win.querySelector('#det-photo-strip');
        const photoStatus = win.querySelector('#det-photo-status');
        function refreshPhotoStrip() {
          if (photoStrip) photoStrip.innerHTML = buildPhotosHtml();
        }
        photoStrip?.addEventListener('click', async (ev) => {
          const delBtn = ev.target.closest('[data-del-photo]');
          if (delBtn) {
            ev.stopPropagation();
            const ok = await ActionDialog.confirm({ title: 'Remover Foto da OS?', message: 'A foto será removida do prontuário desta ordem de serviço.', confirmLabel: 'Remover', danger: true });
            if (!ok) return;
            const photoId = delBtn.getAttribute('data-del-photo');
            delBtn.disabled = true;
            try {
              await global.CTI_API.del(`/api/os/${order.id}/fotos/${photoId}`);
              order.fotos = (order.fotos || []).filter((f) => String(f.id) !== String(photoId));
              refreshPhotoStrip();
              Toast.show('Foto removida.', 'ok');
              if (opts.onUpdated) opts.onUpdated(order);
            } catch (err) { Toast.show(err.message, 'danger'); delBtn.disabled = false; }
            return;
          }
          const ph = ev.target.closest('[data-open-photo]');
          if (ph) global.CTI_WEBP.openPhotoLightbox(order.fotos, Number(ph.getAttribute('data-open-photo')));
        });

        async function uploadPhoto(file, momento, inpEl) {
          if (!file) return;
          if (photoStatus) photoStatus.textContent = `Enviando foto ${momento}...`;
          try {
            const b64 = await global.CTI_WEBP.compressFileToWebP(file);
            const res = await global.CTI_API.post(`/api/os/${order.id}/fotos`, { momento, content_base64: b64 });
            if (res.foto) order.fotos = [...(order.fotos || []), res.foto];
            else {
              const fresh = await global.CTI_API.get(`/api/os/${encodeURIComponent(order.id)}`);
              order.fotos = fresh.order?.fotos || order.fotos || [];
            }
            if (inpEl) inpEl.value = '';
            refreshPhotoStrip();
            Toast.show(`Foto ${momento} salva.`, 'ok');
            if (opts.onUpdated) opts.onUpdated(order);
          } catch (err) { Toast.show(err.message, 'danger'); } finally { if (photoStatus) photoStatus.textContent = ''; }
        }
        win.querySelector('#up-antes').addEventListener('change', (e) => uploadPhoto(e.target.files[0], 'ANTES', e.target));
        win.querySelector('#up-depois').addEventListener('change', (e) => uploadPhoto(e.target.files[0], 'DEPOIS', e.target));

        win.querySelector('#det-btn-pay-adjust')?.addEventListener('click', () => {
          ctrl.markClean();
          ctrl.close();
          openSettlementModal(order, opts.onUpdated, { deliverDefault: order.status === 'PRONTO' });
        });

        win.querySelector('#det-btn-rework')?.addEventListener('click', () => {
          ctrl.close();
          openReworkModal(order, opts.onUpdated);
        });

        const cancelBtn = win.querySelector('#det-btn-cancel');
        cancelBtn?.addEventListener('click', async () => {
          const motivo = await ActionDialog.prompt({
            title: `Cancelar ${order.codigo_os}`,
            label: 'Motivo do cancelamento',
            minLength: 5,
            confirmLabel: 'Confirmar Cancelamento'
          });
          if (!motivo) return;
          cancelBtn.disabled = true;
          try {
            const res = await global.CTI_API.post(`/api/os/${order.id}/status`, { status: 'CANCELADA', motivo_cancelamento: motivo });
            ctrl.markClean();
            ctrl.close();
            Toast.show(`${order.codigo_os} cancelada (Estoque/Caixa estornados).`, 'ok');
            if (opts.onUpdated) opts.onUpdated(res.order);
          } catch (err) {
            Toast.show(err.message, 'danger');
            cancelBtn.disabled = false;
          }
        });

        const deliverBtn = win.querySelector('#det-btn-deliver');
        deliverBtn?.addEventListener('click', async () => {
          if (Number(order.saldo_devedor) > 0.009) {
            ctrl.markClean();
            ctrl.close();
            openSettlementModal(order, opts.onUpdated, { deliverDefault: true });
            return;
          }
          deliverBtn.disabled = true;
          try {
            const res = await global.CTI_API.post(`/api/os/${order.id}/status`, { status: 'ENTREGUE' });
            ctrl.markClean();
            ctrl.close();
            Toast.show(`${order.codigo_os} marcada como Entregue.`, 'ok');
            if (opts.onUpdated) opts.onUpdated(res.order);
          } catch (err) {
            Toast.show(err.message, 'danger');
            deliverBtn.disabled = false;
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
