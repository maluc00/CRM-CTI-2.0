(function attachClientsView(global) {
  'use strict';

  let searchCtrl = null;
  let searchTimer = null;
  let currentSearch = '';
  let currentLetter = '';

  const STATUS_LABELS = {
    FILA: 'Na Fila',
    BANCADA: 'Em Bancada',
    AGUARDANDO_PECA: 'Em Produção',
    PRONTO: 'Pronto',
    ENTREGUE: 'Entregue',
    CANCELADA: 'Cancelada'
  };

  const DOMAIN_LABELS = {
    OPTICA: 'Óptica',
    CUTELARIA: 'Cutelaria'
  };

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function formatDateBr(iso) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateBr(iso) : (iso || '-');
  }

  function formatDateTimeBr(iso) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateTimeBr(iso) : (iso || '-');
  }

  function openClientFormModal(client, onSaved) {
    const { ModalManager, Toast, escapeHtml } = global.CTI_UI;
    const isEdit = Boolean(client && client.id);
    let idemKey = global.CTI_API.newIdempotencyKey('client');

    ModalManager.open({
      size: 'md',
      title: isEdit ? `Editar Cliente: ${client.nome}` : 'Novo Cliente',
      subtitle: isEdit ? 'Atualize dados cadastrais, telefone ou aniversário' : 'Cadastro rápido (5 segundos) com normalização automática E.164',
      guardDirty: true,
      bodyHtml: `
        <form id="form-new-client" class="auth-form">
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cli-nome">Nome Completo</label>
              <input id="cli-nome" class="form-control" type="text" value="${escapeHtml(client?.nome || '')}" required data-autofocus />
            </div>
            <div class="form-group">
              <label class="form-label" for="cli-tel">WhatsApp / Telefone</label>
              <input id="cli-tel" class="form-control mono" type="tel" inputmode="tel" maxlength="16" data-mask="phone" autocomplete="off" placeholder="(11) 99999-9999" value="${escapeHtml(global.CTI_FMT ? global.CTI_FMT.maskPhoneBr(client?.telefone_formatado || client?.telefone_e164 || '') : (client?.telefone_formatado || client?.telefone_e164 || ''))}" required />
              <span id="cli-tel-hint" class="form-hint"></span>
            </div>
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cli-apelido">Referência / Apelido</label>
              <input id="cli-apelido" class="form-control" type="text" value="${escapeHtml(client?.apelido_referencia || '')}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="cli-cpf">CPF / CNPJ (opcional)</label>
              <input id="cli-cpf" class="form-control mono" type="text" inputmode="numeric" maxlength="18" data-mask="cpf-cnpj" placeholder="000.000.000-00 ou CNPJ" autocomplete="off" value="${escapeHtml(global.CTI_FMT ? global.CTI_FMT.maskCpfCnpj(client?.cpf_cnpj || '') : (client?.cpf_cnpj || ''))}" />
              <span id="cli-cpf-hint" class="form-hint"></span>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="cli-nasc">Data de Nascimento (opcional)</label>
            <input id="cli-nasc" class="form-control mono" type="date" value="${escapeHtml(client?.data_nascimento || '')}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="cli-obs">Cuidados Anatômicos / Observações Técnicas</label>
            <textarea id="cli-obs" class="form-textarea" placeholder="Ex: Alergia a níquel, septo sensível...">${escapeHtml(client?.observacoes_tecnicas || '')}</textarea>
          </div>
        </form>
      `,
      footerHtml: `<button type="button" class="btn" data-cli-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-cli-save>${isEdit ? 'Salvar Alterações' : 'Salvar Cliente'}</button>`,
      onMount: (win, ctrl) => {
        const saveBtn = win.querySelector('[data-cli-save]');
        const telInput = win.querySelector('#cli-tel');
        const telHint = win.querySelector('#cli-tel-hint');
        const cpfInput = win.querySelector('#cli-cpf');
        const cpfHint = win.querySelector('#cli-cpf-hint');

        const updatePhoneHint = () => {
          const d = global.CTI_FMT ? global.CTI_FMT.digitsOnly(telInput.value) : telInput.value.replace(/\D/g, '');
          if (!d) { telHint.textContent = ''; telHint.className = 'form-hint'; return; }
          if (d.length === 10 || (d.length === 11 && d[2] !== '9')) {
            telHint.textContent = 'Linha fixa: WhatsApp bloqueado.';
            telHint.className = 'form-hint';
          } else if (d.length === 11 && d[2] === '9') {
            telHint.textContent = 'WhatsApp / Celular válido.';
            telHint.className = 'form-hint';
          } else {
            telHint.textContent = 'Informe DDD + número (10 ou 11 dígitos).';
            telHint.className = 'form-hint';
          }
        };

        const updateCpfHint = () => {
          const d = global.CTI_FMT ? global.CTI_FMT.digitsOnly(cpfInput.value) : cpfInput.value.replace(/\D/g, '');
          if (!d) { cpfHint.textContent = ''; cpfHint.className = 'form-hint'; return; }
          if (d.length === 11 || d.length === 14) {
            const ok = global.CTI_FMT ? global.CTI_FMT.isValidCpfCnpj(d) : true;
            cpfHint.textContent = ok ? (d.length === 11 ? 'CPF válido.' : 'CNPJ válido.') : 'CPF/CNPJ com dígito verificador inválido.';
            cpfHint.className = ok ? 'form-hint' : 'form-error';
          } else {
            cpfHint.textContent = `${d.length} dígito(s) informado(s) (11 para CPF ou 14 para CNPJ).`;
            cpfHint.className = 'form-hint';
          }
        };

        telInput.addEventListener('input', updatePhoneHint);
        cpfInput.addEventListener('input', updateCpfHint);
        updatePhoneHint();
        updateCpfHint();

        const submit = async () => {
          saveBtn.disabled = true;
          const payload = {
            nome: win.querySelector('#cli-nome').value.trim(),
            telefone: win.querySelector('#cli-tel').value.trim(),
            apelido_referencia: win.querySelector('#cli-apelido').value.trim(),
            cpf_cnpj: win.querySelector('#cli-cpf').value.trim(),
            data_nascimento: win.querySelector('#cli-nasc').value.trim() || null,
            observacoes_tecnicas: win.querySelector('#cli-obs').value.trim()
          };
          if (payload.cpf_cnpj && global.CTI_FMT && !global.CTI_FMT.isValidCpfCnpj(payload.cpf_cnpj)) {
            Toast.show('CPF/CNPJ inválido. Confira os dígitos informados.', 'danger');
            saveBtn.disabled = false;
            return;
          }
          try {
            const res = isEdit
              ? await global.CTI_API.put(`/api/clients/${client.id}`, payload, { idempotencyKey: idemKey })
              : await global.CTI_API.post('/api/clients', payload, { idempotencyKey: idemKey });
            ctrl.markClean();
            ctrl.close();
            Toast.show(isEdit ? 'Dados do cliente atualizados.' : 'Cliente cadastrado.', 'ok');
            if (onSaved) onSaved(res.client);
          } catch (err) {
            idemKey = global.CTI_API.newIdempotencyKey('client');
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
          }
        };
        win.querySelector('[data-cli-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', submit);
        win.querySelector('#form-new-client').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      }
    });
  }

  function openNewClientModal(onSaved) {
    return openClientFormModal(null, onSaved);
  }

  function openEditClientModal(client, onSaved) {
    return openClientFormModal(client, onSaved);
  }

  async function openClientDossierModal(clientId, onAnyChange) {
    const { ModalManager, ActionDialog, escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;

    let dossier;
    try {
      dossier = await global.CTI_API.get(`/api/clients/${clientId}/dossier`);
    } catch (err) {
      Toast.show(err.message, 'danger');
      return;
    }

    const c = dossier.client;
    const extraPhones = dossier.extra_phones || [];
    const orders = dossier.orders || [];
    const warranties = dossier.active_warranties || [];

    ModalManager.open({
      size: 'lg',
      title: `Prontuário: ${c.nome}`,
      subtitle: `${c.telefone_formatado}${c.is_landline ? ' (Linha Fixa)' : ''} | Score: ${c.score_efetivo}/5`,
      bodyHtml: `
        <div class="dossier-grid">
          <aside class="dossier-sidebar">
            <div class="card card-pad">
              <p class="eyebrow">Relacionamento</p>
              <div class="list-card-top" style="margin-top:8px;">
                <span>LTV Acumulado</span>
                <strong class="mono">${formatMoney(c.ltv_acumulado)}</strong>
              </div>
              <div class="list-card-top" style="margin-top:4px;">
                <span>Total de OS</span>
                <strong class="mono">${c.total_os || 0}</strong>
              </div>
              ${c.apelido_referencia ? `<div class="list-card-top" style="margin-top:4px;"><span>Apelido / Ref.</span><strong>${escapeHtml(c.apelido_referencia)}</strong></div>` : ''}
              ${c.cpf_cnpj ? `<div class="list-card-top" style="margin-top:4px;"><span>CPF / CNPJ</span><strong class="mono">${escapeHtml(c.cpf_cnpj)}</strong></div>` : ''}
              ${c.data_nascimento ? `<div class="list-card-top" style="margin-top:4px;"><span>Nascimento</span><strong class="mono">${escapeHtml(formatDateBr(c.data_nascimento))}</strong></div>` : ''}
              ${c.is_landline ? `<p class="badge badge-warn" style="margin-top:8px;">Linha fixa: WhatsApp bloqueado</p>` : ''}
            </div>

            ${c.observacoes_tecnicas ? `
              <div class="warranty-alert-box" style="flex-direction:column; align-items:flex-start;">
                <span>Cuidados Anatômicos / Notas:</span>
                <span style="font-weight:400;">${escapeHtml(c.observacoes_tecnicas)}</span>
              </div>
            ` : ''}

            ${warranties.length > 0 ? `
              <div class="card card-pad">
                <p class="eyebrow">Garantias Ativas (90d)</p>
                ${warranties.map((w) => `<div class="form-hint mono" style="margin-top:4px;">${escapeHtml(w.codigo_os)} - ${escapeHtml(w.marca_modelo || 'Serviço')}</div>`).join('')}
              </div>
            ` : ''}

            ${(dossier.top_services || []).length > 0 ? `
              <div class="card card-pad">
                <p class="eyebrow">Top 3 Serviços</p>
                ${dossier.top_services.map((s) => `<div class="form-hint" style="margin-top:4px;">${s.vezes}x ${escapeHtml(s.descricao)}</div>`).join('')}
              </div>
            ` : ''}

            <button type="button" class="btn btn-accent" id="dos-new-os">
              <span class="icon">${icon('plus')}</span><span>Abrir Nova OS</span>
            </button>
            <button type="button" class="btn" id="dos-edit-client">
              <span class="icon">${icon('edit')}</span><span>Editar Cliente</span>
            </button>

            <div class="card card-pad">
              <div class="list-card-top">
                <p class="eyebrow">Telefones Adicionais</p>
                <button type="button" class="chip-btn" id="dos-add-phone">+ Telefone</button>
              </div>
              <div class="chip-grid" style="margin-top:8px;">
                ${extraPhones.map((p) => `
                  <span class="badge mono" style="gap:6px;">
                    ${escapeHtml(p.telefone_formatado)}
                    ${p.is_landline ? '<span class="badge badge-warn">Fixo</span>' : ''}
                    <button type="button" class="btn-ghost" data-del-phone="${p.id}" aria-label="Remover telefone" style="border:none; cursor:pointer; padding:2px; display:inline-flex; align-items:center;"><span class="icon" style="width:12px;height:12px;">${icon('close')}</span></button>
                  </span>
                `).join('') || '<span class="form-hint">Nenhum telefone extra.</span>'}
              </div>
            </div>
          </aside>

          <section class="dossier-timeline">
            ${dossier.historico_legado ? `
              <p class="eyebrow">Histórico Consolidado Importado (${dossier.historico_legado.total_periodos} períodos)</p>
              <article class="card card-pad">
                <div class="list-card-top">
                  <strong>Receita Total: <span class="mono">${formatMoney(dossier.historico_legado.receita_total)}</span></strong>
                  <span class="badge badge-ok mono">PA: ${dossier.historico_legado.pa_total} | QNT: ${dossier.historico_legado.qnt_total}</span>
                </div>
                <div class="form-hint" style="margin-top:6px;">
                  Top Serviços: ${(dossier.historico_legado.top_servicos_historicos || []).map((s) => `${escapeHtml(s.descricao)} (${s.vezes}x)`).join(', ') || '-'}
                </div>
              </article>
              ${(dossier.historico_legado.periodos || []).slice(0, 12).map((p) => `
                <article class="card card-pad">
                  <div class="list-card-top">
                    <strong class="mono">${escapeHtml(p.codigo_periodo)}</strong>
                    <strong class="mono">${formatMoney(p.receita_bruta)}</strong>
                  </div>
                  <span class="form-hint mono">Fonte: ${escapeHtml(p.fonte_arquivo)} | PA: ${p.pessoas_atendidas_pa} | QNT: ${p.quantidade_servicos_qnt}</span>
                </article>
              `).join('')}
            ` : ''}
            <p class="eyebrow">Histórico de Ordens de Serviço (${orders.length})</p>
            ${orders.map((o) => `
              <article class="card card-pad">
                <div class="list-card-top">
                  <strong class="mono">${escapeHtml(o.codigo_os)}</strong>
                  <span class="badge ${o.eh_garantia ? 'badge-danger' : 'badge-accent'}">${escapeHtml(o.eh_garantia ? 'Garantia' : (STATUS_LABELS[o.status] || o.status))}</span>
                </div>
                <p style="margin-top:4px;"><strong>${escapeHtml(o.marca_modelo || DOMAIN_LABELS[o.dominio] || o.dominio)}</strong> - ${escapeHtml((o.itens || []).map((i) => i.descricao).join(', '))}</p>
                <div class="list-card-top" style="margin-top:8px;">
                  <span class="form-hint mono">${escapeHtml(formatDateTimeBr(o.criado_em))} | ${formatMoney(o.valor_total)}</span>
                  <div class="module-actions">
                    <button type="button" class="btn btn-sm" data-dos-print="${o.id}">2ª Via</button>
                    <button type="button" class="btn btn-sm" data-dos-open="${o.id}">Detalhes</button>
                    ${o.status === 'ENTREGUE' ? `<button type="button" class="btn btn-sm btn-danger" data-dos-rework="${o.id}">Retrabalho</button>` : ''}
                  </div>
                </div>
              </article>
            `).join('') || '<div class="empty-state"><span>Nenhuma OS registrada para este cliente.</span></div>'}
          </section>
        </div>
      `,
      onMount: (win, ctrl) => {
        win.querySelector('#dos-new-os').addEventListener('click', () => {
          ctrl.close();
          global.CTI_MODAL_CHECKIN.open({ client: c, onCreated: onAnyChange });
        });
        win.querySelector('#dos-edit-client').addEventListener('click', () => {
          openEditClientModal(c, () => {
            ctrl.close();
            openClientDossierModal(c.id, onAnyChange);
            if (onAnyChange) onAnyChange();
          });
        });
        win.querySelector('#dos-add-phone').addEventListener('click', async () => {
          const tel = await ActionDialog.prompt({
            title: 'Adicionar Telefone Secundário',
            label: 'WhatsApp ou telefone adicional',
            inputType: 'tel',
            inputMode: 'tel',
            maxLength: 16,
            mask: 'phone',
            placeholder: '(11) 99999-9999',
            minLength: 8,
            confirmLabel: 'Adicionar'
          });
          if (!tel) return;
          try {
            await global.CTI_API.post(`/api/clients/${c.id}/phones`, { telefone: tel });
            Toast.show('Telefone adicionado.', 'ok');
            ctrl.close();
            openClientDossierModal(c.id, onAnyChange);
            if (onAnyChange) onAnyChange();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });
        for (const b of win.querySelectorAll('[data-del-phone]')) {
          b.addEventListener('click', async () => {
            const ok = await ActionDialog.confirm({
              title: 'Remover Telefone Adicional?',
              message: 'Deseja remover este telefone secundário do cadastro do cliente?',
              confirmLabel: 'Remover',
              danger: true
            });
            if (!ok) return;
            try {
              await global.CTI_API.del(`/api/clients/${c.id}/phones/${b.getAttribute('data-del-phone')}`);
              Toast.show('Telefone removido.', 'ok');
              ctrl.close();
              openClientDossierModal(c.id, onAnyChange);
              if (onAnyChange) onAnyChange();
            } catch (err) {
              Toast.show(err.message, 'danger');
            }
          });
        }
        for (const b of win.querySelectorAll('[data-dos-print]')) {
          b.addEventListener('click', () => global.CTI_PRINTER.printOrderById(Number(b.getAttribute('data-dos-print')), { previewOnly: true }));
        }
        for (const b of win.querySelectorAll('[data-dos-open]')) {
          b.addEventListener('click', () => {
            ctrl.close();
            global.CTI_MODAL_OS_DETAIL.open(Number(b.getAttribute('data-dos-open')), { onUpdated: onAnyChange });
          });
        }
        for (const b of win.querySelectorAll('[data-dos-rework]')) {
          b.addEventListener('click', () => {
            const osObj = orders.find((o) => o.id === Number(b.getAttribute('data-dos-rework')));
            if (!osObj) return;
            ctrl.close();
            global.CTI_MODAL_OS_DETAIL.openReworkModal(osObj, onAnyChange);
          });
        }
      }
    });
  }

  async function renderClientsView(container, ctx = {}) {
    const { escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

    if (!ctx.silent || !container.querySelector('#cli-list-mount')) {
      container.innerHTML = `
        <section class="card card-pad" style="display:flex; flex-direction:column; gap:12px;">
          <div class="module-toolbar">
            <input id="cli-search-input" class="form-control" style="flex:1 1 260px; max-width:420px;" type="search" placeholder="Buscar por nome, telefone, CPF ou observação..." value="${escapeHtml(currentSearch)}" />
            <button type="button" class="btn btn-accent" id="btn-cli-new">
              <span class="icon">${icon('plus')}</span><span>Novo Cliente</span>
            </button>
          </div>
          <div class="az-bar">
            <button type="button" class="az-btn ${currentLetter === '' ? 'is-active' : ''}" data-az="">Todos</button>
            ${letters.map((l) => `<button type="button" class="az-btn ${currentLetter === l ? 'is-active' : ''}" data-az="${l}">${l}</button>`).join('')}
          </div>
          <div id="cli-list-mount"></div>
        </section>
      `;
    }

    const listMount = container.querySelector('#cli-list-mount');

    async function loadList() {
      if (searchCtrl) searchCtrl.abort();
      searchCtrl = new AbortController();
      try {
        const qs = new URLSearchParams();
        if (currentSearch) qs.set('search', currentSearch);
        if (currentLetter) qs.set('letter', currentLetter);
        const res = await global.CTI_API.get(`/api/clients?${qs.toString()}`, { signal: searchCtrl.signal });
        const rows = res.clients || [];

        if (rows.length === 0) {
          listMount.innerHTML = `
            <div class="empty-state">
              <strong>Nenhum cliente encontrado</strong>
              <span>Cadastre um novo cliente ou ajuste a busca.</span>
              ${currentSearch || currentLetter ? '<button type="button" class="btn btn-sm" id="btn-cli-clear-filter">Limpar Filtro</button>' : ''}
            </div>
          `;
          return;
        }

        listMount.innerHTML = `
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Nome</th><th>Telefone</th><th class="col-hide-compact">Score</th><th>OS</th><th>LTV</th><th>Ação</th></tr></thead>
              <tbody>
                ${rows.map((c) => `
                  <tr data-open-dossier="${c.id}" style="cursor:pointer;">
                    <td><strong>${escapeHtml(c.nome)}</strong>${c.is_landline ? ' <span class="badge badge-warn">Fixo</span>' : ''}</td>
                    <td class="mono">${escapeHtml(c.telefone_formatado)}</td>
                    <td class="col-hide-compact mono">${c.score_efetivo}/5</td>
                    <td class="mono">${c.total_os || 0}</td>
                    <td class="mono">${formatMoney(c.ltv_acumulado)}</td>
                    <td><button type="button" class="btn btn-sm" data-open-dossier="${c.id}">Prontuário</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
          <div class="list-cards-mobile">
            ${rows.map((c) => `
              <article class="card list-card" data-open-dossier="${c.id}">
                <div class="list-card-top">
                  <strong>${escapeHtml(c.nome)}${c.is_landline ? ' <span class="badge badge-warn">Fixo</span>' : ''}</strong>
                  <span class="badge mono">${formatMoney(c.ltv_acumulado)}</span>
                </div>
                <p class="mono form-hint">${escapeHtml(c.telefone_formatado)} | ${c.total_os || 0} OS</p>
                <div class="list-card-actions">
                  <button type="button" class="btn btn-sm btn-accent" data-open-dossier="${c.id}">Abrir Prontuário</button>
                </div>
              </article>
            `).join('')}
          </div>
        `;

        for (const el of listMount.querySelectorAll('[data-open-dossier]')) {
          el.addEventListener('click', (ev) => {
            ev.stopPropagation();
            openClientDossierModal(Number(el.getAttribute('data-open-dossier')), loadList);
          });
        }
      } catch (err) {
        if (err.name === 'AbortError') return;
        listMount.innerHTML = `<p class="form-error">${escapeHtml(err.message)}</p>`;
      }
    }

    if (container.dataset.cliBound !== '1') {
      container.dataset.cliBound = '1';
      container.addEventListener('click', (ev) => {
        if (ev.target.closest('#btn-cli-new')) {
          openNewClientModal(() => loadList());
          return;
        }
        if (ev.target.closest('#btn-cli-clear-filter')) {
          currentSearch = '';
          currentLetter = '';
          const inp = container.querySelector('#cli-search-input');
          if (inp) inp.value = '';
          for (const b of container.querySelectorAll('[data-az]')) {
            b.classList.toggle('is-active', b.getAttribute('data-az') === '');
          }
          loadList();
          return;
        }
        const azBtn = ev.target.closest('[data-az]');
        if (azBtn) {
          currentLetter = azBtn.getAttribute('data-az');
          for (const b of container.querySelectorAll('[data-az]')) {
            b.classList.toggle('is-active', b.getAttribute('data-az') === currentLetter);
          }
          loadList();
        }
      });
      container.addEventListener('input', (ev) => {
        if (ev.target && ev.target.id === 'cli-search-input') {
          currentSearch = ev.target.value.trim();
          clearTimeout(searchTimer);
          searchTimer = setTimeout(() => loadList(), 160);
        }
      });
    }

    loadList();
  }

  global.CTI_VIEW_CLIENTS = {
    renderClientsView,
    openClientDossierModal,
    openNewClientModal,
    openEditClientModal
  };
})(window);
