(function attachGestaoVaultView(global) {
  'use strict';

  const state = {
    activeTab: 'vault'
  };

  const KIND_LABELS = {
    SQLITE_FULL: 'Banco Completo',
    FULL_WITH_MEDIA: 'Completo + Fotos',
    MEDIA_DELTA: 'Mídia Incremental'
  };

  const KEY_MODE_LABELS = {
    AUTO: 'Automático',
    USER: 'Senha Mestra'
  };

  function formatBytes(bytes) {
    const val = Number(bytes || 0);
    if (val < 1024) return `${val} B`;
    if (val < 1024 * 1024) return `${(val / 1024).toFixed(1).replace('.', ',')} KB`;
    return `${(val / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
  }

  function formatLocalDateTime(iso) {
    if (!iso) return '-';
    const dt = new Date(iso);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    }
    return global.CTI_FMT ? global.CTI_FMT.formatDateTimeBr(iso) : String(iso).slice(0, 16);
  }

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

  async function renderCofreView(container, opts = {}) {
    const { escapeHtml, Toast, ActionDialog } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando Cofre AES-256-GCM, nuvem e atualizações...');

    try {
      const [vaultData, updaterData] = await Promise.all([
        global.CTI_API.get('/api/vault/backups'),
        global.CTI_API.get('/api/updater/status')
      ]);

      const cfg = vaultData.config || {};
      const backups = vaultData.backups || [];
      const folders = vaultData.folders || { automaticos: 0, manuais: 0 };
      const weekly = vaultData.weekly_reminder || {};
      const cloudCfg = vaultData.cloud_config || { provider: 'NONE' };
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
            <span class="icon">${icon('refresh')}</span><span>Atualizações (Git / ZIP)</span>
          </button>
        </div>
      `;

      const headerHtml = opts.embedded
        ? `<div class="settings-subbar"><h2 class="settings-subbar-title">Cofre Duplo AES-256-GCM, Nuvem & Atualizações</h2>${tabButtonsHtml}</div>`
        : `
          <div class="module-header">
            <div>
              <p class="eyebrow">Modo Gestão - Continuidade & Atualizações</p>
              <h1 class="module-title">Cofre Duplo AES-256-GCM, Nuvem & Atualizações</h1>
              <p class="module-subtitle">Backups automáticos leves em pasta separada, backups completos com fotos e nuvem S3/R2, WebDAV ou Pasta Espelho.</p>
            </div>
            ${tabButtonsHtml}
          </div>
        `;

      container.innerHTML = `
        ${headerHtml}
        ${state.activeTab === 'vault'
          ? renderVaultTabHtml(cfg, backups, folders, weekly, cloudCfg, mediaStats, cloudWarn, escapeHtml, icon)
          : global.CTI_VIEW_GESTAO_UPDATER.renderUpdaterTabHtml(updaterData, lastCheck, history, escapeHtml, icon)}
      `;

      for (const tabBtn of container.querySelectorAll('[data-vault-tab]')) {
        tabBtn.addEventListener('click', () => {
          state.activeTab = tabBtn.getAttribute('data-vault-tab') || 'vault';
          renderCofreView(container, opts);
        });
      }

      const rerender = () => renderCofreView(container, opts);
      if (state.activeTab === 'vault') {
        bindVaultEvents(container, cfg, cloudCfg, Toast, ActionDialog, rerender);
      } else {
        global.CTI_VIEW_GESTAO_UPDATER.bindUpdaterEvents(container, {
          updaterData,
          weeklyReminder: weekly,
          keyMode: cfg.key_mode || 'AUTO',
          askVaultPassword: askVaultPasswordIfNeeded,
          Toast,
          ActionDialog,
          rerender
        });
      }
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  function renderVaultTabHtml(cfg, backups, folders, weekly, cloudCfg, mediaStats, cloudWarn, escapeHtml, icon) {
    const cloudLabel = cloudCfg.provider === 'S3'
      ? `S3/R2 (${cloudCfg.bucket || 'sem bucket'})`
      : (cloudCfg.provider === 'WEBDAV' ? 'WebDAV Direto' : (cfg.mirror_dir ? 'Pasta Espelho' : 'Não definido'));

    return `
      ${cloudWarn.active ? `
        <div class="card card-pad" style="border-color: var(--status-warn); margin-bottom: 16px;">
          <strong>Aviso de Sincronização em Nuvem Detectado (${escapeHtml(cloudWarn.provider || 'cloud')})</strong>
          <p class="form-hint" style="margin-top:4px;">${escapeHtml(cloudWarn.message)}</p>
        </div>
      ` : ''}

      ${weekly.due ? `
        <div class="card card-pad" style="border-color: var(--status-warn); margin-bottom: 16px;">
          <div class="list-card-top">
            <div>
              <strong>Lembrete Semanal: Faça o Backup Completo (Banco + Fotos)</strong>
              <p class="form-hint" style="margin-top:4px;">
                ${weekly.last_complete_at ? `Último backup completo há ${weekly.days_since_last} dia(s) (recomendado a cada ${weekly.recommended_days} dias).` : 'Nenhum backup completo com fotos foi gerado ainda.'}
              </p>
            </div>
            <button type="button" class="btn btn-accent btn-sm" id="btn-vault-complete-banner">Gerar Completo Agora</button>
          </div>
        </div>
      ` : ''}

      <section class="kpi-grid" style="margin-bottom:16px;">
        <div class="card card-pad">
          <p class="eyebrow">Automáticos (Leve s/ Fotos)</p>
          <strong class="kpi-value mono">${folders.automaticos || 0}</strong>
          <span class="form-hint">A cada ${cfg.auto_backup_interval_hours || 0}h + fechamento caixa</span>
        </div>
        <div class="card card-pad">
          <p class="eyebrow">Manuais (Completos / DB)</p>
          <strong class="kpi-value mono">${folders.manuais || 0}</strong>
          <span class="form-hint">${weekly.last_complete_at ? `Último completo: há ${weekly.days_since_last}d` : 'Sem completo ainda'}</span>
        </div>
        <div class="card card-pad">
          <p class="eyebrow">Nuvem & Espelho</p>
          <strong class="kpi-value">${escapeHtml(cloudLabel)}</strong>
          <span class="form-hint mono">${escapeHtml(cfg.mirror_dir || cloudCfg.endpoint || 'Configure abaixo')}</span>
        </div>
        <div class="card card-pad">
          <p class="eyebrow">Fotos WebP Ativas</p>
          <strong class="kpi-value">${mediaStats.total_fotos || 0}</strong>
          <span class="form-hint">${formatBytes(mediaStats.total_bytes || 0)} | Criptografia ${escapeHtml(cfg.key_mode || 'AUTO')}</span>
        </div>
      </section>

      <section class="card card-pad" style="margin-bottom:16px;">
        <div class="list-card-top">
          <div>
            <h2 class="modal-title">Ações Imediatas do Cofre</h2>
            <p class="form-hint">Backup Completo junta banco + todas as fotos na pasta manuais/. Backup Rápido salva apenas o banco.</p>
          </div>
          <div class="module-actions">
            <button type="button" class="btn btn-accent" id="btn-vault-complete">
              <span class="icon">${icon('database')}</span><span>Backup Completo (Banco + Fotos)</span>
            </button>
            <button type="button" class="btn" id="btn-vault-lightning">
              <span class="icon">${icon('bolt')}</span><span>Backup Rápido (Só Banco)</span>
            </button>
            <button type="button" class="btn" id="btn-vault-media">
              <span class="icon">${icon('cloud')}</span><span>Mídia Incremental</span>
            </button>
            <button type="button" class="btn" id="btn-vault-recycle">
              <span class="icon">${icon('refresh')}</span><span>Reciclar Antigas</span>
            </button>
          </div>
        </div>
      </section>

      <section class="grid-2" style="margin-bottom:16px;">
        <div class="card card-pad">
          <h2 class="modal-title" style="margin-bottom:10px;">Regras Locais & Pasta Espelho</h2>
          <form id="form-vault-cfg" class="auth-form">
            <div class="form-group">
              <label class="form-label" for="vault-mirror-dir">Pasta Espelho (Google Drive Desktop / OneDrive / Pendrive)</label>
              <input id="vault-mirror-dir" class="form-control mono" type="text" value="${escapeHtml(cfg.mirror_dir || '')}" placeholder="Ex: C:\\Users\\...\\Google Drive\\CTI_Backups" />
            </div>
            <div class="grid-2">
              <div class="form-group">
                <label class="form-label" for="vault-auto-hours">Backup automático a cada (horas, 0=off)</label>
                <input id="vault-auto-hours" class="form-control mono" type="number" min="0" max="24" value="${Number(cfg.auto_backup_interval_hours ?? 4)}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="vault-weekly-days">Lembrete completo (dias)</label>
                <input id="vault-weekly-days" class="form-control mono" type="number" min="1" max="30" value="${Number(cfg.weekly_full_reminder_days ?? 7)}" />
              </div>
            </div>
            <div class="grid-2">
              <div class="form-group">
                <label class="form-label" for="vault-retention">Retenção DB (arquivos)</label>
                <input id="vault-retention" class="form-control mono" type="number" min="3" max="90" value="${Number(cfg.retention_count || 15)}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="vault-recycle-months">Reciclar fotos (meses)</label>
                <input id="vault-recycle-months" class="form-control mono" type="number" min="1" max="60" value="${Number(cfg.recycle_months || 6)}" />
              </div>
            </div>
            <div class="list-card-top">
              <strong>Auto-backup ao fechar o Caixa</strong>
              <label class="switch">
                <input type="checkbox" id="vault-auto-close" ${cfg.auto_backup_on_cash_close ? 'checked' : ''} />
                <span class="switch-track"></span>
              </label>
            </div>
            <div class="form-group">
              <label class="form-label" for="vault-master-pwd">Nova Senha Mestra (opcional, mín. 6 chars)</label>
              <input id="vault-master-pwd" class="form-control" type="password" placeholder="${cfg.has_master_password ? 'Já configurada (deixe vazio para manter)' : 'Modo AUTO ativo (chave selada)'}" />
            </div>
            <div class="module-actions">
              <button type="submit" class="btn btn-accent">Salvar Regras do Cofre</button>
              ${cfg.has_master_password ? '<button type="button" class="btn" id="btn-vault-clear-pwd">Voltar para AUTO</button>' : ''}
            </div>
          </form>
        </div>

        <div class="card card-pad">
          <h2 class="modal-title" style="margin-bottom:10px;">Nuvem Direta (S3/R2 ou WebDAV)</h2>
          <form id="form-cloud-cfg" class="auth-form">
            <div class="form-group">
              <label class="form-label" for="cloud-provider">Provedor de Nuvem Direta</label>
              <select id="cloud-provider" class="form-select">
                <option value="NONE" ${cloudCfg.provider === 'NONE' ? 'selected' : ''}>Desativado (usar apenas Pasta Espelho)</option>
                <option value="S3" ${cloudCfg.provider === 'S3' ? 'selected' : ''}>S3 Compatível (Cloudflare R2 / Backblaze B2 / AWS / MinIO)</option>
                <option value="WEBDAV" ${cloudCfg.provider === 'WEBDAV' ? 'selected' : ''}>WebDAV (Nextcloud / pCloud / OwnCloud)</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="cloud-endpoint">Endpoint HTTPS (ou http://localhost para teste)</label>
              <input id="cloud-endpoint" class="form-control mono" type="text" value="${escapeHtml(cloudCfg.endpoint || '')}" placeholder="Ex: https://<id>.r2.cloudflarestorage.com" />
            </div>
            <div class="grid-2">
              <div class="form-group">
                <label class="form-label" for="cloud-bucket">Bucket (S3) / Pasta</label>
                <input id="cloud-bucket" class="form-control mono" type="text" value="${escapeHtml(cloudCfg.bucket || '')}" placeholder="cti-pro-backups" />
              </div>
              <div class="form-group">
                <label class="form-label" for="cloud-prefix">Subpasta (Prefixo)</label>
                <input id="cloud-prefix" class="form-control mono" type="text" value="${escapeHtml(cloudCfg.prefix || 'cti-backups')}" />
              </div>
            </div>
            <div class="grid-2">
              <div class="form-group">
                <label class="form-label" for="cloud-user">Access Key ID / Usuário WebDAV</label>
                <input id="cloud-user" class="form-control mono" type="text" value="${escapeHtml(cloudCfg.access_key_or_user || '')}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="cloud-secret">Secret Key / Senha WebDAV</label>
                <input id="cloud-secret" class="form-control" type="password" placeholder="${cloudCfg.has_secret ? 'Salva e selada (vazio mantém)' : 'Informe a chave/senha'}" />
              </div>
            </div>
            <div class="list-card-top">
              <span>Enviar também backups automáticos leves</span>
              <label class="switch"><input type="checkbox" id="cloud-up-auto" ${cloudCfg.auto_upload_automaticos ? 'checked' : ''} /><span class="switch-track"></span></label>
            </div>
            <div class="module-actions">
              <button type="button" class="btn" id="btn-cloud-test">Testar Conexão</button>
              <button type="submit" class="btn btn-accent">Salvar Nuvem</button>
            </div>
          </form>
        </div>
      </section>

      <section class="card card-pad" style="margin-bottom:16px;">
        <div class="list-card-top" style="flex-wrap:wrap; gap:12px;">
          <div>
            <h2 class="modal-title">Restaurar de Arquivo Externo (.ctibkp)</h2>
            <p class="form-hint">Aceita backup rápido (só banco) ou completo (banco + fotos). Cria backup preventivo antes.</p>
          </div>
          <div class="module-actions">
            <input id="vault-restore-file" class="form-control" style="max-width:280px;" type="file" accept=".ctibkp" />
            <button type="button" class="btn btn-danger" id="btn-vault-restore-upload">
              <span class="icon">${icon('upload')}</span><span>Validar e Restaurar</span>
            </button>
          </div>
        </div>
      </section>

      <section class="card card-pad">
        <h2 class="modal-title" style="margin-bottom:10px;">Snapshots no Cofre (${backups.length})</h2>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Arquivo</th><th>Pasta</th><th>Tipo</th><th>Modo</th><th>Tamanho</th><th>Data/Hora</th><th>Ações</th></tr></thead>
            <tbody>
              ${backups.map((b) => `
                <tr>
                  <td class="mono"><strong>${escapeHtml(b.file_name)}</strong></td>
                  <td><span class="badge ${b.folder === 'manuais' ? 'badge-accent' : ''}">${escapeHtml(b.folder || 'raiz')}</span></td>
                  <td><span class="badge">${escapeHtml(KIND_LABELS[b.kind] || b.kind)}</span></td>
                  <td><span class="badge ${b.key_mode === 'USER' ? 'badge-accent' : ''}">${escapeHtml(KEY_MODE_LABELS[b.key_mode] || b.key_mode)}</span></td>
                  <td class="mono">${formatBytes(b.size_bytes)}</td>
                  <td class="mono">${escapeHtml(formatLocalDateTime(b.mtime_iso))}</td>
                  <td>
                    <div class="module-actions">
                      <a class="btn btn-sm" href="/api/vault/download/${encodeURIComponent(b.file_name)}">Baixar</a>
                      ${(b.kind === 'SQLITE_FULL' || b.kind === 'FULL_WITH_MEDIA') ? `<button type="button" class="btn btn-sm btn-danger" data-restore-file="${escapeHtml(b.file_name)}" data-key-mode="${escapeHtml(b.key_mode)}">Restaurar</button>` : ''}
                    </div>
                  </td>
                </tr>
              `).join('') || '<tr><td colspan="7" class="form-hint">Nenhum snapshot gerado ainda.</td></tr>'}
            </tbody>
          </table>
        </div>
        <div class="list-cards-mobile">
          ${backups.map((b) => `
            <article class="card list-card">
              <div class="list-card-top">
                <strong class="mono">${escapeHtml(b.file_name)}</strong>
                <span class="badge">${escapeHtml(b.folder || 'raiz')}</span>
              </div>
              <p class="form-hint mono">${formatBytes(b.size_bytes)} - ${escapeHtml(KIND_LABELS[b.kind] || b.kind)} - ${escapeHtml(formatLocalDateTime(b.mtime_iso))}</p>
              <div class="list-card-actions">
                <a class="btn btn-sm" href="/api/vault/download/${encodeURIComponent(b.file_name)}">Baixar</a>
                ${(b.kind === 'SQLITE_FULL' || b.kind === 'FULL_WITH_MEDIA') ? `<button type="button" class="btn btn-sm btn-danger" data-restore-file="${escapeHtml(b.file_name)}" data-key-mode="${escapeHtml(b.key_mode)}">Restaurar</button>` : ''}
              </div>
            </article>
          `).join('') || '<div class="empty-state"><strong>Nenhum snapshot no cofre</strong><span>Gere um Backup Rápido ou Completo acima.</span></div>'}
        </div>
      </section>
    `;
  }

  function bindVaultEvents(container, cfg, _cloudCfg, Toast, ActionDialog, rerender) {
    const runComplete = async (ev) => {
      const btn = ev?.currentTarget;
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
    };
    container.querySelector('#btn-vault-complete')?.addEventListener('click', runComplete);
    container.querySelector('#btn-vault-complete-banner')?.addEventListener('click', runComplete);

    const lightBtn = container.querySelector('#btn-vault-lightning');
    lightBtn.addEventListener('click', async () => {
      const password = await askVaultPasswordIfNeeded(cfg.key_mode, 'Senha para Cifrar Snapshot');
      if (password === null) return;
      await withBtnLock(lightBtn, async () => {
        try {
          const res = await global.CTI_API.post('/api/vault/backup/lightning', { password, tag: 'manual' });
          const mirrorMsg = res.mirror?.mirrored ? ' e espelhado!' : '.';
          Toast.show(`Backup ${res.file_name} criado${mirrorMsg}`, 'ok');
          rerender();
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });
    });

    const mediaBtn = container.querySelector('#btn-vault-media');
    mediaBtn.addEventListener('click', async () => {
      const password = await askVaultPasswordIfNeeded(cfg.key_mode, 'Senha para Backup de Mídia');
      if (password === null) return;
      await withBtnLock(mediaBtn, async () => {
        try {
          const res = await global.CTI_API.post('/api/vault/backup/media', { password });
          Toast.show(res.skipped ? res.message : `${res.changed_count} foto(s) protegidas em ${res.file_name}.`, res.skipped ? 'info' : 'ok');
          rerender();
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });
    });

    const recBtn = container.querySelector('#btn-vault-recycle');
    recBtn.addEventListener('click', () => withBtnLock(recBtn, async () => {
      try {
        const dry = await global.CTI_API.post('/api/vault/media/recycle', { dry_run: true });
        if (!dry.count) return Toast.show('Nenhuma foto antiga elegível para reciclagem.', 'info');
        const ok = await ActionDialog.confirm({
          title: 'Confirmar Reciclagem de Fotos',
          message: `Foram encontradas ${dry.count} foto(s) (${formatBytes(dry.bytes_freed)}) de OS entregues há mais de ${dry.cutoff_days} dias. Liberar espaço?`,
          confirmLabel: 'Liberar Espaço'
        });
        if (!ok) return;
        const done = await global.CTI_API.post('/api/vault/media/recycle', { dry_run: false });
        Toast.show(`${done.removed_count} foto(s) recicladas (${formatBytes(done.bytes_freed)}).`, 'ok');
        rerender();
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    }));

    const vaultForm = container.querySelector('#form-vault-cfg');
    vaultForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const submitBtn = vaultForm.querySelector('button[type="submit"]');
      const payload = {
        mirror_dir: container.querySelector('#vault-mirror-dir').value.trim(),
        auto_backup_interval_hours: Number(container.querySelector('#vault-auto-hours').value),
        weekly_full_reminder_days: Number(container.querySelector('#vault-weekly-days').value),
        retention_count: Number(container.querySelector('#vault-retention').value),
        recycle_months: Number(container.querySelector('#vault-recycle-months').value),
        auto_backup_on_cash_close: container.querySelector('#vault-auto-close').checked
      };
      const pwd = container.querySelector('#vault-master-pwd').value.trim();
      if (pwd) payload.master_password = pwd;
      await withBtnLock(submitBtn, async () => {
        try {
          await global.CTI_API.put('/api/vault/config', payload);
          Toast.show('Regras do Cofre salvas.', 'ok');
          rerender();
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });
    });

    const readCloudForm = () => ({
      provider: container.querySelector('#cloud-provider').value,
      endpoint: container.querySelector('#cloud-endpoint').value.trim(),
      bucket: container.querySelector('#cloud-bucket').value.trim(),
      prefix: container.querySelector('#cloud-prefix').value.trim(),
      access_key_or_user: container.querySelector('#cloud-user').value.trim(),
      secret: container.querySelector('#cloud-secret').value.trim(),
      auto_upload_automaticos: container.querySelector('#cloud-up-auto').checked
    });

    const cloudTestBtn = container.querySelector('#btn-cloud-test');
    cloudTestBtn.addEventListener('click', () => withBtnLock(cloudTestBtn, async () => {
      try {
        const res = await global.CTI_API.post('/api/vault/cloud/test', readCloudForm());
        Toast.show(res.message, res.connected ? 'ok' : 'danger');
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    }));

    const cloudForm = container.querySelector('#form-cloud-cfg');
    cloudForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      await withBtnLock(cloudForm.querySelector('button[type="submit"]'), async () => {
        try {
          await global.CTI_API.put('/api/vault/cloud', readCloudForm());
          Toast.show('Configuração de nuvem direta salva.', 'ok');
          rerender();
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });
    });

    const upRestoreBtn = container.querySelector('#btn-vault-restore-upload');
    upRestoreBtn.addEventListener('click', async () => {
      const file = container.querySelector('#vault-restore-file').files?.[0];
      if (!file) return Toast.show('Selecione um arquivo .ctibkp primeiro.', 'warn');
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
      await withBtnLock(upRestoreBtn, async () => {
        try {
          const b64 = await readFileAsBase64(file);
          const res = await global.CTI_API.post('/api/vault/restore', { archive_base64: b64, password });
          Toast.show(`Restaurado com sucesso (pre-restore: ${res.pre_restore_backup}).`, 'ok');
          rerender();
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });
    });

    for (const btn of container.querySelectorAll('[data-restore-file]')) {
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
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });
      });
    }
  }

  global.CTI_VIEW_GESTAO_VAULT = { renderCofreView };
})(window);
