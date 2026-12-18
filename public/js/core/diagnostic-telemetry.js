(function attachCtiTelemetry(global) {
  'use strict';

  const MAX_TRAIL = 30;
  const trail = [];
  let lastPostAt = 0;

  function recordAction(kind, detail) {
    trail.push({
      ts: new Date().toISOString(),
      kind: String(kind || 'acao').slice(0, 30),
      detail: String(detail || '').slice(0, 140)
    });
    if (trail.length > MAX_TRAIL) trail.shift();
  }

  function sendFrontendError(payload) {
    const now = Date.now();
    if (now - lastPostAt < 4000) return;
    if (!global.CTI_STATE?.state?.operator || !global.CTI_API) return;
    lastPostAt = now;
    global.CTI_API.post('/api/system/diagnostico/log', payload, { skipAuthHook: true }).catch(() => {});
  }

  function buildDiagnosticMarkdown(xray = null) {
    const state = global.CTI_STATE?.state || {};
    const lines = [
      '# Relatório de Diagnóstico - CTI Pro CRM',
      `- Gerado em: ${new Date().toLocaleString('pt-BR')}`,
      `- Rota atual: #${state.currentRoute || 'desconhecida'} | Modo: ${state.activeMode || 'BALCAO'}`,
      `- Viewport: ${global.innerWidth}x${global.innerHeight} | WS: ${state.wsConnected ? 'Conectado' : 'Offline'}`,
      ''
    ];

    if (xray) {
      lines.push('## Saúde do SQLite & Servidor');
      lines.push(`- Status: ${xray.status} (PRAGMA integrity_check: ${xray.integrity_check})`);
      lines.push(`- Schema: v${xray.schema_version} | Driver: ${xray.driver} | Tabelas: ${xray.table_count}`);
      lines.push(`- Banco: ${xray.storage?.db_bytes || 0} B | WAL: ${xray.storage?.wal_bytes || 0} B | Clientes WS: ${xray.connected_clients || 0}`);
      lines.push('');
      if (xray.counts) {
        lines.push('## Contagem por Tabela');
        for (const [tbl, cnt] of Object.entries(xray.counts)) {
          lines.push(`- ${tbl}: ${cnt}`);
        }
        lines.push('');
      }
      lines.push('## Caixa-Preta (Logs Recentes)');
      const logs = Array.isArray(xray.recent_logs) ? xray.recent_logs : [];
      if (logs.length === 0) {
        lines.push('- Nenhum evento de erro/aviso registrado.');
      } else {
        for (const l of logs.slice(0, 20)) {
          lines.push(`- [${l.criado_em}] ${l.nivel} (${l.origem}/${l.modulo}) ${l.codigo_erro || ''}: ${l.mensagem}`);
        }
      }
      lines.push('');
    }

    lines.push('## Trilha Recente do Operador (Últimas Ações)');
    if (trail.length === 0) {
      lines.push('- Nenhuma ação registrada nesta sessão.');
    } else {
      for (const item of trail.slice(-20)) {
        lines.push(`- ${item.ts} [${item.kind}] ${item.detail}`);
      }
    }
    return lines.join('\n');
  }

  function downloadMarkdownFile(content) {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const localDay = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    a.href = url;
    a.download = `cti-diagnostico-${localDay}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function openTelemetryModal() {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const state = global.CTI_STATE?.state || {};
    const canGestao = state.operator?.perfil === 'GESTAO' || Boolean(state.gestaoElevated);
    let xray = null;
    if (canGestao) {
      try {
        xray = await global.CTI_API.get('/api/system/diagnostico/raiox');
      } catch (_err) {
        xray = null;
      }
    }
    const md = buildDiagnosticMarkdown(xray);
    const logs = xray?.recent_logs || [];

    ModalManager.open({
      size: 'lg',
      title: 'Caixa-Preta & Telemetria (Ctrl+Shift+D)',
      subtitle: xray ? `SQLite ${xray.status} | Schema v${xray.schema_version}` : 'Trilha de sessão do navegador',
      bodyHtml: `
        <div class="auth-form">
          ${logs.length > 0 ? `
            <div class="card card-pad">
              <p class="eyebrow" style="margin-bottom:8px;">Últimos Eventos na Caixa-Preta (${logs.length})</p>
              <div class="table-wrap" style="max-height:180px; overflow-y:auto;">
                <table class="data-table">
                  <thead><tr><th>Data</th><th>Nível</th><th>Módulo</th><th>Mensagem</th></tr></thead>
                  <tbody>
                    ${logs.slice(0, 12).map((l) => `
                      <tr>
                        <td class="mono">${escapeHtml(global.CTI_FMT ? global.CTI_FMT.formatDateTimeBr(l.criado_em) : l.criado_em)}</td>
                        <td><span class="badge ${l.nivel === 'ERROR' || l.nivel === 'FATAL' ? 'badge-danger' : 'badge-warn'}">${escapeHtml(l.nivel)}</span></td>
                        <td>${escapeHtml(l.modulo)}</td>
                        <td>${escapeHtml(l.mensagem)}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          ` : ''}
          <div class="form-group">
            <label class="form-label" for="tel-md-preview">Relatório Pronto em Markdown</label>
            <textarea id="tel-md-preview" class="form-textarea mono" style="min-height:220px;" readonly>${escapeHtml(md)}</textarea>
          </div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn" id="tel-btn-dl">Baixar .md</button>
        <button type="button" class="btn btn-accent" id="tel-btn-copy">Copiar Markdown</button>
      `,
      onMount: (win) => {
        win.querySelector('#tel-btn-dl').addEventListener('click', () => downloadMarkdownFile(md));
        win.querySelector('#tel-btn-copy').addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(md);
            Toast.show('Relatório Markdown copiado.', 'ok');
          } catch (_err) {
            win.querySelector('#tel-md-preview').select();
            Toast.show('Selecione e copie o texto acima.', 'info');
          }
        });
      }
    });
  }

  global.addEventListener('error', (ev) => {
    const msg = ev?.message || 'Erro JavaScript não tratado';
    recordAction('js_error', msg);
    sendFrontendError({
      origem: 'FRONTEND',
      nivel: 'ERROR',
      modulo: 'WINDOW',
      codigo_erro: 'JS_ERROR',
      mensagem: msg,
      stack_trace: ev?.error?.stack || `${ev?.filename || ''}:${ev?.lineno || 0}`
    });
  });

  global.addEventListener('unhandledrejection', (ev) => {
    const reason = ev?.reason?.message || String(ev?.reason || 'Promise rejeitada');
    recordAction('promise_err', reason);
    sendFrontendError({
      origem: 'FRONTEND',
      nivel: 'ERROR',
      modulo: 'PROMISE',
      codigo_erro: 'UNHANDLED_REJECTION',
      mensagem: reason,
      stack_trace: ev?.reason?.stack || ''
    });
  });

  global.CTI_TELEMETRY = {
    recordAction,
    buildDiagnosticMarkdown,
    openTelemetryModal
  };
})(window);
