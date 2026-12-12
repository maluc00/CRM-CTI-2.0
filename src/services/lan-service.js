'use strict';

const os = require('node:os');
const crypto = require('node:crypto');
const QRCode = require('qrcode');
const {
  hashPassword,
  verifyPassword,
  sealLocalSecret,
  unsealLocalSecret,
  normalizeRemoteIp
} = require('../utils/crypto-auth');
const { logAudit } = require('./audit-service');
const { ValidationError } = require('./settings-service');

const VIRTUAL_HINT = /(vethernet|virtual|vmware|vbox|hyper-v|docker|wsl|tailscale|zerotier|hamachi|loopback|npcap)/i;
const PHYSICAL_HINT = /(wi-fi|wifi|wlan|wireless|ethernet|lan|local area)/i;

const MAX_PIN_ATTEMPTS = 5;
const PIN_LOCKOUT_MS = 5 * 60 * 1000;
const PIN_WINDOW_MS = 15 * 60 * 1000;
const pinRateMap = new Map();

function upsertConfig(db, chave, valor, descricao) {
  db.prepare(
    `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em)
     VALUES (?, ?, ?, datetime('now', 'localtime'))
     ON CONFLICT(chave) DO UPDATE SET
       valor = excluded.valor,
       atualizado_em = datetime('now', 'localtime')`
  ).run(chave, String(valor), descricao || null);
}

function parseJsonSafe(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch (_err) {
    return fallback;
  }
}

function checkPinRateLimit(ip) {
  const key = normalizeRemoteIp(ip);
  const entry = pinRateMap.get(key);
  if (!entry) return { blocked: false, retryAfterSeconds: 0 };
  const now = Date.now();
  if (entry.blockedUntil > now) {
    return { blocked: true, retryAfterSeconds: Math.max(1, Math.ceil((entry.blockedUntil - now) / 1000)) };
  }
  if (entry.blockedUntil > 0 || (now - entry.firstAt) > PIN_WINDOW_MS) {
    pinRateMap.delete(key);
  }
  return { blocked: false, retryAfterSeconds: 0 };
}

function recordPinFailure(ip) {
  const key = normalizeRemoteIp(ip);
  const now = Date.now();
  let entry = pinRateMap.get(key);
  if (!entry || (now - entry.firstAt) > PIN_WINDOW_MS) {
    entry = { count: 0, firstAt: now, blockedUntil: 0 };
  }
  entry.count += 1;
  if (entry.count >= MAX_PIN_ATTEMPTS) {
    entry.blockedUntil = now + PIN_LOCKOUT_MS;
  }
  pinRateMap.set(key, entry);
  return entry;
}

function clearPinFailures(ip) {
  pinRateMap.delete(normalizeRemoteIp(ip));
}

function resetPinRateLimits() {
  pinRateMap.clear();
}

function scoreInterface(name, address) {
  let score = 0;
  if (PHYSICAL_HINT.test(name)) score += 40;
  if (!VIRTUAL_HINT.test(name)) score += 30;
  if (address.startsWith('192.168.')) score += 20;
  else if (address.startsWith('10.')) score += 15;
  else if (address.startsWith('172.')) score += 10;
  if (/wi-fi|wifi|wlan/i.test(name)) score += 5;
  return score;
}

function detectLanInterfaces(preferredIp = '') {
  const raw = os.networkInterfaces();
  const candidates = [];

  for (const [ifaceName, addrs] of Object.entries(raw)) {
    if (!Array.isArray(addrs)) continue;
    for (const info of addrs) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (info.address.startsWith('169.254.')) continue;
      candidates.push({
        interface: ifaceName,
        address: info.address,
        netmask: info.netmask,
        score: scoreInterface(ifaceName, info.address),
        isVirtual: VIRTUAL_HINT.test(ifaceName)
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const preferred = preferredIp ? candidates.find((c) => c.address === preferredIp) : null;
  const primary = preferred || candidates[0] || {
    interface: 'loopback',
    address: '127.0.0.1',
    netmask: '255.0.0.0',
    score: 0,
    isVirtual: false
  };

  return {
    primaryIp: primary.address,
    primaryInterface: primary.interface,
    hasLan: primary.address !== '127.0.0.1',
    interfaces: candidates
  };
}

function getLanConfig(db) {
  const rows = db
    .prepare(
      `SELECT chave, valor FROM configuracoes
       WHERE chave IN ('lan_enabled', 'server_port', 'lan_preferred_ip', 'lan_pin_enabled', 'lan_pin_hash', 'lan_pin_sealed', 'lan_pin_version')`
    )
    .all();
  const map = {};
  for (const r of rows) map[r.chave] = r.valor;

  const portNum = Number(map.server_port || 3000);
  return {
    lanEnabled: map.lan_enabled !== '0',
    serverPort: Number.isInteger(portNum) && portNum >= 1024 && portNum <= 65535 ? portNum : 3000,
    preferredIp: String(map.lan_preferred_ip || '').trim(),
    pinEnabled: map.lan_pin_enabled !== '0',
    pinHash: map.lan_pin_hash || '',
    pinSealed: parseJsonSafe(map.lan_pin_sealed, null),
    pinVersion: Number(map.lan_pin_version || 1)
  };
}

function ensureLanPinInitialized(db) {
  const cfg = getLanConfig(db);
  if (cfg.pinHash && unsealLocalSecret(cfg.pinSealed)) {
    return cfg;
  }
  const generatedPin = String(crypto.randomInt(1000, 9999));
  const pinHash = hashPassword(generatedPin);
  const sealed = JSON.stringify(sealLocalSecret(generatedPin));
  db.transaction(() => {
    upsertConfig(db, 'lan_pin_hash', pinHash, 'Hash PBKDF2 do PIN LAN');
    upsertConfig(db, 'lan_pin_sealed', sealed, 'PIN LAN selado localmente para exibicao no QR');
    upsertConfig(db, 'lan_pin_version', String(cfg.pinVersion || 1), 'Versao do token PIN LAN');
  })();
  return getLanConfig(db);
}

function getLanPinConfig(db) {
  const cfg = ensureLanPinInitialized(db);
  return {
    enabled: cfg.pinEnabled,
    pinHash: cfg.pinHash,
    pinCode: unsealLocalSecret(cfg.pinSealed) || '',
    pinVersion: cfg.pinVersion
  };
}

function configureLan(db, payload = {}, actor = {}) {
  const current = ensureLanPinInitialized(db);
  const nextLanEnabled = payload.lan_enabled !== undefined ? Boolean(payload.lan_enabled) : current.lanEnabled;
  const nextPinEnabled = payload.pin_enabled !== undefined
    ? Boolean(payload.pin_enabled)
    : (payload.enabled !== undefined ? Boolean(payload.enabled) : current.pinEnabled);

  let nextPort = current.serverPort;
  if (payload.server_port !== undefined) {
    const parsedPort = Number(payload.server_port);
    if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65535) {
      throw new ValidationError('Porta do servidor deve ser um inteiro entre 1024 e 65535.');
    }
    nextPort = parsedPort;
  }

  let nextPreferredIp = current.preferredIp;
  if (payload.preferred_ip !== undefined) {
    const cleanIp = String(payload.preferred_ip || '').trim();
    if (cleanIp && !/^\d{1,3}(\.\d{1,3}){3}$/.test(cleanIp)) {
      throw new ValidationError('IP preferencial invalido.');
    }
    nextPreferredIp = cleanIp;
  }

  let nextPinHash = current.pinHash;
  let nextPinSealed = current.pinSealed ? JSON.stringify(current.pinSealed) : '';
  let nextPinVersion = current.pinVersion;

  const customPin = payload.custom_pin ?? payload.customPin;
  if (customPin !== undefined && String(customPin).trim() !== '') {
    const clean = String(customPin).trim();
    if (!/^\d{4,6}$/.test(clean)) {
      throw new ValidationError('O PIN LAN deve conter entre 4 e 6 digitos numericos.');
    }
    nextPinHash = hashPassword(clean);
    nextPinSealed = JSON.stringify(sealLocalSecret(clean));
    nextPinVersion += 1;
  } else if (payload.regenerate) {
    const regen = String(crypto.randomInt(1000, 9999));
    nextPinHash = hashPassword(regen);
    nextPinSealed = JSON.stringify(sealLocalSecret(regen));
    nextPinVersion += 1;
  }

  db.transaction(() => {
    upsertConfig(db, 'lan_enabled', nextLanEnabled ? '1' : '0');
    upsertConfig(db, 'server_port', String(nextPort));
    upsertConfig(db, 'lan_preferred_ip', nextPreferredIp);
    upsertConfig(db, 'lan_pin_enabled', nextPinEnabled ? '1' : '0');
    upsertConfig(db, 'lan_pin_hash', nextPinHash);
    upsertConfig(db, 'lan_pin_sealed', nextPinSealed);
    upsertConfig(db, 'lan_pin_version', String(nextPinVersion));
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'LAN',
      acao: 'CONFIGURAR_REDE',
      entidade: 'configuracoes',
      entidadeId: 'lan',
      resumo: `Configuracao LAN atualizada (lan=${nextLanEnabled}, porta=${nextPort}, pin=${nextPinEnabled})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  const updated = getLanPinConfig(db);
  return {
    lan_enabled: nextLanEnabled,
    server_port: nextPort,
    preferred_ip: nextPreferredIp,
    pin_enabled: updated.enabled,
    pin_version: updated.pinVersion,
    restart_required: nextLanEnabled !== current.lanEnabled || nextPort !== current.serverPort
  };
}

function verifyLanPin(db, attempt) {
  const cfg = ensureLanPinInitialized(db);
  if (!cfg.pinEnabled) {
    return { valid: true, required: false, pinVersion: cfg.pinVersion };
  }
  const cleanAttempt = String(attempt || '').trim();
  const valid = Boolean(cleanAttempt && verifyPassword(cleanAttempt, cfg.pinHash));
  return {
    valid,
    required: true,
    pinVersion: cfg.pinVersion
  };
}

async function buildLanInfo(db, activePort, connectedClients, options = {}) {
  const cfg = getLanConfig(db);
  const pinCfg = getLanPinConfig(db);
  const network = detectLanInterfaces(cfg.preferredIp);
  const effectivePort = Number(activePort || cfg.serverPort || 3000);
  const baseUrl = `http://${network.primaryIp}:${effectivePort}`;
  const lanUrl = pinCfg.enabled && options.includePinSecret && pinCfg.pinCode
    ? `${baseUrl}/?pin=${pinCfg.pinCode}`
    : baseUrl;

  const qrSvg = await QRCode.toString(lanUrl, {
    type: 'svg',
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: '#121316', light: '#FFFFFF' }
  });

  return {
    host: os.hostname(),
    port: effectivePort,
    configuredPort: cfg.serverPort,
    lanEnabled: cfg.lanEnabled,
    preferredIp: cfg.preferredIp,
    primaryIp: network.primaryIp,
    primaryInterface: network.primaryInterface,
    hasLan: network.hasLan && cfg.lanEnabled,
    localUrl: `http://localhost:${effectivePort}`,
    baseUrl,
    lanUrl,
    interfaces: network.interfaces,
    connectedClients: Number(connectedClients || 0),
    pinEnabled: pinCfg.enabled,
    pinCode: options.includePinSecret ? pinCfg.pinCode : undefined,
    qrSvg
  };
}

module.exports = {
  detectLanInterfaces,
  getLanConfig,
  getLanPinConfig,
  configureLan,
  verifyLanPin,
  buildLanInfo,
  checkPinRateLimit,
  recordPinFailure,
  clearPinFailures,
  resetPinRateLimits
};
