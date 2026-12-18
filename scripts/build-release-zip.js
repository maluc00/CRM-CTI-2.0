'use strict';

/**
 * Empacotador de release para publicar no GitHub Releases ou servidor estatico.
 * Exclui data/, node_modules/, .git/, tests/ e releases/ mantendo isolamento absoluto.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { buildZipBuffer } = require('../src/utils/zip-lite');

const ROOT_FILES = ['server.js', 'package.json', 'iniciar.bat', 'AGENTS.md', 'DESIGN.md'];
const INSTALLER_ROOT_FILES = ['server.js', 'package.json', 'package-lock.json', 'iniciar.bat', 'README.md', 'AGENTS.md', 'DESIGN.md'];
const INSTALLER_BOOTSTRAP_FILES = ['data/schema.sql', 'data/seed.sql'];
const INCLUDE_DIRS = ['src', 'public', 'scripts'];

function collectDirEntries(dirPath, rootDir, entries = []) {
  if (!fs.existsSync(dirPath)) return entries;
  const items = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const item of items) {
    const abs = path.join(dirPath, item.name);
    if (item.isDirectory()) {
      collectDirEntries(abs, rootDir, entries);
    } else if (item.isFile()) {
      const rel = path.relative(rootDir, abs).replace(/\\/g, '/');
      if (rel.startsWith('data/') || rel.endsWith('.db') || rel.endsWith('.ctibkp')) continue;
      entries.push({ name: rel, data: fs.readFileSync(abs) });
    }
  }
  return entries;
}

function buildReleaseBundle(rootDir = path.resolve(__dirname, '..')) {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const version = String(pkg.version || '1.0.0').trim().replace(/^v/i, '');
  const entries = [];

  for (const file of ROOT_FILES) {
    const abs = path.join(rootDir, file);
    if (fs.existsSync(abs)) {
      entries.push({ name: file, data: fs.readFileSync(abs) });
    }
  }
  for (const dir of INCLUDE_DIRS) {
    collectDirEntries(path.join(rootDir, dir), rootDir, entries);
  }

  const zipBuf = buildZipBuffer(entries);
  const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');
  const outDir = path.join(rootDir, 'releases');
  fs.mkdirSync(outDir, { recursive: true });

  const zipName = `cti-pro-crm-v${version}.zip`;
  const zipPath = path.join(outDir, zipName);
  fs.writeFileSync(zipPath, zipBuf);

  const manifest = {
    version,
    published_at: new Date().toISOString(),
    notes: `Pacote oficial CTI Pro CRM v${version}`,
    download_url: zipName,
    sha256,
    files_count: entries.length
  };
  const manifestPath = path.join(outDir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  return { version, zipPath, manifestPath, sha256, filesCount: entries.length, sizeBytes: zipBuf.length };
}

function buildInstallerBundle(rootDir = path.resolve(__dirname, '..')) {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const version = String(pkg.version || '1.1.0').trim().replace(/^v/i, '');
  const entries = [];

  for (const file of INSTALLER_ROOT_FILES) {
    const abs = path.join(rootDir, file);
    if (fs.existsSync(abs)) {
      entries.push({ name: file, data: fs.readFileSync(abs) });
    }
  }
  for (const dir of INCLUDE_DIRS) {
    collectDirEntries(path.join(rootDir, dir), rootDir, entries);
  }
  for (const file of INSTALLER_BOOTSTRAP_FILES) {
    const abs = path.join(rootDir, file);
    if (fs.existsSync(abs)) {
      entries.push({ name: file, data: fs.readFileSync(abs) });
    }
  }

  const zipBuf = buildZipBuffer(entries);
  const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');
  const outDir = path.join(rootDir, 'releases');
  fs.mkdirSync(outDir, { recursive: true });

  const zipName = `cti-pro-crm-v${version}-instalador.zip`;
  const zipPath = path.join(outDir, zipName);
  fs.writeFileSync(zipPath, zipBuf);

  return { version, zipPath, sha256, filesCount: entries.length, sizeBytes: zipBuf.length };
}

if (require.main === module) {
  if (process.argv.includes('--installer')) {
    const res = buildInstallerBundle();
    console.log(`Instalador limpo gerado: ${res.zipPath}`);
    console.log(`Arquivos: ${res.filesCount} | Tamanho: ${res.sizeBytes} bytes | SHA-256: ${res.sha256}`);
  } else {
    const res = buildReleaseBundle();
    console.log(`Release gerada: ${res.zipPath}`);
    console.log(`Arquivos: ${res.filesCount} | Tamanho: ${res.sizeBytes} bytes | SHA-256: ${res.sha256}`);
    console.log(`Manifesto: ${res.manifestPath}`);
  }
}

module.exports = {
  buildReleaseBundle,
  buildInstallerBundle
};
