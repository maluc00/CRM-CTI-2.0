(function attachOsCheckinParts(global) {
  'use strict';

  const CACHE_TTL_MS = 5 * 60 * 1000;
  const SHARE_WPP_KEY = 'cti_checkin_share_wpp';
  const catalogCache = new Map();
  const attrCache = new Map();
  let wsInvalidationBound = false;

  const formatMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`);
  const fmtInp = (v) => (Number(v || 0) > 0 && global.CTI_FMT ? global.CTI_FMT.formatMoneyInput(v) : '');

  function clearCache() {
    catalogCache.clear();
    attrCache.clear();
  }

  function ensureWsInvalidation() {
    if (wsInvalidationBound || !global.CTI_STATE?.onWsEvent) return;
    wsInvalidationBound = true;
    global.CTI_STATE.onWsEvent((msg) => {
      if (!msg) return;
      if (msg.type === 'catalog:updated' || msg.type === 'state:refresh') {
        clearCache();
      }
    });
  }

  function mapCatalogResponse(catData) {
    return [
      ...(catData?.itens || []).map((i) => ({
        value: `I:${i.id}`,
        label: `${i.abreviacao_balcao} - ${i.nome_tecnico}`,
        shortLabel: i.abreviacao_balcao || i.nome_tecnico,
        meta: formatMoney(i.preco_venda),
        raw: i,
        kind: 'ITEM'
      })),
      ...(catData?.combos || []).map((c) => ({
        value: `C:${c.id}`,
        label: `[Combo] ${c.nome}`,
        shortLabel: c.nome,
        meta: formatMoney(c.preco_combo),
        raw: c,
        kind: 'COMBO'
      }))
    ];
  }

  function getCachedCatalog(dominio) {
    ensureWsInvalidation();
    const hit = catalogCache.get(dominio);
    if (!hit) return null;
    if (Date.now() - hit.ts > CACHE_TTL_MS) {
      catalogCache.delete(dominio);
      return null;
    }
    return hit.items.slice();
  }

  async function fetchCatalog(dominio, force = false) {
    ensureWsInvalidation();
    if (!force) {
      const cached = getCachedCatalog(dominio);
      if (cached) return cached;
    }
    const catData = await global.CTI_API.get(`/api/catalog/lookup?dominio=${encodeURIComponent(dominio)}&limit=30`);
    const items = mapCatalogResponse(catData);
    catalogCache.set(dominio, { items, ts: Date.now() });
    return items.slice();
  }

  function putCatalogItem(dominio, item) {
    const entry = catalogCache.get(dominio);
    const mapped = {
      value: `I:${item.id}`,
      label: `${item.abreviacao_balcao} - ${item.nome_tecnico}`,
      shortLabel: item.abreviacao_balcao || item.nome_tecnico,
      meta: formatMoney(item.preco_venda),
      raw: item,
      kind: 'ITEM'
    };
    if (entry) {
      entry.items.unshift(mapped);
      entry.ts = Date.now();
    }
    return mapped;
  }

  function getCachedAttr(categoria, dominio) {
    ensureWsInvalidation();
    const key = `${categoria}:${dominio}`;
    const hit = attrCache.get(key);
    if (!hit) return null;
    if (Date.now() - hit.ts > CACHE_TTL_MS) {
      attrCache.delete(key);
      return null;
    }
    return hit.data;
  }

  async function fetchAttr(categoria, dominio) {
    ensureWsInvalidation();
    const cached = getCachedAttr(categoria, dominio);
    if (cached) return cached;
    const data = await global.CTI_API.get(`/api/catalog/attributes?categoria=${encodeURIComponent(categoria)}&dominio=${encodeURIComponent(dominio)}`);
    attrCache.set(`${categoria}:${dominio}`, { data, ts: Date.now() });
    return data;
  }

  function invalidateAttr(categoria, dominio) {
    attrCache.delete(`${categoria}:${dominio}`);
  }

  function loadShareWppPref() {
    try {
      const raw = global.localStorage?.getItem(SHARE_WPP_KEY);
      if (raw === null || raw === undefined) return true;
      return raw === '1' || raw === 'true';
    } catch (_err) {
      return true;
    }
  }

  function saveShareWppPref(val) {
    try {
      global.localStorage?.setItem(SHARE_WPP_KEY, val ? '1' : '0');
    } catch (_err) {
      // Ignora indisponibilidade de storage local
    }
  }

  function renderQuickChipsHtml(catalogItems) {
    const { escapeHtml } = global.CTI_UI;
    const top = (catalogItems || []).slice(0, 6);
    if (top.length === 0) return '';
    return `
      <div class="chip-grid" style="margin-bottom:6px;" id="chk-quick-chips">
        ${top.map((it) => `
          <button type="button" class="chip-btn" data-quick-add="${escapeHtml(it.value)}" title="${escapeHtml(it.label)} (${escapeHtml(it.meta || '')})">
            ${escapeHtml((it.shortLabel || it.label).slice(0, 22))} <span class="mono" style="opacity:0.75;">${escapeHtml(it.meta || '')}</span>
          </button>
        `).join('')}
      </div>
    `;
  }

  function renderQuickNewItemHtml(open, nameVal, priceVal) {
    if (!open) return '';
    const { escapeHtml } = global.CTI_UI;
    return `
      <div class="card card-pad" id="chk-inline-new-box" style="margin-bottom:8px; background:var(--bg-elevated); display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
        <input id="chk-new-item-name" class="form-control" type="text" placeholder="Nome do serviço ou produto" value="${escapeHtml(nameVal || '')}" style="flex:1 1 170px; min-height:34px;" />
        <input id="chk-new-item-price" class="form-control mono" type="text" inputmode="decimal" data-mask="money" placeholder="0,00" value="${escapeHtml(priceVal || '')}" style="width:108px; min-height:34px;" />
        <button type="button" class="btn btn-sm btn-accent" id="btn-new-item-save">Adicionar</button>
        <button type="button" class="btn btn-sm btn-ghost" id="btn-new-item-cancel">Cancelar</button>
      </div>
    `;
  }

  function renderCartHtml(cart) {
    const { escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    if (!cart || cart.length === 0) {
      return '<p class="form-hint">Use os atalhos ou o Spotlight acima para adicionar serviços ou produtos.</p>';
    }
    return cart.map((c, idx) => `
      <div class="cart-line">
        <div class="cart-line-meta">
          <strong>${escapeHtml(c.descricao)}</strong>
          <div style="display:flex; align-items:center; gap:6px; margin-top:2px;">
            <span class="form-hint">Unit.:</span>
            <input type="text" inputmode="decimal" data-mask="money" class="form-control mono" style="width:88px; min-height:26px; padding:2px 6px; font-size:12px;" value="${escapeHtml(fmtInp(c.valor_unitario) || '0,00')}" data-cart-price="${idx}" aria-label="Preço unitário" />
          </div>
        </div>
        <div class="cart-line-controls" style="gap:4px;">
          <button type="button" class="btn btn-sm btn-ghost btn-icon" data-cart-dec="${idx}" aria-label="Diminuir quantidade" style="width:28px; min-height:28px; padding:0;">-</button>
          <input type="number" class="form-control mono" style="width:54px; min-height:28px; padding:2px 6px; text-align:center;" min="1" step="1" value="${c.quantidade}" data-cart-qty="${idx}" aria-label="Quantidade" />
          <button type="button" class="btn btn-sm btn-ghost btn-icon" data-cart-inc="${idx}" aria-label="Aumentar quantidade" style="width:28px; min-height:28px; padding:0;">+</button>
          <span class="mono" style="min-width:74px; text-align:right;" data-cart-line-total="${idx}"><strong>${formatMoney(Number(c.valor_unitario) * Number(c.quantidade))}</strong></span>
          <button type="button" class="btn btn-sm btn-ghost btn-icon" data-cart-del="${idx}" aria-label="Remover item"><span class="icon">${icon('close')}</span></button>
        </div>
      </div>
    `).join('');
  }

  function renderPendingPhotosHtml(pendingPhotos) {
    const { icon } = global.CTI_ICONS;
    if (!pendingPhotos || pendingPhotos.length === 0) return '';
    return `
      <div class="photo-strip">
        ${pendingPhotos.map((ph, idx) => `
          <div class="photo-thumb" style="position:relative;">
            <img src="${ph.content_base64}" alt="Foto Antes ${idx + 1}" />
            <span class="photo-thumb-tag">ANTES #${idx + 1}</span>
            <button type="button" class="btn btn-sm btn-icon btn-danger" data-del-pending-photo="${idx}" aria-label="Remover foto" style="position:absolute; top:3px; right:3px; width:22px; min-height:22px; padding:0;">
              <span class="icon" style="width:12px; height:12px;">${icon('close')}</span>
            </button>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderExpressQuickBarHtml(s) {
    const { escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    const showObs = Boolean(s.showQuickObs || s.obsVal);
    return `
      <div style="display:flex; flex-direction:column; gap:8px;">
        <div class="module-actions" style="gap:6px; flex-wrap:wrap;">
          <input id="chk-photo-antes-express" type="file" accept="image/*" capture="environment" style="display:none;" />
          <button type="button" class="chip-btn" id="chk-express-photo-btn"><span class="icon" style="width:13px; height:13px;">${icon('plus')}</span> Foto</button>
          <button type="button" class="chip-btn ${showObs ? 'is-active' : ''}" id="chk-express-obs-toggle">+ Obs</button>
          ${s.pendingPhotos.length > 0 ? `<span class="form-hint">${s.pendingPhotos.length} foto(s) anexada(s)</span>` : ''}
        </div>
        ${showObs ? `<input id="chk-obs" class="form-control" type="text" value="${escapeHtml(s.obsVal)}" placeholder="Observação rápida da OS ou bancada..." />` : ''}
        ${renderPendingPhotosHtml(s.pendingPhotos)}
      </div>
    `;
  }

  function renderFullDetailsHtml(s) {
    const { escapeHtml } = global.CTI_UI;
    return `
      <div class="disclosure-box">
        <div class="disclosure-body" style="margin-top:0;">
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="chk-marca">Marca / Modelo</label>
              <input id="chk-marca" class="form-control" type="text" value="${escapeHtml(s.marcaVal)}" placeholder="Ex: Ray-Ban RB3025" />
            </div>
            <div class="form-group">
              <label class="form-label" for="chk-medida">Medida (Aro-Ponte-Haste)</label>
              <input id="chk-medida" class="form-control mono" type="text" value="${escapeHtml(s.medidaVal)}" placeholder="Ex: 52-18-140" />
            </div>
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label">Material da Peça (Auto-aprendizado)</label>
              <div id="chk-material-spot" data-morph-skip="true"></div>
            </div>
            <div class="form-group">
              <label class="form-label" for="chk-localizador">Localizador / Gaveta</label>
              <input id="chk-localizador" class="form-control mono" type="text" value="${escapeHtml(s.localizadorVal)}" placeholder="Ex: Gaveta B-04" />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Locais da Avaria</label>
            <div class="chip-grid">
              ${(s.locAttrs?.attributes || []).slice(0, 12).map((a) => `
                <button type="button" class="chip-btn ${s.selectedLocais.includes(a.valor) ? 'is-active' : ''}" data-loc-chip="${escapeHtml(a.valor)}">${escapeHtml(a.valor)}</button>
              `).join('')}
            </div>
          </div>
          ${s.dominio === 'OPTICA' ? `
            <div class="grid-2">
              <div class="form-group">
                <label class="form-label" for="chk-tipo-lente">Tipo de Lente</label>
                <select id="chk-tipo-lente" class="form-select">
                  ${[['N/A', 'Não se aplica'], ['MULTIFOCAL', 'Multifocal'], ['VISAO_SIMPLES', 'Visão Simples'], ['SOLAR', 'Solar'], ['SEM_LENTE', 'Sem Lente']].map(([v, l]) => `<option value="${v}" ${s.tipoLenteVal === v ? 'selected' : ''}>${l}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="chk-sla">Prazo / SLA</label>
                <select id="chk-sla" class="form-select">
                  ${[['PADRAO', 'Padrão'], ['URGENTE', 'Urgente'], ['AGENDADO', 'Agendado']].map(([v, l]) => `<option value="${v}" ${s.slaVal === v ? 'selected' : ''}>${l}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">Estado das Lentes (Resguardo técnico)</label>
              <div class="chip-grid">
                ${(s.lenAttrs?.attributes || []).map((a) => `
                  <button type="button" class="chip-btn ${s.selectedLentes.includes(a.valor) ? 'is-active' : ''}" data-len-chip="${escapeHtml(a.valor)}">${escapeHtml(a.valor)}</button>
                `).join('')}
              </div>
            </div>
          ` : ''}
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label" for="chk-obs">Observações Técnicas</label>
              <input id="chk-obs" class="form-control" type="text" value="${escapeHtml(s.obsVal)}" placeholder="Notas de bancada" />
            </div>
            <div class="form-group">
              <label class="form-label" for="chk-photo-antes">Foto Antes (WebP comprimida)</label>
              <input id="chk-photo-antes" class="form-control" type="file" accept="image/*" capture="environment" />
            </div>
          </div>
          ${renderPendingPhotosHtml(s.pendingPhotos)}
          <div class="module-actions">
            <label class="chip-btn ${s.coletaEntrega ? 'is-active' : ''}">
              <input type="checkbox" id="chk-coleta" ${s.coletaEntrega ? 'checked' : ''} style="display:none;" /> Coleta/Entrega
            </label>
            ${s.coletaEntrega ? `<input id="chk-taxa-deliv" class="form-control mono" style="width:120px;" type="text" inputmode="decimal" data-mask="money" placeholder="Taxa 0,00" value="${escapeHtml(fmtInp(s.taxaEntrega))}" />` : ''}
          </div>
        </div>
      </div>
    `;
  }

  function renderModeBarHtml({ mode, dominio, isHybrid }) {
    return `
      <div class="module-actions" style="justify-content:space-between;">
        <div class="segmented">
          <button type="button" class="segmented-btn ${mode === 'EXPRESS' ? 'is-active' : ''}" data-chk-mode="EXPRESS">Express</button>
          <button type="button" class="segmented-btn ${mode === 'COMPLETO' ? 'is-active' : ''}" data-chk-mode="COMPLETO">Completo</button>
          <button type="button" class="segmented-btn ${mode === 'LOTE' ? 'is-active' : ''}" data-chk-mode="LOTE">Lote Rápido</button>
        </div>
        ${isHybrid ? `
          <div class="segmented">
            <button type="button" class="segmented-btn ${dominio === 'OPTICA' ? 'is-active' : ''}" data-chk-dom="OPTICA">Óptica</button>
            <button type="button" class="segmented-btn ${dominio === 'CUTELARIA' ? 'is-active' : ''}" data-chk-dom="CUTELARIA">Cutelaria</button>
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderBatchModeHtml(batchRows) {
    const { escapeHtml } = global.CTI_UI;
    return `
      <p class="form-hint">Planilha express para entradas rápidas já quitadas/entregues no balcão.</p>
      <div class="cart-list" id="chk-batch-list">
        ${batchRows.map((r, i) => `
          <div class="cart-line">
            <input type="text" class="form-control" placeholder="Serviço / peça" value="${escapeHtml(r.descricao)}" data-batch-desc="${i}" />
            <input type="number" class="form-control mono" style="width:76px;" min="1" value="${r.quantidade}" data-batch-qty="${i}" />
            <input type="text" inputmode="decimal" data-mask="money" class="form-control mono" style="width:96px;" placeholder="0,00" value="${escapeHtml(fmtInp(r.valor_unitario))}" data-batch-val="${i}" />
          </div>
        `).join('')}
      </div>
      <div class="module-actions" style="justify-content:space-between;">
        <button type="button" class="btn btn-sm" id="btn-add-batch-row">+ Linha</button>
        <div class="form-group" style="width:180px;">
          <select id="chk-batch-pay" class="form-select">
            <option value="PIX">PIX</option>
            <option value="ESPECIE">Espécie</option>
            <option value="CARTAO_DEBITO">Débito</option>
            <option value="CARTAO_CREDITO">Crédito</option>
          </select>
        </div>
      </div>
    `;
  }

  function renderClientBlockHtml(s) {
    const { escapeHtml } = global.CTI_UI;
    const isLocked = Boolean(s.selectedClient && !s.avulso);
    return `
      <div class="grid-2">
        <div class="form-group">
          <label class="form-label" for="chk-client-phone">WhatsApp / Telefone</label>
          <input id="chk-client-phone" class="form-control mono" type="tel" inputmode="tel" maxlength="16" data-mask="phone" autocomplete="off" placeholder="(11) 99999-9999" value="${escapeHtml(s.phoneVal)}" ${s.avulso ? 'disabled' : ''} data-autofocus />
        </div>
        <div class="form-group">
          <label class="form-label" for="chk-client-nome">Nome do Cliente ${isLocked ? '<span id="chk-client-badge" class="badge badge-accent" style="margin-left:6px;">Cadastrado</span>' : ''}</label>
          <input id="chk-client-nome" class="form-control" type="text" placeholder="Nome completo" value="${escapeHtml(s.nomeVal)}" ${s.avulso ? 'disabled' : ''} ${isLocked ? 'readonly style="background:var(--bg-subtle); cursor:not-allowed;"' : ''} />
        </div>
      </div>
      <div class="module-actions" style="justify-content:space-between; flex-wrap:wrap;">
        <div class="module-actions" style="gap:6px;">
          <label class="chip-btn ${s.avulso ? 'is-active' : ''}" style="display:inline-flex; align-items:center; gap:6px;"><input type="checkbox" id="chk-avulso" ${s.avulso ? 'checked' : ''} style="display:none;" /><span>Atendimento Avulso</span></label>
          ${isLocked ? `<button type="button" class="btn btn-sm btn-ghost" id="chk-unlock-client">Trocar cliente</button>` : ''}
          ${isLocked && s.lastFrame ? `<button type="button" class="btn btn-sm" id="chk-use-last-frame">Usar Armação Anterior (${escapeHtml(s.lastFrame.marca_modelo || s.lastFrame.material_peca)})</button>` : ''}
        </div>
        <div id="chk-warranty-box" class="warranty-alert-box ${s.warranties.length > 0 ? '' : 'hidden'}">${s.warranties.length > 0 ? `<span>Garantia ativa: ${escapeHtml(s.warranties[0].codigo_os)} (${escapeHtml(s.warranties[0].marca_modelo || 'serviço recente')})</span>` : ''}</div>
      </div>
    `;
  }

  function renderPaymentBlockHtml(s) {
    const { escapeHtml } = global.CTI_UI;
    return `
      <div class="card card-pad" style="background:var(--bg-elevated); display:flex; flex-direction:column; gap:10px;">
        <div class="module-actions" style="justify-content:space-between; flex-wrap:wrap; gap:8px;">
          <div class="segmented">
            <button type="button" class="segmented-btn ${s.payMode === 'RETIRADA' ? 'is-active' : ''}" data-pay-mode="RETIRADA">Na Retirada</button>
            <button type="button" class="segmented-btn ${s.payMode === 'SINAL' ? 'is-active' : ''}" data-pay-mode="SINAL">Sinal</button>
            <button type="button" class="segmented-btn ${s.payMode === 'QUITADO' ? 'is-active' : ''}" data-pay-mode="QUITADO">Quitado</button>
          </div>
          ${s.discExpanded ? `
            <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
              <select id="chk-disc-type" class="form-select" style="width:86px; min-height:32px; padding:4px 8px;">
                <option value="VALOR" ${s.discType === 'VALOR' ? 'selected' : ''}>R$</option>
                <option value="PERCENTUAL" ${s.discType === 'PERCENTUAL' ? 'selected' : ''}>%</option>
              </select>
              <input id="chk-disc-val" class="form-control mono" style="width:88px; min-height:32px;" ${s.discType === 'PERCENTUAL' ? `type="number" step="0.1" min="0" max="100" placeholder="%" value="${s.discVal}"` : `type="text" inputmode="decimal" data-mask="money" placeholder="0,00" value="${escapeHtml(fmtInp(s.discVal))}"`} />
              <button type="button" class="chip-btn ${s.discType === 'PERCENTUAL' && Number(s.discVal) === 10 && !s.courtesy ? 'is-active' : ''}" id="chk-disc10-btn">10% PIX/Dinheiro</button>
              <button type="button" class="chip-btn ${s.courtesy ? 'is-active' : ''}" id="chk-courtesy-btn">Cortesia</button>
            </div>
          ` : `<button type="button" class="chip-btn" id="chk-toggle-disc">+ Desconto / Cortesia</button>`}
        </div>
        ${s.payMode !== 'RETIRADA' ? `
          <div style="display:flex; flex-direction:column; gap:8px;">
            ${s.payMode === 'SINAL' ? `<div class="module-actions"><label class="form-label" style="margin:0;">Valor do Sinal (R$):</label><input id="chk-pay-val" class="form-control mono" style="width:130px;" type="text" inputmode="decimal" data-mask="money" value="${escapeHtml(fmtInp(s.payValue))}" placeholder="0,00" /></div>` : ''}
            <div id="chk-pay-widget-mount"></div>
          </div>
        ` : ''}
        <div class="list-card-top">
          <div class="module-actions">
            <label class="chip-btn ${s.sendBench ? 'is-active' : ''}"><input type="checkbox" id="chk-send-bench" ${s.sendBench ? 'checked' : ''} style="display:none;" /> Enviar direto para Produção</label>
            <label class="chip-btn ${s.printOnSave ? 'is-active' : ''}"><input type="checkbox" id="chk-print-save" ${s.printOnSave ? 'checked' : ''} style="display:none;" /> Imprimir ao salvar</label>
            ${!s.avulso ? `<label class="chip-btn ${s.shareWppImg ? 'is-active' : ''}"><input type="checkbox" id="chk-share-wpp" ${s.shareWppImg ? 'checked' : ''} style="display:none;" /> Comprovante WPP</label>` : ''}
          </div>
          <div class="mono">Total: <strong id="chk-total-val">${formatMoney(s.total)}</strong> | Saldo: <strong id="chk-saldo-val"></strong></div>
        </div>
      </div>
    `;
  }

  async function uploadPendingPhotos(osId, pendingPhotos) {
    if (!pendingPhotos || pendingPhotos.length === 0) return 0;
    const results = await Promise.allSettled(
      pendingPhotos.map((ph) => global.CTI_API.post(`/api/os/${osId}/fotos`, ph))
    );
    return results.filter((r) => r.status === 'rejected').length;
  }

  function validateBeforeSave({ mode, batchRows, cart, avulso, selectedClient, phoneVal, nomeVal }) {
    if (mode === 'LOTE') {
      const validRows = batchRows.filter((r) => r.descricao.trim() && Number(r.valor_unitario) >= 0);
      if (validRows.length === 0) return { ok: false, msg: 'Informe ao menos um item no Lote Rápido.' };
      return { ok: true, validRows };
    }
    if (!cart || cart.length === 0) {
      return { ok: false, msg: 'Adicione ao menos um serviço ou produto na OS.', focus: 'item' };
    }
    const phoneDigits = String(phoneVal || '').replace(/\D/g, '');
    if (!avulso && !selectedClient && phoneDigits.length < 8 && String(nomeVal || '').trim().length < 2) {
      return { ok: false, msg: 'Informe o telefone ou nome do cliente (ou marque Atendimento Avulso).', focus: 'phone' };
    }
    return { ok: true };
  }

  global.CTI_CHECKIN_PARTS = {
    clearCache,
    getCachedCatalog,
    fetchCatalog,
    putCatalogItem,
    getCachedAttr,
    fetchAttr,
    invalidateAttr,
    loadShareWppPref,
    saveShareWppPref,
    uploadPendingPhotos,
    validateBeforeSave,
    renderModeBarHtml,
    renderBatchModeHtml,
    renderClientBlockHtml,
    renderQuickChipsHtml,
    renderQuickNewItemHtml,
    renderCartHtml,
    renderPendingPhotosHtml,
    renderExpressQuickBarHtml,
    renderFullDetailsHtml,
    renderPaymentBlockHtml
  };
})(window);
