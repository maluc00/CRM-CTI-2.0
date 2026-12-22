(function attachQueueAccordion(global) {
  'use strict';

  const SHORT_BADGE = {
    URGENTE: { label: 'URG', cls: 'badge-danger' },
    GARANTIA: { label: 'GAR', cls: 'badge-warn' },
    PRONTO_SEM_AVISO: { label: 'S/ AVISO', cls: 'badge-accent' },
    AGUARDANDO_RETIRADA: { label: 'PRONTO', cls: 'badge-ok' },
    AGUARDANDO_PECA: { label: 'PEÇA', cls: 'badge-warn' },
    EM_ANDAMENTO: { label: 'OFICINA', cls: '' }
  };

  const STATUS_LABELS = {
    FILA: 'Na Fila',
    BANCADA: 'Em Produção',
    AGUARDANDO_PECA: 'Aguardando Peça',
    PRONTO: 'Pronto'
  };

  function formatOpenAge(dias) {
    const d = Math.max(0, Number(dias || 0));
    if (d === 0) return 'Aberta hoje';
    if (d === 1) return 'Aberta há 1 dia';
    return `Aberta há ${d} dias`;
  }

  function renderCompactBadge(os) {
    if (os.oculta_hoje) return '<span class="badge" title="Ocultada hoje da fila">Oculta</span>';
    if (os.motivo_atencao === 'EM_ANDAMENTO') {
      const st = STATUS_LABELS[os.status] || os.status;
      return `<span class="badge">${st === 'Na Fila' ? 'FILA' : 'BANCADA'}</span>`;
    }
    const meta = SHORT_BADGE[os.motivo_atencao] || SHORT_BADGE.EM_ANDAMENTO;
    const extraPronto = os.status === 'PRONTO' && (os.motivo_atencao === 'URGENTE' || os.motivo_atencao === 'GARANTIA')
      ? '<span class="badge badge-ok">PRONTO</span>'
      : '';
    return `<span class="badge ${meta.cls}">${meta.label}</span>${extraPronto}`;
  }

  function renderQueueRowsHtml(queue, opts = {}) {
    const { escapeHtml } = global.CTI_UI;
    const expandedIds = opts.expandedIds || new Set();
    const selectedId = opts.selectedId || null;
    const hasFilter = Boolean(opts.hasFilter);
    const fmtMoney = opts.formatMoney || ((v) => `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`);

    if (!Array.isArray(queue) || queue.length === 0) {
      return `
        <div class="empty-state">
          <span>${hasFilter ? 'Nenhuma OS na fila corresponde ao filtro digitado.' : 'Nenhuma OS pendente na fila de atenção neste momento.'}</span>
          ${hasFilter ? '<button type="button" class="btn btn-sm" id="dash-clear-filter">Limpar Filtro</button>' : ''}
        </div>
      `;
    }

    return `
      <div class="dash-queue-accordion" role="list">
        ${queue.map((os) => {
          const isExpanded = expandedIds.has(os.id);
          const isSelected = selectedId === os.id;
          const hasBalance = Number(os.saldo_devedor) > 0.009;
          const statusLabel = STATUS_LABELS[os.status] || os.status;
          const locPart = os.localizador_fisico ? `Loc: ${escapeHtml(os.localizador_fisico)}` : '';
          const metaLine = [escapeHtml(os.marca_modelo || ''), locPart, escapeHtml(statusLabel), formatOpenAge(os.dias_em_aberto)]
            .filter(Boolean)
            .join(' | ');
          return `
            <div class="dash-acc-row ${isExpanded ? 'is-expanded' : ''} ${isSelected ? 'is-selected' : ''} ${os.oculta_hoje ? 'is-hidden-today' : ''}" data-queue-row="${os.id}" role="listitem">
              <div class="dash-acc-summary-wrap">
                <button type="button" class="dash-acc-summary" data-dash-toggle-row="${os.id}" aria-expanded="${isExpanded ? 'true' : 'false'}">
                  <span class="dash-acc-left">
                    <span class="dash-acc-chevron" aria-hidden="true">${isExpanded ? '▾' : '▸'}</span>
                    <strong class="mono dash-acc-code">${escapeHtml(os.codigo_os)}</strong>
                    <span class="dash-acc-name">${escapeHtml(os.cliente_nome)}</span>
                    ${renderCompactBadge(os)}
                  </span>
                  <span class="dash-acc-right">
                    <span class="mono dash-acc-amount ${hasBalance ? 'dash-balance-due' : 'dash-paid-dot'}">
                      ${hasBalance ? `Falta ${fmtMoney(os.saldo_devedor)}` : 'Pago'}
                    </span>
                  </span>
                </button>
                ${os.status === 'PRONTO' ? `<button type="button" class="btn btn-sm btn-accent" data-dash-deliver="${os.id}" style="flex-shrink:0;">${hasBalance ? 'Quitar' : 'Entregar'}</button>` : ''}
              </div>
              ${isExpanded ? `
                <div class="dash-acc-detail">
                  <div class="dash-acc-meta">
                    <div><strong>Serviço(s):</strong> ${escapeHtml(os.servicos)}</div>
                    <div class="form-hint">${metaLine} | Total: <span class="mono">${fmtMoney(os.valor_total)}</span></div>
                  </div>
                  <div class="dash-acc-actions">
                    <button type="button" class="btn btn-sm" data-open-os="${os.id}">Abrir OS</button>
                    <button type="button" class="btn btn-sm" data-dash-print="${os.id}">Imprimir</button>
                    <button type="button" class="btn btn-sm" data-dash-wpp-img="${os.id}">Comprovante WPP</button>
                    ${os.status === 'PRONTO' && !os.ja_avisado_wpp ? (os.pode_avisar_wpp !== false
                      ? `<button type="button" class="btn btn-sm" data-dash-wpp="${os.id}">Avisar</button>`
                      : '<span class="badge" title="Telefone fixo ou cadastro sem WhatsApp">Sem WPP</span>') : ''}
                    ${os.status === 'PRONTO' ? `
                      <button type="button" class="btn btn-sm btn-accent" data-dash-deliver="${os.id}">${hasBalance ? 'Quitar e Entregar' : 'Entregar'}</button>
                    ` : ''}
                    ${os.oculta_hoje
                      ? `<button type="button" class="btn btn-sm" data-dash-unhide="${os.id}">Reexibir</button>`
                      : `<button type="button" class="btn btn-sm btn-ghost" data-dash-hide="${os.id}" title="Ocultar desta fila até amanhã ou até mudar de status">Ocultar hoje</button>`}
                  </div>
                </div>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  global.CTI_QUEUE_ACCORDION = {
    renderQueueRowsHtml,
    STATUS_LABELS
  };
})(window);
