(function attachCashModals(global) {
  'use strict';

  const BRL_DENOMINATIONS = [
    { val: 200, label: 'R$ 200' },
    { val: 100, label: 'R$ 100' },
    { val: 50, label: 'R$ 50' },
    { val: 20, label: 'R$ 20' },
    { val: 10, label: 'R$ 10' },
    { val: 5, label: 'R$ 5' },
    { val: 2, label: 'R$ 2' },
    { val: 1, label: 'R$ 1,00' },
    { val: 0.5, label: 'R$ 0,50' },
    { val: 0.25, label: 'R$ 0,25' },
    { val: 0.1, label: 'R$ 0,10' },
    { val: 0.05, label: 'R$ 0,05' }
  ];

  function formatMoney(v) {
    return `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  }

  function openOpenShiftModal(onDone) {
    const { ModalManager, Toast } = global.CTI_UI;
    ModalManager.open({
      size: 'sm',
      title: 'Abrir Turno de Caixa',
      subtitle: 'Informe o fundo de troco inicial contado na gaveta',
      guardDirty: true,
      bodyHtml: `
        <form id="form-open-cash" class="auth-form">
          <div class="form-group">
            <label class="form-label" for="cash-open-saldo">Saldo Inicial em Especie (R$)</label>
            <input id="cash-open-saldo" class="form-control mono" type="number" step="0.01" min="0" value="0.00" data-autofocus required />
          </div>
          <div class="form-group">
            <label class="form-label" for="cash-open-obs">Observacao (opcional)</label>
            <input id="cash-open-obs" class="form-control" type="text" placeholder="Ex: Troco padrao da manha" />
          </div>
        </form>
      `,
      footerHtml: `<button type="button" class="btn" data-cash-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-cash-go>Abrir Caixa</button>`,
      onMount: (win, ctrl) => {
        const goBtn = win.querySelector('[data-cash-go]');
        const submit = async () => {
          goBtn.disabled = true;
          try {
            await global.CTI_API.post('/api/cash/open', {
              saldo_inicial_especie: Number(win.querySelector('#cash-open-saldo').value || 0),
              observacoes: win.querySelector('#cash-open-obs').value.trim()
            });
            ctrl.markClean();
            ctrl.close();
            Toast.show('Turno de caixa aberto.', 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
            goBtn.disabled = false;
          }
        };
        win.querySelector('[data-cash-cancel]').addEventListener('click', () => ModalManager.closeTop());
        goBtn.addEventListener('click', submit);
        win.querySelector('#form-open-cash').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      }
    });
  }

  function openMovementModal(tipo, onDone) {
    const { ModalManager, Toast } = global.CTI_UI;
    const isSangria = tipo === 'SANGRIA';
    ModalManager.open({
      size: 'sm',
      title: isSangria ? 'Registrar Sangria (Retirada)' : 'Registrar Suprimento (Reforco)',
      subtitle: isSangria ? 'Retirada em especie da gaveta com justificativa' : 'Entrada de troco em especie na gaveta',
      guardDirty: true,
      bodyHtml: `
        <form id="form-cash-mov" class="auth-form">
          <div class="form-group">
            <label class="form-label" for="mov-valor">Valor em Especie (R$)</label>
            <input id="mov-valor" class="form-control mono" type="number" step="0.01" min="0.01" data-autofocus required />
          </div>
          <div class="form-group">
            <label class="form-label" for="mov-desc">Motivo / Descricao</label>
            <input id="mov-desc" class="form-control" type="text" placeholder="${isSangria ? 'Ex: Compra agua / deposito' : 'Ex: Reforco de notas de 10'}" required />
          </div>
        </form>
      `,
      footerHtml: `<button type="button" class="btn" data-mov-cancel>Cancelar</button><button type="button" class="btn ${isSangria ? 'btn-danger' : 'btn-accent'}" data-mov-save>Confirmar ${isSangria ? 'Sangria' : 'Suprimento'}</button>`,
      onMount: (win, ctrl) => {
        const saveBtn = win.querySelector('[data-mov-save]');
        const submit = async () => {
          saveBtn.disabled = true;
          try {
            await global.CTI_API.post('/api/cash/movement', {
              tipo_movimento: tipo,
              valor: Number(win.querySelector('#mov-valor').value || 0),
              descricao: win.querySelector('#mov-desc').value.trim()
            });
            ctrl.markClean();
            ctrl.close();
            Toast.show(`${isSangria ? 'Sangria' : 'Suprimento'} registrado.`, 'ok');
            if (onDone) onDone();
          } catch (err) {
            Toast.show(err.message, 'danger');
            saveBtn.disabled = false;
          }
        };
        win.querySelector('[data-mov-cancel]').addEventListener('click', () => ModalManager.closeTop());
        saveBtn.addEventListener('click', submit);
        win.querySelector('#form-cash-mov').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      }
    });
  }

  function openBlindCloseModal(onDone) {
    const { ModalManager, escapeHtml, Toast } = global.CTI_UI;
    const denomQty = {};
    let directContado = '';
    let divergence = null;

    ModalManager.open({
      size: 'md',
      title: 'Fechamento Cego de Caixa',
      subtitle: 'Conte as cedulas e moedas da gaveta antes de revelar o saldo do sistema',
      guardDirty: true,
      bodyHtml: `
        <div class="auth-form">
          <div class="denom-grid" id="close-denom-grid">
            ${BRL_DENOMINATIONS.map((d) => `
              <div class="denom-item">
                <span class="denom-label">${d.label}</span>
                <input class="form-control mono denom-input" type="number" min="0" step="1" data-denom="${d.val}" placeholder="0" />
              </div>
            `).join('')}
          </div>

          <div class="pdv-total-summary">
            <div class="list-card-top">
              <strong>Total Contado nas Cedulas</strong>
              <strong id="close-denom-sum" class="mono" style="font-size:18px;">R$ 0,00</strong>
            </div>
            <div class="form-group">
              <label class="form-label" for="close-direct-val">Ou digite o total contado manualmente (R$)</label>
              <input id="close-direct-val" class="form-control mono" type="number" step="0.01" min="0" placeholder="Opcional se usou a grade acima" />
            </div>
          </div>

          <div class="grid-2">
            <label class="list-card-top" style="cursor:pointer;">
              <span>Extrato PIX conferido</span>
              <input type="checkbox" id="close-pix-ok" checked />
            </label>
            <label class="list-card-top" style="cursor:pointer;">
              <span>Resumo Maquininha conferido</span>
              <input type="checkbox" id="close-card-ok" checked />
            </label>
          </div>

          <div id="close-divergence-box" class="hidden"></div>

          <div class="form-group">
            <label class="form-label" for="close-obs">Observacoes / Justificativa de diferenca</label>
            <input id="close-obs" class="form-control" type="text" placeholder="Obrigatorio (min. 5 caracteres) se houver diferenca" />
          </div>
        </div>
      `,
      footerHtml: `<button type="button" class="btn" data-close-cancel>Cancelar</button><button type="button" class="btn btn-accent" data-close-go>Conferir e Fechar Caixa</button>`,
      onMount: (win, ctrl) => {
        const sumEl = win.querySelector('#close-denom-sum');
        const directEl = win.querySelector('#close-direct-val');
        const divBox = win.querySelector('#close-divergence-box');
        const obsEl = win.querySelector('#close-obs');
        const goBtn = win.querySelector('[data-close-go]');

        function recalcDenom() {
          let total = 0;
          for (const d of BRL_DENOMINATIONS) {
            total += d.val * Math.max(0, Math.floor(Number(denomQty[d.val] || 0)));
          }
          total = Math.round((total + Number.EPSILON) * 100) / 100;
          sumEl.textContent = formatMoney(total);
        }

        for (const inp of win.querySelectorAll('[data-denom]')) {
          inp.addEventListener('input', () => {
            denomQty[inp.getAttribute('data-denom')] = Number(inp.value || 0);
            recalcDenom();
          });
        }
        directEl.addEventListener('input', () => { directContado = directEl.value; });

        win.querySelector('[data-close-cancel]').addEventListener('click', () => ModalManager.closeTop());

        goBtn.addEventListener('click', async () => {
          goBtn.disabled = true;
          const hasAnyDenom = Object.values(denomQty).some((q) => Number(q) > 0);
          const payload = {
            contagem_denominacoes: hasAnyDenom ? denomQty : undefined,
            contagem_cega_especie: !hasAnyDenom ? Number(directContado === '' ? 0 : directContado) : undefined,
            conferencia_pix_ok: win.querySelector('#close-pix-ok').checked,
            conferencia_cartao_ok: win.querySelector('#close-card-ok').checked,
            observacoes: obsEl.value.trim()
          };
          try {
            const res = await global.CTI_API.post('/api/cash/close', payload);
            ctrl.markClean();
            ctrl.close();
            Toast.show(`Caixa #${res.sessao.id} fechado com sucesso.`, 'ok');
            if (onDone) onDone(res);
          } catch (err) {
            if (err.payload && err.payload.code === 'JUSTIFICATIVA_QUEBRA_OBRIGATORIA') {
              divergence = err.payload;
              divBox.className = 'warranty-alert-box';
              divBox.innerHTML = `
                <div>
                  <strong>Diferenca detectada!</strong>
                  <div>Esperado: <span class="mono">${formatMoney(divergence.esperado_especie)}</span> | Contado: <span class="mono">${formatMoney(divergence.contado_especie)}</span> | Diferenca: <strong class="mono">${formatMoney(divergence.quebra_sobra)}</strong></div>
                </div>
              `;
              obsEl.focus();
            }
            Toast.show(err.message, 'danger');
            goBtn.disabled = false;
          }
        });
      }
    });
  }

  global.CTI_MODAL_CASH = {
    openOpenShiftModal,
    openMovementModal,
    openBlindCloseModal
  };
})(window);
