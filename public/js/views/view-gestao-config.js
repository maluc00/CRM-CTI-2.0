(function attachGestaoConfigViews(global) {
  'use strict';

  function fmtBytes(bytes) {
    const val = Number(bytes || 0);
    if (val < 1024) return `${val} B`;
    if (val < 1024 * 1024) return `${(val / 1024).toFixed(1).replace('.', ',')} KB`;
    return `${(val / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
  }

  function fmtDateTime(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateTimeBr(v) : String(v || '-');
  }

  async function renderRedeLan(container, opts = {}) {
    const { escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando configuração de rede local...');

    try {
      const info = await global.CTI_API.get('/api/system/lan');
      container.innerHTML = `
        <div class="settings-subbar">
          <h2 class="settings-subbar-title">Servidor Local & Acesso no Celular</h2>
          <span class="badge ${info.lanEnabled ? 'badge-ok' : 'badge-warn'}">${info.lanEnabled ? 'Wi-Fi Ativo' : 'Somente este PC'}</span>
        </div>

        <section class="settings-grid">
          <div class="card card-pad">
            <form id="form-lan-cfg" class="auth-form">
              <div class="list-card-top">
                <div><strong>Expor servidor na rede local (Wi-Fi/LAN)</strong><p class="form-hint">Permite abrir no celular ou tablet pela mesma rede.</p></div>
                <label class="switch"><input type="checkbox" id="lan-enabled-chk" ${info.lanEnabled ? 'checked' : ''} /><span class="switch-track"></span></label>
              </div>
              <div class="list-card-top">
                <div><strong>Exigir PIN de Rede para dispositivos externos</strong><p class="form-hint">Bloqueia por 5 minutos após 5 tentativas erradas.</p></div>
                <label class="switch"><input type="checkbox" id="lan-pin-chk" ${info.pinEnabled ? 'checked' : ''} /><span class="switch-track"></span></label>
              </div>
              <div class="form-group">
                <label class="form-label" for="lan-port-input">Porta HTTP do servidor</label>
                <input id="lan-port-input" class="form-control mono" type="text" inputmode="numeric" data-mask="digits" maxlength="5" value="${escapeHtml(info.configuredPort || info.port)}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="lan-ip-select">Interface / IP preferencial</label>
                <select id="lan-ip-select" class="form-select mono">
                  <option value="">Automático (${escapeHtml(info.primaryIp)})</option>
                  ${(info.interfaces || []).map((i) => `<option value="${escapeHtml(i.address)}" ${info.preferredIp === i.address ? 'selected' : ''}>${escapeHtml(i.address)} - ${escapeHtml(i.interface)}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="lan-custom-pin">Alterar PIN de Rede (opcional, 4 a 6 dígitos)</label>
                <input id="lan-custom-pin" class="form-control mono" type="text" inputmode="numeric" data-mask="digits" maxlength="6" placeholder="Atual: ${escapeHtml(info.pinCode || 'oculto')}" />
              </div>
              <div class="module-actions">
                <button type="submit" class="btn btn-accent" id="btn-save-lan">Salvar Configuração de Rede</button>
                <button type="button" class="btn" id="btn-regen-lan-pin">Gerar Novo PIN</button>
              </div>
            </form>
          </div>

          <div class="card card-pad" style="display:flex; flex-direction:column; align-items:center; gap:12px; text-align:center;">
            <p class="eyebrow">Pareamento Rápido</p>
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
        const portVal = Number(container.querySelector('#lan-port-input').value);
        if (!Number.isInteger(portVal) || portVal < 1024 || portVal > 65535) {
          Toast.show('Informe uma porta HTTP válida entre 1024 e 65535.', 'warning');
          return;
        }
        const customPin = container.querySelector('#lan-custom-pin').value.trim();
        if (customPin && !/^\d{4,6}$/.test(customPin)) {
          Toast.show('O PIN de Rede deve ter entre 4 e 6 dígitos numéricos.', 'warning');
          return;
        }
        const saveBtn = container.querySelector('#btn-save-lan');
        const origLabel = saveBtn.textContent;
        saveBtn.disabled = true;
        saveBtn.textContent = 'Salvando...';
        try {
          const payload = {
            lan_enabled: container.querySelector('#lan-enabled-chk').checked,
            pin_enabled: container.querySelector('#lan-pin-chk').checked,
            server_port: portVal,
            preferred_ip: container.querySelector('#lan-ip-select').value
          };
          if (customPin) payload.custom_pin = customPin;
          const res = await global.CTI_API.put('/api/system/lan', payload);
          Toast.show(res.restart_required ? 'Salvo. Reinicie o servidor para aplicar nova porta/bind.' : 'Configuração LAN atualizada.', 'ok');
          renderRedeLan(container, opts);
        } catch (err) {
          Toast.show(err.message, 'danger');
          saveBtn.disabled = false;
          saveBtn.textContent = origLabel;
        }
      });

      const regenBtn = container.querySelector('#btn-regen-lan-pin');
      regenBtn.addEventListener('click', async () => {
        const ok = await global.CTI_UI.ActionDialog.confirm({
          title: 'Gerar Novo PIN LAN?',
          message: 'Todos os celulares conectados na rede Wi-Fi serão desconectados e precisarão ler o novo QR Code.',
          confirmLabel: 'Gerar Novo PIN',
          danger: true
        });
        if (!ok) return;
        regenBtn.disabled = true;
        try {
          await global.CTI_API.put('/api/system/lan', { regenerate: true });
          Toast.show('Novo PIN gerado. Dispositivos antigos precisarão revalidar.', 'ok');
          renderRedeLan(container, opts);
        } catch (err) {
          Toast.show(err.message, 'danger');
          regenBtn.disabled = false;
        }
      });

      container.querySelector('#btn-copy-lan-url').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(info.lanUrl || info.baseUrl);
          Toast.show('Link copiado para a área de transferência.', 'ok');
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
    container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando ajustes da oficina...');

    try {
      const res = await global.CTI_API.get('/api/system/settings');
      const s = res.settings || {};
      const printer = s.printer_config || {};
      const aiCfg = s.ia_local_config || { enabled: false, provider: 'ollama', endpoint: 'http://localhost:11434', model: '' };
      const sw = s.switches || {};
      const yiqInfo = global.CTI_THEME.computeLuminance(s.accent_color || '#0F766E');

      container.innerHTML = `
        <form id="form-ajustes-crm" class="settings-adv-stack" style="margin-top:0;">
          <div class="settings-grid">
            <section class="card card-pad auth-form">
              <h2 class="modal-title">Identidade da Oficina</h2>
              <div class="form-group">
                <label class="form-label" for="cfg-brand-name">Nome da Oficina</label>
                <input id="cfg-brand-name" class="form-control" type="text" value="${escapeHtml(s.brand_name || '')}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="cfg-brand-slogan">Subtítulo / Slogan</label>
                <input id="cfg-brand-slogan" class="form-control" type="text" value="${escapeHtml(s.brand_slogan || '')}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="cfg-op-mode">Escopo de Trabalho</label>
                <select id="cfg-op-mode" class="form-select">
                  <option value="OPTICAL_ONLY" ${s.operation_mode === 'OPTICAL_ONLY' ? 'selected' : ''}>Somente Óptica</option>
                  <option value="HYBRID" ${s.operation_mode === 'HYBRID' ? 'selected' : ''}>Híbrido (Óptica + Afiação/Cutelaria)</option>
                  <option value="CUTLERY_ONLY" ${s.operation_mode === 'CUTLERY_ONLY' ? 'selected' : ''}>Somente Cutelaria / Afiação</option>
                </select>
              </div>
            </section>

            <section class="card card-pad auth-form">
              <h2 class="modal-title">Aparência & Sons</h2>
              <div class="form-group">
                <label class="form-label" for="cfg-theme">Tema</label>
                <select id="cfg-theme" class="form-select">
                  <option value="warm-atelier" ${s.theme_mode === 'warm-atelier' ? 'selected' : ''}>Warm Atelier (Claro acolhedor)</option>
                  <option value="titanium-dark" ${s.theme_mode === 'titanium-dark' ? 'selected' : ''}>Titanium Dark (Escuro)</option>
                </select>
              </div>
              <div class="list-card-top">
                <div><strong>Modo Foco Universal (F8)</strong><p class="form-hint">Reduz distrações visuais durante o expediente.</p></div>
                <label class="switch"><input type="checkbox" id="cfg-focus" ${s.focus_mode ? 'checked' : ''} /><span class="switch-track"></span></label>
              </div>
              <div class="form-group">
                <label class="form-label" for="cfg-accent">Cor de Destaque (YIQ: <span id="yiq-val" class="mono">${yiqInfo.luminance}</span>)</label>
                <div style="display:flex; gap:10px; align-items:center;">
                  <input id="cfg-accent" type="color" value="${escapeHtml(yiqInfo.hex)}" style="width:54px; height:38px; border:none; background:none; cursor:pointer;" />
                  <span id="yiq-preview" class="badge" style="background:${yiqInfo.hex}; color:${yiqInfo.contrastText}; border-color:${yiqInfo.hex};">Contraste automático</span>
                </div>
              </div>
              <div class="list-card-top">
                <div><strong>Alertas Sonoros</strong><p class="form-hint">Sinais sutis de bancada, caixa e rede (offline).</p></div>
                <label class="switch"><input type="checkbox" id="cfg-sound-enabled" ${global.CTI_AUDIO?.isEnabled() !== false ? 'checked' : ''} /><span class="switch-track"></span></label>
              </div>
              <div class="module-actions" style="gap:6px; flex-wrap:wrap;">
                <button type="button" class="chip-btn" data-test-sound="lan">Testar LAN</button>
                <button type="button" class="chip-btn" data-test-sound="ready">Testar OS Pronta</button>
                <button type="button" class="chip-btn" data-test-sound="cash">Testar Caixa</button>
              </div>
            </section>

            <section class="card card-pad auth-form">
              <h2 class="modal-title">Impressora & Comprovante</h2>
              <div class="form-group">
                <label class="form-label" for="cfg-paper">Papel / Bobina Padrão</label>
                <select id="cfg-paper" class="form-select">
                  <option value="80mm" ${printer.paper_width === '80mm' ? 'selected' : ''}>Bobina 80mm (48 colunas)</option>
                  <option value="76mm" ${printer.paper_width === '76mm' ? 'selected' : ''}>Bobina 76mm (42 colunas)</option>
                  <option value="58mm" ${printer.paper_width === '58mm' ? 'selected' : ''}>Bobina 58mm (32 colunas)</option>
                  <option value="50x30mm" ${printer.paper_width === '50x30mm' ? 'selected' : ''}>Etiqueta 50x30mm</option>
                  <option value="A4" ${printer.paper_width === 'A4' ? 'selected' : ''}>Folha A4</option>
                </select>
              </div>
              <p class="form-hint">Personalize os blocos, cabeçalho e prévia dos comprovantes no editor visual.</p>
              <div>
                <button type="button" class="btn" id="btn-printer-blocks">Editar Layout & Preview ao Vivo</button>
              </div>
            </section>
          </div>

          <details class="disclosure-box settings-adv-disclosure">
            <summary>Opções Avançadas (Impressão Direta, Parceiros & IA Local)</summary>
            <div class="disclosure-body settings-grid">
              <div class="card card-pad auth-form">
                <h3 class="modal-title" style="font-size:15px;">Impressão Direta (Sem Diálogo)</h3>
                <div class="form-group">
                  <label class="form-label" for="cfg-driver">Modo de Saída</label>
                  <select id="cfg-driver" class="form-select">
                    <option value="BROWSER" ${printer.driver === 'BROWSER' ? 'selected' : ''}>Navegador (Preview / PDF / Padrão)</option>
                    <option value="TCP_9100" ${printer.driver === 'TCP_9100' ? 'selected' : ''}>Rede / Wi-Fi TCP 9100 (RAW)</option>
                    <option value="USB_WINDOWS" ${printer.driver === 'USB_WINDOWS' ? 'selected' : ''}>USB Windows Spooler RAW</option>
                  </select>
                </div>
                <div class="grid-2">
                  <div class="form-group">
                    <label class="form-label" for="cfg-tcp-host">IP Impressora Rede</label>
                    <input id="cfg-tcp-host" class="form-control mono" type="text" placeholder="192.168.0.50" value="${escapeHtml(printer.tcp_host || '')}" />
                  </div>
                  <div class="form-group">
                    <label class="form-label" for="cfg-tcp-port">Porta TCP</label>
                    <input id="cfg-tcp-port" class="form-control mono" type="text" inputmode="numeric" data-mask="digits" maxlength="5" value="${escapeHtml(printer.tcp_port || 9100)}" />
                  </div>
                </div>
                <div class="form-group">
                  <div class="list-card-top">
                    <label class="form-label" for="cfg-usb-printer">Impressora USB Windows</label>
                    <button type="button" class="chip-btn" id="btn-detect-usb">Detectar</button>
                  </div>
                  <input id="cfg-usb-printer" class="form-control mono" type="text" list="cfg-usb-list" placeholder="Ex: EPSON TM-T20 Receipt" value="${escapeHtml(printer.usb_printer_name || '')}" />
                  <datalist id="cfg-usb-list"></datalist>
                  <span id="usb-detect-status" class="form-hint"></span>
                </div>
              </div>

              <div class="card card-pad auth-form">
                <h3 class="modal-title" style="font-size:15px;">Parceiros & IA Local (Offline)</h3>
                <div class="list-card-top">
                  <div><strong>Modo Parceiros & Comissões</strong><p class="form-hint">Ativa o menu de repasses por técnico parceiro.</p></div>
                  <label class="switch"><input type="checkbox" id="cfg-partners" ${s.partners_mode_enabled ? 'checked' : ''} /><span class="switch-track"></span></label>
                </div>
                <div class="list-card-top">
                  <div><strong>Plug-in IA Local (Ollama / LM Studio)</strong><p class="form-hint">100% offline. Envia apenas totais anonimizados.</p></div>
                  <label class="switch"><input type="checkbox" id="cfg-ai-enabled" ${aiCfg.enabled ? 'checked' : ''} /><span class="switch-track"></span></label>
                </div>
                <div class="grid-2">
                  <div class="form-group">
                    <label class="form-label" for="cfg-ai-prov">Provedor</label>
                    <select id="cfg-ai-prov" class="form-select">
                      <option value="ollama" ${aiCfg.provider !== 'openai_compatible' ? 'selected' : ''}>Ollama</option>
                      <option value="openai_compatible" ${aiCfg.provider === 'openai_compatible' ? 'selected' : ''}>LM Studio / OpenAI</option>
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
                    <button type="button" class="chip-btn" id="btn-ai-detect">Detectar</button>
                  </div>
                  <input id="cfg-ai-model" class="form-control mono" type="text" placeholder="Ex: llama3.2, qwen2.5" value="${escapeHtml(aiCfg.model || '')}" />
                  <span id="ai-detect-status" class="form-hint"></span>
                </div>
              </div>
            </div>
          </details>

          <div class="settings-subbar" style="margin:0;">
            <span class="form-hint">As configurações de PIX e taxas da maquininha ficam na aba Financeiro.</span>
            <button type="submit" class="btn btn-accent" id="btn-save-ajustes">Salvar Minha Oficina</button>
          </div>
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

      container.querySelector('#btn-printer-blocks')?.addEventListener('click', () => {
        if (global.CTI_PRINT_COMPOSER) {
          global.CTI_PRINT_COMPOSER.open({ ...s, printer_config: printer }, () => renderAjustes(container, ctx, opts));
        } else {
          global.CTI_PRINTER.openPrintBlocksEditorModal(printer, () => renderAjustes(container, ctx, opts));
        }
      });

      container.querySelector('#cfg-sound-enabled')?.addEventListener('change', (ev) => {
        global.CTI_AUDIO?.setEnabled(ev.target.checked);
      });
      for (const sBtn of container.querySelectorAll('[data-test-sound]')) {
        sBtn.addEventListener('click', () => {
          if (global.CTI_AUDIO?.isEnabled() === false) { Toast.show('Ative os Alertas Sonoros para ouvir.', 'info'); return; }
          const k = sBtn.getAttribute('data-test-sound');
          if (k === 'lan') global.CTI_AUDIO?.playLanJoin();
          else if (k === 'ready') global.CTI_AUDIO?.playOrderReady();
          else if (k === 'cash') global.CTI_AUDIO?.playCashIn();
        });
      }

      const usbBtn = container.querySelector('#btn-detect-usb');
      usbBtn?.addEventListener('click', async () => {
        const stEl = container.querySelector('#usb-detect-status');
        const listEl = container.querySelector('#cfg-usb-list');
        usbBtn.disabled = true;
        stEl.textContent = 'Consultando spooler do Windows...';
        try {
          const det = await global.CTI_API.get('/api/printer/windows-printers');
          const printers = Array.isArray(det.printers) ? det.printers : [];
          listEl.innerHTML = printers.map((p) => `<option value="${escapeHtml(p)}"></option>`).join('');
          if (printers.length > 0) {
            if (!container.querySelector('#cfg-usb-printer').value.trim()) {
              container.querySelector('#cfg-usb-printer').value = printers[0];
            }
            stEl.textContent = `${printers.length} impressora(s) encontrada(s): ${printers.join(', ')}`;
          } else {
            stEl.textContent = 'Nenhuma impressora Windows detectada.';
          }
        } catch (err) {
          stEl.textContent = err.message;
        } finally {
          usbBtn.disabled = false;
        }
      });

      const aiBtn = container.querySelector('#btn-ai-detect');
      aiBtn?.addEventListener('click', async () => {
        const stEl = container.querySelector('#ai-detect-status');
        aiBtn.disabled = true;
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
        } finally {
          aiBtn.disabled = false;
        }
      });

      container.querySelector('#form-ajustes-crm').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const saveBtn = container.querySelector('#btn-save-ajustes');
        const driver = container.querySelector('#cfg-driver').value;
        const tcpPort = Number(container.querySelector('#cfg-tcp-port').value || 9100);
        if (driver === 'TCP_9100' && (!Number.isInteger(tcpPort) || tcpPort < 1 || tcpPort > 65535)) {
          Toast.show('Informe uma porta TCP válida (1 a 65535).', 'warning');
          return;
        }
        const origLabel = saveBtn.textContent;
        saveBtn.disabled = true;
        saveBtn.textContent = 'Salvando...';
        try {
          const updated = await global.CTI_API.put('/api/system/settings', {
            operation_mode: container.querySelector('#cfg-op-mode').value,
            partners_mode_enabled: container.querySelector('#cfg-partners').checked,
            brand_name: container.querySelector('#cfg-brand-name').value.trim(),
            brand_slogan: container.querySelector('#cfg-brand-slogan').value.trim(),
            theme_mode: container.querySelector('#cfg-theme').value,
            focus_mode: container.querySelector('#cfg-focus').checked,
            accent_color: container.querySelector('#cfg-accent').value,
            switches: sw,
            ia_local_config: {
              enabled: container.querySelector('#cfg-ai-enabled').checked,
              provider: container.querySelector('#cfg-ai-prov').value,
              endpoint: container.querySelector('#cfg-ai-url').value.trim() || 'http://localhost:11434',
              model: container.querySelector('#cfg-ai-model').value.trim()
            },
            printer_config: {
              ...printer,
              paper_width: container.querySelector('#cfg-paper').value,
              driver,
              tcp_host: container.querySelector('#cfg-tcp-host').value.trim(),
              tcp_port: tcpPort || 9100,
              usb_printer_name: container.querySelector('#cfg-usb-printer').value.trim()
            }
          });
          global.CTI_THEME.applyThemeSettings(updated.settings);
          global.CTI_STATE.setState({ settings: updated.settings });
          Toast.show('Configurações da oficina salvas.', 'ok');
          if (ctx && ctx.refreshApp) ctx.refreshApp();
        } catch (err) {
          Toast.show(err.message, 'danger');
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = origLabel;
        }
      });
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  async function renderFinanceiroConfig(container, ctx) {
    const { escapeHtml, Toast } = global.CTI_UI;
    container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando PIX e taxas da maquininha...');

    try {
      const res = await global.CTI_API.get('/api/system/settings');
      const s = res.settings || {};
      const fees = s.card_fees || {};

      container.innerHTML = `
        <form id="form-financeiro-cfg" class="settings-adv-stack" style="margin-top:0; max-width:780px;">
          <section class="card card-pad auth-form">
            <div>
              <h2 class="modal-title" style="margin:0;">Chave PIX da Oficina</h2>
              <p class="form-hint" style="margin-top:2px;">Usada no recebimento rápido do balcão e no código PIX copia-e-cola.</p>
            </div>
            <div class="form-group">
              <label class="form-label" for="cfg-pix-key">Chave PIX (CPF, CNPJ, E-mail, Celular ou Aleatória)</label>
              <input id="cfg-pix-key" class="form-control mono" type="text" placeholder="Ex: 11999999999 ou chave aleatória" value="${escapeHtml(s.pix_key || '')}" />
            </div>
          </section>

          <section class="card card-pad auth-form">
            <div>
              <h2 class="modal-title" style="margin:0;">Taxas de Maquininha & PIX</h2>
              <p class="form-hint" style="margin-top:2px;">Aplicadas automaticamente no Caixa, PDV e cálculo de valor líquido.</p>
            </div>
            ${global.CTI_CARD_FEES ? global.CTI_CARD_FEES.renderHtml(fees) : ''}
          </section>

          <div class="settings-subbar" style="margin:0;">
            <span class="form-hint">Alterações valem para os próximos lançamentos.</span>
            <button type="submit" class="btn btn-accent" id="btn-save-financeiro-cfg">Salvar Financeiro</button>
          </div>
        </form>
      `;

      container.querySelector('#form-financeiro-cfg').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const saveBtn = container.querySelector('#btn-save-financeiro-cfg');
        const origLabel = saveBtn.textContent;
        saveBtn.disabled = true;
        saveBtn.textContent = 'Salvando...';
        try {
          const updated = await global.CTI_API.put('/api/system/settings', {
            pix_key: container.querySelector('#cfg-pix-key').value.trim(),
            card_fees: global.CTI_CARD_FEES ? global.CTI_CARD_FEES.readValues(container, fees) : fees
          });
          global.CTI_STATE.setState({ settings: updated.settings });
          Toast.show('PIX e taxas salvos com sucesso.', 'ok');
          if (ctx && ctx.refreshApp) ctx.refreshApp();
        } catch (err) {
          Toast.show(err.message, 'danger');
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = origLabel;
        }
      });
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  async function renderDiagnostico(container, opts = {}) {
    const { escapeHtml } = global.CTI_UI;
    container.innerHTML = global.CTI_UI.renderViewSkeleton('Executando Raio-X do SQLite...');
    try {
      const rx = await global.CTI_API.get('/api/system/diagnostico/raiox');
      const countEntries = Object.entries(rx.counts || {});
      const logs = Array.isArray(rx.recent_logs) ? rx.recent_logs : [];
      container.innerHTML = `
        <div class="settings-subbar">
          <h2 class="settings-subbar-title">Diagnóstico & Integridade SQLite</h2>
          <div class="module-actions">
            <span class="badge ${rx.status === 'OK' ? 'badge-ok' : 'badge-danger'}">PRAGMA: ${escapeHtml(rx.integrity_check)}</span>
            <button type="button" class="btn btn-sm" id="btn-export-raiox-md">Exportar Markdown (Ctrl+Shift+D)</button>
            <button type="button" class="btn btn-sm" id="btn-refresh-raiox">Atualizar Raio-X</button>
          </div>
        </div>
        <section class="kpi-grid">
          <article class="card kpi-card"><span class="eyebrow">Driver</span><strong class="kpi-value mono">${escapeHtml(rx.driver)}</strong></article>
          <article class="card kpi-card"><span class="eyebrow">Tabelas / Schema</span><strong class="kpi-value mono">${rx.table_count} (v${escapeHtml(rx.schema_version || '1.0.0')})</strong></article>
          <article class="card kpi-card"><span class="eyebrow">Banco / WAL</span><strong class="kpi-value mono">${fmtBytes(rx.storage?.db_bytes || 0)}</strong><span class="kpi-foot">WAL: ${fmtBytes(rx.storage?.wal_bytes || 0)}</span></article>
          <article class="card kpi-card"><span class="eyebrow">Clientes WS</span><strong class="kpi-value mono">${rx.connected_clients || 0}</strong></article>
        </section>
        ${countEntries.length > 0 ? `
          <section class="card card-pad" style="margin-top:16px;">
            <p class="eyebrow" style="margin-bottom:8px;">Registros por Tabela</p>
            <div class="chip-grid">${countEntries.map(([tbl, cnt]) => `<span class="badge mono">${escapeHtml(tbl)}: ${Number(cnt || 0)}</span>`).join('')}</div>
          </section>
        ` : ''}
        <section class="card card-pad" style="margin-top:16px;">
          <p class="eyebrow" style="margin-bottom:8px;">Caixa-Preta (Últimos Eventos / Erros: ${logs.length})</p>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Data/Hora</th><th>Nível</th><th>Origem / Módulo</th><th>Código</th><th>Mensagem</th></tr></thead>
              <tbody>
                ${logs.map((l) => `
                  <tr>
                    <td class="mono">${escapeHtml(fmtDateTime(l.criado_em))}</td>
                    <td><span class="badge ${l.nivel === 'ERROR' || l.nivel === 'FATAL' ? 'badge-danger' : 'badge-warn'}">${escapeHtml(l.nivel)}</span></td>
                    <td>${escapeHtml(l.origem)} / ${escapeHtml(l.modulo)}</td>
                    <td class="mono">${escapeHtml(l.codigo_erro || '-')}</td>
                    <td>${escapeHtml(l.mensagem)}</td>
                  </tr>
                `).join('') || '<tr><td colspan="5" class="form-hint">Nenhum erro ou aviso registrado na Caixa-Preta.</td></tr>'}
              </tbody>
            </table>
          </div>
          <div class="list-cards-mobile">
            ${logs.map((l) => `
              <article class="card list-card">
                <div class="list-card-top">
                  <span class="mono form-hint">${escapeHtml(fmtDateTime(l.criado_em))}</span>
                  <span class="badge ${l.nivel === 'ERROR' || l.nivel === 'FATAL' ? 'badge-danger' : 'badge-warn'}">${escapeHtml(l.nivel)}</span>
                </div>
                <div class="row-between form-hint"><strong>${escapeHtml(l.origem)} / ${escapeHtml(l.modulo)}</strong><span class="mono">${escapeHtml(l.codigo_erro || '-')}</span></div>
                <p class="form-hint">${escapeHtml(l.mensagem)}</p>
              </article>
            `).join('') || '<div class="empty-state"><strong>Caixa-Preta limpa</strong><span>Nenhum erro ou aviso registrado recentemente.</span></div>'}
          </div>
        </section>
      `;
      container.querySelector('#btn-export-raiox-md')?.addEventListener('click', () => { global.CTI_TELEMETRY?.openTelemetryModal(); });
      container.querySelector('#btn-refresh-raiox')?.addEventListener('click', () => renderDiagnostico(container, opts));
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  global.CTI_VIEW_GESTAO_CFG = { renderRedeLan, renderAjustes, renderFinanceiroConfig, renderDiagnostico };
})(window);
