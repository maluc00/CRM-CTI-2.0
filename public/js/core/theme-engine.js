(function attachCtiTheme(global) {
  'use strict';

  function computeLuminance(hexColor) {
    const clean = String(hexColor || '#0F766E').trim();
    const short = /^#([0-9a-fA-F]{3})$/.exec(clean);
    const fullHex = short
      ? `#${short[1][0]}${short[1][0]}${short[1][1]}${short[1][1]}${short[1][2]}${short[1][2]}`.toUpperCase()
      : clean.toUpperCase();
    const match = /^#([0-9a-fA-F]{6})$/.exec(fullHex);
    const hex = match ? match[1] : '0F766E';
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const luminance = Math.round((0.299 * r + 0.587 * g + 0.114 * b) * 100) / 100;
    const contrastText = luminance >= 155 ? '#121316' : '#FFFFFF';
    return {
      hex: `#${hex}`,
      r,
      g,
      b,
      luminance,
      contrastText,
      focusRing: `rgba(${r}, ${g}, ${b}, 0.16)`,
      softBg: `rgba(${r}, ${g}, ${b}, 0.10)`
    };
  }

  function applyThemeSettings(settings = {}) {
    const root = document.documentElement;
    const themeMode = settings.theme_mode === 'titanium-dark' ? 'titanium-dark' : 'warm-atelier';
    const focusMode = Boolean(settings.focus_mode);
    const compact = Boolean(settings.switches && settings.switches.compact_tables);
    const rawAccent = String(settings.accent_color || '').trim();
    const effectiveAccentHex = (themeMode === 'titanium-dark' && (!rawAccent || rawAccent.toUpperCase() === '#0F766E'))
      ? '#14B8A6'
      : (rawAccent || '#0F766E');
    const accent = computeLuminance(effectiveAccentHex);

    root.setAttribute('data-theme', themeMode);
    root.setAttribute('data-focus', focusMode ? 'true' : 'false');
    root.setAttribute('data-density', compact ? 'compact' : 'comfortable');
    root.style.setProperty('--accent-color', accent.hex);
    root.style.setProperty('--accent-contrast', accent.contrastText);
    root.style.setProperty('--accent-ring', accent.focusRing);
    root.style.setProperty('--accent-soft', accent.softBg);

    if (settings.brand_name) {
      document.title = `${settings.brand_name} - CTI Pro CRM`;
    }
    return accent;
  }

  global.CTI_THEME = {
    computeLuminance,
    applyThemeSettings
  };
})(window);
