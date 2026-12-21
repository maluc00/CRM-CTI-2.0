'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { logAudit } = require('./audit-service');
const { ValidationError } = require('./settings-service');

const MAX_WEBP_BYTES = 900 * 1024;

function parseWebpBuffer(contentBase64) {
  if (typeof contentBase64 !== 'string' || !contentBase64.trim()) {
    throw new ValidationError('Imagem WebP em base64 e obrigatoria.');
  }
  const clean = contentBase64.replace(/^data:image\/webp;base64,/i, '').trim();
  const buf = Buffer.from(clean, 'base64');
  if (buf.length < 16 || buf.length > MAX_WEBP_BYTES) {
    throw new ValidationError('Arquivo WebP invalido ou acima de 900 KB.');
  }
  const isRiff = buf.subarray(0, 4).toString('ascii') === 'RIFF';
  const isWebp = buf.subarray(8, 12).toString('ascii') === 'WEBP';
  if (!isRiff || !isWebp) {
    throw new ValidationError('Assinatura binaria invalida: envie apenas imagem no formato WebP.');
  }
  return buf;
}

function saveOrderPhoto(db, dataDir, osId, payload = {}, actor = {}) {
  const os = db.prepare('SELECT id, codigo_os FROM ordens_servico WHERE id = ? AND ativo = 1').get(Number(osId));
  if (!os) {
    const err = new Error('Ordem de servico nao encontrada.');
    err.statusCode = 404;
    throw err;
  }

  const momento = String(payload.momento || 'ANTES').toUpperCase();
  if (!['ANTES', 'DEPOIS'].includes(momento)) {
    throw new ValidationError('Momento da foto deve ser ANTES ou DEPOIS.');
  }

  const buf = parseWebpBuffer(payload.content_base64);
  const now = new Date();
  const monthDir = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const fileName = `${os.codigo_os.toLowerCase()}-${momento.toLowerCase()}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}.webp`;
  const mediaRoot = path.resolve(dataDir, 'media');
  const targetDir = path.join(mediaRoot, monthDir);
  fs.mkdirSync(targetDir, { recursive: true });
  const absPath = path.join(targetDir, fileName);
  fs.writeFileSync(absPath, buf);
  const relPath = `${monthDir}/${fileName}`;

  const info = db.prepare(
    'INSERT INTO os_fotos (os_id, momento, caminho_arquivo, tamanho_bytes) VALUES (?, ?, ?, ?)'
  ).run(os.id, momento, relPath, buf.length);

  logAudit(db, {
    operadorId: actor.id || null,
    operadorNome: actor.nome || 'SISTEMA',
    modulo: 'OS',
    acao: 'ANEXAR_FOTO',
    entidade: 'os_fotos',
    entidadeId: Number(info.lastInsertRowid),
    resumo: `Foto ${momento} anexada na ${os.codigo_os}`,
    ipOrigem: actor.ipOrigem || '127.0.0.1'
  });

  return {
    id: Number(info.lastInsertRowid),
    os_id: os.id,
    momento,
    caminho_arquivo: relPath,
    url: `/media/${relPath}`,
    tamanho_bytes: buf.length
  };
}

function deleteOrderPhoto(db, dataDir, osId, photoId, actor = {}) {
  const row = db.prepare('SELECT * FROM os_fotos WHERE id = ? AND os_id = ? AND ativo = 1').get(Number(photoId), Number(osId));
  if (!row) {
    const err = new Error('Foto nao encontrada nesta OS.');
    err.statusCode = 404;
    throw err;
  }

  const mediaRoot = path.resolve(dataDir, 'media');
  const cleanRel = String(row.caminho_arquivo || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const absPath = path.resolve(mediaRoot, cleanRel);

  db.transaction(() => {
    db.prepare('UPDATE os_fotos SET ativo = 0 WHERE id = ?').run(row.id);
    if (absPath.startsWith(mediaRoot + path.sep) && fs.existsSync(absPath)) {
      fs.unlinkSync(absPath);
    }
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'OS',
      acao: 'REMOVER_FOTO',
      entidade: 'os_fotos',
      entidadeId: row.id,
      resumo: `Foto #${row.id} (${row.momento}) removida da OS #${osId}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return { ok: true, id: row.id };
}

module.exports = {
  parseWebpBuffer,
  saveOrderPhoto,
  deleteOrderPhoto
};
