'use strict';

const net = require('node:net');
const path = require('node:path');
const { execFile } = require('node:child_process');
const QRCode = require('qrcode');
const { roundMoney, formatBrl } = require('../utils/money');
const { formatPhoneBr } = require('../utils/phone');
const { isPrivateLanIp } = require('../utils/crypto-auth');
const { logAudit } = require('./audit-service');
const { getFullSettings } = require('./settings-service');

const PAPER_COLUMNS = {
  '80mm': 48,
  '76mm': 42,
  '58mm': 32,
  '50x30mm': 28,
  A4: 80
};

const WINSPOOL_SCRIPT = path.resolve(__dirname, '..', 'utils', 'winspool-raw.ps1');

function toAscii(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ');
}

function formatDateTimeBr(raw) {
  const text = String(raw || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(text);
  if (!m) return toAscii(text);
  return m[4] ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : `${m[3]}/${m[2]}/${m[1]}`;
}

function wrapLine(text, width) {
  const words = toAscii(text).trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) {
      cur = w.slice(0, width);
    } else if (cur.length + 1 + w.length <= width) {
      cur += ` ${w}`;
    } else {
      lines.push(cur);
      cur = w.slice(0, width);
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function formatTwoCol(left, right, width) {
  const l = toAscii(left);
  const r = toAscii(right);
  const gap = Math.max(1, width - l.length - r.length);
  return `${l.slice(0, Math.max(1, width - r.length - 1))}${' '.repeat(gap)}${r}`;
}

function hasLensRisk(order) {
  const list = Array.isArray(order.estado_lentes) ? order.estado_lentes : [];
  return list.length > 0 && order.tipo_lente !== 'SEM_LENTE';
}

function buildEscPosLines(order, settings = {}, paperWidth = '80mm') {
  const cols = PAPER_COLUMNS[paperWidth] || 48;
  const sep = '-'.repeat(cols);
  const blocks = settings.printer_config?.blocks || {};
  const showSlogan = blocks.show_slogan !== false;
  const showPieceInfo = blocks.show_piece_info !== false;
  const showLocator = blocks.show_locator !== false;
  const showLensRisk = blocks.show_lens_risk !== false;
  const showClientStub = blocks.show_client_stub !== false;
  const footerNote = toAscii(blocks.footer_note || 'Garantia tecnica de 90 dias no servico.').trim() || 'Garantia tecnica de 90 dias no servico.';
  const brand = toAscii(settings.brand_name || 'CTI Pro Oficina').toUpperCase();
  const lines = [];

  if (paperWidth === '50x30mm') {
    lines.push(`${order.codigo_os}`);
    lines.push(...wrapLine(order.cliente_nome || '', cols));
    if (showPieceInfo) lines.push(...wrapLine(order.marca_modelo || order.material_peca || order.dominio, cols));
    if (showLocator && order.localizador_fisico) lines.push(`LOC: ${toAscii(order.localizador_fisico)}`);
    const firstItem = (order.itens || [])[0];
    if (firstItem) lines.push(...wrapLine(firstItem.descricao, cols));
    return lines;
  }

  lines.push(brand);
  if (showSlogan && settings.brand_slogan) lines.push(...wrapLine(settings.brand_slogan, cols));
  lines.push(sep);
  lines.push(formatTwoCol(`OS: ${order.codigo_os}`, `Status: ${order.estagio_operacional || order.status}`, cols));
  if (order.criado_em) lines.push(`Data: ${formatDateTimeBr(order.criado_em)}`);
  lines.push(...wrapLine(`Cliente: ${order.cliente_nome || ''} ${formatPhoneBr(order.cliente_telefone)}`, cols));
  if (showPieceInfo && (order.marca_modelo || order.material_peca)) {
    lines.push(...wrapLine(`Peca: ${[order.marca_modelo, order.material_peca, order.medida_aro_ponte_haste].filter(Boolean).join(' | ')}`, cols));
  }
  if (showLocator && order.localizador_fisico) lines.push(`Localizador: ${toAscii(order.localizador_fisico)}`);
  if (showPieceInfo && order.observacoes) lines.push(...wrapLine(`Obs: ${order.observacoes}`, cols));
  lines.push(sep);

  for (const it of order.itens || []) {
    lines.push(...wrapLine(`${it.quantidade}x ${it.descricao}`, cols));
    lines.push(formatTwoCol('   Subtotal:', formatBrl(it.valor_total), cols));
  }
  lines.push(sep);
  const subtotal = roundMoney(order.subtotal || 0);
  const descRaw = roundMoney(order.desconto_valor || 0);
  const descEfetivo = order.desconto_tipo === 'PERCENTUAL'
    ? roundMoney(subtotal * (Math.min(100, Math.max(0, descRaw)) / 100))
    : Math.min(subtotal, Math.max(0, descRaw));
  if (descEfetivo > 0) {
    lines.push(formatTwoCol('DESCONTO:', `- ${formatBrl(descEfetivo)}`, cols));
  }
  if (order.coleta_entrega && roundMoney(order.taxa_entrega || 0) > 0) {
    lines.push(formatTwoCol('TAXA ENTREGA:', formatBrl(order.taxa_entrega), cols));
  }
  lines.push(formatTwoCol('TOTAL:', formatBrl(order.valor_total), cols));
  lines.push(formatTwoCol('PAGO:', formatBrl(order.valor_pago), cols));
  lines.push(formatTwoCol('SALDO:', formatBrl(order.saldo_devedor), cols));

  if (showLensRisk && hasLensRisk(order)) {
    lines.push(sep);
    lines.push('TERMO DE RISCO EM LENTES:');
    lines.push(...wrapLine(`Condicoes previas: ${order.estado_lentes.join(', ')}. Cliente ciente de risco inerente ao desmonte/aquecimento.`, cols));
    lines.push('Assinatura: ________________________');
  }

  if (showClientStub) {
    lines.push(sep);
    lines.push('--- PICOTE CANHOTO DO CLIENTE ---');
    lines.push(`${order.codigo_os} | ${toAscii(order.cliente_nome || '')}`);
    lines.push(formatTwoCol('Saldo retirar:', formatBrl(order.saldo_devedor), cols));
    lines.push(...wrapLine(footerNote, cols));
  }
  return lines;
}

function buildEscPosBuffer(order, settings = {}, options = {}) {
  const paperWidth = options.paper_width || settings.printer_config?.paper_width || '80mm';
  const lines = buildEscPosLines(order, settings, paperWidth);
  const chunks = [Buffer.from([0x1B, 0x40])]; // ESC @
  chunks.push(Buffer.from(`${lines.join('\n')}\n\n\n`, 'ascii'));

  if (options.auto_cut ?? settings.printer_config?.auto_cut ?? true) {
    chunks.push(Buffer.from([0x1D, 0x56, 0x01]));
  }
  return Buffer.concat(chunks);
}

async function buildPrintPayload(order, settings = {}, baseUrl = 'http://localhost:3000', paperWidthOverride = null) {
  const paperWidth = paperWidthOverride || settings.printer_config?.paper_width || '80mm';
  const cols = PAPER_COLUMNS[paperWidth] || 48;
  const trackUrl = `${baseUrl}/#bancada?os=${encodeURIComponent(order.codigo_os)}`;
  const qrSize = paperWidth === '50x30mm' ? 76 : (paperWidth === '58mm' ? 110 : 132);
  const qrSvg = await QRCode.toString(trackUrl, {
    type: 'svg',
    margin: 1,
    width: qrSize,
    color: { dark: '#121316', light: '#FFFFFF' }
  });

  return {
    paper_width: paperWidth,
    columns: cols,
    brand_name: settings.brand_name || 'CTI Pro Oficina',
    brand_slogan: settings.brand_slogan || 'Oficina de Precisao Optica',
    codigo_os: order.codigo_os,
    status: order.estagio_operacional || order.status,
    cliente_nome: order.cliente_nome,
    cliente_telefone: formatPhoneBr(order.cliente_telefone),
    marca_modelo: order.marca_modelo || '',
    material_peca: order.material_peca || '',
    medida_aro_ponte_haste: order.medida_aro_ponte_haste || '',
    localizador_fisico: order.localizador_fisico || '',
    itens: order.itens || [],
    valor_total: roundMoney(order.valor_total),
    valor_pago: roundMoney(order.valor_pago),
    saldo_devedor: roundMoney(order.saldo_devedor),
    has_lens_risk: hasLensRisk(order),
    estado_lentes: order.estado_lentes || [],
    lines: buildEscPosLines(order, settings, paperWidth),
    qr_svg: qrSvg,
    track_url: trackUrl
  };
}

function isAllowedLocalPrinterHost(rawHost) {
  const clean = String(rawHost || '').trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (!clean) return false;
  return clean === 'localhost' || clean.endsWith('.local') || isPrivateLanIp(clean);
}

function sendTcpRaw(host, port, buffer, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    if (!host) return reject(new Error('IP da impressora TCP nao configurado.'));
    if (!isAllowedLocalPrinterHost(host)) {
      return reject(new Error('IP da impressora TCP deve estar na rede local privada ou localhost.'));
    }
    const socket = new net.Socket();
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(err);
    };
    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => fail(new Error('Timeout ao conectar na impressora TCP 9100.')));
    socket.once('error', fail);
    socket.connect(Number(port || 9100), host, () => {
      socket.write(buffer, (writeErr) => {
        if (writeErr) return fail(writeErr);
        socket.end(() => {
          if (!settled) {
            settled = true;
            resolve({ ok: true, driver: 'TCP_9100', host, port: Number(port || 9100) });
          }
        });
      });
    });
  });
}

function sendWindowsRaw(printerName, buffer) {
  return new Promise((resolve, reject) => {
    if (!printerName) return reject(new Error('Nome da impressora Windows nao configurado.'));
    if (process.platform !== 'win32') return reject(new Error('Spooler Windows disponivel apenas em Windows.'));
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WINSPOOL_SCRIPT, '-Action', 'print', '-PrinterName', printerName, '-Base64Bytes', buffer.toString('base64')],
      { timeout: 6000 },
      (err) => {
        if (err) return reject(err);
        return resolve({ ok: true, driver: 'USB_WINDOWS', printer_name: printerName });
      }
    );
  });
}

function listWindowsPrinters() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve([]);
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WINSPOOL_SCRIPT, '-Action', 'list'],
      { timeout: 4000 },
      (err, stdout) => {
        if (err || !stdout) return resolve([]);
        try {
          const parsed = JSON.parse(stdout.trim());
          return resolve(Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []));
        } catch (_e) {
          return resolve([]);
        }
      }
    );
  });
}

async function printOrder(db, order, opts = {}, actor = {}, baseUrl = 'http://localhost:3000') {
  const settings = getFullSettings(db);
  const cfg = settings.printer_config || {};
  const paperWidth = opts.paper_width || cfg.paper_width || '80mm';
  const driver = String(opts.driver || cfg.driver || 'BROWSER').toUpperCase();
  const payload = await buildPrintPayload(order, settings, baseUrl, paperWidth);
  const escBuf = buildEscPosBuffer(order, settings, { ...opts, paper_width: paperWidth });

  let directResult = null;
  let fallbackReason = null;

  if (driver === 'TCP_9100') {
    try {
      directResult = await sendTcpRaw(opts.tcp_host || cfg.tcp_host, opts.tcp_port || cfg.tcp_port || 9100, escBuf);
    } catch (err) {
      fallbackReason = err.message;
    }
  } else if (driver === 'USB_WINDOWS') {
    try {
      directResult = await sendWindowsRaw(opts.usb_printer_name || cfg.usb_printer_name, escBuf);
    } catch (err) {
      fallbackReason = err.message;
    }
  }

  logAudit(db, {
    operadorId: actor.id || null,
    operadorNome: actor.nome || 'SISTEMA',
    modulo: 'IMPRESSAO',
    acao: directResult ? 'IMPRIMIR_DIRETO' : 'PREVIEW_IMPRESSAO',
    entidade: 'ordens_servico',
    entidadeId: order.id,
    resumo: `${order.codigo_os} (${paperWidth}, driver=${directResult ? directResult.driver : 'BROWSER'})`,
    ipOrigem: actor.ipOrigem || '127.0.0.1'
  });

  return {
    ok: true,
    printed_direct: Boolean(directResult),
    fallback_browser: !directResult,
    fallback_reason: fallbackReason,
    driver_used: directResult ? directResult.driver : 'BROWSER',
    bytes_length: escBuf.length,
    payload
  };
}

module.exports = {
  PAPER_COLUMNS,
  buildEscPosLines,
  buildEscPosBuffer,
  buildPrintPayload,
  sendTcpRaw,
  sendWindowsRaw,
  listWindowsPrinters,
  printOrder
};
