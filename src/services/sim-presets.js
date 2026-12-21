'use strict';

const FIRST_NAMES = [
  'Alice', 'Allan', 'Amanda', 'Ana', 'Anderson', 'André', 'Beatriz', 'Bernardo', 'Bruna', 'Caio',
  'Camila', 'Carla', 'Carlos', 'César', 'Clara', 'Daniel', 'Danilo', 'Diego', 'Eduardo', 'Elaine',
  'Emanuel', 'Fabiana', 'Felipe', 'Fernanda', 'Gabriel', 'Gabriela', 'Giovana', 'Gustavo', 'Helena', 'Henrique',
  'Igor', 'Isabela', 'Jessica', 'João', 'José', 'Juliana', 'Larissa', 'Laura', 'Leandro', 'Leonardo',
  'Letícia', 'Lucas', 'Luciana', 'Luiz', 'Marcelo', 'Márcia', 'Marcos', 'Maria', 'Mariana', 'Mateus',
  'Natália', 'Nicolas', 'Patrícia', 'Paulo', 'Pedro', 'Priscila', 'Rafael', 'Renata', 'Ricardo', 'Roberto',
  'Rodrigo', 'Sabrina', 'Samuel', 'Sandra', 'Sérgio', 'Sofia', 'Tatiana', 'Thiago', 'Vanessa', 'Vera', 'Vitor'
];

const LAST_NAMES = [
  'Almeida', 'Alves', 'Andrade', 'Araújo', 'Barbosa', 'Batista', 'Cardoso', 'Carvalho', 'Castilio', 'Costa',
  'Dias', 'Duarte', 'Ferreira', 'Freitas', 'Gomes', 'Lima', 'Lopes', 'Martins', 'Mendes', 'Moraes',
  'Moreira', 'Nogueira', 'Oliveira', 'Pereira', 'Pinto', 'Ramos', 'Ribeiro', 'Rocha', 'Santos', 'Silva', 'Souza', 'Vieira'
];

const BRANDS_OPT = ['Ray-Ban Aviador', 'Ray-Ban Clubmaster', 'Oakley Holbrook', 'Oakley Radar', 'Prada Minimal', 'Vogue Slim', 'Armani Titanium', 'Chilli Beans', 'Atitude', 'Carrera Sport', 'Persol Classic'];
const BRANDS_CUT = ['Staleks Pro', 'Mundial 722', 'Mundial 777', 'Tramontina Chef', 'Victorinox', 'Zwilling', 'Wüsthof', 'Kretzer', 'Solingen'];
const MATERIALS_OPT = ['TITANIO', 'ACETATO', 'METAL', 'POLICARBONATO', 'INOX'];
const MATERIALS_CUT = ['ACO_INOX', 'ACO_CARBONO', 'TITANIO'];
const REWORK_CAUSES = ['Descolamento de solda', 'Folga / regulagem', 'Peça defeituosa', 'Desalinhamento', 'Risco / manuseio'];
const TECH_NOTES = ['Alergia a níquel', 'Septo sensível', 'Preferência por ajuste firme', 'Cliente exige aviso antes de solda', 'Lente muito fina — cuidado no aquecimento'];
const MONTH_SEASON = [0.82, 0.88, 0.96, 1.0, 1.12, 1.02, 0.94, 1.05, 1.0, 1.08, 1.18, 1.32];
const WEEKDAY_WEIGHT = [0, 0.85, 0.92, 0.95, 1.18, 1.12, 1.25];
const BILL_TEMPLATES = [
  { desc: 'Aluguel da Oficina', cat: 'ALUGUEL_ESTRUTURA', share: 0.42, day: 10 },
  { desc: 'Energia Elétrica', cat: 'CONTAS_CONSUMO', share: 0.14, day: 15 },
  { desc: 'Internet & Telefone', cat: 'CONTAS_CONSUMO', share: 0.06, day: 20 },
  { desc: 'DAS MEI / Impostos', cat: 'IMPOSTOS', share: 0.04, day: 20 },
  { desc: 'Insumos & Fornecedor', cat: 'REPOSICAO_ESTOQUE', share: 0.14, day: 18 },
  { desc: 'Pró-labore / Retirada', cat: 'PROLABORE', share: 0.20, day: 28 }
];

const curYear = new Date().getFullYear();

const PRESETS = {
  starter: {
    label: 'Começando Agora',
    start_year: curYear, end_year: curYear, clientes: 45, os_por_dia: 3,
    crescimento_anual_pct: 10, dominio_modo: 'OPTICA', pct_optica: 100,
    taxa_fieis_pct: 40, taxa_retrabalho_pct: 3, taxa_cortesia_pct: 3, taxa_cancelamento_pct: 3,
    custo_fixo_mensal: 2200, incluir_parceiros: false, incluir_alertas: true
  },
  healthy: {
    label: 'Oficina Saudável',
    start_year: curYear - 1, end_year: curYear, clientes: 180, os_por_dia: 7,
    crescimento_anual_pct: 18, dominio_modo: 'AMBOS', pct_optica: 70,
    taxa_fieis_pct: 55, taxa_retrabalho_pct: 4, taxa_cortesia_pct: 3, taxa_cancelamento_pct: 4,
    custo_fixo_mensal: 3800, incluir_parceiros: true, incluir_alertas: true
  },
  busy: {
    label: 'Alto Volume',
    start_year: curYear - 2, end_year: curYear, clientes: 420, os_por_dia: 14,
    crescimento_anual_pct: 22, dominio_modo: 'AMBOS', pct_optica: 65,
    taxa_fieis_pct: 62, taxa_retrabalho_pct: 5, taxa_cortesia_pct: 2, taxa_cancelamento_pct: 4,
    custo_fixo_mensal: 6500, incluir_parceiros: true, incluir_alertas: true
  },
  tight: {
    label: 'Fase de Aperto',
    start_year: curYear, end_year: curYear, clientes: 90, os_por_dia: 3,
    crescimento_anual_pct: -12, dominio_modo: 'OPTICA', pct_optica: 100,
    taxa_fieis_pct: 35, taxa_retrabalho_pct: 9, taxa_cortesia_pct: 6, taxa_cancelamento_pct: 8,
    custo_fixo_mensal: 5800, incluir_parceiros: false, incluir_alertas: true
  },
  extreme: {
    label: 'Extremo (Stress)',
    start_year: curYear - 4, end_year: curYear, clientes: 1200, os_por_dia: 30,
    crescimento_anual_pct: 15, dominio_modo: 'AMBOS', pct_optica: 60,
    taxa_fieis_pct: 65, taxa_retrabalho_pct: 5, taxa_cortesia_pct: 3, taxa_cancelamento_pct: 5,
    custo_fixo_mensal: 11500, incluir_parceiros: true, incluir_alertas: true
  }
};

module.exports = {
  FIRST_NAMES, LAST_NAMES, BRANDS_OPT, BRANDS_CUT, MATERIALS_OPT, MATERIALS_CUT,
  REWORK_CAUSES, TECH_NOTES, MONTH_SEASON, WEEKDAY_WEIGHT, BILL_TEMPLATES, PRESETS
};
