(function attachBiWidgets(global) {
  'use strict';

  const MONTHS_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const RUPTURA_LABELS = { CRITICO: 'Crítico', ATENCAO: 'Atenção', SEGURO: 'Seguro' };

  function pMoney(v) {
    if (global.CTI_FMT) return global.CTI_FMT.parseMoney(v);
    const n = Number(String(v ?? '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function fmtMoneyIn(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatMoneyInput(v) : Number(v || 0).toFixed(2).replace('.', ',');
  }

  function formatDateBr(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateBr(v) : String(v || '-');
  }

  function maskPhone(v) {
    return global.CTI_FMT ? global.CTI_FMT.maskPhoneBr(v) : String(v || '-');
  }

  function fmtPct(v, decimals = 1) {
    return `${Number(v || 0).toFixed(decimals).replace('.', ',')}%`;
  }

  let priceSubTab = 'disp';
  let radarSubTab = 'churn';
  let opsLeftTab = 'sazonal';

  function renderDreAndProfitGoal(dash, filterQuery) {
    const { escapeHtml, Toast } = global.CTI_UI;
    const k = dash.kpis || {};
    const defaultTarget = Math.max(1000, Math.round(Number(k.lucro_liquido_real || 5000) * 1.25));
    const dreHtml = `
      <section class="card bi-card">
        <div class="list-card-top">
          <strong>Cascata DRE (Bruta ao Lucro Real)</strong>
          <span class="badge mono">${escapeHtml(dash.periodo.label)}</span>
        </div>
        ${global.CTI_DASH_SVG.renderDreWaterfallSvg(k)}
        <div class="dash-liq-summary" style="padding:8px 10px;">
          <div><span class="form-hint">Taxas</span><strong class="mono">${formatMoney(k.taxas_cartao)}</strong></div>
          <div><span class="form-hint">Insumos</span><strong class="mono">${formatMoney(k.custo_bom_total)}</strong></div>
          <div><span class="form-hint">Fixos+Com.</span><strong class="mono">${formatMoney(Number(k.despesas_fixas || 0) + Number(k.comissoes_pagas || 0))}</strong></div>
          <div><span class="form-hint">Retrabalho</span><strong class="mono">${formatMoney(k.custo_nao_qualidade)}</strong></div>
        </div>
      </section>
    `;
    const profitGoalHtml = `
      <section class="card bi-card">
        <div class="list-card-top">
          <div>
            <strong>Planejador de Meta de Lucro</strong>
            <p class="form-hint">Descubra quantas OS e qual faturamento precisa para bater seu lucro alvo.</p>
          </div>
        </div>
        <div class="module-actions">
          <input id="rev-profit-input" class="form-control mono" style="max-width:170px;" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" autocomplete="off" value="${fmtMoneyIn(defaultTarget)}" />
          <button type="button" class="btn btn-accent btn-sm" id="rev-profit-btn">Calcular Meta</button>
        </div>
        <div id="rev-profit-out" class="bi-card-scroll form-hint">Informe quanto deseja lucrar líquido e clique em Calcular Meta.</div>
      </section>
    `;
    const html = `${dreHtml}${profitGoalHtml}`;

    function bind(container) {
      const btn = container.querySelector('#rev-profit-btn');
      btn?.addEventListener('click', async () => {
        const out = container.querySelector('#rev-profit-out');
        const val = pMoney(container.querySelector('#rev-profit-input').value);
        if (val <= 0) {
          Toast.show('Informe uma meta de lucro maior que zero.', 'warning');
          return;
        }
        const origLabel = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Calculando...';
        try {
          const res = await global.CTI_API.post('/api/bi/simulate-profit-goal', { lucro_desejado: val, query: filterQuery });
          out.innerHTML = `
            <div class="card card-pad auth-form" style="gap:4px; background:var(--bg-subtle);">
              <strong>Para lucrar ${formatMoney(res.lucro_desejado)} (margem ${fmtPct(res.margem_contribuicao_pct)}):</strong>
              <span>Faturar <strong class="mono">${formatMoney(res.receita_necessaria)}</strong> (~<strong class="mono">${res.os_necessarias} OS</strong> | ${Number(res.os_por_dia_util || 0).toFixed(1).replace('.', ',')}/dia)</span>
              <span class="form-hint">Falta faturar: <strong class="mono">${formatMoney(res.gap_receita)}</strong> (ticket médio ${formatMoney(res.ticket_medio_referencia)}).</span>
            </div>
          `;
        } catch (err) {
          Toast.show(err.message, 'danger');
        } finally {
          btn.disabled = false;
          btn.textContent = origLabel;
        }
      });
    }

    return { html, dreHtml, profitGoalHtml, bind };
  }

  function renderDispersionAndWhatIf(dash, filterQuery) {
    const { escapeHtml, Toast } = global.CTI_UI;
    const dispRows = (dash.insights?.dispersao_precos || []).slice(0, 30);
    const abcRows = (dash.abc?.itens || []).slice(0, 40);

    const html = `
      <div class="bi-bento-2col">
        <section class="card bi-card">
          <div class="list-card-top">
            <strong>Laboratório de Cenários (Preços & Margem)</strong>
            <button type="button" class="btn btn-sm btn-accent" id="btn-whatif-run">Calcular Cenário</button>
          </div>
          <div class="bi-slider-grid">
            <label class="auth-form" style="gap:3px;">
              <span class="form-label">Reajuste Preço: <strong id="lbl-wi-preco" class="mono">0%</strong></span>
              <input id="wi-preco" type="range" min="-30" max="50" step="1" value="0" />
            </label>
            <label class="auth-form" style="gap:3px;">
              <span class="form-label">Custo Insumos: <strong id="lbl-wi-insumo" class="mono">0%</strong></span>
              <input id="wi-insumo" type="range" min="-30" max="60" step="1" value="0" />
            </label>
            <label class="auth-form" style="gap:3px;">
              <span class="form-label">Volume OS: <strong id="lbl-wi-vol" class="mono">0%</strong></span>
              <input id="wi-vol" type="range" min="-40" max="60" step="1" value="0" />
            </label>
          </div>
          <div id="wi-out" class="form-hint">Ajuste as alavancas acima e clique em Calcular Cenário para simular o novo lucro.</div>
          <hr style="border:none; border-top:1px solid var(--border-subtle); margin:4px 0;" />
          <div class="module-actions" style="justify-content:space-between; flex-wrap:wrap;">
            <span class="form-label" style="margin:0;">Teste Rápido: +R$ por serviço</span>
            <div class="module-actions" style="gap:6px;">
              <input id="sim-delta" class="form-control mono" style="width:105px; min-height:32px;" type="text" inputmode="decimal" placeholder="5,00" autocomplete="off" value="5,00" />
              <button type="button" class="btn btn-sm" id="sim-run-btn">Simular +R$</button>
            </div>
          </div>
          <div id="sim-out" class="form-hint"></div>
        </section>

        <section class="card bi-card">
          <div class="list-card-top" style="flex-wrap:wrap;">
            <div class="segmented">
              <button type="button" class="segmented-btn ${priceSubTab === 'disp' ? 'is-active' : ''}" data-price-sub="disp">Dispersão (${dispRows.length})</button>
              <button type="button" class="segmented-btn ${priceSubTab === 'abc' ? 'is-active' : ''}" data-price-sub="abc">Ranking ABC (${abcRows.length})</button>
            </div>
            ${priceSubTab === 'disp' ? `<button type="button" class="btn btn-sm btn-accent" id="btn-sim-median">Simular Piso Mediana</button>` : ''}
          </div>
          <div id="sim-median-out" class="form-hint"></div>
          <div class="bi-card-scroll">
            ${priceSubTab === 'disp' ? `
              <div class="table-wrap"><table class="data-table">
                <thead><tr><th></th><th>Serviço</th><th>Qtd</th><th>Mín</th><th>Mediana</th><th>Máx</th><th>Receita</th></tr></thead>
                <tbody>
                  ${dispRows.map((d) => `
                    <tr>
                      <td><input type="checkbox" class="disp-chk" value="${escapeHtml(d.servico)}" checked /></td>
                      <td><strong>${escapeHtml(d.servico)}</strong></td>
                      <td class="mono">${d.qnt}</td>
                      <td class="mono">${formatMoney(d.min)}</td>
                      <td class="mono"><strong>${formatMoney(d.mediana)}</strong></td>
                      <td class="mono">${formatMoney(d.max)}</td>
                      <td class="mono">${formatMoney(d.receita)}</td>
                    </tr>
                  `).join('') || '<tr><td colspan="7" class="form-hint">Sem dispersão registrada neste período.</td></tr>'}
                </tbody>
              </table></div>
              <div class="list-cards-mobile">
                ${dispRows.map((d) => `
                  <article class="card list-card">
                    <label class="list-card-top" style="cursor:pointer;">
                      <span style="display:flex;align-items:center;gap:8px;"><input type="checkbox" class="disp-chk" value="${escapeHtml(d.servico)}" checked /><strong>${escapeHtml(d.servico)}</strong></span>
                      <span class="badge badge-accent mono">${d.qnt}x</span>
                    </label>
                    <div class="row-between form-hint mono"><span>Mín: ${formatMoney(d.min)} | Máx: ${formatMoney(d.max)}</span><span>Mediana: <strong>${formatMoney(d.mediana)}</strong></span></div>
                  </article>
                `).join('') || '<div class="empty-state"><span>Sem dispersão registrada.</span></div>'}
              </div>
            ` : `
              <div class="table-wrap"><table class="data-table">
                <thead><tr><th>Cls</th><th>Serviço / Item</th><th>QNT</th><th>Receita</th><th>Lucro Líq.</th><th>Acum%</th></tr></thead>
                <tbody>
                  ${abcRows.map((it) => `
                    <tr>
                      <td><span class="badge ${it.classe === 'A' ? 'badge-ok' : ''}">${it.classe}</span></td>
                      <td><strong>${escapeHtml(it.servico)}</strong></td>
                      <td class="mono">${it.qnt}</td>
                      <td class="mono">${formatMoney(it.receita)}</td>
                      <td class="mono">${formatMoney(it.lucro_liquido)}</td>
                      <td class="mono">${fmtPct(it.pct_acumulado)}</td>
                    </tr>
                  `).join('') || '<tr><td colspan="6" class="form-hint">Sem itens no período.</td></tr>'}
                </tbody>
              </table></div>
              <div class="list-cards-mobile">
                ${abcRows.map((it) => `
                  <article class="card list-card">
                    <div class="list-card-top"><strong>${escapeHtml(it.servico)}</strong><span class="badge ${it.classe === 'A' ? 'badge-ok' : ''}">Classe ${it.classe}</span></div>
                    <div class="row-between form-hint mono"><span>QNT: ${it.qnt}</span><span>Receita: <strong>${formatMoney(it.receita)}</strong></span></div>
                  </article>
                `).join('') || '<div class="empty-state"><span>Sem itens na Curva ABC.</span></div>'}
              </div>
            `}
          </div>
        </section>
      </div>
    `;

    function bind(container, rerender) {
      for (const b of container.querySelectorAll('[data-price-sub]')) {
        b.addEventListener('click', () => { priceSubTab = b.getAttribute('data-price-sub'); rerender(); });
      }
      const bindRange = (id, lblId) => {
        const inp = container.querySelector(id);
        const lbl = container.querySelector(lblId);
        inp?.addEventListener('input', () => {
          const v = Number(inp.value || 0);
          lbl.textContent = `${v >= 0 ? '+' : ''}${v}%`;
        });
      };
      bindRange('#wi-preco', '#lbl-wi-preco');
      bindRange('#wi-insumo', '#lbl-wi-insumo');
      bindRange('#wi-vol', '#lbl-wi-vol');

      const simBtn = container.querySelector('#sim-run-btn');
      simBtn?.addEventListener('click', async () => {
        const origLabel = simBtn.textContent;
        simBtn.disabled = true;
        simBtn.textContent = '...';
        try {
          const sim = await global.CTI_API.post('/api/bi/simulate', { delta_reais: pMoney(container.querySelector('#sim-delta').value), query: filterQuery });
          container.querySelector('#sim-out').textContent = sim.frase_didatica;
        } catch (err) {
          Toast.show(err.message, 'danger');
        } finally {
          simBtn.disabled = false;
          simBtn.textContent = origLabel;
        }
      });

      const simMedBtn = container.querySelector('#btn-sim-median');
      simMedBtn?.addEventListener('click', async () => {
        const selected = Array.from(new Set(Array.from(container.querySelectorAll('.disp-chk:checked')).map((el) => el.value)));
        if (selected.length === 0) { Toast.show('Selecione ao menos um serviço na tabela.', 'warning'); return; }
        const origLabel = simMedBtn.textContent;
        simMedBtn.disabled = true;
        simMedBtn.textContent = 'Simulando...';
        try {
          const sim = await global.CTI_API.post('/api/bi/simulate', { padronizar_mediana: true, delta_reais: 0, servicos_selecionados: selected, query: filterQuery });
          container.querySelector('#sim-median-out').innerHTML = `<strong>${escapeHtml(sim.frase_didatica)}</strong>`;
        } catch (err) {
          Toast.show(err.message, 'danger');
        } finally {
          simMedBtn.disabled = false;
          simMedBtn.textContent = origLabel;
        }
      });

      const wiBtn = container.querySelector('#btn-whatif-run');
      wiBtn?.addEventListener('click', async () => {
        const origLabel = wiBtn.textContent;
        wiBtn.disabled = true;
        wiBtn.textContent = 'Calculando...';
        try {
          const res = await global.CTI_API.post('/api/bi/simulate-whatif', {
            reajuste_preco_pct: Number(container.querySelector('#wi-preco').value || 0),
            variacao_insumos_pct: Number(container.querySelector('#wi-insumo').value || 0),
            variacao_volume_pct: Number(container.querySelector('#wi-vol').value || 0),
            query: filterQuery
          });
          const dLuc = Number(res.delta_lucro || 0);
          container.querySelector('#wi-out').innerHTML = `
            <div class="dash-liq-summary" style="padding:8px 10px;">
              <div><span class="form-hint">Receita</span><strong class="mono">${formatMoney(res.atual.receita_bruta)} -&gt; ${formatMoney(res.simulado.receita_bruta)}</strong></div>
              <div><span class="form-hint">Insumos</span><strong class="mono">${formatMoney(res.simulado.custo_bom)}</strong></div>
              <div><span class="form-hint">Lucro Novo</span><strong class="mono">${formatMoney(res.simulado.lucro_liquido)} (${fmtPct(res.simulado.margem_pct)})</strong></div>
              <div><span class="form-hint">Impacto</span><strong class="mono ${dLuc >= 0 ? 'bi-delta-pos' : 'bi-delta-neg'}">${dLuc >= 0 ? '+' : ''}${formatMoney(dLuc)}</strong></div>
            </div>
          `;
        } catch (err) {
          Toast.show(err.message, 'danger');
        } finally {
          wiBtn.disabled = false;
          wiBtn.textContent = origLabel;
        }
      });
    }

    return { html, bind };
  }

  function renderOpsQualityTab(opsData, legacyData, domainLabels, onSwitchSub) {
    const { escapeHtml } = global.CTI_UI;
    const q = opsData.qualidade || {};
    const stages = opsData.funil_estagios || [];
    const maxQtd = Math.max(1, ...stages.map((s) => Number(s.qtd || 0)));
    const isHist = opsLeftTab === 'historico';

    return `
      <section class="abc-summary-grid">
        <article class="card bi-kpi-mini">
          <span class="eyebrow">OS Válidas</span>
          <strong class="kpi-value mono">${q.total_os_validas || 0}</strong>
          <span class="form-hint mono">Volume: ${formatMoney(q.receita_os_validas)}</span>
        </article>
        <article class="card bi-kpi-mini">
          <span class="eyebrow">Cortesias</span>
          <strong class="kpi-value mono">${fmtPct(q.taxa_cortesia_pct || 0)}</strong>
          <span class="form-hint mono">${q.cortesias_qtd || 0} OS (${formatMoney(q.cortesias_valor)})</span>
        </article>
        <article class="card bi-kpi-mini">
          <span class="eyebrow">Retrabalho & Não-Qualidade</span>
          <strong class="kpi-value mono">${fmtPct(q.taxa_retrabalho_pct || 0)}</strong>
          <span class="form-hint mono">${q.retrabalhos_qtd || 0} garantia(s) | ${formatMoney(q.custo_nao_qualidade)}</span>
        </article>
      </section>

      <div class="bi-bento-2col">
        <section class="card bi-card">
          <div class="list-card-top">
            <strong>Sazonalidade 12 Meses</strong>
            <span class="form-hint">Ao vivo + Histórico</span>
          </div>
          ${global.CTI_DASH_SVG.renderSeasonality12mSvg(opsData.sazonalidade_12m || [])}
          <div class="bi-card-scroll">
            ${stages.map((st) => `
              <div class="auth-form" style="gap:3px; margin-bottom:6px;">
                <div class="list-card-top"><span>${escapeHtml(st.label)}</span><strong class="mono">${st.qtd} OS (${formatMoney(st.valor_total)})</strong></div>
                <div class="heatmap-bar-track"><div class="heatmap-bar-fill bi-anim-width" style="width:${Math.max(2, (st.qtd / maxQtd) * 100).toFixed(1)}%;"></div></div>
              </div>
            `).join('')}
          </div>
        </section>

        <section class="card bi-card">
          <div class="list-card-top" style="flex-wrap:wrap;">
            <div class="segmented">
              <button type="button" class="segmented-btn ${opsLeftTab === 'sazonal' ? 'is-active' : ''}" data-ops-sub="sazonal">Materiais & Causas</button>
              <button type="button" class="segmented-btn ${isHist ? 'is-active' : ''}" data-ops-sub="historico">Planilhas (${(legacyData?.periodos || []).length})</button>
            </div>
            ${isHist ? `<button type="button" class="btn btn-sm btn-accent" id="btn-hist-reimport">Importar Planilha</button>` : ''}
          </div>
          <div class="bi-card-scroll">
            ${!isHist ? `
              ${global.CTI_DASH_SVG.renderDonutSvg(opsData.mix_materiais || [], { centerLabel: 'OS Válidas', centerValue: String(q.total_os_validas || 0), valueKey: 'qtd', emptyMsg: 'Sem materiais registrados no período.' })}
              <hr style="border:none; border-top:1px solid var(--border-subtle); margin:10px 0;" />
              <strong style="display:block; margin-bottom:6px;">Causas de Retrabalho</strong>
              <div class="table-wrap"><table class="data-table">
                <thead><tr><th>Causa</th><th>Qtd</th><th>Custo</th></tr></thead>
                <tbody>
                  ${(q.top_causas_retrabalho || []).map((c) => `<tr><td><strong>${escapeHtml(c.causa)}</strong></td><td class="mono">${c.qtd}</td><td class="mono">${formatMoney(c.custo)}</td></tr>`).join('') || '<tr><td colspan="3" class="form-hint">Zero retrabalhos neste período.</td></tr>'}
                </tbody>
              </table></div>
            ` : `
              <p class="form-hint" style="margin-bottom:8px;">Usuário Histórico: LTV <strong class="mono">${formatMoney(legacyData?.cliente_historico?.ltv_acumulado || 0)}</strong> | ${legacyData?.cliente_historico?.total_os || 0} OS</p>
              <div class="table-wrap"><table class="data-table">
                <thead><tr><th>Período</th><th>Domínio</th><th>Receita</th><th>P.A</th><th>TMD</th></tr></thead>
                <tbody>
                  ${(legacyData?.periodos || []).map((p) => `
                    <tr>
                      <td class="mono"><strong>${escapeHtml(p.codigo_periodo)}</strong></td>
                      <td><span class="badge">${escapeHtml(domainLabels[p.dominio] || p.dominio)}</span></td>
                      <td class="mono">${formatMoney(p.receita_bruta)}</td>
                      <td class="mono">${p.pessoas_atendidas_pa}</td>
                      <td class="mono">${formatMoney(p.tmd)}</td>
                    </tr>
                  `).join('') || '<tr><td colspan="5" class="form-hint">Nenhuma planilha importada ainda.</td></tr>'}
                </tbody>
              </table></div>
            `}
          </div>
        </section>
      </div>
    `;
  }

  function renderBattleForecastChurnTab({ forecastData, opsData, anosDisponiveis, currentFilters, onNavigateWhatsapp }) {
    const { escapeHtml, Toast } = global.CTI_UI;
    const years = anosDisponiveis && anosDisponiveis.length ? anosDisponiveis : [currentFilters.year];
    const prevMonth = currentFilters.month > 1 ? currentFilters.month - 1 : 12;
    const prevYear = currentFilters.month > 1 ? currentFilters.year : (years.includes(currentFilters.year - 1) ? currentFilters.year - 1 : currentFilters.year);
    const churn = opsData.churn_90d || { total_em_risco: 0, ltv_em_risco: 0, clientes: [] };
    const rupture = forecastData.ruptura_insumos || [];

    const html = `
      <section class="abc-summary-grid">
        ${['conservador', 'realista', 'otimista'].map((kSc) => {
          const sc = forecastData.cenarios[kSc];
          const sign = Number(sc.variacao_vs_meta || 0) >= 0 ? '+' : '';
          return `
            <article class="card bi-kpi-mini">
              <span class="eyebrow">Previsão ${escapeHtml(sc.label)}</span>
              <strong class="kpi-value mono">${formatMoney(sc.receita_projetada)}</strong>
              <span class="form-hint mono">PA est.: ${sc.pa_projetado} | vs Meta: ${sign}${fmtPct(sc.variacao_vs_meta)}</span>
            </article>
          `;
        }).join('')}
      </section>

      <div class="bi-bento-2col">
        <section class="card bi-card">
          <div class="list-card-top">
            <strong>Comparar Períodos (A vs B)</strong>
            <button type="button" class="btn btn-sm btn-accent" id="btn-battle-run">Comparar</button>
          </div>
          <div class="bi-battle-grid">
            <div class="module-actions">
              <span class="badge">Período A</span>
              <select id="bt-a-month" class="form-select mono">${MONTHS_PT.map((lbl, idx) => `<option value="${idx + 1}" ${idx + 1 === prevMonth ? 'selected' : ''}>${lbl}</option>`).join('')}</select>
              <select id="bt-a-year" class="form-select mono">${years.map((y) => `<option value="${y}" ${Number(y) === Number(prevYear) ? 'selected' : ''}>${y}</option>`).join('')}</select>
            </div>
            <div class="module-actions">
              <span class="badge badge-accent">Período B</span>
              <select id="bt-b-month" class="form-select mono">${MONTHS_PT.map((lbl, idx) => `<option value="${idx + 1}" ${idx + 1 === Number(currentFilters.month) ? 'selected' : ''}>${lbl}</option>`).join('')}</select>
              <select id="bt-b-year" class="form-select mono">${years.map((y) => `<option value="${y}" ${Number(y) === Number(currentFilters.year) ? 'selected' : ''}>${y}</option>`).join('')}</select>
            </div>
          </div>
          <div id="battle-out" class="bi-card-scroll form-hint">Escolha dois meses e clique em Comparar para ver receita, lucro e ticket lado a lado.</div>
        </section>

        <section class="card bi-card">
          <div class="list-card-top" style="flex-wrap:wrap;">
            <div class="segmented">
              <button type="button" class="segmented-btn ${radarSubTab === 'churn' ? 'is-active' : ''}" data-radar-sub="churn">Sumidos +90d (${churn.total_em_risco})</button>
              <button type="button" class="segmented-btn ${radarSubTab === 'estoque' ? 'is-active' : ''}" data-radar-sub="estoque">Ruptura Estoque (${rupture.length})</button>
            </div>
            ${radarSubTab === 'churn' ? `<button type="button" class="btn btn-sm" id="btn-churn-wpp">Chamar no WPP</button>` : ''}
          </div>
          <div class="bi-card-scroll">
            ${radarSubTab === 'churn' ? `
              <p class="form-hint" style="margin-bottom:6px;">LTV em risco: <strong class="mono">${formatMoney(churn.ltv_em_risco)}</strong></p>
              <div class="table-wrap"><table class="data-table">
                <thead><tr><th>Cliente</th><th>Telefone</th><th>OS</th><th>LTV</th><th>Ausência</th></tr></thead>
                <tbody>
                  ${(churn.clientes || []).slice(0, 20).map((c) => `
                    <tr>
                      <td><strong>${escapeHtml(c.nome)}</strong></td>
                      <td class="mono">${escapeHtml(maskPhone(c.telefone_e164))}</td>
                      <td class="mono">${c.total_os}</td>
                      <td class="mono">${formatMoney(c.ltv_acumulado)}</td>
                      <td><span class="badge badge-warn mono">${c.dias_sem_voltar}d</span></td>
                    </tr>
                  `).join('') || '<tr><td colspan="5" class="form-hint">Nenhum cliente ausente há mais de 90 dias.</td></tr>'}
                </tbody>
              </table></div>
            ` : `
              <div class="table-wrap"><table class="data-table">
                <thead><tr><th>Insumo / Produto</th><th>Estoque</th><th>Consumo/Dia</th><th>Cobertura</th><th>Status</th></tr></thead>
                <tbody>
                  ${rupture.map((r) => `
                    <tr>
                      <td><strong>${escapeHtml(r.nome)}</strong></td>
                      <td class="mono">${r.estoque_atual} ${escapeHtml(r.unidade)}</td>
                      <td class="mono">${r.consumo_diario}</td>
                      <td class="mono">${r.dias_restantes === null ? '-' : `${r.dias_restantes}d`}</td>
                      <td><span class="badge ${r.nivel === 'CRITICO' ? 'badge-danger' : (r.nivel === 'ATENCAO' ? 'badge-warn' : 'badge-ok')}">${escapeHtml(RUPTURA_LABELS[r.nivel] || r.nivel)}</span></td>
                    </tr>
                  `).join('') || '<tr><td colspan="5" class="form-hint">Sem itens com projeção de ruptura.</td></tr>'}
                </tbody>
              </table></div>
            `}
          </div>
        </section>
      </div>
    `;

    function bind(container, rerender) {
      container.querySelector('#btn-churn-wpp')?.addEventListener('click', () => onNavigateWhatsapp && onNavigateWhatsapp());
      for (const b of container.querySelectorAll('[data-radar-sub]')) {
        b.addEventListener('click', () => { radarSubTab = b.getAttribute('data-radar-sub'); rerender(); });
      }
      const battleBtn = container.querySelector('#btn-battle-run');
      battleBtn?.addEventListener('click', async () => {
        const origLabel = battleBtn.textContent;
        battleBtn.disabled = true;
        battleBtn.textContent = 'Comparando...';
        try {
          const res = await global.CTI_API.post('/api/bi/compare', {
            dominio: currentFilters.dominio,
            periods: [
              { mode: 'MONTH', year: Number(container.querySelector('#bt-a-year').value), month: Number(container.querySelector('#bt-a-month').value) },
              { mode: 'MONTH', year: Number(container.querySelector('#bt-b-year').value), month: Number(container.querySelector('#bt-b-month').value) }
            ]
          });
          const b = res.comparacoes[1] || {};
          container.querySelector('#battle-out').innerHTML = `
            <div class="auth-form" style="gap:8px;">
              <div class="list-card-top">
                <strong>${escapeHtml(res.resumo?.mensagem || '')}</strong>
                <span class="badge ${b.var_receita_pct >= 0 ? 'badge-ok' : 'badge-danger'} mono">Receita ${b.var_receita_pct >= 0 ? '+' : ''}${fmtPct(b.var_receita_pct)} | PA ${b.var_pa_pct >= 0 ? '+' : ''}${fmtPct(b.var_pa_pct)}</span>
              </div>
              ${global.CTI_DASH_SVG.renderBattleBarsSvg(res.comparacoes)}
            </div>
          `;
        } catch (err) {
          Toast.show(err.message, 'danger');
        } finally {
          battleBtn.disabled = false;
          battleBtn.textContent = origLabel;
        }
      });
    }

    return { html, bind };
  }

  global.CTI_BI_WIDGETS = {
    renderDreAndProfitGoal,
    renderDispersionAndWhatIf,
    renderOpsQualityTab,
    renderBattleForecastChurnTab,
    setOpsLeftTab: (tab) => { opsLeftTab = tab; }
  };
})(window);
