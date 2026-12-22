(function attachAiAssistantModal(global) {
  'use strict';

  const MODE_LABELS = {
    disabled: 'Desativado',
    ollama: 'Ollama Local',
    local_openai: 'LM Studio Local',
    gemini: 'Gemini API',
    openai_compatible: 'OpenAI / Compatível'
  };

  const QUICK_PROMPTS = [
    'Onde estou perdendo margem?',
    'Vale reajustar meu serviço nº 1?',
    'Como reduzir taxas de cartão?'
  ];

  function resolveModuloLabel(modulo) {
    const m = String(modulo || 'GERAL').toUpperCase();
    if (m === 'FECHAMENTO' || m === 'ATENDIMENTO' || m === 'DASHBOARD') return 'Fechamento & Resumo';
    if (m === 'BI') return 'BI & Planejamento';
    if (m === 'CAIXA') return 'Caixa / Turno';
    return 'Visão Geral';
  }

  function resolveModuloCode(modulo) {
    const m = String(modulo || 'GERAL').toUpperCase();
    if (m === 'ATENDIMENTO' || m === 'DASHBOARD') return 'FECHAMENTO';
    if (m === 'BI' || m === 'FECHAMENTO' || m === 'CAIXA') return m;
    return 'GERAL';
  }

  async function open(opts = {}) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const state = global.CTI_STATE?.state || {};
    if (state.activeMode !== 'GESTAO') {
      Toast.show('O Assistente de IA está disponível apenas no Modo Gestão.', 'info');
      return;
    }

    const modulo = resolveModuloCode(opts.modulo || state.currentRoute);
    const modLabel = resolveModuloLabel(modulo);
    let cfg = { mode: 'disabled', enabled: false, model: '' };
    let history = [];
    try {
      const [cfgRes, histRes] = await Promise.all([
        global.CTI_API.get('/api/ai/config'),
        global.CTI_API.get('/api/ai/history?limit=5')
      ]);
      cfg = cfgRes.config || cfg;
      history = histRes.history || [];
    } catch (err) {
      Toast.show(err.message || 'Erro ao carregar Assistente de IA.', 'danger');
      return;
    }

    const modeBadge = cfg.enabled
      ? `<span class="badge badge-ok">${escapeHtml(MODE_LABELS[cfg.mode] || cfg.mode)}${cfg.model ? ` · ${escapeHtml(cfg.model)}` : ''}</span>`
      : '<span class="badge badge-warn">Desativado</span>';

    ModalManager.open({
      size: 'md',
      title: 'Assistente de Gestão',
      subtitle: 'Interpreta apenas totais anonimizados e insights prontos (zero dados de clientes).',
      bodyHtml: `
        <div class="auth-form" style="gap:10px;">
          <div class="list-card-top" style="flex-wrap:wrap; gap:6px;">
            <span class="badge badge-accent">Contexto: ${escapeHtml(modLabel)}</span>
            <div style="display:flex; align-items:center; gap:6px;">
              ${modeBadge}
              ${!cfg.enabled ? '<button type="button" class="btn btn-sm" id="ai-asst-cfg">Configurar</button>' : ''}
            </div>
          </div>

          <div style="display:flex; flex-wrap:wrap; gap:6px;">
            ${QUICK_PROMPTS.map((q) => `<button type="button" class="chip-btn" data-ai-quick="${escapeHtml(q)}">${escapeHtml(q)}</button>`).join('')}
          </div>

          <div style="display:flex; gap:8px;">
            <input id="ai-asst-input" class="form-control" type="text" placeholder="Pergunte sobre margem, taxas, serviços ou custos..." value="${escapeHtml(opts.autoAsk || '')}" />
            <button type="button" class="btn btn-accent" id="ai-asst-send" ${!cfg.enabled ? 'disabled' : ''}>Perguntar</button>
          </div>

          <div id="ai-asst-out" class="empty-state" style="min-height:90px; text-align:left; align-items:flex-start;">
            <span>${cfg.enabled ? 'Escolha uma pergunta rápida acima ou digite sua dúvida.' : 'Ative um provedor (Gemini, OpenAI ou IA Local) em Configurações > Minha Oficina > Opções Avançadas.'}</span>
          </div>

          ${history.length > 0 ? `
            <details class="disclosure-box" style="padding:8px 10px;">
              <summary style="cursor:pointer; font-size:12px; font-weight:600; color:var(--text-secondary);">Últimas consultas (${history.length})</summary>
              <div class="auth-form" style="margin-top:8px; gap:8px;">
                ${history.map((h) => `
                  <div style="border-bottom:1px solid var(--border-subtle); padding-bottom:6px; font-size:12px;">
                    <div class="list-card-top"><strong>${escapeHtml(h.pergunta)}</strong><span class="form-hint mono">${escapeHtml(h.modelo || h.provedor)}</span></div>
                    <p class="form-hint" style="margin:3px 0 0; white-space:pre-wrap;">${escapeHtml(String(h.resposta || '').slice(0, 220))}${String(h.resposta || '').length > 220 ? '...' : ''}</p>
                  </div>
                `).join('')}
              </div>
            </details>
          ` : ''}
        </div>
      `,
      footerHtml: '<button type="button" class="btn" data-ai-asst-close>Fechar</button>',
      onMount: (win, ctrl) => {
        const inp = win.querySelector('#ai-asst-input');
        const sendBtn = win.querySelector('#ai-asst-send');
        const out = win.querySelector('#ai-asst-out');

        win.querySelector('[data-ai-asst-close]').addEventListener('click', () => ctrl.close());
        win.querySelector('#ai-asst-cfg')?.addEventListener('click', () => {
          ctrl.close();
          global.location.hash = '#configuracoes:oficina';
        });

        const runAsk = async (questionText) => {
          if (!cfg.enabled) return;
          const q = String(questionText || inp.value || '').trim();
          const orig = sendBtn.textContent;
          sendBtn.disabled = true;
          sendBtn.textContent = 'Pensando...';
          out.className = 'card card-pad';
          out.innerHTML = '<span class="form-hint">Consultando o assistente com os números anonimizados...</span>';
          try {
            const res = await global.CTI_API.post('/api/ai/ask', {
              modulo,
              question: q,
              query: opts.query || {}
            });
            if (!res.ok) {
              out.innerHTML = `<p class="form-error">${escapeHtml(res.error || 'Não foi possível obter resposta.')}</p>`;
            } else {
              const cacheTag = res.cached ? '<span class="badge">Em cache</span>' : '';
              out.innerHTML = `
                <div class="list-card-top" style="margin-bottom:6px;">
                  <strong style="font-size:12.5px;">Leitura do Assistente</strong>
                  <div style="display:flex; gap:6px;">${cacheTag}<span class="badge mono">${escapeHtml(res.model || res.provider)}</span></div>
                </div>
                <div style="white-space:pre-wrap; font-size:13px; line-height:1.5;">${escapeHtml(res.reply)}</div>
              `;
            }
          } catch (err) {
            out.innerHTML = `<p class="form-error">${escapeHtml(err.message)}</p>`;
          } finally {
            sendBtn.disabled = false;
            sendBtn.textContent = orig;
          }
        };

        sendBtn?.addEventListener('click', () => runAsk(inp.value));
        inp?.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') { ev.preventDefault(); runAsk(inp.value); }
        });
        for (const qb of win.querySelectorAll('[data-ai-quick]')) {
          qb.addEventListener('click', () => {
            const text = qb.getAttribute('data-ai-quick');
            inp.value = text;
            runAsk(text);
          });
        }

        if (opts.autoAsk && cfg.enabled) {
          runAsk(opts.autoAsk);
        }
      }
    });
  }

  global.CTI_AI_ASSISTANT = { open };
})(window);
