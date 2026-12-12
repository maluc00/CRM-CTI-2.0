'use strict';

const os = require('node:os');
const crypto = require('node:crypto');

const PBKDF2_ITERATIONS = 100000;
const SALT_LEN = 16;
const IV_LEN = 12;

function hashPassword(secret) {
  const clean = String(secret ?? '');
  if (!clean) {
    throw new Error('Segredo vazio nao pode ser criptografado.');
  }
  const salt = crypto.randomBytes(SALT_LEN);
  const derived = crypto.pbkdf2Sync(clean, salt, PBKDF2_ITERATIONS, 32, 'sha256');
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function verifyPassword(secret, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iters = parseInt(parts[1], 10);
  if (!Number.isFinite(iters) || iters < 1000) return false;
  const salt = Buffer.from(parts[2], 'hex');
  const expected = Buffer.from(parts[3], 'hex');
  if (!salt.length || !expected.length) return false;
  const actual = crypto.pbkdf2Sync(String(secret ?? ''), salt, iters, expected.length, 'sha256');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function deriveLocalSealKey() {
  const identity = [os.hostname() || 'localhost', os.homedir() || 'cti-home', 'CTI-PRO-SEAL-V1'].join('|');
  return crypto.createHash('sha256').update(identity).digest();
}

function sealLocalSecret(plainText) {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveLocalSealKey(), iv);
  const ct = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('hex'),
    tag: cipher.getAuthTag().toString('hex'),
    ct: ct.toString('hex')
  };
}

function unsealLocalSecret(sealed) {
  if (!sealed || !sealed.iv || !sealed.tag || !sealed.ct) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveLocalSealKey(), Buffer.from(sealed.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(sealed.tag, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(sealed.ct, 'hex')), decipher.final()]).toString('utf8');
  } catch (_err) {
    return null;
  }
}

function createSignedToken(payloadObj, secret) {
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj || {}), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', String(secret))
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifySignedToken(token, secret) {
  if (!token || typeof token !== 'string' || !secret) return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const payloadB64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!payloadB64 || !sig) return null;

  const expected = crypto
    .createHmac('sha256', String(secret))
    .update(payloadB64)
    .digest('base64url');

  const bufSig = Buffer.from(sig, 'utf8');
  const bufExp = Buffer.from(expected, 'utf8');
  if (bufSig.length !== bufExp.length || !crypto.timingSafeEqual(bufSig, bufExp)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (parsed && parsed.exp && Date.now() > Number(parsed.exp)) {
      return null;
    }
    return parsed;
  } catch (_err) {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const map = {};
  const raw = String(cookieHeader || '');
  if (!raw) return map;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      map[key] = decodeURIComponent(val);
    } catch (_err) {
      map[key] = val;
    }
  }
  return map;
}

function buildCookieHeader(name, value, maxAgeSeconds = 43200) {
  const agePart = maxAgeSeconds === 0 ? 'Max-Age=0' : `Max-Age=${Math.floor(maxAgeSeconds)}`;
  return `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; ${agePart}`;
}

function normalizeRemoteIp(addr) {
  const clean = String(addr || '').trim();
  if (!clean) return 'unknown';
  if (clean.startsWith('::ffff:')) return clean.slice(7);
  return clean;
}

function isLoopbackAddress(addr) {
  const norm = normalizeRemoteIp(addr);
  return norm === '127.0.0.1' || norm === '::1' || norm.startsWith('127.');
}

function isPrivateLanIp(addr) {
  const norm = normalizeRemoteIp(addr);
  if (isLoopbackAddress(norm)) return true;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(norm);
  if (!match) return false;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);
  if ([a, b, c, d].some((octet) => octet < 0 || octet > 255)) return false;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

module.exports = {
  PBKDF2_ITERATIONS,
  hashPassword,
  verifyPassword,
  sealLocalSecret,
  unsealLocalSecret,
  createSignedToken,
  verifySignedToken,
  parseCookies,
  buildCookieHeader,
  normalizeRemoteIp,
  isLoopbackAddress,
  isPrivateLanIp
};
