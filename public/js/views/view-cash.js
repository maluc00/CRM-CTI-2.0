(function attachCashView(global) {
  'use strict';

  let activeTab = 'turno';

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

  async function renderCashView(container, ctx) {
    const { icon } = global.CTI_ICONS;
    const { escapeHtml, ActionDialog, Toast } = global.CTI_UI;
    const { state } = global.CTI_STATE;
    const isGestao = state.operator?.perfil === 'GESTAO' || state.gestaoElevated;

    if (!ctx.silent || !container.querySelector('#cash-root-marker')) {
      container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando Caixa em 3 Colunas...');
    }

    try {
      const [dash, hist] = await Promise.all([
        global.CTI_API.get('/api/cash/dashboard'),
        global.CTI_API.get('/api/cash/history?limit=20')
      ]);

      const cols = dash.colunas;
      const kpis = dash.kpis;
      const lancs = dash.lancamentos || [];
      const shifts = hist.shifts || [];

      container.innerHTML = `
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

        <section class="money-path-grid">
          <article class="card money-col">
            <div class="money-col-head">
              <span class="eyebrow">Coluna 1 - Gaveta Espécie</span>
              <span class="badge ${dash.aberto ? 'badge-ok' : ''}">${dash.aberto ? 'Ativa' : 'Fechada'}</span>
            </div>
            <strong class="money-col-total mono">${formatMoney(cols.gaveta_especie.saldo_esperado)}</strong>
            <div class="money-col-rows">
              <div class="money-col-row"><span>Fundo Inicial</span><span class="mono">${formatMoney(cols.gaveta_especie.saldo_inicial)}</span></div>
              <div class="money-col-row"><span>Entradas (+)</span><span class="mono">${formatMoney(cols.gaveta_especie.entradas)}</span></div>
              <div class="money-col-row"><span>Saídas / Sangrias (-)</span><span class="mono">${formatMoney(cols.gaveta_especie.saidas)}</span></div>
            </div>
          </article>

          <article class="card money-col">
            <div class="money-col-head">
              <span class="eyebrow">Coluna 2 - PIX App Banco</span>
              <span class="badge ${cols.pix_app.pendentes_count === 0 ? 'badge-ok' : 'badge-warn'} mono">
                ${cols.pix_app.conciliados_count}/${cols.pix_app.total_lancamentos} conc.
              </span>
            </div>
            <strong class="money-col-total mono">${formatMoney(cols.pix_app.entradas_bruto)}</strong>
            <div class="money-col-rows">
              <div class="money-col-row"><span>Recebimentos PIX</span><span class="mono">${formatMoney(cols.pix_app.entradas_bruto)}</span></div>
              <div class="money-col-row"><span>Pagamentos / Comissões PIX</span><span class="mono">${formatMoney(cols.pix_app.saidas_pix)}</span></div>
              <div class="money-col-row"><span>Pendentes Conferência</span><span class="mono">${cols.pix_app.pendentes_count}</span></div>
            </div>
          </article>

          <article class="card money-col">
            <div class="money-col-head">
              <span class="eyebrow">Coluna 3 - Maquininha Cartão</span>
              <span class="badge mono">${cols.maquininha_cartao.pendentes_count} pend.</span>
            </div>
            <strong class="money-col-total mono">${formatMoney(cols.maquininha_cartao.liquido_total)}</strong>
            <div class="money-col-rows">
              <div class="money-col-row"><span>Débito / Crédito Bruto</span><span class="mono">${formatMoney(cols.maquininha_cartao.bruto_total)}</span></div>
              <div class="money-col-row"><span>Taxas Descontadas (-)</span><span class="mono">${formatMoney(cols.maquininha_cartao.taxas_total)}</span></div>
              <div class="money-col-row"><span>Líquido Estimado</span><span class="mono">${formatMoney(cols.maquininha_cartao.liquido_total)}</span></div>
            </div>
          </article>
        </section>

        <section class="kpi-grid">
          <article class="card kpi-card"><span class="eyebrow">Receita Bruta Turno</span><strong class="kpi-value mono">${formatMoney(kpis.receita_bruta_turno)}</strong></article>
          <article class="card kpi-card"><span class="eyebrow">Receita Líquida</span><strong class="kpi-value mono">${formatMoney(kpis.receita_liquida_turno)}</strong></article>
          <article class="card kpi-card"><span class="eyebrow">Pessoas Atendidas (P.A)</span><strong class="kpi-value mono">${kpis.pessoas_atendidas_pa}</strong></article>
          <article class="card kpi-card"><span class="eyebrow">Ticket Médio (TMD)</span><strong class="kpi-value mono">${formatMoney(kpis.ticket_medio_tmd)}</strong></article>
        </section>

        <div class="module-tabs">
          <button type="button" class="module-tab-btn ${activeTab === 'turno' ? 'active' : ''}" data-cash-tab="turno">Lançamentos do Turno (${lancs.length})</button>
          <button type="button" class="module-tab-btn ${activeTab === 'historico' ? 'active' : ''}" data-cash-tab="historico">Turnos Anteriores (${shifts.length})</button>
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
                      <td class="mono">${escapeHtml(PAY_LABELS[l.meio_pagamento] || l.meio_pagamento)}</td>
                      <td>${escapeHtml(l.descricao)}${l.estornado ? ' <span class="badge badge-warn">Estornado</span>' : ''}</td>
                      <td class="mono">${formatMoney(l.valor_bruto)}</td>
                      <td class="mono">${formatMoney(l.valor_liquido)}</td>
                      <td>
                        <div class="module-actions">
                          ${['PIX', 'CARTAO_DEBITO', 'CARTAO_CREDITO'].includes(l.meio_pagamento) && l.tipo_movimento !== 'ESTORNO' ? `
                            <button type="button" class="btn btn-sm ${l.conciliado ? 'btn-accent' : ''}" data-reconcile-id="${l.id}">
                              ${l.conciliado ? 'Conferido' : 'Conferir'}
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
                      ${shifts.map((s) => {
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
                      }).join('') || '<tr><td colspan="8" class="form-hint">Nenhum turno encerrado ainda.</td></tr>'}
                    </tbody>
                  </table>
                </div>
                <div class="list-cards-mobile card-pad">
                  ${shifts.map((s) => {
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
                  }).join('') || '<div class="empty-state"><span>Nenhum turno registrado ainda.</span></div>'}
                </div>
              </section>
            `}
      `;

      const reload = () => renderCashView(container, ctx);
      container.querySelector('#btn-cash-pdv').addEventListener('click', () => {
        global.CTI_MODAL_PDV.open({ tab: 'pendencias', onCompleted: reload });
      });
      container.querySelector('#btn-cash-open')?.addEventListener('click', () => global.CTI_MODAL_CASH.openOpenShiftModal(reload));
      container.querySelector('#btn-cash-suprimento')?.addEventListener('click', () => global.CTI_MODAL_CASH.openMovementModal('SUPRIMENTO', reload));
      container.querySelector('#btn-cash-sangria')?.addEventListener('click', () => global.CTI_MODAL_CASH.openMovementModal('SANGRIA', reload));
      container.querySelector('#btn-cash-close')?.addEventListener('click', () => global.CTI_MODAL_CASH.openBlindCloseModal(reload));

      for (const b of container.querySelectorAll('[data-cash-tab]')) {
        b.addEventListener('click', () => { activeTab = b.getAttribute('data-cash-tab'); reload(); });
      }
      for (const b of container.querySelectorAll('[data-reconcile-id]')) {
        b.addEventListener('click', async () => {
          b.disabled = true;
          try {
            await global.CTI_API.post(`/api/cash/reconcile/${b.getAttribute('data-reconcile-id')}`, {});
            reload();
          } catch (err) {
            Toast.show(err.message, 'danger');
            b.disabled = false;
          }
        });
      }
      for (const b of container.querySelectorAll('[data-estorno-id]')) {
        b.addEventListener('click', async () => {
          const just = await ActionDialog.prompt({
            title: `Estornar Lançamento #${b.getAttribute('data-estorno-id')}`,
            subtitle: 'Gera lançamento compensatório imutável e reabre saldo de OS se aplicável',
            label: 'Justificativa do estorno (mín. 3 caracteres)',
            minLength: 3,
            confirmLabel: 'Confirmar Estorno'
          });
          if (!just) return;
          try {
            await global.CTI_API.post(`/api/cash/estorno/${b.getAttribute('data-estorno-id')}`, { justificativa: just });
            Toast.show('Estorno registrado no ledger.', 'ok');
            reload();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });
      }
      for (const b of container.querySelectorAll('[data-xray-id]')) {
        b.addEventListener('click', () => openShiftXrayModal(Number(b.getAttribute('data-xray-id'))));
      }
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  global.CTI_VIEW_CASH = { renderCashView };
})(window);
