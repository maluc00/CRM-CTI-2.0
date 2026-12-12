(function attachBiView(global) {
  'use strict';

  let activeTab = 'dre';
  let filterMode = 'YEAR';
  let filterYear = new Date().getFullYear();
  let filterMonth = new Date().getMonth() + 1;
  let customStart = '';
  let customEnd = '';

  function formatMoney(v) {
    return `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function buildQueryStr() {
    const qs = new URLSearchParams({ mode: filterMode, year: String(filterYear), month: String(filterMonth) });
    if (filterMode === 'CUSTOM' && customStart && customEnd) {
      qs.set('start', customStart);
      qs.set('end', customEnd);
    }
    return qs.toString();
  }

  function openImportModal(workspaceHasCti2025, onDone) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    let fileBase64 = '';
    let fileName = '';
    let lastPreview = null;

    ModalManager.open({
      size: 'md',
      title: 'Importar Dados Historicos (CTI2025 / Planilhas)',
      subtitle: 'Extrai apenas dados uteis de qualquer periodo e vincula ao usuario "historico"',
      bodyHtml: `
        <div class="auth-form">
          <div class="import-dropzone">
            <strong>Fonte da Planilha (.xlsx ou .csv)</strong>
            ${workspaceHasCti2025 ? `
              <button type="button" class="btn btn-accent" id="imp-use-workspace">Usar CTI2025.xlsx do Workspace (1 clique)</button>
            ` : '<p class="form-hint">Selecione um arquivo .xlsx ou .csv no botao abaixo.</p>'}
            <input id="imp-file-input" class="form-control" type="file" accept=".xlsx,.csv" />
            <span id="imp-file-label" class="form-hint mono">${workspaceHasCti2025 ? 'Pronto: CTI2025.xlsx detectado ou escolha outro arquivo.' : 'Nenhum arquivo selecionado.'}</span>
          </div>

          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="imp-start">Filtrar Data Inicio (opcional)</label>
              <input id="imp-start" class="form-control mono" type="date" />
            </div>
            <div class="form-group">
              <label class="form-label" for="imp-end">Filtrar Data Fim (opcional)</label>
              <input id="imp-end" class="form-control mono" type="date" />
            </div>
          </div>
          <p class="form-hint">Deixe as datas vazias para importar <strong>todos os periodos</strong> encontrados na planilha para o usuario "historico".</p>

          <div id="imp-result-box"></div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn" data-imp-cancel>Fechar</button>
        <button type="button" class="btn" id="imp-btn-dry">Simular (Dry-Run)</button>
        <button type="button" class="btn btn-accent" id="imp-btn-go">Importar para Usuario Historico</button>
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

        win.querySelector('#imp-use-workspace')?.addEventListener('click', async () => {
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
          resBox.innerHTML = '<p class="form-hint">Processando planilha e higienizando registros...</p>';
          try {
            const res = await global.CTI_API.post('/api/bi/import', body);
            lastPreview = res;
            const years = Object.values(res.ano_summary || {});
            resBox.innerHTML = `
              <div class="card card-pad auth-form" style="gap:6px;">
                <strong>${res.dry_run ? 'Simulacao concluida' : 'Importado para usuario "historico"!'}</strong>
                <span class="form-hint">Periodos: <strong class="mono">${res.periodos_importados}</strong> | Linhas lidas: <strong class="mono">${res.linhas_lidas}</strong> | Higienizacoes: <strong class="mono">${res.relatorio_higienizacao.length}</strong></span>
                ${years.map((y) => `<div class="list-card-top"><span>Ano ${y.ano} (${y.meses} mes/dom)</span><strong class="mono">${formatMoney(y.receita_bruta)} | PA: ${y.pa}</strong></div>`).join('')}
              </div>
            `;
            if (!dryRun) {
              Toast.show(`Importacao concluida (${res.periodos_importados} periodos -> historico).`, 'ok', 4200);
              if (onDone) onDone(res);
              ctrl.close();
            }
          } catch (err) {
            resBox.innerHTML = `<p class="form-error">${escapeHtml(err.message)}</p>`;
          }
        }

        win.querySelector('[data-imp-cancel]').addEventListener('click', () => ctrl.close());
        win.querySelector('#imp-btn-dry').addEventListener('click', () => runImport(true));
        win.querySelector('#imp-btn-go').addEventListener('click', () => runImport(false));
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
            <input id="g-fat" class="form-control mono" type="number" step="100" value="${goals.faturamento_meta || 18000}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="g-hrs">Horas de Bancada por Dia</label>
            <input id="g-hrs" class="form-control mono" type="number" min="1" max="24" value="${goals.horas_jornada_dia || 8}" />
          </div>
        </div>
      `,
      footerHtml: `<button type="button" class="btn" data-g-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-g-save>Salvar Metas</button>`,
      onMount: (win, ctrl) => {
        win.querySelector('[data-g-cancel]').addEventListener('click', () => ModalManager.closeTop());
        win.querySelector('[data-g-save]').addEventListener('click', async () => {
          try {
            await global.CTI_API.put('/api/bi/goals', {
              faturamento_meta: Number(win.querySelector('#g-fat').value || 18000),
              horas_jornada_dia: Number(win.querySelector('#g-hrs').value || 8)
            });
            ctrl.markClean();
            ctrl.close();
            Toast.show('Metas salvas.', 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });
      }
    });
  }

  function openLocalAiModal(queryStr) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    ModalManager.open({
      size: 'md',
      title: 'Analise Assistida por IA Local',
      subtitle: 'Envia apenas totais anonimizados (zero PII) para Ollama / LM Studio',
      bodyHtml: `
        <div class="auth-form">
          <div class="form-group">
            <label class="form-label" for="ai-q">Pergunta ou Foco da Analise</label>
            <input id="ai-q" class="form-control" type="text" placeholder="Ex: Quais servicos merecem reajuste ou combo?" />
          </div>
          <div id="ai-out-box" class="empty-state"><span>Clique em Gerar Leitura para consultar o modelo local.</span></div>
        </div>
      `,
      footerHtml: `<button type="button" class="btn" data-ai-close>Fechar</button><button type="button" class="btn btn-accent" id="ai-run-btn">Gerar Leitura</button>`,
      onMount: (win, ctrl) => {
        win.querySelector('[data-ai-close]').addEventListener('click', () => ctrl.close());
        const out = win.querySelector('#ai-out-box');
        win.querySelector('#ai-run-btn').addEventListener('click', async () => {
          out.className = 'card card-pad';
          out.textContent = 'Consultando servidor de IA local...';
          try {
            const res = await global.CTI_API.post('/api/ai-local/analyze', {
              custom_question: win.querySelector('#ai-q').value.trim(),
              query: { mode: filterMode, year: filterYear, month: filterMonth, start: customStart || undefined, end: customEnd || undefined }
            });
            if (!res.ok) {
              out.innerHTML = `<p class="form-error">${escapeHtml(res.error || 'IA local indisponivel.')}</p>`;
            } else {
              out.className = 'ai-reply-box';
              out.textContent = res.reply;
            }
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });
      }
    });
  }

  async function renderBiView(container) {
    const { escapeHtml, Toast } = global.CTI_UI;
    const { state } = global.CTI_STATE;
    container.innerHTML = `<div class="card card-pad"><p class="form-hint">Calculando Super BI & DRE...</p></div>`;

    try {
      const qs = buildQueryStr();
      const [dash, forecast, legacy, aiCfg] = await Promise.all([
        global.CTI_API.get(`/api/bi/dashboard?${qs}`),
        global.CTI_API.get(`/api/bi/forecast?${qs}`),
        global.CTI_API.get('/api/bi/legacy'),
        global.CTI_API.get('/api/ai-local/config')
      ]);

      const k = dash.kpis;
      const g = dash.goals_breakeven;
      const anos = dash.anos_disponiveis || [filterYear];
      const aiEnabled = Boolean(aiCfg.config && aiCfg.config.enabled);

      container.innerHTML = `
        <div class="module-header">
          <div>
            <p class="eyebrow">Modo Gestao - Inteligencia (${escapeHtml(dash.periodo.label)})</p>
            <h1 class="module-title">Super BI, DRE & Analise Historica</h1>
            <p class="module-subtitle">Unifica operacao ao vivo + dados importados no usuario "historico".</p>
          </div>
          <div class="module-actions">
            <button type="button" class="btn btn-accent" id="btn-bi-import">Importar Planilha (CTI2025)</button>
            <button type="button" class="btn" id="btn-bi-goals">Metas</button>
            ${aiEnabled ? '<button type="button" class="btn" id="btn-bi-ai">Analisar IA Local</button>' : ''}
            <a class="btn btn-sm" href="/api/bi/export/pdf?${qs}" target="_blank" rel="noopener">PDF</a>
            <a class="btn btn-sm" href="/api/bi/export/xlsx?${qs}" target="_blank" rel="noopener">XLSX</a>
            <a class="btn btn-sm" href="/api/bi/export/csv?${qs}" target="_blank" rel="noopener">CSV</a>
          </div>
        </div>

        <section class="card card-pad bi-filter-bar">
          <div class="module-actions">
            <select id="bi-mode" class="form-select">
              ${[
                ['MONTH', 'Mensal'],
                ['QUARTER', 'Trimestre'],
                ['SEMESTER', 'Semestre'],
                ['YEAR', 'Anual'],
                ['ALL', 'Todo Historico'],
                ['CUSTOM', 'Personalizado']
              ].map(([m, l]) => `<option value="${m}" ${filterMode === m ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
            ${filterMode !== 'ALL' && filterMode !== 'CUSTOM' ? `
              <select id="bi-year" class="form-select mono">
                ${anos.map((y) => `<option value="${y}" ${Number(filterYear) === Number(y) ? 'selected' : ''}>${y}</option>`).join('')}
              </select>
            ` : ''}
            ${filterMode === 'MONTH' ? `
              <select id="bi-month" class="form-select mono">
                ${Array.from({ length: 12 }, (_, i) => i + 1).map((m) => `<option value="${m}" ${Number(filterMonth) === m ? 'selected' : ''}>Mes ${m}</option>`).join('')}
              </select>
            ` : ''}
            ${filterMode === 'CUSTOM' ? `
              <input id="bi-c-start" class="form-control mono" type="date" value="${customStart || dash.periodo.start}" />
              <input id="bi-c-end" class="form-control mono" type="date" value="${customEnd || dash.periodo.end}" />
              <button type="button" class="btn btn-sm btn-accent" id="bi-c-apply">Aplicar</button>
            ` : ''}
          </div>
          <span class="badge mono">${escapeHtml(dash.periodo.start)} -> ${escapeHtml(dash.periodo.end)}</span>
        </section>

        <section class="kpi-grid">
          <article class="card kpi-card"><span class="eyebrow">Receita Bruta</span><strong class="kpi-value mono">${formatMoney(k.receita_bruta)}</strong><span class="kpi-foot">Liquida: ${formatMoney(k.receita_liquida)}</span></article>
          <article class="card kpi-card"><span class="eyebrow">Lucro Liquido Real</span><strong class="kpi-value mono">${formatMoney(k.lucro_liquido_real)}</strong><span class="kpi-foot">BOM: ${formatMoney(k.custo_bom_total)} | Nao-Qual.: ${formatMoney(k.custo_nao_qualidade)}</span></article>
          <article class="card kpi-card"><span class="eyebrow">Atendimentos (P.A / QNT)</span><strong class="kpi-value mono">${k.pa} / ${k.qnt_servicos}</strong><span class="kpi-foot">Ticket Medio: ${formatMoney(k.ticket_medio_pa)}</span></article>
          <article class="card kpi-card"><span class="eyebrow">TMD & Valor Hora</span><strong class="kpi-value mono">${formatMoney(k.tmd)}</strong><span class="kpi-foot">${formatMoney(dash.insights.custo_oportunidade_hora.valor_hora)}/h (${k.dt}d)</span></article>
        </section>

        <div class="module-tabs">
          <button type="button" class="module-tab-btn ${activeTab === 'dre' ? 'active' : ''}" data-bi-tab="dre">DRE, Break-Even & Calor</button>
          <button type="button" class="module-tab-btn ${activeTab === 'abc' ? 'active' : ''}" data-bi-tab="abc">Curva ABC & Simulador</button>
          <button type="button" class="module-tab-btn ${activeTab === 'forecast' ? 'active' : ''}" data-bi-tab="forecast">Forecast & Ruptura (${forecast.ruptura_insumos.length})</button>
          <button type="button" class="module-tab-btn ${activeTab === 'historico' ? 'active' : ''}" data-bi-tab="historico">Usuario Historico (${legacy.periodos.length})</button>
        </div>

        ${activeTab === 'dre' ? `
          <section class="card card-pad auth-form">
            <div class="list-card-top">
              <strong>Curva Acumulada vs Meta (${g.atingimento_meta_pct}%)</strong>
              <span class="badge ${g.custos_fixos_pagos ? 'badge-ok' : 'badge-warn'}">${escapeHtml(g.mensagem_didatica)}</span>
            </div>
            ${global.CTI_BI_CHARTS.renderRevenueCurveSvg(g.curva_diaria, g.ponto_equilibrio)}
          </section>
          <section class="card card-pad auth-form">
            <strong>Mapa de Calor Semanal (Dia de Pico da Oficina)</strong>
            ${global.CTI_BI_CHARTS.renderWeekdayHeatmapHtml(dash.insights.mapa_calor_semana)}
          </section>
        ` : ''}

        ${activeTab === 'abc' ? `
          ${global.CTI_BI_CHARTS.renderAbcBarsHtml(dash.abc)}
          <section class="card card-pad auth-form">
            <strong>Simulador Rapido de Reajuste de Preco</strong>
            <div class="module-actions">
              <input id="sim-delta" class="form-control mono" style="max-width:160px;" type="number" step="5" value="5" />
              <button type="button" class="btn btn-accent btn-sm" id="sim-run-btn">Simular +R$ por Servico</button>
              <span id="sim-out" class="form-hint"></span>
            </div>
          </section>
          <section class="card"><div class="table-wrap"><table class="data-table">
            <thead><tr><th>Cls</th><th>Servico / Item</th><th>QNT</th><th>Receita</th><th>Lucro Liq.</th><th>Acum%</th></tr></thead>
            <tbody>
              ${dash.abc.itens.slice(0, 30).map((it) => `
                <tr>
                  <td><span class="badge ${it.classe === 'A' ? 'badge-ok' : ''}">${it.classe}</span></td>
                  <td><strong>${escapeHtml(it.servico)}</strong></td>
                  <td class="mono">${it.qnt}</td>
                  <td class="mono">${formatMoney(it.receita)}</td>
                  <td class="mono">${formatMoney(it.lucro_liquido)}</td>
                  <td class="mono">${it.pct_acumulado}%</td>
                </tr>
              `).join('') || '<tr><td colspan="6" class="form-hint">Sem itens no periodo.</td></tr>'}
            </tbody>
          </table></div></section>
        ` : ''}

        ${activeTab === 'forecast' ? `
          <section class="abc-summary-grid">
            ${['conservador', 'realista', 'otimista'].map((kSc) => {
              const sc = forecast.cenarios[kSc];
              return `
                <article class="card card-pad">
                  <span class="eyebrow">Cenario ${escapeHtml(sc.label)}</span>
                  <strong class="kpi-value mono">${formatMoney(sc.receita_projetada)}</strong>
                  <span class="form-hint mono">PA est: ${sc.pa_projetado} | vs Meta: ${sc.variacao_vs_meta}%</span>
                </article>
              `;
            }).join('')}
          </section>
          <section class="card"><div class="table-wrap"><table class="data-table">
            <thead><tr><th>Insumo / Produto</th><th>Estoque</th><th>Consumo/Dia</th><th>Dias Restantes</th><th>Status</th></tr></thead>
            <tbody>
              ${forecast.ruptura_insumos.map((r) => `
                <tr>
                  <td><strong>${escapeHtml(r.nome)}</strong></td>
                  <td class="mono">${r.estoque_atual} ${escapeHtml(r.unidade)}</td>
                  <td class="mono">${r.consumo_diario}</td>
                  <td class="mono">${r.dias_restantes === null ? '-' : `${r.dias_restantes}d`}</td>
                  <td><span class="badge ${r.nivel === 'CRITICO' ? 'badge-danger' : (r.nivel === 'ATENCAO' ? 'badge-warn' : 'badge-ok')}">${r.nivel}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table></div></section>
        ` : ''}

        ${activeTab === 'historico' ? `
          <section class="card card-pad auth-form">
            <div class="list-card-top">
              <div>
                <strong>Usuario Destino: "${escapeHtml(legacy.cliente_historico?.nome || 'Historico')}"</strong>
                <p class="form-hint">LTV Consolidado: <strong class="mono">${formatMoney(legacy.cliente_historico?.ltv_acumulado || 0)}</strong> | Atendimentos (P.A): <strong class="mono">${legacy.cliente_historico?.total_os || 0}</strong></p>
              </div>
              <button type="button" class="btn btn-sm btn-accent" id="btn-hist-reimport">Nova Importacao</button>
            </div>
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>Periodo</th><th>Dominio</th><th>Fonte</th><th>Receita</th><th>P.A</th><th>QNT</th><th>TMD</th></tr></thead>
              <tbody>
                ${legacy.periodos.map((p) => `
                  <tr>
                    <td class="mono"><strong>${escapeHtml(p.codigo_periodo)}</strong></td>
                    <td><span class="badge">${escapeHtml(p.dominio)}</span></td>
                    <td class="form-hint">${escapeHtml(p.fonte_arquivo)}</td>
                    <td class="mono">${formatMoney(p.receita_bruta)}</td>
                    <td class="mono">${p.pessoas_atendidas_pa}</td>
                    <td class="mono">${p.quantidade_servicos_qnt}</td>
                    <td class="mono">${formatMoney(p.tmd)}</td>
                  </tr>
                `).join('') || '<tr><td colspan="7" class="form-hint">Nenhum periodo importado ainda. Clique em "Importar Planilha (CTI2025)" acima.</td></tr>'}
              </tbody>
            </table></div>
          </section>
        ` : ''}
      `;

      const reload = () => renderBiView(container);
      container.querySelector('#btn-bi-import').addEventListener('click', () => openImportModal(legacy.workspace_cti2025_disponivel, reload));
      container.querySelector('#btn-hist-reimport')?.addEventListener('click', () => openImportModal(legacy.workspace_cti2025_disponivel, reload));
      container.querySelector('#btn-bi-goals').addEventListener('click', () => openGoalsModal(state.settings?.monthly_goals || {}, reload));
      container.querySelector('#btn-bi-ai')?.addEventListener('click', () => openLocalAiModal(qs));

      for (const b of container.querySelectorAll('[data-bi-tab]')) {
        b.addEventListener('click', () => { activeTab = b.getAttribute('data-bi-tab'); reload(); });
      }
      container.querySelector('#bi-mode').addEventListener('change', (e) => { filterMode = e.target.value; reload(); });
      container.querySelector('#bi-year')?.addEventListener('change', (e) => { filterYear = Number(e.target.value); reload(); });
      container.querySelector('#bi-month')?.addEventListener('change', (e) => { filterMonth = Number(e.target.value); reload(); });
      container.querySelector('#bi-c-apply')?.addEventListener('click', () => {
        customStart = container.querySelector('#bi-c-start').value;
        customEnd = container.querySelector('#bi-c-end').value;
        reload();
      });
      container.querySelector('#sim-run-btn')?.addEventListener('click', async () => {
        try {
          const sim = await global.CTI_API.post('/api/bi/simulate', {
            delta_reais: Number(container.querySelector('#sim-delta').value || 0),
            query: { mode: filterMode, year: filterYear, month: filterMonth }
          });
          container.querySelector('#sim-out').textContent = sim.frase_didatica;
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  global.CTI_VIEW_BI = { renderBiView, openImportModal };
})(window);
