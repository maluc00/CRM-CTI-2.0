(function attachCatalogRenderers(global) {
  'use strict';

  const TIPO_LABELS = { SERVICO: 'Serviço', PRODUTO: 'Produto', INSUMO: 'Insumo' };
  const MOV_LABELS = {
    ENTRADA_COMPRA: 'Compra',
    BAIXA_BOM: 'Uso em OS',
    VENDA_PDV: 'Venda PDV',
    AJUSTE_MANUAL: 'Ajuste manual',
    ESTORNO: 'Estorno',
    ESTORNO_OS: 'Estorno OS',
    ESTORNO_PDV: 'Estorno PDV'
  };

  const fmtMoney = (v) => (global.CTI_FMT ? global.CTI_FMT.formatBrl(v) : `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`);
  const fmtDateTime = (v) => (global.CTI_FMT ? global.CTI_FMT.formatDateTimeBr(v) : String(v || '-').slice(0, 16));
  const fmtPct = (v) => `${Number(v || 0).toFixed(1).replace('.', ',')}%`;

  function thumbHtml(url, alt, large = false) {
    const { escapeHtml } = global.CTI_UI;
    const { icon } = global.CTI_ICONS;
    if (url) {
      const cls = large ? 'cat-card-photo' : 'cat-thumb';
      return `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt || '')}" class="${cls}" data-zoom-img="${escapeHtml(url)}" data-zoom-title="${escapeHtml(alt || '')}" />`;
    }
    return `<span class="${large ? 'cat-card-photo-empty' : 'cat-thumb-empty'}">${icon('image')}</span>`;
  }

  function renderServicos(list, cols, sort, mode) {
    const { escapeHtml } = global.CTI_UI;
    const { renderSortHeader } = global.CTI_CATALOG_CTRL;
    const { icon } = global.CTI_ICONS;

    if (mode === 'cards') {
      return `<div class="cat-cards-grid">${list.map((s) => `
        <article class="cat-item-card">
          <div class="cat-item-card-head">
            ${cols.has('foto') ? thumbHtml(s.foto_ativa_url, s.nome_tecnico, true) : ''}
            <div style="min-width:0; flex:1;">
              ${cols.has('sku') ? `<span class="eyebrow mono">${escapeHtml(s.codigo_sku)}</span>` : ''}
              <div><strong>${escapeHtml(s.nome_tecnico)}</strong></div>
              ${cols.has('abrev') ? `<div class="form-hint">${escapeHtml(s.abreviacao_balcao)}</div>` : ''}
            </div>
            ${cols.has('margem') ? `<span class="badge ${s.margem_pct >= 60 ? 'badge-ok' : 'badge-warn'} mono">${fmtPct(s.margem_pct)}</span>` : ''}
          </div>
          <div class="cat-card-meta mono">
            ${cols.has('preco') ? `<span>Preço: <strong>${fmtMoney(s.preco_venda)}</strong></span>` : ''}
            ${cols.has('custo') ? `<span>Custo: ${fmtMoney(s.custo_efetivo)}</span>` : ''}
            ${cols.has('giro_30d') ? `<span>30d: ${s.giro_30d}x</span>` : ''}
            ${cols.has('garantia') ? `<span>Gar.: ${s.garantia_dias}d</span>` : ''}
            ${cols.has('tempo') ? `<span>Tempo: ${s.sla_padrao_minutos}m</span>` : ''}
          </div>
          ${cols.has('materiais') ? `<div class="form-hint">Materiais: ${s.bom_itens.map((b) => `${b.quantidade_consumida}x ${escapeHtml(b.insumo_abrev)}`).join(', ') || 'Nenhum'}</div>` : ''}
          <div class="list-card-actions">
            <button type="button" class="btn btn-sm" data-hist-cat="${s.id}"><span class="icon">${icon('history')}</span><span>Histórico</span></button>
            <button type="button" class="btn btn-sm btn-accent" data-edit-cat="${s.id}">Editar</button>
          </div>
        </article>
      `).join('') || '<div class="empty-state"><strong>Nenhum serviço encontrado</strong><span>Ajuste a busca ou cadastre um novo item.</span></div>'}</div>`;
    }

    if (mode === 'compact') {
      return `<div class="cat-compact-list">${list.map((s) => `
        <div class="cat-compact-row">
          <div class="cat-item-cell">
            ${cols.has('foto') ? thumbHtml(s.foto_ativa_url, s.nome_tecnico, false) : ''}
            <div><strong>${escapeHtml(s.nome_tecnico)}</strong>${cols.has('sku') ? ` <span class="form-hint mono">${escapeHtml(s.codigo_sku)}</span>` : ''}</div>
          </div>
          <div class="cat-compact-metrics mono">
            ${cols.has('preco') ? `<strong>${fmtMoney(s.preco_venda)}</strong>` : ''}
            ${cols.has('custo') ? `<span class="form-hint">Custo ${fmtMoney(s.custo_efetivo)}</span>` : ''}
            ${cols.has('margem') ? `<span class="badge ${s.margem_pct >= 60 ? 'badge-ok' : 'badge-warn'}">${fmtPct(s.margem_pct)}</span>` : ''}
            <button type="button" class="btn btn-sm" data-hist-cat="${s.id}">Histórico</button>
            <button type="button" class="btn btn-sm" data-edit-cat="${s.id}">Editar</button>
          </div>
        </div>
      `).join('') || '<div class="empty-state" style="padding:20px;"><strong>Nenhum serviço encontrado</strong></div>'}</div>`;
    }

    return `<div class="table-wrap"><table class="data-table"><thead><tr>
      ${cols.has('sku') ? `<th>${renderSortHeader('Código', 'sku', sort)}</th>` : ''}
      <th>${renderSortHeader('Serviço', 'nome', sort)}</th>
      ${cols.has('abrev') ? '<th>Balcão</th>' : ''}
      ${cols.has('preco') ? `<th>${renderSortHeader('Preço', 'preco', sort)}</th>` : ''}
      ${cols.has('custo') ? `<th>${renderSortHeader('Custo', 'custo', sort)}</th>` : ''}
      ${cols.has('margem') ? `<th>${renderSortHeader('Margem', 'margem', sort)}</th>` : ''}
      ${cols.has('materiais') ? '<th>Materiais usados</th>' : ''}
      ${cols.has('giro_30d') ? `<th>${renderSortHeader('30d', 'giro_30d', sort)}</th>` : ''}
      ${cols.has('garantia') ? '<th>Garantia</th>' : ''}
      ${cols.has('tempo') ? '<th>Tempo</th>' : ''}
      <th>Ações</th>
    </tr></thead><tbody>
      ${list.map((s) => `<tr>
        ${cols.has('sku') ? `<td class="mono">${escapeHtml(s.codigo_sku)}</td>` : ''}
        <td><div class="cat-item-cell">${cols.has('foto') ? thumbHtml(s.foto_ativa_url, s.nome_tecnico, false) : ''}<strong>${escapeHtml(s.nome_tecnico)}</strong></div></td>
        ${cols.has('abrev') ? `<td class="form-hint">${escapeHtml(s.abreviacao_balcao)}</td>` : ''}
        ${cols.has('preco') ? `<td class="mono">${fmtMoney(s.preco_venda)}</td>` : ''}
        ${cols.has('custo') ? `<td class="mono">${fmtMoney(s.custo_efetivo)}</td>` : ''}
        ${cols.has('margem') ? `<td><span class="badge ${s.margem_pct >= 60 ? 'badge-ok' : 'badge-warn'} mono">${fmtPct(s.margem_pct)}</span></td>` : ''}
        ${cols.has('materiais') ? `<td class="form-hint">${s.bom_itens.map((b) => `${b.quantidade_consumida}x ${escapeHtml(b.insumo_abrev)}`).join(', ') || '-'}</td>` : ''}
        ${cols.has('giro_30d') ? `<td class="mono">${s.giro_30d}x</td>` : ''}
        ${cols.has('garantia') ? `<td class="mono">${s.garantia_dias}d</td>` : ''}
        ${cols.has('tempo') ? `<td class="mono">${s.sla_padrao_minutos}m</td>` : ''}
        <td><div class="module-actions"><button type="button" class="btn btn-sm" data-hist-cat="${s.id}" title="Histórico e Fotos">Histórico</button><button type="button" class="btn btn-sm" data-edit-cat="${s.id}">Editar</button></div></td>
      </tr>`).join('') || '<tr><td colspan="11" class="form-hint">Nenhum serviço encontrado.</td></tr>'}
    </tbody></table></div>`;
  }

  function renderEstoque(list, cols, sort, mode) {
    const { escapeHtml } = global.CTI_UI;
    const { renderSortHeader } = global.CTI_CATALOG_CTRL;
    const { icon } = global.CTI_ICONS;
    const cap = (s) => Math.max(0, Number(s.estoque_atual || 0)) * Number(s.custo_medio_ponderado || 0);

    if (mode === 'cards') {
      return `<div class="cat-cards-grid">${list.map((s) => `
        <article class="cat-item-card">
          <div class="cat-item-card-head">
            ${cols.has('foto') ? thumbHtml(s.foto_ativa_url, s.nome_tecnico, true) : ''}
            <div style="min-width:0; flex:1;">
              ${cols.has('sku') ? `<span class="eyebrow mono">${escapeHtml(s.codigo_sku)}</span>` : ''}
              <div><strong>${escapeHtml(s.nome_tecnico)}</strong></div>
              ${cols.has('tipo') ? `<span class="badge">${escapeHtml(TIPO_LABELS[s.tipo] || s.tipo)}</span>` : ''}
            </div>
            ${cols.has('estoque') ? `<span class="badge ${s.alerta_ruptura ? 'badge-danger' : 'badge-ok'} mono">${s.estoque_atual} ${escapeHtml(s.unidade)}</span>` : ''}
          </div>
          <div class="cat-card-meta mono">
            ${cols.has('minimo') ? `<span>Mín.: ${s.estoque_minimo}</span>` : ''}
            ${cols.has('custo') ? `<span>Custo méd.: ${fmtMoney(s.custo_medio_ponderado)}</span>` : ''}
            ${cols.has('preco') ? `<span>Venda: ${s.tipo === 'PRODUTO' ? fmtMoney(s.preco_venda) : 'Uso interno'}</span>` : ''}
            ${cols.has('capital') ? `<span>Capital: ${fmtMoney(cap(s))}</span>` : ''}
            ${cols.has('giro_30d') ? `<span>Saídas 30d: ${s.giro_30d}</span>` : ''}
          </div>
          <div class="list-card-actions">
            <button type="button" class="btn btn-sm" data-hist-cat="${s.id}"><span class="icon">${icon('history')}</span><span>Histórico</span></button>
            <button type="button" class="btn btn-sm" data-adj-cat="${s.id}">Ajustar</button>
            <button type="button" class="btn btn-sm btn-accent" data-edit-cat="${s.id}">Editar</button>
          </div>
        </article>
      `).join('') || '<div class="empty-state"><strong>Nenhum item encontrado</strong><span>Ajuste a busca ou registre uma compra.</span></div>'}</div>`;
    }

    if (mode === 'compact') {
      return `<div class="cat-compact-list">${list.map((s) => `
        <div class="cat-compact-row">
          <div class="cat-item-cell">
            ${cols.has('foto') ? thumbHtml(s.foto_ativa_url, s.nome_tecnico, false) : ''}
            <div><strong>${escapeHtml(s.nome_tecnico)}</strong>${cols.has('sku') ? ` <span class="form-hint mono">${escapeHtml(s.codigo_sku)}</span>` : ''}</div>
          </div>
          <div class="cat-compact-metrics mono">
            ${cols.has('estoque') ? `<span class="badge ${s.alerta_ruptura ? 'badge-danger' : 'badge-ok'}">${s.estoque_atual} ${escapeHtml(s.unidade)}</span>` : ''}
            ${cols.has('custo') ? `<span class="form-hint">${fmtMoney(s.custo_medio_ponderado)}</span>` : ''}
            <button type="button" class="btn btn-sm" data-hist-cat="${s.id}">Histórico</button>
            <button type="button" class="btn btn-sm" data-adj-cat="${s.id}">Ajustar</button>
            <button type="button" class="btn btn-sm" data-edit-cat="${s.id}">Editar</button>
          </div>
        </div>
      `).join('') || '<div class="empty-state" style="padding:20px;"><strong>Nenhum item encontrado</strong></div>'}</div>`;
    }

    return `<div class="table-wrap"><table class="data-table"><thead><tr>
      ${cols.has('sku') ? `<th>${renderSortHeader('Código', 'sku', sort)}</th>` : ''}
      <th>${renderSortHeader('Item', 'nome', sort)}</th>
      ${cols.has('tipo') ? '<th>Tipo</th>' : ''}
      ${cols.has('estoque') ? `<th>${renderSortHeader('Estoque', 'estoque', sort)}</th>` : ''}
      ${cols.has('minimo') ? `<th>${renderSortHeader('Mínimo', 'minimo', sort)}</th>` : ''}
      ${cols.has('custo') ? `<th>${renderSortHeader('Custo médio', 'custo', sort)}</th>` : ''}
      ${cols.has('preco') ? '<th>Venda</th>' : ''}
      ${cols.has('capital') ? `<th>${renderSortHeader('Capital', 'capital', sort)}</th>` : ''}
      ${cols.has('giro_30d') ? `<th>${renderSortHeader('Saídas 30d', 'giro_30d', sort)}</th>` : ''}
      <th>Ações</th>
    </tr></thead><tbody>
      ${list.map((s) => `<tr>
        ${cols.has('sku') ? `<td class="mono">${escapeHtml(s.codigo_sku)}</td>` : ''}
        <td><div class="cat-item-cell">${cols.has('foto') ? thumbHtml(s.foto_ativa_url, s.nome_tecnico, false) : ''}<strong>${escapeHtml(s.nome_tecnico)}</strong></div></td>
        ${cols.has('tipo') ? `<td><span class="badge">${escapeHtml(TIPO_LABELS[s.tipo] || s.tipo)}</span></td>` : ''}
        ${cols.has('estoque') ? `<td class="mono"><span class="badge ${s.alerta_ruptura ? 'badge-danger' : 'badge-ok'}">${s.estoque_atual} ${escapeHtml(s.unidade)}</span></td>` : ''}
        ${cols.has('minimo') ? `<td class="mono">${s.estoque_minimo}</td>` : ''}
        ${cols.has('custo') ? `<td class="mono">${fmtMoney(s.custo_medio_ponderado)}</td>` : ''}
        ${cols.has('preco') ? `<td class="mono">${s.tipo === 'PRODUTO' ? fmtMoney(s.preco_venda) : '<span class="form-hint">Interno</span>'}</td>` : ''}
        ${cols.has('capital') ? `<td class="mono">${fmtMoney(cap(s))}</td>` : ''}
        ${cols.has('giro_30d') ? `<td class="mono">${s.giro_30d}</td>` : ''}
        <td><div class="module-actions"><button type="button" class="btn btn-sm" data-hist-cat="${s.id}">Histórico</button><button type="button" class="btn btn-sm" data-adj-cat="${s.id}">Ajustar</button><button type="button" class="btn btn-sm" data-edit-cat="${s.id}">Editar</button></div></td>
      </tr>`).join('') || '<tr><td colspan="10" class="form-hint">Nenhum produto ou insumo encontrado.</td></tr>'}
    </tbody></table></div>`;
  }

  function renderCombos(list, cols, sort, mode) {
    const { escapeHtml } = global.CTI_UI;
    const { renderSortHeader } = global.CTI_CATALOG_CTRL;

    if (mode === 'table') {
      return `<div class="table-wrap"><table class="data-table"><thead><tr>
        ${cols.has('codigo') ? '<th>Código</th>' : ''}
        <th>${renderSortHeader('Combo', 'nome', sort)}</th>
        ${cols.has('itens') ? '<th>Itens inclusos</th>' : ''}
        ${cols.has('avulso') ? `<th>${renderSortHeader('Avulso', 'avulso', sort)}</th>` : ''}
        ${cols.has('preco') ? `<th>${renderSortHeader('Preço Combo', 'preco', sort)}</th>` : ''}
        ${cols.has('economia') ? `<th>${renderSortHeader('Economia', 'economia', sort)}</th>` : ''}
        ${cols.has('margem') ? `<th>${renderSortHeader('Margem', 'margem', sort)}</th>` : ''}
        <th>Ações</th>
      </tr></thead><tbody>
        ${list.map((c) => `<tr>
          ${cols.has('codigo') ? `<td class="mono">${escapeHtml(c.codigo_combo || '-')}</td>` : ''}
          <td><strong>${escapeHtml(c.nome)}</strong></td>
          ${cols.has('itens') ? `<td class="form-hint">${c.itens.map((i) => `${i.quantidade}x ${escapeHtml(i.abreviacao_balcao)}`).join(' + ')}</td>` : ''}
          ${cols.has('avulso') ? `<td class="mono">${fmtMoney(c.soma_original)}</td>` : ''}
          ${cols.has('preco') ? `<td class="mono"><strong>${fmtMoney(c.preco_combo)}</strong></td>` : ''}
          ${cols.has('economia') ? `<td class="mono">${fmtMoney(c.economia_gerada)}</td>` : ''}
          ${cols.has('margem') ? `<td><span class="badge ${c.margem_liquida_pct >= 30 ? 'badge-ok' : 'badge-warn'} mono">${fmtPct(c.margem_liquida_pct)}</span></td>` : ''}
          <td><div class="module-actions"><button type="button" class="btn btn-sm" data-edit-combo="${c.id}">Editar</button><button type="button" class="btn btn-sm" data-del-combo="${c.id}" style="color:var(--status-danger);">Desativar</button></div></td>
        </tr>`).join('') || '<tr><td colspan="8" class="form-hint">Nenhum combo encontrado.</td></tr>'}
      </tbody></table></div>`;
    }

    return `<div class="${mode === 'compact' ? 'cat-compact-list' : 'cat-cards-grid'}">${list.map((c) => `
      <article class="${mode === 'compact' ? 'cat-compact-row' : 'cat-item-card'}">
        <div style="min-width:0;">
          ${cols.has('codigo') ? `<span class="eyebrow mono">${escapeHtml(c.codigo_combo || '')}</span>` : ''}
          <strong>${escapeHtml(c.nome)}</strong>
          ${cols.has('itens') ? `<div class="form-hint">${c.itens.map((i) => `${i.quantidade}x ${escapeHtml(i.abreviacao_balcao)}`).join(' + ')}</div>` : ''}
        </div>
        <div class="${mode === 'compact' ? 'cat-compact-metrics mono' : 'row-between mono'}" style="flex-wrap:wrap; gap:8px;">
          ${cols.has('avulso') ? `<span class="form-hint">Avulso: ${fmtMoney(c.soma_original)}</span>` : ''}
          ${cols.has('preco') ? `<strong>Combo: ${fmtMoney(c.preco_combo)}</strong>` : ''}
          ${cols.has('economia') ? `<span class="form-hint">Eco: ${fmtMoney(c.economia_gerada)}</span>` : ''}
          ${cols.has('margem') ? `<span class="badge ${c.margem_liquida_pct >= 30 ? 'badge-ok' : 'badge-warn'}">${fmtPct(c.margem_liquida_pct)}</span>` : ''}
          <div class="module-actions"><button type="button" class="btn btn-sm" data-edit-combo="${c.id}">Editar</button><button type="button" class="btn btn-sm" data-del-combo="${c.id}" style="color:var(--status-danger);">Desativar</button></div>
        </div>
      </article>
    `).join('') || '<div class="empty-state" style="padding:20px;"><strong>Nenhum combo ativo</strong><span>Clique em + Combo para criar o primeiro.</span></div>'}</div>`;
  }

  function renderMovs(list, cols, sort, mode) {
    const { escapeHtml } = global.CTI_UI;
    const { renderSortHeader } = global.CTI_CATALOG_CTRL;

    if (mode !== 'table') {
      return `<div class="${mode === 'compact' ? 'cat-compact-list' : 'cat-cards-grid'}">${list.map((m) => `
        <article class="${mode === 'compact' ? 'cat-compact-row' : 'cat-item-card'}">
          <div>
            <strong>${escapeHtml(m.nome_tecnico || m.abreviacao_balcao)}</strong>
            ${cols.has('movimento') ? ` <span class="badge">${escapeHtml(MOV_LABELS[m.tipo_movimento] || m.tipo_movimento)}</span>` : ''}
            ${cols.has('motivo') ? `<div class="form-hint">${escapeHtml(m.observacao || m.codigo_os || '')}</div>` : ''}
          </div>
          <div class="cat-compact-metrics mono">
            ${cols.has('data') ? `<span class="form-hint">${escapeHtml(fmtDateTime(m.criado_em))}</span>` : ''}
            ${cols.has('qtd') ? `<strong>${m.quantidade} ${escapeHtml(m.unidade || '')}</strong>` : ''}
            ${cols.has('saldos') ? `<span class="form-hint">${m.estoque_anterior} -> ${m.estoque_posterior}</span>` : ''}
            ${cols.has('custo') ? `<span>${fmtMoney(m.cmp_novo)}</span>` : ''}
          </div>
        </article>
      `).join('') || '<div class="empty-state" style="padding:20px;"><strong>Sem movimentações</strong><span>Nenhuma entrada ou saída corresponde ao filtro.</span></div>'}</div>`;
    }

    return `<div class="table-wrap"><table class="data-table"><thead><tr>
      ${cols.has('data') ? `<th>${renderSortHeader('Data/Hora', 'criado_em', sort)}</th>` : ''}
      ${cols.has('sku') ? '<th>Código</th>' : ''}
      ${cols.has('item') ? `<th>${renderSortHeader('Item', 'item', sort)}</th>` : ''}
      ${cols.has('movimento') ? `<th>${renderSortHeader('Movimento', 'tipo_movimento', sort)}</th>` : ''}
      ${cols.has('qtd') ? `<th>${renderSortHeader('Qtd', 'quantidade', sort)}</th>` : ''}
      ${cols.has('saldos') ? '<th>Antes -> Depois</th>' : ''}
      ${cols.has('custo') ? `<th>${renderSortHeader('Custo méd.', 'cmp_novo', sort)}</th>` : ''}
      ${cols.has('motivo') ? '<th>Motivo / OS</th>' : ''}
    </tr></thead><tbody>
      ${list.map((m) => `<tr>
        ${cols.has('data') ? `<td class="mono">${escapeHtml(fmtDateTime(m.criado_em))}</td>` : ''}
        ${cols.has('sku') ? `<td class="mono">${escapeHtml(m.codigo_sku || '')}</td>` : ''}
        ${cols.has('item') ? `<td><strong>${escapeHtml(m.nome_tecnico || m.abreviacao_balcao)}</strong></td>` : ''}
        ${cols.has('movimento') ? `<td><span class="badge">${escapeHtml(MOV_LABELS[m.tipo_movimento] || m.tipo_movimento)}</span></td>` : ''}
        ${cols.has('qtd') ? `<td class="mono">${m.quantidade}</td>` : ''}
        ${cols.has('saldos') ? `<td class="mono">${m.estoque_anterior} -> ${m.estoque_posterior}</td>` : ''}
        ${cols.has('custo') ? `<td class="mono">${fmtMoney(m.cmp_novo)}</td>` : ''}
        ${cols.has('motivo') ? `<td class="form-hint">${escapeHtml(m.observacao || m.codigo_os || '')}</td>` : ''}
      </tr>`).join('') || '<tr><td colspan="8" class="form-hint">Sem movimentações para este filtro.</td></tr>'}
    </tbody></table></div>`;
  }

  global.CTI_CATALOG_RENDER = {
    TIPO_LABELS,
    MOV_LABELS,
    renderServicos,
    renderEstoque,
    renderCombos,
    renderMovs
  };
})(window);
