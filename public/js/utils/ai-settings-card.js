(function attachAiSettingsCard(global) {
  'use strict';

  const MODE_META = {
    disabled: { label: 'Desativado (somente offline)', endpoint: '', model: '', needsKey: false },
    ollama: { label: 'Ollama (Local offline)', endpoint: 'http://localhost:11434', model: 'llama3.2', needsKey: false },
    local_openai: { label: 'LM Studio (Local offline)', endpoint: 'http://localhost:1234/v1', model: 'local-model', needsKey: false },
    gemini: { label: 'Gemini API (Google)', endpoint: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.0-flash', needsKey: true },
    openai_compatible: { label: 'OpenAI / OpenRouter / Groq', endpoint: 'https://api.openai.com/v1', model: 'gpt-4o-mini', needsKey: true }
  };

  async function mount(slotEl) {
    if (!slotEl) return;
    const { escapeHtml, Toast, ModalManager } = global.CTI_UI;
    let cfg = { mode: 'disabled', endpoint: '', model: '', has_api_key: false };
    try {
      const res = await global.CTI_API.get('/api/ai/config');
      cfg = res.config || cfg;
    } catch (_e) { /* mantem padrao */ }

    const render = () => {
      const meta = MODE_META[cfg.mode] || MODE_META.disabled;
      slotEl.innerHTML = `
        <div class="auth-form" style="gap:8px; margin-top:4px;">
          <div class="form-group">
            <label class="form-label" for="ai-gw-mode">Motor do Assistente de Gestão</label>
            <select id="ai-gw-mode" class="form-select">
              ${Object.entries(MODE_META).map(([k, m]) => `<option value="${k}" ${cfg.mode === k ? 'selected' : ''}>${escapeHtml(m.label)}</option>`).join('')}
            </select>
          </div>
          ${cfg.mode !== 'disabled' ? `
            <div class="grid-2" style="gap:8px;">
              <div class="form-group">
                <label class="form-label" for="ai-gw-url">Endpoint</label>
                <input id="ai-gw-url" class="form-control mono" type="text" value="${escapeHtml(cfg.endpoint || meta.endpoint)}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="ai-gw-model">Modelo</label>
                <input id="ai-gw-model" class="form-control mono" type="text" value="${escapeHtml(cfg.model || meta.model)}" placeholder="${escapeHtml(meta.model)}" />
              </div>
            </div>
            ${meta.needsKey ? `
              <div class="form-group">
                <label class="form-label" for="ai-gw-key">Chave de API ${cfg.has_api_key ? '<span class="badge badge-ok">Salva e selada</span>' : ''}</label>
                <input id="ai-gw-key" class="form-control mono" type="password" autocomplete="off" placeholder="${cfg.has_api_key ? 'Deixe vazio para manter a chave atual' : 'Cole sua chave (armazenada só no servidor)'}" />
              </div>
            ` : ''}
          ` : ''}
          <div class="module-actions" style="gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-accent" id="btn-ai-gw-save">Salvar IA</button>
            ${cfg.has_api_key ? '<button type="button" class="btn btn-sm" id="btn-ai-gw-clear">Remover Chave</button>' : ''}
            <button type="button" class="btn btn-sm btn-ghost" id="btn-ai-gw-preview">Ver exatamente o que será enviado</button>
          </div>
          <span class="form-hint">Zero nomes, telefones, CPFs ou CNPJs saem da oficina. Apenas totais agregados e insights.</span>
        </div>
      `;

      slotEl.querySelector('#ai-gw-mode')?.addEventListener('change', (ev) => {
        const nextMode = ev.target.value;
        const m = MODE_META[nextMode] || MODE_META.disabled;
        cfg = { ...cfg, mode: nextMode, endpoint: m.endpoint, model: m.model };
        render();
      });

      slotEl.querySelector('#btn-ai-gw-save')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        try {
          const payload = {
            mode: slotEl.querySelector('#ai-gw-mode').value,
            endpoint: slotEl.querySelector('#ai-gw-url')?.value.trim(),
            model: slotEl.querySelector('#ai-gw-model')?.value.trim()
          };
          const keyVal = slotEl.querySelector('#ai-gw-key')?.value.trim();
          if (keyVal) payload.api_key = keyVal;
          const res = await global.CTI_API.put('/api/ai/config', payload);
          cfg = res.config || cfg;
          Toast.show('Configuração do Assistente de IA salva.', 'ok');
          render();
        } catch (err) {
          Toast.show(err.message, 'danger');
          btn.disabled = false;
        }
      });

      slotEl.querySelector('#btn-ai-gw-clear')?.addEventListener('click', async () => {
        try {
          const res = await global.CTI_API.put('/api/ai/config', { clear_api_key: true });
          cfg = res.config || cfg;
          Toast.show('Chave de API removida.', 'ok');
          render();
        } catch (err) { Toast.show(err.message, 'danger'); }
      });

      slotEl.querySelector('#btn-ai-gw-preview')?.addEventListener('click', async () => {
        try {
          const prev = await global.CTI_API.get('/api/ai/context-preview?modulo=GERAL');
          ModalManager.open({
            size: 'md',
            title: 'Auditoria do Contexto Enviado à IA',
            subtitle: 'Apenas este resumo anonimizado sai da oficina quando você chama o Assistente.',
            bodyHtml: `<pre class="receipt-preview" style="width:100%; max-width:none; white-space:pre-wrap; font-size:12px;">${escapeHtml(prev.context || '')}</pre>`,
            footerHtml: '<button type="button" class="btn" data-prev-close>Fechar</button>',
            onMount: (win, ctrl) => win.querySelector('[data-prev-close]').addEventListener('click', () => ctrl.close())
          });
        } catch (err) { Toast.show(err.message, 'danger'); }
      });
    };

    render();
  }

  global.CTI_AI_SETTINGS_CARD = { mount };
})(window);
