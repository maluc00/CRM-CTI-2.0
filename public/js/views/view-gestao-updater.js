(function attachGestaoUpdaterView(global) {
  'use strict';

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

  function renderUpdaterTabHtml(updaterData, lastCheck, history, escapeHtml, icon) {
    const cfg = updaterData.config || {};
    const staged = updaterData.staged || null;
    return `
      <section class="kpi-grid" style="margin-bottom:16px;">
        <div class="card card-pad">
          <p class="eyebrow">Versão Instalada</p>
          <strong class="kpi-value mono">v${escapeHtml(updaterData.current_version || '1.0.0')}</strong>
          <span class="form-hint">Schema SQLite v${escapeHtml(updaterData.schema_version || '1.0.0')}</span>
        </div>
        <div class="card card-pad">
          <p class="eyebrow">Origem de Atualizações</p>
          <strong class="kpi-value">${cfg.source ? 'Configurada' : 'Manual / ZIP'}</strong>
          <span class="form-hint mono">${escapeHtml(cfg.source || 'GitHub Releases ou manifest.json')}</span>
        </div>
        <div class="card card-pad">
          <p class="eyebrow">Pacote em 2º Plano</p>
          <strong class="kpi-value">${staged && staged.ready ? `v${escapeHtml(staged.version)} Pronta` : (lastCheck && lastCheck.update_available ? 'Disponível' : 'Atualizado')}</strong>
          <span class="form-hint mono">${escapeHtml(lastCheck ? formatLocalDateTime(lastCheck.checked_at) : 'Nunca verificado')}</span>
        </div>
      </section>

      <section class="grid-2" style="margin-bottom:16px;">
        <div class="card card-pad">
          <h2 class="modal-title" style="margin-bottom:10px;">Atualização Online (GitHub / 2º Plano)</h2>
          <form id="form-updater-cfg" class="auth-form">
            <div class="form-group">
              <label class="form-label" for="updater-source">Repositório GitHub (usuario/repo) ou URL do manifest.json</label>
              <input id="updater-source" class="form-control mono" type="text" value="${escapeHtml(cfg.source || '')}" placeholder="Ex: maluc00/CRM-CTI-2.0" />
            </div>
            <div class="list-card-top">
              <div>
                <strong>Verificar e baixar em segundo plano</strong>
                <p class="form-hint">Baixa o pacote silenciosamente, mas só instala quando você decidir.</p>
              </div>
              <label class="switch">
                <input type="checkbox" id="updater-auto-check" ${cfg.auto_check_on_start !== false ? 'checked' : ''} />
                <span class="switch-track"></span>
              </label>
            </div>
            <div class="module-actions">
              <button type="submit" class="btn">Salvar Origem</button>
              <button type="button" class="btn btn-accent" id="btn-updater-check">
                <span class="icon">${icon('refresh')}</span><span>Verificar e Baixar em 2º Plano</span>
              </button>
            </div>
          </form>

          ${staged && staged.ready ? `
            <div class="card card-pad" style="margin-top:14px; border-color: var(--accent-color);">
              <div class="list-card-top">
                <strong>Atualização v${escapeHtml(staged.version)} pronta para instalar</strong>
                <span class="badge ${staged.apply_on_next_boot ? 'badge-ok' : 'badge-accent'}">${staged.apply_on_next_boot ? 'Agendada p/ próxima abertura' : 'Baixada em 2º plano'}</span>
              </div>
              <p class="form-hint" style="margin-top:6px;">${escapeHtml(staged.notes || 'Pacote validado por SHA-256. Escolha instalar agora, agendar para a próxima abertura ou decidir depois.')}</p>
              <div class="module-actions" style="margin-top:10px;">
                <button type="button" class="btn btn-accent" id="btn-updater-open-wizard">
                  <span class="icon">${icon('download')}</span><span>Escolher Quando e Como Atualizar</span>
                </button>
              </div>
            </div>
          ` : (lastCheck ? `
            <div class="card card-pad" style="margin-top:14px;">
              <div class="list-card-top">
                <strong>${lastCheck.update_available ? `Versão v${escapeHtml(lastCheck.latest_version)} disponível` : (lastCheck.ok ? 'Sistema na versão mais recente' : 'Verificação offline / indisponível')}</strong>
                <span class="badge ${lastCheck.update_available ? 'badge-accent' : (lastCheck.ok ? 'badge-ok' : 'badge-warn')}">${escapeHtml(lastCheck.latest_version || updaterData.current_version)}</span>
              </div>
              <p class="form-hint" style="margin-top:6px;">${escapeHtml(lastCheck.notes || lastCheck.error || 'Nenhuma nota adicional.')}</p>
              ${lastCheck.update_available && lastCheck.download_url ? `
                <div class="module-actions" style="margin-top:10px;">
                  <button type="button" class="btn btn-accent" id="btn-updater-open-wizard">
                    <span class="icon">${icon('download')}</span><span>Preparar Backup e Atualizar</span>
                  </button>
                </div>
              ` : ''}
            </div>
          ` : '')}
        </div>

        <div class="card card-pad">
          <h2 class="modal-title" style="margin-bottom:10px;">Atualização Offline por Pacote (.zip)</h2>
          <p class="form-hint" style="margin-bottom:10px;">
            Proteção de 4 passos: gera backup pre-update em .ctibkp, bloqueia path traversal, isola totalmente a pasta data/ e bancos SQLite, e executa migrações pendentes.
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
        <h2 class="modal-title" style="margin-bottom:10px;">Histórico de Atualizações (${history.length})</h2>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Data/Hora</th><th>Versão</th><th>Arquivos</th><th>Backup Pre-Update</th><th>Operador</th></tr></thead>
            <tbody>
              ${history.map((h) => `
                <tr>
                  <td class="mono">${escapeHtml(formatLocalDateTime(h.applied_at))}</td>
                  <td><span class="badge badge-ok">v${escapeHtml(h.version)}</span></td>
                  <td class="mono">${Number(h.applied_count || 0)} atualizados (${Number(h.blocked_count || 0)} protegidos)</td>
                  <td class="mono">${escapeHtml(h.pre_update_backup || '-')}</td>
                  <td>${escapeHtml(h.operador || 'SISTEMA')}</td>
                </tr>
              `).join('') || '<tr><td colspan="5" class="form-hint">Nenhuma atualização aplicada neste ambiente ainda.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function openUpdateWizardModal({ updaterData, weeklyReminder, keyMode = 'AUTO', askVaultPassword, onCompleted }) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const staged = updaterData?.staged || null;
    const lastCheck = updaterData?.last_check || null;
    const targetVer = staged?.version || lastCheck?.latest_version || '';
    let backupDoneInfo = null;
    let appliedDone = false;
    let scheduledBoot = Boolean(staged && staged.apply_on_next_boot);

    const lastDaysText = weeklyReminder?.last_complete_at
      ? `Último backup completo: há ${weeklyReminder.days_since_last} dia(s)`
      : 'Nenhum backup completo (banco + fotos) registrado ainda.';

    ModalManager.open({
      size: 'md',
      title: `Assistente de Atualização v${targetVer}`,
      subtitle: 'Você escolhe se quer instalar agora, agendar para a próxima abertura ou decidir depois.',
      bodyHtml: `<div id="upd-wizard-mount"></div>`,
      footerHtml: `<button type="button" class="btn" data-wiz-close>Decidir Depois</button>`,
      onMount: (win, ctrl) => {
        const mount = win.querySelector('#upd-wizard-mount');

        function render() {
          mount.innerHTML = `
            <div class="auth-form">
              <div class="card card-pad" style="border-color: ${backupDoneInfo ? 'var(--status-ok)' : 'var(--status-warn)'};">
                <div class="list-card-top">
                  <strong>Passo 1 (Recomendado): Backup Completo (Banco + Fotos)</strong>
                  <span class="badge ${backupDoneInfo ? 'badge-ok' : 'badge-warn'}">${backupDoneInfo ? 'Concluído agora' : 'Recomendado'}</span>
                </div>
                <p class="form-hint" style="margin-top:6px;">${escapeHtml(backupDoneInfo ? `Salvo em manuais/${backupDoneInfo.file_name}` : lastDaysText)}</p>
                <div class="module-actions" style="margin-top:10px;">
                  <button type="button" class="btn ${backupDoneInfo ? '' : 'btn-accent'}" id="wiz-btn-backup">
                    ${backupDoneInfo ? 'Gerar Outro Backup Completo' : '1. Fazer Backup Completo Agora'}
                  </button>
                </div>
              </div>

              <div class="card card-pad">
                <div class="list-card-top">
                  <strong>Passo 2: Aplicar Atualização v${escapeHtml(targetVer)}</strong>
                  <span class="badge ${scheduledBoot ? 'badge-ok' : 'badge-accent'}">${scheduledBoot ? 'Agendada p/ próxima abertura' : (staged && staged.ready ? 'Já baixado' : 'Download online')}</span>
                </div>
                <p class="form-hint" style="margin-top:6px;">
                  ${escapeHtml((staged?.notes || lastCheck?.notes || 'A pasta data/ permanece isolada e um backup pre-update automático também será criado.'))}
                </p>
                <div class="module-actions" style="margin-top:10px;">
                  ${!appliedDone ? `
                    <button type="button" class="btn btn-accent" id="wiz-btn-apply">2. Instalar Agora</button>
                    <button type="button" class="btn" id="wiz-btn-schedule">${scheduledBoot ? 'Cancelar Agendamento' : 'Instalar na Próxima Abertura'}</button>
                  ` : `
                    <button type="button" class="btn btn-accent" id="wiz-btn-restart">Reiniciar Servidor Agora</button>
                  `}
                </div>
              </div>
            </div>
          `;

          mount.querySelector('#wiz-btn-backup').addEventListener('click', async () => {
            let password = '';
            if (keyMode === 'USER' && typeof askVaultPassword === 'function') {
              password = await askVaultPassword('USER', 'Senha do Cofre para Backup Completo');
              if (password === null) return;
            }
            const btn = mount.querySelector('#wiz-btn-backup');
            btn.disabled = true;
            try {
              const res = await global.CTI_API.post('/api/vault/backup/complete', { password });
              backupDoneInfo = res;
              Toast.show(`Backup completo ${res.file_name} criado.`, 'ok');
              render();
            } catch (err) {
              Toast.show(err.message, 'danger');
              btn.disabled = false;
            }
          });

          mount.querySelector('#wiz-btn-apply')?.addEventListener('click', async () => {
            const btn = mount.querySelector('#wiz-btn-apply');
            btn.disabled = true;
            try {
              const payload = (staged && staged.ready)
                ? { use_staged: true, target_version: targetVer }
                : { download_url: lastCheck?.download_url, expected_sha256: lastCheck?.sha256 || '', target_version: targetVer };
              const res = await global.CTI_API.post('/api/updater/apply', payload);
              appliedDone = true;
              Toast.show(`Atualização v${res.version} aplicada (${res.applied_count} arquivos). Reinicie o servidor.`, 'ok');
              render();
              if (onCompleted) onCompleted(res);
            } catch (err) {
              Toast.show(err.message, 'danger');
              btn.disabled = false;
            }
          });

          const schBtn = mount.querySelector('#wiz-btn-schedule');
          schBtn?.addEventListener('click', () => withBtnLock(schBtn, async () => {
            try {
              const nextFlag = !scheduledBoot;
              const res = await global.CTI_API.post('/api/updater/schedule', { apply_on_next_boot: nextFlag });
              scheduledBoot = Boolean(res?.staged?.apply_on_next_boot);
              if (staged) staged.apply_on_next_boot = scheduledBoot;
              Toast.show(
                scheduledBoot
                  ? `Atualização v${targetVer} agendada para a próxima abertura do sistema.`
                  : 'Agendamento de atualização cancelado.',
                scheduledBoot ? 'ok' : 'info'
              );
              render();
              if (onCompleted) onCompleted(res);
            } catch (err) {
              Toast.show(err.message, 'danger');
            }
          }));

          const rstBtn = mount.querySelector('#wiz-btn-restart');
          rstBtn?.addEventListener('click', () => withBtnLock(rstBtn, async () => {
            try {
              await global.CTI_API.post('/api/updater/restart', {});
              Toast.show('Reinício solicitado. Recarregue a página em 3 segundos.', 'info');
              ctrl.close();
            } catch (err) {
              Toast.show(err.message, 'danger');
            }
          }));
        }

        win.querySelector('[data-wiz-close]').addEventListener('click', () => ctrl.close());
        render();
      }
    });
  }

  function bindUpdaterEvents(container, { updaterData, weeklyReminder, keyMode, askVaultPassword, Toast, ActionDialog, rerender }) {
    const updForm = container.querySelector('#form-updater-cfg');
    updForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      await withBtnLock(updForm.querySelector('button[type="submit"]'), async () => {
        try {
          await global.CTI_API.put('/api/updater/config', {
            source: container.querySelector('#updater-source').value.trim(),
            auto_check_on_start: container.querySelector('#updater-auto-check').checked
          });
          Toast.show('Configurações de atualização salvas.', 'ok');
          rerender();
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });
    });

    const checkBtn = container.querySelector('#btn-updater-check');
    checkBtn.addEventListener('click', () => withBtnLock(checkBtn, async () => {
      try {
        const source = container.querySelector('#updater-source').value.trim();
        await global.CTI_API.put('/api/updater/config', {
          source,
          auto_check_on_start: container.querySelector('#updater-auto-check').checked
        });
        const res = await global.CTI_API.post('/api/updater/check', { source, stage: true });
        Toast.show(
          res.update_available
            ? (res.staged?.ready ? `Versão v${res.latest_version} baixada em 2º plano e pronta.` : `Nova versão v${res.latest_version} encontrada.`)
            : (res.error || 'Sistema atualizado.'),
          res.update_available ? 'ok' : (res.ok ? 'info' : 'warn')
        );
        rerender();
      } catch (err) {
        Toast.show(err.message, 'danger');
      }
    }));

    container.querySelector('#btn-updater-open-wizard')?.addEventListener('click', () => {
      openUpdateWizardModal({
        updaterData,
        weeklyReminder,
        keyMode,
        askVaultPassword,
        onCompleted: rerender
      });
    });

    const zipBtn = container.querySelector('#btn-updater-apply-zip');
    zipBtn.addEventListener('click', async () => {
      const input = container.querySelector('#updater-zip-file');
      const file = input.files && input.files[0];
      if (!file) {
        Toast.show('Selecione um pacote .zip primeiro.', 'warn');
        return;
      }
      const ok = await ActionDialog.confirm({
        title: 'Aplicar Pacote ZIP',
        message: `Aplicar ${file.name}? Recomendamos ter feito o Backup Completo antes. Um backup pre-update será gerado e data/ será isolada.`,
        confirmLabel: 'Aplicar ZIP'
      });
      if (!ok) return;
      await withBtnLock(zipBtn, async () => {
        try {
          const b64 = await readFileAsBase64(file);
          const res = await global.CTI_API.post('/api/updater/apply', { zip_base64: b64, file_name: file.name });
          Toast.show(`${res.applied_count} arquivos aplicados (backup ${res.pre_update_backup}).`, 'ok');
          rerender();
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });
    });

    const restartBtn = container.querySelector('#btn-updater-restart');
    restartBtn.addEventListener('click', async () => {
      const ok = await ActionDialog.confirm({
        title: 'Reiniciar Servidor',
        message: 'Se o servidor foi iniciado pelo iniciar.bat, ele reiniciará automaticamente em alguns segundos (código 75). Deseja reiniciar agora?',
        confirmLabel: 'Reiniciar Agora'
      });
      if (!ok) return;
      await withBtnLock(restartBtn, async () => {
        try {
          await global.CTI_API.post('/api/updater/restart', {});
          Toast.show('Reinício solicitado. Recarregue a página em 3 segundos.', 'info');
        } catch (err) {
          Toast.show(err.message, 'danger');
        }
      });
    });
  }

  global.CTI_VIEW_GESTAO_UPDATER = {
    renderUpdaterTabHtml,
    bindUpdaterEvents,
    openUpdateWizardModal
  };
})(window);
