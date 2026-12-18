'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { sealLocalSecret, unsealLocalSecret, createVaultError } = require('../utils/vault-crypto');
const { isPrivateLanIp } = require('../utils/crypto-auth');
const { logAudit } = require('./audit-service');

const CONFIG_KEY_CLOUD = 'backup_cloud_config_json';
const VALID_PROVIDERS = new Set(['NONE', 'S3', 'WEBDAV']);

function getConfigValue(db, key) {
  const row = db.prepare('SELECT valor FROM configuracoes WHERE chave = ?').get(String(key));
  return row ? row.valor : null;
}

function setConfigValue(db, key, value, description = '') {
  db.prepare(
    `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em)
     VALUES (?, ?, ?, datetime('now', 'localtime'))
     ON CONFLICT(chave) DO UPDATE SET
       valor = excluded.valor,
       atualizado_em = datetime('now', 'localtime')`
  ).run(String(key), String(value ?? ''), String(description || key));
}

function validateCloudEndpoint(rawUrl) {
  const clean = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  let parsed;
  try {
    parsed = new URL(clean);
  } catch (_err) {
    throw createVaultError('Endpoint de nuvem invalido.', 'NUVEM_ENDPOINT_INVALIDO', 400);
  }
  const host = String(parsed.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  const isLocal = host === 'localhost' || host.endsWith('.local') || isPrivateLanIp(host);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw createVaultError('Endpoint remoto exige HTTPS (HTTP permitido apenas em rede local).', 'NUVEM_ENDPOINT_INVALIDO', 400);
  }
  return clean;
}

function readRawCloudConfig(db) {
  const fallback = {
    provider: 'NONE',
    endpoint: '',
    bucket: '',
    region: 'auto',
    prefix: 'cti-backups',
    access_key_or_user: '',
    secret_sealed: '',
    auto_upload_automaticos: false,
    auto_upload_manuais: true
  };
  const raw = getConfigValue(db, CONFIG_KEY_CLOUD);
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    const prov = String(parsed.provider || 'NONE').toUpperCase();
    return {
      provider: VALID_PROVIDERS.has(prov) ? prov : 'NONE',
      endpoint: String(parsed.endpoint || '').trim(),
      bucket: String(parsed.bucket || '').trim(),
      region: String(parsed.region || 'auto').trim() || 'auto',
      prefix: String(parsed.prefix || 'cti-backups').trim().replace(/^\/+|\/+$/g, ''),
      access_key_or_user: String(parsed.access_key_or_user || '').trim(),
      secret_sealed: String(parsed.secret_sealed || ''),
      auto_upload_automaticos: Boolean(parsed.auto_upload_automaticos),
      auto_upload_manuais: parsed.auto_upload_manuais !== false
    };
  } catch (_err) {
    return fallback;
  }
}

function getCloudConfig(db) {
  const raw = readRawCloudConfig(db);
  return {
    provider: raw.provider,
    endpoint: raw.endpoint,
    bucket: raw.bucket,
    region: raw.region,
    prefix: raw.prefix,
    access_key_or_user: raw.access_key_or_user,
    has_secret: Boolean(raw.secret_sealed),
    auto_upload_automaticos: raw.auto_upload_automaticos,
    auto_upload_manuais: raw.auto_upload_manuais
  };
}

function updateCloudConfig(db, dataDir, payload = {}, actor = null) {
  const current = readRawCloudConfig(db);
  const prov = payload.provider !== undefined ? String(payload.provider || 'NONE').toUpperCase() : current.provider;
  if (!VALID_PROVIDERS.has(prov)) {
    throw createVaultError('Provedor de nuvem invalido. Use NONE, S3 ou WEBDAV.', 'NUVEM_PROVEDOR_INVALIDO', 400);
  }
  const endpoint = payload.endpoint !== undefined ? validateCloudEndpoint(payload.endpoint) : current.endpoint;
  const next = {
    provider: prov,
    endpoint,
    bucket: payload.bucket !== undefined ? String(payload.bucket || '').trim().slice(0, 120) : current.bucket,
    region: payload.region !== undefined ? (String(payload.region || 'auto').trim().slice(0, 40) || 'auto') : current.region,
    prefix: payload.prefix !== undefined ? String(payload.prefix || '').trim().replace(/^\/+|\/+$/g, '').slice(0, 120) : current.prefix,
    access_key_or_user: payload.access_key_or_user !== undefined
      ? String(payload.access_key_or_user || '').trim().slice(0, 160)
      : current.access_key_or_user,
    secret_sealed: current.secret_sealed,
    auto_upload_automaticos: payload.auto_upload_automaticos !== undefined
      ? Boolean(payload.auto_upload_automaticos)
      : current.auto_upload_automaticos,
    auto_upload_manuais: payload.auto_upload_manuais !== undefined
      ? Boolean(payload.auto_upload_manuais)
      : current.auto_upload_manuais
  };

  if (payload.clear_secret === true) {
    next.secret_sealed = '';
  } else if (typeof payload.secret === 'string' && payload.secret.trim().length > 0) {
    next.secret_sealed = sealLocalSecret(payload.secret.trim(), dataDir);
  }

  setConfigValue(db, CONFIG_KEY_CLOUD, JSON.stringify(next), 'Configuracao de upload direto em nuvem (S3/R2 ou WebDAV)');
  if (actor) {
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'COFRE',
      acao: 'ATUALIZAR_NUVEM',
      entidade: 'configuracoes',
      resumo: `Nuvem direta configurada (provedor=${next.provider})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  }
  return getCloudConfig(db);
}

function sha256Hex(bufOrStr) {
  return crypto.createHash('sha256').update(bufOrStr).digest('hex');
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeRfc3986Path(rawPath) {
  return rawPath.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

function buildS3PutRequest({ endpoint, bucket, region, objectKey, accessKey, secretKey, bodyBuf }) {
  const baseUrl = new URL(endpoint);
  const basePath = baseUrl.pathname.replace(/\/+$/, '');
  const cleanKey = objectKey.replace(/^\/+/, '');
  const rawPathname = `${basePath}/${bucket ? `${bucket}/` : ''}${cleanKey}`;
  const canonicalUri = encodeRfc3986Path(rawPathname).replace(/\/+/g, '/');
  const targetUrl = `${baseUrl.origin}${canonicalUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(bodyBuf);
  const hostHeader = baseUrl.host;

  const canonicalHeaders = `host:${hostHeader}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = ['PUT', canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  return {
    url: targetUrl,
    headers: {
      Host: hostHeader,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      'Content-Type': 'application/octet-stream',
      Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
    }
  };
}

function buildObjectKey(prefix, folder, fileName) {
  return [prefix, folder, path.basename(fileName)].filter(Boolean).join('/');
}

async function performCloudPut(cfg, secret, { fileName, folder, bodyBuf }, fetchImpl = globalThis.fetch) {
  const objectKey = buildObjectKey(cfg.prefix, folder, fileName);
  if (cfg.provider === 'S3') {
    if (!cfg.bucket || !cfg.access_key_or_user || !secret) {
      return { uploaded: false, error: 'Informe Endpoint, Bucket, Access Key e Secret Key para S3/R2.' };
    }
    const signed = buildS3PutRequest({
      endpoint: cfg.endpoint,
      bucket: cfg.bucket,
      region: cfg.region || 'auto',
      objectKey,
      accessKey: cfg.access_key_or_user,
      secretKey: secret,
      bodyBuf
    });
    const res = await fetchImpl(signed.url, { method: 'PUT', headers: signed.headers, body: bodyBuf, signal: AbortSignal.timeout(15000) });
    if (!res.ok) return { uploaded: false, status: res.status, error: `S3/R2 retornou HTTP ${res.status}` };
    return { uploaded: true, provider: 'S3', remote_key: objectKey, status: res.status };
  }

  if (cfg.provider === 'WEBDAV') {
    if (!cfg.access_key_or_user || !secret) {
      return { uploaded: false, error: 'Informe Usuario e Senha/App Password para WebDAV.' };
    }
    const baseUrl = cfg.endpoint.replace(/\/+$/, '');
    const targetUrl = `${baseUrl}/${encodeRfc3986Path(objectKey)}`;
    const basic = Buffer.from(`${cfg.access_key_or_user}:${secret}`, 'utf8').toString('base64');
    const res = await fetchImpl(targetUrl, {
      method: 'PUT',
      headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/octet-stream' },
      body: bodyBuf,
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) return { uploaded: false, status: res.status, error: `WebDAV retornou HTTP ${res.status}` };
    return { uploaded: true, provider: 'WEBDAV', remote_key: objectKey, status: res.status };
  }

  return { uploaded: false, skipped: true };
}

async function uploadBackupToCloud(db, dataDir, { filePath, fileName, folder = 'manuais' }, fetchImpl = globalThis.fetch) {
  const cfg = readRawCloudConfig(db);
  if (cfg.provider === 'NONE' || !cfg.endpoint) {
    return { uploaded: false, skipped: true };
  }
  const isAuto = folder === 'automaticos';
  if (isAuto && !cfg.auto_upload_automaticos) return { uploaded: false, skipped: true };
  if (!isAuto && !cfg.auto_upload_manuais) return { uploaded: false, skipped: true };

  const secret = cfg.secret_sealed ? unsealLocalSecret(cfg.secret_sealed, dataDir) : '';
  try {
    const bodyBuf = fs.readFileSync(filePath);
    return await performCloudPut(cfg, secret, { fileName, folder, bodyBuf }, fetchImpl);
  } catch (err) {
    return { uploaded: false, error: err.message || 'Falha de rede no envio para nuvem.' };
  }
}

async function testCloudConnection(db, dataDir, override = {}, fetchImpl = globalThis.fetch) {
  const current = readRawCloudConfig(db);
  const prov = override.provider !== undefined ? String(override.provider || 'NONE').toUpperCase() : current.provider;
  if (!VALID_PROVIDERS.has(prov) || prov === 'NONE') {
    return { ok: true, connected: false, message: 'Selecione S3/R2 ou WebDAV para testar.' };
  }
  const endpoint = override.endpoint !== undefined ? validateCloudEndpoint(override.endpoint) : current.endpoint;
  if (!endpoint) {
    return { ok: true, connected: false, message: 'Informe a URL do Endpoint.' };
  }
  const cfg = {
    ...current,
    provider: prov,
    endpoint,
    bucket: override.bucket !== undefined ? String(override.bucket || '').trim() : current.bucket,
    region: override.region !== undefined ? (String(override.region || 'auto').trim() || 'auto') : current.region,
    prefix: override.prefix !== undefined ? String(override.prefix || '').trim().replace(/^\/+|\/+$/g, '') : current.prefix,
    access_key_or_user: override.access_key_or_user !== undefined ? String(override.access_key_or_user || '').trim() : current.access_key_or_user
  };
  const secret = (typeof override.secret === 'string' && override.secret.trim())
    ? override.secret.trim()
    : (current.secret_sealed ? unsealLocalSecret(current.secret_sealed, dataDir) : '');

  try {
    const probe = await performCloudPut(
      cfg,
      secret,
      { fileName: 'cti-teste-conexao.txt', folder: 'teste', bodyBuf: Buffer.from(`CTI Pro CRM OK ${new Date().toISOString()}\n`) },
      fetchImpl
    );
    return {
      ok: true,
      connected: Boolean(probe.uploaded),
      message: probe.uploaded
        ? `Conexao ${prov} confirmada! Arquivo de teste gravado em ${probe.remote_key}.`
        : (probe.error || 'Falha ao enviar teste.')
    };
  } catch (err) {
    return { ok: true, connected: false, message: err.message || 'Falha ao conectar na nuvem.' };
  }
}

module.exports = {
  getCloudConfig,
  updateCloudConfig,
  uploadBackupToCloud,
  testCloudConnection
};
