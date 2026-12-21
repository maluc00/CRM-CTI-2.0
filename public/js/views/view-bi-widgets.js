(function attachBiWidgets(global) {
  'use strict';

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

  function maskPhone(v) {
    return global.CTI_FMT ? global.CTI_FMT.maskPhoneBr(v) : String(v || '-');
  }

  function fmtPct(v, decimals = 1) {
    return `${Number(v || 0).toFixed(decimals).replace('.', ',')}%`;
  }

  let priceSubTab = 'disp';
  let radarSubTab = 'churn';
  let opsLeftTab = 'sazonal';

  function renderGoalsAndRhythmTab(dash, filterQuery) {
    const k = dash.kpis || {};
    const g = dash.goals_breakeven || {};
    const baseProfit = Math.max(1000, Math.round(Number(k.lucro_liquido_real || 3000)));
    const sliderMax = Math.max(15000, Math.ceil((baseProfit * 3) / 5000) * 5000);
    const defaultTarget = Math.min(sliderMax, Math.max(2000, Math.round(baseProfit * 1.25 / 500) * 500));
    const valorHora = Number(dash.insights?.custo_oportunidade_hora?.valor_hora || 0);
    const diasTrab = Number(dash.insights?.custo_oportunidade_hora?.dt || 0);

    const html = `
      ${global.CTI_BI_CHARTS.renderGoalRhythmStrip(g)}
      <div class="bi-bento-2col">
        <section class="card bi-card">
          <div class="list-card-top">
            <div>
              <strong>Curva de Faturamento</strong>
              <span class="form-hint">Acumulado no período vs ritmo da meta</span>
            </div>
            <span class="badge mono">${global.CTI_UI.escapeHtml(dash.periodo.label)}</span>
          </div>
          ${global.CTI_BI_CHARTS.renderRevenueCurveSvg(g.curva_diaria, g.ponto_equilibrio)}
        </section>

        <section class="card bi-card">
          <div class="list-card-top">
            <div>
              <strong>Dias Fortes da Oficina</strong>
              <span class="form-hint">Receita média por dia trabalhado</span>
            </div>
            <span class="badge mono">${formatMoney(valorHora)}/h · ${diasTrab}d</span>
          </div>
          ${global.CTI_BI_CHARTS.renderWeekdayHeatmapHtml(dash.insights?.mapa_calor_semana || [])}
        </section>
      </div>

      <section class="card bi-card bi-profit-planner">
        <div class="list-card-top" style="flex-wrap:wrap; gap:8px;">
          <div>
            <strong>Meta de Lucro Instantânea</strong>
            <span class="form-hint">Arraste a barra para descobrir na hora quanto precisa faturar</span>
          </div>
          <div class="bi-preset-pills">
            ${[2000, 4000, 6000, 10000].filter((v) => v <= sliderMax).map((v) => `
              <button type="button" class="bi-pill-btn ${defaultTarget === v ? 'is-active' : ''}" data-goal-preset="${v}">${formatMoney(v).replace(',00', '')}</button>
            `).join('')}
          </div>
        </div>
        <div class="bi-planner-grid">
          <div class="bi-planner-control">
            <div class="list-card-top">
              <span class="form-label" style="margin:0;">Quero lucrar líquido:</span>
              <input id="rev-profit-input" class="form-control mono" style="width:140px; min-height:34px;" type="text" inputmode="decimal" data-mask="money" value="${fmtMoneyIn(defaultTarget)}" />
            </div>
            <input id="rev-profit-slider" class="bi-range-input" type="range" min="500" max="${sliderMax}" step="250" value="${defaultTarget}" />
            <div class="list-card-top form-hint mono"><span>R$ 500</span><span>${formatMoney(sliderMax).replace(',00', '')}</span></div>
          </div>
          <div id="rev-profit-out" class="bi-planner-output">
            <span class="form-hint">Calculando meta...</span>
          </div>
        </div>
      </section>
    `;

    function bind(container) {
      const inp = container.querySelector('#rev-profit-input');
      const slider = container.querySelector('#rev-profit-slider');
      const out = container.querySelector('#rev-profit-out');
      const presetBtns = container.querySelectorAll('[data-goal-preset]');
      let timer = null;
      let seq = 0;

      async function calcProfit(targetVal) {
        if (!out || targetVal <= 0) return;
        const mySeq = ++seq;
        try {
          const res = await global.CTI_API.post('/api/bi/simulate-profit-goal', { lucro_desejado: targetVal, query: filterQuery });
          if (mySeq !== seq) return;
          out.innerHTML = `
            <div class="bi-out-pill">
              <span class="eyebrow">Faturar</span>
              <strong class="mono">${formatMoney(res.receita_necessaria)}</strong>
              <span class="form-hint mono">Falta ${formatMoney(res.gap_receita)}</span>
            </div>
            <div class="bi-out-pill">
              <span class="eyebrow">Volume</span>
              <strong class="mono">~${res.os_necessarias} OS</strong>
              <span class="form-hint mono">Ticket ${formatMoney(res.ticket_medio_referencia)}</span>
            </div>
            <div class="bi-out-pill is-accent">
              <span class="eyebrow">Ritmo Diário</span>
              <strong class="mono">${Number(res.os_por_dia_util || 0).toFixed(1).replace('.', ',')} OS/dia</strong>
              <span class="form-hint mono">Margem ${fmtPct(res.margem_contribuicao_pct)}</span>
            </div>
          `;
        } catch (err) {
          if (mySeq !== seq) return;
          out.innerHTML = `<span class="form-error">${global.CTI_UI.escapeHtml(err.message)}</span>`;
        }
      }

      const schedule = (val) => {
        presetBtns.forEach((b) => b.classList.toggle('is-active', Number(b.getAttribute('data-goal-preset')) === Number(val)));
        clearTimeout(timer);
        timer = setTimeout(() => calcProfit(val), 180);
      };

      slider?.addEventListener('input', () => {
        const val = Number(slider.value || 0);
        if (inp) inp.value = fmtMoneyIn(val);
        schedule(val);
      });

      inp?.addEventListener('input', () => {
        const val = pMoney(inp.value);
        if (slider && val >= 500 && val <= sliderMax) slider.value = String(val);
        if (val > 0) schedule(val);
      });

      presetBtns.forEach((b) => {
        b.addEventListener('click', () => {
          const val = Number(b.getAttribute('data-goal-preset'));
          if (slider) slider.value = String(val);
          if (inp) inp.value = fmtMoneyIn(val);
          schedule(val);
        });
      });

      calcProfit(defaultTarget);
    }

    return { html, bind };
  }

  function renderDispersionAndWhatIf(dash, filterQuery) {
    const { escapeHtml, Toast } = global.CTI_UI;
    const dispRows = (dash.insights?.dispersao_precos || []).slice(0, 30);
    const abcRows = (dash.abc?.itens || []).slice(0, 40);
    const globalMaxPrice = Math.max(1, ...dispRows.map((d) => Number(d.max || 0)));

    const html = `
      ${global.CTI_BI_CHARTS.renderAbcBarsHtml(dash.abc)}
      <div class="bi-bento-2col">
        <section class="card bi-card">
          <div class="list-card-top" style="flex-wrap:wrap; gap:6px;">
            <div>
              <strong>Simulador Instantâneo</strong>
              <span class="form-hint">Arraste qualquer alavanca para ver o impacto na hora</span>
            </div>
            <div class="bi-preset-pills">
              <button type="button" class="bi-pill-btn" data-wi-preset="10,0,0">+10% Preço</button>
              <button type="button" class="bi-pill-btn" data-wi-preset="0,15,0">Insumo +15%</button>
              <button type="button" class="bi-pill-btn" data-wi-preset="0,0,20">+20% OS</button>
              <button type="button" class="bi-pill-btn" data-wi-preset="0,0,0">Zerar</button>
            </div>
          </div>

          <div class="bi-slider-stack">
            <label class="bi-slider-row">
              <div class="list-card-top"><span>Reajuste no Preço</span><strong id="lbl-wi-preco" class="mono">0%</strong></div>
              <input id="wi-preco" class="bi-range-input" type="range" min="-30" max="50" step="1" value="0" />
            </label>
            <label class="bi-slider-row">
              <div class="list-card-top"><span>Custo dos Materiais</span><strong id="lbl-wi-insumo" class="mono">0%</strong></div>
              <input id="wi-insumo" class="bi-range-input" type="range" min="-30" max="60" step="1" value="0" />
            </label>
            <label class="bi-slider-row">
              <div class="list-card-top"><span>Volume de OS</span><strong id="lbl-wi-vol" class="mono">0%</strong></div>
              <input id="wi-vol" class="bi-range-input" type="range" min="-40" max="60" step="1" value="0" />
            </label>
          </div>

          <div id="wi-out" class="bi-sim-result"><span class="form-hint">Carregando cenário atual...</span></div>

          <hr style="border:none; border-top:1px solid var(--border-subtle); margin:2px 0;" />

          <div class="list-card-top" style="flex-wrap:wrap; gap:6px;">
            <span class="form-label" style="margin:0;">Teste rápido por serviço:</span>
            <div class="bi-preset-pills">
              ${[5, 10, 20].map((v) => `<button type="button" class="bi-pill-btn" data-delta-pill="${v}">+R$ ${v}</button>`).join('')}
              <input id="sim-delta" class="form-control mono" style="width:86px; min-height:28px; padding:2px 8px;" type="text" inputmode="decimal" placeholder="5,00" autocomplete="off" value="5,00" />
            </div>
          </div>
          <div id="sim-out" class="form-hint"></div>
        </section>

        <section class="card bi-card">
          <div class="list-card-top" style="flex-wrap:wrap; gap:6px;">
            <div class="segmented">
              <button type="button" class="segmented-btn ${priceSubTab === 'disp' ? 'is-active' : ''}" data-price-sub="disp">Variação de Preços (${dispRows.length})</button>
              <button type="button" class="segmented-btn ${priceSubTab === 'abc' ? 'is-active' : ''}" data-price-sub="abc">Ranking ABC (${abcRows.length})</button>
            </div>
            ${priceSubTab === 'disp' ? `<button type="button" class="btn btn-sm btn-accent" id="btn-sim-median">Simular Piso Mediana</button>` : ''}
          </div>
          <div id="sim-median-out" class="form-hint"></div>
          <div class="bi-card-scroll">
            ${priceSubTab === 'disp' ? `
              <div class="table-wrap"><table class="data-table">
                <thead><tr><th></th><th>Serviço</th><th>Qtd</th><th>Mín — Mediana — Máx</th><th>Receita</th></tr></thead>
                <tbody>
                  ${dispRows.map((d) => `
                    <tr>
                      <td><input type="checkbox" class="disp-chk" value="${escapeHtml(d.servico)}" checked /></td>
                      <td><strong>${escapeHtml(d.servico)}</strong></td>
                      <td class="mono">${d.qnt}</td>
                      <td>${global.CTI_BI_CHARTS.renderDispersionRangeHtml(d, globalMaxPrice)}</td>
                      <td class="mono">${formatMoney(d.receita)}</td>
                    </tr>
                  `).join('') || '<tr><td colspan="5" class="form-hint">Sem variação de preços neste período.</td></tr>'}
                </tbody>
              </table></div>
              <div class="list-cards-mobile">
                ${dispRows.map((d) => `
                  <article class="card list-card">
                    <label class="list-card-top" style="cursor:pointer;">
                      <span style="display:flex;align-items:center;gap:8px;"><input type="checkbox" class="disp-chk" value="${escapeHtml(d.servico)}" checked /><strong>${escapeHtml(d.servico)}</strong></span>
                      <span class="badge badge-accent mono">${d.qnt}x</span>
                    </label>
                    ${global.CTI_BI_CHARTS.renderDispersionRangeHtml(d, globalMaxPrice)}
                  </article>
                `).join('') || '<div class="empty-state"><span>Sem variação de preços registrada.</span></div>'}
              </div>
            ` : `
              <div class="table-wrap"><table class="data-table">
                <thead><tr><th>Cls</th><th>Serviço / Item</th><th>Qtd</th><th>Receita</th><th>Lucro</th><th>Acum.</th></tr></thead>
                <tbody>
                  ${abcRows.map((it) => `
                    <tr>
                      <td><span class="badge ${it.classe === 'A' ? 'badge-ok' : (it.classe === 'B' ? 'badge-warn' : '')}">${it.classe}</span></td>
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
                    <div class="row-between form-hint mono"><span>Qtd: ${it.qnt}</span><span>Receita: <strong>${formatMoney(it.receita)}</strong></span></div>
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

      const inpP = container.querySelector('#wi-preco');
      const inpI = container.querySelector('#wi-insumo');
      const inpV = container.querySelector('#wi-vol');
      const lblP = container.querySelector('#lbl-wi-preco');
      const lblI = container.querySelector('#lbl-wi-insumo');
      const lblV = container.querySelector('#lbl-wi-vol');
      const wiOut = container.querySelector('#wi-out');
      const simDeltaInp = container.querySelector('#sim-delta');
      const simOut = container.querySelector('#sim-out');
      let wiTimer = null;
      let deltaTimer = null;
      let wiSeq = 0;

      const updateLabels = () => {
        const fmtS = (v) => `${v >= 0 ? '+' : ''}${v}%`;
        if (lblP) lblP.textContent = fmtS(Number(inpP?.value || 0));
        if (lblI) lblI.textContent = fmtS(Number(inpI?.value || 0));
        if (lblV) lblV.textContent = fmtS(Number(inpV?.value || 0));
      };

      async function runWhatIf() {
        if (!wiOut) return;
        const mySeq = ++wiSeq;
        try {
          const res = await global.CTI_API.post('/api/bi/simulate-whatif', {
            reajuste_preco_pct: Number(inpP?.value || 0),
            variacao_insumos_pct: Number(inpI?.value || 0),
            variacao_volume_pct: Number(inpV?.value || 0),
            query: filterQuery
          });
          if (mySeq !== wiSeq) return;
          const dLuc = Number(res.delta_lucro || 0);
          const maxBar = Math.max(100, Number(res.atual.receita_bruta || 0), Number(res.simulado.receita_bruta || 0));
          const wOld = Math.max(2, (Math.max(0, Number(res.atual.receita_bruta || 0)) / maxBar) * 100);
          const wNew = Math.max(2, (Math.max(0, Number(res.simulado.receita_bruta || 0)) / maxBar) * 100);
          wiOut.innerHTML = `
            <div class="bi-sim-compare">
              <div class="bi-sim-bar-row">
                <span class="form-hint">Atual</span>
                <div class="heatmap-bar-track"><div class="heatmap-bar-fill" style="width:${wOld.toFixed(1)}%; background:var(--border-strong);"></div></div>
                <strong class="mono">${formatMoney(res.atual.receita_bruta)}</strong>
              </div>
              <div class="bi-sim-bar-row">
                <span class="form-hint">Simulado</span>
                <div class="heatmap-bar-track"><div class="heatmap-bar-fill" style="width:${wNew.toFixed(1)}%; background:var(--accent-color);"></div></div>
                <strong class="mono">${formatMoney(res.simulado.receita_bruta)}</strong>
              </div>
            </div>
            <div class="list-card-top" style="flex-wrap:wrap; gap:6px;">
              <span class="form-hint mono">Resultado: <strong>${formatMoney(res.simulado.lucro_liquido)}</strong> (${fmtPct(res.simulado.margem_pct)})</span>
              <span class="badge mono ${dLuc >= 0 ? 'badge-ok' : 'badge-danger'}">${dLuc >= 0 ? '+' : ''}${formatMoney(dLuc)} no bolso</span>
            </div>
          `;
        } catch (err) {
          if (mySeq !== wiSeq) return;
          wiOut.innerHTML = `<span class="form-error">${escapeHtml(err.message)}</span>`;
        }
      }

      const scheduleWhatIf = () => {
        updateLabels();
        clearTimeout(wiTimer);
        wiTimer = setTimeout(runWhatIf, 160);
      };

      [inpP, inpI, inpV].forEach((el) => el?.addEventListener('input', scheduleWhatIf));
      for (const b of container.querySelectorAll('[data-wi-preset]')) {
        b.addEventListener('click', () => {
          const [p, i, v] = b.getAttribute('data-wi-preset').split(',').map(Number);
          if (inpP) inpP.value = String(p);
          if (inpI) inpI.value = String(i);
          if (inpV) inpV.value = String(v);
          scheduleWhatIf();
        });
      }

      async function runDeltaSim(val) {
        if (!simOut) return;
        try {
          const sim = await global.CTI_API.post('/api/bi/simulate', { delta_reais: val, query: filterQuery });
          simOut.innerHTML = `<strong>${escapeHtml(sim.frase_didatica)}</strong>`;
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      }

      const scheduleDelta = (val) => {
        clearTimeout(deltaTimer);
        deltaTimer = setTimeout(() => runDeltaSim(val), 180);
      };

      for (const b of container.querySelectorAll('[data-delta-pill]')) {
        b.addEventListener('click', () => {
          const v = Number(b.getAttribute('data-delta-pill'));
          if (simDeltaInp) simDeltaInp.value = fmtMoneyIn(v);
          scheduleDelta(v);
        });
      }
      simDeltaInp?.addEventListener('input', () => scheduleDelta(pMoney(simDeltaInp.value)));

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

      updateLabels();
      runWhatIf();
      runDeltaSim(pMoney(simDeltaInp?.value || 5));
    }

    return { html, bind };
  }

  function renderForecastAndRadarTab({ forecastData, opsData, onNavigateWhatsapp }) {
    const { escapeHtml } = global.CTI_UI;
    const churn = opsData?.churn_90d || { total_em_risco: 0, ltv_em_risco: 0, clientes: [] };
    const rupture = forecastData?.ruptura_insumos || [];
    const cen = forecastData?.cenarios || {};

    const html = `
      <section class="card bi-card">
        <div class="list-card-top">
          <div>
            <strong>Previsão do Próximo Mês</strong>
            <span class="form-hint">Baseada no histórico e na tendência atual da oficina</span>
          </div>
          <span class="badge mono">${escapeHtml(forecastData?.periodo_projetado || 'Próximo mês')}</span>
        </div>
        <div class="bi-scenario-band">
          ${['conservador', 'realista', 'otimista'].map((kSc) => {
            const sc = cen[kSc] || {};
            const sign = Number(sc.variacao_vs_meta || 0) >= 0 ? '+' : '';
            const cls = kSc === 'realista' ? 'is-featured' : '';
            return `
              <div class="bi-scenario-item ${cls}">
                <span class="eyebrow">${escapeHtml(sc.label || kSc)}</span>
                <strong class="mono bi-scenario-val">${formatMoney(sc.receita_projetada)}</strong>
                <span class="form-hint mono">~${sc.pa_projetado || 0} OS · Meta ${sign}${fmtPct(sc.variacao_vs_meta)}</span>
              </div>
            `;
          }).join('')}
        </div>
      </section>

      <section class="card bi-card">
        <div class="list-card-top" style="flex-wrap:wrap; gap:8px;">
          <div class="segmented">
            <button type="button" class="segmented-btn ${radarSubTab === 'churn' ? 'is-active' : ''}" data-radar-sub="churn">Clientes sumidos +90d (${churn.total_em_risco})</button>
            <button type="button" class="segmented-btn ${radarSubTab === 'estoque' ? 'is-active' : ''}" data-radar-sub="estoque">Estoque acabando (${rupture.length})</button>
          </div>
          ${radarSubTab === 'churn' ? `<button type="button" class="btn btn-sm btn-accent" id="btn-churn-wpp">Chamar no WhatsApp</button>` : ''}
        </div>
        ${radarSubTab === 'churn' ? `
          <p class="form-hint">Valor histórico em risco: <strong class="mono">${formatMoney(churn.ltv_em_risco)}</strong></p>
          <div class="table-wrap"><table class="data-table">
            <thead><tr><th>Cliente</th><th>Telefone</th><th>OS</th><th>LTV</th><th>Ausência</th></tr></thead>
            <tbody>
              ${(churn.clientes || []).slice(0, 25).map((c) => `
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
              ${rupture.map((r) => {
                const days = r.dias_restantes === null ? null : Number(r.dias_restantes);
                const covPct = days === null ? 100 : Math.min(100, Math.max(4, (days / 30) * 100));
                const covColor = r.nivel === 'CRITICO' ? 'var(--status-danger)' : (r.nivel === 'ATENCAO' ? 'var(--status-warn)' : 'var(--status-ok)');
                return `
                  <tr>
                    <td><strong>${escapeHtml(r.nome)}</strong></td>
                    <td class="mono">${r.estoque_atual} ${escapeHtml(r.unidade)}</td>
                    <td class="mono">${r.consumo_diario}</td>
                    <td style="min-width:120px;">
                      <div class="heatmap-bar-track"><div class="heatmap-bar-fill" style="width:${covPct.toFixed(0)}%; background:${covColor};"></div></div>
                      <span class="form-hint mono">${days === null ? 'Sem giro' : `${days}d restante(s)`}</span>
                    </td>
                    <td><span class="badge ${r.nivel === 'CRITICO' ? 'badge-danger' : (r.nivel === 'ATENCAO' ? 'badge-warn' : 'badge-ok')}">${escapeHtml(RUPTURA_LABELS[r.nivel] || r.nivel)}</span></td>
                  </tr>
                `;
              }).join('') || '<tr><td colspan="5" class="form-hint">Sem itens com projeção de ruptura.</td></tr>'}
            </tbody>
          </table></div>
        `}
      </section>
    `;

    function bind(container, rerender) {
      container.querySelector('#btn-churn-wpp')?.addEventListener('click', () => onNavigateWhatsapp && onNavigateWhatsapp());
      for (const b of container.querySelectorAll('[data-radar-sub]')) {
        b.addEventListener('click', () => { radarSubTab = b.getAttribute('data-radar-sub'); rerender(); });
      }
    }

    return { html, bind };
  }

  function renderOpsQualityTab(opsData, legacyData, domainLabels) {
    const { escapeHtml } = global.CTI_UI;
    const q = opsData?.qualidade || {};
    const stages = opsData?.funil_estagios || [];
    const maxQtd = Math.max(1, ...stages.map((s) => Number(s.qtd || 0)));
    const isHist = opsLeftTab === 'historico';

    return `
      <section class="bi-quality-pills">
        <article class="card bi-q-pill">
          <span class="eyebrow">OS Válidas</span>
          <strong class="mono bi-q-val">${q.total_os_validas || 0}</strong>
          <span class="form-hint mono">Volume: ${formatMoney(q.receita_os_validas)}</span>
        </article>
        <article class="card bi-q-pill">
          <span class="eyebrow">Cortesias</span>
          <strong class="mono bi-q-val">${fmtPct(q.taxa_cortesia_pct || 0)}</strong>
          <span class="form-hint mono">${q.cortesias_qtd || 0} OS · ${formatMoney(q.cortesias_valor)}</span>
        </article>
        <article class="card bi-q-pill">
          <span class="eyebrow">Retrabalho & Garantia</span>
          <strong class="mono bi-q-val ${Number(q.retrabalhos_qtd || 0) > 0 ? 'bi-delta-neg' : 'bi-delta-pos'}">${fmtPct(q.taxa_retrabalho_pct || 0)}</strong>
          <span class="form-hint mono">${q.retrabalhos_qtd || 0} OS · ${formatMoney(q.custo_nao_qualidade)}</span>
        </article>
      </section>

      <div class="bi-bento-2col">
        <section class="card bi-card">
          <div class="list-card-top">
            <strong>Sazonalidade 12 Meses</strong>
            <span class="form-hint">Ao vivo + Histórico</span>
          </div>
          ${global.CTI_DASH_SVG.renderSeasonality12mSvg(opsData?.sazonalidade_12m || [])}
          <hr style="border:none; border-top:1px solid var(--border-subtle); margin:4px 0;" />
          <strong style="font-size:13px;">Funil da Bancada</strong>
          ${stages.map((st) => `
            <div class="auth-form" style="gap:3px;">
              <div class="list-card-top"><span>${escapeHtml(st.label)}</span><strong class="mono">${st.qtd} OS (${formatMoney(st.valor_total)})</strong></div>
              <div class="heatmap-bar-track"><div class="heatmap-bar-fill bi-anim-width" style="width:${Math.max(2, (st.qtd / maxQtd) * 100).toFixed(1)}%;"></div></div>
            </div>
          `).join('')}
        </section>

        <section class="card bi-card">
          <div class="list-card-top" style="flex-wrap:wrap; gap:6px;">
            <div class="segmented">
              <button type="button" class="segmented-btn ${opsLeftTab === 'sazonal' ? 'is-active' : ''}" data-ops-sub="sazonal">Materiais & Causas</button>
              <button type="button" class="segmented-btn ${isHist ? 'is-active' : ''}" data-ops-sub="historico">Planilhas (${(legacyData?.periodos || []).length})</button>
            </div>
            ${isHist ? `<button type="button" class="btn btn-sm btn-accent" id="btn-hist-reimport">Importar Planilha</button>` : ''}
          </div>
          ${!isHist ? `
            ${global.CTI_DASH_SVG.renderDonutSvg(opsData?.mix_materiais || [], { centerLabel: 'OS Válidas', centerValue: String(q.total_os_validas || 0), valueKey: 'qtd', emptyMsg: 'Sem materiais registrados no período.' })}
            <hr style="border:none; border-top:1px solid var(--border-subtle); margin:8px 0;" />
            <strong style="font-size:13px;">Principais Causas de Retrabalho</strong>
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>Causa</th><th>Qtd</th><th>Custo</th></tr></thead>
              <tbody>
                ${(q.top_causas_retrabalho || []).map((c) => `<tr><td><strong>${escapeHtml(c.causa)}</strong></td><td class="mono">${c.qtd}</td><td class="mono">${formatMoney(c.custo)}</td></tr>`).join('') || '<tr><td colspan="3" class="form-hint">Zero retrabalhos neste período.</td></tr>'}
              </tbody>
            </table></div>
          ` : `
            <p class="form-hint">Usuário Histórico: LTV <strong class="mono">${formatMoney(legacyData?.cliente_historico?.ltv_acumulado || 0)}</strong> · ${legacyData?.cliente_historico?.total_os || 0} OS</p>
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
        </section>
      </div>
    `;
  }

  global.CTI_BI_WIDGETS = {
    renderGoalsAndRhythmTab,
    renderDispersionAndWhatIf,
    renderForecastAndRadarTab,
    renderOpsQualityTab,
    setOpsLeftTab: (tab) => { opsLeftTab = tab; }
  };
})(window);
