(function attachCtiPaymentWidget(global) {
  'use strict';

  const pMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.parseMoney(v) : Number(v || 0) || 0);
  const roundMoney = (v) => Math.round((pMoney(v) + Number.EPSILON) * 100) / 100;
  const formatMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`);
  const fmtInp = (v) => (Number(v || 0) > 0 && global.CTI_FMT ? global.CTI_FMT.formatMoneyInput(v) : '');
  const METHODS = [
    ['PIX', 'PIX'],
    ['ESPECIE', 'Dinheiro'],
    ['CARTAO_DEBITO', 'Débito'],
    ['CARTAO_CREDITO', 'Crédito']
  ];

  function makeSplitRow(meio = 'PIX', valor = 0) {
    return { meio, valor: Math.max(0, roundMoney(valor)), parcelado: false, parcelas: 1, recebido: 0 };
  }

  function createState(initialAmount = 0) {
    const val = Math.max(0, roundMoney(initialAmount));
    const half = roundMoney(val / 2);
    return {
      payMethod: 'PIX',
      cashReceived: val,
      creditParcelado: false,
      creditParcelas: 1,
      splits: [
        makeSplitRow('PIX', half),
        makeSplitRow('ESPECIE', Math.max(0, roundMoney(val - half)))
      ],
      _lastTarget: val,
      _lastPixKey: '',
      _pixTimer: null,
      pixInfo: { configured: false, qrSvg: '', payload: '' },
      pixFetchSeq: 0
    };
  }

  function syncTarget(st, newTarget) {
    const val = Math.max(0, roundMoney(newTarget));
    if (Math.abs(val - Number(st._lastTarget ?? -1)) <= 0.009) return;
    st._lastTarget = val;
    if (st.payMethod === 'ESPECIE') st.cashReceived = val;
    if (st.splits.length === 2) {
      const half = roundMoney(val / 2);
      st.splits[0].valor = half;
      st.splits[1].valor = Math.max(0, roundMoney(val - half));
    }
  }

  function isValid(st, targetAmount) {
    if (!st || st.payMethod !== 'SPLIT') return true;
    const val = Math.max(0, roundMoney(targetAmount));
    const splitSum = roundMoney(st.splits.reduce((acc, r) => acc + Math.max(0, roundMoney(r.valor)), 0));
    return Math.abs(val - splitSum) <= 0.009;
  }

  function buildPayload(st, targetVal) {
    const val = Math.max(0, roundMoney(targetVal));
    if (st.payMethod === 'SPLIT') {
      return st.splits
        .filter((r) => roundMoney(r.valor) > 0)
        .map((r) => {
          const v = roundMoney(r.valor);
          const rec = r.meio === 'ESPECIE' && roundMoney(r.recebido) > v ? roundMoney(r.recebido) : undefined;
          const inst = r.meio === 'CARTAO_CREDITO' ? Math.max(1, Math.min(12, Number(r.parcelas || (r.parcelado ? 2 : 1)))) : 1;
          return {
            meio_pagamento: r.meio,
            valor: v,
            parcelas: inst,
            parcelado: inst > 1,
            valor_recebido: rec
          };
        });
    }
    const inst = st.payMethod === 'CARTAO_CREDITO' ? Math.max(1, Math.min(12, Number(st.creditParcelas || (st.creditParcelado ? 2 : 1)))) : 1;
    return [{
      meio_pagamento: st.payMethod,
      valor: val,
      parcelas: inst,
      parcelado: inst > 1,
      valor_recebido: st.payMethod === 'ESPECIE' ? Math.max(val, roundMoney(st.cashReceived)) : undefined
    }];
  }

  function renderPixBlock(pixInfo) {
    const { escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    if (!pixInfo.configured) {
      return '<div class="pdv-pix-card"><p class="form-hint">Chave PIX não cadastrada. Configure em <strong>Configurações &gt; Geral</strong> para gerar QR automático.</p></div>';
    }
    return `
      <div class="pdv-pix-card">
        <div class="pdv-pix-qr">${pixInfo.qrSvg || ''}</div>
        <div style="flex:1; min-width:0; display:flex; flex-direction:column; gap:6px;">
          <strong>PIX Copia-e-Cola Instantâneo</strong>
          <span class="form-hint mono" style="word-break:break-all; font-size:11px;">${escapeHtml((pixInfo.payload || '').slice(0, 64))}...</span>
          <button type="button" class="btn btn-sm" id="btn-copy-pix-pdv">
            <span class="icon">${icon('copy')}</span><span>Copiar Código PIX</span>
          </button>
        </div>
      </div>
    `;
  }

  function getPixAmountForState(st, targetAmount) {
    const val = Math.max(0, roundMoney(targetAmount));
    if (st.payMethod === 'PIX') return val;
    if (st.payMethod !== 'SPLIT') return 0;
    return roundMoney(st.splits.reduce((acc, r) => acc + (r.meio === 'PIX' ? Math.max(0, roundMoney(r.valor)) : 0), 0));
  }

  function renderHtml(st, targetAmount) {
    const { escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const troco = st.payMethod === 'ESPECIE' ? Math.max(0, roundMoney(st.cashReceived - targetAmount)) : 0;
    const pixAmount = getPixAmountForState(st, targetAmount);
    const splitSum = roundMoney(st.splits.reduce((acc, r) => acc + Math.max(0, roundMoney(r.valor)), 0));
    const splitRem = roundMoney(targetAmount - splitSum);

    return `
      <div class="auth-form" style="gap:10px;">
        <div>
          <span class="form-label">Forma de Pagamento</span>
          <div class="pay-method-pills" style="margin-top:6px;">
            ${[
              ['PIX', 'PIX'],
              ['ESPECIE', 'Dinheiro'],
              ['CARTAO_DEBITO', 'Débito'],
              ['CARTAO_CREDITO', 'Crédito'],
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
            <input id="pdv-cash-rec" class="form-control mono" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" value="${escapeHtml(fmtInp(st.cashReceived))}" />
            <div class="chip-grid" style="margin-top:4px;">
              ${[targetAmount, ...[20, 50, 100, 200].filter((n) => n > targetAmount + 0.009)].map((v, idx) => `
                <button type="button" class="chip-btn mono" data-quick-cash="${v}">${idx === 0 ? 'Exato' : `R$ ${v}`}</button>
              `).join('')}
            </div>
          </div>
          <div class="pdv-troco-banner">
            <span>Troco a Devolver</span>
            <span id="pdv-troco-val" class="mono" style="font-size:18px;">${formatMoney(troco)}</span>
          </div>
        ` : ''}

        ${st.payMethod === 'CARTAO_CREDITO' ? (() => {
          const curP = Math.max(1, Math.min(12, Number(st.creditParcelas || 1)));
          const rate = global.CTI_CARD_FEES ? global.CTI_CARD_FEES.estimateRatePct(global.CTI_STATE?.state?.settings?.card_fees, 'CARTAO_CREDITO', curP) : 0;
          const liq = roundMoney(targetAmount * (1 - rate / 100));
          return `
            <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
              <label class="form-label" style="margin:0; display:inline-flex; align-items:center; gap:8px;">
                <span>Parcelas</span>
                <select id="pdv-credit-parcelas" class="form-select mono" style="width:118px; min-height:34px; padding:4px 8px;">
                  ${Array.from({ length: 12 }, (_, i) => {
                    const p = i + 1;
                    return `<option value="${p}" ${curP === p ? 'selected' : ''}>${p === 1 ? '1x (à vista)' : `${p}x`}</option>`;
                  }).join('')}
                </select>
              </label>
              <span class="form-hint mono">Taxa ${rate.toFixed(2).replace('.', ',')}% · Líquido ~${formatMoney(liq)}</span>
            </div>
          `;
        })() : ''}

        ${st.payMethod === 'SPLIT' ? `
          <div class="card card-pad" style="padding:10px; gap:8px; display:flex; flex-direction:column;">
            ${st.splits.map((row, idx) => `
              <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                <select class="form-select" style="flex:1 1 110px;" data-split-meio="${idx}">
                  ${METHODS.map(([k, lbl]) => `<option value="${k}" ${row.meio === k ? 'selected' : ''}>${lbl}</option>`).join('')}
                </select>
                <input class="form-control mono" style="width:110px;" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" data-split-val="${idx}" value="${escapeHtml(fmtInp(row.valor))}" />
                ${row.meio === 'CARTAO_CREDITO' ? `
                  <select class="form-select mono" style="width:76px; min-height:34px; padding:4px 6px;" data-split-parc-sel="${idx}" aria-label="Parcelas">
                    ${Array.from({ length: 12 }, (_, i) => {
                      const p = i + 1;
                      const rp = Number(row.parcelas || (row.parcelado ? 2 : 1));
                      return `<option value="${p}" ${rp === p ? 'selected' : ''}>${p}x</option>`;
                    }).join('')}
                  </select>
                ` : ''}
                ${row.meio === 'ESPECIE' ? `
                  <input class="form-control mono" style="width:105px;" type="text" inputmode="decimal" data-mask="money" placeholder="Receb. R$" data-split-rec="${idx}" value="${escapeHtml(fmtInp(row.recebido))}" />
                ` : ''}
                ${st.splits.length > 2 ? `
                  <button type="button" class="btn btn-sm btn-ghost btn-icon" data-split-del="${idx}" aria-label="Remover forma"><span class="icon">${icon('close')}</span></button>
                ` : ''}
              </div>
            `).join('')}
            <div class="row-between" style="flex-wrap:wrap; gap:6px; padding-top:2px;">
              <div style="display:flex; gap:6px; align-items:center;">
                ${st.splits.length < 4 ? `<button type="button" class="btn btn-sm" data-split-add>+ Forma</button>` : ''}
                ${splitRem > 0.009 ? `<button type="button" class="chip-btn" data-split-fill>Completar última</button>` : ''}
              </div>
              <span id="split-summary-label" class="form-hint mono">
                Alocado: <strong>${formatMoney(splitSum)}</strong> | ${splitRem > 0.009 ? `Restante: ${formatMoney(splitRem)}` : (splitRem < -0.009 ? `Excedente: ${formatMoney(Math.abs(splitRem))}` : 'Fechado')}
              </span>
            </div>
            ${pixAmount > 0 ? `<div id="pdv-pix-slot">${renderPixBlock(st.pixInfo)}</div>` : ''}
          </div>
        ` : ''}
      </div>
    `;
  }

  function bindAndRefresh(mount, st, targetAmount, txid, rerender) {
    mount._pwCtx = { st, targetAmount, txid, rerender };

    if (mount.dataset.pwBound !== '1') {
      mount.dataset.pwBound = '1';

      mount.addEventListener('click', async (ev) => {
        const ctx = mount._pwCtx;
        if (!ctx) return;

        if (ev.target.closest('#btn-copy-pix-pdv')) {
          try {
            await navigator.clipboard.writeText(ctx.st.pixInfo.payload);
            global.CTI_UI.Toast.show('PIX Copia-e-Cola copiado.', 'ok');
          } catch (_err) {
            global.CTI_UI.Toast.show('Código pronto no painel.', 'info');
          }
          return;
        }

        const pillBtn = ev.target.closest('[data-pay-pill]');
        if (pillBtn) {
          ctx.st.payMethod = pillBtn.getAttribute('data-pay-pill');
          if (ctx.st.payMethod === 'ESPECIE' && ctx.st.cashReceived < ctx.targetAmount) {
            ctx.st.cashReceived = ctx.targetAmount;
          }
          if (ctx.st.payMethod === 'SPLIT') {
            const sum = ctx.st.splits.reduce((a, r) => a + r.valor, 0);
            if (sum <= 0 && ctx.targetAmount > 0) {
              ctx.st._lastTarget = -1;
              syncTarget(ctx.st, ctx.targetAmount);
            }
          }
          ctx.rerender();
          return;
        }

        const quickBtn = ev.target.closest('[data-quick-cash]');
        if (quickBtn) {
          ctx.st.cashReceived = Number(quickBtn.getAttribute('data-quick-cash'));
          ctx.rerender();
          return;
        }

        if (ev.target.closest('[data-split-add]') && ctx.st.splits.length < 4) {
          const used = new Set(ctx.st.splits.map((r) => r.meio));
          const nextMeio = (METHODS.find(([k]) => !used.has(k)) || METHODS[0])[0];
          const sum = ctx.st.splits.reduce((a, r) => a + r.valor, 0);
          const rem = Math.max(0, roundMoney(ctx.targetAmount - sum));
          ctx.st.splits.push(makeSplitRow(nextMeio, rem));
          ctx.rerender();
          return;
        }

        const delSplit = ev.target.closest('[data-split-del]');
        if (delSplit && ctx.st.splits.length > 2) {
          ctx.st.splits.splice(Number(delSplit.getAttribute('data-split-del')), 1);
          ctx.rerender();
          return;
        }

        if (ev.target.closest('[data-split-fill]')) {
          const lastIdx = ctx.st.splits.length - 1;
          const prevSum = ctx.st.splits.slice(0, lastIdx).reduce((a, r) => a + r.valor, 0);
          ctx.st.splits[lastIdx].valor = Math.max(0, roundMoney(ctx.targetAmount - prevSum));
          ctx.rerender();
        }
      });

      mount.addEventListener('input', (ev) => {
        const ctx = mount._pwCtx;
        if (!ctx || !ev.target) return;
        const t = ev.target;
        if (t.id === 'pdv-cash-rec') {
          ctx.st.cashReceived = Math.max(0, roundMoney(t.value));
          const trocoEl = mount.querySelector('#pdv-troco-val');
          if (trocoEl) trocoEl.textContent = formatMoney(Math.max(0, roundMoney(ctx.st.cashReceived - ctx.targetAmount)));
        } else if (t.hasAttribute('data-split-val')) {
          const idx = Number(t.getAttribute('data-split-val'));
          const val = Math.max(0, roundMoney(t.value));
          if (!ctx.st.splits[idx]) return;
          ctx.st.splits[idx].valor = val;
          if (ctx.st.splits.length === 2 && idx === 0) {
            ctx.st.splits[1].valor = Math.max(0, roundMoney(ctx.targetAmount - val));
            const secondInp = mount.querySelector('[data-split-val="1"]');
            if (secondInp && document.activeElement !== secondInp) secondInp.value = fmtInp(ctx.st.splits[1].valor);
          }
          const sum = roundMoney(ctx.st.splits.reduce((a, r) => a + Math.max(0, roundMoney(r.valor)), 0));
          const rem = roundMoney(ctx.targetAmount - sum);
          const lbl = mount.querySelector('#split-summary-label');
          if (lbl) lbl.innerHTML = `Alocado: <strong>${formatMoney(sum)}</strong> | ${rem > 0.009 ? `Restante: ${formatMoney(rem)}` : (rem < -0.009 ? `Excedente: ${formatMoney(Math.abs(rem))}` : 'Fechado')}`;
        } else if (t.hasAttribute('data-split-rec')) {
          const idx = Number(t.getAttribute('data-split-rec'));
          if (ctx.st.splits[idx]) ctx.st.splits[idx].recebido = Math.max(0, roundMoney(t.value));
        }
      });

      mount.addEventListener('change', (ev) => {
        const ctx = mount._pwCtx;
        if (!ctx || !ev.target) return;
        const t = ev.target;
        if (t.id === 'pdv-credit-parcelas') {
          const p = Math.max(1, Math.min(12, Number(t.value || 1)));
          ctx.st.creditParcelas = p;
          ctx.st.creditParcelado = p > 1;
          ctx.rerender();
        } else if (t.hasAttribute('data-split-parc-sel')) {
          const idx = Number(t.getAttribute('data-split-parc-sel'));
          const p = Math.max(1, Math.min(12, Number(t.value || 1)));
          if (ctx.st.splits[idx]) {
            ctx.st.splits[idx].parcelas = p;
            ctx.st.splits[idx].parcelado = p > 1;
          }
          ctx.rerender();
        } else if (t.hasAttribute('data-split-meio')) {
          const idx = Number(t.getAttribute('data-split-meio'));
          if (ctx.st.splits[idx]) ctx.st.splits[idx].meio = t.value;
          ctx.rerender();
        } else if (t.hasAttribute('data-split-val')) {
          ctx.rerender();
        }
      });
    }

    const pixAmount = getPixAmountForState(st, targetAmount);
    if (pixAmount > 0) {
      const pixKey = `${pixAmount}|${txid || 'PDV'}`;
      if (pixKey === st._lastPixKey) return;
      clearTimeout(st._pixTimer);
      st._pixTimer = setTimeout(() => {
        const seq = ++st.pixFetchSeq;
        global.CTI_API.get(`/api/cash/pix-qr?amount=${encodeURIComponent(pixAmount)}&txid=${encodeURIComponent(txid || 'PDV')}`)
          .then((res) => {
            if (seq !== st.pixFetchSeq) return;
            st.pixInfo = res;
            st._lastPixKey = pixKey;
            const qrSlot = mount.querySelector('#pdv-pix-slot');
            if (qrSlot) qrSlot.innerHTML = renderPixBlock(st.pixInfo);
          })
          .catch(() => {});
      }, 180);
    }
  }

  global.CTI_PAYMENT_WIDGET = {
    createState,
    syncTarget,
    isValid,
    buildPayload,
    renderHtml,
    bindAndRefresh
  };
})(window);
