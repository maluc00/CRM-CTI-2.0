'use strict';

/**
 * Servico de Auto-Update seguro via GitHub Releases, manifest.json ou upload ZIP offline.
 * Isola estritamente data/, *.db e *.ctibkp, cria backup preventivo pre-update e roda migracoes.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseZipBuffer, normalizeZipName } = require('../utils/zip-lite');
const { writeAtomicBuffer } = require('../utils/vault-crypto');
const { createLightningBackup } = require('./backup-vault-service');
const { compareSemver, runPendingMigrations, getDatabaseSchemaVersion } = require('../db/migrator');
const { isPrivateLanIp } = require('../utils/crypto-auth');
const { logAudit } = require('./audit-service');
const {
  getStagedUpdate,
  readStagedZipBuffer,
  clearStagedUpdate,
  stageRemoteUpdate,
  setStagedApplyOnNextBoot
} = require('./updater-staging-service');

const CONFIG_KEY_UPDATER = 'updater_config_json';
const CONFIG_KEY_LAST_CHECK = 'updater_last_check_json';
const CONFIG_KEY_HISTORY = 'updater_history_json';
const DEFAULT_UPDATER_SOURCE = 'maluc00/CRM-CTI-2.0';

const MAX_UPDATE_ZIP_BYTES = 35 * 1024 * 1024;
const ALLOWED_ROOT_FILES = new Set(['server.js', 'package.json', 'iniciar.bat', 'AGENTS.md', 'DESIGN.md']);
const ALLOWED_PREFIXES = ['src/', 'public/', 'scripts/'];
const BLOCKED_PATTERNS = [
  /^data(\/|$)/i,
  /\.db(-wal|-shm)?$/i,
  /\.ctibkp$/i,
  /(^|\/)\.env/i,
  /^node_modules(\/|$)/i,
  /^\.git(\/|$)/i
];

function createUpdaterError(message, code, statusCode = 400) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = statusCode;
  return err;
}

function getConfigJson(db, key, fallback) {
  const row = db.prepare('SELECT valor FROM configuracoes WHERE chave = ?').get(String(key));
  if (!row || !row.valor) return fallback;
  try {
    return JSON.parse(row.valor);
  } catch (_err) {
    return fallback;
  }
}

function setConfigJson(db, key, value, description) {
  db.prepare(
    `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em)
     VALUES (?, ?, ?, datetime('now', 'localtime'))
     ON CONFLICT(chave) DO UPDATE SET
       valor = excluded.valor,
       atualizado_em = datetime('now', 'localtime')`
  ).run(String(key), JSON.stringify(value), String(description || key));
}

function readAppVersion(rootDir) {
  try {
    const pkgPath = path.join(rootDir, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return String(pkg.version || '1.0.0').trim().replace(/^v/i, '');
  } catch (_err) {
    return '1.0.0';
  }
}

function normalizeUpdateSource(rawSource) {
  const clean = String(rawSource || '').trim();
  if (!clean) return { source: '', url: '', type: 'NONE' };

  if (/^[a-z0-9._-]+\/[a-z0-9._-]+$/i.test(clean)) {
    return {
      source: clean,
      url: `https://api.github.com/repos/${clean}/releases/latest`,
      type: 'GITHUB_RELEASES'
    };
  }

  let parsed;
  try {
    parsed = new URL(clean);
  } catch (_err) {
    throw createUpdaterError('Origem de atualizacao invalida. Informe usuario/repo ou URL http(s).', 'ORIGEM_UPDATER_INVALIDA', 400);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw createUpdaterError('Apenas URLs http:// ou https:// sao permitidas.', 'ORIGEM_UPDATER_INVALIDA', 400);
  }

  const isGithubApi = /api\.github\.com$/i.test(parsed.hostname) || /\/releases\/latest$/i.test(parsed.pathname);
  return {
    source: clean,
    url: parsed.toString(),
    type: isGithubApi ? 'GITHUB_RELEASES' : 'CUSTOM_MANIFEST'
  };
}

function getUpdaterConfig(db) {
  const cfg = getConfigJson(db, CONFIG_KEY_UPDATER, {});
  return {
    source: cfg.source !== undefined ? String(cfg.source) : DEFAULT_UPDATER_SOURCE,
    auto_check_on_start: cfg.auto_check_on_start !== false
  };
}

function updateUpdaterConfig(db, payload = {}, actor = null) {
  const current = getUpdaterConfig(db);
  const rawSource = payload.source !== undefined ? String(payload.source || '').trim() : current.source;
  const normalized = normalizeUpdateSource(rawSource);
  const next = {
    source: normalized.source,
    auto_check_on_start: payload.auto_check_on_start !== undefined
      ? Boolean(payload.auto_check_on_start)
      : current.auto_check_on_start
  };
  setConfigJson(db, CONFIG_KEY_UPDATER, next, 'Configuracoes do Auto-Updater');

  if (actor) {
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'UPDATER',
      acao: 'ATUALIZAR_CONFIG',
      entidade: 'configuracoes',
      resumo: `Origem do Updater configurada (${next.source || 'vazia'})`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  }
  return next;
}

function parseRemoteReleasePayload(json) {
  if (!json || typeof json !== 'object') {
    throw createUpdaterError('Resposta remota de atualizacao vazia ou invalida.', 'RESPOSTA_REMOTA_INVALIDA', 502);
  }

  // Formato GitHub Releases API
  if (json.tag_name) {
    const rawVersion = String(json.tag_name || '').trim().replace(/^v/i, '');
    const assets = Array.isArray(json.assets) ? json.assets : [];
    const zipAsset = assets.find((a) => /\.zip$/i.test(String(a.name || '')) && !/-instalador\.zip$/i.test(String(a.name || '')))
      || assets.find((a) => /\.zip$/i.test(String(a.name || '')));
    const notes = String(json.body || '').trim();
    const shaMatch = notes.match(/sha256\s*:\s*([a-f0-9]{64})/i);
    return {
      source_type: 'GITHUB_RELEASES',
      latest_version: rawVersion,
      notes,
      download_url: String((zipAsset && zipAsset.browser_download_url) || json.zipball_url || ''),
      sha256: shaMatch ? shaMatch[1].toLowerCase() : '',
      published_at: String(json.published_at || ''),
      html_url: String(json.html_url || '')
    };
  }

  // Formato Custom Manifest JSON
  const version = String(json.version || '').trim().replace(/^v/i, '');
  if (!version) {
    throw createUpdaterError('Manifesto remoto nao informou o campo version.', 'RESPOSTA_REMOTA_INVALIDA', 502);
  }
  return {
    source_type: 'CUSTOM_MANIFEST',
    latest_version: version,
    notes: String(json.notes || '').trim(),
    download_url: String(json.download_url || '').trim(),
    sha256: String(json.sha256 || '').trim().toLowerCase(),
    published_at: String(json.published_at || ''),
    html_url: String(json.html_url || '')
  };
}

async function checkSystemUpdate(db, rootDir, opts = {}) {
  const currentVersion = readAppVersion(rootDir);
  const cfg = getUpdaterConfig(db);
  const rawSource = opts.source !== undefined ? String(opts.source || '').trim() : cfg.source;
  const checkedAt = new Date().toISOString();

  if (!rawSource) {
    return {
      ok: false,
      offline: false,
      current_version: currentVersion,
      update_available: false,
      error: 'Configure o repositorio GitHub (usuario/repo) ou URL do manifest.json primeiro.',
      checked_at: checkedAt
    };
  }

  const normalized = normalizeUpdateSource(rawSource);
  try {
    const res = await fetch(normalized.url, {
      method: 'GET',
      signal: AbortSignal.timeout(Number(opts.timeoutMs || 4500)),
      headers: {
        'User-Agent': 'CTI-Pro-CRM-Updater',
        Accept: 'application/json'
      }
    });
    if (!res.ok) {
      throw new Error(`Servidor remoto retornou HTTP ${res.status}`);
    }
    const payload = await res.json();
    const parsed = parseRemoteReleasePayload(payload);
    const updateAvailable = compareSemver(parsed.latest_version, currentVersion) > 0;
    const summary = {
      ok: true,
      offline: false,
      source: normalized.source,
      url: normalized.url,
      current_version: currentVersion,
      update_available: updateAvailable,
      ...parsed,
      checked_at: checkedAt
    };
    if (opts.stageInBackground && opts.dataDir && updateAvailable) {
      summary.staged = await stageRemoteUpdate(db, opts.dataDir, summary, opts);
    }
    setConfigJson(db, CONFIG_KEY_LAST_CHECK, summary, 'Ultima verificacao de atualizacao');
    return summary;
  } catch (err) {
    const offlineSummary = {
      ok: false,
      offline: true,
      source: normalized.source,
      url: normalized.url,
      current_version: currentVersion,
      update_available: false,
      error: `Sem conexao ou origem indisponivel: ${err.message}`,
      checked_at: checkedAt
    };
    setConfigJson(db, CONFIG_KEY_LAST_CHECK, offlineSummary, 'Ultima verificacao de atualizacao');
    return offlineSummary;
  }
}

function stripSingleRootPrefix(entries) {
  if (!entries.length) return entries;
  const firstSlash = entries[0].name.indexOf('/');
  if (firstSlash <= 0) return entries;
  const candidate = entries[0].name.slice(0, firstSlash + 1);
  if (!entries.every((e) => e.name.startsWith(candidate))) return entries;

  const strippedNames = entries.map((e) => e.name.slice(candidate.length));
  const looksLikeRepoWrapper = strippedNames.some((n) => n === 'package.json' || n === 'server.js' || n.startsWith('src/') || n.startsWith('public/'));
  if (!looksLikeRepoWrapper) return entries;

  return entries
    .map((e, idx) => ({ ...e, name: strippedNames[idx] }))
    .filter((e) => e.name.length > 0);
}

function validateSafeZipPath(relPath) {
  const normalized = normalizeZipName(relPath);
  if (!normalized || normalized.includes('\0')) {
    throw createUpdaterError(`Caminho invalido no pacote ZIP: ${relPath}`, 'PATH_TRAVERSAL_BLOQUEADO', 400);
  }
  if (/^[a-zA-Z]:/.test(normalized) || relPath.startsWith('/') || relPath.startsWith('\\')) {
    throw createUpdaterError(`Caminho absoluto bloqueado no ZIP: ${relPath}`, 'PATH_TRAVERSAL_BLOQUEADO', 400);
  }
  const parts = normalized.split('/');
  if (parts.some((seg) => seg === '..' || seg === '.')) {
    throw createUpdaterError(`Path traversal bloqueado no pacote ZIP: ${relPath}`, 'PATH_TRAVERSAL_BLOQUEADO', 400);
  }
  return normalized;
}

function classifyPackageEntries(rawEntries) {
  const entries = stripSingleRootPrefix(rawEntries);
  const allowedEntries = [];
  const blockedEntries = [];
  const skippedEntries = [];

  for (const entry of entries) {
    const safeName = validateSafeZipPath(entry.name);
    if (BLOCKED_PATTERNS.some((rx) => rx.test(safeName))) {
      blockedEntries.push(safeName);
      continue;
    }
    const isAllowed = ALLOWED_ROOT_FILES.has(safeName) || ALLOWED_PREFIXES.some((prefix) => safeName.startsWith(prefix));
    if (!isAllowed) {
      skippedEntries.push(safeName);
      continue;
    }
    allowedEntries.push({ ...entry, name: safeName });
  }

  return { allowedEntries, blockedEntries, skippedEntries };
}

async function resolveUpdateZipBuffer(db, dataDir, opts = {}) {
  if (opts.use_staged) {
    const { buffer, staged } = readStagedZipBuffer(db, dataDir);
    return { buffer, sourceLabel: `staging:${staged.file_name}`, stagedVersion: staged.version };
  }
  if (opts.zip_base64) {
    const clean = String(opts.zip_base64).replace(/^data:[^;]+;base64,/i, '').trim();
    const buf = Buffer.from(clean, 'base64');
    if (buf.length > MAX_UPDATE_ZIP_BYTES) {
      throw createUpdaterError('Pacote ZIP excede o limite de 35 MB.', 'PACOTE_MUITO_GRANDE', 400);
    }
    return { buffer: buf, sourceLabel: String(opts.file_name || 'upload-manual.zip') };
  }

  if (opts.download_url) {
    let parsed;
    try {
      parsed = new URL(String(opts.download_url));
    } catch (_err) {
      throw createUpdaterError('URL de download invalida.', 'ORIGEM_UPDATER_INVALIDA', 400);
    }
    const hostClean = String(parsed.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
    const isLocalHost = hostClean === 'localhost' || isPrivateLanIp(hostClean);
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalHost)) {
      throw createUpdaterError('Download remoto exige HTTPS (HTTP permitido apenas em rede local).', 'ORIGEM_UPDATER_INVALIDA', 400);
    }
    const expectedSha = String(opts.expected_sha256 || '').trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(expectedSha)) {
      throw createUpdaterError('Checksum SHA-256 (64 hex) obrigatorio para download remoto.', 'SHA256_OBRIGATORIO', 400);
    }
    const res = await fetch(parsed.toString(), {
      method: 'GET',
      signal: AbortSignal.timeout(Number(opts.timeoutMs || 25000)),
      headers: { 'User-Agent': 'CTI-Pro-CRM-Updater' }
    });
    if (!res.ok) {
      throw createUpdaterError(`Falha ao baixar pacote remoto (HTTP ${res.status}).`, 'DOWNLOAD_FALHOU', 502);
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > MAX_UPDATE_ZIP_BYTES) {
      throw createUpdaterError('Pacote remoto excede o limite de 35 MB.', 'PACOTE_MUITO_GRANDE', 400);
    }
    const actualSha = crypto.createHash('sha256').update(buffer).digest('hex').toLowerCase();
    if (actualSha !== expectedSha) {
      throw createUpdaterError('Checksum SHA-256 do pacote baixado nao confere.', 'SHA256_DIVERGENTE', 400);
    }
    return { buffer, sourceLabel: parsed.toString() };
  }

  throw createUpdaterError('Envie um pacote .zip ou informe download_url para atualizar.', 'PACOTE_AUSENTE', 400);
}

async function applySystemUpdate(db, dataDir, rootDir, opts = {}, actor = null) {
  const { buffer, sourceLabel, stagedVersion } = await resolveUpdateZipBuffer(db, dataDir, opts);
  const parsedEntries = parseZipBuffer(buffer);
  const { allowedEntries, blockedEntries, skippedEntries } = classifyPackageEntries(parsedEntries);

  if (allowedEntries.length === 0) {
    throw createUpdaterError(
      'Nenhum arquivo de aplicacao valido (src/, public/, server.js, package.json) encontrado no pacote.',
      'PACOTE_SEM_ARQUIVOS_VALIDOS',
      400
    );
  }

  // Passo 2 obrigatorio: snapshot preventivo antes de tocar qualquer codigo
  const preUpdateBackup = createLightningBackup(db, dataDir, { tag: 'pre-update' }, null);

  // Passo 3: extracao isolada dentro de rootDir (nunca toca data/)
  const targetRoot = path.resolve(rootDir);
  const appliedFiles = [];
  for (const entry of allowedEntries) {
    const destPath = path.resolve(targetRoot, entry.name);
    if (!destPath.startsWith(targetRoot + path.sep) && destPath !== targetRoot) {
      throw createUpdaterError(`Destino fora da pasta da aplicacao: ${entry.name}`, 'PATH_TRAVERSAL_BLOQUEADO', 400);
    }
    writeAtomicBuffer(destPath, entry.data);
    appliedFiles.push(entry.name);
  }

  // Passo 4: migracoes pendentes + historico + auditoria
  const migrations = runPendingMigrations(db);
  if (opts.use_staged) {
    clearStagedUpdate(db, dataDir);
  }
  const appliedAt = new Date().toISOString();
  const nextVersion = String(opts.target_version || stagedVersion || readAppVersion(targetRoot)).replace(/^v/i, '');

  const history = getConfigJson(db, CONFIG_KEY_HISTORY, []);
  const nextHistory = [
    {
      applied_at: appliedAt,
      version: nextVersion,
      source: sourceLabel,
      applied_count: appliedFiles.length,
      blocked_count: blockedEntries.length,
      pre_update_backup: preUpdateBackup.file_name,
      operador: actor ? actor.nome : 'SISTEMA'
    },
    ...(Array.isArray(history) ? history : [])
  ].slice(0, 30);
  setConfigJson(db, CONFIG_KEY_HISTORY, nextHistory, 'Historico de atualizacoes do sistema');

  if (actor) {
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'UPDATER',
      acao: 'APLICAR_ATUALIZACAO',
      entidade: 'sistema',
      resumo: `Atualizacao aplicada (${appliedFiles.length} arquivos, ${blockedEntries.length} protegidos)`,
      detalhes: { sourceLabel, nextVersion, preUpdateBackup: preUpdateBackup.file_name, blockedEntries },
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  }

  return {
    ok: true,
    applied_at: appliedAt,
    version: nextVersion,
    pre_update_backup: preUpdateBackup.file_name,
    applied_count: appliedFiles.length,
    applied_files: appliedFiles,
    blocked_entries: blockedEntries,
    skipped_entries: skippedEntries,
    migrations,
    restart_recommended: true,
    restart_exit_code: 75
  };
}

async function applyScheduledUpdateOnBootIfDue(db, dataDir, rootDir) {
  const staged = getStagedUpdate(db, dataDir);
  if (!staged || !staged.ready || !staged.apply_on_next_boot) {
    return { applied: false };
  }
  const result = await applySystemUpdate(
    db,
    dataDir,
    rootDir,
    { use_staged: true, target_version: staged.version },
    { id: null, nome: 'SISTEMA (AGENDADO)', ipOrigem: '127.0.0.1' }
  );
  return { applied: true, result };
}

function getUpdaterStatus(db, rootDir, dataDir = null) {
  return {
    current_version: readAppVersion(rootDir),
    schema_version: getDatabaseSchemaVersion(db),
    config: getUpdaterConfig(db),
    last_check: getConfigJson(db, CONFIG_KEY_LAST_CHECK, null),
    staged: dataDir ? getStagedUpdate(db, dataDir) : null,
    history: getConfigJson(db, CONFIG_KEY_HISTORY, []),
    restart_exit_code: 75
  };
}

module.exports = {
  normalizeUpdateSource,
  getUpdaterConfig,
  updateUpdaterConfig,
  checkSystemUpdate,
  applySystemUpdate,
  applyScheduledUpdateOnBootIfDue,
  getUpdaterStatus,
  stageRemoteUpdate,
  setStagedApplyOnNextBoot
};
