(function attachWhatsappUnifiedModule(global) {
  'use strict';

  const WPP_TABS = [
    { id: 'avisos', label: 'Avisos da Bancada', icon: 'send', gestaoOnly: false, keywords: 'fila avisos prontos orcamentos disparar bancada' },
    { id: 'campanhas', label: 'Campanhas & Retorno', icon: 'users', gestaoOnly: false, keywords: 'campanha pos venda garantia 90d reativacao aniversario' },
    { id: 'historico', label: 'Histórico de Envios', icon: 'list', gestaoOnly: false, keywords: 'historico auditoria mensagens enviadas reenviar' },
    { id: 'modelos', label: 'Modelos, Tags & API', icon: 'sliders', gestaoOnly: true, keywords: 'templates spintax tags simulador api gateway evolution zapi meta' }
  ];

  const HIST_STATUS_LABELS = {
    ENVIADO: 'Enviado API',
    LINK_MANUAL: 'WhatsApp Web',
    IGNORADO_FIXO: 'Fixo Bloqueado',
    PENDENTE: 'Pendente',
    ERRO: 'Erro'
  };

  const TAB_ALIAS_MAP = {
    whatsapp: 'avisos',
    'whatsapp-avisos': 'avisos',
    avisos: 'avisos',
    fila: 'avisos',
    campanhas: 'campanhas',
    historico: 'historico',
    'whatsapp-reguas': 'modelos',
    modelos: 'modelos',
    reguas: 'modelos',
    config: 'modelos'
  };

  let activeTab = 'avisos';
  let avisosFilter = 'prontos';
  let campaignSubTab = 'pos_venda';
  let histSearch = '';
  let histCategory = 'ALL';
  let histCtrl = null;
  let histTimer = null;

  function resolveWhatsappRoute(routeId) {
    const raw = String(routeId || '').trim();
    if (!raw) return raw;
    if (raw === 'whatsapp' || raw === 'whatsapp-avisos' || raw === 'whatsapp-reguas') {
      activeTab = TAB_ALIAS_MAP[raw] || 'avisos';
      return 'whatsapp';
    }
    if (raw.startsWith('whatsapp:') || raw.startsWith('whatsapp/')) {
      const tab = raw.slice('whatsapp'.length + 1);
      if (TAB_ALIAS_MAP[tab]) activeTab = TAB_ALIAS_MAP[tab];
      return 'whatsapp';
    }
    return raw;
  }

  function getWhatsappSpotlightCommands(isGestao = false) {
    return WPP_TABS
      .filter((t) => !t.gestaoOnly || isGestao)
      .map((t) => ({
        id: `nav:whatsapp:${t.id}`,
        label: `WhatsApp: ${t.label}`,
        hint: 'Central de mensagens e CRM',
        icon: t.icon,
        keywords: `wpp whatsapp mensagem disparo ${t.keywords}`
      }));
  }

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function formatDateBr(iso) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateBr(iso) : (iso || '-');
  }

  function formatDateTimeBr(iso) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateTimeBr(iso) : (iso || '-');
  }

  async function triggerDispatch(payload, reload, btnEl = null) {
    const { Toast } = global.CTI_UI;
    if (btnEl) btnEl.disabled = true;
    try {
      const res = await global.CTI_API.post('/api/whatsapp/send', payload);
      if (res.dispatched_via === 'WHATSAPP_WEB' || res.dispatched_via === 'WEB_FALLBACK') {
        if (res.wa_url) window.open(res.wa_url, '_blank', 'noopener');
        const msg = res.api_error
          ? `API offline (${res.api_error}); link WhatsApp Web aberto como fallback.`
          : 'Mensagem pronta e WhatsApp Web aberto.';
        Toast.show(msg, res.api_error ? 'info' : 'ok', 3500);
      } else {
        Toast.show(`Mensagem enviada automaticamente via ${res.dispatched_via}.`, 'ok');
      }
      reload();
    } catch (err) {
      Toast.show(err.message, 'danger');
      if (btnEl) btnEl.disabled = false;
    }
  }

  function renderAvisosTabHtml(avisos, escapeHtml) {
    const prontos = avisos.filter((a) => a.tipo_aviso === 'pronto');
    const orcs = avisos.filter((a) => a.tipo_aviso === 'orcamento');
    const filtered = avisosFilter === 'prontos' ? prontos : (avisosFilter === 'orcamentos' ? orcs : avisos);

    return `
      <div class="segmented" style="margin-bottom:12px;">
        <button type="button" class="segmented-btn ${avisosFilter === 'todos' ? 'is-active' : ''}" data-av-filter="todos">Todos (${avisos.length})</button>
        <button type="button" class="segmented-btn ${avisosFilter === 'prontos' ? 'is-active' : ''}" data-av-filter="prontos">Prontos (${prontos.length})</button>
        ${orcs.length > 0 ? `<button type="button" class="segmented-btn ${avisosFilter === 'orcamentos' ? 'is-active' : ''}" data-av-filter="orcamentos">Orçamentos (${orcs.length})</button>` : ''}
      </div>

      <section class="card">
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Tipo & OS</th><th>Cliente</th><th>Peça / Serviço</th><th>Total / Saldo</th><th>Status</th><th>Ação</th></tr></thead>
            <tbody>
              ${filtered.map((item) => `
                <tr>
                  <td>
                    <span class="badge ${item.tipo_aviso === 'pronto' ? 'badge-ok' : 'badge-warn'}">${item.tipo_aviso === 'pronto' ? 'PRONTO' : 'ORÇAMENTO'}</span>
                    <div class="mono"><strong>${escapeHtml(item.codigo_os)}</strong></div>
                  </td>
                  <td>
                    <strong>${escapeHtml(item.cliente_nome)}</strong>
                    <div class="form-hint mono">${escapeHtml(item.telefone_fmt)} ${item.is_landline ? '(Fixo)' : ''}</div>
                  </td>
                  <td>
                    <div>${escapeHtml(item.marca_modelo)}</div>
                    <div class="form-hint">${escapeHtml(item.servico)}</div>
                  </td>
                  <td class="mono">
                    <div>${formatMoney(item.valor_total)}</div>
                    <div class="form-hint">Saldo: ${formatMoney(item.saldo_devedor)}</div>
                  </td>
                  <td>
                    ${item.ja_avisado ? `<span class="badge badge-ok">Avisado ${formatDateBr(item.ultimo_aviso_em)}</span>` : '<span class="badge">Pendente</span>'}
                    ${item.tipo_aviso === 'pronto' && item.dias_parado > 0 ? `<div class="form-hint">${item.dias_parado}d pronto${item.critico ? ' (Crítico)' : ''}</div>` : ''}
                  </td>
                  <td>
                    <button type="button" class="btn btn-sm ${item.is_landline ? '' : 'btn-accent'}" data-send-os="${item.os_id}" data-send-cli="${item.cliente_id}" data-send-gatilho="${item.tipo_aviso === 'orcamento' ? 'ORCAMENTO' : 'AO_MARCAR_PRONTO'}" ${item.is_landline ? 'disabled title="Telefone fixo bloqueado"' : ''}>
                      ${item.ja_avisado ? 'Reenviar' : 'Disparar'}
                    </button>
                  </td>
                </tr>
              `).join('') || '<tr><td colspan="6" class="form-hint">Nenhuma OS pronta ou orçamento pendente no momento.</td></tr>'}
            </tbody>
          </table>
        </div>
        <div class="list-cards-mobile card-pad">
          ${filtered.map((item) => `
            <article class="card list-card">
              <div class="list-card-top">
                <strong>${escapeHtml(item.codigo_os)} - ${escapeHtml(item.cliente_nome)}</strong>
                <span class="badge ${item.tipo_aviso === 'pronto' ? 'badge-ok' : 'badge-warn'}">${item.tipo_aviso === 'pronto' ? 'PRONTO' : 'ORÇAMENTO'}</span>
              </div>
              <p class="form-hint">${escapeHtml(item.marca_modelo)} | ${formatMoney(item.saldo_devedor)} saldo</p>
              <div class="list-card-actions">
                <button type="button" class="btn btn-sm btn-accent" data-send-os="${item.os_id}" data-send-cli="${item.cliente_id}" data-send-gatilho="${item.tipo_aviso === 'orcamento' ? 'ORCAMENTO' : 'AO_MARCAR_PRONTO'}" ${item.is_landline ? 'disabled' : ''}>
                  ${item.ja_avisado ? 'Reenviar' : 'Disparar'}
                </button>
              </div>
            </article>
          `).join('') || '<div class="empty-state"><span>Nenhuma OS pronta ou orçamento pendente no momento.</span></div>'}
        </div>
      </section>
    `;
  }

  function renderCampanhasTabHtml(campanhas, escapeHtml) {
    const subs = [
      ['pos_venda', `Avaliação Pós-Entrega (${(campanhas.pos_venda || []).length})`],
      ['garantia', `Fim Garantia (${(campanhas.garantia || []).length})`],
      ['reativacao', `Reativação 180d+ (${(campanhas.reativacao || []).length})`],
      ['aniversario', `Aniversariantes (${(campanhas.aniversario || []).length})`]
    ];
    const list = campanhas[campaignSubTab] || [];
    const gatilhoMap = {
      pos_venda: 'POS_ENTREGA_DX',
      garantia: 'CHECKUP_GARANTIA_D80',
      reativacao: 'REATIVACAO_CICLO',
      aniversario: 'ANIVERSARIANTE'
    };

    return `
      <div class="segmented" style="margin-bottom:14px;">
        ${subs.map(([k, lbl]) => `
          <button type="button" class="segmented-btn ${campaignSubTab === k ? 'is-active' : ''}" data-camp-sub="${k}">${lbl}</button>
        `).join('')}
      </div>

      <section class="wpp-campaign-grid">
        ${list.map((c) => `
          <article class="card card-pad wpp-campaign-card">
            <div>
              <div class="list-card-top">
                <strong>${escapeHtml(c.cliente_nome)}</strong>
                <span class="badge ${c.ja_avisado ? 'badge-ok' : 'badge-accent'}">
                  ${campaignSubTab === 'pos_venda' ? `${c.dias_apos_entrega}d entrega` : ''}
                  ${campaignSubTab === 'garantia' ? `Restam ${c.dias_restantes_garantia}d` : ''}
                  ${campaignSubTab === 'reativacao' ? `${c.dias_inativo}d inativo` : ''}
                  ${campaignSubTab === 'aniversario' ? (c.hoje ? 'Hoje!' : escapeHtml(formatDateBr(c.data_nascimento))) : ''}
                </span>
              </div>
              <p class="form-hint mono" style="margin-top:6px;">${escapeHtml(c.telefone_fmt)} ${c.is_landline ? '(Fixo)' : ''}</p>
              ${c.marca_modelo ? `<p class="form-hint">${escapeHtml(c.marca_modelo)} (${escapeHtml(c.codigo_os || '')})</p>` : ''}
            </div>
            <div class="list-card-top">
              <span class="form-hint">${c.ja_avisado ? 'Já contatado nos últimos 30d' : 'Oportunidade ativa'}</span>
              <button type="button" class="btn btn-sm btn-accent" data-send-os="${c.os_id || ''}" data-send-cli="${c.cliente_id}" data-send-gatilho="${gatilhoMap[campaignSubTab]}" ${c.is_landline ? 'disabled title="Telefone fixo bloqueado"' : ''}>
                Chamar no WPP
              </button>
            </div>
          </article>
        `).join('') || '<div class="card card-pad"><p class="form-hint">Nenhum cliente elegível nesta campanha no momento.</p></div>'}
      </section>
    `;
  }

  function renderHistoricoListHtml(histItems, escapeHtml) {
    return `
      <section class="card">
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Status</th><th>Cliente / OS</th><th>Telefone</th><th>Mensagem</th><th>Data</th><th>Ação</th></tr></thead>
            <tbody>
              ${histItems.map((h) => `
                <tr>
                  <td><span class="badge ${h.status_envio === 'IGNORADO_FIXO' ? 'badge-warn' : 'badge-ok'}">${escapeHtml(HIST_STATUS_LABELS[h.status_envio] || h.status_envio)}</span></td>
                  <td><strong>${escapeHtml(h.cliente_nome)}</strong><div class="form-hint mono">${escapeHtml(h.codigo_os || h.categoria)}</div></td>
                  <td class="mono">${escapeHtml(h.telefone_fmt)}</td>
                  <td class="form-hint">${escapeHtml(h.mensagem_renderizada)}</td>
                  <td class="mono">${escapeHtml(formatDateTimeBr(h.enviado_em || h.criado_em))}</td>
                  <td>${h.wa_url ? `<a class="btn btn-sm" href="${escapeHtml(h.wa_url)}" target="_blank" rel="noopener">Reabrir</a>` : '<span class="form-hint">-</span>'}</td>
                </tr>
              `).join('') || '<tr><td colspan="6" class="form-hint">Nenhum disparo encontrado para este filtro.</td></tr>'}
            </tbody>
          </table>
        </div>
        <div class="list-cards-mobile card-pad">
          ${histItems.map((h) => `
            <article class="card list-card">
              <div class="list-card-top">
                <strong>${escapeHtml(h.cliente_nome)}</strong>
                <span class="badge ${h.status_envio === 'IGNORADO_FIXO' ? 'badge-warn' : 'badge-ok'}">${escapeHtml(HIST_STATUS_LABELS[h.status_envio] || h.status_envio)}</span>
              </div>
              <p class="form-hint mono">${escapeHtml(h.codigo_os || h.categoria)} | ${escapeHtml(h.telefone_fmt)} | ${escapeHtml(formatDateTimeBr(h.enviado_em || h.criado_em))}</p>
              <p class="form-hint">${escapeHtml(h.mensagem_renderizada)}</p>
              ${h.wa_url ? `<div class="list-card-actions"><a class="btn btn-sm" href="${escapeHtml(h.wa_url)}" target="_blank" rel="noopener">Reabrir no WhatsApp</a></div>` : ''}
            </article>
          `).join('') || '<div class="empty-state"><span>Nenhum disparo encontrado para este filtro.</span></div>'}
        </div>
      </section>
    `;
  }

  function renderHistoricoTabHtml(histItems, escapeHtml) {
    return `
      <section class="card card-pad" style="margin-bottom:14px;">
        <div class="grid-2">
          <div class="form-group">
            <label class="form-label" for="wpp-hist-search">Buscar no Histórico</label>
            <input id="wpp-hist-search" class="form-control" type="search" value="${escapeHtml(histSearch)}" placeholder="Cliente, telefone, OS ou trecho da mensagem..." />
          </div>
          <div class="form-group">
            <label class="form-label" for="wpp-hist-cat">Filtrar Categoria</label>
            <select id="wpp-hist-cat" class="form-select">
              ${[['ALL', 'Todas'], ['PRONTO', 'Pronto Retirada'], ['ORCAMENTO', 'Orçamentos'], ['POS_ENTREGA', 'Pós-Venda'], ['GARANTIA', 'Fim de Garantia'], ['REATIVACAO', 'Reativação'], ['ANIVERSARIANTE', 'Aniversário'], ['IGNORADO_FIXO', 'Fixos Bloqueados']].map(([v, l]) => `
                <option value="${v}" ${histCategory === v ? 'selected' : ''}>${l}</option>
              `).join('')}
            </select>
          </div>
        </div>
      </section>

      <div id="wpp-hist-slot">${renderHistoricoListHtml(histItems, escapeHtml)}</div>
    `;
  }

  async function renderWhatsappHub(container, ctx = {}) {
    const { escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const isGestao = global.CTI_STATE.state.activeMode === 'GESTAO';
    const visibleTabs = WPP_TABS.filter((t) => !t.gestaoOnly || isGestao);
    if (!visibleTabs.some((t) => t.id === activeTab)) activeTab = 'avisos';

    if (!ctx.silent || !container.querySelector('#wpp-hub-body')) {
      container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando central WhatsApp & CRM...');
    }

    try {
      const overviewPromise = global.CTI_API.get('/api/whatsapp/overview');
      const histPromise = activeTab === 'historico'
        ? global.CTI_API.get(`/api/whatsapp/history?search=${encodeURIComponent(histSearch)}&categoria=${encodeURIComponent(histCategory)}`)
        : Promise.resolve({ items: [] });
      const gestaoCalls = (isGestao && activeTab === 'modelos')
        ? [global.CTI_API.get('/api/whatsapp/config'), global.CTI_API.get('/api/whatsapp/templates')]
        : [Promise.resolve(null), Promise.resolve(null)];

      const [overview, histRes, cfgRes, tplRes] = await Promise.all([overviewPromise, histPromise, ...gestaoCalls]);
      const cadence = overview.cadence || { nivel: 'seguro', titulo: 'Cadência Segura', total_recente: 0 };
      const cadenceCls = cadence.nivel === 'pausa' ? 'is-danger' : (cadence.nivel === 'alerta' ? 'is-warn' : 'is-safe');

      container.innerHTML = `
        <div class="module-toolbar">
          <nav class="settings-hub-tabs" style="margin-bottom:0;" aria-label="Seções WhatsApp">
            ${visibleTabs.map((t) => `
              <button type="button" class="settings-hub-tab ${activeTab === t.id ? 'is-active' : ''}" data-wpp-tab="${t.id}">
                <span class="icon">${icon(t.icon)}</span><span>${escapeHtml(t.label)}</span>
              </button>
            `).join('')}
          </nav>
          <div class="module-actions">
            <span class="wpp-cadence-pill ${cadenceCls}" title="Envios nos últimos 2 minutos">
              <span>${escapeHtml(cadence.titulo)}</span>
              <span class="mono">(${cadence.total_recente}/5)</span>
            </span>
            <span class="badge ${overview.api_status?.enabled ? 'badge-ok' : ''}">${overview.api_status?.enabled ? `API ${escapeHtml(overview.api_status.provider)}` : 'WhatsApp Web 1-Clique'}</span>
            ${isGestao ? `<button type="button" class="btn btn-sm" id="btn-run-rulers">Executar 6 Réguas</button>` : ''}
          </div>
        </div>

        <div id="wpp-hub-body"></div>
      `;

      const bodyEl = container.querySelector('#wpp-hub-body');
      const reload = () => renderWhatsappHub(container, ctx);
      const reloadSilent = () => renderWhatsappHub(container, { ...ctx, silent: true });
      let lastHistItems = histRes.items || [];

      async function loadHistoryOnly() {
        if (histCtrl) histCtrl.abort();
        histCtrl = new AbortController();
        const slot = bodyEl.querySelector('#wpp-hist-slot');
        try {
          const res = await global.CTI_API.get(
            `/api/whatsapp/history?search=${encodeURIComponent(histSearch)}&categoria=${encodeURIComponent(histCategory)}`,
            { signal: histCtrl.signal }
          );
          lastHistItems = res.items || [];
          if (slot) slot.innerHTML = renderHistoricoListHtml(lastHistItems, escapeHtml);
        } catch (err) {
          if (err && (err.name === 'AbortError' || err.isAbort)) return;
          if (slot) slot.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
        }
      }

      function renderCurrentTabBody() {
        if (activeTab === 'avisos') bodyEl.innerHTML = renderAvisosTabHtml(overview.avisos || [], escapeHtml);
        else if (activeTab === 'campanhas') bodyEl.innerHTML = renderCampanhasTabHtml(overview.campanhas || {}, escapeHtml);
        else if (activeTab === 'historico') bodyEl.innerHTML = renderHistoricoTabHtml(lastHistItems, escapeHtml);
        else if (activeTab === 'modelos' && isGestao) {
          global.CTI_WPP_STUDIO.renderStudio(bodyEl, {
            templates: tplRes?.templates || [],
            config: cfgRes?.config || {},
            tagsCatalog: overview.tags_catalog || [],
            featuredTags: overview.featured_tags || [],
            brandName: global.CTI_STATE.state.settings?.brand_name || 'CTI Pro Oficina',
            onReload: reload
          });
        }

        for (const b of bodyEl.querySelectorAll('[data-av-filter]')) {
          b.addEventListener('click', () => {
            avisosFilter = b.getAttribute('data-av-filter');
            renderCurrentTabBody();
          });
        }
        for (const b of bodyEl.querySelectorAll('[data-camp-sub]')) {
          b.addEventListener('click', () => {
            campaignSubTab = b.getAttribute('data-camp-sub');
            renderCurrentTabBody();
          });
        }
        for (const b of bodyEl.querySelectorAll('[data-send-gatilho]')) {
          b.addEventListener('click', () => {
            const osRaw = b.getAttribute('data-send-os');
            triggerDispatch({
              os_id: osRaw ? Number(osRaw) : null,
              cliente_id: Number(b.getAttribute('data-send-cli')),
              gatilho: b.getAttribute('data-send-gatilho')
            }, reloadSilent, b);
          });
        }

        const histInput = bodyEl.querySelector('#wpp-hist-search');
        if (histInput) {
          histInput.addEventListener('input', () => {
            histSearch = histInput.value.trim();
            clearTimeout(histTimer);
            histTimer = setTimeout(loadHistoryOnly, 200);
          });
        }
        const histSel = bodyEl.querySelector('#wpp-hist-cat');
        if (histSel) {
          histSel.addEventListener('change', () => {
            histCategory = histSel.value;
            loadHistoryOnly();
          });
        }
      }

      renderCurrentTabBody();

      for (const tabBtn of container.querySelectorAll('[data-wpp-tab]')) {
        tabBtn.addEventListener('click', () => {
          activeTab = tabBtn.getAttribute('data-wpp-tab') || 'avisos';
          reload();
        });
      }
      const runRulersBtn = container.querySelector('#btn-run-rulers');
      runRulersBtn?.addEventListener('click', async () => {
        runRulersBtn.disabled = true;
        try {
          const res = await global.CTI_API.post('/api/whatsapp/run-rulers', {});
          Toast.show(`6 Réguas: ${res.enfileirados} enfileirados (${res.ignorados_fixo} fixos bloqueados).`, 'ok');
          reloadSilent();
        } catch (err) {
          Toast.show(err.message, 'danger');
          runRulersBtn.disabled = false;
        }
      });
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  global.CTI_VIEW_WHATSAPP = {
    resolveWhatsappRoute,
    getWhatsappSpotlightCommands,
    renderWhatsappHub,
    renderBalcaoAvisos: renderWhatsappHub,
    renderGestaoReguas: (container, ctx) => {
      activeTab = 'modelos';
      return renderWhatsappHub(container, ctx);
    }
  };
})(window);
