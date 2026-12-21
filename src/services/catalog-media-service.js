'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { logAudit } = require('./audit-service');
const { parseWebpBuffer } = require('./os-media-service');

function buildActivePhotoMap(db) {
  const rows = db.prepare(
    `SELECT item_id,
            COUNT(*) AS total_fotos,
            MAX(CASE WHEN eh_ativa = 1 THEN id ELSE NULL END) AS foto_ativa_id,
            MAX(CASE WHEN eh_ativa = 1 THEN caminho_arquivo ELSE NULL END) AS foto_ativa_path,
            MAX(id) AS last_id
     FROM catalogo_fotos
     WHERE ativo = 1
     GROUP BY item_id`
  ).all();

  const map = new Map();
  if (rows.length === 0) return map;

  const fallbackStmt = db.prepare('SELECT id, caminho_arquivo FROM catalogo_fotos WHERE id = ? AND ativo = 1');
  for (const row of rows) {
    let activeId = row.foto_ativa_id;
    let activePath = row.foto_ativa_path;
    if (!activePath && row.last_id) {
      const fb = fallbackStmt.get(row.last_id);
      if (fb) {
        activeId = fb.id;
        activePath = fb.caminho_arquivo;
      }
    }
    map.set(row.item_id, {
      foto_ativa_id: activeId || null,
      foto_ativa_url: activePath ? `/media/${activePath}` : '',
      total_fotos: Number(row.total_fotos || 0)
    });
  }
  return map;
}

function listItemPhotos(db, itemId) {
  const rows = db.prepare(
    `SELECT id, item_id, caminho_arquivo, tamanho_bytes, eh_ativa, criado_em
     FROM catalogo_fotos
     WHERE item_id = ? AND ativo = 1
     ORDER BY eh_ativa DESC, id DESC`
  ).all(Number(itemId));

  return rows.map((r) => ({
    id: r.id,
    item_id: r.item_id,
    caminho_arquivo: r.caminho_arquivo,
    url: `/media/${r.caminho_arquivo}`,
    tamanho_bytes: Number(r.tamanho_bytes || 0),
    eh_ativa: Number(r.eh_ativa || 0) === 1,
    criado_em: r.criado_em
  }));
}

function saveCatalogPhoto(db, dataDir, itemId, payload = {}, actor = {}) {
  const item = db
    .prepare('SELECT id, nome_tecnico FROM catalogo_itens WHERE id = ? AND ativo = 1')
    .get(Number(itemId));
  if (!item) {
    const err = new Error('Item não encontrado.');
    err.statusCode = 404;
    throw err;
  }

  const buf = parseWebpBuffer(payload.content_base64);
  const fileName = `item-${item.id}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}.webp`;
  const mediaRoot = path.resolve(dataDir, 'media');
  const targetDir = path.join(mediaRoot, 'catalogo');
  fs.mkdirSync(targetDir, { recursive: true });
  const absPath = path.join(targetDir, fileName);
  fs.writeFileSync(absPath, buf);
  const relPath = `catalogo/${fileName}`;

  const existingCount = db
    .prepare('SELECT COUNT(*) AS c FROM catalogo_fotos WHERE item_id = ? AND ativo = 1')
    .get(item.id)?.c || 0;
  const shouldActivate = existingCount === 0 || payload.definir_ativa !== false;

  const savedId = db.transaction(() => {
    if (shouldActivate) {
      db.prepare('UPDATE catalogo_fotos SET eh_ativa = 0 WHERE item_id = ? AND ativo = 1').run(item.id);
    }
    const info = db.prepare(
      'INSERT INTO catalogo_fotos (item_id, caminho_arquivo, tamanho_bytes, eh_ativa) VALUES (?, ?, ?, ?)'
    ).run(item.id, relPath, buf.length, shouldActivate ? 1 : 0);
    const id = Number(info.lastInsertRowid);

    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CATALOGO',
      acao: 'ANEXAR_FOTO_ITEM',
      entidade: 'catalogo_fotos',
      entidadeId: id,
      resumo: `Foto anexada ao item ${item.nome_tecnico}${shouldActivate ? ' (ativa)' : ''}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
    return id;
  })();

  return {
    foto: {
      id: savedId,
      item_id: item.id,
      caminho_arquivo: relPath,
      url: `/media/${relPath}`,
      tamanho_bytes: buf.length,
      eh_ativa: shouldActivate
    },
    fotos: listItemPhotos(db, item.id)
  };
}

function setActiveCatalogPhoto(db, itemId, photoId, actor = {}) {
  const row = db
    .prepare('SELECT id, item_id FROM catalogo_fotos WHERE id = ? AND item_id = ? AND ativo = 1')
    .get(Number(photoId), Number(itemId));
  if (!row) {
    const err = new Error('Foto não encontrada para este item.');
    err.statusCode = 404;
    throw err;
  }

  db.transaction(() => {
    db.prepare('UPDATE catalogo_fotos SET eh_ativa = 0 WHERE item_id = ? AND ativo = 1').run(row.item_id);
    db.prepare('UPDATE catalogo_fotos SET eh_ativa = 1 WHERE id = ?').run(row.id);
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CATALOGO',
      acao: 'ATIVAR_FOTO_ITEM',
      entidade: 'catalogo_fotos',
      entidadeId: row.id,
      resumo: `Foto #${row.id} definida como ativa no item #${row.item_id}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return { ok: true, fotos: listItemPhotos(db, row.item_id) };
}

function deleteCatalogPhoto(db, dataDir, itemId, photoId, actor = {}) {
  const row = db
    .prepare('SELECT * FROM catalogo_fotos WHERE id = ? AND item_id = ? AND ativo = 1')
    .get(Number(photoId), Number(itemId));
  if (!row) {
    const err = new Error('Foto não encontrada para este item.');
    err.statusCode = 404;
    throw err;
  }

  const mediaRoot = path.resolve(dataDir, 'media');
  const cleanRel = String(row.caminho_arquivo || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const absPath = path.resolve(mediaRoot, cleanRel);

  db.transaction(() => {
    db.prepare('UPDATE catalogo_fotos SET ativo = 0, eh_ativa = 0 WHERE id = ?').run(row.id);
    if (Number(row.eh_ativa) === 1) {
      const next = db
        .prepare('SELECT id FROM catalogo_fotos WHERE item_id = ? AND ativo = 1 ORDER BY id DESC LIMIT 1')
        .get(row.item_id);
      if (next) {
        db.prepare('UPDATE catalogo_fotos SET eh_ativa = 1 WHERE id = ?').run(next.id);
      }
    }
    if (absPath.startsWith(mediaRoot + path.sep) && fs.existsSync(absPath)) {
      try { fs.unlinkSync(absPath); } catch (_err) { /* Ignora falha de unlink */ }
    }
    logAudit(db, {
      operadorId: actor.id || null,
      operadorNome: actor.nome || 'SISTEMA',
      modulo: 'CATALOGO',
      acao: 'REMOVER_FOTO_ITEM',
      entidade: 'catalogo_fotos',
      entidadeId: row.id,
      resumo: `Foto #${row.id} removida do item #${row.item_id}`,
      ipOrigem: actor.ipOrigem || '127.0.0.1'
    });
  })();

  return { ok: true, fotos: listItemPhotos(db, row.item_id) };
}

module.exports = {
  buildActivePhotoMap,
  listItemPhotos,
  saveCatalogPhoto,
  setActiveCatalogPhoto,
  deleteCatalogPhoto
};
