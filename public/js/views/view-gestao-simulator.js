(function attachGestaoSimulatorView(global) {
  'use strict';

  function fmtInt(n) {
    return Number(n || 0).toLocaleString('pt-BR');
  }

  function estimateOrders(p) {
    const now = new Date();
    const sy = Number(p.start_year || now.getFullYear());
    const ey = Number(p.end_year || now.getFullYear());
    let workingDays = 0;
    let total = 0;
    for (let y = sy; y <= ey; y += 1) {
      const daysInYear = y === now.getFullYear() ? Math.min(312, Math.max(20, Math.round((now.getMonth() + now.getDate() / 30) * 26))) : 312;
      const growth = Math.pow(1 + Number(p.crescimento_anual_pct || 0) / 100, y - sy);
      workingDays += daysInYear;
      total += daysInYear * Number(p.os_por_dia || 5) * growth;
    }
    const reworks = total * (Number(p.taxa_retrabalho_pct || 0) / 100);
    return { workingDays, total: Math.min(50000, Math.round(total + reworks)) };
  }

  function randomSeed() {
    return `sim-${Math.random().toString(36).slice(2, 8)}`;
  }

  async function renderSimulatorTab(container, opts = {}) {
    const { escapeHtml, ActionDialog, Toast } = global.CTI_UI;
    container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando motor de simulação...');

    let status;
    try {
      status = await global.CTI_API.get('/api/system/simulator/status');
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
      return;
    }

    const presets = status.presets || {};
    const curYear = new Date().getFullYear();
    const yearOpts = [];
    for (let y = curYear - 6; y <= curYear; y += 1) yearOpts.push(y);

    const saved = status.marker?.params || presets.healthy || {};
    const draft = {
      seed: saved.seed || randomSeed(),
      start_year: saved.start_year ?? (curYear - 1),
      end_year: saved.end_year ?? curYear,
      clientes: saved.clientes ?? 180,
      os_por_dia: saved.os_por_dia ?? 7,
      crescimento_anual_pct: saved.crescimento_anual_pct ?? 18,
      dominio_modo: saved.dominio_modo || 'AMBOS',
      pct_optica: saved.pct_optica ?? 70,
      taxa_fieis_pct: saved.taxa_fieis_pct ?? 55,
      taxa_retrabalho_pct: saved.taxa_retrabalho_pct ?? 4,
      taxa_cortesia_pct: saved.taxa_cortesia_pct ?? 3,
      taxa_cancelamento_pct: saved.taxa_cancelamento_pct ?? 4,
      custo_fixo_mensal: saved.custo_fixo_mensal ?? 3800,
      incluir_parceiros: saved.incluir_parceiros !== false,
      incluir_alertas: saved.incluir_alertas !== false
    };

    const sum = status.marker?.summary || null;

    container.innerHTML = `
      <div class="settings-subbar">
        <div>
          <h2 class="settings-subbar-title" style="margin:0;">Motor Procedural de Simulação (Sandbox)</h2>
          <p class="form-hint" style="margin:2px 0 0;">Gera anos de clientes, ordens, caixa, DRE, estoque e alertas em um <strong>banco separado (cti_demo.db)</strong> sem tocar nos dados reais.</p>
        </div>
        <span class="badge ${status.active ? 'badge-warn' : 'badge-ok'}">${status.active ? 'Modo Simulação Ativo' : 'Dados Reais'}</span>
      </div>

      ${status.active && sum ? `
        <section class="card card-pad" style="border-color:var(--status-warn-border); background:var(--status-warn-soft); display:flex; flex-direction:column; gap:10px; margin-bottom:12px;">
          <div class="list-card-top" style="flex-wrap:wrap; gap:8px;">
            <div>
              <strong>Cenário fictício em uso</strong>
              <p class="form-hint" style="margin:2px 0 0;">Gerado em ${escapeHtml(new Date(status.marker.generated_at).toLocaleString('pt-BR'))} · Seed: <span class="mono">${escapeHtml(draft.seed)}</span> · Tamanho: <span class="mono">${status.demo_size_mb} MB</span> · Tempo: <span class="mono">${sum.duracao_ms} ms</span></p>
            </div>
            <div class="module-actions" style="gap:8px;">
              <button type="button" class="btn btn-accent" id="btn-sim-exit">Voltar aos Dados Reais</button>
              <button type="button" class="btn btn-danger" id="btn-sim-delete">Apagar Banco Demo</button>
            </div>
          </div>
          <div class="dos-stats-strip">
            <div class="dos-stat"><span class="eyebrow">Clientes</span><strong class="mono">${fmtInt(sum.clientes)}</strong></div>
            <div class="dos-stat"><span class="eyebrow">Ordens (${fmtInt(sum.meses)} meses)</span><strong class="mono">${fmtInt(sum.ordens)}${sum.atingiu_limite ? ' (limite)' : ''}</strong></div>
            <div class="dos-stat"><span class="eyebrow">Retrabalhos</span><strong class="mono">${fmtInt(sum.retrabalhos)}</strong></div>
            <div class="dos-stat"><span class="eyebrow">Lançamentos Caixa</span><strong class="mono">${fmtInt(sum.lancamentos_caixa)}</strong></div>
          </div>
        </section>
      ` : (status.demo_exists ? `
        <section class="card card-pad" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
          <span class="form-hint">Existe um banco demo salvo (<span class="mono">${status.demo_size_mb} MB</span>). Você pode gerar um novo ou apagar.</span>
          <button type="button" class="btn btn-sm btn-danger" id="btn-sim-delete">Apagar Banco Demo</button>
        </section>
      ` : '')}

      <section class="card card-pad auth-form" style="gap:14px;">
        <div class="list-card-top" style="flex-wrap:wrap; gap:8px;">
          <strong style="margin:0;">Perfis Prontos (1 clique)</strong>
          <div class="bi-preset-pills">
            ${Object.entries(presets).map(([id, pr]) => `
              <button type="button" class="bi-pill-btn ${id === 'extreme' ? 'is-stress' : ''}" data-sim-preset="${id}">${escapeHtml(pr.label)}</button>
            `).join('')}
          </div>
        </div>

        <div class="grid-3" style="display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:10px;">
          <div class="form-group">
            <label class="form-label" for="sim-start-y">Ano inicial</label>
            <select id="sim-start-y" class="form-select mono">${yearOpts.map((y) => `<option value="${y}" ${draft.start_year === y ? 'selected' : ''}>${y}</option>`).join('')}</select>
          </div>
          <div class="form-group">
            <label class="form-label" for="sim-end-y">Ano final</label>
            <select id="sim-end-y" class="form-select mono">${yearOpts.map((y) => `<option value="${y}" ${draft.end_year === y ? 'selected' : ''}>${y}</option>`).join('')}</select>
          </div>
          <div class="form-group">
            <label class="form-label" for="sim-dom">Domínio</label>
            <select id="sim-dom" class="form-select">
              <option value="AMBOS" ${draft.dominio_modo === 'AMBOS' ? 'selected' : ''}>Ambos (Óptica + Cutelaria)</option>
              <option value="OPTICA" ${draft.dominio_modo === 'OPTICA' ? 'selected' : ''}>Só Óptica</option>
              <option value="CUTELARIA" ${draft.dominio_modo === 'CUTELARIA' ? 'selected' : ''}>Só Cutelaria</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="sim-seed">Semente (Seed)</label>
            <div style="display:flex; gap:6px;">
              <input id="sim-seed" class="form-control mono" type="text" value="${escapeHtml(draft.seed)}" />
              <button type="button" class="btn btn-sm" id="btn-sim-rand" title="Gerar nova semente">Aleat.</button>
            </div>
          </div>
        </div>

        <div class="grid-2" style="gap:12px;">
          <label class="bi-slider-row">
            <div class="list-card-top"><span>Quantidade de clientes</span><strong id="lbl-sim-cli" class="mono">${draft.clientes}</strong></div>
            <input id="sim-cli" class="bi-range-input" type="range" min="20" max="2000" step="10" value="${draft.clientes}" />
          </label>
          <label class="bi-slider-row">
            <div class="list-card-top"><span>Média de OS por dia útil</span><strong id="lbl-sim-os" class="mono">${draft.os_por_dia}</strong></div>
            <input id="sim-os" class="bi-range-input" type="range" min="1" max="50" step="1" value="${draft.os_por_dia}" />
          </label>
          <label class="bi-slider-row">
            <div class="list-card-top"><span>Crescimento anual</span><strong id="lbl-sim-grow" class="mono">${draft.crescimento_anual_pct >= 0 ? '+' : ''}${draft.crescimento_anual_pct}%</strong></div>
            <input id="sim-grow" class="bi-range-input" type="range" min="-25" max="60" step="1" value="${draft.crescimento_anual_pct}" />
          </label>
          <label class="bi-slider-row">
            <div class="list-card-top"><span>Custo fixo mensal base</span><strong id="lbl-sim-fix" class="mono">R$ ${fmtInt(draft.custo_fixo_mensal)}</strong></div>
            <input id="sim-fix" class="bi-range-input" type="range" min="0" max="25000" step="200" value="${draft.custo_fixo_mensal}" />
          </label>
          <label class="bi-slider-row">
            <div class="list-card-top"><span>% clientes fiéis / recorrentes</span><strong id="lbl-sim-loyal" class="mono">${draft.taxa_fieis_pct}%</strong></div>
            <input id="sim-loyal" class="bi-range-input" type="range" min="10" max="90" step="1" value="${draft.taxa_fieis_pct}" />
          </label>
          <label class="bi-slider-row">
            <div class="list-card-top"><span>% retrabalho / garantia</span><strong id="lbl-sim-rw" class="mono">${draft.taxa_retrabalho_pct}%</strong></div>
            <input id="sim-rw" class="bi-range-input" type="range" min="0" max="20" step="1" value="${draft.taxa_retrabalho_pct}" />
          </label>
          <label class="bi-slider-row">
            <div class="list-card-top"><span>% cortesias</span><strong id="lbl-sim-cort" class="mono">${draft.taxa_cortesia_pct}%</strong></div>
            <input id="sim-cort" class="bi-range-input" type="range" min="0" max="15" step="1" value="${draft.taxa_cortesia_pct}" />
          </label>
          <label class="bi-slider-row">
            <div class="list-card-top"><span>% cancelamentos</span><strong id="lbl-sim-canc" class="mono">${draft.taxa_cancelamento_pct}%</strong></div>
            <input id="sim-canc" class="bi-range-input" type="range" min="0" max="15" step="1" value="${draft.taxa_cancelamento_pct}" />
          </label>
        </div>

        <div class="cli-badge-toggles" style="flex-direction:row; flex-wrap:wrap; gap:16px;">
          <label class="cli-chk-line"><input type="checkbox" id="sim-partners" ${draft.incluir_parceiros ? 'checked' : ''} /><span>Incluir parceiros & comissões</span></label>
          <label class="cli-chk-line"><input type="checkbox" id="sim-alerts" ${draft.incluir_alertas ? 'checked' : ''} /><span>Gerar alertas (ruptura, revisão e contas pendentes)</span></label>
        </div>

        <div class="list-card-top" style="flex-wrap:wrap; gap:10px; padding-top:6px; border-top:1px solid var(--border-subtle);">
          <span id="sim-estimate" class="form-hint mono">Estimativa: ...</span>
          <button type="button" class="btn btn-accent" id="btn-sim-generate">${status.active ? 'Regenerar Simulação' : 'Gerar & Entrar na Simulação'}</button>
        </div>
      </section>
    `;

    const readForm = () => ({
      seed: container.querySelector('#sim-seed').value.trim() || randomSeed(),
      start_year: Number(container.querySelector('#sim-start-y').value),
      end_year: Math.max(Number(container.querySelector('#sim-start-y').value), Number(container.querySelector('#sim-end-y').value)),
      dominio_modo: container.querySelector('#sim-dom').value,
      clientes: Number(container.querySelector('#sim-cli').value),
      os_por_dia: Number(container.querySelector('#sim-os').value),
      crescimento_anual_pct: Number(container.querySelector('#sim-grow').value),
      custo_fixo_mensal: Number(container.querySelector('#sim-fix').value),
      taxa_fieis_pct: Number(container.querySelector('#sim-loyal').value),
      taxa_retrabalho_pct: Number(container.querySelector('#sim-rw').value),
      taxa_cortesia_pct: Number(container.querySelector('#sim-cort').value),
      taxa_cancelamento_pct: Number(container.querySelector('#sim-canc').value),
      incluir_parceiros: container.querySelector('#sim-partners').checked,
      incluir_alertas: container.querySelector('#sim-alerts').checked
    });

    const syncLabels = () => {
      const f = readForm();
      container.querySelector('#lbl-sim-cli').textContent = fmtInt(f.clientes);
      container.querySelector('#lbl-sim-os').textContent = String(f.os_por_dia);
      container.querySelector('#lbl-sim-grow').textContent = `${f.crescimento_anual_pct >= 0 ? '+' : ''}${f.crescimento_anual_pct}%`;
      container.querySelector('#lbl-sim-fix').textContent = `R$ ${fmtInt(f.custo_fixo_mensal)}`;
      container.querySelector('#lbl-sim-loyal').textContent = `${f.taxa_fieis_pct}%`;
      container.querySelector('#lbl-sim-rw').textContent = `${f.taxa_retrabalho_pct}%`;
      container.querySelector('#lbl-sim-cort').textContent = `${f.taxa_cortesia_pct}%`;
      container.querySelector('#lbl-sim-canc').textContent = `${f.taxa_cancelamento_pct}%`;
      const est = estimateOrders(f);
      container.querySelector('#sim-estimate').textContent = `Estimativa: ~${fmtInt(est.total)} OS em ${fmtInt(est.workingDays)} dias úteis (teto ${fmtInt(status.max_orders_cap || 50000)})`;
    };

    const applyPresetToDom = (pr) => {
      container.querySelector('#sim-start-y').value = String(pr.start_year);
      container.querySelector('#sim-end-y').value = String(pr.end_year);
      container.querySelector('#sim-dom').value = pr.dominio_modo;
      container.querySelector('#sim-cli').value = String(pr.clientes);
      container.querySelector('#sim-os').value = String(pr.os_por_dia);
      container.querySelector('#sim-grow').value = String(pr.crescimento_anual_pct);
      container.querySelector('#sim-fix').value = String(pr.custo_fixo_mensal);
      container.querySelector('#sim-loyal').value = String(pr.taxa_fieis_pct);
      container.querySelector('#sim-rw').value = String(pr.taxa_retrabalho_pct);
      container.querySelector('#sim-cort').value = String(pr.taxa_cortesia_pct);
      container.querySelector('#sim-canc').value = String(pr.taxa_cancelamento_pct);
      container.querySelector('#sim-partners').checked = Boolean(pr.incluir_parceiros);
      container.querySelector('#sim-alerts').checked = Boolean(pr.incluir_alertas);
      syncLabels();
    };

    container.querySelectorAll('input, select').forEach((el) => el.addEventListener('input', syncLabels));
    container.querySelectorAll('input, select').forEach((el) => el.addEventListener('change', syncLabels));
    container.querySelector('#btn-sim-rand')?.addEventListener('click', () => {
      container.querySelector('#sim-seed').value = randomSeed();
    });
    for (const b of container.querySelectorAll('[data-sim-preset]')) {
      b.addEventListener('click', () => {
        const pr = presets[b.getAttribute('data-sim-preset')];
        if (pr) applyPresetToDom(pr);
      });
    }

    const genBtn = container.querySelector('#btn-sim-generate');
    genBtn?.addEventListener('click', async () => {
      const payload = readForm();
      genBtn.disabled = true;
      genBtn.textContent = 'Gerando cenário...';
      try {
        const res = await global.CTI_API.post('/api/system/simulator/generate', payload);
        Toast.show(`Simulação pronta: ${fmtInt(res.marker?.summary?.ordens || 0)} OS geradas em ${res.marker?.summary?.duracao_ms || 0}ms!`, 'ok', 5000);
        global.CTI_APP_SIM_BANNER?.(true);
        renderSimulatorTab(container, opts);
      } catch (err) {
        Toast.show(err.message, 'danger');
        genBtn.disabled = false;
        genBtn.textContent = status.active ? 'Regenerar Simulação' : 'Gerar & Entrar na Simulação';
      }
    });

    container.querySelector('#btn-sim-exit')?.addEventListener('click', async () => {
      try {
        await global.CTI_API.post('/api/system/simulator/exit', {});
        Toast.show('De volta aos dados reais.', 'ok');
        global.CTI_APP_SIM_BANNER?.(false);
        renderSimulatorTab(container, opts);
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    });

    container.querySelector('#btn-sim-delete')?.addEventListener('click', async () => {
      const ok = await ActionDialog.confirm({
        title: 'Apagar banco demo?',
        message: 'Os dados fictícios serão removidos. Seus dados reais não são afetados.',
        confirmLabel: 'Apagar Demo',
        danger: true
      });
      if (!ok) return;
      try {
        await global.CTI_API.del('/api/system/simulator');
        Toast.show('Banco demo apagado.', 'ok');
        global.CTI_APP_SIM_BANNER?.(false);
        renderSimulatorTab(container, opts);
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    });

    syncLabels();
  }

  global.CTI_VIEW_GESTAO_SIM = { renderSimulatorTab };
})(window);
