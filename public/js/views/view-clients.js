(function attachClientsView(global) {
  'use strict';

  let searchCtrl = null;
  let currentSearch = '';
  let currentLetter = '';

  function formatMoney(v) {
    return `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function openNewClientModal(onSaved) {
    const { ModalManager, Toast } = global.CTI_UI;
    const idemKey = global.CTI_API.newIdempotencyKey('client');

    ModalManager.open({
      size: 'md',
      title: 'Novo Cliente',
      subtitle: 'Cadastro rapido (5 segundos) com normalizacao automatica E.164',
      guardDirty: true,
      bodyHtml: `
        <form id="form-new-client" class="auth-form">
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cli-nome">Nome Completo</label>
              <input id="cli-nome" class="form-control" type="text" required data-autofocus />
            </div>
            <div class="form-group">
              <label class="form-label" for="cli-tel">WhatsApp / Telefone</label>
              <input id="cli-tel" class="form-control mono" type="text" placeholder="(11) 99999-9999" required />
            </div>
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cli-apelido">Referencia / Apelido</label>
              <input id="cli-apelido" class="form-control" type="text" />
            </div>
            <div class="form-group">
              <label class="form-label" for="cli-cpf">CPF / CNPJ (opcional)</label>
              <input id="cli-cpf" class="form-control mono" type="text" />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="cli-obs">Cuidados Anatomicos / Observacoes Tecnicas</label>
            <textarea id="cli-obs" class="form-textarea" placeholder="Ex: Alergia a niquel, septo sensivel..."></textarea>
          </div>
        </form>
      `,
      footerHtml: `<button type="button" class="btn" data-cli-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-cli-save>Salvar Cliente</button>`,
      onMount: (win, ctrl) => {
        const saveBtn = win.querySelector('[data-cli-save]');
        const submit = async () => {
          saveBtn.disabled = true;
          try {
            const res = await global.CTI_API.post('/api/clients', {
              nome: win.querySelector('#cli-nome').value.trim(),
              telefone: win.querySelector('#cli-tel').value.trim(),
              apelido_referencia: win.querySelector('#cli-apelido').value.trim(),
              cpf_cnpj: win.querySelector('#cli-cpf').value.trim(),
              observacoes_tecnicas: win.querySelector('#cli-obs').value.trim()
            }, { idempotencyKey: idemKey });
            ctrl.markClean();
            ctrl.close();
            Toast.show('Cliente cadastrado.', 'ok');
            if (onSaved) onSaved(res.client);
          } catch (err) {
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

  async function openClientDossierModal(clientId, onAnyChange) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;

    let dossier;
    try {
      dossier = await global.CTI_API.get(`/api/clients/${clientId}/dossier`);
    } catch (err) {
      Toast.show(err.message, 'danger');
      return;
    }

    const c = dossier.client;
    const orders = dossier.orders || [];
    const warranties = dossier.active_warranties || [];

    ModalManager.open({
      size: 'lg',
      title: `Prontuario: ${c.nome}`,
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
              ${c.is_landline ? `<p class="badge badge-warn" style="margin-top:8px;">Linha fixa: WhatsApp bloqueado</p>` : ''}
            </div>

            ${c.observacoes_tecnicas ? `
              <div class="warranty-alert-box" style="flex-direction:column; align-items:flex-start;">
                <span>Cuidados Anatomicos / Notas:</span>
                <span style="font-weight:400;">${escapeHtml(c.observacoes_tecnicas)}</span>
              </div>
            ` : ''}

            ${warranties.length > 0 ? `
              <div class="card card-pad">
                <p class="eyebrow">Garantias Ativas (90d)</p>
                ${warranties.map((w) => `<div class="form-hint mono" style="margin-top:4px;">${escapeHtml(w.codigo_os)} - ${escapeHtml(w.marca_modelo || 'Servico')}</div>`).join('')}
              </div>
            ` : ''}

            ${(dossier.top_services || []).length > 0 ? `
              <div class="card card-pad">
                <p class="eyebrow">Top 3 Servicos</p>
                ${dossier.top_services.map((s) => `<div class="form-hint" style="margin-top:4px;">${s.vezes}x ${escapeHtml(s.descricao)}</div>`).join('')}
              </div>
            ` : ''}

            <button type="button" class="btn btn-accent" id="dos-new-os">
              <span class="icon">${icon('plus')}</span><span>Abrir Nova OS</span>
            </button>
          </aside>

          <section class="dossier-timeline">
            ${dossier.historico_legado ? `
              <p class="eyebrow">Historico Consolidado Importado (${dossier.historico_legado.total_periodos} periodos)</p>
              <article class="card card-pad">
                <div class="list-card-top">
                  <strong>Receita Total: <span class="mono">${formatMoney(dossier.historico_legado.receita_total)}</span></strong>
                  <span class="badge badge-ok mono">PA: ${dossier.historico_legado.pa_total} | QNT: ${dossier.historico_legado.qnt_total}</span>
                </div>
                <div class="form-hint" style="margin-top:6px;">
                  Top Servicos: ${(dossier.historico_legado.top_servicos_historicos || []).map((s) => `${escapeHtml(s.descricao)} (${s.vezes}x)`).join(', ') || '-'}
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
            <p class="eyebrow">Historico de Ordens de Servico (${orders.length})</p>
            ${orders.map((o) => `
              <article class="card card-pad">
                <div class="list-card-top">
                  <strong class="mono">${escapeHtml(o.codigo_os)}</strong>
                  <span class="badge ${o.eh_garantia ? 'badge-danger' : 'badge-accent'}">${escapeHtml(o.eh_garantia ? 'GARANTIA' : o.status)}</span>
                </div>
                <p style="margin-top:4px;"><strong>${escapeHtml(o.marca_modelo || o.dominio)}</strong> - ${escapeHtml((o.itens || []).map((i) => i.descricao).join(', '))}</p>
                <div class="list-card-top" style="margin-top:8px;">
                  <span class="form-hint mono">${escapeHtml(o.criado_em)} | ${formatMoney(o.valor_total)}</span>
                  <div class="module-actions">
                    <button type="button" class="btn btn-sm" data-dos-print="${o.id}">2a Via</button>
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

  async function renderClientsView(container) {
    const { escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

    container.innerHTML = `
      <div class="module-header">
        <div>
          <p class="eyebrow">Modo Balcao - CRM</p>
          <h1 class="module-title">Carteira de Clientes</h1>
          <p class="module-subtitle">Busca sem acento e prontuario em popup central com LTV e garantias.</p>
        </div>
        <div class="module-actions">
          <button type="button" class="btn btn-accent" id="btn-cli-new">
            <span class="icon">${icon('plus')}</span><span>Novo Cliente</span>
          </button>
        </div>
      </div>

      <section class="card card-pad" style="display:flex; flex-direction:column; gap:12px;">
        <div class="module-actions" style="justify-content:space-between;">
          <input id="cli-search-input" class="form-control" style="max-width:380px;" type="search" placeholder="Buscar por nome, telefone, CPF ou observacao..." value="${escapeHtml(currentSearch)}" />
          <div class="az-bar">
            <button type="button" class="az-btn ${currentLetter === '' ? 'is-active' : ''}" data-az="">Todos</button>
            ${letters.map((l) => `<button type="button" class="az-btn ${currentLetter === l ? 'is-active' : ''}" data-az="${l}">${l}</button>`).join('')}
          </div>
        </div>
        <div id="cli-list-mount"></div>
      </section>
    `;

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
          listMount.innerHTML = `<div class="empty-state"><strong>Nenhum cliente encontrado</strong><span>Cadastre um novo cliente ou ajuste a busca.</span></div>`;
          return;
        }

        listMount.innerHTML = `
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Nome</th><th>Telefone</th><th class="col-hide-compact">Score</th><th>OS</th><th>LTV</th><th>Acao</th></tr></thead>
              <tbody>
                ${rows.map((c) => `
                  <tr data-open-dossier="${c.id}" style="cursor:pointer;">
                    <td><strong>${escapeHtml(c.nome)}</strong>${c.is_landline ? ' <span class="badge badge-warn">Fixo</span>' : ''}</td>
                    <td class="mono">${escapeHtml(c.telefone_formatado)}</td>
                    <td class="col-hide-compact mono">${c.score_efetivo}/5</td>
                    <td class="mono">${c.total_os || 0}</td>
                    <td class="mono">${formatMoney(c.ltv_acumulado)}</td>
                    <td><button type="button" class="btn btn-sm" data-open-dossier="${c.id}">Prontuario</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
          <div class="list-cards-mobile">
            ${rows.map((c) => `
              <article class="card list-card" data-open-dossier="${c.id}">
                <div class="list-card-top">
                  <strong>${escapeHtml(c.nome)}</strong>
                  <span class="badge mono">${formatMoney(c.ltv_acumulado)}</span>
                </div>
                <p class="mono form-hint">${escapeHtml(c.telefone_formatado)} | ${c.total_os || 0} OS</p>
                <div class="list-card-actions">
                  <button type="button" class="btn btn-sm btn-accent" data-open-dossier="${c.id}">Abrir Prontuario</button>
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

    container.querySelector('#btn-cli-new').addEventListener('click', () => openNewClientModal(() => loadList()));
    const searchInput = container.querySelector('#cli-search-input');
    searchInput.addEventListener('input', () => {
      currentSearch = searchInput.value.trim();
      loadList();
    });
    for (const b of container.querySelectorAll('[data-az]')) {
      b.addEventListener('click', () => {
        currentLetter = b.getAttribute('data-az');
        renderClientsView(container);
      });
    }

    loadList();
  }

  global.CTI_VIEW_CLIENTS = {
    renderClientsView,
    openClientDossierModal,
    openNewClientModal
  };
})(window);
