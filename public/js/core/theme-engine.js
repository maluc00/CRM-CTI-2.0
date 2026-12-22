(function attachCtiTheme(global) {
  'use strict';

  const THEMES = [
    { id: 'warm-atelier', label: 'Warm Atelier', hint: 'Claro acolhedor', dark: false, swatches: ['#F8F6F0', '#FFFFFF', '#0F766E', '#2D2824'] },
    { id: 'crisp-studio', label: 'Crisp Studio', hint: 'Branco gelo limpo', dark: false, swatches: ['#F4F6F8', '#FFFFFF', '#1D4ED8', '#0F172A'] },
    { id: 'forest-craft', label: 'Forest Craft', hint: 'Verde-ardósia calmo', dark: false, swatches: ['#F1F5F2', '#FFFFFF', '#047857', '#1D2B24'] },
    { id: 'titanium-dark', label: 'Titanium Dark', hint: 'Escuro grafite', dark: true, swatches: ['#131418', '#1A1B21', '#14B8A6', '#F4F4F6'] },
    { id: 'midnight-slate', label: 'Midnight Slate', hint: 'Azul-marinho suave', dark: true, swatches: ['#0B1220', '#121B2E', '#38BDF8', '#F1F5F9'] }
  ];

  const VALID_THEME_IDS = new Set(THEMES.map((t) => t.id));
  const DARK_THEME_IDS = new Set(THEMES.filter((t) => t.dark).map((t) => t.id));

  const ACCENT_PRESETS = [
    { id: 'teal', label: 'Verde Oficina', hex: '#0F766E' },
    { id: 'cobalt', label: 'Azul Cobalto', hex: '#1D4ED8' },
    { id: 'amber', label: 'Âmbar Couro', hex: '#B45309' },
    { id: 'wine', label: 'Bordô Vinho', hex: '#9F1239' },
    { id: 'emerald', label: 'Esmeralda', hex: '#047857' },
    { id: 'slate', label: 'Grafite', hex: '#334155' }
  ];

  const RADIUS_OPTIONS = [
    { id: 'sharp', label: 'Reto' },
    { id: 'balanced', label: 'Equilibrado' },
    { id: 'round', label: 'Suave' }
  ];

  function isDarkTheme(themeId) {
    return DARK_THEME_IDS.has(String(themeId || '').trim());
  }

  function normalizeThemeMode(raw) {
    const clean = String(raw || '').trim();
    return VALID_THEME_IDS.has(clean) ? clean : 'warm-atelier';
  }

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
    const themeMode = normalizeThemeMode(settings.theme_mode);
    const focusMode = Boolean(settings.focus_mode);
    const custom = settings.ui_custom_theme && typeof settings.ui_custom_theme === 'object' ? settings.ui_custom_theme : {};
    const radius = ['sharp', 'balanced', 'round'].includes(custom.radius) ? custom.radius : 'balanced';
    const compact = custom.density === 'compact' || Boolean(settings.switches && settings.switches.compact_tables);
    const rawAccent = String(settings.accent_color || '').trim();
    let effectiveAccentHex = rawAccent || '#0F766E';
    if ((!rawAccent || rawAccent.toUpperCase() === '#0F766E') && themeMode === 'titanium-dark') {
      effectiveAccentHex = '#14B8A6';
    } else if ((!rawAccent || rawAccent.toUpperCase() === '#0F766E') && themeMode === 'midnight-slate') {
      effectiveAccentHex = '#38BDF8';
    }
    const accent = computeLuminance(effectiveAccentHex);

    root.setAttribute('data-theme', themeMode);
    root.setAttribute('data-focus', focusMode ? 'true' : 'false');
    root.setAttribute('data-density', compact ? 'compact' : 'comfortable');
    root.setAttribute('data-radius', radius);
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
    THEMES,
    ACCENT_PRESETS,
    RADIUS_OPTIONS,
    isDarkTheme,
    normalizeThemeMode,
    computeLuminance,
    applyThemeSettings
  };
})(window);
