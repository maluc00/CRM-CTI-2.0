(function attachGestaoConfigViews(global) {
  'use strict';

  async function renderRedeLan(container, opts = {}) {
    const { escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    container.innerHTML = `<div class="card card-pad"><p class="form-hint">Carregando configuracao de rede local...</p></div>`;

    try {
      const info = await global.CTI_API.get('/api/system/lan');
      const headerHtml = opts.embedded
        ? `<div class="settings-subbar"><h2 class="settings-subbar-title">Servidor Local & Acesso no Celular</h2><span class="badge ${info.lanEnabled ? 'badge-ok' : 'badge-warn'}">${info.lanEnabled ? 'Wi-Fi Ativo' : 'Somente este PC'}</span></div>`
        : `
          <div class="module-header">
            <div>
              <p class="eyebrow">Modo Gestao - Rede Local</p>
              <h1 class="module-title">Servidor Local & Acesso no Celular</h1>
              <p class="module-subtitle">HTTP plug-and-play na rede Wi-Fi com PIN, filtro RFC1918 e pareamento por QR Code.</p>
            </div>
            <span class="badge ${info.lanEnabled ? 'badge-ok' : 'badge-warn'}">${info.lanEnabled ? 'Wi-Fi Ativo' : 'Somente este PC'}</span>
          </div>
        `;
      container.innerHTML = `
        ${headerHtml}

        <section class="settings-grid">
          <div class="card card-pad">
            <form id="form-lan-cfg" class="auth-form">
              <div class="list-card-top">
                <div>
                  <strong>Expor servidor na rede local (Wi-Fi/LAN)</strong>
                  <p class="form-hint">Permite abrir no celular ou tablet pela mesma rede.</p>
                </div>
                <label class="switch">
                  <input type="checkbox" id="lan-enabled-chk" ${info.lanEnabled ? 'checked' : ''} />
                  <span class="switch-track"></span>
                </label>
              </div>
              <div class="list-card-top">
                <div>
                  <strong>Exigir PIN de Rede para dispositivos externos</strong>
                  <p class="form-hint">Bloqueia por 5 minutos apos 5 tentativas erradas.</p>
                </div>
                <label class="switch">
                  <input type="checkbox" id="lan-pin-chk" ${info.pinEnabled ? 'checked' : ''} />
                  <span class="switch-track"></span>
                </label>
              </div>
              <div class="form-group">
                <label class="form-label" for="lan-port-input">Porta HTTP do servidor</label>
                <input id="lan-port-input" class="form-control mono" type="number" min="1024" max="65535" value="${escapeHtml(info.configuredPort || info.port)}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="lan-ip-select">Interface / IP preferencial</label>
                <select id="lan-ip-select" class="form-select mono">
                  <option value="">Automatico (${escapeHtml(info.primaryIp)})</option>
                  ${(info.interfaces || []).map((i) => `
                    <option value="${escapeHtml(i.address)}" ${info.preferredIp === i.address ? 'selected' : ''}>
                      ${escapeHtml(i.address)} - ${escapeHtml(i.interface)}
                    </option>
                  `).join('')}
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="lan-custom-pin">Alterar PIN de Rede (opcional, 4 a 6 digitos)</label>
                <input id="lan-custom-pin" class="form-control mono" type="text" inputmode="numeric" maxlength="6" placeholder="Atual: ${escapeHtml(info.pinCode || 'oculto')}" />
              </div>
              <div class="module-actions">
                <button type="submit" class="btn btn-accent">Salvar Configuracao de Rede</button>
                <button type="button" class="btn" id="btn-regen-lan-pin">Gerar Novo PIN</button>
              </div>
            </form>
          </div>

          <div class="card card-pad" style="display:flex; flex-direction:column; align-items:center; gap:12px; text-align:center;">
            <p class="eyebrow">Pareamento Rapido</p>
            <div class="qr-box">${info.qrSvg || ''}</div>
            <div>
              <p class="mono"><strong>${escapeHtml(info.baseUrl)}</strong></p>
              ${info.pinEnabled && info.pinCode ? `<p class="form-hint">PIN atual: <strong class="mono">${escapeHtml(info.pinCode)}</strong></p>` : ''}
            </div>
            <button type="button" class="btn btn-sm" id="btn-copy-lan-url">
              <span class="icon">${icon('copy')}</span><span>Copiar Link de Pareamento</span>
            </button>
          </div>
        </section>
      `;

      container.querySelector('#form-lan-cfg').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const payload = {
            lan_enabled: container.querySelector('#lan-enabled-chk').checked,
            pin_enabled: container.querySelector('#lan-pin-chk').checked,
            server_port: Number(container.querySelector('#lan-port-input').value),
            preferred_ip: container.querySelector('#lan-ip-select').value
          };
          const customPin = container.querySelector('#lan-custom-pin').value.trim();
          if (customPin) payload.custom_pin = customPin;
          const res = await global.CTI_API.put('/api/system/lan', payload);
          Toast.show(res.restart_required ? 'Salvo. Reinicie o servidor para aplicar nova porta/bind.' : 'Configuracao LAN atualizada.', 'ok');
          renderRedeLan(container, opts);
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });

      container.querySelector('#btn-regen-lan-pin').addEventListener('click', async () => {
        try {
          await global.CTI_API.put('/api/system/lan', { regenerate: true });
          Toast.show('Novo PIN gerado. Dispositivos antigos precisarao revalidar.', 'ok');
          renderRedeLan(container, opts);
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });

      container.querySelector('#btn-copy-lan-url').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(info.lanUrl || info.baseUrl);
          Toast.show('Link copiado para a area de transferencia.', 'ok');
        } catch (_err) {
          Toast.show(info.lanUrl || info.baseUrl, 'info');
        }
      });
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  async function renderAjustes(container, ctx, opts = {}) {
    const { escapeHtml, Toast } = global.CTI_UI;
    container.innerHTML = `<div class="card card-pad"><p class="form-hint">Carregando ajustes do sistema...</p></div>`;

    try {
      const res = await global.CTI_API.get('/api/system/settings');
      const s = res.settings || {};
      const printer = s.printer_config || {};
      const fees = s.card_fees || {};
      const aiCfg = s.ia_local_config || { enabled: false, provider: 'ollama', endpoint: 'http://localhost:11434', model: '' };
      const yiqInfo = global.CTI_THEME.computeLuminance(s.accent_color || '#0F766E');

      container.innerHTML = `
        ${opts.embedded ? '' : `
          <div class="module-header">
            <div>
              <p class="eyebrow">Modo Gestao - Configuracoes</p>
              <h1 class="module-title">Dominio, Aparencia & Impressora Termica</h1>
              <p class="module-subtitle">Personalize o modo da oficina, temas WCAG, marca e largura da bobina termica.</p>
            </div>
          </div>
        `}

        <form id="form-ajustes-crm" class="settings-grid">
          <section class="card card-pad auth-form">
            <h2 class="modal-title">Dominio & Equipe</h2>
            <div class="form-group">
              <label class="form-label" for="cfg-op-mode">Escopo da Oficina</label>
              <select id="cfg-op-mode" class="form-select">
                <option value="OPTICAL_ONLY" ${s.operation_mode === 'OPTICAL_ONLY' ? 'selected' : ''}>Somente Optica (sem peso de cutelaria)</option>
                <option value="HYBRID" ${s.operation_mode === 'HYBRID' ? 'selected' : ''}>Hibrido (Optica + Afiacao/Cutelaria)</option>
                <option value="CUTLERY_ONLY" ${s.operation_mode === 'CUTLERY_ONLY' ? 'selected' : ''}>Somente Cutelaria / Afiacao</option>
              </select>
            </div>
            <div class="list-card-top">
              <div>
                <strong>Modo Parceiros & Comissoes</strong>
                <p class="form-hint">Desligado no modo Solo para simplificar o dia a dia.</p>
              </div>
              <label class="switch">
                <input type="checkbox" id="cfg-partners" ${s.partners_mode_enabled ? 'checked' : ''} />
                <span class="switch-track"></span>
              </label>
            </div>
            <div class="form-group">
              <label class="form-label" for="cfg-brand-name">Nome da Oficina</label>
              <input id="cfg-brand-name" class="form-control" type="text" value="${escapeHtml(s.brand_name || '')}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="cfg-brand-slogan">Subtitulo / Slogan</label>
              <input id="cfg-brand-slogan" class="form-control" type="text" value="${escapeHtml(s.brand_slogan || '')}" />
            </div>
          </section>

          <section class="card card-pad auth-form">
            <h2 class="modal-title">Tema & Contraste YIQ</h2>
            <div class="form-group">
              <label class="form-label" for="cfg-theme">Superficie</label>
              <select id="cfg-theme" class="form-select">
                <option value="warm-atelier" ${s.theme_mode === 'warm-atelier' ? 'selected' : ''}>Warm Atelier (Claro acolhedor)</option>
                <option value="titanium-dark" ${s.theme_mode === 'titanium-dark' ? 'selected' : ''}>Titanium Dark (Escuro)</option>
              </select>
            </div>
            <div class="list-card-top">
              <div>
                <strong>Modo Foco Universal (F8)</strong>
                <p class="form-hint">Pergaminho no claro ou OLED #000000 no escuro.</p>
              </div>
              <label class="switch">
                <input type="checkbox" id="cfg-focus" ${s.focus_mode ? 'checked' : ''} />
                <span class="switch-track"></span>
              </label>
            </div>
            <div class="form-group">
              <label class="form-label" for="cfg-accent">Cor de Destaque (YIQ: <span id="yiq-val" class="mono">${yiqInfo.luminance}</span>)</label>
              <div style="display:flex; gap:10px; align-items:center;">
                <input id="cfg-accent" type="color" value="${escapeHtml(yiqInfo.hex)}" style="width:54px; height:38px; border:none; background:none; cursor:pointer;" />
                <span id="yiq-preview" class="badge" style="background:${yiqInfo.hex}; color:${yiqInfo.contrastText}; border-color:${yiqInfo.hex};">Contraste automatico</span>
              </div>
            </div>
          </section>

          <section class="card card-pad auth-form">
            <h2 class="modal-title">Impressora Termica Adaptativa</h2>
            <div class="form-group">
              <label class="form-label" for="cfg-paper">Tamanho da Bobina / Papel</label>
              <select id="cfg-paper" class="form-select">
                <option value="80mm" ${printer.paper_width === '80mm' ? 'selected' : ''}>Bobina 80mm (48 colunas)</option>
                <option value="76mm" ${printer.paper_width === '76mm' ? 'selected' : ''}>Bobina 76mm (42 colunas)</option>
                <option value="58mm" ${printer.paper_width === '58mm' ? 'selected' : ''}>Bobina 58mm (32 colunas)</option>
                <option value="50x30mm" ${printer.paper_width === '50x30mm' ? 'selected' : ''}>Etiqueta 50x30mm</option>
                <option value="A4" ${printer.paper_width === 'A4' ? 'selected' : ''}>Folha A4</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="cfg-driver">Modo de Saida Direta</label>
              <select id="cfg-driver" class="form-select">
                <option value="BROWSER" ${printer.driver === 'BROWSER' ? 'selected' : ''}>Navegador (Preview / PDF / Padrao)</option>
                <option value="TCP_9100" ${printer.driver === 'TCP_9100' ? 'selected' : ''}>Rede / Wi-Fi TCP 9100 (Direto sem dialogo)</option>
                <option value="USB_WINDOWS" ${printer.driver === 'USB_WINDOWS' ? 'selected' : ''}>USB Windows Spooler RAW (Direto sem dialogo)</option>
              </select>
            </div>
            <div class="grid-2">
              <div class="form-group">
                <label class="form-label" for="cfg-tcp-host">IP Impressora Rede</label>
                <input id="cfg-tcp-host" class="form-control mono" type="text" placeholder="192.168.0.50" value="${escapeHtml(printer.tcp_host || '')}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="cfg-tcp-port">Porta TCP</label>
                <input id="cfg-tcp-port" class="form-control mono" type="number" value="${escapeHtml(printer.tcp_port || 9100)}" />
              </div>
            </div>
          </section>

          <section class="card card-pad auth-form">
            <h2 class="modal-title">PIX & Taxas da Maquininha</h2>
            <div class="form-group">
              <label class="form-label" for="cfg-pix-key">Chave PIX (CPF, CNPJ, Email, Celular ou EVP)</label>
              <input id="cfg-pix-key" class="form-control mono" type="text" placeholder="Ex: 11999999999 ou chave aleatória" value="${escapeHtml(s.pix_key || '')}" />
            </div>
            <div class="grid-2">
              <div class="form-group">
                <label class="form-label" for="cfg-fee-deb">Taxa Debito (%)</label>
                <input id="cfg-fee-deb" class="form-control mono" type="number" step="0.01" min="0" value="${fees.debito_pct ?? 1.49}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="cfg-fee-cred1">Credito 1x (%)</label>
                <input id="cfg-fee-cred1" class="form-control mono" type="number" step="0.01" min="0" value="${fees.credito_1x_pct ?? 3.19}" />
              </div>
            </div>
            <div class="form-group">
              <label class="form-label" for="cfg-fee-credp">Credito Parcelado (%)</label>
              <input id="cfg-fee-credp" class="form-control mono" type="number" step="0.01" min="0" value="${fees.credito_parcelado_pct ?? 4.99}" />
            </div>
          </section>

          <section class="card card-pad auth-form">
            <h2 class="modal-title">IA Local Opcional (Ollama / LM Studio)</h2>
            <div class="list-card-top">
              <div>
                <strong>Ativar Plug-in IA Local</strong>
                <p class="form-hint">100% offline. Envia apenas totais anonimizados (zero PII).</p>
              </div>
              <label class="switch">
                <input type="checkbox" id="cfg-ai-enabled" ${aiCfg.enabled ? 'checked' : ''} />
                <span class="switch-track"></span>
              </label>
            </div>
            <div class="grid-2">
              <div class="form-group">
                <label class="form-label" for="cfg-ai-prov">Provedor Local</label>
                <select id="cfg-ai-prov" class="form-select">
                  <option value="ollama" ${aiCfg.provider !== 'openai_compatible' ? 'selected' : ''}>Ollama (localhost:11434)</option>
                  <option value="openai_compatible" ${aiCfg.provider === 'openai_compatible' ? 'selected' : ''}>LM Studio / OpenAI Local</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="cfg-ai-url">Endpoint</label>
                <input id="cfg-ai-url" class="form-control mono" type="text" value="${escapeHtml(aiCfg.endpoint || 'http://localhost:11434')}" />
              </div>
            </div>
            <div class="form-group">
              <div class="list-card-top">
                <label class="form-label" for="cfg-ai-model">Modelo Instalado</label>
                <button type="button" class="chip-btn" id="btn-ai-detect">Detectar Modelos</button>
              </div>
              <input id="cfg-ai-model" class="form-control mono" type="text" placeholder="Ex: llama3.2, qwen2.5" value="${escapeHtml(aiCfg.model || '')}" />
              <span id="ai-detect-status" class="form-hint"></span>
            </div>
            <button type="submit" class="btn btn-accent">Salvar Todos os Ajustes</button>
          </section>
        </form>
      `;

      const accentInput = container.querySelector('#cfg-accent');
      accentInput.addEventListener('input', () => {
        const info = global.CTI_THEME.computeLuminance(accentInput.value);
        container.querySelector('#yiq-val').textContent = info.luminance;
        const badge = container.querySelector('#yiq-preview');
        badge.style.background = info.hex;
        badge.style.borderColor = info.hex;
        badge.style.color = info.contrastText;
      });

      container.querySelector('#btn-ai-detect')?.addEventListener('click', async () => {
        const stEl = container.querySelector('#ai-detect-status');
        stEl.textContent = 'Buscando modelos locais...';
        try {
          const det = await global.CTI_API.post('/api/ai-local/models', {
            provider: container.querySelector('#cfg-ai-prov').value,
            endpoint: container.querySelector('#cfg-ai-url').value.trim()
          });
          if (det.online && det.models.length > 0) {
            container.querySelector('#cfg-ai-model').value = det.models[0];
            stEl.textContent = `Modelos encontrados: ${det.models.join(', ')}`;
          } else {
            stEl.textContent = det.error || 'Nenhum modelo encontrado (servidor offline).';
          }
        } catch (err) {
          stEl.textContent = err.message;
        }
      });

      container.querySelector('#form-ajustes-crm').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const updated = await global.CTI_API.put('/api/system/settings', {
            operation_mode: container.querySelector('#cfg-op-mode').value,
            partners_mode_enabled: container.querySelector('#cfg-partners').checked,
            brand_name: container.querySelector('#cfg-brand-name').value.trim(),
            brand_slogan: container.querySelector('#cfg-brand-slogan').value.trim(),
            theme_mode: container.querySelector('#cfg-theme').value,
            focus_mode: container.querySelector('#cfg-focus').checked,
            accent_color: container.querySelector('#cfg-accent').value,
            pix_key: container.querySelector('#cfg-pix-key').value.trim(),
            card_fees: {
              ...fees,
              debito_pct: Number(container.querySelector('#cfg-fee-deb').value || 0),
              credito_1x_pct: Number(container.querySelector('#cfg-fee-cred1').value || 0),
              credito_parcelado_pct: Number(container.querySelector('#cfg-fee-credp').value || 0)
            },
            ia_local_config: {
              enabled: container.querySelector('#cfg-ai-enabled').checked,
              provider: container.querySelector('#cfg-ai-prov').value,
              endpoint: container.querySelector('#cfg-ai-url').value.trim() || 'http://localhost:11434',
              model: container.querySelector('#cfg-ai-model').value.trim()
            },
            printer_config: {
              ...printer,
              paper_width: container.querySelector('#cfg-paper').value,
              driver: container.querySelector('#cfg-driver').value,
              tcp_host: container.querySelector('#cfg-tcp-host').value.trim(),
              tcp_port: Number(container.querySelector('#cfg-tcp-port').value || 9100)
            }
          });
          global.CTI_THEME.applyThemeSettings(updated.settings);
          global.CTI_STATE.setState({ settings: updated.settings });
          Toast.show('Ajustes aplicados e salvos.', 'ok');
          if (ctx && ctx.refreshApp) ctx.refreshApp();
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  async function renderDiagnostico(container, opts = {}) {
    const { escapeHtml } = global.CTI_UI;
    container.innerHTML = `<div class="card card-pad"><p class="form-hint">Executando Raio-X do SQLite...</p></div>`;
    try {
      const rx = await global.CTI_API.get('/api/system/diagnostico/raiox');
      const headerHtml = opts.embedded
        ? `
          <div class="settings-subbar">
            <h2 class="settings-subbar-title">Diagnostico & Integridade SQLite</h2>
            <div class="module-actions">
              <span class="badge ${rx.status === 'OK' ? 'badge-ok' : 'badge-danger'}">PRAGMA: ${escapeHtml(rx.integrity_check)}</span>
              <button type="button" class="btn btn-sm" id="btn-refresh-raiox">Atualizar Raio-X</button>
            </div>
          </div>
        `
        : `
          <div class="module-header">
            <div>
              <p class="eyebrow">Modo Gestao - Caixa-Preta</p>
              <h1 class="module-title">Diagnostico & Integridade</h1>
              <p class="module-subtitle">Verificacao em tempo real do SQLite, WAL e conexoes ativas.</p>
            </div>
            <span class="badge ${rx.status === 'OK' ? 'badge-ok' : 'badge-danger'}">PRAGMA: ${escapeHtml(rx.integrity_check)}</span>
          </div>
        `;
      container.innerHTML = `
        ${headerHtml}
        <section class="kpi-grid">
          <article class="card kpi-card"><span class="eyebrow">Driver</span><strong class="kpi-value mono">${escapeHtml(rx.driver)}</strong></article>
          <article class="card kpi-card"><span class="eyebrow">Tabelas</span><strong class="kpi-value mono">${rx.table_count}</strong></article>
          <article class="card kpi-card"><span class="eyebrow">Banco / WAL</span><strong class="kpi-value mono">${rx.storage?.db_bytes || 0} B</strong><span class="kpi-foot">WAL: ${rx.storage?.wal_bytes || 0} B</span></article>
          <article class="card kpi-card"><span class="eyebrow">Clientes WS</span><strong class="kpi-value mono">${rx.connected_clients || 0}</strong></article>
        </section>
      `;
      container.querySelector('#btn-refresh-raiox')?.addEventListener('click', () => renderDiagnostico(container, opts));
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  global.CTI_VIEW_GESTAO_CFG = { renderRedeLan, renderAjustes, renderDiagnostico };
})(window);
