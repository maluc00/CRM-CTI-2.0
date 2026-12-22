(function attachGestaoFinanceViews(global) {
  'use strict';

  let payablesFilter = 'PENDENTE';
  let payablesCategoryGroup = 'ALL';
  let costSubTab = 'contas';
  let commBase = 'BRUTO';

  function matchCategoryGroup(categoria, group) {
    if (group === 'ALL') return true;
    const cat = String(categoria || '').toUpperCase();
    if (group === 'FIXAS') return ['ALUGUEL_ESTRUTURA', 'CONTAS_CONSUMO', 'DESPESA_FIXA', 'IMPOSTOS', 'PROLABORE'].includes(cat);
    if (group === 'FORNECEDOR') return ['FORNECEDOR', 'REPOSICAO_ESTOQUE'].includes(cat);
    return !['ALUGUEL_ESTRUTURA', 'CONTAS_CONSUMO', 'DESPESA_FIXA', 'IMPOSTOS', 'PROLABORE', 'FORNECEDOR', 'REPOSICAO_ESTOQUE'].includes(cat);
  }

  const SEMAFORO_LABELS = {
    CONFORTAVEL: 'Confortável',
    APERTO: 'Aperto',
    RISCO: 'Risco'
  };

  const CATEGORY_LABELS = {
    ALUGUEL_ESTRUTURA: 'Aluguel & Estrutura',
    CONTAS_CONSUMO: 'Luz / Água / Internet',
    REPOSICAO_ESTOQUE: 'Reposição de Estoque',
    MANUTENCAO_EQUIP: 'Manutenção Equipamentos',
    DESPESA_FIXA: 'Despesa Fixa',
    FORNECEDOR: 'Fornecedor',
    IMPOSTOS: 'Impostos / MEI',
    PROLABORE: 'Pró-labore',
    OUTROS: 'Outros'
  };

  const PAYABLE_STATUS_LABELS = {
    PENDENTE: 'Pendente',
    PAGO: 'Pago',
    CANCELADO: 'Cancelado'
  };

  const MEIO_LABELS = {
    ESPECIE: 'Espécie',
    PIX: 'PIX'
  };

  function pMoney(v) {
    if (global.CTI_FMT) return global.CTI_FMT.parseMoney(v);
    const n = Number(String(v ?? '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }

  function formatMoney(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function formatDateBr(v) {
    return global.CTI_FMT ? global.CTI_FMT.formatDateBr(v) : String(v || '-');
  }

  function todayIso() {
    return new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }

  function openNewPayableModal(onDone) {
    const { ModalManager, Toast } = global.CTI_UI;
    ModalManager.open({
      size: 'sm',
      title: 'Nova Conta a Pagar',
      subtitle: 'Agenda de despesas fixas, aluguel, insumos e boletos',
      guardDirty: true,
      bodyHtml: `
        <form id="form-new-payable" class="auth-form">
          <div class="form-group">
            <label class="form-label" for="cp-desc">Descrição</label>
            <input id="cp-desc" class="form-control" type="text" placeholder="Ex: Aluguel da Oficina" data-autofocus required />
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cp-val">Valor (R$)</label>
              <input id="cp-val" class="form-control mono" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" autocomplete="off" required />
            </div>
            <div class="form-group">
              <label class="form-label" for="cp-venc">Vencimento</label>
              <input id="cp-venc" class="form-control mono" type="date" value="${todayIso()}" required />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="cp-cat">Categoria de Custo</label>
            <select id="cp-cat" class="form-select">
              ${Object.entries(CATEGORY_LABELS).map(([k, lbl]) => `<option value="${k}">${lbl}</option>`).join('')}
            </select>
          </div>
          <label class="list-card-top" style="cursor:pointer;">
            <span>Recorrente mensal (gera próximo mês ao pagar)</span>
            <input type="checkbox" id="cp-rec" />
          </label>
        </form>
      `,
      footerHtml: `<button type="button" class="btn" data-cp-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-cp-save>Cadastrar Conta</button>`,
      onMount: (win, ctrl) => {
        const btn = win.querySelector('[data-cp-save]');
        const submit = async () => {
          const descricao = win.querySelector('#cp-desc').value.trim();
          const valor = pMoney(win.querySelector('#cp-val').value);
          const vencimento = win.querySelector('#cp-venc').value;
          if (!descricao || valor <= 0 || !vencimento) {
            Toast.show('Informe descrição, valor maior que zero e vencimento.', 'warning');
            return;
          }
          const origLabel = btn.textContent;
          btn.disabled = true;
          btn.textContent = 'Salvando...';
          try {
            await global.CTI_API.post('/api/payables', {
              descricao,
              valor,
              data_vencimento: vencimento,
              categoria: win.querySelector('#cp-cat').value,
              recorrente_mensal: win.querySelector('#cp-rec').checked
            });
            ctrl.markClean();
            ctrl.close();
            Toast.show('Conta cadastrada.', 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
            btn.disabled = false;
            btn.textContent = origLabel;
          }
        };
        win.querySelector('[data-cp-cancel]').addEventListener('click', () => ModalManager.closeTop());
        btn.addEventListener('click', submit);
        win.querySelector('#form-new-payable').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      }
    });
  }

  function openPayAccountModal(conta, onDone) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    ModalManager.open({
      size: 'sm',
      title: `Pagar Conta #${conta.id}`,
      subtitle: `${conta.descricao} - ${formatMoney(conta.valor)}`,
      bodyHtml: `
        <div class="auth-form">
          <div class="form-group">
            <label class="form-label" for="pay-cp-meio">Saiu de qual conta / meio?</label>
            <select id="pay-cp-meio" class="form-select">
              <option value="PIX">PIX / Banco</option>
              <option value="ESPECIE">Dinheiro (Gaveta do Caixa)</option>
              <option value="CARTAO_DEBITO">Cartão Débito</option>
              <option value="CARTAO_CREDITO">Cartão Crédito</option>
            </select>
          </div>
          ${conta.recorrente_mensal ? '<p class="form-hint">Como é recorrente, o próximo vencimento será criado automaticamente.</p>' : ''}
        </div>
      `,
      footerHtml: `<button type="button" class="btn" data-pcp-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-pcp-go>Confirmar Pagamento</button>`,
      onMount: (win, ctrl) => {
        const goBtn = win.querySelector('[data-pcp-go]');
        win.querySelector('[data-pcp-cancel]').addEventListener('click', () => ctrl.close());
        goBtn.addEventListener('click', async () => {
          const origLabel = goBtn.textContent;
          goBtn.disabled = true;
          goBtn.textContent = 'Processando...';
          try {
            await global.CTI_API.post(`/api/payables/${conta.id}/pay`, {
              meio_pagamento: win.querySelector('#pay-cp-meio').value
            });
            ctrl.close();
            Toast.show(`Conta ${escapeHtml(conta.descricao)} quitada.`, 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
            goBtn.disabled = false;
            goBtn.textContent = origLabel;
          }
        });
      }
    });
  }

  async function renderContasPagar(container) {
    const { icon } = global.CTI_ICONS;
    const { escapeHtml, ActionDialog, Toast } = global.CTI_UI;
    const reload = () => renderContasPagar(container);
    const subTabsHtml = `
      <div class="module-toolbar">
        <div class="module-tabs" style="border-bottom:none; padding-bottom:0;">
          <button type="button" class="module-tab-btn ${costSubTab === 'contas' ? 'active' : ''}" data-cost-tab="contas">O Que Pagar</button>
          <button type="button" class="module-tab-btn ${costSubTab === 'fechamento' ? 'active' : ''}" data-cost-tab="fechamento">Extrato do Mês</button>
          <button type="button" class="module-tab-btn ${costSubTab === 'reposicao' ? 'active' : ''}" data-cost-tab="reposicao" title="Reposição de estoque e manutenção preventiva">Oficina (Mais)</button>
        </div>
        ${costSubTab === 'contas' ? `<button type="button" class="btn btn-accent" id="btn-new-payable"><span class="icon">${icon('plus')}</span><span>Nova Conta</span></button>` : ''}
      </div>
    `;

    if (costSubTab !== 'contas' && global.CTI_VIEW_GESTAO_CLOSING) {
      container.innerHTML = `${subTabsHtml}<div id="costs-sub-mount"></div>`;
      for (const tBtn of container.querySelectorAll('[data-cost-tab]')) {
        tBtn.addEventListener('click', () => { costSubTab = tBtn.getAttribute('data-cost-tab'); reload(); });
      }
      const subMount = container.querySelector('#costs-sub-mount');
      if (costSubTab === 'reposicao') return global.CTI_VIEW_GESTAO_CLOSING.renderRestockAndEquipmentTab(subMount, reload);
      return global.CTI_VIEW_GESTAO_CLOSING.renderMonthlyClosingTab(subMount, CATEGORY_LABELS, reload);
    }

    container.innerHTML = global.CTI_UI.renderViewSkeleton('Carregando Custos, Liquidez 15d e Fechamento...');

    try {
      const res = await global.CTI_API.get(`/api/payables?status=${encodeURIComponent(payablesFilter)}`);
      const allContas = res.contas || [];
      const contas = allContas.filter((c) => matchCategoryGroup(c.categoria, payablesCategoryGroup));
      const proj = res.projecao || {};
      const semClass = proj.semaforo === 'RISCO' ? 'is-risco' : (proj.semaforo === 'APERTO' ? 'is-aperto' : 'is-confortavel');

      container.innerHTML = `
        ${subTabsHtml}
        <section class="semaphore-banner ${semClass}">
          <div>
            <span class="eyebrow">Previsão dos próximos 15 dias</span>
            <h2 class="modal-title">${escapeHtml(SEMAFORO_LABELS[proj.semaforo] || 'Confortável')} · Saldo projetado: <span class="mono">${formatMoney(proj.saldo_projetado)}</span></h2>
            <p class="form-hint">Hoje no caixa: ${formatMoney(proj.caixa_liquido_atual)} · A receber OS: ${formatMoney(proj.a_receber_os)} · Contas 15d: ${formatMoney(proj.contas_15d)}</p>
          </div>
          ${proj.vencidas_count > 0 ? `<span class="badge badge-danger mono">${proj.vencidas_count} vencida(s)</span>` : '<span class="badge badge-ok">Sem atrasos</span>'}
        </section>

        <div class="list-card-top" style="flex-wrap:wrap; gap:8px;">
          <div class="module-tabs" style="margin:0;">
            ${[
              ['VENCIDAS', 'Vencidas'],
              ['PENDENTE', 'Próximas (Em aberto)'],
              ['PAGO', 'Pagas'],
              ['ALL', 'Todas']
            ].map(([k, lbl]) => `
              <button type="button" class="module-tab-btn ${payablesFilter === k ? 'active' : ''}" data-cp-filter="${k}">${lbl}</button>
            `).join('')}
          </div>
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            ${[['ALL', 'Todas'], ['FIXAS', 'Fixas'], ['FORNECEDOR', 'Fornecedor'], ['OUTROS', 'Outros']].map(([k, lbl]) => `
              <button type="button" class="chip-btn ${payablesCategoryGroup === k ? 'is-active' : ''}" data-cp-cat="${k}">${lbl}</button>
            `).join('')}
          </div>
        </div>

        <section class="card">
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Vencimento</th><th>Descrição</th><th>Categoria</th><th>Valor</th><th>Status</th><th>Ações</th></tr></thead>
              <tbody>
                ${contas.map((c) => `
                  <tr>
                    <td class="mono">${escapeHtml(formatDateBr(c.data_vencimento))}${c.recorrente_mensal ? ' <span class="badge">Mensal</span>' : ''}</td>
                    <td><strong>${escapeHtml(c.descricao)}</strong></td>
                    <td>${escapeHtml(CATEGORY_LABELS[c.categoria] || c.categoria)}</td>
                    <td class="mono">${formatMoney(c.valor)}</td>
                    <td><span class="badge ${c.vencida ? 'badge-danger' : (c.status === 'PAGO' ? 'badge-ok' : '')}">${c.vencida ? 'Vencida' : escapeHtml(PAYABLE_STATUS_LABELS[c.status] || c.status)}</span></td>
                    <td>
                      ${c.status === 'PENDENTE' ? `
                        <div class="module-actions">
                          <button type="button" class="btn btn-sm btn-accent" data-cp-pay="${c.id}">Pagar</button>
                          <button type="button" class="btn btn-sm btn-danger" data-cp-cancel="${c.id}">Cancelar</button>
                        </div>
                      ` : '<span class="form-hint">-</span>'}
                    </td>
                  </tr>
                `).join('') || '<tr><td colspan="6" class="form-hint">Nenhuma conta neste filtro.</td></tr>'}
              </tbody>
            </table>
          </div>
          <div class="list-cards-mobile">
            ${contas.map((c) => `
              <article class="card list-card">
                <div class="list-card-top">
                  <div>
                    <span class="eyebrow mono">${escapeHtml(formatDateBr(c.data_vencimento))}${c.recorrente_mensal ? ' | Mensal' : ''}</span>
                    <div><strong>${escapeHtml(c.descricao)}</strong></div>
                  </div>
                  <span class="badge ${c.vencida ? 'badge-danger' : (c.status === 'PAGO' ? 'badge-ok' : '')}">${c.vencida ? 'Vencida' : escapeHtml(PAYABLE_STATUS_LABELS[c.status] || c.status)}</span>
                </div>
                <div class="row-between form-hint">
                  <span>${escapeHtml(CATEGORY_LABELS[c.categoria] || c.categoria)}</span>
                  <strong class="mono">${formatMoney(c.valor)}</strong>
                </div>
                ${c.status === 'PENDENTE' ? `
                  <div class="list-card-actions">
                    <button type="button" class="btn btn-sm btn-accent" data-cp-pay="${c.id}">Pagar</button>
                    <button type="button" class="btn btn-sm btn-danger" data-cp-cancel="${c.id}">Cancelar</button>
                  </div>
                ` : ''}
              </article>
            `).join('') || '<div class="empty-state"><strong>Nenhuma conta neste filtro</strong><span>Ajuste os filtros ou cadastre uma nova conta a pagar.</span></div>'}
          </div>
        </section>
      `;

      for (const tBtn of container.querySelectorAll('[data-cost-tab]')) {
        tBtn.addEventListener('click', () => { costSubTab = tBtn.getAttribute('data-cost-tab'); reload(); });
      }
      container.querySelector('#btn-new-payable')?.addEventListener('click', () => openNewPayableModal(reload));
      for (const b of container.querySelectorAll('[data-cp-filter]')) {
        b.addEventListener('click', () => { payablesFilter = b.getAttribute('data-cp-filter'); reload(); });
      }
      for (const b of container.querySelectorAll('[data-cp-cat]')) {
        b.addEventListener('click', () => { payablesCategoryGroup = b.getAttribute('data-cp-cat') || 'ALL'; reload(); });
      }
      for (const b of container.querySelectorAll('[data-cp-pay]')) {
        b.addEventListener('click', () => {
          const c = contas.find((x) => x.id === Number(b.getAttribute('data-cp-pay')));
          if (c) openPayAccountModal(c, reload);
        });
      }
      for (const b of container.querySelectorAll('[data-cp-cancel]')) {
        b.addEventListener('click', async () => {
          const ok = await ActionDialog.confirm({
            title: 'Cancelar Conta a Pagar',
            message: 'Deseja marcar esta conta como cancelada?',
            danger: true
          });
          if (!ok) return;
          b.disabled = true;
          try {
            await global.CTI_API.post(`/api/payables/${b.getAttribute('data-cp-cancel')}/cancel`, {});
            Toast.show('Conta cancelada.', 'ok');
            reload();
          } catch (err) {
            Toast.show(err.message, 'danger');
            b.disabled = false;
          }
        });
      }
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  function openPartnerModal(partner, onDone) {
    const { ModalManager, Toast, escapeHtml } = global.CTI_UI;
    const isEdit = Boolean(partner && partner.id);
    const regra = (partner && partner.regra_comissao) || {};
    ModalManager.open({
      size: 'sm',
      title: isEdit ? `Editar Parceiro: ${partner.nome}` : 'Novo Parceiro Técnico',
      guardDirty: true,
      bodyHtml: `
        <form id="form-partner" class="auth-form">
          <div class="form-group">
            <label class="form-label" for="pt-nome">Nome Completo</label>
            <input id="pt-nome" class="form-control" type="text" value="${partner ? escapeHtml(partner.nome) : ''}" data-autofocus required />
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="pt-opt">Comissão Óptica (%)</label>
              <input id="pt-opt" class="form-control mono" type="number" step="0.1" min="0" max="100" value="${regra.optica_pct ?? 30}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="pt-cut">Comissão Cutelaria (%)</label>
              <input id="pt-cut" class="form-control mono" type="number" step="0.1" min="0" max="100" value="${regra.cutelaria_pct ?? 40}" />
            </div>
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="pt-tel">Telefone (opcional)</label>
              <input id="pt-tel" class="form-control mono" type="tel" inputmode="tel" maxlength="16" data-mask="phone" placeholder="(11) 99999-9999" autocomplete="off" value="${escapeHtml(global.CTI_FMT ? global.CTI_FMT.maskPhoneBr(partner?.telefone || '') : (partner?.telefone || ''))}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="pt-doc">CPF / CNPJ (opcional)</label>
              <input id="pt-doc" class="form-control mono" type="text" inputmode="numeric" maxlength="18" data-mask="cpf-cnpj" placeholder="000.000.000-00" autocomplete="off" value="${escapeHtml(global.CTI_FMT ? global.CTI_FMT.maskCpfCnpj(partner?.documento || '') : (partner?.documento || ''))}" />
            </div>
          </div>
        </form>
      `,
      footerHtml: `<button type="button" class="btn" data-pt-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-pt-save>Salvar Parceiro</button>`,
      onMount: (win, ctrl) => {
        const saveBtn = win.querySelector('[data-pt-save]');
        const submit = async () => {
          const nome = win.querySelector('#pt-nome').value.trim();
          const telefone = win.querySelector('#pt-tel').value.trim();
          const documento = win.querySelector('#pt-doc').value.trim();
          if (nome.length < 2) {
            Toast.show('Informe o nome completo do parceiro.', 'warning');
            return;
          }
          if (documento && global.CTI_FMT && !global.CTI_FMT.isValidCpfCnpj(documento)) {
            Toast.show('CPF ou CNPJ inválido. Confira os dígitos.', 'warning');
            return;
          }
          const origLabel = saveBtn.textContent;
          saveBtn.disabled = true;
          saveBtn.textContent = 'Salvando...';
          try {
            const payload = {
              nome,
              telefone,
              documento,
              optica_pct: Math.max(0, Math.min(100, pMoney(win.querySelector('#pt-opt').value))),
              cutelaria_pct: Math.max(0, Math.min(100, pMoney(win.querySelector('#pt-cut').value)))
            };
            if (isEdit) await global.CTI_API.put(`/api/partners/${partner.id}`, payload);
            else await global.CTI_API.post('/api/partners', payload);
            ctrl.markClean();
            ctrl.close();
            Toast.show('Parceiro salvo.', 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
            saveBtn.textContent = origLabel;
          }
        };
        win.querySelector('[data-pt-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', submit);
        win.querySelector('#form-partner').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      }
    });
  }

  async function renderComissoes(container) {
    const { icon } = global.CTI_ICONS;
    const { escapeHtml, ActionDialog, Toast } = global.CTI_UI;
    container.innerHTML = global.CTI_UI.renderViewSkeleton('Apurando comissões de parceiros...');

    try {
      const report = await global.CTI_API.get(`/api/partners/commissions?base=${commBase}`);
      const list = report.parceiros || [];
      const periodLabel = (report.periodo?.start && report.periodo?.end)
        ? `${formatDateBr(report.periodo.start)} a ${formatDateBr(report.periodo.end)}`
        : (report.periodo?.label || 'Período atual');

      container.innerHTML = `
        <div class="module-toolbar">
          <div class="module-toolbar-meta">
            <span class="badge mono">${escapeHtml(periodLabel)}</span>
          </div>
          <div class="module-actions">
            <div class="segmented">
              <button type="button" class="segmented-btn ${commBase === 'BRUTO' ? 'is-active' : ''}" data-comm-base="BRUTO">Sobre Bruto</button>
              <button type="button" class="segmented-btn ${commBase === 'LIQUIDO_BOM' ? 'is-active' : ''}" data-comm-base="LIQUIDO_BOM">Líquido (s/ materiais)</button>
            </div>
            <button type="button" class="btn btn-accent" id="btn-new-partner">
              <span class="icon">${icon('plus')}</span><span>Novo Parceiro</span>
            </button>
          </div>
        </div>

        <section class="cards-grid">
          ${list.map((row) => `
            <article class="card card-pad auth-form">
              <div class="list-card-top">
                <div>
                  <strong>${escapeHtml(row.parceiro.nome)}</strong>
                  <div class="form-hint mono">Óptica: ${row.parceiro.regra_comissao?.optica_pct || 0}% | Cutelaria: ${row.parceiro.regra_comissao?.cutelaria_pct || 0}%</div>
                  ${(row.parceiro.telefone_formatado || row.parceiro.telefone) ? `<div class="form-hint mono">${escapeHtml(row.parceiro.telefone_formatado || row.parceiro.telefone)}</div>` : ''}
                </div>
                <button type="button" class="btn btn-sm" data-edit-partner="${row.parceiro.id}">Editar</button>
              </div>
              <div class="pdv-total-summary">
                <div class="list-card-top"><span>OS no Período</span><strong class="mono">${row.total_os}</strong></div>
                <div class="list-card-top"><span>${commBase === 'LIQUIDO_BOM' ? 'Receita Bruta OS' : 'Receita Base'}</span><span class="mono">${formatMoney(row.receita_bruta_os)}</span></div>
                ${commBase === 'LIQUIDO_BOM' ? `
                  <div class="list-card-top"><span>Custo Materiais</span><span class="mono">- ${formatMoney(row.custo_bom_total)}</span></div>
                  <div class="list-card-top"><span>Base de Cálculo</span><span class="mono">${formatMoney(Math.max(0, Number(row.receita_bruta_os || 0) - Number(row.custo_bom_total || 0)))}</span></div>
                ` : ''}
                <div class="list-card-top"><span>Já Pago</span><span class="mono">${formatMoney(row.comissao_paga)}</span></div>
                <div class="list-card-top"><strong>A Pagar</strong><strong class="mono">${formatMoney(row.comissao_pendente)}</strong></div>
              </div>
              ${row.comissao_pendente > 0 ? `
                <div class="module-actions">
                  <button type="button" class="btn btn-sm btn-accent" data-pay-comm="${row.parceiro.id}" data-pay-meio="PIX">Pagar via PIX</button>
                  <button type="button" class="btn btn-sm" data-pay-comm="${row.parceiro.id}" data-pay-meio="ESPECIE">Pagar Espécie</button>
                </div>
              ` : '<span class="form-hint">Sem saldo pendente no período.</span>'}
            </article>
          `).join('') || '<div class="card card-pad empty-state"><span>Nenhum parceiro cadastrado ainda.</span></div>'}
        </section>
      `;

      const reload = () => renderComissoes(container);
      container.querySelector('#btn-new-partner').addEventListener('click', () => openPartnerModal(null, reload));
      for (const b of container.querySelectorAll('[data-comm-base]')) {
        b.addEventListener('click', () => { commBase = b.getAttribute('data-comm-base'); reload(); });
      }
      for (const b of container.querySelectorAll('[data-edit-partner]')) {
        b.addEventListener('click', () => {
          const p = list.find((x) => x.parceiro.id === Number(b.getAttribute('data-edit-partner')))?.parceiro;
          if (p) openPartnerModal(p, reload);
        });
      }
      for (const b of container.querySelectorAll('[data-pay-comm]')) {
        b.addEventListener('click', async () => {
          const pid = Number(b.getAttribute('data-pay-comm'));
          const meio = b.getAttribute('data-pay-meio');
          const row = list.find((x) => x.parceiro.id === pid);
          if (!row) return;
          const ok = await ActionDialog.confirm({
            title: `Pagar Comissão - ${row.parceiro.nome}`,
            message: `Confirmar pagamento de ${formatMoney(row.comissao_pendente)} via ${MEIO_LABELS[meio] || meio}?`
          });
          if (!ok) return;
          b.disabled = true;
          try {
            const res = await global.CTI_API.post('/api/partners/commissions/pay', {
              parceiro_id: pid,
              meio_pagamento: meio,
              base: commBase,
              start: report.periodo.start,
              end: report.periodo.end
            });
            Toast.show(`Comissão quitada (${formatMoney(res.recibo.valor_pago)}).`, 'ok');
            reload();
          } catch (err) {
            Toast.show(err.message, 'danger');
            b.disabled = false;
          }
        });
      }
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  global.CTI_VIEW_GESTAO_FINANCE = {
    renderContasPagar,
    renderComissoes
  };
})(window);
