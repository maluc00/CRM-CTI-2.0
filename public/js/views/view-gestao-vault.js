(function attachGestaoVaultView(global) {
  'use strict';

  const state = {
    activeTab: 'vault'
  };

  function formatBytes(bytes) {
    const val = Number(bytes || 0);
    if (val < 1024) return `${val} B`;
    if (val < 1024 * 1024) return `${(val / 1024).toFixed(1)} KB`;
    return `${(val / (1024 * 1024)).toFixed(2)} MB`;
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

  async function renderCofreView(container, opts = {}) {
    const { escapeHtml, Toast, ActionDialog } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    container.innerHTML = `<div class="card card-pad"><p class="form-hint">Carregando Cofre AES-256-GCM e central de atualizacoes...</p></div>`;

    try {
      const [vaultData, updaterData] = await Promise.all([
        global.CTI_API.get('/api/vault/backups'),
        global.CTI_API.get('/api/updater/status')
      ]);

      const cfg = vaultData.config || {};
      const backups = vaultData.backups || [];
      const mediaStats = vaultData.media_stats || {};
      const cloudWarn = cfg.cloud_sync_warning || {};
      const lastCheck = updaterData.last_check || null;
      const history = updaterData.history || [];

      const tabButtonsHtml = `
        <div class="module-actions">
          <button type="button" class="btn ${state.activeTab === 'vault' ? 'btn-accent' : ''}" data-vault-tab="vault">
            <span class="icon">${icon('database')}</span><span>Cofre & Nuvem</span>
          </button>
          <button type="button" class="btn ${state.activeTab === 'updater' ? 'btn-accent' : ''}" data-vault-tab="updater">
            <span class="icon">${icon('refresh')}</span><span>Atualizacoes (Git / ZIP)</span>
          </button>
        </div>
      `;

      const headerHtml = opts.embedded
        ? `<div class="settings-subbar"><h2 class="settings-subbar-title">Cofre AES-256-GCM, Nuvem & Atualizacoes Git</h2>${tabButtonsHtml}</div>`
        : `
          <div class="module-header">
            <div>
              <p class="eyebrow">Modo Gestao - Continuidade & Atualizacoes</p>
              <h1 class="module-title">Cofre AES-256-GCM, Nuvem & Atualizacoes Git</h1>
              <p class="module-subtitle">Backups criptografados com espelho em pasta sincronizada (Drive/OneDrive) e atualizador seguro que preserva data/.</p>
            </div>
            ${tabButtonsHtml}
          </div>
        `;

      container.innerHTML = `
        ${headerHtml}
        ${state.activeTab === 'vault' ? renderVaultTabHtml(cfg, backups, mediaStats, cloudWarn, escapeHtml, icon) : renderUpdaterTabHtml(updaterData, lastCheck, history, escapeHtml, icon)}
      `;

      for (const tabBtn of container.querySelectorAll('[data-vault-tab]')) {
        tabBtn.addEventListener('click', () => {
          state.activeTab = tabBtn.getAttribute('data-vault-tab') || 'vault';
          renderCofreView(container, opts);
        });
      }

      const rerender = () => renderCofreView(container, opts);
      if (state.activeTab === 'vault') {
        bindVaultEvents(container, cfg, Toast, ActionDialog, rerender);
      } else {
        bindUpdaterEvents(container, lastCheck, Toast, ActionDialog, rerender);
      }
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  function renderVaultTabHtml(cfg, backups, mediaStats, cloudWarn, escapeHtml, icon) {
    return `
      ${cloudWarn.active ? `
        <div class="card card-pad" style="border-color: var(--warning); margin-bottom: 16px;">
          <strong>Aviso de Sincronizacao em Nuvem Detectado (${escapeHtml(cloudWarn.provider || 'cloud')})</strong>
          <p class="form-hint" style="margin-top:4px;">${escapeHtml(cloudWarn.message)}</p>
        </div>
      ` : ''}

      <section class="kpi-grid" style="margin-bottom:16px;">
        <div class="card card-pad">
          <p class="eyebrow">Backups no Cofre</p>
          <strong class="kpi-value">${backups.length}</strong>
          <span class="form-hint">Retencao: ${cfg.retention_count} snapshots</span>
        </div>
        <div class="card card-pad">
          <p class="eyebrow">Espelho Nuvem (Opcao A)</p>
          <strong class="kpi-value">${cfg.mirror_dir ? 'Ativo' : 'Nao definido'}</strong>
          <span class="form-hint mono">${escapeHtml(cfg.mirror_dir || 'Configure Google Drive / OneDrive abaixo')}</span>
        </div>
        <div class="card card-pad">
          <p class="eyebrow">Fotos WebP Ativas</p>
          <strong class="kpi-value">${mediaStats.total_fotos || 0}</strong>
          <span class="form-hint">${formatBytes(mediaStats.total_bytes || 0)} (reciclagem: ${cfg.recycle_months}m)</span>
        </div>
        <div class="card card-pad">
          <p class="eyebrow">Criptografia & Caixa</p>
          <strong class="kpi-value">${escapeHtml(cfg.key_mode || 'AUTO')}</strong>
          <span class="form-hint">Auto-backup fechamento: ${cfg.auto_backup_on_cash_close ? 'Ligado' : 'Desligado'}</span>
        </div>
      </section>

      <section class="card card-pad" style="margin-bottom:16px;">
        <div class="list-card-top">
          <div>
            <h2 class="modal-title">Acoes Imediatas do Cofre</h2>
            <p class="form-hint">Gere um snapshot atomico VACUUM INTO em segundos e replique na sua pasta de nuvem.</p>
          </div>
          <div class="module-actions">
            <button type="button" class="btn btn-accent" id="btn-vault-lightning">
              <span class="icon">${icon('bolt')}</span><span>Backup Relampago + Espelhar</span>
            </button>
            <button type="button" class="btn" id="btn-vault-media">
              <span class="icon">${icon('cloud')}</span><span>Backup Midia Incremental</span>
            </button>
            <button type="button" class="btn" id="btn-vault-recycle">
              <span class="icon">${icon('refresh')}</span><span>Reciclar Fotos Antigas</span>
            </button>
          </div>
        </div>
      </section>

      <section class="grid-2" style="margin-bottom:16px;">
        <div class="card card-pad">
          <h2 class="modal-title" style="margin-bottom:10px;">Configuracao de Espelho & Seguranca</h2>
          <form id="form-vault-cfg" class="auth-form">
            <div class="form-group">
              <label class="form-label" for="vault-mirror-dir">Pasta Espelho Nuvem (Drive / OneDrive / Pendrive)</label>
              <input id="vault-mirror-dir" class="form-control mono" type="text" value="${escapeHtml(cfg.mirror_dir || '')}" placeholder="Ex: C:\\Users\\...\\Google Drive\\CTI_Backups" />
            </div>
            <div class="grid-2">
              <div class="form-group">
                <label class="form-label" for="vault-retention">Retencao DB (arquivos)</label>
                <input id="vault-retention" class="form-control mono" type="number" min="3" max="90" value="${Number(cfg.retention_count || 15)}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="vault-recycle-months">Reciclar fotos apos (meses)</label>
                <input id="vault-recycle-months" class="form-control mono" type="number" min="1" max="60" value="${Number(cfg.recycle_months || 6)}" />
              </div>
            </div>
            <div class="list-card-top">
              <div>
                <strong>Auto-backup + espelho ao fechar o Caixa</strong>
                <p class="form-hint">Garante copia diaria segura no final do expediente.</p>
              </div>
              <label class="switch">
                <input type="checkbox" id="vault-auto-close" ${cfg.auto_backup_on_cash_close ? 'checked' : ''} />
                <span class="switch-track"></span>
              </label>
            </div>
            <div class="form-group">
              <label class="form-label" for="vault-master-pwd">Nova Senha Mestra (opcional, min. 6 chars)</label>
              <input id="vault-master-pwd" class="form-control" type="password" placeholder="${cfg.has_master_password ? 'Ja configurada (deixe em branco para manter)' : 'Modo AUTO ativo (chave selada local)'}" />
            </div>
            <div class="module-actions">
              <button type="submit" class="btn btn-accent">Salvar Configuracoes do Cofre</button>
              ${cfg.has_master_password ? '<button type="button" class="btn" id="btn-vault-clear-pwd">Voltar para Chave AUTO</button>' : ''}
            </div>
          </form>
        </div>

        <div class="card card-pad">
          <h2 class="modal-title" style="margin-bottom:10px;">Restaurar de Arquivo Externo (.ctibkp)</h2>
          <p class="form-hint" style="margin-bottom:12px;">
            Antes de restaurar qualquer snapshot, o sistema valida a tag AES-256-GCM, executa integrity_check e cria automaticamente um backup preventivo (pre-restore) do banco atual.
          </p>
          <div class="form-group">
            <label class="form-label" for="vault-restore-file">Selecionar arquivo .ctibkp</label>
            <input id="vault-restore-file" class="form-control" type="file" accept=".ctibkp" />
          </div>
          <button type="button" class="btn btn-danger" id="btn-vault-restore-upload">
            <span class="icon">${icon('upload')}</span><span>Validar e Restaurar Arquivo</span>
          </button>
        </div>
      </section>

      <section class="card card-pad">
        <h2 class="modal-title" style="margin-bottom:10px;">Snapshots Disponiveis no Cofre (${backups.length})</h2>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Arquivo</th><th>Tipo</th><th>Tag / Modo</th><th>Tamanho</th><th>Data/Hora</th><th>Acoes</th></tr></thead>
            <tbody>
              ${backups.map((b) => `
                <tr>
                  <td class="mono"><strong>${escapeHtml(b.file_name)}</strong></td>
                  <td><span class="badge">${escapeHtml(b.kind)}</span></td>
                  <td><span class="badge ${b.key_mode === 'USER' ? 'badge-accent' : ''}">${escapeHtml(b.tag || '-')} / ${escapeHtml(b.key_mode)}</span></td>
                  <td class="mono">${formatBytes(b.size_bytes)}</td>
                  <td class="mono">${escapeHtml(String(b.mtime_iso || '').replace('T', ' ').slice(0, 19))}</td>
                  <td>
                    <div class="module-actions">
                      <a class="btn btn-sm" href="/api/vault/download/${encodeURIComponent(b.file_name)}">Baixar</a>
                      ${b.kind === 'SQLITE_FULL' ? `<button type="button" class="btn btn-sm btn-danger" data-restore-file="${escapeHtml(b.file_name)}" data-key-mode="${escapeHtml(b.key_mode)}">Restaurar</button>` : ''}
                    </div>
                  </td>
                </tr>
              `).join('') || '<tr><td colspan="6" class="form-hint">Nenhum snapshot gerado ainda.</td></tr>'}
            </tbody>
          </table>
        </div>
        <div class="list-cards-mobile">
          ${backups.map((b) => `
            <article class="card list-card">
              <div class="list-card-top">
                <strong class="mono">${escapeHtml(b.file_name)}</strong>
                <span class="badge">${escapeHtml(b.key_mode)}</span>
              </div>
              <p class="form-hint mono">${formatBytes(b.size_bytes)} - ${escapeHtml(b.kind)}</p>
              <div class="list-card-actions">
                <a class="btn btn-sm" href="/api/vault/download/${encodeURIComponent(b.file_name)}">Baixar</a>
                ${b.kind === 'SQLITE_FULL' ? `<button type="button" class="btn btn-sm btn-danger" data-restore-file="${escapeHtml(b.file_name)}" data-key-mode="${escapeHtml(b.key_mode)}">Restaurar</button>` : ''}
              </div>
            </article>
          `).join('')}
        </div>
      </section>
    `;
  }

  function renderUpdaterTabHtml(updaterData, lastCheck, history, escapeHtml, icon) {
    const cfg = updaterData.config || {};
    return `
      <section class="kpi-grid" style="margin-bottom:16px;">
        <div class="card card-pad">
          <p class="eyebrow">Versao Instalada</p>
          <strong class="kpi-value mono">v${escapeHtml(updaterData.current_version || '1.0.0')}</strong>
          <span class="form-hint">Schema SQLite v${escapeHtml(updaterData.schema_version || '1.0.0')}</span>
        </div>
        <div class="card card-pad">
          <p class="eyebrow">Origem de Atualizacoes</p>
          <strong class="kpi-value">${cfg.source ? 'Configurada' : 'Manual / ZIP'}</strong>
          <span class="form-hint mono">${escapeHtml(cfg.source || 'GitHub Releases ou manifest.json')}</span>
        </div>
        <div class="card card-pad">
          <p class="eyebrow">Ultima Verificacao</p>
          <strong class="kpi-value">${lastCheck && lastCheck.update_available ? 'Nova Versao' : (lastCheck && lastCheck.ok ? 'Atualizado' : 'Pendente')}</strong>
          <span class="form-hint mono">${escapeHtml(lastCheck ? String(lastCheck.checked_at || '').replace('T', ' ').slice(0, 19) : 'Nunca verificado')}</span>
        </div>
      </section>

      <section class="grid-2" style="margin-bottom:16px;">
        <div class="card card-pad">
          <h2 class="modal-title" style="margin-bottom:10px;">Atualizacao Online (GitHub Releases / Manifest)</h2>
          <form id="form-updater-cfg" class="auth-form">
            <div class="form-group">
              <label class="form-label" for="updater-source">Repositorio GitHub (usuario/repo) ou URL do manifest.json</label>
              <input id="updater-source" class="form-control mono" type="text" value="${escapeHtml(cfg.source || '')}" placeholder="Ex: maluc00/CRM-CTI-2.0 ou https://.../manifest.json" />
            </div>
            <div class="module-actions">
              <button type="submit" class="btn">Salvar Origem</button>
              <button type="button" class="btn btn-accent" id="btn-updater-check">
                <span class="icon">${icon('refresh')}</span><span>Verificar Atualizacoes</span>
              </button>
            </div>
          </form>

          ${lastCheck ? `
            <div class="card card-pad" style="margin-top:14px;">
              <div class="list-card-top">
                <strong>${lastCheck.update_available ? `Versao v${escapeHtml(lastCheck.latest_version)} disponivel` : (lastCheck.ok ? 'Sistema na versao mais recente' : 'Verificacao offline / indisponivel')}</strong>
                <span class="badge ${lastCheck.update_available ? 'badge-accent' : (lastCheck.ok ? 'badge-ok' : 'badge-warn')}">${escapeHtml(lastCheck.latest_version || updaterData.current_version)}</span>
              </div>
              <p class="form-hint" style="margin-top:6px;">${escapeHtml(lastCheck.notes || lastCheck.error || 'Nenhuma nota adicional.')}</p>
              ${lastCheck.update_available && lastCheck.download_url ? `
                <div class="module-actions" style="margin-top:10px;">
                  <button type="button" class="btn btn-accent" id="btn-updater-apply-remote">
                    <span class="icon">${icon('download')}</span><span>Baixar e Atualizar Agora (com Backup pre-update)</span>
                  </button>
                </div>
              ` : ''}
            </div>
          ` : ''}
        </div>

        <div class="card card-pad">
          <h2 class="modal-title" style="margin-bottom:10px;">Atualizacao Offline por Pacote (.zip)</h2>
          <p class="form-hint" style="margin-bottom:10px;">
            Protecao de 4 passos: gera backup pre-update em .ctibkp, bloqueia path traversal, isola totalmente a pasta data/ e bancos SQLite, e executa migracoes pendentes.
          </p>
          <div class="form-group">
            <label class="form-label" for="updater-zip-file">Selecionar pacote .zip gerado (npm run release:zip)</label>
            <input id="updater-zip-file" class="form-control" type="file" accept=".zip" />
          </div>
          <div class="module-actions">
            <button type="button" class="btn btn-accent" id="btn-updater-apply-zip">
              <span class="icon">${icon('upload')}</span><span>Aplicar Pacote ZIP</span>
            </button>
            <button type="button" class="btn" id="btn-updater-restart">
              <span class="icon">${icon('refresh')}</span><span>Reiniciar Servidor (iniciar.bat)</span>
            </button>
          </div>
        </div>
      </section>

      <section class="card card-pad">
        <h2 class="modal-title" style="margin-bottom:10px;">Historico de Atualizacoes (${history.length})</h2>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Data/Hora</th><th>Versao</th><th>Arquivos</th><th>Backup Pre-Update</th><th>Operador</th></tr></thead>
            <tbody>
              ${history.map((h) => `
                <tr>
                  <td class="mono">${escapeHtml(String(h.applied_at || '').replace('T', ' ').slice(0, 19))}</td>
                  <td><span class="badge badge-ok">v${escapeHtml(h.version)}</span></td>
                  <td class="mono">${Number(h.applied_count || 0)} atualizados (${Number(h.blocked_count || 0)} protegidos)</td>
                  <td class="mono">${escapeHtml(h.pre_update_backup || '-')}</td>
                  <td>${escapeHtml(h.operador || 'SISTEMA')}</td>
                </tr>
              `).join('') || '<tr><td colspan="5" class="form-hint">Nenhuma atualizacao aplicada neste ambiente ainda.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function bindVaultEvents(container, cfg, Toast, ActionDialog, rerender) {
    container.querySelector('#btn-vault-lightning').addEventListener('click', async () => {
      const password = await askVaultPasswordIfNeeded(cfg.key_mode, 'Senha para Cifrar Snapshot');
      if (password === null) return;
      try {
        const res = await global.CTI_API.post('/api/vault/backup/lightning', { password, tag: 'manual' });
        const mirrorMsg = res.mirror?.mirrored ? ' e espelhado na nuvem!' : '.';
        Toast.show(`Backup ${res.file_name} criado${mirrorMsg}`, 'ok');
        rerender();
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    });

    container.querySelector('#btn-vault-media').addEventListener('click', async () => {
      const password = await askVaultPasswordIfNeeded(cfg.key_mode, 'Senha para Backup de Midia');
      if (password === null) return;
      try {
        const res = await global.CTI_API.post('/api/vault/backup/media', { password });
        Toast.show(res.skipped ? res.message : `${res.changed_count} foto(s) protegidas em ${res.file_name}.`, res.skipped ? 'info' : 'ok');
        rerender();
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    });

    container.querySelector('#btn-vault-recycle').addEventListener('click', async () => {
      try {
        const dry = await global.CTI_API.post('/api/vault/media/recycle', { dry_run: true });
        if (!dry.count) {
          Toast.show('Nenhuma foto antiga elegivel para reciclagem.', 'info');
          return;
        }
        const ok = await ActionDialog.confirm({
          title: 'Confirmar Reciclagem de Fotos',
          message: `Foram encontradas ${dry.count} foto(s) (${formatBytes(dry.bytes_freed)}) de OS ja entregues ha mais de ${dry.cutoff_days} dias. Deseja liberar este espaco?`,
          confirmLabel: 'Liberar Espaco'
        });
        if (!ok) return;
        const done = await global.CTI_API.post('/api/vault/media/recycle', { dry_run: false });
        Toast.show(`${done.removed_count} foto(s) recicladas (${formatBytes(done.bytes_freed)}).`, 'ok');
        rerender();
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    });

    container.querySelector('#form-vault-cfg').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const payload = {
        mirror_dir: container.querySelector('#vault-mirror-dir').value.trim(),
        retention_count: Number(container.querySelector('#vault-retention').value),
        recycle_months: Number(container.querySelector('#vault-recycle-months').value),
        auto_backup_on_cash_close: container.querySelector('#vault-auto-close').checked
      };
      const pwd = container.querySelector('#vault-master-pwd').value.trim();
      if (pwd) payload.master_password = pwd;
      try {
        await global.CTI_API.put('/api/vault/config', payload);
        Toast.show('Configuracoes do Cofre salvas.', 'ok');
        rerender();
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    });

    const clearBtn = container.querySelector('#btn-vault-clear-pwd');
    if (clearBtn) {
      clearBtn.addEventListener('click', async () => {
        const ok = await ActionDialog.confirm({
          title: 'Remover Senha Mestra',
          message: 'Novos backups usarao chave automatica selada nesta maquina. Snapshots antigos marcados como USER continuam exigindo a senha antiga.',
          confirmLabel: 'Voltar para AUTO'
        });
        if (!ok) return;
        await global.CTI_API.put('/api/vault/config', { clear_master_password: true });
        Toast.show('Cofre alterado para modo AUTO.', 'ok');
        rerender();
      });
    }

    container.querySelector('#btn-vault-restore-upload').addEventListener('click', async () => {
      const input = container.querySelector('#vault-restore-file');
      const file = input.files && input.files[0];
      if (!file) {
        Toast.show('Selecione um arquivo .ctibkp primeiro.', 'warn');
        return;
      }
      const password = await ActionDialog.prompt({
        title: 'Senha do Arquivo (se houver)',
        label: 'Se o backup usa senha mestra (USER), informe abaixo; deixe vazio para AUTO',
        inputType: 'password',
        confirmLabel: 'Continuar'
      });
      if (password === null) return;
      const ok = await ActionDialog.confirm({
        title: 'Confirmar Restauracao do Banco',
        message: `O banco atual sera substituido por ${file.name} (apos gerar backup pre-restore). Deseja continuar?`,
        confirmLabel: 'Restaurar Agora'
      });
      if (!ok) return;
      try {
        const b64 = await readFileAsBase64(file);
        const res = await global.CTI_API.post('/api/vault/restore', { archive_base64: b64, password });
        Toast.show(`Banco restaurado com sucesso (pre-restore: ${res.pre_restore_backup}).`, 'ok');
        rerender();
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    });

    for (const btn of container.querySelectorAll('[data-restore-file]')) {
      btn.addEventListener('click', async () => {
        const fileName = btn.getAttribute('data-restore-file');
        const keyMode = btn.getAttribute('data-key-mode') || 'AUTO';
        const password = await askVaultPasswordIfNeeded(keyMode, `Senha para ${fileName}`);
        if (password === null) return;
        const ok = await ActionDialog.confirm({
          title: 'Confirmar Restauracao',
          message: `Deseja restaurar o snapshot ${fileName}? Um backup pre-restore sera salvo antes.`,
          confirmLabel: 'Restaurar Snapshot'
        });
        if (!ok) return;
        try {
          const res = await global.CTI_API.post('/api/vault/restore', { file_name: fileName, password });
          Toast.show(`Restaurado (${res.pre_restore_backup} salvo).`, 'ok');
          rerender();
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });
    }
  }

  function bindUpdaterEvents(container, lastCheck, Toast, ActionDialog, rerender) {
    container.querySelector('#form-updater-cfg').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await global.CTI_API.put('/api/updater/config', {
          source: container.querySelector('#updater-source').value.trim()
        });
        Toast.show('Origem do Updater salva.', 'ok');
        rerender();
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    });

    container.querySelector('#btn-updater-check').addEventListener('click', async () => {
      try {
        const source = container.querySelector('#updater-source').value.trim();
        await global.CTI_API.put('/api/updater/config', { source });
        const res = await global.CTI_API.post('/api/updater/check', { source });
        Toast.show(res.update_available ? `Nova versao v${res.latest_version} encontrada.` : (res.error || 'Sistema atualizado.'), res.update_available ? 'ok' : (res.ok ? 'info' : 'warn'));
        rerender();
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    });

    const remoteBtn = container.querySelector('#btn-updater-apply-remote');
    if (remoteBtn && lastCheck) {
      remoteBtn.addEventListener('click', async () => {
        const ok = await ActionDialog.confirm({
          title: 'Aplicar Atualizacao Online',
          message: `Sera criado um backup pre-update antes de baixar v${lastCheck.latest_version}. A pasta data/ permanece intacta. Continuar?`,
          confirmLabel: 'Atualizar Agora'
        });
        if (!ok) return;
        try {
          const res = await global.CTI_API.post('/api/updater/apply', {
            download_url: lastCheck.download_url,
            expected_sha256: lastCheck.sha256 || '',
            target_version: lastCheck.latest_version
          });
          Toast.show(`Atualizado (${res.applied_count} arquivos). Clique em Reiniciar Servidor.`, 'ok');
          rerender();
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });
    }

    container.querySelector('#btn-updater-apply-zip').addEventListener('click', async () => {
      const input = container.querySelector('#updater-zip-file');
      const file = input.files && input.files[0];
      if (!file) {
        Toast.show('Selecione um pacote .zip primeiro.', 'warn');
        return;
      }
      const ok = await ActionDialog.confirm({
        title: 'Aplicar Pacote ZIP',
        message: `Aplicar ${file.name}? Um backup pre-update sera gerado e data/ sera isolada.`,
        confirmLabel: 'Aplicar ZIP'
      });
      if (!ok) return;
      try {
        const b64 = await readFileAsBase64(file);
        const res = await global.CTI_API.post('/api/updater/apply', {
          zip_base64: b64,
          file_name: file.name
        });
        Toast.show(`${res.applied_count} arquivos aplicados (backup ${res.pre_update_backup}).`, 'ok');
        rerender();
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    });

    container.querySelector('#btn-updater-restart').addEventListener('click', async () => {
      const ok = await ActionDialog.confirm({
        title: 'Reiniciar Servidor',
        message: 'Se o servidor foi iniciado pelo iniciar.bat, ele reiniciara automaticamente em alguns segundos (codigo 75). Deseja reiniciar agora?',
        confirmLabel: 'Reiniciar Agora'
      });
      if (!ok) return;
      try {
        await global.CTI_API.post('/api/updater/restart', {});
        Toast.show('Reinicio solicitado. Recarregue a pagina em 3 segundos.', 'info');
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    });
  }

  global.CTI_VIEW_GESTAO_VAULT = {
    renderCofreView
  };
})(window);
