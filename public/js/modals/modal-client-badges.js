(function attachClientBadgesModal(global) {
  'use strict';

  const COLOR_OPTIONS = [
    { id: 'accent', label: 'Verde Oficina' },
    { id: 'ok', label: 'Esmeralda' },
    { id: 'warn', label: 'Âmbar' },
    { id: 'danger', label: 'Vermelho' },
    { id: 'info', label: 'Azul' },
    { id: 'neutral', label: 'Neutro' }
  ];

  const FIELD_OPTIONS = [
    { id: 'total_gasto', label: 'Total gasto (R$)', type: 'number' },
    { id: 'total_os', label: 'Atendimentos (OS)', type: 'number' },
    { id: 'ticket_medio', label: 'Ticket médio (R$)', type: 'number' },
    { id: 'dias_sem_voltar', label: 'Dias sem voltar', type: 'number' },
    { id: 'retrabalhos', label: 'Retrabalhos / garantias', type: 'number' },
    { id: 'aniversariante_mes', label: 'Aniversariante do mês', type: 'bool' },
    { id: 'garantia_ativa', label: 'Tem garantia ativa', type: 'bool' },
    { id: 'dominio_predominante', label: 'Domínio predominante', type: 'domain' }
  ];

  function colorClass(cor) {
    if (cor === 'ok') return 'badge-ok';
    if (cor === 'warn') return 'badge-warn';
    if (cor === 'danger') return 'badge-danger';
    if (cor === 'info') return 'cli-badge-info';
    if (cor === 'neutral') return '';
    return 'badge-accent';
  }

  function renderBadgePill(badge) {
    const { escapeHtml } = global.CTI_UI;
    const title = badge.motivo ? ` title="${escapeHtml(badge.motivo)}"` : '';
    return `<span class="badge ${colorClass(badge.cor)}"${title}>${escapeHtml(badge.nome)}</span>`;
  }

  function formatRuleSummary(rule) {
    const opLbl = rule.op === 'gte' ? '≥' : (rule.op === 'lte' ? '≤' : '=');
    if (rule.field === 'total_gasto') return `Gasto ${opLbl} R$ ${Number(rule.value || 0).toFixed(2).replace('.', ',')}`;
    if (rule.field === 'total_os') return `OS ${opLbl} ${rule.value}`;
    if (rule.field === 'ticket_medio') return `Ticket ${opLbl} R$ ${Number(rule.value || 0).toFixed(2).replace('.', ',')}`;
    if (rule.field === 'dias_sem_voltar') return `Ausente ${opLbl} ${rule.value}d`;
    if (rule.field === 'retrabalhos') return `Retrabalho ${opLbl} ${rule.value}`;
    if (rule.field === 'aniversariante_mes') return 'Aniversariante do mês';
    if (rule.field === 'garantia_ativa') return 'Garantia ativa';
    if (rule.field === 'dominio_predominante') return rule.value === 'CUTELARIA' ? 'Cutelaria' : 'Óptica';
    return rule.field;
  }

  function renderRuleRow(rule = { field: 'total_gasto', op: 'gte', value: 500 }) {
    const meta = FIELD_OPTIONS.find((f) => f.id === rule.field) || FIELD_OPTIONS[0];
    const isNum = meta.type === 'number';
    const isDom = meta.type === 'domain';
    return `
      <div class="cli-rule-row">
        <select class="form-select cli-rule-field">
          ${FIELD_OPTIONS.map((f) => `<option value="${f.id}" ${f.id === rule.field ? 'selected' : ''}>${f.label}</option>`).join('')}
        </select>
        ${isNum ? `
          <select class="form-select cli-rule-op" style="max-width:96px;">
            <option value="gte" ${rule.op === 'gte' ? 'selected' : ''}>≥ maior/ig.</option>
            <option value="lte" ${rule.op === 'lte' ? 'selected' : ''}>≤ menor/ig.</option>
            <option value="eq" ${rule.op === 'eq' ? 'selected' : ''}>= igual</option>
          </select>
          <input class="form-control mono cli-rule-val" type="number" step="any" min="0" value="${Number(rule.value ?? 0)}" style="max-width:112px;" />
        ` : (isDom ? `
          <select class="form-select cli-rule-val">
            <option value="OPTICA" ${String(rule.value).toUpperCase() !== 'CUTELARIA' ? 'selected' : ''}>Óptica</option>
            <option value="CUTELARIA" ${String(rule.value).toUpperCase() === 'CUTELARIA' ? 'selected' : ''}>Cutelaria</option>
          </select>
        ` : `<span class="badge badge-ok" style="align-self:center;">Automático (Sim)</span><input type="hidden" class="cli-rule-val" value="true" />`)}
        <button type="button" class="btn btn-sm btn-danger cli-rule-del" aria-label="Remover regra">×</button>
      </div>
    `;
  }

  function openBadgeEditorModal(badge, onSaved) {
    const { ModalManager, Toast, escapeHtml } = global.CTI_UI;
    const isEdit = Boolean(badge && badge.id);
    let draftRules = Array.isArray(badge?.regras) && badge.regras.length ? badge.regras.map((r) => ({ ...r })) : [{ field: 'total_gasto', op: 'gte', value: 500 }];

    ModalManager.open({
      size: 'md',
      title: isEdit ? `Editar Badge: ${badge.nome}` : 'Nova Badge de Cliente',
      subtitle: 'Use manualmente no prontuário e/ou com gatilhos automáticos',
      guardDirty: true,
      bodyHtml: `
        <div class="auth-form">
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="bdg-nome">Nome da Badge</label>
              <input id="bdg-nome" class="form-control" type="text" maxlength="40" placeholder="Ex: VIP, Parceiro, Cuidado Especial" value="${escapeHtml(badge?.nome || '')}" data-autofocus />
            </div>
            <div class="form-group">
              <label class="form-label" for="bdg-cor">Cor</label>
              <select id="bdg-cor" class="form-select">
                ${COLOR_OPTIONS.map((c) => `<option value="${c.id}" ${(badge?.cor || 'accent') === c.id ? 'selected' : ''}>${c.label}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="bdg-desc">Descrição curta (opcional)</label>
              <input id="bdg-desc" class="form-control" type="text" maxlength="140" placeholder="Ex: Cliente recorrente com alto valor" value="${escapeHtml(badge?.descricao || '')}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="bdg-ordem">Ordem de exibição</label>
              <input id="bdg-ordem" class="form-control mono" type="number" min="0" max="999" value="${Number(badge?.ordem ?? 10)}" />
            </div>
          </div>

          <div class="cli-badge-toggles">
            <label class="cli-chk-line"><input type="checkbox" id="bdg-manual" ${badge?.permitir_manual === false ? '' : 'checked'} /><span>Permitir aplicar manualmente no cliente</span></label>
            <label class="cli-chk-line"><input type="checkbox" id="bdg-filtro" ${badge?.mostrar_filtro === false ? '' : 'checked'} /><span>Mostrar como filtro rápido na lista de Clientes</span></label>
            <label class="cli-chk-line"><input type="checkbox" id="bdg-auto" ${badge?.auto_ativo ? 'checked' : ''} /><span>Ativar gatilho automático</span></label>
          </div>

          <div id="bdg-rules-wrap" class="cli-rules-box ${badge?.auto_ativo ? '' : 'is-hidden'}">
            <div class="list-card-top" style="flex-wrap:wrap; gap:6px;">
              <span class="form-label" style="margin:0;">Regras automáticas</span>
              <select id="bdg-logic" class="form-select" style="width:210px; min-height:30px;">
                <option value="ALL" ${(badge?.logica_regras || 'ALL') === 'ALL' ? 'selected' : ''}>Cumprir TODAS as regras (E)</option>
                <option value="ANY" ${badge?.logica_regras === 'ANY' ? 'selected' : ''}>Cumprir QUALQUER regra (OU)</option>
              </select>
            </div>
            <div id="bdg-rules-list" class="auth-form" style="gap:6px;"></div>
            <button type="button" class="btn btn-sm" id="bdg-add-rule">+ Adicionar regra</button>
          </div>
        </div>
      `,
      footerHtml: `<button type="button" class="btn" data-bdg-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-bdg-save>${isEdit ? 'Salvar Alterações' : 'Criar Badge'}</button>`,
      onMount: (win, ctrl) => {
        const autoChk = win.querySelector('#bdg-auto');
        const rulesWrap = win.querySelector('#bdg-rules-wrap');
        const rulesList = win.querySelector('#bdg-rules-list');
        const saveBtn = win.querySelector('[data-bdg-save]');

        const readRulesFromDom = () => {
          const rows = [...rulesList.querySelectorAll('.cli-rule-row')];
          return rows.map((row) => {
            const field = row.querySelector('.cli-rule-field').value;
            const opEl = row.querySelector('.cli-rule-op');
            const valEl = row.querySelector('.cli-rule-val');
            const meta = FIELD_OPTIONS.find((f) => f.id === field) || FIELD_OPTIONS[0];
            if (meta.type === 'bool') return { field, op: 'eq', value: true };
            if (meta.type === 'domain') return { field, op: 'eq', value: valEl?.value || 'OPTICA' };
            return { field, op: opEl?.value || 'gte', value: Number(valEl?.value || 0) };
          });
        };

        const renderRules = () => {
          rulesList.innerHTML = draftRules.map(renderRuleRow).join('');
          rulesList.querySelectorAll('.cli-rule-field').forEach((sel, idx) => {
            sel.addEventListener('change', () => {
              const field = sel.value;
              draftRules = readRulesFromDom();
              const meta = FIELD_OPTIONS.find((f) => f.id === field) || FIELD_OPTIONS[0];
              draftRules[idx] = {
                field,
                op: meta.type === 'number' ? 'gte' : 'eq',
                value: meta.type === 'bool' ? true : (meta.type === 'domain' ? 'OPTICA' : 1)
              };
              renderRules();
            });
          });
          rulesList.querySelectorAll('.cli-rule-del').forEach((btn, idx) => {
            btn.addEventListener('click', () => {
              draftRules = readRulesFromDom().filter((_r, i) => i !== idx);
              if (!draftRules.length) draftRules = [{ field: 'total_gasto', op: 'gte', value: 500 }];
              renderRules();
            });
          });
        };

        autoChk.addEventListener('change', () => {
          rulesWrap.classList.toggle('is-hidden', !autoChk.checked);
        });
        win.querySelector('#bdg-add-rule').addEventListener('click', () => {
          draftRules = readRulesFromDom();
          draftRules.push({ field: 'total_os', op: 'gte', value: 3 });
          renderRules();
        });
        renderRules();

        win.querySelector('[data-bdg-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', async () => {
          const payload = {
            nome: win.querySelector('#bdg-nome').value.trim(),
            cor: win.querySelector('#bdg-cor').value,
            descricao: win.querySelector('#bdg-desc').value.trim(),
            ordem: Number(win.querySelector('#bdg-ordem').value || 10),
            permitir_manual: win.querySelector('#bdg-manual').checked,
            mostrar_filtro: win.querySelector('#bdg-filtro').checked,
            auto_ativo: autoChk.checked,
            logica_regras: win.querySelector('#bdg-logic').value,
            regras: readRulesFromDom(),
            ativo: true
          };
          if (!payload.nome) {
            Toast.show('Informe o nome da badge.', 'danger');
            win.querySelector('#bdg-nome')?.focus();
            return;
          }
          saveBtn.disabled = true;
          try {
            if (isEdit) await global.CTI_API.put(`/api/clients/badges/${badge.id}`, payload);
            else await global.CTI_API.post('/api/clients/badges', payload);
            ctrl.markClean();
            ctrl.close();
            Toast.show(isEdit ? 'Badge atualizada.' : 'Badge criada.', 'ok');
            onSaved?.();
          } catch (err) {
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
          }
        });
      }
    });
  }

  async function renderBadgesManager(container, opts = {}) {
    const { escapeHtml, ActionDialog, Toast } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando badges de clientes...');

    try {
      const res = await global.CTI_API.get('/api/clients/badges?includeInactive=1');
      const badges = res.badges || [];
      const reload = () => {
        renderBadgesManager(container, opts);
        opts.onChanged?.();
      };

      container.innerHTML = `
        <div class="${opts.embedded ? 'settings-subbar' : 'module-toolbar'}">
          <div>
            <h2 class="settings-subbar-title" style="margin:0;">Badges & Gatilhos de Clientes</h2>
            <p class="form-hint" style="margin:2px 0 0;">Configure etiquetas manuais ou automáticas por gasto, frequência, ausência e mais.</p>
          </div>
          <button type="button" class="btn btn-accent" id="btn-bdg-new">
            <span class="icon">${icon('plus')}</span><span>Nova Badge</span>
          </button>
        </div>

        <div class="cli-badges-grid">
          ${badges.map((b) => {
            const rulesText = b.auto_ativo && b.regras?.length
              ? b.regras.map(formatRuleSummary).join(b.logica_regras === 'ANY' ? ' OU ' : ' E ')
              : 'Somente manual';
            return `
              <article class="card card-pad cli-badge-card ${b.ativo ? '' : 'is-inactive'}">
                <div class="list-card-top">
                  ${renderBadgePill(b)}
                  <span class="badge">${b.ativo ? (b.auto_ativo ? 'Auto' : 'Manual') : 'Inativa'}</span>
                </div>
                <p class="form-hint" style="margin:0;">${escapeHtml(b.descricao || 'Sem descrição.')}</p>
                <div class="cli-badge-meta">
                  <span class="form-hint"><strong>Regra:</strong> ${escapeHtml(rulesText)}</span>
                  <span class="form-hint">${b.mostrar_filtro ? 'Visível no filtro rápido' : 'Oculta no filtro rápido'} · ${b.permitir_manual ? 'Manual permitido' : 'Só automática'}</span>
                </div>
                <div class="module-actions" style="margin-top:auto;">
                  <button type="button" class="btn btn-sm" data-bdg-edit="${b.id}">Editar</button>
                  ${b.ativo
                    ? `<button type="button" class="btn btn-sm btn-danger" data-bdg-del="${b.id}">Desativar</button>`
                    : `<button type="button" class="btn btn-sm" data-bdg-reactivate="${b.id}">Reativar</button>`}
                </div>
              </article>
            `;
          }).join('') || '<div class="empty-state"><span>Nenhuma badge cadastrada ainda.</span></div>'}
        </div>
      `;

      container.querySelector('#btn-bdg-new')?.addEventListener('click', () => openBadgeEditorModal(null, reload));
      for (const btn of container.querySelectorAll('[data-bdg-edit]')) {
        btn.addEventListener('click', () => {
          const b = badges.find((x) => x.id === Number(btn.getAttribute('data-bdg-edit')));
          if (b) openBadgeEditorModal(b, reload);
        });
      }
      for (const btn of container.querySelectorAll('[data-bdg-del]')) {
        btn.addEventListener('click', async () => {
          const b = badges.find((x) => x.id === Number(btn.getAttribute('data-bdg-del')));
          const ok = await ActionDialog.confirm({
            title: `Desativar badge "${b?.nome || ''}"?`,
            message: 'Ela deixará de aparecer nos clientes e nos filtros, mas pode ser reativada depois.',
            confirmLabel: 'Desativar',
            danger: true
          });
          if (!ok) return;
          btn.disabled = true;
          try {
            await global.CTI_API.del(`/api/clients/badges/${btn.getAttribute('data-bdg-del')}`);
            Toast.show('Badge desativada.', 'ok');
            reload();
          } catch (err) {
            Toast.show(err.message, 'danger');
            btn.disabled = false;
          }
        });
      }
      for (const btn of container.querySelectorAll('[data-bdg-reactivate]')) {
        btn.addEventListener('click', async () => {
          const b = badges.find((x) => x.id === Number(btn.getAttribute('data-bdg-reactivate')));
          if (!b) return;
          btn.disabled = true;
          try {
            await global.CTI_API.put(`/api/clients/badges/${b.id}`, { ...b, ativo: true });
            Toast.show('Badge reativada.', 'ok');
            reload();
          } catch (err) {
            Toast.show(err.message, 'danger');
            btn.disabled = false;
          }
        });
      }
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  function openBadgesManagerModal(onChanged) {
    global.CTI_UI.ModalManager.open({
      size: 'lg',
      title: 'Gerenciar Badges de Clientes',
      subtitle: 'Regras automáticas e etiquetas manuais aplicadas nos dois modos',
      bodyHtml: '<div id="bdg-modal-mount" class="auth-form"></div>',
      onMount: (win) => {
        renderBadgesManager(win.querySelector('#bdg-modal-mount'), { embedded: true, onChanged });
      }
    });
  }

  global.CTI_CLIENT_BADGES = {
    colorClass,
    renderBadgePill,
    renderBadgesManager,
    openBadgesManagerModal
  };
})(window);
