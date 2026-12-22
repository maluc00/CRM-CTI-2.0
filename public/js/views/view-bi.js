(function attachBiView(global) {
  'use strict';

  let activeTab = 'metas';
  let filterMode = 'MONTH';
  let filterYear = new Date().getFullYear();
  let filterMonth = new Date().getMonth() + 1;
  let filterQuarter = Math.ceil((new Date().getMonth() + 1) / 3);
  let filterSemester = new Date().getMonth() + 1 <= 6 ? 1 : 2;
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

  function buildQueryObj() {
    const obj = { mode: filterMode, year: filterYear, month: filterMonth };
    if (filterMode === 'QUARTER') obj.quarter = filterQuarter;
    if (filterMode === 'SEMESTER') obj.semester = filterSemester;
    if (filterMode === 'CUSTOM' && customStart && customEnd) {
      obj.start = customStart;
      obj.end = customEnd;
    }
    const dom = global.CTI_STATE?.state?.domainFilter;
    if (dom && dom !== 'ALL') obj.dominio = dom;
    return obj;
  }

  function buildQueryStr() {
    const obj = buildQueryObj();
    const qs = new URLSearchParams();
    Object.entries(obj).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    });
    return qs.toString();
  }

  function openImportModal(workspaceHasCti2025, onDone) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    let fileBase64 = '';
    let fileName = '';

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
            await global.CTI_API.put('/api/bi/goals', { faturamento_meta: faturamento, horas_jornada_dia: horas });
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

  function openLocalAiModal() {
    if (global.CTI_AI_ASSISTANT) {
      global.CTI_AI_ASSISTANT.open({ modulo: 'BI', query: buildQueryObj() });
      return;
    }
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
            if (!res.ok) out.innerHTML = `<p class="form-error">${escapeHtml(res.error || 'IA local indisponível.')}</p>`;
            else { out.className = 'ai-reply-box'; out.textContent = res.reply; }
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
      const target = state.navTabTarget.tab;
      if (target === 'historico') {
        activeTab = 'ops';
        global.CTI_BI_WIDGETS?.setOpsLeftTab?.('historico');
      } else if (target === 'dre') {
        activeTab = 'metas';
      } else if (target === 'battle') {
        activeTab = 'compare';
      } else {
        activeTab = target;
      }
      global.CTI_STATE.setState({ navTabTarget: null });
    }

    container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando BI & Planejamento...');

    try {
      const qs = buildQueryStr();
      const filterObj = buildQueryObj();
      const needsDash = activeTab === 'metas' || activeTab === 'abc' || activeTab === 'compare';
      const needsAnnual = activeTab === 'annual';
      const needsForecast = activeTab === 'forecast';
      const needsOps = activeTab === 'forecast' || activeTab === 'ops';
      const needsLegacy = activeTab === 'ops';

      const [dash, annualSummary, forecast, opsQuality, legacy, aiCfg] = await Promise.all([
        needsDash ? global.CTI_API.get(`/api/bi/dashboard?${qs}`) : Promise.resolve(null),
        needsAnnual ? global.CTI_API.get(`/api/bi/annual-summary?year=${encodeURIComponent(filterYear)}&dominio=${encodeURIComponent((global.CTI_STATE?.state?.domainFilter && global.CTI_STATE.state.domainFilter !== 'ALL') ? global.CTI_STATE.state.domainFilter : 'ALL')}`) : Promise.resolve(null),
        needsForecast ? global.CTI_API.get(`/api/bi/forecast?${qs}`) : Promise.resolve(null),
        needsOps ? global.CTI_API.get(`/api/bi/ops-quality?${qs}`) : Promise.resolve(null),
        needsLegacy ? global.CTI_API.get('/api/bi/legacy') : Promise.resolve(null),
        global.CTI_API.get('/api/ai-local/config').catch(() => ({ config: { enabled: false } }))
      ]);

      const anos = dash?.anos_disponiveis || annualSummary?.anos_disponiveis || [filterYear - 1, filterYear];
      const aiEnabled = Boolean(aiCfg?.config?.enabled);
      const showPeriodControls = activeTab !== 'compare' && activeTab !== 'annual';

      let tabWidget = null;
      let tabHtml = '';
      if (activeTab === 'metas' && dash) {
        tabWidget = global.CTI_BI_WIDGETS.renderGoalsAndRhythmTab(dash, filterObj);
        tabHtml = tabWidget.html;
      } else if (activeTab === 'abc' && dash) {
        tabWidget = global.CTI_BI_WIDGETS.renderDispersionAndWhatIf(dash, filterObj);
        tabHtml = tabWidget.html;
      } else if (activeTab === 'compare') {
        tabWidget = global.CTI_BI_COMPARE.renderCompareTab({ anosDisponiveis: anos, currentFilters: filterObj });
        tabHtml = tabWidget.html;
      } else if (activeTab === 'forecast') {
        tabWidget = global.CTI_BI_WIDGETS.renderForecastAndRadarTab({
          forecastData: forecast,
          opsData: opsQuality,
          onNavigateWhatsapp: () => { global.location.hash = '#whatsapp'; }
        });
        tabHtml = tabWidget.html;
      } else if (activeTab === 'annual' && annualSummary) {
        tabHtml = global.CTI_BI_ANNUAL ? global.CTI_BI_ANNUAL.renderHtml(annualSummary) : '';
      } else if (activeTab === 'ops') {
        tabHtml = global.CTI_BI_WIDGETS.renderOpsQualityTab(opsQuality, legacy, DOMAIN_LABELS);
      }

      const tabs = [
        ['metas', 'Ritmo & Metas'],
        ['annual', 'Resumo Anual'],
        ['abc', 'Preços & Simulador'],
        ['compare', 'Comparar'],
        ['forecast', 'Futuro & Radar'],
        ['ops', 'Oficina & Dados']
      ];

      container.innerHTML = `
        <div class="bi-shell">
          <section class="card bi-header-bar">
            <div class="module-tabs" style="border-bottom:none; padding-bottom:0;">
              ${tabs.map(([id, lbl]) => `
                <button type="button" class="module-tab-btn ${activeTab === id ? 'active' : ''}" data-bi-tab="${id}">${lbl}</button>
              `).join('')}
            </div>
            <div class="module-actions" style="gap:6px; flex-wrap:wrap;">
              ${activeTab === 'annual' ? `<select id="bi-year" class="form-select mono" style="width:86px; min-height:32px; padding:4px 8px;">${anos.map((y) => `<option value="${y}" ${Number(filterYear) === Number(y) ? 'selected' : ''}>${y}</option>`).join('')}</select>` : ''}
              ${showPeriodControls ? `
                <select id="bi-mode" class="form-select" style="width:132px; min-height:32px; padding:4px 8px;">
                  ${[['MONTH', 'Mensal'], ['QUARTER', 'Trimestral'], ['SEMESTER', 'Semestral'], ['YEAR', 'Anual'], ['ALL', 'Todo Histórico'], ['CUSTOM', 'Personalizado']].map(([m, l]) => `<option value="${m}" ${filterMode === m ? 'selected' : ''}>${l}</option>`).join('')}
                </select>
                ${filterMode !== 'ALL' && filterMode !== 'CUSTOM' ? `<select id="bi-year" class="form-select mono" style="width:80px; min-height:32px; padding:4px 8px;">${anos.map((y) => `<option value="${y}" ${Number(filterYear) === Number(y) ? 'selected' : ''}>${y}</option>`).join('')}</select>` : ''}
                ${filterMode === 'MONTH' ? `<select id="bi-month" class="form-select mono" style="width:76px; min-height:32px; padding:4px 8px;">${MONTHS_PT.map((lbl, idx) => `<option value="${idx + 1}" ${Number(filterMonth) === idx + 1 ? 'selected' : ''}>${lbl}</option>`).join('')}</select>` : ''}
                ${filterMode === 'QUARTER' ? `<select id="bi-quarter" class="form-select mono" style="width:86px; min-height:32px; padding:4px 8px;">${[1, 2, 3, 4].map((q) => `<option value="${q}" ${Number(filterQuarter) === q ? 'selected' : ''}>${q}º Trim.</option>`).join('')}</select>` : ''}
                ${filterMode === 'SEMESTER' ? `<select id="bi-semester" class="form-select mono" style="width:86px; min-height:32px; padding:4px 8px;">${[1, 2].map((s) => `<option value="${s}" ${Number(filterSemester) === s ? 'selected' : ''}>${s}º Sem.</option>`).join('')}</select>` : ''}
                ${filterMode === 'CUSTOM' ? `<input id="bi-c-start" class="form-control mono" style="width:128px; min-height:32px;" type="date" value="${customStart || dash?.periodo?.start || ''}" /><input id="bi-c-end" class="form-control mono" style="width:128px; min-height:32px;" type="date" value="${customEnd || dash?.periodo?.end || ''}" /><button type="button" class="btn btn-sm btn-accent" id="bi-c-apply">OK</button>` : ''}
              ` : ''}
              <button type="button" class="btn btn-sm" id="btn-bi-goals">Metas</button>
              ${aiEnabled ? '<button type="button" class="btn btn-sm" id="btn-bi-ai">IA</button>' : ''}
              <details class="bi-export-menu">
                <summary class="btn btn-sm">Exportar ▾</summary>
                <div class="bi-export-popover card">
                  <a href="/api/bi/export/pdf?${qs}" target="_blank" rel="noopener">PDF do Período</a>
                  <a href="/api/bi/export/xlsx?${qs}" target="_blank" rel="noopener">Planilha Excel (XLSX)</a>
                  <a href="/api/bi/export/csv?${qs}" target="_blank" rel="noopener">Dados CSV</a>
                </div>
              </details>
            </div>
          </section>

          <div class="bi-bento-stage">
            ${tabHtml}
          </div>
        </div>
      `;

      const reload = () => renderBiView(container);
      container.querySelector('#btn-hist-reimport')?.addEventListener('click', () => openImportModal(Boolean(legacy?.workspace_cti2025_disponivel), reload));
      container.querySelector('#btn-bi-goals')?.addEventListener('click', () => openGoalsModal(state.settings?.monthly_goals || {}, reload));
      container.querySelector('#btn-bi-ai')?.addEventListener('click', () => openLocalAiModal());

      for (const b of container.querySelectorAll('[data-bi-tab]')) {
        b.addEventListener('click', () => {
          activeTab = b.getAttribute('data-bi-tab');
          if (activeTab === 'compare') global.CTI_BI_COMPARE?.resetCache?.();
          reload();
        });
      }
      for (const b of container.querySelectorAll('[data-ops-sub]')) {
        b.addEventListener('click', () => { global.CTI_BI_WIDGETS?.setOpsLeftTab?.(b.getAttribute('data-ops-sub')); reload(); });
      }
      container.querySelector('#bi-mode')?.addEventListener('change', (e) => { filterMode = e.target.value; reload(); });
      container.querySelector('#bi-year')?.addEventListener('change', (e) => { filterYear = Number(e.target.value); reload(); });
      container.querySelector('#bi-month')?.addEventListener('change', (e) => { filterMonth = Number(e.target.value); reload(); });
      container.querySelector('#bi-quarter')?.addEventListener('change', (e) => { filterQuarter = Number(e.target.value); reload(); });
      container.querySelector('#bi-semester')?.addEventListener('change', (e) => { filterSemester = Number(e.target.value); reload(); });
      container.querySelector('#bi-c-apply')?.addEventListener('click', () => {
        const s = container.querySelector('#bi-c-start').value;
        const e = container.querySelector('#bi-c-end').value;
        if (!s || !e) { Toast.show('Informe data inicial e data final.', 'warning'); return; }
        customStart = s;
        customEnd = e;
        reload();
      });

      tabWidget?.bind?.(container, reload);
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  global.CTI_VIEW_BI = { renderBiView, openImportModal };
})(window);
