'use strict';

const { formatBrl, roundMoney } = require('../utils/money');
const { getBiDashboard } = require('./bi-analytics-service');
const { computePredictiveForecast } = require('./bi-forecast-service');

function sanitizeWinAnsi(raw) {
  return String(raw === undefined || raw === null ? '' : raw)
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2022]/g, '*')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\xFF]/g, '?');
}

function pdfEscape(raw) {
  return sanitizeWinAnsi(raw)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function truncateText(raw, maxLen) {
  const s = sanitizeWinAnsi(raw);
  return s.length > maxLen ? `${s.slice(0, Math.max(1, maxLen - 3))}...` : s;
}

class PdfDocBuilder {
  constructor() {
    this.pages = [];
    this.cur = null;
    this.y = 795;
  }

  newPage() {
    if (this.cur) this.pages.push(this.cur.join('\n'));
    this.cur = [];
    this.y = 795;
  }

  ensureSpace(needed = 20) {
    if (!this.cur || this.y - needed < 52) this.newPage();
  }

  drawText(x, y, text, font = 'F1', size = 9, color = '0.15 0.14 0.13') {
    this.cur.push(`BT /${font} ${size} Tf ${color} rg 1 0 0 1 ${x} ${y} Tm (${pdfEscape(text)}) Tj ET`);
  }

  drawRule(x1, y, x2, width = 0.6, gray = '0.82') {
    this.cur.push(`${gray} RG ${width} w ${x1} ${y} m ${x2} ${y} l S`);
  }

  addSectionTitle(title) {
    this.ensureSpace(28);
    this.y -= 8;
    this.drawText(42, this.y, title, 'F2', 10.5, '0.10 0.10 0.12');
    this.y -= 5;
    this.drawRule(42, this.y, 553, 0.8, '0.70');
    this.y -= 13;
  }

  addLine(text, font = 'F1', size = 8.5, step = 12.5, x = 42, color = '0.18 0.18 0.20') {
    this.ensureSpace(step + 2);
    this.drawText(x, this.y, text, font, size, color);
    this.y -= step;
  }

  addKvPair(leftLabel, leftVal, rightLabel, rightVal) {
    this.ensureSpace(15);
    this.drawText(44, this.y, `${leftLabel}:`, 'F2', 8.5, '0.32 0.31 0.30');
    this.drawText(158, this.y, truncateText(leftVal, 26), 'F1', 8.5, '0.10 0.10 0.12');
    if (rightLabel) {
      this.drawText(308, this.y, `${rightLabel}:`, 'F2', 8.5, '0.32 0.31 0.30');
      this.drawText(428, this.y, truncateText(rightVal, 24), 'F1', 8.5, '0.10 0.10 0.12');
    }
    this.y -= 13.5;
  }

  addRowCols(cols, font = 'F1', size = 8) {
    this.ensureSpace(14);
    for (const c of cols) {
      this.drawText(c.x, this.y, truncateText(c.text, c.max || 24), font, size, c.color || '0.14 0.14 0.16');
    }
    this.y -= 12.5;
  }

  buildBuffer(brandName) {
    if (this.cur) this.pages.push(this.cur.join('\n'));
    if (this.pages.length === 0) this.pages.push('');

    const objects = [];
    const addObj = (body) => { objects.push(body); return objects.length; };

    const catalogId = addObj('');
    const pagesId = addObj('');
    const fontRegId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

    const pageIds = [];
    for (let i = 0; i < this.pages.length; i += 1) {
      const footer = [
        '0.78 RG 0.5 w 42 36 m 553 36 l S',
        `BT /F1 7.5 Tf 0.45 0.44 0.42 rg 1 0 0 1 42 24 Tm (${pdfEscape(`${brandName} - Super BI Gerencial`)}) Tj ET`,
        `BT /F1 7.5 Tf 0.45 0.44 0.42 rg 1 0 0 1 495 24 Tm (Pagina ${i + 1}/${this.pages.length}) Tj ET`
      ].join('\n');
      const streamStr = `${this.pages[i]}\n${footer}`;
      const streamLen = Buffer.byteLength(streamStr, 'latin1');
      const contentId = addObj(`<< /Length ${streamLen} >>\nstream\n${streamStr}\nendstream`);
      const pageId = addObj(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontRegId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`);
      pageIds.push(pageId);
    }

    objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

    const chunks = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
    let offset = chunks[0].length;
    const offsets = [0];

    for (let i = 0; i < objects.length; i += 1) {
      offsets.push(offset);
      const part = Buffer.from(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`, 'latin1');
      chunks.push(part);
      offset += part.length;
    }

    const xrefOffset = offset;
    const xrefLines = [`xref\n0 ${objects.length + 1}\n`, '0000000000 65535 f \n'];
    for (let i = 1; i < offsets.length; i += 1) xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
    xrefLines.push(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
    chunks.push(Buffer.from(xrefLines.join(''), 'latin1'));
    return Buffer.concat(chunks);
  }
}

function generateBiPdfBuffer(db, query = {}) {
  const dash = getBiDashboard(db, query);
  const forecast = computePredictiveForecast(db, query);
  const brandRow = db.prepare("SELECT valor FROM configuracoes WHERE chave = 'brand_name'").get();
  const sloganRow = db.prepare("SELECT valor FROM configuracoes WHERE chave = 'brand_slogan'").get();
  const brandName = (brandRow && brandRow.valor) || 'CTI Pro Oficina';
  const brandSlogan = (sloganRow && sloganRow.valor) || 'Oficina de Precisao';

  const k = dash.kpis;
  const g = dash.goals_breakeven;
  const pdf = new PdfDocBuilder();
  pdf.newPage();

  pdf.drawText(42, 795, truncateText(brandName, 44), 'F2', 14.5, '0.08 0.08 0.10');
  pdf.drawText(42, 780, truncateText(brandSlogan, 64), 'F1', 8.5, '0.42 0.40 0.38');
  pdf.drawText(360, 795, `Relatorio Super BI: ${dash.periodo.label}`, 'F2', 9.5, '0.12 0.12 0.14');
  pdf.drawText(360, 780, `Modo: ${dash.operation_mode} | Dominio: ${dash.dominio_filtro}`, 'F1', 8, '0.42 0.40 0.38');
  pdf.drawRule(42, 770, 553, 1.1, '0.35');
  pdf.y = 754;

  pdf.addSectionTitle('1. RESUMO EXECUTIVO E DRE DO PERIODO');
  pdf.addKvPair('Receita Bruta', formatBrl(k.receita_bruta), 'P.A. (Atendimentos)', String(k.pa));
  pdf.addKvPair('Taxas de Cartao', formatBrl(k.taxas_cartao), 'QNT Servicos', String(k.qnt_servicos));
  pdf.addKvPair('Receita Liquida', formatBrl(k.receita_liquida), 'Dias Trab. (D.T.)', String(k.dt));
  pdf.addKvPair('Custo BOM Total', formatBrl(k.custo_bom_total), 'TMD (Media/Dia)', formatBrl(k.tmd));
  pdf.addKvPair('Despesas Fixas', formatBrl(k.despesas_fixas), 'Ticket Medio P.A.', formatBrl(k.ticket_medio_pa));
  pdf.addKvPair('Nao-Qualidade', formatBrl(k.custo_nao_qualidade), 'Lucro Liquido Real', formatBrl(k.lucro_liquido_real));

  pdf.addSectionTitle('2. METAS, BREAK-EVEN E PREDICAO DE FECHAMENTO');
  pdf.addKvPair('Meta de Faturamento', formatBrl(g.faturamento_meta), 'Atingimento Meta', `${g.atingimento_meta_pct}%`);
  pdf.addKvPair('Ponto de Equilibrio', formatBrl(g.ponto_equilibrio), 'Custos Fixos Pagos', g.custos_fixos_pagos ? `SIM (${g.dia_equilibrio || '-'})` : 'NAO');
  pdf.addKvPair('Cenario Conservador', formatBrl(forecast.cenarios.conservador.receita_projetada), 'Cenario Realista', formatBrl(forecast.cenarios.realista.receita_projetada));
  pdf.addKvPair('Cenario Otimista', formatBrl(forecast.cenarios.otimista.receita_projetada), 'Dias Restantes Mes', String(forecast.dias_restantes));
  pdf.addLine(truncateText(g.mensagem_didatica, 98), 'F1', 8.2, 13, 44, '0.28 0.28 0.30');

  pdf.addSectionTitle(`3. CURVA ABC & PARETO (${dash.abc.metric})`);
  pdf.addRowCols([
    { x: 42, text: 'CLS', max: 4 }, { x: 74, text: 'SERVICO / PRODUTO', max: 28 },
    { x: 258, text: 'QNT', max: 8 }, { x: 302, text: 'RECEITA', max: 14 },
    { x: 380, text: 'CUSTO BOM', max: 14 }, { x: 452, text: 'LUCRO LIQ.', max: 14 },
    { x: 522, text: 'ACUM%', max: 7 }
  ], 'F2', 7.8);
  const topAbc = dash.abc.itens.slice(0, 18);
  if (topAbc.length === 0) {
    pdf.addLine('Sem itens faturados no periodo selecionado.', 'F1', 8.5, 13, 44);
  } else {
    for (const it of topAbc) {
      pdf.addRowCols([
        { x: 44, text: it.classe, max: 3 },
        { x: 74, text: it.servico, max: 28 },
        { x: 258, text: String(it.qnt), max: 8 },
        { x: 302, text: formatBrl(it.receita), max: 14 },
        { x: 380, text: formatBrl(it.custo_bom), max: 14 },
        { x: 452, text: formatBrl(it.lucro_liquido), max: 14 },
        { x: 522, text: `${it.pct_acumulado}%`, max: 7 }
      ], 'F1', 7.8);
    }
  }

  pdf.addSectionTitle('4. MAPA DE CALOR SEMANAL (SEG A SAB)');
  pdf.addRowCols([
    { x: 42, text: 'DIA', max: 8 }, { x: 108, text: 'AMOSTRA', max: 10 },
    { x: 185, text: 'RECEITA MEDIA', max: 16 }, { x: 305, text: 'P.A. MEDIO', max: 12 },
    { x: 395, text: 'QNT MEDIA', max: 12 }, { x: 485, text: 'DESTAQUE', max: 10 }
  ], 'F2', 7.8);
  for (const w of dash.insights.mapa_calor_semana) {
    pdf.addRowCols([
      { x: 42, text: w.label, max: 8 },
      { x: 108, text: `${w.dias_amostra} dias`, max: 10 },
      { x: 185, text: formatBrl(w.receita_media), max: 16 },
      { x: 305, text: String(w.pa_media), max: 12 },
      { x: 395, text: String(w.qnt_media), max: 12 },
      { x: 485, text: w.eh_pico ? 'PICO' : `${w.intensidade_pct}%`, max: 10 }
    ], 'F1', 7.8);
  }

  return pdf.buildBuffer(brandName);
}

function buildExportTables(db, query = {}) {
  const dash = getBiDashboard(db, query);
  const forecast = computePredictiveForecast(db, query);
  const k = dash.kpis;
  const g = dash.goals_breakeven;

  const resumoRows = [
    ['Indicador', 'Valor'],
    ['Periodo', dash.periodo.label],
    ['Data_Inicio', dash.periodo.start],
    ['Data_Fim', dash.periodo.end],
    ['Receita_Bruta', roundMoney(k.receita_bruta)],
    ['Taxas_Cartao', roundMoney(k.taxas_cartao)],
    ['Receita_Liquida', roundMoney(k.receita_liquida)],
    ['Custo_BOM_Total', roundMoney(k.custo_bom_total)],
    ['Despesas_Fixas', roundMoney(k.despesas_fixas)],
    ['Custo_Nao_Qualidade', roundMoney(k.custo_nao_qualidade)],
    ['Lucro_Liquido_Real', roundMoney(k.lucro_liquido_real)],
    ['PA_Pessoas_Atendidas', Number(k.pa)],
    ['QNT_Servicos', Number(k.qnt_servicos)],
    ['DT_Dias_Trabalhados', Number(k.dt)],
    ['TMD_Media_Diaria', roundMoney(k.tmd)],
    ['Ticket_Medio_PA', roundMoney(k.ticket_medio_pa)],
    ['Ponto_Equilibrio', roundMoney(g.ponto_equilibrio)],
    ['Predicao_Realista', roundMoney(forecast.cenarios.realista.receita_projetada)]
  ];

  const abcRows = [
    ['Ranking', 'Servico', 'Dominio', 'Classe', 'QNT', 'Receita', 'Custo_BOM', 'Lucro_Liquido', 'Pct_Acumulado'],
    ...dash.abc.itens.map((it, idx) => [
      idx + 1, it.servico, it.dominio, it.classe, it.qnt,
      it.receita, it.custo_bom, it.lucro_liquido, it.pct_acumulado
    ])
  ];

  const semanaRows = [
    ['Dia_Semana', 'Dias_Amostra', 'Receita_Total', 'Receita_Media', 'PA_Medio', 'Intensidade_Pct'],
    ...dash.insights.mapa_calor_semana.map((w) => [
      w.label, w.dias_amostra, w.receita_total, w.receita_media, w.pa_media, w.intensidade_pct
    ])
  ];

  const rupturaRows = [
    ['Item_ID', 'Insumo_Produto', 'Estoque_Atual', 'Consumo_Diario', 'Dias_Restantes', 'Nivel'],
    ...forecast.ruptura_insumos.map((r) => [
      r.item_id, r.nome, r.estoque_atual, r.consumo_diario, r.dias_restantes === null ? '' : r.dias_restantes, r.nivel
    ])
  ];

  return { resumoRows, abcRows, semanaRows, rupturaRows };
}

function generateBiXlsxBuffer(db, query = {}) {
  const { buildXlsxBuffer } = require('../utils/xlsx-lite');
  const tables = buildExportTables(db, query);
  return buildXlsxBuffer([
    { name: 'Resumo_KPIs', rows: tables.resumoRows },
    { name: 'Curva_ABC', rows: tables.abcRows },
    { name: 'Mapa_Semana', rows: tables.semanaRows },
    { name: 'Ruptura_Estoque', rows: tables.rupturaRows }
  ]);
}

function escapeCsvCell(val) {
  const str = String(val === undefined || val === null ? '' : val);
  if (/[;"\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function rowsToCsvBlock(rows) {
  return rows.map((row) => row.map(escapeCsvCell).join(';')).join('\r\n');
}

function generateBiCsvString(db, query = {}) {
  const tables = buildExportTables(db, query);
  const sections = [
    'SECAO;RESUMO_KPIS', rowsToCsvBlock(tables.resumoRows), '',
    'SECAO;CURVA_ABC', rowsToCsvBlock(tables.abcRows), '',
    'SECAO;MAPA_SEMANA', rowsToCsvBlock(tables.semanaRows), '',
    'SECAO;RUPTURA_ESTOQUE', rowsToCsvBlock(tables.rupturaRows)
  ];
  return `\uFEFF${sections.join('\r\n')}\r\n`;
}

module.exports = {
  PdfDocBuilder,
  generateBiPdfBuffer,
  generateBiXlsxBuffer,
  generateBiCsvString
};
