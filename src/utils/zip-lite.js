'use strict';

/**
 * Leitor e gerador ZIP zero-dependencia com validacao de CRC32.
 * Suporta STORE (metodo 0) e DEFLATE (metodo 8 via node:zlib).
 */

const zlib = require('node:zlib');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function normalizeZipName(rawName) {
  return String(rawName || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

function buildZipBuffer(entries = []) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const item of entries) {
    const cleanName = normalizeZipName(item.name);
    if (!cleanName) continue;
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const dataBuf = Buffer.isBuffer(item.data) ? item.data : Buffer.from(String(item.data ?? ''), 'utf8');
    const crc = crc32(dataBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(0, 8); // STORE
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuf, dataBuf);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  const totalEntries = Math.floor(centralParts.length / 2);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(totalEntries, 8);
  eocd.writeUInt16LE(totalEntries, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function findEocdOffset(buf) {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      return i;
    }
  }
  return -1;
}

function parseZipBuffer(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.length < 22) {
    const err = new Error('Arquivo ZIP invalido ou truncado.');
    err.code = 'ZIP_INVALIDO';
    err.statusCode = 400;
    throw err;
  }

  const eocdOffset = findEocdOffset(buf);
  if (eocdOffset < 0) {
    const err = new Error('Assinatura EOCD nao encontrada: arquivo nao e um ZIP valido.');
    err.code = 'ZIP_INVALIDO';
    err.statusCode = 400;
    throw err;
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (cdOffset + 46 > buf.length && totalEntries > 0) {
    const err = new Error('Diretorio central do ZIP corrompido.');
    err.code = 'ZIP_INVALIDO';
    err.statusCode = 400;
    throw err;
  }

  const MAX_ENTRY_BYTES = 50 * 1024 * 1024;
  const MAX_TOTAL_BYTES = 80 * 1024 * 1024;
  const entries = [];
  let totalUncompressed = 0;
  let ptr = cdOffset;
  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (ptr + 46 > buf.length || buf.readUInt32LE(ptr) !== 0x02014b50) {
      const err = new Error('Registro central ZIP invalido.');
      err.code = 'ZIP_INVALIDO';
      err.statusCode = 400;
      throw err;
    }

    const method = buf.readUInt16LE(ptr + 10);
    const expectedCrc = buf.readUInt32LE(ptr + 16);
    const compSize = buf.readUInt32LE(ptr + 20);
    const uncompSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localOffset = buf.readUInt32LE(ptr + 42);
    const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;

    if (uncompSize > MAX_ENTRY_BYTES) {
      const err = new Error(`Entrada ZIP excede limite de 50 MB: ${name}`);
      err.code = 'ZIP_LIMITE_EXCEDIDO';
      err.statusCode = 400;
      throw err;
    }

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      const err = new Error(`Cabecalho local invalido para ${name}.`);
      err.code = 'ZIP_INVALIDO';
      err.statusCode = 400;
      throw err;
    }

    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = buf.subarray(dataStart, dataStart + compSize);

    let data;
    if (method === 0) {
      data = Buffer.from(rawSlice);
    } else if (method === 8) {
      try {
        data = zlib.inflateRawSync(rawSlice, { maxOutputLength: MAX_ENTRY_BYTES });
      } catch (_inflateErr) {
        const err = new Error(`Entrada ZIP excede limite seguro de descompressao: ${name}`);
        err.code = 'ZIP_LIMITE_EXCEDIDO';
        err.statusCode = 400;
        throw err;
      }
    } else {
      const err = new Error(`Metodo de compressao ZIP (${method}) nao suportado para ${name}.`);
      err.code = 'ZIP_METODO_NAO_SUPORTADO';
      err.statusCode = 400;
      throw err;
    }

    totalUncompressed += data.length;
    if (totalUncompressed > MAX_TOTAL_BYTES) {
      const err = new Error('Tamanho total extraido do ZIP excede o limite seguro de 80 MB.');
      err.code = 'ZIP_LIMITE_EXCEDIDO';
      err.statusCode = 400;
      throw err;
    }

    const actualCrc = crc32(data);
    if (actualCrc !== expectedCrc || data.length !== uncompSize) {
      const err = new Error(`CRC32 divergente ao extrair ${name}.`);
      err.code = 'ZIP_CRC_INVALIDO';
      err.statusCode = 400;
      throw err;
    }

    entries.push({
      name: normalizeZipName(name),
      data,
      size: data.length,
      compressedSize: compSize,
      method
    });
  }

  return entries;
}

module.exports = {
  crc32,
  normalizeZipName,
  buildZipBuffer,
  parseZipBuffer
};
