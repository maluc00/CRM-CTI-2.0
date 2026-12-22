(function attachGestaoVaultView(global) {
  'use strict';

  const state = {
    advOpen: false,
    advTab: 'cofre'
  };

  async function withBtnLock(btn, fn) {
    if (!btn) return fn();
    btn.disabled = true;
    try {
      return await fn();
    } finally {
      btn.disabled = false;
    }
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const idx = res.indexOf('base64,');
        resolve(idx >= 0 ? res.slice(idx + 7) : res);
      };
      reader.onerror = () => reject(new Error('Falha ao ler o arquivo selecionado.'));
      reader.readAsDataURL(file);
    });
  }

  async function askVaultPasswordIfNeeded(keyMode, title) {
    if (keyMode !== 'USER') return '';
    const { ActionDialog } = global.CTI_UI;
    const pwd = await ActionDialog.prompt({
      title: title || 'Senha Mestra do Cofre',
      label: 'Informe a senha mestra configurada no Cofre AES-256-GCM',
      inputType: 'password',
      minLength: 6,
      confirmLabel: 'Confirmar'
    });
    return pwd || null;
  }

  function openRestoreFileModal(Toast, ActionDialog, rerender) {
    const { ModalManager } = global.CTI_UI;
    ModalManager.open({
      size: 'sm',
      title: 'Restaurar Backup (.ctibkp)',
      subtitle: 'Um backup preventivo será criado automaticamente antes da restauração.',
      bodyHtml: `
        <div class="auth-form">
          <div class="form-group">
            <label class="form-label" for="modal-vault-restore-file">Selecione o arquivo .ctibkp</label>
            <input id="modal-vault-restore-file" class="form-control" type="file" accept=".ctibkp" />
          </div>
          <p class="form-hint">Se o arquivo foi protegido com Senha Mestra, você poderá informá-la no próximo passo.</p>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn" data-rst-cancel>Cancelar</button>
        <button type="button" class="btn btn-danger" data-rst-confirm>Validar e Restaurar</button>
      `,
      onMount: (win, ctrl) => {
        win.querySelector('[data-rst-cancel]').addEventListener('click', () => ctrl.close());
        const confirmBtn = win.querySelector('[data-rst-confirm]');
        confirmBtn.addEventListener('click', async () => {
          const file = win.querySelector('#modal-vault-restore-file').files?.[0];
          if (!file) return Toast.show('Selecione um arquivo .ctibkp primeiro.', 'warning');
          const password = await ActionDialog.prompt({
            title: 'Senha do Arquivo (se houver)',
            label: 'Se o backup usa senha mestra (USER), informe abaixo; deixe vazio para AUTO',
            inputType: 'password',
            confirmLabel: 'Continuar'
          });
          if (password === null) return;
          const ok = await ActionDialog.confirm({
            title: 'Confirmar Restauração do Banco',
            message: `O banco atual será substituído por ${file.name} (após gerar backup pre-restore). Deseja continuar?`,
            confirmLabel: 'Restaurar Agora',
            danger: true
          });
          if (!ok) return;
          await withBtnLock(confirmBtn, async () => {
            try {
              const b64 = await readFileAsBase64(file);
              const res = await global.CTI_API.post('/api/vault/restore', { archive_base64: b64, password });
              ctrl.close();
              Toast.show(`Restaurado com sucesso (pre-restore: ${res.pre_restore_backup}).`, 'ok');
              rerender();
            } catch (err) {
              Toast.show(err.message, 'danger');
            }
          });
        });
      }
    });
  }

  async function renderCofreView(container, opts = {}) {
    const { escapeHtml, Toast, ActionDialog } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const adv = global.CTI_VIEW_GESTAO_BACKUP_ADV;

    if (opts.openAdvanced) state.advOpen = true;
    if (opts.advTab && ['cofre', 'updater', 'simulador', 'diagnostico'].includes(opts.advTab)) {
      state.advTab = opts.advTab;
    }

    container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando status de backup e sistema...');

    try {
      const [vaultData, updaterData] = await Promise.all([
        global.CTI_API.get('/api/vault/backups'),
        global.CTI_API.get('/api/updater/status')
      ]);

      const cfg = vaultData.config || {};
      const backups = vaultData.backups || [];
      const recentBackups = backups.slice(0, 5);
      const folders = vaultData.folders || { automaticos: 0, manuais: 0 };
      const weekly = vaultData.weekly_reminder || {};
      const cloudCfg = vaultData.cloud_config || { provider: 'NONE' };
      const mediaStats = vaultData.media_stats || {};
      const cloudWarn = cfg.cloud_sync_warning || {};
      const lastCheck = updaterData.last_check || null;
      const history = updaterData.history || [];
      const protectedOk = Boolean(weekly.last_complete_at) && !weekly.due;
      const statusText = protectedOk
        ? 'Seus dados estão protegidos'
        : (weekly.last_complete_at ? 'Hora de fazer um backup completo' : 'Faça seu primeiro backup completo');
      const statusDetail = weekly.last_complete_at
        ? `Último backup completo em ${adv.formatLocalDateTime(weekly.last_complete_at)} (${weekly.days_since_last} dia(s) atrás) · ${backups.length} snapshot(s) salvo(s).`
        : `Nenhum backup completo com fotos foi criado ainda · ${folders.automaticos || 0} backup(s) automático(s) leve(s).`;

      const advSubTabs = [
        { id: 'cofre', label: 'Cofre, Nuvem & Senha', icon: 'cloud' },
        { id: 'updater', label: 'Atualizações (Git / ZIP)', icon: 'refresh' },
        { id: 'simulador', label: 'Simulador (Dados Demo)', icon: 'bolt' },
        { id: 'diagnostico', label: 'Diagnóstico SQLite', icon: 'activity' }
      ];

      container.innerHTML = `
        <div class="settings-adv-stack" style="margin-top:0;">
          ${cloudWarn.active ? `
            <div class="card card-pad" style="border-color: var(--status-warn);">
              <strong>Aviso de Sincronização em Nuvem (${escapeHtml(cloudWarn.provider || 'cloud')})</strong>
              <p class="form-hint" style="margin-top:4px;">${escapeHtml(cloudWarn.message)}</p>
            </div>
          ` : ''}

          <section class="card card-pad backup-hero-card" style="border-color:${protectedOk ? 'var(--status-ok-border, var(--border-subtle))' : 'var(--status-warn)'};">
            <div class="backup-hero-status">
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <span class="badge ${protectedOk ? 'badge-ok' : 'badge-warn'}">${protectedOk ? 'Protegido' : 'Atenção'}</span>
                <h2 class="modal-title" style="margin:0;">${escapeHtml(statusText)}</h2>
              </div>
              <p class="form-hint" style="margin:0;">${escapeHtml(statusDetail)}</p>
            </div>
            <div class="backup-hero-actions">
              <button type="button" class="btn btn-accent" id="btn-vault-complete">
                <span class="icon">${icon('database')}</span><span>Fazer Backup Agora</span>
              </button>
              <button type="button" class="btn" id="btn-vault-restore-open">
                <span class="icon">${icon('upload')}</span><span>Restaurar Backup</span>
              </button>
            </div>
          </section>

          <section class="card card-pad">
            <div class="settings-subbar" style="margin-bottom:10px;">
              <h3 class="modal-title" style="font-size:15px; margin:0;">Backups Recentes</h3>
              <span class="form-hint">Exibindo ${recentBackups.length} de ${backups.length}</span>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Data/Hora</th><th>Tipo</th><th>Tamanho</th><th>Ações</th></tr></thead>
                <tbody>
                  ${recentBackups.map((b) => `
                    <tr>
                      <td class="mono">${escapeHtml(adv.formatLocalDateTime(b.mtime_iso))}</td>
                      <td><span class="badge ${b.kind === 'FULL_WITH_MEDIA' ? 'badge-accent' : ''}">${escapeHtml(adv.KIND_LABELS[b.kind] || b.kind)}</span></td>
                      <td class="mono">${adv.formatBytes(b.size_bytes)}</td>
                      <td>
                        <div class="module-actions">
                          <a class="btn btn-sm" href="/api/vault/download/${encodeURIComponent(b.file_name)}">Baixar</a>
                          ${(b.kind === 'SQLITE_FULL' || b.kind === 'FULL_WITH_MEDIA') ? `<button type="button" class="btn btn-sm btn-danger" data-restore-file="${escapeHtml(b.file_name)}" data-key-mode="${escapeHtml(b.key_mode)}">Restaurar</button>` : ''}
                        </div>
                      </td>
                    </tr>
                  `).join('') || '<tr><td colspan="4" class="form-hint">Nenhum backup criado ainda. Clique em "Fazer Backup Agora".</td></tr>'}
                </tbody>
              </table>
            </div>
            <div class="list-cards-mobile">
              ${recentBackups.map((b) => `
                <article class="card list-card">
                  <div class="list-card-top">
                    <span class="mono"><strong>${escapeHtml(adv.formatLocalDateTime(b.mtime_iso))}</strong></span>
                    <span class="badge">${escapeHtml(adv.KIND_LABELS[b.kind] || b.kind)}</span>
                  </div>
                  <p class="form-hint mono">${adv.formatBytes(b.size_bytes)} · ${escapeHtml(b.file_name)}</p>
                  <div class="list-card-actions">
                    <a class="btn btn-sm" href="/api/vault/download/${encodeURIComponent(b.file_name)}">Baixar</a>
                    ${(b.kind === 'SQLITE_FULL' || b.kind === 'FULL_WITH_MEDIA') ? `<button type="button" class="btn btn-sm btn-danger" data-restore-file="${escapeHtml(b.file_name)}" data-key-mode="${escapeHtml(b.key_mode)}">Restaurar</button>` : ''}
                  </div>
                </article>
              `).join('') || '<div class="empty-state"><strong>Nenhum backup recente</strong><span>Clique em "Fazer Backup Agora".</span></div>'}
            </div>
          </section>

          <details class="disclosure-box settings-adv-disclosure" id="vault-adv-details" ${state.advOpen ? 'open' : ''}>
            <summary>Opções Avançadas (Nuvem, Senha Mestra, Atualizações, Simulador & Diagnóstico)</summary>
            <div class="disclosure-body">
              <div class="settings-sub-pills" role="tablist" aria-label="Ferramentas avançadas de sistema">
                ${advSubTabs.map((t) => `
                  <button type="button" class="chip-btn ${state.advTab === t.id ? 'is-active' : ''}" data-adv-tab="${t.id}">
                    <span class="icon">${icon(t.icon)}</span><span>${escapeHtml(t.label)}</span>
                  </button>
                `).join('')}
              </div>
              <div id="vault-adv-slot"></div>
            </div>
          </details>
        </div>
      `;

      const rerender = () => renderCofreView(container, { embedded: opts.embedded });
      const advDetails = container.querySelector('#vault-adv-details');
      advDetails?.addEventListener('toggle', () => { state.advOpen = advDetails.open; });

      container.querySelector('#btn-vault-complete')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        const password = await askVaultPasswordIfNeeded(cfg.key_mode, 'Senha para Backup Completo');
        if (password === null) return;
        await withBtnLock(btn, async () => {
          try {
            const res = await global.CTI_API.post('/api/vault/backup/complete', { password });
            const cloudMsg = res.cloud_upload?.uploaded ? ' e enviado para nuvem!' : '.';
            Toast.show(`Backup completo ${res.file_name} (${res.media_count} fotos) salvo em manuais/${cloudMsg}`, 'ok');
            rerender();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });
      });

      container.querySelector('#btn-vault-restore-open')?.addEventListener('click', () => {
        openRestoreFileModal(Toast, ActionDialog, rerender);
      });

      const bindRestoreRowButtons = (root) => {
        for (const btn of root.querySelectorAll('[data-restore-file]')) {
          btn.addEventListener('click', async () => {
            const fileName = btn.getAttribute('data-restore-file');
            const keyMode = btn.getAttribute('data-key-mode') || 'AUTO';
            const password = await askVaultPasswordIfNeeded(keyMode, `Senha para ${fileName}`);
            if (password === null) return;
            const ok = await ActionDialog.confirm({
              title: 'Confirmar Restauração',
              message: `Deseja restaurar o snapshot ${fileName}? Um backup pre-restore será salvo antes.`,
              confirmLabel: 'Restaurar Snapshot',
              danger: true
            });
            if (!ok) return;
            await withBtnLock(btn, async () => {
              try {
                const res = await global.CTI_API.post('/api/vault/restore', { file_name: fileName, password });
                Toast.show(`Restaurado (${res.pre_restore_backup} salvo).`, 'ok');
                rerender();
              } catch (err) { Toast.show(err.message, 'danger'); }
            });
          });
        }
      };
      bindRestoreRowButtons(container);

      const advSlot = container.querySelector('#vault-adv-slot');
      const renderAdvContent = () => {
        if (!advSlot) return;
        if (state.advTab === 'updater') {
          advSlot.innerHTML = global.CTI_VIEW_GESTAO_UPDATER.renderUpdaterTabHtml(updaterData, lastCheck, history, escapeHtml, icon);
          global.CTI_VIEW_GESTAO_UPDATER.bindUpdaterEvents(advSlot, {
            updaterData,
            weeklyReminder: weekly,
            keyMode: cfg.key_mode || 'AUTO',
            askVaultPassword: askVaultPasswordIfNeeded,
            Toast,
            ActionDialog,
            rerender
          });
        } else if (state.advTab === 'simulador') {
          global.CTI_VIEW_GESTAO_SIM.renderSimulatorTab(advSlot, { embedded: true });
        } else if (state.advTab === 'diagnostico') {
          global.CTI_VIEW_GESTAO_CFG.renderDiagnostico(advSlot, { embedded: true });
        } else {
          advSlot.innerHTML = adv.renderVaultAdvancedHtml(cfg, backups, folders, weekly, cloudCfg, mediaStats, escapeHtml, icon);
          adv.bindVaultAdvancedEvents(advSlot, cfg, {
            withBtnLock,
            askVaultPassword: askVaultPasswordIfNeeded,
            Toast,
            ActionDialog,
            rerender
          });
          bindRestoreRowButtons(advSlot);
        }
      };

      for (const tabBtn of container.querySelectorAll('[data-adv-tab]')) {
        tabBtn.addEventListener('click', () => {
          state.advTab = tabBtn.getAttribute('data-adv-tab') || 'cofre';
          for (const item of container.querySelectorAll('[data-adv-tab]')) {
            item.classList.toggle('is-active', item.getAttribute('data-adv-tab') === state.advTab);
          }
          renderAdvContent();
        });
      }
      renderAdvContent();
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  global.CTI_VIEW_GESTAO_VAULT = { renderCofreView };
})(window);
