(function attachGestaoFinanceViews(global) {
  'use strict';

  let payablesFilter = 'PENDENTE';
  let commBase = 'BRUTO';

  function formatMoney(v) {
    return `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function todayIso() {
    return new Date().toISOString().slice(0, 10);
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
            <label class="form-label" for="cp-desc">Descricao</label>
            <input id="cp-desc" class="form-control" type="text" placeholder="Ex: Aluguel da Oficina" data-autofocus required />
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="cp-val">Valor (R$)</label>
              <input id="cp-val" class="form-control mono" type="number" step="0.01" min="0.01" required />
            </div>
            <div class="form-group">
              <label class="form-label" for="cp-venc">Vencimento</label>
              <input id="cp-venc" class="form-control mono" type="date" value="${todayIso()}" required />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="cp-cat">Categoria DRE</label>
            <select id="cp-cat" class="form-select">
              <option value="DESPESA_FIXA">Despesa Fixa</option>
              <option value="FORNECEDOR">Fornecedor / Insumos</option>
              <option value="IMPOSTOS">Impostos / Taxas</option>
              <option value="PROLABORE">Pro-labore / Retirada</option>
            </select>
          </div>
          <label class="list-card-top" style="cursor:pointer;">
            <span>Recorrente mensal (gera proximo mes ao pagar)</span>
            <input type="checkbox" id="cp-rec" />
          </label>
        </form>
      `,
      footerHtml: `<button type="button" class="btn" data-cp-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-cp-save>Cadastrar Conta</button>`,
      onMount: (win, ctrl) => {
        const btn = win.querySelector('[data-cp-save]');
        const submit = async () => {
          btn.disabled = true;
          try {
            await global.CTI_API.post('/api/payables', {
              descricao: win.querySelector('#cp-desc').value.trim(),
              valor: Number(win.querySelector('#cp-val').value || 0),
              data_vencimento: win.querySelector('#cp-venc').value,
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
              <option value="CARTAO_DEBITO">Cartao Debito</option>
              <option value="CARTAO_CREDITO">Cartao Credito</option>
            </select>
          </div>
          ${conta.recorrente_mensal ? '<p class="form-hint">Como e recorrente, o proximo vencimento sera criado automaticamente.</p>' : ''}
        </div>
      `,
      footerHtml: `<button type="button" class="btn" data-pcp-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-pcp-go>Confirmar Pagamento</button>`,
      onMount: (win, ctrl) => {
        win.querySelector('[data-pcp-cancel]').addEventListener('click', () => ctrl.close());
        win.querySelector('[data-pcp-go]').addEventListener('click', async () => {
          try {
            await global.CTI_API.post(`/api/payables/${conta.id}/pay`, {
              meio_pagamento: win.querySelector('#pay-cp-meio').value
            });
            ctrl.close();
            Toast.show(`Conta ${escapeHtml(conta.descricao)} quitada.`, 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });
      }
    });
  }

  async function renderContasPagar(container) {
    const { icon } = global.CTI_ICONS;
    const { escapeHtml, ActionDialog, Toast } = global.CTI_UI;
    container.innerHTML = `<div class="card card-pad"><p class="form-hint">Carregando Contas a Pagar e Projecao 15 dias...</p></div>`;

    try {
      const res = await global.CTI_API.get(`/api/payables?status=${encodeURIComponent(payablesFilter)}`);
      const contas = res.contas || [];
      const proj = res.projecao || {};
      const semClass = proj.semaforo === 'RISCO' ? 'is-risco' : (proj.semaforo === 'APERTO' ? 'is-aperto' : 'is-confortavel');

      container.innerHTML = `
        <div class="module-header">
          <div>
            <p class="eyebrow">Modo Gestao - Controladoria</p>
            <h1 class="module-title">Contas a Pagar & Projecao 15 Dias</h1>
            <p class="module-subtitle">Previsibilidade de caixa cruzando saldo do turno, OS a receber e vencimentos.</p>
          </div>
          <button type="button" class="btn btn-accent" id="btn-new-payable">
            <span class="icon">${icon('plus')}</span><span>Nova Conta</span>
          </button>
        </div>

        <section class="semaphore-banner ${semClass}">
          <div>
            <span class="eyebrow">Semaforo de Liquidez (15 dias)</span>
            <h2 class="modal-title">Status: ${escapeHtml(proj.semaforo || 'CONFORTAVEL')}</h2>
            <p class="form-hint">Horizonte ate ${escapeHtml(proj.horizonte_15d || '')}${proj.vencidas_count > 0 ? ` | ${proj.vencidas_count} conta(s) vencida(s)` : ''}</p>
          </div>
          <div class="module-actions">
            <span class="badge mono">Caixa: ${formatMoney(proj.caixa_liquido_atual)}</span>
            <span class="badge mono">Receber OS: ${formatMoney(proj.a_receber_os)}</span>
            <span class="badge mono">Contas 15d: ${formatMoney(proj.contas_15d)}</span>
            <span class="badge badge-accent mono">Projetado: ${formatMoney(proj.saldo_projetado)}</span>
          </div>
        </section>

        <div class="module-tabs">
          ${[
            ['PENDENTE', 'Pendentes'],
            ['VENCIDAS', 'Vencidas'],
            ['PAGO', 'Pagas'],
            ['ALL', 'Todas']
          ].map(([k, lbl]) => `
            <button type="button" class="module-tab-btn ${payablesFilter === k ? 'active' : ''}" data-cp-filter="${k}">${lbl}</button>
          `).join('')}
        </div>

        <section class="card">
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Vencimento</th><th>Descricao</th><th>Categoria</th><th>Valor</th><th>Status</th><th>Acoes</th></tr></thead>
              <tbody>
                ${contas.map((c) => `
                  <tr>
                    <td class="mono">${escapeHtml(c.data_vencimento)}${c.recorrente_mensal ? ' <span class="badge">Mensal</span>' : ''}</td>
                    <td><strong>${escapeHtml(c.descricao)}</strong></td>
                    <td class="mono">${escapeHtml(c.categoria)}</td>
                    <td class="mono">${formatMoney(c.valor)}</td>
                    <td><span class="badge ${c.vencida ? 'badge-danger' : (c.status === 'PAGO' ? 'badge-ok' : '')}">${c.vencida ? 'Vencida' : escapeHtml(c.status)}</span></td>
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
        </section>
      `;

      const reload = () => renderContasPagar(container);
      container.querySelector('#btn-new-payable').addEventListener('click', () => openNewPayableModal(reload));
      for (const b of container.querySelectorAll('[data-cp-filter]')) {
        b.addEventListener('click', () => { payablesFilter = b.getAttribute('data-cp-filter'); reload(); });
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
          try {
            await global.CTI_API.post(`/api/payables/${b.getAttribute('data-cp-cancel')}/cancel`, {});
            Toast.show('Conta cancelada.', 'ok');
            reload();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        });
      }
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  function openPartnerModal(partner, onDone) {
    const { ModalManager, Toast } = global.CTI_UI;
    const isEdit = Boolean(partner && partner.id);
    const regra = (partner && partner.regra_comissao) || {};
    ModalManager.open({
      size: 'sm',
      title: isEdit ? `Editar Parceiro: ${partner.nome}` : 'Novo Parceiro Tecnico',
      guardDirty: true,
      bodyHtml: `
        <form id="form-partner" class="auth-form">
          <div class="form-group">
            <label class="form-label" for="pt-nome">Nome Completo</label>
            <input id="pt-nome" class="form-control" type="text" value="${partner ? partner.nome : ''}" data-autofocus required />
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="pt-opt">Comissao Optica (%)</label>
              <input id="pt-opt" class="form-control mono" type="number" step="0.1" min="0" max="100" value="${regra.optica_pct ?? 30}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="pt-cut">Comissao Cutelaria (%)</label>
              <input id="pt-cut" class="form-control mono" type="number" step="0.1" min="0" max="100" value="${regra.cutelaria_pct ?? 40}" />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="pt-tel">Telefone (opcional)</label>
            <input id="pt-tel" class="form-control mono" type="text" value="${partner?.telefone || ''}" />
          </div>
        </form>
      `,
      footerHtml: `<button type="button" class="btn" data-pt-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-pt-save>Salvar Parceiro</button>`,
      onMount: (win, ctrl) => {
        const submit = async () => {
          try {
            const payload = {
              nome: win.querySelector('#pt-nome').value.trim(),
              telefone: win.querySelector('#pt-tel').value.trim(),
              optica_pct: Number(win.querySelector('#pt-opt').value || 0),
              cutelaria_pct: Number(win.querySelector('#pt-cut').value || 0)
            };
            if (isEdit) await global.CTI_API.put(`/api/partners/${partner.id}`, payload);
            else await global.CTI_API.post('/api/partners', payload);
            ctrl.markClean();
            ctrl.close();
            Toast.show('Parceiro salvo.', 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
          }
        };
        win.querySelector('[data-pt-cancel]').addEventListener('click', () => ModalManager.closeTop());
        win.querySelector('[data-pt-save]').addEventListener('click', submit);
        win.querySelector('#form-partner').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      }
    });
  }

  async function renderComissoes(container) {
    const { icon } = global.CTI_ICONS;
    const { escapeHtml, ActionDialog, Toast } = global.CTI_UI;
    container.innerHTML = `<div class="card card-pad"><p class="form-hint">Apurando comissoes de parceiros...</p></div>`;

    try {
      const report = await global.CTI_API.get(`/api/partners/commissions?base=${commBase}`);
      const list = report.parceiros || [];

      container.innerHTML = `
        <div class="module-header">
          <div>
            <p class="eyebrow">Modo Gestao - Parceiros (${escapeHtml(report.periodo?.label || '')})</p>
            <h1 class="module-title">Comissoes & Acertos Tecnicos</h1>
            <p class="module-subtitle">Apuracao sobre OS entregues e pagas com trava anti-pagamento duplo.</p>
          </div>
          <div class="module-actions">
            <div class="segmented">
              <button type="button" class="segmented-btn ${commBase === 'BRUTO' ? 'is-active' : ''}" data-comm-base="BRUTO">Sobre Bruto</button>
              <button type="button" class="segmented-btn ${commBase === 'LIQUIDO_BOM' ? 'is-active' : ''}" data-comm-base="LIQUIDO_BOM">Liquido BOM</button>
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
                  <div class="form-hint mono">Optica: ${row.parceiro.regra_comissao?.optica_pct || 0}% | Cutelaria: ${row.parceiro.regra_comissao?.cutelaria_pct || 0}%</div>
                </div>
                <button type="button" class="btn btn-sm" data-edit-partner="${row.parceiro.id}">Editar</button>
              </div>
              <div class="pdv-total-summary">
                <div class="list-card-top"><span>OS no Periodo</span><strong class="mono">${row.total_os}</strong></div>
                <div class="list-card-top"><span>Receita Base</span><span class="mono">${formatMoney(row.receita_bruta_os)}</span></div>
                <div class="list-card-top"><span>Ja Pago</span><span class="mono">${formatMoney(row.comissao_paga)}</span></div>
                <div class="list-card-top"><strong>A Pagar</strong><strong class="mono">${formatMoney(row.comissao_pendente)}</strong></div>
              </div>
              ${row.comissao_pendente > 0 ? `
                <div class="module-actions">
                  <button type="button" class="btn btn-sm btn-accent" data-pay-comm="${row.parceiro.id}" data-pay-meio="PIX">Pagar via PIX</button>
                  <button type="button" class="btn btn-sm" data-pay-comm="${row.parceiro.id}" data-pay-meio="ESPECIE">Pagar Especie</button>
                </div>
              ` : '<span class="form-hint">Sem saldo pendente no periodo.</span>'}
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
            title: `Pagar Comissao - ${row.parceiro.nome}`,
            message: `Confirmar pagamento de ${formatMoney(row.comissao_pendente)} via ${meio}?`
          });
          if (!ok) return;
          try {
            const res = await global.CTI_API.post('/api/partners/commissions/pay', {
              parceiro_id: pid,
              meio_pagamento: meio,
              base: commBase,
              start: report.periodo.start,
              end: report.periodo.end
            });
            Toast.show(`Comissao quitada (${formatMoney(res.recibo.valor_pago)}).`, 'ok');
            reload();
          } catch (err) {
            Toast.show(err.message, 'danger');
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
