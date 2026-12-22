'use strict';

const net = require('node:net');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { roundMoney, formatBrl } = require('../utils/money');
const { formatPhoneBr } = require('../utils/phone');
const { isPrivateLanIp } = require('../utils/crypto-auth');
const { logAudit } = require('./audit-service');
const { getFullSettings } = require('./settings-service');

const PAPER_COLUMNS = {
  '80mm': 48,
  '76mm': 42,
  '58mm': 32,
  '50x30mm': 28
};

function normalizePaperWidth(rawPaper, fallback = '80mm') {
  const clean = String(rawPaper || '').trim();
  if (Object.prototype.hasOwnProperty.call(PAPER_COLUMNS, clean)) return clean;
  const fb = String(fallback || '80mm').trim();
  return Object.prototype.hasOwnProperty.call(PAPER_COLUMNS, fb) ? fb : '80mm';
}

const VALID_DOC_TYPES = new Set(['CLIENT_DIGITAL', 'CLIENT_PRINT', 'WORKSHOP_ORDER', 'COMBINED_STUB']);

const WINSPOOL_SCRIPT = path.resolve(__dirname, '..', 'utils', 'winspool-raw.ps1');

function toAscii(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ');
}

function fmtText(raw, asciiOnly = false) {
  const s = String(raw ?? '');
  return asciiOnly ? toAscii(s) : s;
}

function formatDateTimeBr(raw, asciiOnly = false) {
  const text = String(raw || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(text);
  if (!m) return fmtText(text, asciiOnly);
  return m[4] ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : `${m[3]}/${m[2]}/${m[1]}`;
}

function wrapLine(text, width, asciiOnly = false) {
  const words = fmtText(text, asciiOnly).trim().split(/\s+/).filter(Boolean);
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

function formatTwoCol(left, right, width, asciiOnly = false) {
  const l = fmtText(left, asciiOnly);
  const r = fmtText(right, asciiOnly);
  const gap = Math.max(1, width - l.length - r.length);
  return `${l.slice(0, Math.max(1, width - r.length - 1))}${' '.repeat(gap)}${r}`;
}

function hasLensRisk(order) {
  const list = Array.isArray(order.estado_lentes) ? order.estado_lentes : [];
  return list.length > 0 && order.tipo_lente !== 'SEM_LENTE';
}

function normalizeDocType(rawDocType, fallback = 'COMBINED_STUB') {
  const clean = String(rawDocType || '').trim().toUpperCase();
  if (VALID_DOC_TYPES.has(clean)) return clean;
  const fb = String(fallback || 'COMBINED_STUB').trim().toUpperCase();
  return VALID_DOC_TYPES.has(fb) ? fb : 'COMBINED_STUB';
}

function resolveDocProfile(settings = {}, docType = 'COMBINED_STUB', paperWidth = '80mm') {
  const cfg = settings.printer_config || {};
  const legacy = cfg.blocks || {};
  const profiles = cfg.profiles || {};
  const isLabel = paperWidth === '50x30mm';
  const profileKey = isLabel ? 'label'
    : (docType === 'CLIENT_DIGITAL' ? 'client_digital'
      : (docType === 'CLIENT_PRINT' ? 'client_print'
        : (docType === 'WORKSHOP_ORDER' ? 'workshop' : 'combined')));
  const custom = profiles[profileKey] || {};
  const isClientOnly = docType === 'CLIENT_DIGITAL' || docType === 'CLIENT_PRINT';
  const isWorkshop = docType === 'WORKSHOP_ORDER';

  return {
    profileKey,
    show_slogan: custom.show_slogan ?? (legacy.show_slogan !== false),
    show_contact: custom.show_contact ?? true,
    show_address: custom.show_address ?? !isWorkshop,
    show_document_id: custom.show_document_id ?? !isWorkshop,
    show_hours: custom.show_hours ?? isClientOnly,
    show_piece_info: custom.show_piece_info ?? (legacy.show_piece_info !== false),
    show_locator: isClientOnly ? false : (custom.show_locator ?? (legacy.show_locator !== false)),
    show_observations: custom.show_observations ?? true,
    show_values: custom.show_values ?? !isWorkshop,
    show_pix: isWorkshop ? false : (custom.show_pix ?? true),
    show_lens_risk: custom.show_lens_risk ?? (legacy.show_lens_risk !== false),
    show_client_stub: isClientOnly || isWorkshop ? false : (custom.show_client_stub ?? (legacy.show_client_stub !== false)),
    header_title: String(custom.header_title || (
      docType === 'CLIENT_DIGITAL' ? 'Comprovante Digital de Atendimento'
        : (docType === 'CLIENT_PRINT' ? 'Comprovante do Cliente'
          : (docType === 'WORKSHOP_ORDER' ? 'Via Interna da Oficina' : ''))
    )).trim(),
    thanks_note: String(custom.thanks_note || (isClientOnly ? 'Obrigado pela preferência!' : '')).trim(),
    footer_note: String(custom.footer_note ?? legacy.footer_note ?? '').trim()
  };
}

function appendCompanyContactLines(lines, settings, profile, cols, asciiOnly) {
  const c = settings.company_contact || {};
  if (profile.show_contact && c.telefone) lines.push(...wrapLine(`Tel/WPP: ${formatPhoneBr(c.telefone) || c.telefone}`, cols, asciiOnly));
  if (profile.show_document_id && c.cnpj_cpf) lines.push(...wrapLine(`Doc: ${c.cnpj_cpf}`, cols, asciiOnly));
  if (profile.show_address && c.endereco) lines.push(...wrapLine(c.endereco, cols, asciiOnly));
  if (profile.show_hours && c.horario) lines.push(...wrapLine(`Horário: ${c.horario}`, cols, asciiOnly));
  if (profile.show_contact && c.instagram) lines.push(...wrapLine(c.instagram, cols, asciiOnly));
}

function buildValuesLines(order, cols, asciiOnly) {
  const lines = [];
  const subtotal = roundMoney(order.subtotal || 0);
  const descRaw = roundMoney(order.desconto_valor || 0);
  const descEfetivo = order.desconto_tipo === 'PERCENTUAL'
    ? roundMoney(subtotal * (Math.min(100, Math.max(0, descRaw)) / 100))
    : Math.min(subtotal, Math.max(0, descRaw));
  if (descEfetivo > 0) lines.push(formatTwoCol('DESCONTO:', `- ${formatBrl(descEfetivo)}`, cols, asciiOnly));
  if (order.coleta_entrega && roundMoney(order.taxa_entrega || 0) > 0) {
    lines.push(formatTwoCol('TAXA ENTREGA:', formatBrl(order.taxa_entrega), cols, asciiOnly));
  }
  lines.push(formatTwoCol('TOTAL:', formatBrl(order.valor_total), cols, asciiOnly));
  lines.push(formatTwoCol('PAGO:', formatBrl(order.valor_pago), cols, asciiOnly));
  lines.push(formatTwoCol('SALDO:', formatBrl(order.saldo_devedor), cols, asciiOnly));
  return lines;
}

function buildEscPosLines(order, settings = {}, paperWidthInput = '80mm', docTypeInput = null, opts = {}) {
  const asciiOnly = opts.asciiOnly !== undefined ? Boolean(opts.asciiOnly) : false;
  const paperWidth = normalizePaperWidth(paperWidthInput);
  const cols = PAPER_COLUMNS[paperWidth] || 48;
  const sep = '-'.repeat(cols);
  const defaultDoc = settings.printer_config?.default_doc_type || 'COMBINED_STUB';
  const docType = normalizeDocType(docTypeInput || defaultDoc);
  const profile = resolveDocProfile(settings, docType, paperWidth);
  const brand = fmtText(settings.brand_name || 'CTI Pro Oficina', asciiOnly).toUpperCase();
  const lines = [];

  if (paperWidth === '50x30mm') {
    lines.push(fmtText(order.codigo_os, asciiOnly));
    lines.push(...wrapLine(order.cliente_nome || '', cols, asciiOnly));
    if (profile.show_piece_info) lines.push(...wrapLine(order.marca_modelo || order.material_peca || order.dominio, cols, asciiOnly));
    if (profile.show_locator && order.localizador_fisico) lines.push(`LOC: ${fmtText(order.localizador_fisico, asciiOnly)}`);
    const firstItem = (order.itens || [])[0];
    if (firstItem) lines.push(...wrapLine(firstItem.descricao, cols, asciiOnly));
    return lines;
  }

  const isDigital = docType === 'CLIENT_DIGITAL';
  const isWorkshop = docType === 'WORKSHOP_ORDER';
  const isClientPrint = docType === 'CLIENT_PRINT';

  if (!isDigital) {
    lines.push(brand);
    if (profile.show_slogan && settings.brand_slogan) lines.push(...wrapLine(settings.brand_slogan, cols, asciiOnly));
    if (profile.header_title) lines.push(...wrapLine(profile.header_title, cols, asciiOnly));
    if (!isWorkshop) appendCompanyContactLines(lines, settings, profile, cols, asciiOnly);
    lines.push(sep);
  } else {
    if (profile.show_slogan && settings.brand_slogan) lines.push(...wrapLine(settings.brand_slogan, cols, asciiOnly));
    appendCompanyContactLines(lines, settings, profile, cols, asciiOnly);
    if (lines.length > 0) lines.push(sep);
  }

  if (isWorkshop) {
    const flags = [];
    if (order.prioridade_sla === 'URGENTE') flags.push('URGENTE');
    if (order.eh_garantia) flags.push('GARANTIA');
    lines.push(formatTwoCol(`OS: ${order.codigo_os}`, flags.join(' | ') || String(order.estagio_operacional || order.status), cols, asciiOnly));
    if (profile.show_locator && order.localizador_fisico) lines.push(`LOCALIZADOR / GAVETA: ${fmtText(order.localizador_fisico, asciiOnly).toUpperCase()}`);
    if (order.criado_em) lines.push(`Entrada: ${formatDateTimeBr(order.criado_em, asciiOnly)}`);
    lines.push(...wrapLine(`Cliente: ${order.cliente_nome || ''} ${formatPhoneBr(order.cliente_telefone)}`, cols, asciiOnly));
    if (profile.show_piece_info && (order.marca_modelo || order.material_peca || order.medida_aro_ponte_haste)) {
      lines.push(...wrapLine(`Peça: ${[order.marca_modelo, order.material_peca, order.medida_aro_ponte_haste].filter(Boolean).join(' | ')}`, cols, asciiOnly));
    }
    if (order.tipo_lente && order.tipo_lente !== 'N/A') lines.push(`Tipo de lente: ${fmtText(order.tipo_lente, asciiOnly)}`);
    if (hasLensRisk(order)) lines.push(...wrapLine(`Avarias prévias: ${order.estado_lentes.join(', ')}`, cols, asciiOnly));
    if (profile.show_observations && order.observacoes) lines.push(...wrapLine(`Obs. técnicas: ${order.observacoes}`, cols, asciiOnly));
    lines.push(sep);
    for (const it of order.itens || []) {
      lines.push(...wrapLine(`[ ] ${it.quantidade}x ${it.descricao}`, cols, asciiOnly));
    }
    if (profile.show_values) {
      lines.push(sep);
      lines.push(...buildValuesLines(order, cols, asciiOnly));
    }
    if (profile.footer_note) {
      lines.push(sep);
      lines.push(...wrapLine(profile.footer_note, cols, asciiOnly));
    }
    return lines;
  }

  lines.push(formatTwoCol(`OS: ${order.codigo_os}`, `Status: ${order.estagio_operacional || order.status}`, cols, asciiOnly));
  if (order.criado_em) lines.push(`Data: ${formatDateTimeBr(order.criado_em, asciiOnly)}`);
  lines.push(...wrapLine(`Cliente: ${order.cliente_nome || ''} ${formatPhoneBr(order.cliente_telefone)}`, cols, asciiOnly));
  if (profile.show_piece_info && (order.marca_modelo || order.material_peca)) {
    lines.push(...wrapLine(`Peça: ${[order.marca_modelo, order.material_peca, order.medida_aro_ponte_haste].filter(Boolean).join(' | ')}`, cols, asciiOnly));
  }
  if (profile.show_locator && order.localizador_fisico) lines.push(`Localizador: ${fmtText(order.localizador_fisico, asciiOnly)}`);
  if (profile.show_observations && order.observacoes && !isDigital && !isClientPrint) {
    lines.push(...wrapLine(`Obs: ${order.observacoes}`, cols, asciiOnly));
  }
  lines.push(sep);

  for (const it of order.itens || []) {
    lines.push(...wrapLine(`${it.quantidade}x ${it.descricao}`, cols, asciiOnly));
    if (profile.show_values) lines.push(formatTwoCol('   Subtotal:', formatBrl(it.valor_total), cols, asciiOnly));
  }

  if (profile.show_values) {
    lines.push(sep);
    lines.push(...buildValuesLines(order, cols, asciiOnly));
  }

  if (profile.show_pix && settings.pix_key && roundMoney(order.saldo_devedor || 0) > 0.009) {
    lines.push(sep);
    lines.push(...wrapLine(`PIX para pagamento: ${settings.pix_key}`, cols, asciiOnly));
  }

  if (profile.show_lens_risk && hasLensRisk(order)) {
    lines.push(sep);
    lines.push('TERMO DE RISCO EM LENTES:');
    lines.push(...wrapLine(`Condições prévias: ${order.estado_lentes.join(', ')}. Cliente ciente de risco inerente ao desmonte/aquecimento.`, cols, asciiOnly));
    if (!isDigital) lines.push('Assinatura: ________________________');
  }

  if (profile.show_client_stub) {
    lines.push(sep);
    lines.push('--- PICOTE CANHOTO DO CLIENTE ---');
    lines.push(`${order.codigo_os} | ${fmtText(order.cliente_nome || '', asciiOnly)}`);
    lines.push(formatTwoCol('Saldo retirar:', formatBrl(order.saldo_devedor), cols, asciiOnly));
  }

  const endNotes = [profile.footer_note, profile.thanks_note].filter(Boolean);
  if (endNotes.length > 0) {
    lines.push(sep);
    for (const note of endNotes) lines.push(...wrapLine(note, cols, asciiOnly));
  }
  return lines;
}

function buildEscPosBuffer(order, settings = {}, options = {}) {
  const paperWidth = normalizePaperWidth(options.paper_width || settings.printer_config?.paper_width || '80mm');
  const docType = options.doc_type || settings.printer_config?.default_doc_type || 'COMBINED_STUB';
  const lines = buildEscPosLines(order, settings, paperWidth, docType, { asciiOnly: true });
  const chunks = [Buffer.from([0x1B, 0x40])];
  chunks.push(Buffer.from(`${lines.join('\n')}\n\n\n`, 'ascii'));
  if (options.auto_cut ?? settings.printer_config?.auto_cut ?? true) {
    chunks.push(Buffer.from([0x1D, 0x56, 0x01]));
  }
  return Buffer.concat(chunks);
}

async function buildPrintPayload(order, settings = {}, baseUrl = 'http://localhost:3000', paperWidthOverride = null, docTypeOverride = null) {
  const cfg = settings.printer_config || {};
  const defaultPaper = normalizePaperWidth(cfg.paper_width || '80mm');
  const defaultDocType = normalizeDocType(cfg.default_doc_type || 'COMBINED_STUB');
  const paperWidth = normalizePaperWidth(paperWidthOverride || defaultPaper, defaultPaper);
  const docType = normalizeDocType(docTypeOverride || defaultDocType, defaultDocType);
  const profile = resolveDocProfile(settings, docType, paperWidth);
  const cols = PAPER_COLUMNS[paperWidth] || 48;
  const subtotal = roundMoney(order.subtotal || 0);
  const descRaw = roundMoney(order.desconto_valor || 0);
  const descEfetivo = order.desconto_tipo === 'PERCENTUAL'
    ? roundMoney(subtotal * (Math.min(100, Math.max(0, descRaw)) / 100))
    : Math.min(subtotal, Math.max(0, descRaw));
  const saldoDevedor = roundMoney(order.saldo_devedor);
  const showPixKey = Boolean(profile.show_pix && settings.pix_key && saldoDevedor > 0.009);

  return {
    paper_width: paperWidth,
    default_paper_width: defaultPaper,
    doc_type: docType,
    default_doc_type: defaultDocType,
    columns: cols,
    brand_name: settings.brand_name || 'CTI Pro Oficina',
    brand_slogan: settings.brand_slogan || 'Oficina de Precisão Óptica',
    header_title: profile.header_title,
    thanks_note: profile.thanks_note,
    footer_note: profile.footer_note,
    company_contact: settings.company_contact || {},
    profile,
    codigo_os: order.codigo_os,
    criado_em_br: order.criado_em ? formatDateTimeBr(order.criado_em, false) : '',
    status: order.estagio_operacional || order.status,
    cliente_nome: order.cliente_nome,
    cliente_telefone: formatPhoneBr(order.cliente_telefone),
    marca_modelo: order.marca_modelo || '',
    material_peca: order.material_peca || '',
    medida_aro_ponte_haste: order.medida_aro_ponte_haste || '',
    localizador_fisico: docType === 'CLIENT_DIGITAL' || docType === 'CLIENT_PRINT' ? '' : (order.localizador_fisico || ''),
    itens: order.itens || [],
    subtotal,
    desconto_efetivo: descEfetivo,
    coleta_entrega: Boolean(order.coleta_entrega),
    taxa_entrega: roundMoney(order.taxa_entrega || 0),
    valor_total: roundMoney(order.valor_total),
    valor_pago: roundMoney(order.valor_pago),
    saldo_devedor: saldoDevedor,
    pix_key: showPixKey ? String(settings.pix_key) : '',
    has_lens_risk: hasLensRisk(order),
    estado_lentes: order.estado_lentes || [],
    lines: buildEscPosLines(order, settings, paperWidth, docType, { asciiOnly: false }),
    qr_svg: ''
  };
}

function isAllowedLocalPrinterHost(rawHost) {
  const clean = String(rawHost || '').trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (!clean) return false;
  return clean === 'localhost' || clean.endsWith('.local') || isPrivateLanIp(clean);
}

function sendTcpRaw(host, port, buffer, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    if (!host) return reject(new Error('IP da impressora TCP não configurado.'));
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
    if (!printerName) return reject(new Error('Nome da impressora Windows não configurado.'));
    if (process.platform !== 'win32') return reject(new Error('Spooler Windows disponível apenas em Windows.'));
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
  const docType = normalizeDocType(opts.doc_type || cfg.default_doc_type || 'COMBINED_STUB');
  const driver = String(opts.driver || cfg.driver || 'BROWSER').toUpperCase();
  const payload = await buildPrintPayload(order, settings, baseUrl, paperWidth, docType);
  const escBuf = buildEscPosBuffer(order, settings, { ...opts, paper_width: paperWidth, doc_type: docType });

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
    resumo: `${order.codigo_os} (${paperWidth}, ${docType}, driver=${directResult ? directResult.driver : 'BROWSER'})`,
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
  VALID_DOC_TYPES,
  buildEscPosLines,
  buildEscPosBuffer,
  buildPrintPayload,
  resolveDocProfile,
  sendTcpRaw,
  sendWindowsRaw,
  listWindowsPrinters,
  printOrder
};
