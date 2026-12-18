(function attachBiView(global) {
  'use strict';

  let activeTab = 'dre';
  let filterMode = 'YEAR';
  let filterYear = new Date().getFullYear();
  let filterMonth = new Date().getMonth() + 1;
  let customStart = '';
  let customEnd = '';

  const MONTHS_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const DOMAIN_LABELS = { OPTICA: 'Óptica', CUTELARIA: 'Cutelaria', AMBOS: 'Ambos', GERAL: 'Geral' };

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

  function fmtPct(v, decimals = 1) {
    return `${Number(v || 0).toFixed(decimals).replace('.', ',')}%`;
  }

  function buildQueryStr() {
    const qs = new URLSearchParams({ mode: filterMode, year: String(filterYear), month: String(filterMonth) });
    if (filterMode === 'CUSTOM' && customStart && customEnd) {
      qs.set('start', customStart);
      qs.set('end', customEnd);
    }
    const dom = global.CTI_STATE?.state?.domainFilter;
    if (dom && dom !== 'ALL') qs.set('dominio', dom);
    return qs.toString();
  }

  function buildQueryObj() {
    const obj = { mode: filterMode, year: filterYear, month: filterMonth };
    if (filterMode === 'CUSTOM' && customStart && customEnd) {
      obj.start = customStart;
      obj.end = customEnd;
    }
    const dom = global.CTI_STATE?.state?.domainFilter;
    if (dom && dom !== 'ALL') obj.dominio = dom;
    return obj;
  }

  function openImportModal(workspaceHasCti2025, onDone) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    let fileBase64 = '';
    let fileName = '';
    let lastPreview = null;

    ModalManager.open({
      size: 'md',
      title: 'Importar Dados Históricos (CTI2025 / Planilhas)',
      subtitle: 'Extrai apenas dados úteis de qualquer período e vincula ao usuário "histórico"',
      bodyHtml: `
        <div class="auth-form">
          <div class="import-dropzone">
            <strong>Fonte da Planilha (.xlsx ou .csv)</strong>
            ${workspaceHasCti2025 ? `
              <button type="button" class="btn btn-accent" id="imp-use-workspace">Usar CTI2025.xlsx do Workspace (1 clique)</button>
            ` : '<p class="form-hint">Selecione um arquivo .xlsx ou .csv no botão abaixo.</p>'}
            <input id="imp-file-input" class="form-control" type="file" accept=".xlsx,.csv" />
            <span id="imp-file-label" class="form-hint mono">${workspaceHasCti2025 ? 'Pronto: CTI2025.xlsx detectado ou escolha outro arquivo.' : 'Nenhum arquivo selecionado.'}</span>
          </div>

          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="imp-start">Filtrar Data Início (opcional)</label>
              <input id="imp-start" class="form-control mono" type="date" />
            </div>
            <div class="form-group">
              <label class="form-label" for="imp-end">Filtrar Data Fim (opcional)</label>
              <input id="imp-end" class="form-control mono" type="date" />
            </div>
          </div>
          <p class="form-hint">Deixe as datas vazias para importar <strong>todos os períodos</strong> encontrados na planilha para o usuário "histórico".</p>

          <div id="imp-result-box"></div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn" data-imp-cancel>Fechar</button>
        <button type="button" class="btn" id="imp-btn-dry">Simular (Dry-Run)</button>
        <button type="button" class="btn btn-accent" id="imp-btn-go">Importar para Usuário Histórico</button>
      `,
      onMount: (win, ctrl) => {
        const fileInp = win.querySelector('#imp-file-input');
        const labelEl = win.querySelector('#imp-file-label');
        const resBox = win.querySelector('#imp-result-box');
        let useWorkspace = Boolean(workspaceHasCti2025);

        fileInp.addEventListener('change', () => {
          const f = fileInp.files && fileInp.files[0];
          if (!f) return;
          useWorkspace = false;
          fileName = f.name;
          const reader = new FileReader();
          reader.onload = () => {
            fileBase64 = String(reader.result || '');
            labelEl.textContent = `Arquivo carregado: ${fileName}`;
          };
          reader.readAsDataURL(f);
        });

        const wsBtn = win.querySelector('#imp-use-workspace');
        const dryBtn = win.querySelector('#imp-btn-dry');
        const goBtn = win.querySelector('#imp-btn-go');

        wsBtn?.addEventListener('click', async () => {
          useWorkspace = true;
          fileBase64 = '';
          labelEl.textContent = 'Selecionado: CTI2025.xlsx (Workspace)';
          await runImport(true);
        });

        async function runImport(dryRun) {
          const body = {
            dryRun,
            use_workspace_default: useWorkspace && !fileBase64,
            fileName: fileName || undefined,
            content_base64: fileBase64 || undefined,
            start_date: win.querySelector('#imp-start').value || undefined,
            end_date: win.querySelector('#imp-end').value || undefined
          };
          if (wsBtn) wsBtn.disabled = true;
          dryBtn.disabled = true;
          goBtn.disabled = true;
          resBox.innerHTML = '<p class="form-hint">Processando planilha e higienizando registros...</p>';
          let closed = false;
          try {
            const res = await global.CTI_API.post('/api/bi/import', body);
            lastPreview = res;
            const years = Object.values(res.ano_summary || {});
            resBox.innerHTML = `
              <div class="card card-pad auth-form" style="gap:6px;">
                <strong>${res.dry_run ? 'Simulação concluída' : 'Importado para usuário "histórico"!'}</strong>
                <span class="form-hint">Períodos: <strong class="mono">${res.periodos_importados}</strong> | Linhas lidas: <strong class="mono">${res.linhas_lidas}</strong> | Higienizações: <strong class="mono">${res.relatorio_higienizacao.length}</strong></span>
                ${years.map((y) => `<div class="list-card-top"><span>Ano ${y.ano} (${y.meses} mês/dom)</span><strong class="mono">${formatMoney(y.receita_bruta)} | PA: ${y.pa}</strong></div>`).join('')}
              </div>
            `;
            if (!dryRun) {
              Toast.show(`Importação concluída (${res.periodos_importados} períodos -> histórico).`, 'ok', 4200);
              if (onDone) onDone(res);
              closed = true;
              ctrl.close();
            }
          } catch (err) {
            resBox.innerHTML = `<p class="form-error">${escapeHtml(err.message)}</p>`;
          } finally {
            if (!closed) {
              if (wsBtn) wsBtn.disabled = false;
              dryBtn.disabled = false;
              goBtn.disabled = false;
            }
          }
        }

        win.querySelector('[data-imp-cancel]').addEventListener('click', () => ctrl.close());
        dryBtn.addEventListener('click', () => runImport(true));
        goBtn.addEventListener('click', () => runImport(false));
      }
    });
  }

  function openGoalsModal(goals, onDone) {
    const { ModalManager, Toast } = global.CTI_UI;
    ModalManager.open({
      size: 'sm',
      title: 'Metas Mensais do BI',
      guardDirty: true,
      bodyHtml: `
        <div class="auth-form">
          <div class="form-group">
            <label class="form-label" for="g-fat">Meta de Faturamento Mensal (R$)</label>
            <input id="g-fat" class="form-control mono" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" autocomplete="off" value="${fmtMoneyIn(goals.faturamento_meta || 18000)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="g-hrs">Horas de Bancada por Dia</label>
            <input id="g-hrs" class="form-control mono" type="number" min="1" max="24" value="${goals.horas_jornada_dia || 8}" />
          </div>
        </div>
      `,
      footerHtml: `<button type="button" class="btn" data-g-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-g-save>Salvar Metas</button>`,
      onMount: (win, ctrl) => {
        const saveBtn = win.querySelector('[data-g-save]');
        win.querySelector('[data-g-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', async () => {
          const faturamento = pMoney(win.querySelector('#g-fat').value);
          const horas = Math.max(1, Math.min(24, Number(win.querySelector('#g-hrs').value || 8)));
          if (faturamento < 0) {
            Toast.show('A meta de faturamento não pode ser negativa.', 'warning');
            return;
          }
          const origLabel = saveBtn.textContent;
          saveBtn.disabled = true;
          saveBtn.textContent = 'Salvando...';
          try {
            await global.CTI_API.put('/api/bi/goals', {
              faturamento_meta: faturamento,
              horas_jornada_dia: horas
            });
            ctrl.markClean();
            ctrl.close();
            Toast.show('Metas salvas.', 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
            saveBtn.textContent = origLabel;
          }
        });
      }
    });
  }

  function openLocalAiModal(queryStr) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    ModalManager.open({
      size: 'md',
      title: 'Análise Assistida por IA Local',
      subtitle: 'Envia apenas totais anonimizados (zero PII) para Ollama / LM Studio',
      bodyHtml: `
        <div class="auth-form">
          <div class="form-group">
            <label class="form-label" for="ai-q">Pergunta ou Foco da Análise</label>
            <input id="ai-q" class="form-control" type="text" placeholder="Ex: Quais serviços merecem reajuste ou combo?" />
          </div>
          <div id="ai-out-box" class="empty-state"><span>Clique em Gerar Leitura para consultar o modelo local.</span></div>
        </div>
      `,
      footerHtml: `<button type="button" class="btn" data-ai-close>Fechar</button><button type="button" class="btn btn-accent" id="ai-run-btn">Gerar Leitura</button>`,
      onMount: (win, ctrl) => {
        win.querySelector('[data-ai-close]').addEventListener('click', () => ctrl.close());
        const out = win.querySelector('#ai-out-box');
        const runBtn = win.querySelector('#ai-run-btn');
        runBtn.addEventListener('click', async () => {
          const origLabel = runBtn.textContent;
          runBtn.disabled = true;
          runBtn.textContent = 'Analisando...';
          out.className = 'card card-pad';
          out.textContent = 'Consultando servidor de IA local...';
          try {
            const res = await global.CTI_API.post('/api/ai-local/analyze', {
              custom_question: win.querySelector('#ai-q').value.trim(),
              query: buildQueryObj()
            });
            if (!res.ok) {
              out.innerHTML = `<p class="form-error">${escapeHtml(res.error || 'IA local indisponível.')}</p>`;
            } else {
              out.className = 'ai-reply-box';
              out.textContent = res.reply;
            }
          } catch (err) {
            out.innerHTML = `<p class="form-error">${escapeHtml(err.message)}</p>`;
            Toast.show(err.message, 'danger');
          } finally {
            runBtn.disabled = false;
            runBtn.textContent = origLabel;
          }
        });
      }
    });
  }

  async function renderBiView(container) {
    const { escapeHtml, Toast } = global.CTI_UI;
    const { state } = global.CTI_STATE;
    if (state.navTabTarget?.route === 'bi' && state.navTabTarget.tab) {
      if (state.navTabTarget.tab === 'historico') {
        activeTab = 'ops';
        global.CTI_BI_WIDGETS?.setOpsLeftTab?.('historico');
      } else {
        activeTab = state.navTabTarget.tab;
      }
      global.CTI_STATE.setState({ navTabTarget: null });
    }
    container.innerHTML = global.CTI_UI.renderViewSkeleton('Calculando Super BI & DRE...');

    try {
      const qs = buildQueryStr();
      const filterObj = buildQueryObj();
      const [dash, forecast, opsQuality, legacy, aiCfg] = await Promise.all([
        global.CTI_API.get(`/api/bi/dashboard?${qs}`),
        global.CTI_API.get(`/api/bi/forecast?${qs}`),
        global.CTI_API.get(`/api/bi/ops-quality?${qs}`),
        global.CTI_API.get('/api/bi/legacy'),
        global.CTI_API.get('/api/ai-local/config')
      ]);

      const k = dash.kpis;
      const g = dash.goals_breakeven;
      const anos = dash.anos_disponiveis || [filterYear];
      const aiEnabled = Boolean(aiCfg.config && aiCfg.config.enabled);
      const dreWidget = activeTab === 'dre' ? global.CTI_BI_WIDGETS.renderDreAndProfitGoal(dash, filterObj) : null;
      const dispWidget = activeTab === 'abc' ? global.CTI_BI_WIDGETS.renderDispersionAndWhatIf(dash, filterObj) : null;
      const battleWidget = activeTab === 'battle'
        ? global.CTI_BI_WIDGETS.renderBattleForecastChurnTab({
          forecastData: forecast,
          opsData: opsQuality,
          anosDisponiveis: anos,
          currentFilters: filterObj,
          onNavigateWhatsapp: () => { global.location.hash = '#whatsapp'; }
        })
        : null;

      container.innerHTML = `
        <div class="bi-shell">
          <section class="card bi-header-bar">
            <div class="module-tabs" style="border-bottom:none; padding-bottom:0;">
              <button type="button" class="module-tab-btn ${activeTab === 'dre' ? 'active' : ''}" data-bi-tab="dre">Visão & DRE</button>
              <button type="button" class="module-tab-btn ${activeTab === 'abc' ? 'active' : ''}" data-bi-tab="abc">Preços & Cenários</button>
              <button type="button" class="module-tab-btn ${activeTab === 'battle' ? 'active' : ''}" data-bi-tab="battle">Comparar & Previsão</button>
              <button type="button" class="module-tab-btn ${activeTab === 'ops' ? 'active' : ''}" data-bi-tab="ops">Oficina & Dados</button>
            </div>
            <div class="module-actions" style="gap:6px; flex-wrap:wrap;">
              <select id="bi-mode" class="form-select" style="width:130px; min-height:32px; padding:4px 8px;">
                ${[['MONTH', 'Mensal'], ['QUARTER', 'Trimestre'], ['SEMESTER', 'Semestre'], ['YEAR', 'Anual'], ['ALL', 'Todo Histórico'], ['CUSTOM', 'Personalizado']].map(([m, l]) => `<option value="${m}" ${filterMode === m ? 'selected' : ''}>${l}</option>`).join('')}
              </select>
              ${filterMode !== 'ALL' && filterMode !== 'CUSTOM' ? `<select id="bi-year" class="form-select mono" style="width:82px; min-height:32px; padding:4px 8px;">${anos.map((y) => `<option value="${y}" ${Number(filterYear) === Number(y) ? 'selected' : ''}>${y}</option>`).join('')}</select>` : ''}
              ${filterMode === 'MONTH' ? `<select id="bi-month" class="form-select mono" style="width:78px; min-height:32px; padding:4px 8px;">${MONTHS_PT.map((lbl, idx) => `<option value="${idx + 1}" ${Number(filterMonth) === idx + 1 ? 'selected' : ''}>${lbl}</option>`).join('')}</select>` : ''}
              ${filterMode === 'CUSTOM' ? `<input id="bi-c-start" class="form-control mono" style="width:128px; min-height:32px;" type="date" value="${customStart || dash.periodo.start}" /><input id="bi-c-end" class="form-control mono" style="width:128px; min-height:32px;" type="date" value="${customEnd || dash.periodo.end}" /><button type="button" class="btn btn-sm btn-accent" id="bi-c-apply">OK</button>` : ''}
              <button type="button" class="btn btn-sm" id="btn-bi-goals">Metas</button>
              <button type="button" class="btn btn-sm btn-accent" id="btn-bi-import">Importar</button>
              ${aiEnabled ? '<button type="button" class="btn btn-sm" id="btn-bi-ai">IA</button>' : ''}
              <a class="btn btn-sm" href="/api/bi/export/pdf?${qs}" target="_blank" rel="noopener">PDF</a>
              <a class="btn btn-sm" href="/api/bi/export/xlsx?${qs}" target="_blank" rel="noopener">XLSX</a>
              <a class="btn btn-sm" href="/api/bi/export/csv?${qs}" target="_blank" rel="noopener">CSV</a>
            </div>
          </section>

          <section class="bi-kpi-strip">
            <article class="card bi-kpi-mini"><span class="eyebrow">Faturamento</span><strong class="kpi-value mono">${formatMoney(k.receita_bruta)}</strong><span class="form-hint">Líquida: ${formatMoney(k.receita_liquida)}</span></article>
            <article class="card bi-kpi-mini"><span class="eyebrow">Lucro Real</span><strong class="kpi-value mono">${formatMoney(k.lucro_liquido_real)}</strong><span class="form-hint">Insumos: ${formatMoney(k.custo_bom_total)} | Retrab.: ${formatMoney(k.custo_nao_qualidade)}</span></article>
            <article class="card bi-kpi-mini"><span class="eyebrow">Ticket Médio</span><strong class="kpi-value mono">${formatMoney(k.ticket_medio_pa)}</strong><span class="form-hint">${k.pa} atend. / ${k.qnt_servicos} serviços</span></article>
            <article class="card bi-kpi-mini"><span class="eyebrow">Média/Dia & Hora</span><strong class="kpi-value mono">${formatMoney(k.tmd)}</strong><span class="form-hint">${formatMoney(dash.insights.custo_oportunidade_hora.valor_hora)}/h (${k.dt}d)</span></article>
          </section>

          <div class="bi-bento-stage">
            ${activeTab === 'dre' ? `
              <div class="bi-bento-2x2">
                <section class="card bi-card">
                  <div class="list-card-top">
                    <strong>Curva de Faturamento vs Meta (${fmtPct(g.atingimento_meta_pct)})</strong>
                    <span class="badge ${g.custos_fixos_pagos ? 'badge-ok' : 'badge-warn'}">${escapeHtml(g.mensagem_didatica)}</span>
                  </div>
                  ${global.CTI_BI_CHARTS.renderRevenueCurveSvg(g.curva_diaria, g.ponto_equilibrio)}
                </section>
                ${dreWidget.dreHtml}
                ${dreWidget.profitGoalHtml}
                <section class="card bi-card">
                  <div class="list-card-top"><strong>Dias Fortes da Oficina</strong><span class="form-hint">Receita média por dia da semana</span></div>
                  <div class="bi-card-scroll">${global.CTI_BI_CHARTS.renderWeekdayHeatmapHtml(dash.insights.mapa_calor_semana)}</div>
                </section>
              </div>
            ` : ''}

            ${activeTab === 'abc' ? `
              ${global.CTI_BI_CHARTS.renderAbcBarsHtml(dash.abc)}
              ${dispWidget.html}
            ` : ''}

            ${activeTab === 'battle' ? battleWidget.html : ''}

            ${activeTab === 'ops' ? global.CTI_BI_WIDGETS.renderOpsQualityTab(opsQuality, legacy, DOMAIN_LABELS) : ''}
          </div>
        </div>
      `;

      const reload = () => renderBiView(container);
      container.querySelector('#btn-bi-import')?.addEventListener('click', () => openImportModal(legacy.workspace_cti2025_disponivel, reload));
      container.querySelector('#btn-hist-reimport')?.addEventListener('click', () => openImportModal(legacy.workspace_cti2025_disponivel, reload));
      container.querySelector('#btn-bi-goals')?.addEventListener('click', () => openGoalsModal(state.settings?.monthly_goals || {}, reload));
      container.querySelector('#btn-bi-ai')?.addEventListener('click', () => openLocalAiModal(qs));

      for (const b of container.querySelectorAll('[data-bi-tab]')) {
        b.addEventListener('click', () => { activeTab = b.getAttribute('data-bi-tab'); reload(); });
      }
      for (const b of container.querySelectorAll('[data-ops-sub]')) {
        b.addEventListener('click', () => { global.CTI_BI_WIDGETS?.setOpsLeftTab?.(b.getAttribute('data-ops-sub')); reload(); });
      }
      container.querySelector('#bi-mode').addEventListener('change', (e) => { filterMode = e.target.value; reload(); });
      container.querySelector('#bi-year')?.addEventListener('change', (e) => { filterYear = Number(e.target.value); reload(); });
      container.querySelector('#bi-month')?.addEventListener('change', (e) => { filterMonth = Number(e.target.value); reload(); });
      container.querySelector('#bi-c-apply')?.addEventListener('click', () => {
        const s = container.querySelector('#bi-c-start').value;
        const e = container.querySelector('#bi-c-end').value;
        if (!s || !e) { Toast.show('Informe data inicial e data final.', 'warning'); return; }
        customStart = s; customEnd = e; reload();
      });
      dreWidget?.bind(container);
      dispWidget?.bind(container, reload);
      battleWidget?.bind(container, reload);
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  global.CTI_VIEW_BI = { renderBiView, openImportModal };
})(window);
