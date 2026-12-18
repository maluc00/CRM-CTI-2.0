'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const ALLOWED_EXTS = new Set(['.js', '.css', '.html', '.sql', '.md', '.bat']);
const IGNORED_DIRS = new Set(['node_modules', '.git', 'backups', 'media', 'releases', 'desenvolvimento']);
const IGNORED_REL_PREFIXES = ['public/vendor/'];
const MAX_LINES = 600;
const EMOJI_RE = /[\u2600-\u27BF]|[\uD800-\uDBFF][\uDC00-\uDFFF]/;

function walk(dir, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(ROOT_DIR, full).replace(/\\/g, '/');
    if (IGNORED_REL_PREFIXES.some((prefix) => rel === prefix.slice(0, -1) || rel.startsWith(prefix))) {
      continue;
    }
    if (entry.isDirectory()) {
      walk(full, results);
      continue;
    }
    const ext = path.extname(entry.name).toLowerCase();
    if (ALLOWED_EXTS.has(ext)) {
      results.push(full);
    }
  }
  return results;
}

function runAudit() {
  const files = walk(ROOT_DIR);
  const lineViolations = [];
  const emojiViolations = [];

  for (const filePath of files) {
    const rel = path.relative(ROOT_DIR, filePath).replace(/\\/g, '/');
    const content = fs.readFileSync(filePath, 'utf8');
    const lines = content === '' ? 0 : content.split(/\r?\n/).length;
    if (lines > MAX_LINES) {
      lineViolations.push({ rel, lines });
    }
    if (EMOJI_RE.test(content)) {
      emojiViolations.push(rel);
    }
  }

  console.log(`Arquivos auditados: ${files.length}`);
  if (lineViolations.length > 0) {
    console.error('ERRO - Arquivos acima de 600 linhas:', lineViolations);
  }
  if (emojiViolations.length > 0) {
    console.error('ERRO - Arquivos contendo emojis/pictogramas:', emojiViolations);
  }

  if (lineViolations.length > 0 || emojiViolations.length > 0) {
    process.exit(1);
  }
  console.log('AUDITORIA OK: 100% dos arquivos <= 600 linhas e zero emojis.');
}

runAudit();
