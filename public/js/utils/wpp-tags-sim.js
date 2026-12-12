(function attachWppStudio(global) {
  'use strict';

  const SAMPLE_PREVIEW_DATA = {
    primeiro_nome: 'Mariana',
    nome: 'Mariana Duarte',
    telefone_cliente: '(11) 98765-4321',
    cpf_cliente: '123.***.***-00',
    selo_crm: 'Recorrente',
    total_servicos_cliente: '3 atendimentos',
    total_gasto_cliente: 'R$ 420,00',
    cidade_cliente: 'Sao Paulo',
    marca_modelo: 'Ray-Ban Wayfarer Acetato',
    material_armacao: 'Acetato',
    medida_aro: '52-18-140',
    tipo_lente: 'MULTIFOCAL',
    estado_lentes: 'Lentes conferidas na entrada',
    laudo_inspecao: 'Solda laser na ponte e ajuste nasal',
    codigo_os: 'OS-2026-1042',
    servico: 'Solda a laser + Ajuste facial',
    lista_servicos: '1. Solda a laser | 2. Ajuste facial',
    data_entrada: '10/12/2026',
    prazo: '12/12/2026',
    data_conclusao: '12/12/2026',
    dias_parado: '1',
    dias_garantia: '15',
    localizador: 'GAV-04',
    valor: 'R$ 140,00',
    valor_pago: 'R$ 50,00',
    saldo: 'R$ 90,00',
    saldo_devedor: 'R$ 90,00',
    chave_pix: '11987654321',
    marca: 'CTI Pro Oficina',
    nome_oficina: 'CTI Pro Oficina',
    operador: 'Allan',
    horario: '08:30 as 19:30',
    saudacao_horario: 'Boa tarde',
    data_hoje: new Date().toLocaleDateString('pt-BR'),
    dia_semana: new Date().toLocaleDateString('pt-BR', { weekday: 'long' }),
    prazo_garantia: '90 dias de garantia tecnica'
  };

  let selectedTemplateId = null;

  function renderSpintaxClientPreview(rawText, seed = 0) {
    const firstLine = String(rawText || '').split('\n').map((s) => s.trim()).filter(Boolean)[0] || '';
    if (!firstLine) return 'Digite uma mensagem no editor para visualizar aqui...';

    const placeholders = [];
    let work = firstLine.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
      if (!Object.prototype.hasOwnProperty.call(SAMPLE_PREVIEW_DATA, key)) return match;
      const token = `\x01P${placeholders.length}\x02`;
      placeholders.push(SAMPLE_PREVIEW_DATA[key]);
      return token;
    });

    let cursor = seed;
    for (let i = 0; i < 60 && /\{[^{}]*\|[^{}]*\}/.test(work); i += 1) {
      work = work.replace(/\{([^{}]*\|[^{}]*)\}/g, (_m, inner) => {
        const opts = inner.split('|');
        const pick = opts[cursor % opts.length];
        cursor = Math.floor(cursor / Math.max(1, opts.length)) + 1;
        return pick.trim();
      });
    }

    return work.replace(/\x01P(\d+)\x02/g, (_m, idx) => placeholders[Number(idx)] ?? '');
  }

  function openTagsPersonalizationModal(tagsCatalog, featuredTags, onSaved) {
    const { ModalManager, Toast, escapeHtml } = global.CTI_UI;
    const selected = new Set(featuredTags || []);
    const categories = ['cliente', 'armacao', 'ordem', 'financeiro', 'oficina', 'contexto'];

    ModalManager.open({
      size: 'lg',
      title: `Catalogo Completo de Tags (+${tagsCatalog.length})`,
      subtitle: 'Marque quais tags devem aparecer na barra de acesso rapido do editor WhatsApp',
      bodyHtml: `
        <div class="auth-form" style="max-height:58vh; overflow-y:auto;">
          ${categories.map((cat) => {
            const list = tagsCatalog.filter((t) => t.categoria === cat);
            return `
              <div class="card card-pad" style="padding:12px;">
                <p class="eyebrow" style="margin-bottom:8px;">Categoria: ${escapeHtml(cat.toUpperCase())}</p>
                <div class="grid-2">
                  ${list.map((t) => `
                    <label class="list-card-top" style="gap:8px; cursor:pointer; font-size:12.5px;">
                      <span>
                        <code class="mono">${escapeHtml(t.id)}</code>
                        <strong>${escapeHtml(t.nome)}</strong>
                        <span class="form-hint">(${escapeHtml(t.exemplo)})</span>
                      </span>
                      <input type="checkbox" data-tag-chk="${escapeHtml(t.id)}" ${selected.has(t.id) ? 'checked' : ''} />
                    </label>
                  `).join('')}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn" data-tags-cancel>Fechar</button>
        <button type="button" class="btn btn-accent" data-tags-save>Salvar Tags em Destaque</button>
      `,
      onMount: (win, ctrl) => {
        win.querySelector('[data-tags-cancel]').addEventListener('click', () => ctrl.close());
        win.querySelector('[data-tags-save]').addEventListener('click', async () => {
          const picked = Array.from(win.querySelectorAll('[data-tag-chk]:checked')).map((el) => el.getAttribute('data-tag-chk'));
          try {
            await global.CTI_API.put('/api/whatsapp/featured-tags', { tags: picked });
            ctrl.close();
            Toast.show('Tags em destaque atualizadas.', 'ok');
            if (onSaved) onSaved();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });
      }
    });
  }

  function renderStudio(container, { templates, config, tagsCatalog, featuredTags, brandName, onReload }) {
    const { escapeHtml, Toast } = global.CTI_UI;
    const tpls = Array.isArray(templates) ? templates : [];
    const activeTpl = tpls.find((t) => String(t.id) === String(selectedTemplateId)) || tpls[0] || null;
    if (activeTpl) selectedTemplateId = activeTpl.id;
    let previewSeed = 0;

    const featuredObjs = (featuredTags || [])
      .map((id) => (tagsCatalog || []).find((t) => t.id === id) || { id, nome: id, exemplo: '' });
    const varsText = activeTpl && Array.isArray(activeTpl.variacoes_texto)
      ? activeTpl.variacoes_texto.join('\n')
      : '';
    const cfg = config || {};

    container.innerHTML = `
      <div class="wpp-studio-grid" style="margin-bottom:16px;">
        <section class="card card-pad auth-form">
          <div class="list-card-top">
            <div>
              <strong>Editor de Modelos & Variacoes Spintax</strong>
              <p class="form-hint">Use {Opcao 1|Opcao 2} e 1 variacao por linha para evitar bloqueios.</p>
            </div>
            <button type="button" class="btn btn-sm" id="btn-studio-new-tpl">+ Novo Modelo</button>
          </div>

          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="studio-tpl-select">Modelo para Edicao</label>
              <select id="studio-tpl-select" class="form-select">
                ${tpls.map((t) => `<option value="${t.id}" ${activeTpl && t.id === activeTpl.id ? 'selected' : ''}>${escapeHtml(t.titulo)} (${escapeHtml(t.gatilho)})</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="studio-tpl-titulo">Titulo do Modelo</label>
              <input id="studio-tpl-titulo" class="form-control" type="text" value="${escapeHtml(activeTpl ? activeTpl.titulo : '')}" placeholder="Ex: Aviso de Pronto Padrao" />
            </div>
          </div>

          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="studio-tpl-gatilho">Regua / Gatilho</label>
              <select id="studio-tpl-gatilho" class="form-select">
                ${['AO_MARCAR_PRONTO', 'ORCAMENTO', 'ESQUECIDOS_GAVETA', 'POS_ENTREGA_DX', 'CHECKUP_GARANTIA_D80', 'REATIVACAO_CICLO', 'ANIVERSARIANTE', 'MANUAL'].map((g) => `
                  <option value="${g}" ${activeTpl && activeTpl.gatilho === g ? 'selected' : ''}>${g}</option>
                `).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="studio-tpl-dom">Dominio</label>
              <select id="studio-tpl-dom" class="form-select">
                ${['AMBOS', 'OPTICA', 'CUTELARIA'].map((d) => `<option value="${d}" ${activeTpl && activeTpl.dominio === d ? 'selected' : ''}>${d}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="form-group">
            <div class="list-card-top" style="margin-bottom:6px;">
              <label class="form-label" style="margin:0;">Tags Rapidas (clique para inserir no cursor)</label>
              <button type="button" class="btn btn-sm" id="btn-studio-tags-modal">Catalogo (+${(tagsCatalog || []).length} Tags)</button>
            </div>
            <div class="wpp-tags-bar">
              ${featuredObjs.map((t) => `
                <button type="button" class="wpp-tag-chip" data-insert-tag="${escapeHtml(t.id)}" title="${escapeHtml(t.nome)} (${escapeHtml(t.exemplo)})">${escapeHtml(t.id)}</button>
              `).join('')}
              <button type="button" class="wpp-tag-chip" data-insert-tag="{Ola|Oi|Tudo bem}">+ Spintax {A|B}</button>
            </div>
          </div>

          <div class="form-group">
            <label class="form-label" for="studio-tpl-text">Variacoes de Texto (1 por linha)</label>
            <textarea id="studio-tpl-text" class="form-textarea" rows="5">${escapeHtml(varsText)}</textarea>
          </div>
          <button type="button" class="btn btn-accent" id="btn-studio-save-tpl">Salvar Modelo</button>
        </section>

        <section class="wpp-phone-frame">
          <div class="wpp-phone-header">
            <strong>${escapeHtml(brandName || 'CTI Pro Oficina')}</strong>
            <span style="font-size:11px; opacity:0.9;">Previa Smartphone - Simulacao em Tempo Real</span>
          </div>
          <div class="wpp-phone-body">
            <div class="wpp-chat-bubble">
              <div id="studio-phone-preview">${escapeHtml(renderSpintaxClientPreview(varsText, previewSeed))}</div>
              <div class="wpp-bubble-meta">
                <span>${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
                <span>Entregue</span>
              </div>
            </div>
          </div>
          <div class="card-pad" style="display:flex; flex-direction:column; gap:8px;">
            <button type="button" class="btn btn-sm" id="btn-studio-vary">Sortear Nova Variacao Spintax</button>
            <span class="form-hint">Simulando envio para Mariana Duarte (OS-2026-1042)</span>
          </div>
        </section>
      </div>

      <form id="form-wpp-cfg" class="card card-pad auth-form">
        <div class="list-card-top">
          <div>
            <strong>Conector API REST & Parametros Anti-Ban</strong>
            <p class="form-hint">Conecte Evolution API, Z-API, Meta Cloud ou Webhook; se a API cair, o sistema faz fallback seguro para wa.me.</p>
          </div>
          <label class="switch">
            <input type="checkbox" id="w-api-enabled" ${cfg.api_enabled ? 'checked' : ''} />
            <span class="switch-track"></span>
          </label>
        </div>

        <div class="grid-2">
          <div class="form-group">
            <label class="form-label" for="w-api-prov">Provedor API WhatsApp</label>
            <select id="w-api-prov" class="form-select">
              <option value="EVOLUTION" ${cfg.api_provider === 'EVOLUTION' ? 'selected' : ''}>Evolution API (WhatsApp Web Self-Hosted)</option>
              <option value="ZAPI" ${cfg.api_provider === 'ZAPI' ? 'selected' : ''}>Z-API Brasil</option>
              <option value="META" ${cfg.api_provider === 'META' ? 'selected' : ''}>Meta Cloud API Oficial</option>
              <option value="WEBHOOK" ${cfg.api_provider === 'WEBHOOK' ? 'selected' : ''}>Webhook REST Generico</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="w-api-url">URL Base / Endpoint</label>
            <input id="w-api-url" class="form-control mono" type="url" value="${escapeHtml(cfg.api_base_url || '')}" placeholder="http://localhost:8080" />
          </div>
        </div>

        <div class="grid-2">
          <div class="form-group">
            <label class="form-label" for="w-api-inst">Instancia / Phone Number ID</label>
            <input id="w-api-inst" class="form-control mono" type="text" value="${escapeHtml(cfg.api_provider === 'META' ? (cfg.api_phone_number_id || '') : (cfg.api_instance || ''))}" placeholder="cti_oficina" />
          </div>
          <div class="form-group">
            <label class="form-label" for="w-api-token">Token / API Key</label>
            <input id="w-api-token" class="form-control mono" type="password" value="${escapeHtml(cfg.api_token || '')}" placeholder="Chave secreta do gateway" />
          </div>
        </div>

        <div class="grid-2">
          <div class="form-group">
            <label class="form-label" for="w-ini">Inicio / Fim Janela Comercial</label>
            <div class="grid-2">
              <input id="w-ini" class="form-control mono" type="text" value="${escapeHtml(cfg.janela_inicio || '08:30')}" />
              <input id="w-fim" class="form-control mono" type="text" value="${escapeHtml(cfg.janela_fim || '19:30')}" />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="w-esq">Lembrete Esquecidos / Reativacao (dias)</label>
            <div class="grid-2">
              <input id="w-esq" class="form-control mono" type="number" min="1" value="${Number(cfg.dias_esquecidos || 7)}" />
              <input id="w-reat" class="form-control mono" type="number" min="30" value="${Number(cfg.dias_reativacao || 180)}" />
            </div>
          </div>
        </div>

        <div class="list-card-top">
          <label class="checkbox-row">
            <input type="checkbox" id="w-api-fallback" ${cfg.api_fallback_web !== false ? 'checked' : ''} />
            <span>Fallback automatico para WhatsApp Web (wa.me) caso a API esteja offline</span>
          </label>
          <div class="module-actions">
            <button type="button" class="btn" id="btn-wpp-test-api">Testar Conexao API</button>
            <button type="submit" class="btn btn-accent">Salvar Configuracoes & API</button>
          </div>
        </div>
      </form>
    `;

    const textarea = container.querySelector('#studio-tpl-text');
    const previewEl = container.querySelector('#studio-phone-preview');
    const refreshPreview = () => {
      previewEl.textContent = renderSpintaxClientPreview(textarea.value, previewSeed);
    };

    container.querySelector('#studio-tpl-select').addEventListener('change', (ev) => {
      selectedTemplateId = Number(ev.target.value);
      onReload();
    });

    container.querySelector('#btn-studio-new-tpl').addEventListener('click', () => {
      selectedTemplateId = '__NEW__';
      container.querySelector('#studio-tpl-titulo').value = '';
      textarea.value = '{Ola|Oi} {primeiro_nome}! ';
      refreshPreview();
      container.querySelector('#studio-tpl-titulo').focus();
    });

    textarea.addEventListener('input', refreshPreview);
    container.querySelector('#btn-studio-vary').addEventListener('click', () => {
      previewSeed += 1;
      refreshPreview();
    });

    for (const chip of container.querySelectorAll('[data-insert-tag]')) {
      chip.addEventListener('click', () => {
        const tag = chip.getAttribute('data-insert-tag') || '';
        const start = textarea.selectionStart ?? textarea.value.length;
        const end = textarea.selectionEnd ?? textarea.value.length;
        textarea.value = textarea.value.slice(0, start) + tag + textarea.value.slice(end);
        textarea.focus();
        textarea.setSelectionRange(start + tag.length, start + tag.length);
        refreshPreview();
      });
    }

    container.querySelector('#btn-studio-tags-modal').addEventListener('click', () => {
      openTagsPersonalizationModal(tagsCatalog || [], featuredTags || [], onReload);
    });

    container.querySelector('#btn-studio-save-tpl').addEventListener('click', async () => {
      const variacoes = textarea.value.split('\n').map((s) => s.trim()).filter(Boolean);
      const payload = {
        titulo: container.querySelector('#studio-tpl-titulo').value.trim(),
        gatilho: container.querySelector('#studio-tpl-gatilho').value,
        dominio: container.querySelector('#studio-tpl-dom').value,
        variacoes_texto: variacoes
      };
      try {
        if (activeTpl && selectedTemplateId !== '__NEW__') {
          await global.CTI_API.put(`/api/whatsapp/templates/${activeTpl.id}`, payload);
        } else {
          const created = await global.CTI_API.post('/api/whatsapp/templates', payload);
          selectedTemplateId = created.template?.id || null;
        }
        Toast.show('Modelo WhatsApp salvo.', 'ok');
        onReload();
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    });

    container.querySelector('#btn-wpp-test-api').addEventListener('click', async () => {
      const prov = container.querySelector('#w-api-prov').value;
      const instVal = container.querySelector('#w-api-inst').value.trim();
      try {
        const res = await global.CTI_API.post('/api/whatsapp/api/test', {
          api_provider: prov,
          api_base_url: container.querySelector('#w-api-url').value.trim(),
          api_instance: prov === 'META' ? '' : instVal,
          api_phone_number_id: prov === 'META' ? instVal : '',
          api_token: container.querySelector('#w-api-token').value.trim()
        });
        Toast.show(res.message, res.online ? 'ok' : 'warn', 4000);
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    });

    container.querySelector('#form-wpp-cfg').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const prov = container.querySelector('#w-api-prov').value;
      const instVal = container.querySelector('#w-api-inst').value.trim();
      try {
        await global.CTI_API.put('/api/whatsapp/config', {
          api_enabled: container.querySelector('#w-api-enabled').checked,
          api_provider: prov,
          api_base_url: container.querySelector('#w-api-url').value.trim(),
          api_instance: prov === 'META' ? '' : instVal,
          api_phone_number_id: prov === 'META' ? instVal : '',
          api_token: container.querySelector('#w-api-token').value.trim(),
          api_fallback_web: container.querySelector('#w-api-fallback').checked,
          janela_inicio: container.querySelector('#w-ini').value.trim(),
          janela_fim: container.querySelector('#w-fim').value.trim(),
          dias_esquecidos: Number(container.querySelector('#w-esq').value || 7),
          dias_reativacao: Number(container.querySelector('#w-reat').value || 180)
        });
        Toast.show('Configuracoes Anti-Ban e API Gateway salvas.', 'ok');
        onReload();
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    });
  }

  global.CTI_WPP_STUDIO = {
    renderStudio
  };
})(window);
