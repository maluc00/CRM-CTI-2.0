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

  function getPresetPatch(presetId) {
    if (presetId === 'enxuto') {
      return {
        show_slogan: false, show_contact: true, show_address: false, show_document_id: false,
        show_hours: false, show_piece_info: true, show_locator: false, show_observations: false,
        show_values: true, show_pix: false, show_lens_risk: false, show_client_stub: false
      };
    }
    if (presetId === 'oficina') {
      return {
        show_slogan: false, show_contact: false, show_address: false, show_document_id: false,
        show_hours: false, show_piece_info: true, show_locator: true, show_observations: true,
        show_values: false, show_pix: false, show_lens_risk: true, show_client_stub: false
      };
    }
    return {
      show_slogan: true, show_contact: true, show_address: true, show_document_id: true,
      show_hours: true, show_piece_info: true, show_locator: false, show_observations: false,
      show_values: true, show_pix: true, show_lens_risk: true, show_client_stub: true
    };
  }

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
      header_title: key === 'client_digital' ? 'Comprovante Digital de Atendimento'
        : (key === 'client_print' ? 'Comprovante do Cliente'
          : (key === 'workshop' ? 'Via Interna da Oficina' : '')),
      thanks_note: isClientOnly ? 'Obrigado pela preferência!' : '',
      footer_note: legacy.footer_note ?? ''
    };
  }

  function buildLocalPreviewLines(order, tabMeta, profile, brandName, brandSlogan, contact, pixKey) {
    const cols = tabMeta.paper === '50x30mm' ? 28 : 44;
    const sep = '-'.repeat(cols);
    const items = Array.isArray(order.itens) ? order.itens : [];
    const lines = [];
    if (tabMeta.paper === '50x30mm') {
      lines.push(order.codigo_os || 'OS', order.cliente_nome || '');
      if (profile.show_piece_info && order.marca_modelo) lines.push(order.marca_modelo);
      if (profile.show_locator && order.localizador_fisico) lines.push(`LOC: ${order.localizador_fisico}`);
      if (items[0]) lines.push(String(items[0].descricao || '').slice(0, cols));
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
    lines.push(`OS: ${order.codigo_os || 'OS'}  |  ${tabMeta.key === 'workshop' ? (order.prioridade_sla || 'OFICINA') : (order.estagio_operacional || order.status || '')}`);
    if (profile.show_locator && tabMeta.key !== 'client_print' && tabMeta.key !== 'client_digital' && order.localizador_fisico) {
      lines.push(`LOCALIZADOR: ${order.localizador_fisico}`);
    }
    lines.push(`Cliente: ${order.cliente_nome || '-'}`);
    if (profile.show_piece_info && (order.marca_modelo || order.material_peca)) {
      lines.push(`Peça: ${[order.marca_modelo, order.material_peca].filter(Boolean).join(' | ')}`);
    }
    if (profile.show_observations && order.observacoes && (tabMeta.key === 'workshop' || tabMeta.key === 'combined')) {
      lines.push(`Obs.: ${order.observacoes}`);
    }
    lines.push(sep);
    for (const it of items) {
      lines.push(`${tabMeta.key === 'workshop' ? '[ ] ' : ''}${it.quantidade || 1}x ${it.descricao || 'Serviço'}`);
      if (profile.show_values) lines.push(`    R$ ${Number(it.valor_total || 0).toFixed(2).replace('.', ',')}`);
    }
    if (profile.show_values) {
      lines.push(sep);
      const tot = Number(order.valor_total || 0).toFixed(2).replace('.', ',');
      const pag = Number(order.valor_pago || 0).toFixed(2).replace('.', ',');
      const sal = Number(order.saldo_devedor || 0).toFixed(2).replace('.', ',');
      lines.push(`TOTAL: R$ ${tot}  |  PAGO: R$ ${pag}`);
      lines.push(`SALDO: R$ ${sal}`);
    }
    if (profile.show_pix && pixKey && tabMeta.key !== 'workshop' && Number(order.saldo_devedor || 0) > 0.009) {
      lines.push(sep, `PIX: ${pixKey}`);
    }
    const lentes = Array.isArray(order.estado_lentes) ? order.estado_lentes : [];
    if (profile.show_lens_risk && tabMeta.key !== 'workshop' && lentes.length > 0) {
      lines.push(sep, 'TERMO DE CIÊNCIA — LENTES:');
      lines.push(`Prévia: ${lentes.join(', ')}.`);
      if (tabMeta.key !== 'client_digital') lines.push('Assinatura: _______________________');
    }
    if (profile.show_client_stub && tabMeta.key === 'combined') {
      lines.push(sep, '--- PICOTE CANHOTO DO CLIENTE ---');
      lines.push(`${order.codigo_os || 'OS'} | ${order.cliente_nome || '-'}`);
    }
    if (profile.footer_note || profile.thanks_note) {
      lines.push(sep);
      if (profile.footer_note) lines.push(profile.footer_note);
      if (profile.thanks_note) lines.push(profile.thanks_note);
    }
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
    let previewSource = 'sample';
    let latestRealOrder = null;
    const brandName = settings.brand_name || 'CTI Pro Oficina';
    const brandSlogan = settings.brand_slogan || 'Oficina de Precisão Óptica';
    const pixKey = settings.pix_key || '';

    ModalManager.open({
      size: 'lg',
      title: 'Editor de Composição dos Comprovantes',
      subtitle: `Usando automaticamente "${brandName}" e o slogan cadastrados em Minha Oficina`,
      guardDirty: true,
      bodyHtml: `
        <div class="auth-form" style="gap:12px;">
          <div class="module-actions" style="justify-content:space-between; flex-wrap:wrap; gap:8px;">
            <div class="module-tabs" style="border-bottom:none; padding-bottom:0;" id="comp-profile-tabs">
              ${PROFILE_TABS.map((t) => `<button type="button" class="module-tab-btn ${t.key === activeKey ? 'active' : ''}" data-comp-tab="${t.key}">${t.label}</button>`).join('')}
            </div>
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              <span class="form-hint">Preset:</span>
              <button type="button" class="chip-btn" data-comp-preset="enxuto">Enxuto</button>
              <button type="button" class="chip-btn" data-comp-preset="completo">Completo</button>
              <button type="button" class="chip-btn" data-comp-preset="oficina">Oficina</button>
            </div>
          </div>
          <div class="grid-2" style="align-items:start;">
            <div class="auth-form" id="comp-controls-mount"></div>
            <div class="card card-pad" style="background:var(--bg-subtle);">
              <div class="list-card-top" style="margin-bottom:8px; flex-wrap:wrap; gap:6px;">
                <span class="eyebrow">Preview ao vivo</span>
                <div class="segmented" style="font-size:11.5px;">
                  <button type="button" class="segmented-btn is-active" data-comp-src="sample">Exemplo</button>
                  <button type="button" class="segmented-btn" data-comp-src="real">Última OS Real</button>
                </div>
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
        <button type="button" class="btn" id="btn-comp-png">Pré-visualizar PNG</button>
        <button type="button" class="btn" data-comp-cancel>Cancelar</button>
        <button type="button" class="btn btn-accent" data-comp-save>Salvar Composição</button>
      `,
      onMount: (win, ctrl) => {
        const controlsMount = win.querySelector('#comp-controls-mount');
        const previewBox = win.querySelector('#comp-preview-box');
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
          const srcOrder = previewSource === 'real' && latestRealOrder ? latestRealOrder : SAMPLE_ORDER;
          const lines = buildLocalPreviewLines(srcOrder, tabMeta, profiles[activeKey], brandName, brandSlogan, contact, pixKey);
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

        for (const btn of win.querySelectorAll('[data-comp-preset]')) {
          btn.addEventListener('click', () => {
            const presetId = btn.getAttribute('data-comp-preset');
            const patch = getPresetPatch(presetId);
            const isClientOnly = activeKey === 'client_print' || activeKey === 'client_digital';
            profiles[activeKey] = {
              ...profiles[activeKey],
              ...patch,
              show_locator: isClientOnly ? false : patch.show_locator,
              show_client_stub: activeKey === 'combined' ? patch.show_client_stub : false
            };
            Toast.show(`Preset "${btn.textContent}" aplicado nesta via.`, 'info', 2200);
            renderControls();
          });
        }

        for (const srcBtn of win.querySelectorAll('[data-comp-src]')) {
          srcBtn.addEventListener('click', async () => {
            const nextSrc = srcBtn.getAttribute('data-comp-src');
            if (nextSrc === 'real' && !latestRealOrder) {
              try {
                const list = await global.CTI_API.get('/api/os?page=1&pageSize=1');
                const first = (list.orders || list.items || [])[0];
                if (!first) {
                  Toast.show('Nenhuma OS cadastrada ainda; exibindo exemplo.', 'info');
                  return;
                }
                const det = await global.CTI_API.get(`/api/os/${first.id}`);
                latestRealOrder = det.order || first;
              } catch (err) {
                Toast.show(err.message || 'Não foi possível carregar a última OS.', 'warning');
                return;
              }
            }
            previewSource = nextSrc;
            for (const b of win.querySelectorAll('[data-comp-src]')) b.classList.toggle('is-active', b === srcBtn);
            refreshPreview();
          });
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

        win.querySelector('#btn-comp-png')?.addEventListener('click', async () => {
          if (!global.CTI_RECEIPT_IMAGE?.renderReceiptCanvas) {
            Toast.show('Gerador de PNG indisponível.', 'warning');
            return;
          }
          readContact();
          const srcOrder = previewSource === 'real' && latestRealOrder ? latestRealOrder : SAMPLE_ORDER;
          const prof = profiles[activeKey];
          const fakePayload = {
            brand_name: brandName,
            brand_slogan: brandSlogan,
            header_title: prof.header_title || 'Comprovante Digital de Atendimento',
            thanks_note: prof.thanks_note || '',
            footer_note: prof.footer_note || '',
            company_contact: contact,
            profile: prof,
            codigo_os: srcOrder.codigo_os || 'OS-EXEMPLO',
            criado_em_br: srcOrder.criado_em || '',
            status: srcOrder.estagio_operacional || srcOrder.status || '',
            cliente_nome: srcOrder.cliente_nome || '',
            cliente_telefone: srcOrder.cliente_telefone || '',
            marca_modelo: srcOrder.marca_modelo || '',
            material_peca: srcOrder.material_peca || '',
            medida_aro_ponte_haste: srcOrder.medida_aro_ponte_haste || '',
            itens: srcOrder.itens || [],
            subtotal: srcOrder.subtotal || srcOrder.valor_total || 0,
            desconto_efetivo: srcOrder.desconto_valor || 0,
            valor_total: srcOrder.valor_total || 0,
            valor_pago: srcOrder.valor_pago || 0,
            saldo_devedor: srcOrder.saldo_devedor || 0,
            pix_key: prof.show_pix && Number(srcOrder.saldo_devedor || 0) > 0.009 ? pixKey : '',
            has_lens_risk: Array.isArray(srcOrder.estado_lentes) && srcOrder.estado_lentes.length > 0,
            estado_lentes: srcOrder.estado_lentes || []
          };
          try {
            const rendered = await global.CTI_RECEIPT_IMAGE.renderReceiptCanvas(fakePayload);
            ModalManager.open({
              size: 'md',
              title: 'Prévia do Cartão PNG (WhatsApp)',
              subtitle: 'Simulação ao vivo com as opções atuais (antes de salvar)',
              bodyHtml: `<div style="display:flex; justify-content:center; padding:6px; background:#F3F0EA; border-radius:10px;"><img src="${rendered.dataUrl}" alt="Prévia PNG" style="max-width:360px; width:100%; height:auto; border-radius:8px;" /></div>`,
              footerHtml: '<button type="button" class="btn btn-accent" data-png-prev-close>Voltar ao Editor</button>',
              onMount: (pw, pctrl) => pw.querySelector('[data-png-prev-close]').addEventListener('click', () => pctrl.close())
            });
          } catch (err) {
            Toast.show(err.message || 'Erro ao gerar prévia PNG.', 'danger');
          }
        });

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
