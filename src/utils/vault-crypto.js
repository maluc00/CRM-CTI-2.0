'use strict';

/**
 * Primitivas criptograficas do Cofre (.ctibkp) e espelhamento local para nuvem.
 * Formato binario: CTIBKP01 (8B) | headerLen (4B UInt32BE) | headerJson | ciphertext | authTag (16B)
 * O prefixo [MAGIC + headerLen + headerJson] entra como AAD autenticado no AES-256-GCM.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const MAGIC = Buffer.from('CTIBKP01', 'ascii');
const PBKDF2_ITERATIONS = 100000;
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function createVaultError(message, code, statusCode = 400) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = statusCode;
  return err;
}

function deriveKey(password, salt, iterations = PBKDF2_ITERATIONS) {
  return crypto.pbkdf2Sync(String(password), salt, iterations, KEY_LENGTH, 'sha256');
}

function hashMasterPassword(password) {
  const plain = String(password || '');
  if (plain.length < 6) {
    throw createVaultError('A senha mestra do cofre deve ter ao menos 6 caracteres.', 'SENHA_COFRE_CURTA', 400);
  }
  const salt = crypto.randomBytes(SALT_LENGTH);
  const hash = deriveKey(plain, salt, PBKDF2_ITERATIONS);
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyMasterPassword(password, storedHash) {
  const parts = String(storedHash || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = Math.max(10000, Number(parts[1]) || PBKDF2_ITERATIONS);
  const salt = Buffer.from(parts[2], 'hex');
  const expected = Buffer.from(parts[3], 'hex');
  if (!salt.length || expected.length !== KEY_LENGTH) return false;
  const actual = deriveKey(String(password || ''), salt, iterations);
  return crypto.timingSafeEqual(actual, expected);
}

function deriveMachineKey(dataDir) {
  const material = `${os.hostname()}|${os.userInfo().username}|${path.resolve(dataDir)}`;
  return crypto.createHash('sha256').update(material, 'utf8').digest();
}

function derivePortableMachineKey() {
  const material = `${os.hostname()}|${os.userInfo().username}|CTI_PRO_VAULT_V2`;
  return crypto.createHash('sha256').update(material, 'utf8').digest();
}

function decryptLocalWithKey(ivHex, tagHex, ctHex, key) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const plain = Buffer.concat([decipher.update(Buffer.from(ctHex, 'hex')), decipher.final()]);
  return plain.toString('utf8');
}

function sealLocalSecret(plainHex, _dataDir) {
  const key = derivePortableMachineKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainHex), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v2:${iv.toString('hex')}.${tag.toString('hex')}.${encrypted.toString('hex')}`;
}

function unsealLocalSecret(sealed, dataDir) {
  const raw = String(sealed || '');
  const isV2 = raw.startsWith('v2:');
  const body = isV2 ? raw.slice(3) : raw;
  const parts = body.split('.');
  if (parts.length !== 3) return null;

  const keysToTry = isV2
    ? [derivePortableMachineKey()]
    : [deriveMachineKey(dataDir), derivePortableMachineKey()];

  for (const key of keysToTry) {
    try {
      return decryptLocalWithKey(parts[0], parts[1], parts[2], key);
    } catch (_err) {
      // Tenta proxima chave compativel
    }
  }
  return null;
}

function encryptEnvelope(payloadBuffer, password, metadata = {}) {
  const plainBuf = Buffer.isBuffer(payloadBuffer) ? payloadBuffer : Buffer.from(payloadBuffer);
  if (!password || String(password).length < 4) {
    throw createVaultError('Chave criptografica invalida para cifragem do cofre.', 'CHAVE_COFRE_INVALIDA', 400);
  }
  const salt = crypto.randomBytes(SALT_LENGTH);
  const iv = crypto.randomBytes(IV_LENGTH);
  const iterations = Number(metadata.iterations || PBKDF2_ITERATIONS);
  const headerObj = {
    ...metadata,
    version: 1,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: salt.toString('hex'),
    iv: iv.toString('hex')
  };
  const headerBuf = Buffer.from(JSON.stringify(headerObj), 'utf8');
  const headerLenBuf = Buffer.alloc(4);
  headerLenBuf.writeUInt32BE(headerBuf.length, 0);
  const aad = Buffer.concat([MAGIC, headerLenBuf, headerBuf]);

  const key = deriveKey(password, salt, iterations);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return Buffer.concat([aad, ciphertext, authTag]);
}

function inspectArchiveHeader(archiveBuffer) {
  const buf = Buffer.isBuffer(archiveBuffer) ? archiveBuffer : Buffer.from(archiveBuffer || '');
  const minLen = MAGIC.length + 4 + 2 + AUTH_TAG_LENGTH;
  if (buf.length < minLen) {
    throw createVaultError('Arquivo .ctibkp incompleto ou corrompido.', 'ARQUIVO_CTIBKP_INVALIDO', 400);
  }
  if (!buf.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw createVaultError('Cabecalho invalido: este arquivo nao e um backup .ctibkp valido.', 'ARQUIVO_CTIBKP_INVALIDO', 400);
  }
  const headerLen = buf.readUInt32BE(MAGIC.length);
  const headerEnd = MAGIC.length + 4 + headerLen;
  if (headerLen <= 0 || headerLen > 1024 * 1024 || headerEnd + AUTH_TAG_LENGTH > buf.length) {
    throw createVaultError('Metadados do arquivo .ctibkp estao corrompidos.', 'ARQUIVO_CTIBKP_INVALIDO', 400);
  }
  let header;
  try {
    header = JSON.parse(buf.subarray(MAGIC.length + 4, headerEnd).toString('utf8'));
  } catch (_err) {
    throw createVaultError('Cabecalho JSON do .ctibkp ilegivel.', 'ARQUIVO_CTIBKP_INVALIDO', 400);
  }
  return {
    header,
    headerEnd,
    aad: buf.subarray(0, headerEnd)
  };
}

function decryptEnvelope(archiveBuffer, password) {
  const buf = Buffer.isBuffer(archiveBuffer) ? archiveBuffer : Buffer.from(archiveBuffer || '');
  const { header, headerEnd, aad } = inspectArchiveHeader(buf);
  const ciphertextEnd = buf.length - AUTH_TAG_LENGTH;
  if (ciphertextEnd < headerEnd) {
    throw createVaultError('Corpo cifrado do .ctibkp corrompido.', 'ARQUIVO_CTIBKP_INVALIDO', 400);
  }

  const salt = Buffer.from(String(header.salt || ''), 'hex');
  const iv = Buffer.from(String(header.iv || ''), 'hex');
  const iterations = Math.max(10000, Number(header.iterations || PBKDF2_ITERATIONS));
  if (salt.length !== SALT_LENGTH || iv.length !== IV_LENGTH) {
    throw createVaultError('Parametros criptograficos ausentes no .ctibkp.', 'ARQUIVO_CTIBKP_INVALIDO', 400);
  }

  const ciphertext = buf.subarray(headerEnd, ciphertextEnd);
  const authTag = buf.subarray(ciphertextEnd);
  const key = deriveKey(String(password || ''), salt, iterations);

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(authTag);
    const payload = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return { header, payload };
  } catch (_err) {
    throw createVaultError(
      'Falha de autenticacao AES-256-GCM: senha incorreta ou arquivo adulterado.',
      'FALHA_AUTENTICACAO_AES_GCM',
      400
    );
  }
}

function writeAtomicBuffer(destPath, buffer) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, buffer);
    fs.renameSync(tmpPath, destPath);
  } finally {
    if (fs.existsSync(tmpPath)) {
      try { fs.unlinkSync(tmpPath); } catch (_ignored) { /* Ignora */ }
    }
  }
}

function writeEncryptedArchive(filePath, payloadBuffer, password, metadata = {}) {
  const envelope = encryptEnvelope(payloadBuffer, password, metadata);
  writeAtomicBuffer(filePath, envelope);
  return { sizeBytes: envelope.length };
}

function readEncryptedArchive(filePath, password) {
  const buf = fs.readFileSync(filePath);
  return decryptEnvelope(buf, password);
}

function mirrorBackupFile(srcPath, mirrorDir) {
  const cleanDir = String(mirrorDir || '').trim();
  if (!cleanDir) return { mirrored: false, skipped: true };

  const resolvedSrcDir = path.dirname(path.resolve(srcPath));
  const resolvedMirrorDir = path.resolve(cleanDir);
  if (resolvedMirrorDir === resolvedSrcDir) {
    return { mirrored: false, error: 'Pasta espelho nao pode ser igual a pasta interna de backups.' };
  }

  try {
    fs.mkdirSync(resolvedMirrorDir, { recursive: true });
    const destPath = path.join(resolvedMirrorDir, path.basename(srcPath));
    const tmpPath = path.join(resolvedMirrorDir, `.tmp-${path.basename(srcPath)}-${Date.now()}`);
    fs.copyFileSync(srcPath, tmpPath);
    fs.renameSync(tmpPath, destPath);
    return { mirrored: true, mirror_path: destPath };
  } catch (err) {
    return { mirrored: false, error: err.message };
  }
}

function detectCloudSyncWarning(dataDir) {
  const normalized = path.resolve(dataDir).toLowerCase();
  const segments = ['onedrive', 'google drive', 'googledrive', 'dropbox', 'icloud'];
  const hit = segments.find((seg) => normalized.includes(seg));
  if (!hit) {
    return { active: false, provider: null, message: '' };
  }
  return {
    active: true,
    provider: hit,
    message:
      'O diretorio de dados atual esta dentro de uma pasta sincronizada em nuvem. Para evitar travamento do SQLite WAL, prefira rodar o sistema em C:\\CTI_Pro e apontar apenas a Pasta Espelho para a nuvem.'
  };
}

module.exports = {
  MAGIC,
  PBKDF2_ITERATIONS,
  createVaultError,
  hashMasterPassword,
  verifyMasterPassword,
  sealLocalSecret,
  unsealLocalSecret,
  encryptEnvelope,
  inspectArchiveHeader,
  decryptEnvelope,
  writeAtomicBuffer,
  writeEncryptedArchive,
  readEncryptedArchive,
  mirrorBackupFile,
  detectCloudSyncWarning
};
