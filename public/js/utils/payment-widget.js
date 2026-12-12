(function attachCtiPaymentWidget(global) {
  'use strict';

  function roundMoney(v) {
    const n = Number(v || 0);
    return Number.isFinite(n) ? Math.round((n + Number.EPSILON) * 100) / 100 : 0;
  }

  function formatMoney(v) {
    return `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function createState(initialAmount = 0) {
    const val = roundMoney(initialAmount);
    return {
      payMethod: 'PIX',
      cashReceived: val,
      creditParcelado: false,
      splitMethod1: 'PIX',
      splitAmount1: roundMoney(val / 2),
      splitMethod2: 'ESPECIE',
      pixInfo: { configured: false, qrSvg: '', payload: '' },
      pixFetchSeq: 0
    };
  }

  function buildPayload(st, targetVal) {
    const val = roundMoney(targetVal);
    if (st.payMethod === 'SPLIT') {
      const v1 = Math.min(val, Math.max(0, roundMoney(st.splitAmount1)));
      const v2 = roundMoney(val - v1);
      const list = [];
      if (v1 > 0) list.push({ meio_pagamento: st.splitMethod1, valor: v1 });
      if (v2 > 0) list.push({ meio_pagamento: st.splitMethod2, valor: v2 });
      return list;
    }
    return [{
      meio_pagamento: st.payMethod,
      valor: val,
      parcelado: st.payMethod === 'CARTAO_CREDITO' ? st.creditParcelado : false,
      valor_recebido: st.payMethod === 'ESPECIE' ? Math.max(val, roundMoney(st.cashReceived)) : undefined
    }];
  }

  function renderPixBlock(pixInfo) {
    const { escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    if (!pixInfo.configured) {
      return '<div class="pdv-pix-card"><p class="form-hint">Chave PIX nao cadastrada. Configure em <strong>Gestao &gt; Ajustes</strong> para gerar QR automatico.</p></div>';
    }
    return `
      <div class="pdv-pix-card">
        <div class="pdv-pix-qr">${pixInfo.qrSvg || ''}</div>
        <div style="flex:1; min-width:0; display:flex; flex-direction:column; gap:6px;">
          <strong>PIX Copia-e-Cola Instantaneo</strong>
          <span class="form-hint mono" style="word-break:break-all; font-size:11px;">${escapeHtml((pixInfo.payload || '').slice(0, 64))}...</span>
          <button type="button" class="btn btn-sm" id="btn-copy-pix-pdv">
            <span class="icon">${icon('copy')}</span><span>Copiar Codigo PIX</span>
          </button>
        </div>
      </div>
    `;
  }

  function renderHtml(st, targetAmount) {
    const troco = st.payMethod === 'ESPECIE' ? Math.max(0, roundMoney(st.cashReceived - targetAmount)) : 0;
    const v1 = Math.min(targetAmount, Math.max(0, roundMoney(st.splitAmount1)));
    const v2 = roundMoney(targetAmount - v1);

    return `
      <div class="auth-form" style="gap:10px;">
        <div>
          <span class="form-label">Forma de Pagamento</span>
          <div class="pay-method-pills" style="margin-top:6px;">
            ${[
              ['PIX', 'PIX'],
              ['ESPECIE', 'Dinheiro'],
              ['CARTAO_DEBITO', 'Debito'],
              ['CARTAO_CREDITO', 'Credito'],
              ['SPLIT', 'Dividir']
            ].map(([k, lbl]) => `
              <button type="button" class="pay-pill-btn ${st.payMethod === k ? 'is-active' : ''}" data-pay-pill="${k}">${lbl}</button>
            `).join('')}
          </div>
        </div>

        ${st.payMethod === 'PIX' ? `<div id="pdv-pix-slot">${renderPixBlock(st.pixInfo)}</div>` : ''}

        ${st.payMethod === 'ESPECIE' ? `
          <div class="form-group">
            <label class="form-label" for="pdv-cash-rec">Valor Entregue pelo Cliente (R$)</label>
            <input id="pdv-cash-rec" class="form-control mono" type="number" step="0.01" value="${st.cashReceived}" />
            <div class="chip-grid" style="margin-top:4px;">
              ${[targetAmount, 20, 50, 100, 200].map((v, idx) => `
                <button type="button" class="chip-btn mono" data-quick-cash="${v}">${idx === 0 ? 'Exato' : `R$ ${v}`}</button>
              `).join('')}
            </div>
          </div>
          <div class="pdv-troco-banner">
            <span>Troco a Devolver</span>
            <span id="pdv-troco-val" class="mono" style="font-size:18px;">${formatMoney(troco)}</span>
          </div>
        ` : ''}

        ${st.payMethod === 'CARTAO_CREDITO' ? `
          <div class="segmented">
            <button type="button" class="segmented-btn ${!st.creditParcelado ? 'is-active' : ''}" data-parc="0">A vista (1x)</button>
            <button type="button" class="segmented-btn ${st.creditParcelado ? 'is-active' : ''}" data-parc="1">Parcelado</button>
          </div>
        ` : ''}

        ${st.payMethod === 'SPLIT' ? `
          <div class="card card-pad" style="padding:10px; gap:8px; display:flex; flex-direction:column;">
            <div class="grid-2">
              <select id="split-m1" class="form-select">
                <option value="PIX" ${st.splitMethod1 === 'PIX' ? 'selected' : ''}>PIX</option>
                <option value="ESPECIE" ${st.splitMethod1 === 'ESPECIE' ? 'selected' : ''}>Dinheiro</option>
                <option value="CARTAO_DEBITO" ${st.splitMethod1 === 'CARTAO_DEBITO' ? 'selected' : ''}>Debito</option>
                <option value="CARTAO_CREDITO" ${st.splitMethod1 === 'CARTAO_CREDITO' ? 'selected' : ''}>Credito</option>
              </select>
              <input id="split-v1" class="form-control mono" type="number" step="0.01" value="${v1}" />
            </div>
            <div class="grid-2">
              <select id="split-m2" class="form-select">
                <option value="ESPECIE" ${st.splitMethod2 === 'ESPECIE' ? 'selected' : ''}>Dinheiro</option>
                <option value="PIX" ${st.splitMethod2 === 'PIX' ? 'selected' : ''}>PIX</option>
                <option value="CARTAO_DEBITO" ${st.splitMethod2 === 'CARTAO_DEBITO' ? 'selected' : ''}>Debito</option>
                <option value="CARTAO_CREDITO" ${st.splitMethod2 === 'CARTAO_CREDITO' ? 'selected' : ''}>Credito</option>
              </select>
              <input class="form-control mono" type="text" value="${formatMoney(v2)}" disabled />
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }

  function bindCopyButton(mount, st) {
    mount.querySelector('#btn-copy-pix-pdv')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(st.pixInfo.payload);
        global.CTI_UI.Toast.show('PIX Copia-e-Cola copiado.', 'ok');
      } catch (_err) {
        global.CTI_UI.Toast.show('Codigo pronto no painel.', 'info');
      }
    });
  }

  function bindAndRefresh(mount, st, targetAmount, txid, rerender) {
    bindCopyButton(mount, st);

    for (const b of mount.querySelectorAll('[data-pay-pill]')) {
      b.addEventListener('click', () => {
        st.payMethod = b.getAttribute('data-pay-pill');
        if (st.payMethod === 'ESPECIE' && st.cashReceived < targetAmount) st.cashReceived = targetAmount;
        if (st.payMethod === 'SPLIT' && (st.splitAmount1 <= 0 || st.splitAmount1 >= targetAmount)) {
          st.splitAmount1 = roundMoney(targetAmount / 2);
        }
        rerender();
      });
    }

    mount.querySelector('#pdv-cash-rec')?.addEventListener('input', (e) => {
      st.cashReceived = Number(e.target.value || 0);
      const t = Math.max(0, roundMoney(st.cashReceived - targetAmount));
      const trocoEl = mount.querySelector('#pdv-troco-val');
      if (trocoEl) trocoEl.textContent = formatMoney(t);
    });

    for (const b of mount.querySelectorAll('[data-quick-cash]')) {
      b.addEventListener('click', () => {
        st.cashReceived = Number(b.getAttribute('data-quick-cash'));
        rerender();
      });
    }

    for (const b of mount.querySelectorAll('[data-parc]')) {
      b.addEventListener('click', () => {
        st.creditParcelado = b.getAttribute('data-parc') === '1';
        rerender();
      });
    }

    mount.querySelector('#split-m1')?.addEventListener('change', (e) => { st.splitMethod1 = e.target.value; rerender(); });
    mount.querySelector('#split-m2')?.addEventListener('change', (e) => { st.splitMethod2 = e.target.value; rerender(); });
    mount.querySelector('#split-v1')?.addEventListener('input', (e) => { st.splitAmount1 = Number(e.target.value || 0); });
    mount.querySelector('#split-v1')?.addEventListener('blur', () => rerender());

    const usesPix = st.payMethod === 'PIX' || (st.payMethod === 'SPLIT' && (st.splitMethod1 === 'PIX' || st.splitMethod2 === 'PIX'));
    if (usesPix && targetAmount > 0) {
      const seq = ++st.pixFetchSeq;
      global.CTI_API.get(`/api/cash/pix-qr?amount=${encodeURIComponent(targetAmount)}&txid=${encodeURIComponent(txid || 'PDV')}`)
        .then((res) => {
          if (seq !== st.pixFetchSeq) return;
          st.pixInfo = res;
          const qrSlot = mount.querySelector('#pdv-pix-slot');
          if (qrSlot) {
            qrSlot.innerHTML = renderPixBlock(st.pixInfo);
            bindCopyButton(mount, st);
          }
        })
        .catch(() => {});
    }
  }

  global.CTI_PAYMENT_WIDGET = {
    createState,
    buildPayload,
    renderHtml,
    bindAndRefresh
  };
})(window);
