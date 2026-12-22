(function attachThemePicker(global) {
  'use strict';

  function renderHtml(settings = {}) {
    const { escapeHtml } = global.CTI_UI;
    const theme = global.CTI_THEME;
    const curTheme = theme.normalizeThemeMode(settings.theme_mode);
    const custom = settings.ui_custom_theme || {};
    const curRadius = ['sharp', 'balanced', 'round'].includes(custom.radius) ? custom.radius : 'balanced';
    const curDensity = custom.density === 'compact' || settings.switches?.compact_tables ? 'compact' : 'comfortable';
    const yiqInfo = theme.computeLuminance(settings.accent_color || '#0F766E');

    return `
      <input type="hidden" id="cfg-theme" value="${escapeHtml(curTheme)}" />
      <input type="hidden" id="cfg-radius" value="${escapeHtml(curRadius)}" />
      <input type="hidden" id="cfg-density" value="${escapeHtml(curDensity)}" />
      <div class="form-group">
        <span class="form-label">Tema</span>
        <div class="theme-chip-row" role="radiogroup" aria-label="Escolha o tema da oficina">
          ${theme.THEMES.map((t) => `
            <button type="button" class="theme-chip-btn ${curTheme === t.id ? 'is-active' : ''}" data-theme-pick="${t.id}" aria-pressed="${curTheme === t.id ? 'true' : 'false'}" title="${escapeHtml(t.hint)}">
              <span class="theme-chip-dot" style="background:linear-gradient(135deg, ${t.swatches[0]} 50%, ${t.swatches[2]} 50%);"></span>
              <span>${escapeHtml(t.label)}</span>
            </button>
          `).join('')}
        </div>
      </div>

      <div class="form-group">
        <label class="form-label" for="cfg-accent">Cor de Destaque (YIQ: <span id="yiq-val" class="mono">${yiqInfo.luminance}</span>)</label>
        <div class="accent-dots-row">
          ${theme.ACCENT_PRESETS.map((p) => `
            <button type="button" class="accent-dot-btn ${yiqInfo.hex.toUpperCase() === p.hex.toUpperCase() ? 'is-active' : ''}" data-accent-pick="${p.hex}" title="${escapeHtml(p.label)}" aria-label="${escapeHtml(p.label)}" style="background:${p.hex};"></button>
          `).join('')}
          <input id="cfg-accent" type="color" value="${escapeHtml(yiqInfo.hex)}" title="Cor personalizada" style="width:34px; height:26px; border:none; background:none; cursor:pointer; padding:0;" />
          <span id="yiq-preview" class="badge" style="background:${yiqInfo.hex}; color:${yiqInfo.contrastText}; border-color:${yiqInfo.hex}; font-size:10.5px;">OK</span>
        </div>
      </div>

      <details class="disclosure-box" style="padding:8px 10px;">
        <summary style="cursor:pointer; font-size:12px; font-weight:600; color:var(--text-secondary);">Cantos & Densidade</summary>
        <div class="auth-form" style="margin-top:8px; gap:8px;">
          <div class="list-card-top" style="gap:8px;">
            <span class="form-hint" style="font-weight:600;">Cantos</span>
            <div class="segmented">
              ${theme.RADIUS_OPTIONS.map((r) => `<button type="button" class="segmented-btn ${curRadius === r.id ? 'is-active' : ''}" data-radius-pick="${r.id}">${escapeHtml(r.label)}</button>`).join('')}
            </div>
          </div>
          <div class="list-card-top" style="gap:8px;">
            <span class="form-hint" style="font-weight:600;">Tabelas</span>
            <div class="segmented">
              <button type="button" class="segmented-btn ${curDensity === 'comfortable' ? 'is-active' : ''}" data-density-pick="comfortable">Confortável</button>
              <button type="button" class="segmented-btn ${curDensity === 'compact' ? 'is-active' : ''}" data-density-pick="compact">Compacta</button>
            </div>
          </div>
        </div>
      </details>
    `;
  }

  function bind(container, baseSettings = {}) {
    const theme = global.CTI_THEME;
    const themeInp = container.querySelector('#cfg-theme');
    const radiusInp = container.querySelector('#cfg-radius');
    const densityInp = container.querySelector('#cfg-density');
    const accentInp = container.querySelector('#cfg-accent');
    const focusChk = container.querySelector('#cfg-focus');

    const applyLive = () => {
      if (!themeInp || !accentInp) return;
      const density = densityInp?.value === 'compact' ? 'compact' : 'comfortable';
      const radius = radiusInp?.value || 'balanced';
      const info = theme.computeLuminance(accentInp.value);
      const yiqVal = container.querySelector('#yiq-val');
      const badge = container.querySelector('#yiq-preview');
      if (yiqVal) yiqVal.textContent = info.luminance;
      if (badge) {
        badge.style.background = info.hex;
        badge.style.borderColor = info.hex;
        badge.style.color = info.contrastText;
      }
      for (const dot of container.querySelectorAll('[data-accent-pick]')) {
        dot.classList.toggle('is-active', dot.getAttribute('data-accent-pick').toUpperCase() === info.hex.toUpperCase());
      }
      theme.applyThemeSettings({
        ...baseSettings,
        theme_mode: themeInp.value,
        focus_mode: Boolean(focusChk?.checked),
        accent_color: info.hex,
        ui_custom_theme: { radius, density },
        switches: { ...(baseSettings.switches || {}), compact_tables: density === 'compact' }
      });
    };

    for (const card of container.querySelectorAll('[data-theme-pick]')) {
      card.addEventListener('click', () => {
        const next = card.getAttribute('data-theme-pick');
        themeInp.value = next;
        for (const c of container.querySelectorAll('[data-theme-pick]')) {
          const active = c === card;
          c.classList.toggle('is-active', active);
          c.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
        applyLive();
      });
    }
    for (const dot of container.querySelectorAll('[data-accent-pick]')) {
      dot.addEventListener('click', () => {
        accentInp.value = dot.getAttribute('data-accent-pick');
        applyLive();
      });
    }
    for (const rBtn of container.querySelectorAll('[data-radius-pick]')) {
      rBtn.addEventListener('click', () => {
        radiusInp.value = rBtn.getAttribute('data-radius-pick');
        for (const b of container.querySelectorAll('[data-radius-pick]')) b.classList.toggle('is-active', b === rBtn);
        applyLive();
      });
    }
    for (const dBtn of container.querySelectorAll('[data-density-pick]')) {
      dBtn.addEventListener('click', () => {
        densityInp.value = dBtn.getAttribute('data-density-pick');
        for (const b of container.querySelectorAll('[data-density-pick]')) b.classList.toggle('is-active', b === dBtn);
        applyLive();
      });
    }
    accentInp?.addEventListener('input', applyLive);
    focusChk?.addEventListener('change', applyLive);
  }

  function readCustomTheme(container) {
    const radius = container.querySelector('#cfg-radius')?.value || 'balanced';
    const density = container.querySelector('#cfg-density')?.value === 'compact' ? 'compact' : 'comfortable';
    const accentHex = (container.querySelector('#cfg-accent')?.value || '').toUpperCase();
    const preset = (global.CTI_THEME?.ACCENT_PRESETS || []).find((p) => p.hex.toUpperCase() === accentHex);
    return { radius, density, accent_preset: preset ? preset.id : 'custom' };
  }

  global.CTI_THEME_PICKER = { renderHtml, bind, readCustomTheme };
})(window);
