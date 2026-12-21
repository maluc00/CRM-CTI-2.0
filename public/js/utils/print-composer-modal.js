(function attachPrintComposerModal(global) {
  'use strict';

  const PROFILE_TABS = [
    { key: 'client_print', docType: 'CLIENT_PRINT', paper: '80mm', label: 'Cliente (Impressa)' },
    { key: 'client_digital', docType: 'CLIENT_DIGITAL', paper: '80mm', label: 'Cliente (WPP/PNG)' },
    { key: 'workshop', docType: 'WORKSHOP_ORDER', paper: '80mm', label: 'Oficina' },
    { key: 'combined', docType: 'COMBINED_STUB', paper: '80mm', label: 'Completa c/ Picote' },
    { key: 'label', docType: 'WORKSHOP_ORDER', paper: '50x30mm', label: 'Etiqueta 50x30' }
  ];

  const SAMPLE_ORDER = {
    codigo_os: 'OS-2026-0142',
    estagio_operacional: 'PRONTO',
    status: 'PRONTO',
    prioridade_sla: 'URGENTE',
    criado_em: '2026-12-21 10:30',
    cliente_nome: 'Mariana Duarte',
    cliente_telefone: '(11) 98765-4321',
    marca_modelo: 'Ray-Ban Wayfarer',
    material_peca: 'Acetato',
    medida_aro_ponte_haste: '52-18-140',
    tipo_lente: 'MULTIFOCAL',
    estado_lentes: ['Micro-risco prévio OD'],
    localizador_fisico: 'GAV-04',
    observacoes: 'Conferir tensão da charneira esquerda.',
    itens: [
      { quantidade: 1, descricao: 'Solda e Restauração em Acetato', valor_total: 60 },
      { quantidade: 1, descricao: 'Troca de Par de Plaquetas Ray-Ban', valor_total: 50 }
    ],
    subtotal: 110,
    desconto_valor: 0,
    desconto_tipo: 'VALOR',
    valor_total: 110,
    valor_pago: 50,
    saldo_devedor: 60
  };

  function getProfileDefaults(key, legacy = {}) {
    const isClientOnly = key === 'client_print' || key === 'client_digital';
    const isWorkshop = key === 'workshop' || key === 'label';
    return {
      show_slogan: legacy.show_slogan !== false,
      show_contact: true,
      show_address: !isWorkshop,
      show_document_id: !isWorkshop,
      show_hours: isClientOnly,
      show_piece_info: legacy.show_piece_info !== false,
      show_locator: !isClientOnly && legacy.show_locator !== false,
      show_observations: true,
      show_values: !isWorkshop,
      show_pix: !isWorkshop,
      show_lens_risk: legacy.show_lens_risk !== false,
      show_client_stub: key === 'combined' && legacy.show_client_stub !== false,
      show_qr: false,
      header_title: key === 'client_digital' ? 'Comprovante Digital de Atendimento'
        : (key === 'client_print' ? 'Comprovante do Cliente'
          : (key === 'workshop' ? 'Via Interna da Oficina' : '')),
      thanks_note: isClientOnly ? 'Obrigado pela preferência!' : '',
      footer_note: legacy.footer_note ?? ''
    };
  }

  function buildLocalPreviewLines(tabMeta, profile, brandName, brandSlogan, contact, pixKey) {
    const cols = tabMeta.paper === '50x30mm' ? 28 : 44;
    const sep = '-'.repeat(cols);
    const lines = [];
    if (tabMeta.paper === '50x30mm') {
      lines.push(SAMPLE_ORDER.codigo_os, SAMPLE_ORDER.cliente_nome);
      if (profile.show_piece_info) lines.push(SAMPLE_ORDER.marca_modelo);
      if (profile.show_locator) lines.push(`LOC: ${SAMPLE_ORDER.localizador_fisico}`);
      lines.push(SAMPLE_ORDER.itens[0].descricao.slice(0, cols));
      return lines;
    }
    lines.push((brandName || 'Sua Oficina').toUpperCase());
    if (profile.show_slogan && brandSlogan) lines.push(brandSlogan);
    if (profile.header_title) lines.push(profile.header_title);
    if (tabMeta.key !== 'workshop') {
      if (profile.show_contact && contact.telefone) lines.push(`Tel/WPP: ${contact.telefone}`);
      if (profile.show_document_id && contact.cnpj_cpf) lines.push(`Doc: ${contact.cnpj_cpf}`);
      if (profile.show_address && contact.endereco) lines.push(contact.endereco);
      if (profile.show_hours && contact.horario) lines.push(`Horário: ${contact.horario}`);
      if (profile.show_contact && contact.instagram) lines.push(contact.instagram);
    }
    lines.push(sep);
    lines.push(`OS: ${SAMPLE_ORDER.codigo_os}  |  ${tabMeta.key === 'workshop' ? 'URGENTE' : SAMPLE_ORDER.status}`);
    if (profile.show_locator && tabMeta.key !== 'client_print' && tabMeta.key !== 'client_digital') {
      lines.push(`LOCALIZADOR: ${SAMPLE_ORDER.localizador_fisico}`);
    }
    lines.push(`Cliente: ${SAMPLE_ORDER.cliente_nome}`);
    if (profile.show_piece_info) lines.push(`Peça: ${SAMPLE_ORDER.marca_modelo} | ${SAMPLE_ORDER.material_peca}`);
    if (profile.show_observations && (tabMeta.key === 'workshop' || tabMeta.key === 'combined')) {
      lines.push(`Obs.: ${SAMPLE_ORDER.observacoes}`);
    }
    lines.push(sep);
    for (const it of SAMPLE_ORDER.itens) {
      lines.push(`${tabMeta.key === 'workshop' ? '[ ] ' : ''}${it.quantidade}x ${it.descricao}`);
      if (profile.show_values) lines.push(`    R$ ${it.valor_total.toFixed(2).replace('.', ',')}`);
    }
    if (profile.show_values) {
      lines.push(sep);
      lines.push('TOTAL: R$ 110,00  |  PAGO: R$ 50,00');
      lines.push('SALDO: R$ 60,00');
    }
    if (profile.show_pix && pixKey && tabMeta.key !== 'workshop') {
      lines.push(sep, `PIX: ${pixKey}`);
    }
    if (profile.show_lens_risk && tabMeta.key !== 'workshop') {
      lines.push(sep, 'TERMO DE CIÊNCIA — LENTES:');
      lines.push(`Prévia: ${SAMPLE_ORDER.estado_lentes.join(', ')}.`);
      if (tabMeta.key !== 'client_digital') lines.push('Assinatura: _______________________');
    }
    if (profile.show_client_stub && tabMeta.key === 'combined') {
      lines.push(sep, '--- PICOTE CANHOTO DO CLIENTE ---');
      lines.push(`${SAMPLE_ORDER.codigo_os} | ${SAMPLE_ORDER.cliente_nome}`);
    }
    if (profile.footer_note || profile.thanks_note) {
      lines.push(sep);
      if (profile.footer_note) lines.push(profile.footer_note);
      if (profile.thanks_note) lines.push(profile.thanks_note);
    }
    if (profile.show_qr) lines.push('', '[ QR Code de rastreio ]');
    return lines;
  }

  function open(settingsInput = {}, onSaved) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const settings = settingsInput || global.CTI_STATE?.state?.settings || {};
    const printerCfg = settings.printer_config || {};
    const legacy = printerCfg.blocks || {};
    const profiles = {};
    for (const t of PROFILE_TABS) {
      profiles[t.key] = { ...getProfileDefaults(t.key, legacy), ...(printerCfg.profiles?.[t.key] || {}) };
    }
    const contact = { ...(settings.company_contact || {}) };
    let activeKey = 'client_print';
    const brandName = settings.brand_name || 'CTI Pro Oficina';
    const brandSlogan = settings.brand_slogan || 'Oficina de Precisão Óptica';
    const pixKey = settings.pix_key || '';

    ModalManager.open({
      size: 'lg',
      title: 'Editor de Composição dos Comprovantes',
      subtitle: `Usando automaticamente o nome "${brandName}" e o slogan cadastrados em Ajustes`,
      guardDirty: true,
      bodyHtml: `
        <div class="auth-form" style="gap:12px;">
          <div class="module-tabs" style="border-bottom:none; padding-bottom:0;" id="comp-profile-tabs">
            ${PROFILE_TABS.map((t) => `<button type="button" class="module-tab-btn ${t.key === activeKey ? 'active' : ''}" data-comp-tab="${t.key}">${t.label}</button>`).join('')}
          </div>
          <div class="grid-2" style="align-items:start;">
            <div class="auth-form" id="comp-controls-mount"></div>
            <div class="card card-pad" style="background:var(--bg-subtle);">
              <div class="list-card-top" style="margin-bottom:8px;">
                <span class="eyebrow">Preview ao vivo</span>
                <span class="badge mono" id="comp-preview-badge">Cliente (Impressa)</span>
              </div>
              <div class="receipt-preview" id="comp-preview-box" style="margin:0 auto; max-height:52vh; overflow:auto;"></div>
            </div>
          </div>
          <details class="disclosure-box">
            <summary style="cursor:pointer; font-weight:600;">Dados opcionais da oficina (exibidos quando preenchidos e ligados)</summary>
            <div class="grid-2" style="margin-top:10px; gap:8px;">
              <input id="comp-c-tel" class="form-control" type="text" placeholder="Telefone / WhatsApp da oficina" value="${escapeHtml(contact.telefone || '')}" />
              <input id="comp-c-doc" class="form-control" type="text" placeholder="CNPJ ou CPF" value="${escapeHtml(contact.cnpj_cpf || '')}" />
              <input id="comp-c-end" class="form-control" type="text" placeholder="Endereço completo" value="${escapeHtml(contact.endereco || '')}" />
              <input id="comp-c-hrs" class="form-control" type="text" placeholder="Horário (ex.: Seg-Sex 09h às 18h)" value="${escapeHtml(contact.horario || '')}" />
              <input id="comp-c-ig" class="form-control" type="text" placeholder="Instagram / Site (ex.: @suaoficina)" value="${escapeHtml(contact.instagram || '')}" />
            </div>
          </details>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn" data-comp-cancel>Cancelar</button>
        <button type="button" class="btn btn-accent" data-comp-save>Salvar Composição</button>
      `,
      onMount: (win, ctrl) => {
        const controlsMount = win.querySelector('#comp-controls-mount');
        const previewBox = win.querySelector('#comp-preview-box');
        const previewBadge = win.querySelector('#comp-preview-badge');
        const saveBtn = win.querySelector('[data-comp-save]');

        function readContact() {
          contact.telefone = win.querySelector('#comp-c-tel').value.trim();
          contact.cnpj_cpf = win.querySelector('#comp-c-doc').value.trim();
          contact.endereco = win.querySelector('#comp-c-end').value.trim();
          contact.horario = win.querySelector('#comp-c-hrs').value.trim();
          contact.instagram = win.querySelector('#comp-c-ig').value.trim();
        }

        function refreshPreview() {
          readContact();
          const tabMeta = PROFILE_TABS.find((t) => t.key === activeKey);
          previewBadge.textContent = tabMeta.label;
          const lines = buildLocalPreviewLines(tabMeta, profiles[activeKey], brandName, brandSlogan, contact, pixKey);
          previewBox.innerHTML = `<pre style="margin:0; font-size:11.5px; white-space:pre-wrap;">${escapeHtml(lines.join('\n'))}</pre>`;
        }

        function renderControls() {
          const p = profiles[activeKey];
          const isClientOnly = activeKey === 'client_print' || activeKey === 'client_digital';
          const isLabel = activeKey === 'label';
          const sw = (id, label, disabled = false) => `
            <div class="list-card-top" style="font-size:12.5px; ${disabled ? 'opacity:0.45;' : ''}">
              <span>${label}</span>
              <label class="switch"><input type="checkbox" data-prof-chk="${id}" ${p[id] ? 'checked' : ''} ${disabled ? 'disabled' : ''} /><span class="switch-track"></span></label>
            </div>
          `;
          controlsMount.innerHTML = `
            ${!isLabel ? sw('show_slogan', 'Exibir slogan abaixo do nome') : ''}
            ${!isLabel && activeKey !== 'workshop' ? sw('show_contact', 'Telefone / Instagram') : ''}
            ${!isLabel && activeKey !== 'workshop' ? sw('show_address', 'Endereço') : ''}
            ${!isLabel && activeKey !== 'workshop' ? sw('show_document_id', 'CNPJ / CPF') : ''}
            ${!isLabel && activeKey !== 'workshop' ? sw('show_hours', 'Horário de funcionamento') : ''}
            ${sw('show_piece_info', 'Dados da peça (marca/material)')}
            ${sw('show_locator', 'Localizador / gaveta interno', isClientOnly)}
            ${!isLabel && !isClientOnly ? sw('show_observations', 'Observações técnicas internas') : ''}
            ${!isLabel ? sw('show_values', 'Valores, totais e saldo') : ''}
            ${!isLabel && activeKey !== 'workshop' ? sw('show_pix', 'Chave PIX (quando houver saldo)') : ''}
            ${!isLabel && activeKey !== 'workshop' ? sw('show_lens_risk', 'Termo de ciência em lentes') : ''}
            ${activeKey === 'combined' ? sw('show_client_stub', 'Canhoto do cliente com picote') : ''}
            ${sw('show_qr', 'QR Code de rastreio')}
            ${!isLabel ? `
              <div class="form-group">
                <label class="form-label" for="prof-header-title">Título do documento</label>
                <input id="prof-header-title" class="form-control" type="text" maxlength="60" value="${escapeHtml(p.header_title || '')}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="prof-footer-note">Texto de rodapé / observação</label>
                <input id="prof-footer-note" class="form-control" type="text" maxlength="160" value="${escapeHtml(p.footer_note || '')}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="prof-thanks-note">Mensagem de agradecimento</label>
                <input id="prof-thanks-note" class="form-control" type="text" maxlength="100" value="${escapeHtml(p.thanks_note || '')}" />
              </div>
            ` : ''}
          `;
          for (const chk of controlsMount.querySelectorAll('[data-prof-chk]')) {
            chk.addEventListener('change', () => {
              profiles[activeKey][chk.getAttribute('data-prof-chk')] = chk.checked;
              refreshPreview();
            });
          }
          controlsMount.querySelector('#prof-header-title')?.addEventListener('input', (e) => { profiles[activeKey].header_title = e.target.value; refreshPreview(); });
          controlsMount.querySelector('#prof-footer-note')?.addEventListener('input', (e) => { profiles[activeKey].footer_note = e.target.value; refreshPreview(); });
          controlsMount.querySelector('#prof-thanks-note')?.addEventListener('input', (e) => { profiles[activeKey].thanks_note = e.target.value; refreshPreview(); });
          refreshPreview();
        }

        for (const btn of win.querySelectorAll('[data-comp-tab]')) {
          btn.addEventListener('click', () => {
            activeKey = btn.getAttribute('data-comp-tab');
            for (const b of win.querySelectorAll('[data-comp-tab]')) b.classList.toggle('active', b === btn);
            renderControls();
          });
        }
        for (const inp of win.querySelectorAll('[id^="comp-c-"]')) {
          inp.addEventListener('input', refreshPreview);
        }

        win.querySelector('[data-comp-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', async () => {
          saveBtn.disabled = true;
          readContact();
          const nextPrinter = {
            ...printerCfg,
            blocks: {
              ...legacy,
              show_slogan: profiles.combined.show_slogan,
              show_piece_info: profiles.combined.show_piece_info,
              show_locator: profiles.combined.show_locator,
              show_lens_risk: profiles.combined.show_lens_risk,
              show_client_stub: profiles.combined.show_client_stub,
              footer_note: profiles.client_print.footer_note || profiles.combined.footer_note || ''
            },
            profiles
          };
          try {
            const res = await global.CTI_API.put('/api/system/settings', {
              printer_config: nextPrinter,
              company_contact: contact
            });
            global.CTI_STATE.setState({ settings: res.settings });
            ctrl.markClean();
            ctrl.close();
            Toast.show('Composição dos comprovantes salva.', 'ok');
            if (onSaved) onSaved(nextPrinter, contact);
          } catch (err) {
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
          }
        });

        renderControls();
      }
    });
  }

  global.CTI_PRINT_COMPOSER = { open };
})(window);
