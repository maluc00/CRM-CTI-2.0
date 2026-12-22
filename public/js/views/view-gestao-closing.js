(function attachGestaoClosingView(global) {
  'use strict';

  const fmtMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`);
  const pMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.parseMoney(v) : Number(v || 0) || 0);
  const fmtDateBr = (v) => (global.CTI_FMT ? global.CTI_FMT.formatDateBr(v) : String(v || '-'));
  const fmtInp = (v) => (Number(v || 0) > 0 && global.CTI_FMT ? global.CTI_FMT.formatMoneyInput(v) : '');
  const fmtPct = (v) => `${Number(v || 0).toFixed(1).replace('.', ',')}%`;

  let selectedCompetencia = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 7);

  function openNewEquipmentModal(onDone) {
    const { ModalManager, Toast } = global.CTI_UI;
    ModalManager.open({
      size: 'sm',
      title: 'Novo Equipamento da Oficina',
      subtitle: 'Agenda preventiva para máquina de solda, rebolo, polidora, ultrassom',
      guardDirty: true,
      bodyHtml: `
        <form id="form-new-equip" class="auth-form">
          <div class="form-group">
            <label class="form-label" for="eq-nome">Equipamento</label>
            <input id="eq-nome" class="form-control" type="text" placeholder="Ex: Máquina de Solda Ponteira" data-autofocus required />
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="eq-dias">Intervalo Revisão (dias)</label>
              <input id="eq-dias" class="form-control mono" type="number" min="7" max="1825" value="90" required />
            </div>
            <div class="form-group">
              <label class="form-label" for="eq-custo">Custo Médio (R$)</label>
              <input id="eq-custo" class="form-control mono" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="eq-obs">Observações (opcional)</label>
            <input id="eq-obs" class="form-control" type="text" placeholder="Ex: Trocar ponteira ou óleo" />
          </div>
        </form>
      `,
      footerHtml: `<button type="button" class="btn" data-eq-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-eq-save>Cadastrar</button>`,
      onMount: (win, ctrl) => {
        const btn = win.querySelector('[data-eq-save]');
        const submit = async () => {
          const nome = win.querySelector('#eq-nome').value.trim();
          if (nome.length < 2) { Toast.show('Informe o nome do equipamento.', 'warning'); return; }
          btn.disabled = true;
          try {
            await global.CTI_API.post('/api/costs/equipment', {
              nome,
              intervalo_dias: Number(win.querySelector('#eq-dias').value || 90),
              custo_estimado: pMoney(win.querySelector('#eq-custo').value),
              observacoes: win.querySelector('#eq-obs').value.trim()
            });
            ctrl.markClean();
            ctrl.close();
            Toast.show('Equipamento cadastrado.', 'ok');
            onDone?.();
          } catch (err) {
            Toast.show(err.message, 'danger');
            btn.disabled = false;
          }
        };
        win.querySelector('[data-eq-cancel]').addEventListener('click', () => ModalManager.closeTop());
        btn.addEventListener('click', submit);
        win.querySelector('#form-new-equip').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      }
    });
  }

  function openMaintenanceModal(eq, onDone) {
    const { ModalManager, Toast, escapeHtml } = global.CTI_UI;
    ModalManager.open({
      size: 'sm',
      title: `Manutenção: ${eq.nome}`,
      subtitle: 'Atualiza a próxima revisão e lança o custo no mês',
      bodyHtml: `
        <div class="auth-form">
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="mn-custo">Custo (R$)</label>
              <input id="mn-custo" class="form-control mono" type="text" inputmode="decimal" data-mask="money" value="${escapeHtml(fmtInp(eq.custo_estimado))}" placeholder="0,00" />
            </div>
            <div class="form-group">
              <label class="form-label" for="mn-meio">Forma Pagto</label>
              <select id="mn-meio" class="form-select">
                <option value="PIX">PIX / Banco</option>
                <option value="ESPECIE">Dinheiro (Caixa)</option>
                <option value="CARTAO_DEBITO">Débito</option>
                <option value="CARTAO_CREDITO">Crédito</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="mn-obs">Serviço realizado / peça trocada</label>
            <input id="mn-obs" class="form-control" type="text" placeholder="Ex: Troca de rebolo diamantado" />
          </div>
          <label class="list-card-top" style="cursor:pointer;">
            <span>Já foi pago agora (dar baixa no caixa)</span>
            <input type="checkbox" id="mn-pay-now" checked />
          </label>
        </div>
      `,
      footerHtml: `<button type="button" class="btn" data-mn-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-mn-ok>Registrar</button>`,
      onMount: (win, ctrl) => {
        const okBtn = win.querySelector('[data-mn-ok]');
        win.querySelector('[data-mn-cancel]').addEventListener('click', () => ctrl.close());
        okBtn.addEventListener('click', async () => {
          okBtn.disabled = true;
          try {
            await global.CTI_API.post(`/api/costs/equipment/${eq.id}/maintenance`, {
              custo: pMoney(win.querySelector('#mn-custo').value),
              meio_pagamento: win.querySelector('#mn-meio').value,
              observacao: win.querySelector('#mn-obs').value.trim(),
              pagar_agora: win.querySelector('#mn-pay-now').checked
            });
            ctrl.close();
            Toast.show(`Manutenção de ${eq.nome} registrada.`, 'ok');
            onDone?.();
          } catch (err) {
            Toast.show(err.message, 'danger');
            okBtn.disabled = false;
          }
        });
      }
    });
  }

  async function renderRestockAndEquipmentTab(container, onReload) {
    const { escapeHtml, Toast, ActionDialog } = global.CTI_UI;
    container.innerHTML = global.CTI_UI.renderViewSkeleton('Cruzando estoque e manutenção de equipamentos...');

    try {
      const [restockRes, eqRes] = await Promise.all([
        global.CTI_API.get('/api/costs/restock-suggestions'),
        global.CTI_API.get('/api/costs/equipment')
      ]);
      const items = restockRes.items || [];
      const equips = eqRes.equipamentos || [];

      container.innerHTML = `
        <div class="grid-2">
          <section class="card card-pad auth-form">
            <div class="list-card-top">
              <div>
                <strong>Reposição Sugerida de Estoque (${items.length})</strong>
                <p class="form-hint">Itens abaixo do mínimo ou zerados conforme consumo dos últimos 30 dias.</p>
              </div>
              <span class="badge badge-warn mono">Estimado: ${fmtMoney(restockRes.total_estimado)}</span>
            </div>
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>Item</th><th>Atual / Mín</th><th>Sugerido</th><th>Estimado</th><th>Ação</th></tr></thead>
              <tbody>
                ${items.map((it) => `
                  <tr>
                    <td><strong>${escapeHtml(it.nome)}</strong><div class="form-hint mono">Consumo 30d: ${it.consumo_30d} ${escapeHtml(it.unidade)}</div></td>
                    <td class="mono"><span class="badge ${it.nivel === 'CRITICO' ? 'badge-danger' : 'badge-warn'}">${it.estoque_atual} / ${it.estoque_minimo}</span></td>
                    <td class="mono">+${it.qtd_sugerida} ${escapeHtml(it.unidade)}</td>
                    <td class="mono">${fmtMoney(it.custo_estimado)}</td>
                    <td><button type="button" class="btn btn-sm btn-accent" data-sched-restock="${it.item_id}">Agendar Compra</button></td>
                  </tr>
                `).join('') || '<tr><td colspan="5" class="form-hint">Nenhum insumo ou produto precisando de reposição agora.</td></tr>'}
              </tbody>
            </table></div>
          </section>

          <section class="card card-pad auth-form">
            <div class="list-card-top">
              <div>
                <strong>Equipamentos & Manutenção (${equips.length})</strong>
                <p class="form-hint">Alertas preventivos para não parar a oficina de surpresa.</p>
              </div>
              <button type="button" class="btn btn-sm btn-accent" id="btn-new-equip">+ Equipamento</button>
            </div>
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>Equipamento</th><th>Próx. Revisão</th><th>Status</th><th>Ações</th></tr></thead>
              <tbody>
                ${equips.map((eq) => `
                  <tr>
                    <td><strong>${escapeHtml(eq.nome)}</strong><div class="form-hint mono">Média ${fmtMoney(eq.custo_estimado)} | a cada ${eq.intervalo_dias}d</div></td>
                    <td class="mono">${escapeHtml(fmtDateBr(eq.proxima_manutencao_em))}</td>
                    <td><span class="badge ${eq.status_manutencao === 'ATRASADA' ? 'badge-danger' : (eq.status_manutencao === 'PROXIMA' ? 'badge-warn' : 'badge-ok')}">${eq.status_manutencao}</span></td>
                    <td>
                      <div class="module-actions">
                        <button type="button" class="btn btn-sm" data-eq-maint="${eq.id}">Manutenção</button>
                        <button type="button" class="btn btn-sm btn-danger" data-eq-del="${eq.id}">Excluir</button>
                      </div>
                    </td>
                  </tr>
                `).join('') || '<tr><td colspan="4" class="form-hint">Nenhum equipamento cadastrado. Clique em + Equipamento.</td></tr>'}
              </tbody>
            </table></div>
          </section>
        </div>
      `;

      container.querySelector('#btn-new-equip')?.addEventListener('click', () => openNewEquipmentModal(onReload));
      for (const b of container.querySelectorAll('[data-sched-restock]')) {
        b.addEventListener('click', async () => {
          const it = items.find((x) => x.item_id === Number(b.getAttribute('data-sched-restock')));
          if (!it) return;
          const valRaw = await ActionDialog.prompt({
            title: `Agendar Compra: ${it.nome}`,
            label: `Valor estimado para +${it.qtd_sugerida} ${it.unidade} (R$)`,
            inputType: 'text',
            inputMode: 'decimal',
            mask: 'money',
            placeholder: fmtInp(it.custo_estimado) || '50,00',
            confirmLabel: 'Lançar em Contas'
          });
          if (!valRaw) return;
          const valor = pMoney(valRaw);
          if (valor <= 0) { Toast.show('Informe um valor maior que zero.', 'warning'); return; }
          b.disabled = true;
          try {
            await global.CTI_API.post(`/api/costs/restock-suggestions/${it.item_id}/schedule`, { quantidade: it.qtd_sugerida, valor });
            Toast.show(`Compra de ${it.nome} agendada em Contas.`, 'ok');
            onReload?.();
          } catch (err) {
            Toast.show(err.message, 'danger');
            b.disabled = false;
          }
        });
      }
      for (const b of container.querySelectorAll('[data-eq-maint]')) {
        b.addEventListener('click', () => {
          const eq = equips.find((x) => x.id === Number(b.getAttribute('data-eq-maint')));
          if (eq) openMaintenanceModal(eq, onReload);
        });
      }
      for (const b of container.querySelectorAll('[data-eq-del]')) {
        b.addEventListener('click', async () => {
          const ok = await ActionDialog.confirm({ title: 'Remover Equipamento?', message: 'O equipamento sairá da agenda preventiva.', danger: true });
          if (!ok) return;
          b.disabled = true;
          try {
            await global.CTI_API.del(`/api/costs/equipment/${b.getAttribute('data-eq-del')}`);
            Toast.show('Equipamento removido.', 'ok');
            onReload?.();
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

  async function renderMonthlyClosingTab(container, categoryLabels, onReload) {
    const { escapeHtml, Toast } = global.CTI_UI;
    container.innerHTML = global.CTI_UI.renderViewSkeleton('Consolidando entradas, despesas e lucro do mês...');

    try {
      const data = await global.CTI_API.get(`/api/costs/monthly-closing?competencia=${encodeURIComponent(selectedCompetencia)}`);
      const ent = data.entradas || {};
      const sai = data.saidas || {};
      const res = data.resultado || {};
      const cats = sai.pagas_por_categoria || [];
      const maxCat = Math.max(1, ...cats.map((c) => Number(c.total || 0)));

      container.innerHTML = `
        <div class="card card-pad" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
          <div class="module-actions">
            <label class="form-label" for="cl-competencia" style="margin:0;">Mês</label>
            <input id="cl-competencia" class="form-control mono" type="month" style="width:165px;" value="${escapeHtml(data.competencia)}" />
            ${data.fechamento_salvo ? `<span class="badge badge-ok">Fechado em ${escapeHtml(fmtDateBr(data.fechamento_salvo.fechado_em))}</span>` : '<span class="badge badge-warn">Prévia ao vivo</span>'}
          </div>
          <div class="module-actions">
            <a class="btn btn-sm" href="/api/costs/monthly-closing/pdf?competencia=${encodeURIComponent(data.competencia)}" target="_blank" rel="noopener">Exportar PDF</a>
            <input id="cl-obs" class="form-control" style="width:210px;" type="text" placeholder="Nota do mês (opcional)" value="${escapeHtml(data.fechamento_salvo?.observacoes || '')}" />
            <button type="button" class="btn btn-accent btn-sm" id="btn-save-closing">${data.fechamento_salvo ? 'Atualizar Fechamento' : 'Salvar Fechamento'}</button>
          </div>
        </div>

        <div class="grid-2" style="margin-bottom:12px; align-items:start;">
          <section class="card card-pad auth-form">
            <div>
              <strong>Extrato do Mês (${escapeHtml(data.competencia)})</strong>
              <p class="form-hint">Leitura simples do que realmente entrou e saiu no período.</p>
            </div>
            <div class="dre-statement-list">
              <div class="dre-statement-row is-plus">
                <span><strong>Entrou na oficina (+)</strong></span>
                <strong class="mono">${fmtMoney(ent.receita_bruta)}</strong>
              </div>
              <div class="dre-statement-row is-minus">
                <span>Taxas da maquininha / PIX (-)</span>
                <span class="mono">- ${fmtMoney(ent.taxas_cartao)}</span>
              </div>
              <div class="dre-statement-row is-minus">
                <span>Materiais e insumos usados (-)</span>
                <span class="mono">- ${fmtMoney(sai.custo_bom)}</span>
              </div>
              <div class="dre-statement-row is-minus">
                <span>Contas e despesas pagas (-)</span>
                <span class="mono">- ${fmtMoney(sai.despesas_pagas)}</span>
              </div>
              <div class="dre-statement-row is-minus">
                <span>Comissões e retrabalhos (-)</span>
                <span class="mono">- ${fmtMoney(Number(sai.comissoes_pagas || 0) + Number(sai.custo_nao_qualidade || 0))}</span>
              </div>
              <div class="dre-statement-row is-total">
                <span>Sobrou no bolso (=)</span>
                <strong class="mono ${Number(res.lucro_liquido || 0) >= 0 ? 'bi-delta-pos' : 'bi-delta-neg'}">${fmtMoney(res.lucro_liquido)} (${fmtPct(res.margem_pct)})</strong>
              </div>
            </div>
            <div class="list-card-top form-hint">
              <span>Livre p/ retirada (após reserva de estoque): <strong class="mono">${fmtMoney(res.saldo_livre_prolabore)}</strong></span>
              <span>Em aberto: <strong class="mono">${fmtMoney(sai.despesas_pendentes)}</strong></span>
            </div>
          </section>

          <section class="card card-pad auth-form">
            <strong>Visão Gráfica do Mês</strong>
            ${global.CTI_DASH_SVG.renderDreWaterfallSvg({
              receita_bruta: ent.receita_bruta,
              taxas_cartao: ent.taxas_cartao,
              custo_bom: sai.custo_bom,
              despesas_pagas: sai.despesas_pagas,
              comissoes_pagas: sai.comissoes_pagas,
              custo_nao_qualidade: sai.custo_nao_qualidade
            })}
            ${(() => {
              const payRows = (data.meios_pagamento?.list || []).filter((m) => m.bruto > 0 || m.taxas > 0 || m.qtd > 0);
              if (!payRows.length) return '';
              return `
                <hr style="border:none; border-top:1px solid var(--border-subtle); margin:4px 0;" />
                <strong style="font-size:12.5px;">Meios de Pagamento & Taxas</strong>
                <div class="table-wrap"><table class="data-table">
                  <thead><tr><th>Meio</th><th>Qtd</th><th>Bruto</th><th>Taxa</th><th>Líquido</th></tr></thead>
                  <tbody>
                    ${payRows.map((m) => `
                      <tr>
                        <td><strong>${escapeHtml(m.label)}</strong></td>
                        <td class="mono">${m.qtd}</td>
                        <td class="mono">${fmtMoney(m.bruto)}</td>
                        <td class="mono">${m.taxas > 0 ? `- ${fmtMoney(m.taxas)}` : '—'}</td>
                        <td class="mono"><strong>${fmtMoney(m.liquido)}</strong></td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table></div>
              `;
            })()}
          </section>
        </div>

        <div class="grid-2">
          <section class="card card-pad auth-form">
            <strong>Despesas Pagas por Categoria</strong>
            ${cats.map((c) => `
              <div class="auth-form" style="gap:4px;">
                <div class="list-card-top">
                  <span>${escapeHtml(categoryLabels[c.categoria] || c.categoria)} (${c.qtd})</span>
                  <strong class="mono">${fmtMoney(c.total)}</strong>
                </div>
                <div class="heatmap-bar-track"><div class="heatmap-bar-fill" style="width:${Math.max(3, (c.total / maxCat) * 100).toFixed(1)}%;"></div></div>
              </div>
            `).join('') || '<p class="form-hint">Nenhuma conta paga registrada nesta competência.</p>'}
            ${(sai.pendentes_lista || []).length > 0 ? `
              <hr style="border:none; border-top:1px solid var(--border-subtle); margin:6px 0;" />
              <strong style="color:var(--status-warn);">Contas em Aberto no Mês (${sai.pendentes_lista.length})</strong>
              ${sai.pendentes_lista.slice(0, 6).map((p) => `<div class="list-card-top form-hint"><span>${escapeHtml(p.descricao)} (${escapeHtml(fmtDateBr(p.data_vencimento))})</span><strong class="mono">${fmtMoney(p.valor)}</strong></div>`).join('')}
            ` : ''}
          </section>

          <section class="card card-pad auth-form">
            <strong>Histórico de Meses Fechados</strong>
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>Mês</th><th>Faturamento</th><th>Despesas</th><th>Lucro</th><th>Margem</th></tr></thead>
              <tbody>
                ${(data.historico || []).map((h) => `
                  <tr>
                    <td class="mono"><strong>${escapeHtml(h.competencia)}</strong></td>
                    <td class="mono">${fmtMoney(h.receita_bruta)}</td>
                    <td class="mono">${fmtMoney(h.despesas_pagas)}</td>
                    <td class="mono"><strong>${fmtMoney(h.lucro_liquido)}</strong></td>
                    <td class="mono">${fmtPct(h.margem_pct)}</td>
                  </tr>
                `).join('') || '<tr><td colspan="5" class="form-hint">Nenhum mês fechado ainda.</td></tr>'}
              </tbody>
            </table></div>
          </section>
        </div>
      `;

      container.querySelector('#cl-competencia')?.addEventListener('change', (ev) => {
        selectedCompetencia = ev.target.value;
        renderMonthlyClosingTab(container, categoryLabels, onReload);
      });

      const saveBtn = container.querySelector('#btn-save-closing');
      saveBtn?.addEventListener('click', async () => {
        saveBtn.disabled = true;
        try {
          await global.CTI_API.post('/api/costs/monthly-closing', {
            competencia: selectedCompetencia,
            observacoes: container.querySelector('#cl-obs')?.value.trim() || ''
          });
          Toast.show(`Fechamento ${selectedCompetencia} salvo com sucesso.`, 'ok');
          renderMonthlyClosingTab(container, categoryLabels, onReload);
        } catch (err) {
          Toast.show(err.message, 'danger');
          saveBtn.disabled = false;
        }
      });
    } catch (err) {
      container.innerHTML = `<div class="card card-pad"><p class="form-error">${escapeHtml(err.message)}</p></div>`;
    }
  }

  global.CTI_VIEW_GESTAO_CLOSING = {
    renderRestockAndEquipmentTab,
    renderMonthlyClosingTab
  };
})(window);
