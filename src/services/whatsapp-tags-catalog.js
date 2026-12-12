'use strict';

/**
 * Catalogo de +36 Tags dinamicas para WhatsApp e construtor de variaveis por OS/Cliente.
 */

const { logAudit } = require('./audit-service');
const { formatPhoneBr } = require('../utils/phone');

const CONFIG_KEY_FEATURED_TAGS = 'whatsapp_featured_tags_json';

const TAG_CATALOG = [
  { id: '{primeiro_nome}', nome: 'Primeiro Nome', categoria: 'cliente', exemplo: 'Mariana', desc: 'Apenas o primeiro nome do cliente' },
  { id: '{nome}', nome: 'Nome Completo', categoria: 'cliente', exemplo: 'Mariana Duarte', desc: 'Nome completo no cadastro' },
  { id: '{telefone_cliente}', nome: 'Telefone Formatado', categoria: 'cliente', exemplo: '(11) 98765-4321', desc: 'Numero WhatsApp formatado' },
  { id: '{cpf_cliente}', nome: 'CPF/CNPJ', categoria: 'cliente', exemplo: '123.***.***-00', desc: 'Documento cadastrado do cliente' },
  { id: '{selo_crm}', nome: 'Selo CRM', categoria: 'cliente', exemplo: 'Recorrente', desc: 'Classificacao do cliente no CRM' },
  { id: '{total_servicos_cliente}', nome: 'Total de OS', categoria: 'cliente', exemplo: '3 atendimentos', desc: 'Quantidade de OS registradas' },
  { id: '{total_gasto_cliente}', nome: 'LTV Acumulado', categoria: 'cliente', exemplo: 'R$ 420,00', desc: 'Total ja investido pelo cliente' },
  { id: '{cidade_cliente}', nome: 'Cidade', categoria: 'cliente', exemplo: 'Sao Paulo', desc: 'Cidade cadastrada' },

  { id: '{marca_modelo}', nome: 'Marca & Modelo', categoria: 'armacao', exemplo: 'Ray-Ban Wayfarer', desc: 'Peca / armacao registrada na OS' },
  { id: '{material_armacao}', nome: 'Material da Peca', categoria: 'armacao', exemplo: 'Acetato', desc: 'Material tecnico informado' },
  { id: '{medida_aro}', nome: 'Medida Aro/Ponte', categoria: 'armacao', exemplo: '52-18-140', desc: 'Medidas da armacao' },
  { id: '{tipo_lente}', nome: 'Tipo de Lente', categoria: 'armacao', exemplo: 'MULTIFOCAL', desc: 'Classificacao de lente na OS' },
  { id: '{estado_lentes}', nome: 'Estado Lentes', categoria: 'armacao', exemplo: 'Sem avarias previas', desc: 'Inspecao de entrada das lentes' },
  { id: '{laudo_inspecao}', nome: 'Observacoes Tecnicas', categoria: 'armacao', exemplo: 'Ponte ajustada a laser', desc: 'Notas tecnicas da OS' },

  { id: '{codigo_os}', nome: 'Codigo da OS', categoria: 'ordem', exemplo: 'OS-2026-0042', desc: 'Identificador da Ordem de Servico' },
  { id: '{servico}', nome: 'Servico Principal', categoria: 'ordem', exemplo: 'Solda a laser', desc: 'Primeiro item da OS' },
  { id: '{lista_servicos}', nome: 'Lista de Servicos', categoria: 'ordem', exemplo: '1. Solda | 2. Plaquetas', desc: 'Todos os servicos da OS' },
  { id: '{data_entrada}', nome: 'Data Entrada', categoria: 'ordem', exemplo: '10/12/2026', desc: 'Data de abertura da OS' },
  { id: '{prazo}', nome: 'Previsao Entrega', categoria: 'ordem', exemplo: '12/12/2026', desc: 'Prazo prometido ao cliente' },
  { id: '{data_conclusao}', nome: 'Data Pronto', categoria: 'ordem', exemplo: '12/12/2026', desc: 'Data em que ficou pronta' },
  { id: '{dias_parado}', nome: 'Dias Pronto', categoria: 'ordem', exemplo: '4', desc: 'Dias aguardando retirada' },
  { id: '{dias_garantia}', nome: 'Dias Restantes Garantia', categoria: 'ordem', exemplo: '12', desc: 'Dias ate completar 90 dias' },
  { id: '{localizador}', nome: 'Gaveta / Localizador', categoria: 'ordem', exemplo: 'GAV-04', desc: 'Posicao fisica na bancada' },

  { id: '{valor}', nome: 'Valor Total', categoria: 'financeiro', exemplo: 'R$ 140,00', desc: 'Valor total da OS formatado' },
  { id: '{valor_pago}', nome: 'Valor Pago', categoria: 'financeiro', exemplo: 'R$ 50,00', desc: 'Sinal ou valor ja quitado' },
  { id: '{saldo}', nome: 'Saldo Devedor', categoria: 'financeiro', exemplo: 'R$ 90,00', desc: 'Saldo pendente na retirada' },
  { id: '{saldo_devedor}', nome: 'Saldo Restante', categoria: 'financeiro', exemplo: 'R$ 90,00', desc: 'Alias de saldo pendente' },
  { id: '{chave_pix}', nome: 'Chave PIX', categoria: 'financeiro', exemplo: '11987654321', desc: 'Chave PIX oficial da oficina' },

  { id: '{marca}', nome: 'Nome da Oficina', categoria: 'oficina', exemplo: 'CTI Pro Oficina', desc: 'Nome fantasia nas configuracoes' },
  { id: '{nome_oficina}', nome: 'Nome Completo Oficina', categoria: 'oficina', exemplo: 'CTI Pro Oficina', desc: 'Alias de nome da oficina' },
  { id: '{operador}', nome: 'Operador Ativo', categoria: 'oficina', exemplo: 'Allan', desc: 'Nome do operador autenticado' },
  { id: '{horario}', nome: 'Janela de Atendimento', categoria: 'oficina', exemplo: '08:30 as 19:30', desc: 'Horario comercial configurado' },

  { id: '{saudacao_horario}', nome: 'Saudacao Horario', categoria: 'contexto', exemplo: 'Bom dia', desc: 'Bom dia / Boa tarde / Boa noite' },
  { id: '{data_hoje}', nome: 'Data de Hoje', categoria: 'contexto', exemplo: '12/12/2026', desc: 'Data corrente' },
  { id: '{dia_semana}', nome: 'Dia da Semana', categoria: 'contexto', exemplo: 'sabado', desc: 'Dia da semana atual' },
  { id: '{prazo_garantia}', nome: 'Termo de Garantia', categoria: 'contexto', exemplo: '90 dias de garantia tecnica', desc: 'Texto de garantia tecnica' }
];

const DEFAULT_FEATURED_TAGS = [
  '{primeiro_nome}',
  '{marca_modelo}',
  '{servico}',
  '{valor}',
  '{codigo_os}',
  '{saldo}',
  '{chave_pix}',
  '{saudacao_horario}'
];

function getFeaturedTags(db) {
  const row = db.prepare('SELECT valor FROM configuracoes WHERE chave = ?').get(CONFIG_KEY_FEATURED_TAGS);
  if (!row || !row.valor) return DEFAULT_FEATURED_TAGS.slice();
  try {
    const parsed = JSON.parse(row.valor);
    const validIds = new Set(TAG_CATALOG.map((t) => t.id));
    const filtered = (Array.isArray(parsed) ? parsed : []).filter((id) => validIds.has(id));
    return filtered.length > 0 ? filtered : DEFAULT_FEATURED_TAGS.slice();
  } catch (_err) {
    return DEFAULT_FEATURED_TAGS.slice();
  }
}

function saveFeaturedTags(db, tagIds, actor = {}) {
  const validIds = new Set(TAG_CATALOG.map((t) => t.id));
  const clean = Array.from(new Set((Array.isArray(tagIds) ? tagIds : []).filter((id) => validIds.has(id))));
  const finalList = clean.length > 0 ? clean : DEFAULT_FEATURED_TAGS.slice();

  db.prepare(
    `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em)
     VALUES (?, ?, 'Tags WhatsApp em destaque no editor', datetime('now', 'localtime'))
     ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = datetime('now', 'localtime')`
  ).run(CONFIG_KEY_FEATURED_TAGS, JSON.stringify(finalList));

  logAudit(db, {
    operadorId: actor.id || null,
    operadorNome: actor.nome || 'SISTEMA',
    modulo: 'WHATSAPP',
    acao: 'SALVAR_TAGS_DESTAQUE',
    entidade: 'configuracoes',
    resumo: `${finalList.length} tags em destaque salvas no editor WhatsApp`,
    ipOrigem: actor.ipOrigem || '127.0.0.1'
  });

  return finalList;
}

function formatMoneyBr(value) {
  return `R$ ${Number(value || 0).toFixed(2).replace('.', ',')}`;
}

function parseEstadoLentes(rawJson) {
  try {
    const parsed = rawJson ? JSON.parse(rawJson) : [];
    return Array.isArray(parsed) ? parsed.join(', ') : String(parsed || '');
  } catch (_e) {
    return String(rawJson || '');
  }
}

function buildVarsFromContext({ os, client, settings, wppCfg, actor, itemsText }) {
  const now = new Date();
  const h = now.getHours();
  const saudacao = h >= 5 && h < 12 ? 'Bom dia' : (h >= 12 && h < 18 ? 'Boa tarde' : 'Boa noite');
  const fullName = String(client?.nome || os?.cliente_nome || 'Cliente').trim();
  const firstName = fullName.split(/\s+/)[0] || 'Cliente';
  const saldoNum = Number(os?.saldo_devedor || 0);
  const saldoFmt = saldoNum > 0 ? formatMoneyBr(saldoNum) : 'Quitado';
  const diasParado = os?.pronto_em
    ? Math.max(0, Math.floor((Date.now() - new Date(os.pronto_em).getTime()) / 86400000))
    : 0;
  const diasGarantia = os?.entregue_em
    ? Math.max(0, 90 - Math.floor((Date.now() - new Date(os.entregue_em).getTime()) / 86400000))
    : 90;

  return {
    primeiro_nome: firstName,
    nome: fullName,
    cliente: fullName,
    telefone_cliente: formatPhoneBr(client?.telefone_e164 || os?.telefone_e164 || ''),
    cpf_cliente: client?.cpf_cnpj || 'Nao informado',
    selo_crm: Number(client?.total_os || 0) >= 3 ? 'Recorrente' : 'Cliente',
    total_servicos_cliente: `${Number(client?.total_os || 0)} atendimento(s)`,
    total_gasto_cliente: formatMoneyBr(client?.ltv_acumulado || 0),
    cidade_cliente: client?.cidade || '',
    marca_modelo: os?.marca_modelo || 'Armacao / Peca',
    material_armacao: os?.material_peca || 'Padrao',
    medida_aro: os?.medida_aro_ponte_haste || '',
    tipo_lente: os?.tipo_lente || 'N/A',
    estado_lentes: parseEstadoLentes(os?.estado_lentes_json),
    laudo_inspecao: os?.observacoes || '',
    codigo_os: os?.codigo_os || 'OS',
    servico: itemsText || 'Atendimento tecnico',
    lista_servicos: itemsText || 'Atendimento tecnico',
    resumo_servico: itemsText || 'Atendimento tecnico',
    data_entrada: os?.criado_em ? String(os.criado_em).slice(0, 10) : '',
    prazo: os?.prazo_prometido_em ? String(os.prazo_prometido_em).slice(0, 10) : 'A combinar',
    data_conclusao: os?.pronto_em ? String(os.pronto_em).slice(0, 10) : now.toLocaleDateString('pt-BR'),
    dias_parado: String(diasParado),
    dias_garantia: String(diasGarantia),
    localizador: os?.localizador_fisico || '',
    valor: formatMoneyBr(os?.valor_total || 0),
    valor_liquido: formatMoneyBr(os?.valor_total || 0),
    valor_pago: formatMoneyBr(os?.valor_pago || 0),
    saldo: saldoFmt,
    saldo_devedor: saldoFmt,
    chave_pix: settings.pix_key || 'Solicitar no balcao',
    marca: settings.brand_name || 'CTI Pro Oficina',
    nome_oficina: settings.brand_name || 'CTI Pro Oficina',
    operador: actor?.nome || 'Equipe Tecnica',
    horario: `${wppCfg.janela_inicio || '08:30'} as ${wppCfg.janela_fim || '19:30'}`,
    saudacao_horario: saudacao,
    data_hoje: now.toLocaleDateString('pt-BR'),
    dia_semana: now.toLocaleDateString('pt-BR', { weekday: 'long' }),
    prazo_garantia: '90 dias de garantia tecnica'
  };
}

module.exports = {
  TAG_CATALOG,
  DEFAULT_FEATURED_TAGS,
  getFeaturedTags,
  saveFeaturedTags,
  buildVarsFromContext
};
