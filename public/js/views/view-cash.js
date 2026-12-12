(function attachCashView(global) {
  'use strict';

  let activeTab = 'turno';

  function formatMoney(v) {
    return `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  async function openShiftXrayModal(shiftId) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    try {
      const rx = await global.CTI_API.get(`/api/cash/shift/${shiftId}`);
      const s = rx.sessao;
      const c = rx.colunas;
      ModalManager.open({
        size: 'lg',
        title: `Raio-X Turno #${s.id} (${s.status})`,
        subtitle: `Operador: ${s.operador_nome} | Aberto: ${s.aberto_em}${s.fechado_em ? ` | Fechado: ${s.fechado_em}` : ''}`,
        bodyHtml: `
          <div class="money-path-grid">
            <div class="card card-pad">
              <span class="eyebrow">Gaveta Especie</span>
              <strong class="kpi-value mono">${formatMoney(c.gaveta_especie.saldo_esperado)}</strong>
              <p class="form-hint">Contado: ${s.contagem_cega_especie !== null ? formatMoney(s.contagem_cega_especie) : '-'} | Quebra: ${formatMoney(s.quebra_sobra_valor)}</p>
            </div>
            <div class="card card-pad">
              <span class="eyebrow">PIX App</span>
              <strong class="kpi-value mono">${formatMoney(c.pix_app.entradas_bruto)}</strong>
              <p class="form-hint">Saidas PIX: ${formatMoney(c.pix_app.saidas_pix)}</p>
            </div>
            <div class="card card-pad">
              <span class="eyebrow">Maquininha Liquido</span>
              <strong class="kpi-value mono">${formatMoney(c.maquininha_cartao.liquido_total)}</strong>
              <p class="form-hint">Bruto: ${formatMoney(c.maquininha_cartao.bruto_total)} | Taxas: ${formatMoney(c.maquininha_cartao.taxas_total)}</p>
            </div>
          </div>
          ${s.observacoes ? `<p class="form-hint">Observacoes: ${escapeHtml(s.observacoes)}</p>` : ''}
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Hora</th><th>Tipo</th><th>Meio</th><th>Descricao</th><th>Valor</th></tr></thead>
              <tbody>
                ${(rx.lancamentos || []).map((l) => `
                  <tr>
                    <td class="mono">${escapeHtml(String(l.criado_em || '').slice(11, 16))}</td>
                    <td><span class="badge">${escapeHtml(l.tipo_movimento)}</span></td>
                    <td class="mono">${escapeHtml(l.meio_pagamento)}</td>
                    <td>${escapeHtml(l.descricao)}</td>
                    <td class="mono">${formatMoney(l.valor_bruto)}</td>
                  </tr>
                `).join('') || '<tr><td colspan="5" class="form-hint">Nenhum lancamento neste turno.</td></tr>'}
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

    container.innerHTML = `<div class="card card-pad"><p class="form-hint">Carregando Caixa em 3 Colunas...</p></div>`;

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
        <div class="module-header">
          <div>
            <p class="eyebrow">Fluxo do Turno - Caminho do Dinheiro</p>
            <h1 class="module-title">Caixa em 3 Colunas & PDV</h1>
            <p class="module-subtitle">
              <span class="led ${dash.aberto ? 'led-green' : 'led-amber'}" style="display:inline-block; vertical-align:middle; margin-right:6px;"></span>
              ${dash.aberto ? `Turno #${dash.sessao.id} Aberto` : 'Caixa Fechado'}
              | Pendencias em aberto: <strong class="mono">${dash.pendencias_resumo.count}</strong> (<span class="mono">${formatMoney(dash.pendencias_resumo.total_saldo)}</span>)
            </p>
          </div>
          <div class="module-actions">
            <button type="button" class="btn btn-accent" id="btn-cash-pdv">
              <span class="icon">${icon('bolt')}</span><span>PDV / Baixa Rapida</span><span class="kbd">Ctrl+Y</span>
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
              <span class="eyebrow">Coluna 1 - Gaveta Especie</span>
              <span class="badge ${dash.aberto ? 'badge-ok' : ''}">${dash.aberto ? 'Ativa' : 'Fechada'}</span>
            </div>
            <strong class="money-col-total mono">${formatMoney(cols.gaveta_especie.saldo_esperado)}</strong>
            <div class="money-col-rows">
              <div class="money-col-row"><span>Fundo Inicial</span><span class="mono">${formatMoney(cols.gaveta_especie.saldo_inicial)}</span></div>
              <div class="money-col-row"><span>Entradas (+)</span><span class="mono">${formatMoney(cols.gaveta_especie.entradas)}</span></div>
              <div class="money-col-row"><span>Saidas / Sangrias (-)</span><span class="mono">${formatMoney(cols.gaveta_especie.saidas)}</span></div>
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
              <div class="money-col-row"><span>Pagamentos / Comissoes PIX</span><span class="mono">${formatMoney(cols.pix_app.saidas_pix)}</span></div>
              <div class="money-col-row"><span>Pendentes Conferencia</span><span class="mono">${cols.pix_app.pendentes_count}</span></div>
            </div>
          </article>

          <article class="card money-col">
            <div class="money-col-head">
              <span class="eyebrow">Coluna 3 - Maquininha Cartao</span>
              <span class="badge mono">${cols.maquininha_cartao.pendentes_count} pend.</span>
            </div>
            <strong class="money-col-total mono">${formatMoney(cols.maquininha_cartao.liquido_total)}</strong>
            <div class="money-col-rows">
              <div class="money-col-row"><span>Debito / Credito Bruto</span><span class="mono">${formatMoney(cols.maquininha_cartao.bruto_total)}</span></div>
              <div class="money-col-row"><span>Taxas Descontadas (-)</span><span class="mono">${formatMoney(cols.maquininha_cartao.taxas_total)}</span></div>
              <div class="money-col-row"><span>Liquido Estimado</span><span class="mono">${formatMoney(cols.maquininha_cartao.liquido_total)}</span></div>
            </div>
          </article>
        </section>

        <section class="kpi-grid">
          <article class="card kpi-card"><span class="eyebrow">Receita Bruta Turno</span><strong class="kpi-value mono">${formatMoney(kpis.receita_bruta_turno)}</strong></article>
          <article class="card kpi-card"><span class="eyebrow">Receita Liquida</span><strong class="kpi-value mono">${formatMoney(kpis.receita_liquida_turno)}</strong></article>
          <article class="card kpi-card"><span class="eyebrow">Pessoas Atendidas (P.A)</span><strong class="kpi-value mono">${kpis.pessoas_atendidas_pa}</strong></article>
          <article class="card kpi-card"><span class="eyebrow">Ticket Medio (TMD)</span><strong class="kpi-value mono">${formatMoney(kpis.ticket_medio_tmd)}</strong></article>
        </section>

        <div class="module-tabs">
          <button type="button" class="module-tab-btn ${activeTab === 'turno' ? 'active' : ''}" data-cash-tab="turno">Lancamentos do Turno (${lancs.length})</button>
          <button type="button" class="module-tab-btn ${activeTab === 'historico' ? 'active' : ''}" data-cash-tab="historico">Turnos Anteriores (${shifts.length})</button>
        </div>

        ${activeTab === 'turno' ? `
          <section class="card">
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Hora</th><th>Tipo</th><th>Meio</th><th>Descricao</th><th>Bruto</th><th>Liquido</th><th>Acoes</th></tr></thead>
                <tbody>
                  ${lancs.map((l) => `
                    <tr>
                      <td class="mono">${escapeHtml(String(l.criado_em || '').slice(11, 16))}</td>
                      <td><span class="badge ${l.tipo_movimento === 'ESTORNO' ? 'badge-danger' : ''}">${escapeHtml(l.tipo_movimento)}</span></td>
                      <td class="mono">${escapeHtml(l.meio_pagamento)}</td>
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
                  `).join('') || '<tr><td colspan="7" class="form-hint">Nenhum lancamento neste turno ainda.</td></tr>'}
                </tbody>
              </table>
            </div>
            <div class="list-cards-mobile card-pad">
              ${lancs.map((l) => `
                <article class="card list-card">
                  <div class="list-card-top">
                    <span class="badge">${escapeHtml(l.tipo_movimento)}</span>
                    <strong class="mono">${formatMoney(l.valor_bruto)}</strong>
                  </div>
                  <p>${escapeHtml(l.descricao)}</p>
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
              `).join('')}
            </div>
          </section>
        ` : `
          <section class="card">
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Turno</th><th>Operador</th><th>Status</th><th>Especie Contada</th><th>PIX</th><th>Cartao Liq.</th><th>Quebra/Sobra</th><th>Acao</th></tr></thead>
                <tbody>
                  ${shifts.map((s) => `
                    <tr>
                      <td class="mono">#${s.id}<div class="form-hint">${escapeHtml(String(s.aberto_em || '').slice(0, 16))}</div></td>
                      <td>${escapeHtml(s.operador_nome)}</td>
                      <td><span class="badge ${s.status === 'ABERTO' ? 'badge-ok' : ''}">${escapeHtml(s.status)}</span></td>
                      <td class="mono">${s.contagem_cega_especie !== null ? formatMoney(s.contagem_cega_especie) : '-'}</td>
                      <td class="mono">${formatMoney(s.entradas_pix)}</td>
                      <td class="mono">${formatMoney(s.entradas_cartao_liquido)}</td>
                      <td class="mono">${formatMoney(s.quebra_sobra_valor)}</td>
                      <td><button type="button" class="btn btn-sm" data-xray-id="${s.id}">Raio-X</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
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
          try {
            await global.CTI_API.post(`/api/cash/reconcile/${b.getAttribute('data-reconcile-id')}`, {});
            reload();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });
      }
      for (const b of container.querySelectorAll('[data-estorno-id]')) {
        b.addEventListener('click', async () => {
          const just = await ActionDialog.prompt({
            title: `Estornar Lancamento #${b.getAttribute('data-estorno-id')}`,
            subtitle: 'Gera lancamento compensatorio imutavel e reabre saldo de OS se aplicavel',
            label: 'Justificativa do estorno (min. 3 caracteres)',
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
