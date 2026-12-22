(function attachGestaoBackupAdvView(global) {
  'use strict';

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

  function renderVaultAdvancedHtml(cfg, backups, folders, weekly, cloudCfg, mediaStats, escapeHtml, icon) {
    const cloudLabel = cloudCfg.provider === 'S3'
      ? `S3/R2 (${cloudCfg.bucket || 'sem bucket'})`
      : (cloudCfg.provider === 'WEBDAV' ? 'WebDAV Direto' : (cfg.mirror_dir ? 'Pasta Espelho' : 'Não definido'));

    return `
      <div class="settings-adv-stack">
        <section class="kpi-grid">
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

        <section class="card card-pad">
          <div class="list-card-top" style="flex-wrap:wrap; gap:10px;">
            <div>
              <h3 class="modal-title" style="font-size:15px;">Ações Técnicas do Cofre</h3>
              <p class="form-hint">Gere backup leve apenas do banco, mídia incremental ou libere fotos antigas.</p>
            </div>
            <div class="module-actions" style="flex-wrap:wrap;">
              <button type="button" class="btn btn-sm" id="btn-vault-lightning">
                <span class="icon">${icon('bolt')}</span><span>Backup Rápido (Só Banco)</span>
              </button>
              <button type="button" class="btn btn-sm" id="btn-vault-media">
                <span class="icon">${icon('cloud')}</span><span>Mídia Incremental</span>
              </button>
              <button type="button" class="btn btn-sm" id="btn-vault-recycle">
                <span class="icon">${icon('refresh')}</span><span>Reciclar Antigas</span>
              </button>
            </div>
          </div>
        </section>

        <section class="grid-2">
          <div class="card card-pad">
            <h3 class="modal-title" style="font-size:15px; margin-bottom:10px;">Regras Locais, Pasta Espelho & Senha Mestra</h3>
            <form id="form-vault-cfg" class="auth-form">
              <div class="form-group">
                <label class="form-label" for="vault-mirror-dir">Pasta Espelho (Google Drive / OneDrive / Pendrive)</label>
                <input id="vault-mirror-dir" class="form-control mono" type="text" value="${escapeHtml(cfg.mirror_dir || '')}" placeholder="Ex: C:\\Users\\...\\Google Drive\\CTI_Backups" />
              </div>
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label" for="vault-auto-hours">Backup automático (horas, 0=off)</label>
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
                <label class="form-label" for="vault-master-pwd">Nova Senha Mestra AES-256 (mín. 6 chars)</label>
                <input id="vault-master-pwd" class="form-control" type="password" placeholder="${cfg.has_master_password ? 'Já configurada (deixe vazio para manter)' : 'Modo AUTO ativo (chave selada)'}" />
              </div>
              <div class="module-actions">
                <button type="submit" class="btn btn-accent btn-sm">Salvar Regras do Cofre</button>
                ${cfg.has_master_password ? '<button type="button" class="btn btn-sm" id="btn-vault-clear-pwd">Voltar para AUTO</button>' : ''}
              </div>
            </form>
          </div>

          <div class="card card-pad">
            <h3 class="modal-title" style="font-size:15px; margin-bottom:10px;">Nuvem Direta (S3/R2 ou WebDAV)</h3>
            <form id="form-cloud-cfg" class="auth-form">
              <div class="form-group">
                <label class="form-label" for="cloud-provider">Provedor de Nuvem Direta</label>
                <select id="cloud-provider" class="form-select">
                  <option value="NONE" ${cloudCfg.provider === 'NONE' ? 'selected' : ''}>Desativado (usar apenas Pasta Espelho)</option>
                  <option value="S3" ${cloudCfg.provider === 'S3' ? 'selected' : ''}>S3 Compatível (R2 / Backblaze / AWS / MinIO)</option>
                  <option value="WEBDAV" ${cloudCfg.provider === 'WEBDAV' ? 'selected' : ''}>WebDAV (Nextcloud / pCloud / OwnCloud)</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="cloud-endpoint">Endpoint HTTPS</label>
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
                  <label class="form-label" for="cloud-user">Access Key ID / Usuário</label>
                  <input id="cloud-user" class="form-control mono" type="text" value="${escapeHtml(cloudCfg.access_key_or_user || '')}" />
                </div>
                <div class="form-group">
                  <label class="form-label" for="cloud-secret">Secret Key / Senha</label>
                  <input id="cloud-secret" class="form-control" type="password" placeholder="${cloudCfg.has_secret ? 'Salva e selada (vazio mantém)' : 'Informe a chave/senha'}" />
                </div>
              </div>
              <div class="list-card-top">
                <span>Enviar também backups automáticos leves</span>
                <label class="switch"><input type="checkbox" id="cloud-up-auto" ${cloudCfg.auto_upload_automaticos ? 'checked' : ''} /><span class="switch-track"></span></label>
              </div>
              <div class="module-actions">
                <button type="button" class="btn btn-sm" id="btn-cloud-test">Testar Conexão</button>
                <button type="submit" class="btn btn-accent btn-sm">Salvar Nuvem</button>
              </div>
            </form>
          </div>
        </section>

        <section class="card card-pad">
          <h3 class="modal-title" style="font-size:15px; margin-bottom:10px;">Todos os Snapshots no Cofre (${backups.length})</h3>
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
        </section>
      </div>
    `;
  }

  function bindVaultAdvancedEvents(container, cfg, { withBtnLock, askVaultPassword, Toast, ActionDialog, rerender }) {
    const lightBtn = container.querySelector('#btn-vault-lightning');
    lightBtn?.addEventListener('click', async () => {
      const password = await askVaultPassword(cfg.key_mode, 'Senha para Cifrar Snapshot');
      if (password === null) return;
      await withBtnLock(lightBtn, async () => {
        try {
          const res = await global.CTI_API.post('/api/vault/backup/lightning', { password, tag: 'manual' });
          Toast.show(`Backup ${res.file_name} criado${res.mirror?.mirrored ? ' e espelhado!' : '.'}`, 'ok');
          rerender();
        } catch (err) { Toast.show(err.message, 'danger'); }
      });
    });

    const mediaBtn = container.querySelector('#btn-vault-media');
    mediaBtn?.addEventListener('click', async () => {
      const password = await askVaultPassword(cfg.key_mode, 'Senha para Backup de Mídia');
      if (password === null) return;
      await withBtnLock(mediaBtn, async () => {
        try {
          const res = await global.CTI_API.post('/api/vault/backup/media', { password });
          Toast.show(res.skipped ? res.message : `${res.changed_count} foto(s) protegidas em ${res.file_name}.`, res.skipped ? 'info' : 'ok');
          rerender();
        } catch (err) { Toast.show(err.message, 'danger'); }
      });
    });

    const recBtn = container.querySelector('#btn-vault-recycle');
    recBtn?.addEventListener('click', () => withBtnLock(recBtn, async () => {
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
      } catch (err) { Toast.show(err.message, 'danger'); }
    }));

    const vaultForm = container.querySelector('#form-vault-cfg');
    vaultForm?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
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
      await withBtnLock(vaultForm.querySelector('button[type="submit"]'), async () => {
        try {
          await global.CTI_API.put('/api/vault/config', payload);
          Toast.show('Regras do Cofre salvas.', 'ok');
          rerender();
        } catch (err) { Toast.show(err.message, 'danger'); }
      });
    });

    const clearPwdBtn = container.querySelector('#btn-vault-clear-pwd');
    clearPwdBtn?.addEventListener('click', async () => {
      const ok = await ActionDialog.confirm({
        title: 'Voltar para Criptografia AUTO?',
        message: 'Os próximos backups usarão a chave automática selada. Snapshots antigos ainda pedirão a senha usada na criação.',
        confirmLabel: 'Usar Modo AUTO'
      });
      if (!ok) return;
      await withBtnLock(clearPwdBtn, async () => {
        try {
          await global.CTI_API.put('/api/vault/config', { clear_master_password: true });
          Toast.show('Modo AUTO reativado.', 'ok');
          rerender();
        } catch (err) { Toast.show(err.message, 'danger'); }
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
    cloudTestBtn?.addEventListener('click', () => withBtnLock(cloudTestBtn, async () => {
      try {
        const res = await global.CTI_API.post('/api/vault/cloud/test', readCloudForm());
        Toast.show(res.message, res.connected ? 'ok' : 'danger');
      } catch (err) { Toast.show(err.message, 'danger'); }
    }));

    const cloudForm = container.querySelector('#form-cloud-cfg');
    cloudForm?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      await withBtnLock(cloudForm.querySelector('button[type="submit"]'), async () => {
        try {
          await global.CTI_API.put('/api/vault/cloud', readCloudForm());
          Toast.show('Configuração de nuvem direta salva.', 'ok');
          rerender();
        } catch (err) { Toast.show(err.message, 'danger'); }
      });
    });
  }

  global.CTI_VIEW_GESTAO_BACKUP_ADV = {
    KIND_LABELS,
    formatBytes,
    formatLocalDateTime,
    renderVaultAdvancedHtml,
    bindVaultAdvancedEvents
  };
})(window);
