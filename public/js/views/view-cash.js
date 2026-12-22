(function attachCashView(global) {
  'use strict';

  let activeTab = 'turno';
  let lastDash = null;
  let lastHistory = null;

  const MOV_LABELS = {
    ENTRADA_OS: 'Entrada OS',
    VENDA_PDV: 'Venda PDV',
    SUPRIMENTO: 'Suprimento',
    SANGRIA: 'Sangria',
    ESTORNO: 'Estorno',
    DESPESA_FIXA: 'Despesa Fixa',
    COMISSAO_PARCEIRO: 'Comissão Parceiro'
  };

  const PAY_LABELS = {
    ESPECIE: 'Espécie',
    PIX: 'PIX',
    CARTAO_DEBITO: 'Débito',
    CARTAO_CREDITO: 'Crédito',
    CORTESIA: 'Cortesia'
  };

  const SHIFT_STATUS_LABELS = { ABERTO: 'Aberto', FECHADO: 'Fechado' };

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function formatDateTimeBr(iso) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateTimeBr(iso) : (iso || '-');
  }

  async function openShiftXrayModal(shiftId) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    try {
      const rx = await global.CTI_API.get(`/api/cash/shift/${shiftId}`);
      const s = rx.sessao;
      const c = rx.colunas;
      ModalManager.open({
        size: 'lg',
        title: `Raio-X Turno #${s.id} (${SHIFT_STATUS_LABELS[s.status] || s.status})`,
        subtitle: `Operador: ${s.operador_nome} | Aberto: ${formatDateTimeBr(s.aberto_em)}${s.fechado_em ? ` | Fechado: ${formatDateTimeBr(s.fechado_em)}` : ''}`,
        bodyHtml: `
          <div class="money-path-grid">
            <div class="card card-pad">
              <span class="eyebrow">Gaveta Espécie</span>
              <strong class="kpi-value mono">${formatMoney(c.gaveta_especie.saldo_esperado)}</strong>
              <p class="form-hint">Contado: ${s.contagem_cega_especie !== null ? formatMoney(s.contagem_cega_especie) : '-'} | Quebra: ${formatMoney(s.quebra_sobra_valor)}</p>
            </div>
            <div class="card card-pad">
              <span class="eyebrow">PIX App</span>
              <strong class="kpi-value mono">${formatMoney(c.pix_app.entradas_bruto)}</strong>
              <p class="form-hint">Saídas PIX: ${formatMoney(c.pix_app.saidas_pix)}</p>
            </div>
            <div class="card card-pad">
              <span class="eyebrow">Maquininha Líquido</span>
              <strong class="kpi-value mono">${formatMoney(c.maquininha_cartao.liquido_total)}</strong>
              <p class="form-hint">Bruto: ${formatMoney(c.maquininha_cartao.bruto_total)} | Taxas: ${formatMoney(c.maquininha_cartao.taxas_total)}</p>
            </div>
          </div>
          ${s.observacoes ? `<p class="form-hint">Observações: ${escapeHtml(s.observacoes)}</p>` : ''}
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Hora</th><th>Tipo</th><th>Meio</th><th>Descrição</th><th>Valor</th></tr></thead>
              <tbody>
                ${(rx.lancamentos || []).map((l) => `
                  <tr>
                    <td class="mono">${escapeHtml(String(l.criado_em || '').slice(11, 16))}</td>
                    <td><span class="badge">${escapeHtml(MOV_LABELS[l.tipo_movimento] || l.tipo_movimento)}</span></td>
                    <td class="mono">${escapeHtml(PAY_LABELS[l.meio_pagamento] || l.meio_pagamento)}</td>
                    <td>${escapeHtml(l.descricao)}</td>
                    <td class="mono">${formatMoney(l.valor_bruto)}</td>
                  </tr>
                `).join('') || '<tr><td colspan="5" class="form-hint">Nenhum lançamento neste turno.</td></tr>'}
              </tbody>
            </table>
          </div>
        `,
        footerHtml: `<button type="button" class="btn" data-rx-close>Fechar</button>`,
        onMount: (win, ctrl) => win.querySelector('[data-rx-close]').addEventListener('click', () => ctrl.close())
      });
    } catch (err) {
      Toast.show(err.message, 'danger');
    }
  }

  function buildCashHtml(dash, shifts, isGestao) {
    const { icon } = global.CTI_ICONS;
    const { escapeHtml } = global.CTI_UI;
    const cols = dash.colunas;
    const kpis = dash.kpis;
    const lancs = dash.lancamentos || [];
    const shiftCount = Array.isArray(shifts) ? shifts.length : 0;

    return `
      <div id="cash-root-marker" class="module-toolbar">
        <div class="module-toolbar-meta">
          <span class="badge ${dash.aberto ? 'badge-ok' : 'badge-warn'}">
            <span class="led ${dash.aberto ? 'led-green' : 'led-amber'}"></span>
            <span>${dash.aberto ? `Turno #${dash.sessao.id} Aberto` : 'Caixa Fechado'}</span>
          </span>
          <span>Pendências em aberto: <strong class="mono">${dash.pendencias_resumo.count}</strong> (<span class="mono">${formatMoney(dash.pendencias_resumo.total_saldo)}</span>)</span>
        </div>
        <div class="module-actions">
          <button type="button" class="btn btn-accent" id="btn-cash-pdv">
            <span class="icon">${icon('bolt')}</span><span>PDV / Baixa Rápida</span><span class="kbd">Ctrl+Y</span>
          </button>
          ${dash.aberto ? `
            <button type="button" class="btn" id="btn-cash-suprimento">+ Suprimento</button>
            <button type="button" class="btn" id="btn-cash-sangria">- Sangria</button>
            <button type="button" class="btn btn-danger" id="btn-cash-close">Fechamento Cego</button>
          ` : `
            <button type="button" class="btn btn-accent" id="btn-cash-open">Abrir Caixa</button>
          `}
        </div>
      </div>

      <section class="card cash-unified-card">
        <div class="cash-unified-head">
          <div style="display:flex; align-items:baseline; gap:12px; flex-wrap:wrap;">
            <span class="eyebrow">Resumo do Turno (Líquido)</span>
            <strong class="cash-unified-total-val mono">${formatMoney(kpis.receita_liquida_turno)}</strong>
          </div>
          <div class="module-actions" style="gap:6px; flex-wrap:wrap;">
            <span class="badge mono">Bruto ${formatMoney(kpis.receita_bruta_turno)}</span>
            <span class="badge mono">${kpis.pessoas_atendidas_pa} atend.</span>
            <span class="badge mono">Méd. ${formatMoney(kpis.ticket_medio_tmd)}</span>
          </div>
        </div>
        <div class="cash-unified-grid">
          <div class="cash-unified-cell">
            <span class="eyebrow">Espécie (Gaveta)</span>
            <strong class="cash-unified-cell-val mono">${formatMoney(cols.gaveta_especie.saldo_esperado)}</strong>
            <span class="cash-unified-sub mono">Fundo ${formatMoney(cols.gaveta_especie.saldo_inicial)} · +${formatMoney(cols.gaveta_especie.entradas)} · -${formatMoney(cols.gaveta_especie.saidas)}</span>
          </div>
          <div class="cash-unified-cell">
            <span class="eyebrow">PIX</span>
            <strong class="cash-unified-cell-val mono">${formatMoney(cols.pix_app.entradas_bruto)}</strong>
            <span class="cash-unified-sub mono">Saídas ${formatMoney(cols.pix_app.saidas_pix)}${cols.pix_app.pendentes_count > 0 ? ` · ${cols.pix_app.pendentes_count} s/ conf.` : ''}</span>
          </div>
          <div class="cash-unified-cell">
            <span class="eyebrow">Maquininha (Líquido)</span>
            <strong class="cash-unified-cell-val mono">${formatMoney(cols.maquininha_cartao.liquido_total)}</strong>
            <span class="cash-unified-sub mono">Bruto ${formatMoney(cols.maquininha_cartao.bruto_total)} · Taxas -${formatMoney(cols.maquininha_cartao.taxas_total)}</span>
            ${(() => {
              const bk = cols.maquininha_cartao.breakdown || {};
              const parts = [];
              if (bk.debito?.bruto > 0) parts.push(`Déb ${formatMoney(bk.debito.bruto)} (-${formatMoney(bk.debito.taxas)})`);
              if (bk.credito_1x?.bruto > 0) parts.push(`1x ${formatMoney(bk.credito_1x.bruto)} (-${formatMoney(bk.credito_1x.taxas)})`);
              if (bk.credito_2a5?.bruto > 0) parts.push(`2-5x ${formatMoney(bk.credito_2a5.bruto)} (-${formatMoney(bk.credito_2a5.taxas)})`);
              if (bk.credito_6mais?.bruto > 0) parts.push(`6x+ ${formatMoney(bk.credito_6mais.bruto)} (-${formatMoney(bk.credito_6mais.taxas)})`);
              if (cols.pix_app?.taxas_pix > 0) parts.push(`PIX tx -${formatMoney(cols.pix_app.taxas_pix)}`);
              return parts.length ? `<span class="cash-unified-sub mono">${parts.join(' · ')}</span>` : '';
            })()}
          </div>
        </div>
      </section>

      <div class="module-tabs">
        <button type="button" class="module-tab-btn ${activeTab === 'turno' ? 'active' : ''}" data-cash-tab="turno">Lançamentos do Turno (${lancs.length})</button>
        <button type="button" class="module-tab-btn ${activeTab === 'historico' ? 'active' : ''}" data-cash-tab="historico">Turnos Anteriores${Array.isArray(shifts) ? ` (${shiftCount})` : ''}</button>
      </div>

      ${activeTab === 'turno' ? `
        <section class="card">
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Hora</th><th>Tipo</th><th>Meio</th><th>Descrição</th><th>Bruto</th><th>Líquido</th><th>Ações</th></tr></thead>
              <tbody>
                ${lancs.map((l) => `
                  <tr>
                    <td class="mono">${escapeHtml(String(l.criado_em || '').slice(11, 16))}</td>
                    <td><span class="badge ${l.tipo_movimento === 'ESTORNO' ? 'badge-danger' : ''}">${escapeHtml(MOV_LABELS[l.tipo_movimento] || l.tipo_movimento)}</span></td>
                    <td class="mono">${escapeHtml(PAY_LABELS[l.meio_pagamento] || l.meio_pagamento)}${Number(l.parcelas || 1) > 1 ? ` <span class="form-hint">${l.parcelas}x</span>` : ''}</td>
                    <td>${escapeHtml(l.descricao)}${l.estornado ? ' <span class="badge badge-warn">Estornado</span>' : ''}</td>
                    <td class="mono">${formatMoney(l.valor_bruto)}</td>
                    <td class="mono">${formatMoney(l.valor_liquido)}</td>
                    <td>
                      <div class="module-actions">
                        ${['PIX', 'CARTAO_DEBITO', 'CARTAO_CREDITO'].includes(l.meio_pagamento) && l.tipo_movimento !== 'ESTORNO' ? `
                          <button type="button" class="btn btn-sm btn-ghost ${l.conciliado ? 'is-muted' : ''}" data-reconcile-id="${l.id}" title="Marcar conferência opcional">
                            ${l.conciliado ? 'Conferido' : 'Conf.'}
                          </button>
                        ` : ''}
                        ${l.tipo_movimento !== 'ESTORNO' && !l.estornado && isGestao ? `
                          <button type="button" class="btn btn-sm btn-danger" data-estorno-id="${l.id}">Estornar</button>
                        ` : ''}
                      </div>
                    </td>
                  </tr>
                `).join('') || '<tr><td colspan="7" class="form-hint">Nenhum lançamento neste turno ainda.</td></tr>'}
              </tbody>
            </table>
          </div>
          <div class="list-cards-mobile card-pad">
            ${lancs.map((l) => `
              <article class="card list-card">
                <div class="list-card-top">
                  <span class="badge ${l.tipo_movimento === 'ESTORNO' ? 'badge-danger' : ''}">${escapeHtml(MOV_LABELS[l.tipo_movimento] || l.tipo_movimento)} (${escapeHtml(PAY_LABELS[l.meio_pagamento] || l.meio_pagamento)})</span>
                  <strong class="mono">${formatMoney(l.valor_bruto)}</strong>
                </div>
                <p>${escapeHtml(l.descricao)}${l.estornado ? ' <span class="badge badge-warn">Estornado</span>' : ''}</p>
                <div class="list-card-actions">
                  ${['PIX', 'CARTAO_DEBITO', 'CARTAO_CREDITO'].includes(l.meio_pagamento) && l.tipo_movimento !== 'ESTORNO' ? `
                    <button type="button" class="btn btn-sm ${l.conciliado ? 'btn-accent' : ''}" data-reconcile-id="${l.id}">
                      ${l.conciliado ? 'Conferido' : 'Conferir'}
                    </button>
                  ` : ''}
                  ${l.tipo_movimento !== 'ESTORNO' && !l.estornado && isGestao ? `
                    <button type="button" class="btn btn-sm btn-danger" data-estorno-id="${l.id}">Estornar</button>
                  ` : ''}
                </div>
              </article>
            `).join('') || '<div class="empty-state"><span>Nenhum lançamento neste turno ainda.</span></div>'}
          </div>
        </section>
      ` : `
        <section class="card">
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Turno</th><th>Operador</th><th>Status</th><th>Espécie Contada</th><th>PIX</th><th>Cartão Líq.</th><th>Quebra/Sobra</th><th>Ação</th></tr></thead>
              <tbody>
                ${(shifts || []).map((s) => {
                  const qVal = Number(s.quebra_sobra_valor || 0);
                  const qCls = qVal < -0.009 ? 'bi-delta-neg' : (qVal > 0.009 ? 'bi-delta-pos' : '');
                  return `
                    <tr>
                      <td class="mono">#${s.id}<div class="form-hint">${escapeHtml(formatDateTimeBr(s.aberto_em))}</div></td>
                      <td>${escapeHtml(s.operador_nome)}</td>
                      <td><span class="badge ${s.status === 'ABERTO' ? 'badge-ok' : ''}">${escapeHtml(SHIFT_STATUS_LABELS[s.status] || s.status)}</span></td>
                      <td class="mono">${s.contagem_cega_especie !== null ? formatMoney(s.contagem_cega_especie) : '-'}</td>
                      <td class="mono">${formatMoney(s.entradas_pix)}</td>
                      <td class="mono">${formatMoney(s.entradas_cartao_liquido)}</td>
                      <td class="mono ${qCls}">${formatMoney(qVal)}</td>
                      <td><button type="button" class="btn btn-sm" data-xray-id="${s.id}">Raio-X</button></td>
                    </tr>
                  `;
                }).join('') || `<tr><td colspan="8" class="form-hint">${shifts === null ? 'Carregando turnos anteriores...' : 'Nenhum turno encerrado ainda.'}</td></tr>`}
              </tbody>
            </table>
          </div>
          <div class="list-cards-mobile card-pad">
            ${(shifts || []).map((s) => {
              const qVal = Number(s.quebra_sobra_valor || 0);
              const qCls = qVal < -0.009 ? 'bi-delta-neg' : (qVal > 0.009 ? 'bi-delta-pos' : '');
              return `
                <article class="card list-card">
                  <div class="list-card-top">
                    <strong class="mono">Turno #${s.id}</strong>
                    <span class="badge ${s.status === 'ABERTO' ? 'badge-ok' : ''}">${escapeHtml(SHIFT_STATUS_LABELS[s.status] || s.status)}</span>
                  </div>
                  <p class="form-hint">${escapeHtml(s.operador_nome)} | ${escapeHtml(formatDateTimeBr(s.aberto_em))}</p>
                  <div class="list-card-top">
                    <span class="mono">PIX: ${formatMoney(s.entradas_pix)}</span>
                    <span class="mono ${qCls}">Quebra: ${formatMoney(qVal)}</span>
                  </div>
                  <div class="list-card-actions">
                    <button type="button" class="btn btn-sm" data-xray-id="${s.id}">Raio-X do Turno</button>
                  </div>
                </article>
              `;
            }).join('') || `<div class="empty-state"><span>${shifts === null ? 'Carregando turnos anteriores...' : 'Nenhum turno registrado ainda.'}</span></div>`}
          </div>
        </section>
      `}
    `;
  }

  function bindCashEvents(cashRoot, getCtx) {
    if (cashRoot.dataset.cashBound === '1') return;
    cashRoot.dataset.cashBound = '1';
    const { ActionDialog, Toast } = global.CTI_UI;

    cashRoot.addEventListener('click', async (ev) => {
      const { reload, paintLocal, isGestao } = getCtx();
      if (ev.target.closest('#btn-cash-pdv')) { global.CTI_MODAL_PDV.open({ tab: 'pendencias', onCompleted: reload }); return; }
      if (ev.target.closest('#btn-cash-open')) { global.CTI_MODAL_CASH.openOpenShiftModal(reload); return; }
      if (ev.target.closest('#btn-cash-suprimento')) { global.CTI_MODAL_CASH.openMovementModal('SUPRIMENTO', reload); return; }
      if (ev.target.closest('#btn-cash-sangria')) { global.CTI_MODAL_CASH.openMovementModal('SANGRIA', reload); return; }
      if (ev.target.closest('#btn-cash-close')) { global.CTI_MODAL_CASH.openBlindCloseModal(() => { lastHistory = null; reload(); }); return; }

      const tabBtn = ev.target.closest('[data-cash-tab]');
      if (tabBtn) {
        activeTab = tabBtn.getAttribute('data-cash-tab');
        paintLocal();
        if (activeTab === 'historico' && lastHistory === null) {
          try {
            const hist = await global.CTI_API.get('/api/cash/history?limit=20');
            lastHistory = hist.shifts || [];
            paintLocal();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        }
        return;
      }

      const recBtn = ev.target.closest('[data-reconcile-id]');
      if (recBtn) {
        const id = Number(recBtn.getAttribute('data-reconcile-id'));
        const item = (lastDash?.lancamentos || []).find((x) => Number(x.id) === id);
        if (item) {
          const prev = item.conciliado;
          item.conciliado = prev ? 0 : 1;
          paintLocal();
          try {
            await global.CTI_API.post(`/api/cash/reconcile/${id}`, {});
          } catch (err) {
            item.conciliado = prev;
            paintLocal();
            Toast.show(err.message, 'danger');
          }
        }
        return;
      }

      const estBtn = ev.target.closest('[data-estorno-id]');
      if (estBtn && isGestao) {
        const id = estBtn.getAttribute('data-estorno-id');
        const just = await ActionDialog.prompt({
          title: `Estornar Lançamento #${id}`,
          subtitle: 'Gera lançamento compensatório imutável e reabre saldo de OS se aplicável',
          label: 'Justificativa do estorno (mín. 3 caracteres)',
          minLength: 3,
          confirmLabel: 'Confirmar Estorno'
        });
        if (!just) return;
        try {
          await global.CTI_API.post(`/api/cash/estorno/${id}`, { justificativa: just });
          Toast.show('Estorno registrado no ledger.', 'ok');
          reload();
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
        return;
      }

      const xrayBtn = ev.target.closest('[data-xray-id]');
      if (xrayBtn) openShiftXrayModal(Number(xrayBtn.getAttribute('data-xray-id')));
    });
  }

  async function renderCashView(container, ctx) {
    const { escapeHtml } = global.CTI_UI;
    const { state } = global.CTI_STATE;
    const isGestao = state.operator?.perfil === 'GESTAO' || state.gestaoElevated;

    if (!ctx.silent && !container.querySelector('#cash-root')) {
      container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando Caixa em 3 Colunas...');
    }

    try {
      const needHist = activeTab === 'historico';
      const [dash, hist] = await Promise.all([
        global.CTI_API.get('/api/cash/dashboard'),
        needHist ? global.CTI_API.get('/api/cash/history?limit=20') : Promise.resolve(null)
      ]);
      lastDash = dash;
      if (hist) lastHistory = hist.shifts || [];

      let cashRoot = container.querySelector('#cash-root');
      if (!cashRoot) {
        container.innerHTML = '<div id="cash-root" class="auth-form" style="gap:16px;"></div>';
        cashRoot = container.querySelector('#cash-root');
      }

      const paintLocal = () => {
        if (!lastDash) return;
        const html = buildCashHtml(lastDash, lastHistory, isGestao);
        if (global.CTI_DOM) global.CTI_DOM.morphHtml(cashRoot, html, { scrollContainer: global });
        else cashRoot.innerHTML = html;
      };
      cashRoot._cashCtx = {
        reload: () => renderCashView(container, { ...ctx, silent: true }),
        paintLocal,
        isGestao
      };
      bindCashEvents(cashRoot, () => cashRoot._cashCtx);
      paintLocal();
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  global.CTI_VIEW_CASH = { renderCashView };
})(window);
