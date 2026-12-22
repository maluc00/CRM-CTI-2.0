'use strict';

const { computeLuminance, sanitizeSvg } = require('../utils/money');
const { normalizeCardFees } = require('../utils/payment-fees');
const { logAudit } = require('./audit-service');

class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = 400;
  }
}

const VALID_OPERATION_MODES = new Set(['OPTICAL_ONLY', 'CUTLERY_ONLY', 'HYBRID']);
const VALID_THEMES = new Set(['warm-atelier', 'titanium-dark', 'crisp-studio', 'midnight-slate', 'forest-craft']);
const VALID_RADII = new Set(['sharp', 'balanced', 'round']);
const VALID_DENSITIES = new Set(['comfortable', 'compact']);
const PRIVATE_CONFIG_KEYS = new Set(['gestao_pin_hash', 'lan_pin_hash', 'lan_pin_sealed', 'backup_vault_config_json', 'ai_provider_config_json']);

function normalizeCustomTheme(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const radius = VALID_RADII.has(src.radius) ? src.radius : 'balanced';
  const density = VALID_DENSITIES.has(src.density) ? src.density : 'comfortable';
  const accentPreset = typeof src.accent_preset === 'string' ? src.accent_preset.trim().slice(0, 32) : '';
  return { radius, density, accent_preset: accentPreset };
}

function parseJsonSafe(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch (_err) {
    return fallback;
  }
}

function readConfigMap(db) {
  const rows = db.prepare('SELECT chave, valor FROM configuracoes').all();
  const map = {};
  for (const row of rows) {
    map[row.chave] = row.valor;
  }
  return map;
}

function getPublicSettings(db) {
  const map = readConfigMap(db);
  const accentInfo = computeLuminance(map.accent_color || '#0F766E');
  return {
    operation_mode: map.operation_mode || 'OPTICAL_ONLY',
    partners_mode_enabled: map.partners_mode_enabled === '1',
    brand_name: map.brand_name || 'CTI Pro Oficina',
    brand_slogan: map.brand_slogan || 'Oficina de Precisao Optica',
    brand_icon_svg: map.brand_icon_svg || '',
    theme_mode: map.theme_mode || 'warm-atelier',
    focus_mode: map.focus_mode === '1',
    accent_color: accentInfo.hex,
    accent_contrast: accentInfo,
    ui_custom_theme: normalizeCustomTheme(parseJsonSafe(map.ui_custom_theme_json, {})),
    regra_72h_ativa: map.regra_72h_ativa !== '0',
    switches: parseJsonSafe(map.switches_json, {})
  };
}

function getFullSettings(db) {
  const map = readConfigMap(db);
  const base = getPublicSettings(db);
  return {
    ...base,
    pix_key: map.pix_key || '',
    server_port: Number(map.server_port || 3000),
    lan_enabled: map.lan_enabled !== '0',
    lan_preferred_ip: map.lan_preferred_ip || '',
    lan_pin_enabled: map.lan_pin_enabled !== '0',
    printer_config: parseJsonSafe(map.printer_config_json, {}),
    ia_local_config: parseJsonSafe(map.ia_local_config_json, { enabled: false }),
    card_fees: normalizeCardFees(parseJsonSafe(map.card_fees_json, {})),
    company_contact: parseJsonSafe(map.company_contact_json, {}),
    fixed_costs: parseJsonSafe(map.fixed_costs_json, {}),
    monthly_goals: parseJsonSafe(map.monthly_goals_json, {}),
    scoring_rules: parseJsonSafe(map.scoring_rules_json, {}),
    schema_version: map.schema_version || '1.0.0'
  };
}

function upsertConfig(db, chave, valor, descricao) {
  db.prepare(
    `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em)
     VALUES (?, ?, ?, datetime('now', 'localtime'))
     ON CONFLICT(chave) DO UPDATE SET
       valor = excluded.valor,
       atualizado_em = datetime('now', 'localtime')`
  ).run(chave, String(valor), descricao || null);
}

function updateSettings(db, patch = {}, actor = {}) {
  const updates = [];

  if (patch.operation_mode !== undefined) {
    const mode = String(patch.operation_mode).trim();
    if (!VALID_OPERATION_MODES.has(mode)) {
      throw new ValidationError('operation_mode invalido.');
    }
    updates.push(['operation_mode', mode]);
  }
  if (patch.partners_mode_enabled !== undefined) {
    updates.push(['partners_mode_enabled', patch.partners_mode_enabled ? '1' : '0']);
  }
  if (patch.brand_name !== undefined) {
    const cleanName = String(patch.brand_name || '').trim();
    if (cleanName.length < 2) throw new ValidationError('Nome da marca muito curto.');
    updates.push(['brand_name', cleanName.slice(0, 80)]);
  }
  if (patch.brand_slogan !== undefined) {
    updates.push(['brand_slogan', String(patch.brand_slogan || '').trim().slice(0, 120)]);
  }
  if (patch.brand_icon_svg !== undefined) {
    updates.push(['brand_icon_svg', sanitizeSvg(patch.brand_icon_svg)]);
  }
  if (patch.theme_mode !== undefined) {
    const theme = String(patch.theme_mode).trim();
    if (!VALID_THEMES.has(theme)) throw new ValidationError('theme_mode invalido.');
    updates.push(['theme_mode', theme]);
  }
  if (patch.focus_mode !== undefined) {
    updates.push(['focus_mode', patch.focus_mode ? '1' : '0']);
  }
  if (patch.accent_color !== undefined) {
    const info = computeLuminance(String(patch.accent_color));
    updates.push(['accent_color', info.hex]);
  }
  if (patch.pix_key !== undefined) {
    updates.push(['pix_key', String(patch.pix_key || '').trim().slice(0, 140)]);
  }
  if (patch.regra_72h_ativa !== undefined) {
    updates.push(['regra_72h_ativa', patch.regra_72h_ativa ? '1' : '0']);
  }

  const jsonFields = [
    ['switches', 'switches_json'],
    ['printer_config', 'printer_config_json'],
    ['ia_local_config', 'ia_local_config_json'],
    ['card_fees', 'card_fees_json'],
    ['company_contact', 'company_contact_json'],
    ['fixed_costs', 'fixed_costs_json'],
    ['monthly_goals', 'monthly_goals_json'],
    ['scoring_rules', 'scoring_rules_json'],
    ['ui_custom_theme', 'ui_custom_theme_json']
  ];
  for (const [field, dbKey] of jsonFields) {
    if (patch[field] !== undefined && typeof patch[field] === 'object' && patch[field] !== null) {
      if (!PRIVATE_CONFIG_KEYS.has(dbKey)) {
        const valueToSave = field === 'card_fees'
          ? normalizeCardFees(patch[field])
          : (field === 'ui_custom_theme' ? normalizeCustomTheme(patch[field]) : { ...patch[field] });
        if (field === 'printer_config') {
          delete valueToSave.open_drawer;
        }
        updates.push([dbKey, JSON.stringify(valueToSave)]);
      }
    }
  }

  db.transaction(() => {
    for (const [k, v] of updates) {
      upsertConfig(db, k, v);
    }
    if (updates.length > 0) {
      logAudit(db, {
        operadorId: actor.id || null,
        operadorNome: actor.nome || 'SISTEMA',
        modulo: 'CONFIG',
        acao: 'ATUALIZAR_AJUSTES',
        entidade: 'configuracoes',
        entidadeId: updates.map(([k]) => k).join(','),
        resumo: `Ajustes atualizados: ${updates.map(([k]) => k).join(', ')}`,
        ipOrigem: actor.ipOrigem || '127.0.0.1'
      });
    }
  })();

  return getFullSettings(db);
}

module.exports = {
  ValidationError,
  getPublicSettings,
  getFullSettings,
  updateSettings
};
