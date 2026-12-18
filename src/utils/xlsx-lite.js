'use strict';

const path = require('node:path');
const zlib = require('node:zlib');

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const EXCEL_EPOCH_UTC_MS = Date.UTC(1899, 11, 30);
const MS_PER_DAY = 86400000;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(str) {
  return String(str)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function decodeXmlEntities(str) {
  if (!str || !str.includes('&')) return str || '';
  return str.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (match, ent) => {
    if (ent === 'amp') return '&';
    if (ent === 'lt') return '<';
    if (ent === 'gt') return '>';
    if (ent === 'quot') return '"';
    if (ent === 'apos') return "'";
    const isHex = ent.startsWith('#x');
    const cp = parseInt(ent.slice(isHex ? 2 : 1), isHex ? 16 : 10);
    return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
  });
}

function colToIndex(colLetters) {
  let index = 0;
  for (let i = 0; i < colLetters.length; i += 1) index = index * 26 + (colLetters.charCodeAt(i) - 64);
  return index - 1;
}

function indexToCol(index) {
  let n = index + 1;
  let col = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    n = Math.floor((n - 1) / 26);
  }
  return col;
}

/** Converte numero serial de data do Excel (epoch 1899-12-30 UTC) para YYYY-MM-DD. */
function excelSerialToIsoDate(serial) {
  const num = Number(serial);
  if (!Number.isFinite(num) || num <= 0) return null;
  const dt = new Date(EXCEL_EPOCH_UTC_MS + Math.floor(num) * MS_PER_DAY);
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString().slice(0, 10);
}

function findEocdOffset(buffer) {
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD_SIG && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) return i;
  }
  for (let i = buffer.length - 22; i >= minOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
}

function unzipEntries(rawInput) {
  const buffer = Buffer.isBuffer(rawInput) ? rawInput : Buffer.from(rawInput || '');
  if (buffer.length < 22) throw new Error('Arquivo XLSX invalido ou truncado.');
  const eocdOffset = findEocdOffset(buffer);
  if (eocdOffset < 0) throw new Error('Assinatura ZIP EOCD nao encontrada no arquivo XLSX.');

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const MAX_ENTRY_BYTES = 50 * 1024 * 1024;
  const MAX_TOTAL_BYTES = 80 * 1024 * 1024;
  const entries = new Map();
  let totalUncompressed = 0;
  let offset = cdOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== CD_SIG) {
      throw new Error('Central Directory ZIP corrompido no arquivo XLSX.');
    }
    const compMethod = buffer.readUInt16LE(offset + 10);
    const compSize = buffer.readUInt32LE(offset + 20);
    const uncompSize = buffer.readUInt32LE(offset + 24);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const rawName = buffer.toString('utf8', offset + 46, offset + 46 + nameLen).replace(/\\/g, '/');
    const entryName = path.posix.normalize(rawName).replace(/^\.\//, '');
    offset += 46 + nameLen + extraLen + commentLen;

    if (uncompSize > MAX_ENTRY_BYTES) {
      const err = new Error(`Entrada XLSX excede o limite de 50 MB: ${entryName}`);
      err.code = 'ZIP_LIMITE_EXCEDIDO';
      err.statusCode = 400;
      throw err;
    }

    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOCAL_SIG) {
      throw new Error(`Header local ZIP invalido para entrada: ${entryName}`);
    }
    const dataStart = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    const compSlice = buffer.subarray(dataStart, dataStart + compSize);

    let data;
    if (compMethod === 0) data = Buffer.from(compSlice);
    else if (compMethod === 8) {
      try {
        data = zlib.inflateRawSync(compSlice, { maxOutputLength: MAX_ENTRY_BYTES });
      } catch (_inflateErr) {
        const err = new Error(`Entrada XLSX excede limite seguro de descompressao: ${entryName}`);
        err.code = 'ZIP_LIMITE_EXCEDIDO';
        err.statusCode = 400;
        throw err;
      }
    } else throw new Error(`Metodo de compressao ZIP nao suportado (${compMethod}) em ${entryName}`);

    totalUncompressed += data.length;
    if (totalUncompressed > MAX_TOTAL_BYTES) {
      const err = new Error('Tamanho total extraido do XLSX excede o limite seguro de 80 MB.');
      err.code = 'ZIP_LIMITE_EXCEDIDO';
      err.statusCode = 400;
      throw err;
    }
    entries.set(entryName, data);
  }
  return entries;
}

function parseAttributes(attrText) {
  const attrs = {};
  const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"/g;
  let match;
  while ((match = attrRe.exec(attrText)) !== null) attrs[match[1]] = decodeXmlEntities(match[2]);
  return attrs;
}

function extractTextRuns(xmlFragment) {
  const parts = [];
  const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let tMatch;
  while ((tMatch = tRe.exec(xmlFragment)) !== null) parts.push(decodeXmlEntities(tMatch[1]));
  return parts;
}

function parseSharedStrings(xmlText) {
  if (!xmlText) return [];
  const strings = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let siMatch;
  while ((siMatch = siRe.exec(xmlText)) !== null) {
    strings.push(extractTextRuns(siMatch[1].replace(/<rPh\b[^>]*>[\s\S]*?<\/rPh>/g, '')).join(''));
  }
  return strings;
}

function parseWorkbookRelationships(relsXml) {
  const relMap = new Map();
  if (!relsXml) return relMap;
  const relRe = /<Relationship\b([^>]*?)\/?>/g;
  let match;
  while ((match = relRe.exec(relsXml)) !== null) {
    const attrs = parseAttributes(match[1]);
    if (!attrs.Id || !attrs.Target) continue;
    let target = attrs.Target.replace(/\\/g, '/');
    target = target.startsWith('/') ? target.slice(1) : (target.startsWith('xl/') ? target : `xl/${target}`);
    relMap.set(attrs.Id, path.posix.normalize(target));
  }
  return relMap;
}

function decodeCellValue(cellType, body, sharedStrings) {
  if (cellType === 'inlineStr') {
    const isMatch = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(body);
    const parts = extractTextRuns(isMatch ? isMatch[1] : body);
    return parts.length > 0 ? parts.join('') : null;
  }
  const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
  if (!vMatch) return null;
  const raw = decodeXmlEntities(vMatch[1]);
  if (cellType === 's') {
    const sIdx = parseInt(raw, 10);
    return Number.isFinite(sIdx) && sIdx >= 0 && sIdx < sharedStrings.length ? sharedStrings[sIdx] : '';
  }
  if (cellType === 'str' || cellType === 'e' || cellType === 'd') return raw;
  if (cellType === 'b') return raw === '1' || raw.toLowerCase() === 'true';
  if (raw === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : raw;
}

function parseWorksheetXml(xmlText, sharedStrings) {
  const rawRows = [];
  let maxRow = -1;
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let cellMatch;

  while ((cellMatch = cellRe.exec(xmlText)) !== null) {
    const attrs = parseAttributes(cellMatch[1]);
    const refMatch = /^([A-Z]+)(\d+)$/.exec(attrs.r || '');
    if (!refMatch) continue;
    const colIdx = colToIndex(refMatch[1]);
    const rowIdx = parseInt(refMatch[2], 10) - 1;
    if (rowIdx < 0 || colIdx < 0) continue;

    const value = decodeCellValue(attrs.t || 'n', cellMatch[2] || '', sharedStrings);
    if (value === null || value === undefined) continue;
    if (!rawRows[rowIdx]) rawRows[rowIdx] = [];
    rawRows[rowIdx][colIdx] = value;
    if (rowIdx > maxRow) maxRow = rowIdx;
  }

  const rows = [];
  for (let r = 0; r <= maxRow; r += 1) {
    const src = rawRows[r];
    if (!src) {
      rows.push([]);
      continue;
    }
    const cleanRow = new Array(src.length);
    for (let c = 0; c < src.length; c += 1) cleanRow[c] = src[c] === undefined ? null : src[c];
    rows.push(cleanRow);
  }
  return rows;
}

/** Decodifica buffer XLSX (OpenXML ZIP) para { sheets: [{ name, rows }] }. */
function parseXlsxBuffer(buffer) {
  const entries = unzipEntries(buffer);
  const wbEntry = entries.get('xl/workbook.xml');
  if (!wbEntry) throw new Error('Estrutura OpenXML invalida: xl/workbook.xml ausente.');

  const wbXml = wbEntry.toString('utf8');
  const relsEntry = entries.get('xl/_rels/workbook.xml.rels');
  const relMap = parseWorkbookRelationships(relsEntry ? relsEntry.toString('utf8') : '');
  const ssEntry = entries.get('xl/sharedStrings.xml');
  const sharedStrings = parseSharedStrings(ssEntry ? ssEntry.toString('utf8') : '');

  const sheets = [];
  const sheetRe = /<sheet\b([^>]*?)\/?>/g;
  let sheetMatch;
  while ((sheetMatch = sheetRe.exec(wbXml)) !== null) {
    const attrs = parseAttributes(sheetMatch[1]);
    const target = relMap.get(attrs['r:id'] || attrs.id);
    const sheetBuf = target ? entries.get(target) : null;
    if (!sheetBuf) continue;
    sheets.push({
      name: attrs.name || `Planilha${sheets.length + 1}`,
      rows: parseWorksheetXml(sheetBuf.toString('utf8'), sharedStrings)
    });
  }
  return { sheets };
}

function detectCsvDelimiter(text) {
  const sample = (text.split('\n').find((line) => line.trim().length > 0)) || '';
  let semicolons = 0;
  let commas = 0;
  let inQuotes = false;
  for (let i = 0; i < sample.length; i += 1) {
    const ch = sample[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === ';') semicolons += 1;
      if (ch === ',') commas += 1;
    }
  }
  return semicolons >= commas && semicolons > 0 ? ';' : ',';
}

/** Faz parsing RFC 4180 de CSV com separador automatico ';' ou ',' e suporte a aspas. */
function parseCsvText(text) {
  const normalized = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!normalized.trim()) return [];

  const delimiter = detectCsvDelimiter(normalized);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"' && normalized[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function sanitizeSheetName(rawName, index, usedNames) {
  const base = String(rawName || `Planilha${index + 1}`)
    .replace(/[\[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || `Planilha${index + 1}`;
  let candidate = base;
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const tag = ` (${suffix})`;
    candidate = `${base.slice(0, 31 - tag.length)}${tag}`;
    suffix += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function buildWorksheetXml(rows) {
  const rowXml = [];
  const safeRows = Array.isArray(rows) ? rows : [];
  for (let r = 0; r < safeRows.length; r += 1) {
    const row = Array.isArray(safeRows[r]) ? safeRows[r] : [];
    const cells = [];
    for (let c = 0; c < row.length; c += 1) {
      const val = row[c];
      if (val === null || val === undefined) continue;
      const ref = `${indexToCol(c)}${r + 1}`;
      if (typeof val === 'number' && Number.isFinite(val)) cells.push(`<c r="${ref}"><v>${val}</v></c>`);
      else if (typeof val === 'boolean') cells.push(`<c r="${ref}" t="b"><v>${val ? 1 : 0}</v></c>`);
      else cells.push(`<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(val))}</t></is></c>`);
    }
    if (cells.length > 0) rowXml.push(`<row r="${r + 1}">${cells.join('')}</row>`);
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml.join('')}</sheetData></worksheet>`;
}

function buildZipArchive(files) {
  const localChunks = [];
  const cdChunks = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const rawBuf = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);
    const sum = crc32(rawBuf);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(LOCAL_SIG, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0x5421, 12);
    lh.writeUInt32LE(sum, 14);
    lh.writeUInt32LE(compBuf.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(CD_SIG, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt16LE(0x5421, 14);
    cd.writeUInt32LE(sum, 16);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);

    localChunks.push(lh, nameBuf, compBuf);
    cdChunks.push(cd, nameBuf);
    offset += lh.length + nameBuf.length + compBuf.length;
  }

  const cdBuffer = Buffer.concat(cdChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localChunks, cdBuffer, eocd]);
}

/** Gera buffer binario .xlsx OpenXML valido a partir de [{ name, rows }]. */
function buildXlsxBuffer(sheetsInput) {
  const inputList = Array.isArray(sheetsInput) && sheetsInput.length > 0 ? sheetsInput : [{ name: 'Planilha1', rows: [] }];
  const usedNames = new Set();
  const sheets = inputList.map((sheet, idx) => ({
    name: sanitizeSheetName(sheet && sheet.name, idx, usedNames),
    rows: sheet && Array.isArray(sheet.rows) ? sheet.rows : []
  }));

  const overrides = ['<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'];
  const wbSheets = [];
  const wbRels = [];
  const sheetFiles = sheets.map((sheet, idx) => {
    const n = idx + 1;
    overrides.push(`<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    wbSheets.push(`<sheet name="${escapeXml(sheet.name)}" sheetId="${n}" r:id="rId${n}"/>`);
    wbRels.push(`<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`);
    return { name: `xl/worksheets/sheet${n}.xml`, data: buildWorksheetXml(sheet.rows) };
  });

  const xmlHead = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const files = [
    { name: '[Content_Types].xml', data: `${xmlHead}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides.join('')}</Types>` },
    { name: '_rels/.rels', data: `${xmlHead}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `${xmlHead}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${wbSheets.join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `${xmlHead}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRels.join('')}</Relationships>` },
    ...sheetFiles
  ];
  return buildZipArchive(files);
}

module.exports = { parseXlsxBuffer, buildXlsxBuffer, parseCsvText, excelSerialToIsoDate, colToIndex, indexToCol };
