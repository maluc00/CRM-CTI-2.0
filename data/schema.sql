-- ============================================================================
-- CTI PRO CRM - ESQUEMA UNIFICADO DO BANCO DE DADOS (22 TABELAS)
-- Fonte Unica da Verdade (Local-First SQLite)
-- Padroes: ROUND(x, 2) monetario | Soft Delete | Triggers Imutaveis
-- ============================================================================

-- 1. Configuracoes Globais & White-Label
CREATE TABLE IF NOT EXISTS configuracoes (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL,
  descricao TEXT,
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TRIGGER IF NOT EXISTS trg_configuracoes_validate_insert
BEFORE INSERT ON configuracoes
BEGIN
  SELECT CASE
    WHEN NEW.chave = 'operation_mode' AND NEW.valor NOT IN ('OPTICAL_ONLY', 'CUTLERY_ONLY', 'HYBRID')
    THEN RAISE(ABORT, 'MODO_OPERACAO_INVALIDO')
    WHEN NEW.chave = 'partners_mode_enabled' AND NEW.valor NOT IN ('0', '1')
    THEN RAISE(ABORT, 'MODO_PARCEIROS_INVALIDO')
    WHEN NEW.chave = 'theme_mode' AND NEW.valor NOT IN ('warm-atelier', 'titanium-dark', 'crisp-studio', 'midnight-slate', 'forest-craft')
    THEN RAISE(ABORT, 'TEMA_INVALIDO')
    WHEN NEW.chave = 'focus_mode' AND NEW.valor NOT IN ('0', '1')
    THEN RAISE(ABORT, 'MODO_FOCO_INVALIDO')
  END;
END;

CREATE TRIGGER IF NOT EXISTS trg_configuracoes_validate_update
BEFORE UPDATE ON configuracoes
BEGIN
  SELECT CASE
    WHEN NEW.chave = 'operation_mode' AND NEW.valor NOT IN ('OPTICAL_ONLY', 'CUTLERY_ONLY', 'HYBRID')
    THEN RAISE(ABORT, 'MODO_OPERACAO_INVALIDO')
    WHEN NEW.chave = 'partners_mode_enabled' AND NEW.valor NOT IN ('0', '1')
    THEN RAISE(ABORT, 'MODO_PARCEIROS_INVALIDO')
    WHEN NEW.chave = 'theme_mode' AND NEW.valor NOT IN ('warm-atelier', 'titanium-dark', 'crisp-studio', 'midnight-slate', 'forest-craft')
    THEN RAISE(ABORT, 'TEMA_INVALIDO')
    WHEN NEW.chave = 'focus_mode' AND NEW.valor NOT IN ('0', '1')
    THEN RAISE(ABORT, 'MODO_FOCO_INVALIDO')
  END;
END;

-- 2. Operadores do Sistema (Login Pessoal + Perfil Balcao / Gestao)
CREATE TABLE IF NOT EXISTS operadores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  login TEXT NOT NULL UNIQUE,
  senha_hash TEXT NOT NULL,
  perfil TEXT NOT NULL DEFAULT 'BALCAO' CHECK (perfil IN ('BALCAO', 'GESTAO')),
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  ultimo_login_em TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_operadores_login ON operadores(login, ativo);

-- 3. Trilha Imutavel de Auditoria por Operador
CREATE TABLE IF NOT EXISTS auditoria_acoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operador_id INTEGER REFERENCES operadores(id),
  operador_nome TEXT NOT NULL DEFAULT 'SISTEMA',
  modulo TEXT NOT NULL,
  acao TEXT NOT NULL,
  entidade TEXT NOT NULL DEFAULT '',
  entidade_id TEXT NOT NULL DEFAULT '',
  resumo TEXT NOT NULL,
  detalhes_json TEXT NOT NULL DEFAULT '{}',
  ip_origem TEXT NOT NULL DEFAULT '127.0.0.1',
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_auditoria_operador ON auditoria_acoes(operador_id, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_auditoria_modulo ON auditoria_acoes(modulo, criado_em DESC);

CREATE TRIGGER IF NOT EXISTS trg_auditoria_block_update
BEFORE UPDATE ON auditoria_acoes
BEGIN
  SELECT RAISE(ABORT, 'VIOLACAO_AUDITORIA_IMUTAVEL: UPDATE proibido em auditoria_acoes.');
END;

CREATE TRIGGER IF NOT EXISTS trg_auditoria_block_delete
BEFORE DELETE ON auditoria_acoes
BEGIN
  SELECT RAISE(ABORT, 'VIOLACAO_AUDITORIA_IMUTAVEL: DELETE proibido em auditoria_acoes.');
END;

-- 4. Parceiros Tecnicos e Operador Padrao
CREATE TABLE IF NOT EXISTS parceiros_tecnicos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  documento TEXT,
  telefone TEXT,
  eh_operador_padrao INTEGER NOT NULL DEFAULT 0 CHECK (eh_operador_padrao IN (0, 1)),
  regra_comissao_json TEXT NOT NULL DEFAULT '{}',
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_parceiros_ativo ON parceiros_tecnicos(ativo, eh_operador_padrao);

-- 5. Clientes (CRM Local-First)
CREATE TABLE IF NOT EXISTS clientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  telefone_e164 TEXT NOT NULL UNIQUE,
  apelido_referencia TEXT,
  cpf_cnpj TEXT,
  data_nascimento TEXT,
  cep TEXT,
  logradouro TEXT,
  numero TEXT,
  complemento TEXT,
  bairro TEXT,
  cidade TEXT,
  uf TEXT,
  observacoes_tecnicas TEXT,
  score_automatico INTEGER NOT NULL DEFAULT 3 CHECK (score_automatico BETWEEN 1 AND 5),
  score_manual INTEGER CHECK (score_manual IS NULL OR (score_manual BETWEEN 1 AND 5)),
  flags_comportamento_json TEXT NOT NULL DEFAULT '[]',
  ltv_acumulado REAL NOT NULL DEFAULT 0.00,
  total_os INTEGER NOT NULL DEFAULT 0,
  ultima_visita_em TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_clientes_telefone_e164 ON clientes(telefone_e164);
CREATE INDEX IF NOT EXISTS idx_clientes_nome ON clientes(nome, ativo);
CREATE INDEX IF NOT EXISTS idx_clientes_mes_dia_nasc ON clientes(substr(data_nascimento, 6, 5));

CREATE TABLE IF NOT EXISTS clientes_telefones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id),
  telefone_e164 TEXT NOT NULL UNIQUE,
  rotulo TEXT NOT NULL DEFAULT 'SECUNDARIO',
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_cli_tel_cliente ON clientes_telefones(cliente_id, ativo);

CREATE TABLE IF NOT EXISTS cliente_badges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL,
  cor TEXT NOT NULL DEFAULT 'accent' CHECK (cor IN ('accent', 'ok', 'warn', 'danger', 'info', 'neutral')),
  descricao TEXT,
  permitir_manual INTEGER NOT NULL DEFAULT 1 CHECK (permitir_manual IN (0, 1)),
  auto_ativo INTEGER NOT NULL DEFAULT 0 CHECK (auto_ativo IN (0, 1)),
  logica_regras TEXT NOT NULL DEFAULT 'ALL' CHECK (logica_regras IN ('ALL', 'ANY')),
  regras_json TEXT NOT NULL DEFAULT '[]',
  mostrar_filtro INTEGER NOT NULL DEFAULT 1 CHECK (mostrar_filtro IN (0, 1)),
  ordem INTEGER NOT NULL DEFAULT 0,
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 6. Catalogo Unificado (Servicos, Produtos e Insumos BOM)
CREATE TABLE IF NOT EXISTS catalogo_itens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo_sku TEXT UNIQUE,
  tipo TEXT NOT NULL CHECK (tipo IN ('SERVICO', 'PRODUTO', 'INSUMO')),
  dominio TEXT NOT NULL CHECK (dominio IN ('OPTICA', 'CUTELARIA', 'AMBOS')),
  nome_tecnico TEXT NOT NULL,
  abreviacao_balcao TEXT NOT NULL,
  preco_venda REAL NOT NULL DEFAULT 0.00 CHECK (preco_venda >= 0),
  custo_medio_ponderado REAL NOT NULL DEFAULT 0.00 CHECK (custo_medio_ponderado >= 0),
  estoque_atual REAL NOT NULL DEFAULT 0,
  estoque_minimo REAL NOT NULL DEFAULT 0,
  unidade TEXT NOT NULL DEFAULT 'UN',
  garantia_dias INTEGER NOT NULL DEFAULT 90 CHECK (garantia_dias >= 0),
  sla_padrao_minutos INTEGER NOT NULL DEFAULT 60 CHECK (sla_padrao_minutos >= 0),
  frequencia_uso INTEGER NOT NULL DEFAULT 0,
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_catalogo_dominio_tipo ON catalogo_itens(dominio, tipo, ativo);
CREATE INDEX IF NOT EXISTS idx_catalogo_freq ON catalogo_itens(frequencia_uso DESC);

-- 7. Ficha Tecnica BOM (Consumo automatico de insumos por servico)
CREATE TABLE IF NOT EXISTS ficha_tecnica_bom (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  servico_id INTEGER NOT NULL REFERENCES catalogo_itens(id),
  insumo_id INTEGER NOT NULL REFERENCES catalogo_itens(id),
  quantidade_consumida REAL NOT NULL CHECK (quantidade_consumida > 0),
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  UNIQUE(servico_id, insumo_id)
);

-- 8. Combos e Itens de Combos
CREATE TABLE IF NOT EXISTS combos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo_combo TEXT UNIQUE,
  nome TEXT NOT NULL,
  abreviacao TEXT NOT NULL,
  dominio TEXT NOT NULL CHECK (dominio IN ('OPTICA', 'CUTELARIA', 'AMBOS')),
  preco_combo REAL NOT NULL CHECK (preco_combo >= 0),
  economia_gerada REAL NOT NULL DEFAULT 0.00,
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS combos_itens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  combo_id INTEGER NOT NULL REFERENCES combos(id),
  item_id INTEGER NOT NULL REFERENCES catalogo_itens(id),
  quantidade REAL NOT NULL DEFAULT 1 CHECK (quantidade > 0),
  UNIQUE(combo_id, item_id)
);

-- 9. Memoria de Atributos (Auto-aprendizado do Spotlight por Dominio)
CREATE TABLE IF NOT EXISTS memoria_atributos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  categoria TEXT NOT NULL CHECK (categoria IN ('MATERIAL', 'LOCAL_AVARIA', 'ESTADO_LENTE')),
  dominio TEXT NOT NULL CHECK (dominio IN ('OPTICA', 'CUTELARIA', 'AMBOS')),
  valor TEXT NOT NULL,
  frequencia_uso INTEGER NOT NULL DEFAULT 1,
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  UNIQUE(categoria, dominio, valor)
);

CREATE INDEX IF NOT EXISTS idx_memoria_atributos_lookup
  ON memoria_atributos(categoria, dominio, ativo, frequencia_uso DESC);

-- 10. Ordens de Servico (Nucleo Operacional)
CREATE TABLE IF NOT EXISTS ordens_servico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo_os TEXT NOT NULL UNIQUE,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id),
  parceiro_id INTEGER REFERENCES parceiros_tecnicos(id),
  operador_criacao_id INTEGER REFERENCES operadores(id),
  operador_bancada_id INTEGER REFERENCES operadores(id),
  dominio TEXT NOT NULL CHECK (dominio IN ('OPTICA', 'CUTELARIA')),
  modo_abertura TEXT NOT NULL DEFAULT 'EXPRESS' CHECK (modo_abertura IN ('EXPRESS', 'COMPLETO', 'LOTE')),
  status TEXT NOT NULL DEFAULT 'FILA' CHECK (status IN ('FILA', 'BANCADA', 'AGUARDANDO_PECA', 'PRONTO', 'ENTREGUE', 'CANCELADA')),
  prioridade_sla TEXT NOT NULL DEFAULT 'PADRAO' CHECK (prioridade_sla IN ('PADRAO', 'URGENTE', 'AGENDADO')),
  prazo_prometido_em TEXT,
  marca_modelo TEXT,
  material_peca TEXT,
  medida_aro_ponte_haste TEXT NOT NULL DEFAULT '',
  locais_avaria_json TEXT NOT NULL DEFAULT '[]',
  tipo_lente TEXT NOT NULL DEFAULT 'N/A' CHECK (tipo_lente IN ('MULTIFOCAL', 'VISAO_SIMPLES', 'SOLAR', 'SEM_LENTE', 'N/A')),
  estado_lentes_json TEXT NOT NULL DEFAULT '[]',
  observacoes TEXT,
  localizador_fisico TEXT NOT NULL DEFAULT '',
  eh_orcamento INTEGER NOT NULL DEFAULT 0 CHECK (eh_orcamento IN (0, 1)),
  coleta_entrega INTEGER NOT NULL DEFAULT 0 CHECK (coleta_entrega IN (0, 1)),
  taxa_entrega REAL NOT NULL DEFAULT 0.00,
  bairro_entrega TEXT NOT NULL DEFAULT '',
  alerta_fim_vida_lamina INTEGER NOT NULL DEFAULT 0 CHECK (alerta_fim_vida_lamina IN (0, 1)),
  eh_garantia INTEGER NOT NULL DEFAULT 0 CHECK (eh_garantia IN (0, 1)),
  os_origem_garantia_id INTEGER REFERENCES ordens_servico(id),
  causa_raiz_retrabalho TEXT NOT NULL DEFAULT '',
  custo_nao_qualidade REAL NOT NULL DEFAULT 0.00,
  eh_cortesia INTEGER NOT NULL DEFAULT 0 CHECK (eh_cortesia IN (0, 1)),
  subtotal REAL NOT NULL DEFAULT 0.00,
  desconto_valor REAL NOT NULL DEFAULT 0.00,
  desconto_tipo TEXT NOT NULL DEFAULT 'VALOR' CHECK (desconto_tipo IN ('VALOR', 'PERCENTUAL')),
  valor_total REAL NOT NULL DEFAULT 0.00,
  valor_pago REAL NOT NULL DEFAULT 0.00,
  saldo_devedor REAL NOT NULL DEFAULT 0.00,
  bom_baixado INTEGER NOT NULL DEFAULT 0 CHECK (bom_baixado IN (0, 1)),
  motivo_cancelamento TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  iniciado_bancada_em TEXT,
  pronto_em TEXT,
  entregue_em TEXT,
  cancelado_em TEXT,
  oculta_fila_data TEXT NOT NULL DEFAULT '',
  oculta_fila_status TEXT NOT NULL DEFAULT '',
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_os_status_dominio ON ordens_servico(status, dominio, ativo);
CREATE INDEX IF NOT EXISTS idx_os_cliente ON ordens_servico(cliente_id, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_os_datas_reguas ON ordens_servico(status, entregue_em, pronto_em);

-- 11. Linhas de Itens da OS
CREATE TABLE IF NOT EXISTS os_itens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  os_id INTEGER NOT NULL REFERENCES ordens_servico(id),
  item_id INTEGER REFERENCES catalogo_itens(id),
  combo_id INTEGER REFERENCES combos(id),
  descricao TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('SERVICO', 'PRODUTO', 'COMBO', 'LOTE')),
  dominio TEXT NOT NULL CHECK (dominio IN ('OPTICA', 'CUTELARIA', 'AMBOS')),
  quantidade REAL NOT NULL DEFAULT 1 CHECK (quantidade > 0),
  valor_unitario REAL NOT NULL DEFAULT 0.00,
  valor_total REAL NOT NULL DEFAULT 0.00,
  custo_unitario_snapshot REAL NOT NULL DEFAULT 0.00,
  concluido_lote INTEGER NOT NULL DEFAULT 0 CHECK (concluido_lote IN (0, 1)),
  identificacao_peca TEXT NOT NULL DEFAULT '',
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_os_itens_os ON os_itens(os_id, ativo);

-- 12. Fotos de Inspecao da OS (Antes / Depois WebP em data/media/)
CREATE TABLE IF NOT EXISTS os_fotos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  os_id INTEGER NOT NULL REFERENCES ordens_servico(id),
  momento TEXT NOT NULL CHECK (momento IN ('ANTES', 'DEPOIS')),
  caminho_arquivo TEXT NOT NULL,
  tamanho_bytes INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1))
);

-- 13. Movimentacoes de Estoque (Trilha Auditavel & CMP)
CREATE TABLE IF NOT EXISTS estoque_movimentacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES catalogo_itens(id),
  os_id INTEGER REFERENCES ordens_servico(id),
  operador_id INTEGER REFERENCES operadores(id),
  tipo_movimento TEXT NOT NULL CHECK (tipo_movimento IN ('ENTRADA_COMPRA', 'BAIXA_BOM', 'VENDA_PDV', 'ESTORNO', 'AJUSTE_MANUAL')),
  quantidade REAL NOT NULL,
  custo_unitario REAL NOT NULL DEFAULT 0.00,
  cmp_anterior REAL NOT NULL DEFAULT 0.00,
  cmp_novo REAL NOT NULL DEFAULT 0.00,
  estoque_anterior REAL NOT NULL DEFAULT 0,
  estoque_posterior REAL NOT NULL DEFAULT 0,
  observacao TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_estoque_mov_item ON estoque_movimentacoes(item_id, criado_em DESC);

-- 14. Sessoes de Caixa Diario (Abertura, Conferencia Cega e Fechamento)
CREATE TABLE IF NOT EXISTS caixa_sessoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operador_id INTEGER REFERENCES operadores(id),
  status TEXT NOT NULL DEFAULT 'ABERTO' CHECK (status IN ('ABERTO', 'FECHADO')),
  saldo_inicial_especie REAL NOT NULL DEFAULT 0.00,
  entradas_especie REAL NOT NULL DEFAULT 0.00,
  saidas_especie REAL NOT NULL DEFAULT 0.00,
  entradas_pix REAL NOT NULL DEFAULT 0.00,
  entradas_cartao_bruto REAL NOT NULL DEFAULT 0.00,
  entradas_cartao_liquido REAL NOT NULL DEFAULT 0.00,
  contagem_cega_especie REAL,
  conferencia_pix_ok INTEGER NOT NULL DEFAULT 0 CHECK (conferencia_pix_ok IN (0, 1)),
  conferencia_cartao_ok INTEGER NOT NULL DEFAULT 0 CHECK (conferencia_cartao_ok IN (0, 1)),
  quebra_sobra_valor REAL NOT NULL DEFAULT 0.00,
  pessoas_atendidas_pa INTEGER NOT NULL DEFAULT 0,
  quantidade_servicos_qnt INTEGER NOT NULL DEFAULT 0,
  observacoes TEXT,
  aberto_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  fechado_em TEXT
);

-- 15. Livro-Razao Financeiro Imutavel (caixa_ledger)
CREATE TABLE IF NOT EXISTS caixa_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  caixa_sessao_id INTEGER REFERENCES caixa_sessoes(id),
  os_id INTEGER REFERENCES ordens_servico(id),
  operador_id INTEGER REFERENCES operadores(id),
  ledger_origem_estorno_id INTEGER REFERENCES caixa_ledger(id),
  tipo_movimento TEXT NOT NULL CHECK (tipo_movimento IN (
    'ENTRADA_OS', 'VENDA_PDV', 'SANGRIA', 'SUPRIMENTO',
    'DESPESA_FIXA', 'COMISSAO_PARCEIRO', 'ESTORNO'
  )),
  categoria_dre TEXT NOT NULL,
  dominio TEXT NOT NULL DEFAULT 'GERAL' CHECK (dominio IN ('OPTICA', 'CUTELARIA', 'GERAL')),
  meio_pagamento TEXT NOT NULL CHECK (meio_pagamento IN (
    'ESPECIE', 'PIX', 'CARTAO_DEBITO', 'CARTAO_CREDITO', 'CORTESIA'
  )),
  valor_bruto REAL NOT NULL,
  parcelas INTEGER NOT NULL DEFAULT 1 CHECK (parcelas BETWEEN 1 AND 12),
  taxa_aplicada REAL NOT NULL DEFAULT 0.00,
  valor_liquido REAL NOT NULL,
  descricao TEXT NOT NULL,
  justificativa_estorno TEXT,
  data_competencia TEXT NOT NULL DEFAULT (date('now', 'localtime')),
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_ledger_competencia ON caixa_ledger(data_competencia, dominio, tipo_movimento);
CREATE INDEX IF NOT EXISTS idx_ledger_sessao ON caixa_ledger(caixa_sessao_id);
CREATE INDEX IF NOT EXISTS idx_ledger_os_id ON caixa_ledger(os_id);

CREATE TRIGGER IF NOT EXISTS trg_ledger_block_update
BEFORE UPDATE ON caixa_ledger
BEGIN
  SELECT RAISE(ABORT, 'VIOLACAO_LEDGER_IMUTAVEL: UPDATE proibido em caixa_ledger. Utilize lancamento de ESTORNO.');
END;

CREATE TRIGGER IF NOT EXISTS trg_ledger_block_delete
BEFORE DELETE ON caixa_ledger
BEGIN
  SELECT RAISE(ABORT, 'VIOLACAO_LEDGER_IMUTAVEL: DELETE proibido em caixa_ledger. Utilize lancamento de ESTORNO.');
END;

CREATE TRIGGER IF NOT EXISTS trg_ledger_estorno_check
BEFORE INSERT ON caixa_ledger
WHEN NEW.tipo_movimento = 'ESTORNO'
  AND (NEW.justificativa_estorno IS NULL OR length(trim(NEW.justificativa_estorno)) < 3)
BEGIN
  SELECT RAISE(ABORT, 'ESTORNO_SEM_JUSTIFICATIVA: Informe justificativa valida para estorno.');
END;

-- 16. Contas a Pagar & Agenda de Despesas (Controladoria)
CREATE TABLE IF NOT EXISTS contas_pagar (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  descricao TEXT NOT NULL,
  categoria TEXT NOT NULL DEFAULT 'DESPESA_FIXA',
  valor REAL NOT NULL CHECK (valor > 0),
  data_vencimento TEXT NOT NULL,
  recorrente_mensal INTEGER NOT NULL DEFAULT 0 CHECK (recorrente_mensal IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (status IN ('PENDENTE', 'PAGO', 'CANCELADO')),
  pago_em TEXT,
  ledger_id INTEGER REFERENCES caixa_ledger(id),
  observacao TEXT NOT NULL DEFAULT '',
  operador_id INTEGER REFERENCES operadores(id),
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_contas_pagar_venc ON contas_pagar(status, data_vencimento, ativo);

-- 17. Historico Consolidado Legado (Importacao Multi-Anual BI)
CREATE TABLE IF NOT EXISTS historico_consolidado_legado (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo_periodo TEXT UNIQUE,
  ano INTEGER NOT NULL,
  mes INTEGER NOT NULL CHECK (mes BETWEEN 1 AND 12),
  dominio TEXT NOT NULL DEFAULT 'OPTICA' CHECK (dominio IN ('OPTICA', 'CUTELARIA', 'GERAL')),
  fonte_arquivo TEXT NOT NULL,
  receita_bruta REAL NOT NULL DEFAULT 0.00,
  receita_liquida REAL NOT NULL DEFAULT 0.00,
  despesas_totais REAL NOT NULL DEFAULT 0.00,
  lucro_operacional REAL NOT NULL DEFAULT 0.00,
  pessoas_atendidas_pa INTEGER NOT NULL DEFAULT 0,
  quantidade_servicos_qnt INTEGER NOT NULL DEFAULT 0,
  ticket_medio REAL NOT NULL DEFAULT 0.00,
  breakdown_servicos_json TEXT NOT NULL DEFAULT '{}',
  importado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_legado_ano_mes ON historico_consolidado_legado(ano, mes, dominio, ativo);

-- 18. Templates e 19. Fila Anti-Ban WhatsApp
CREATE TABLE IF NOT EXISTS whatsapp_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT NOT NULL UNIQUE,
  titulo TEXT NOT NULL,
  dominio TEXT NOT NULL DEFAULT 'AMBOS' CHECK (dominio IN ('OPTICA', 'CUTELARIA', 'AMBOS')),
  gatilho TEXT NOT NULL,
  variacoes_texto_json TEXT NOT NULL DEFAULT '[]',
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS whatsapp_fila_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER REFERENCES clientes(id),
  os_id INTEGER REFERENCES ordens_servico(id),
  template_id INTEGER REFERENCES whatsapp_templates(id),
  telefone_destino TEXT NOT NULL,
  mensagem_renderizada TEXT NOT NULL,
  status_envio TEXT NOT NULL DEFAULT 'FILA' CHECK (status_envio IN ('FILA', 'ENVIADO', 'FALHA', 'CANCELADO', 'LINK_MANUAL', 'IGNORADO_FIXO')),
  prioridade INTEGER NOT NULL DEFAULT 5,
  hash_fnv1a TEXT,
  delay_antiban_ms INTEGER NOT NULL DEFAULT 0,
  agendado_para TEXT,
  enviado_em TEXT,
  erro_detalhe TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_wpp_fila_status ON whatsapp_fila_logs(status_envio, agendado_para);

-- 20. Protocolo NPS Protetivo (Promotor -> Google | Detrator -> Contencao)
CREATE TABLE IF NOT EXISTS nps_respostas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  os_id INTEGER REFERENCES ordens_servico(id),
  cliente_id INTEGER REFERENCES clientes(id),
  nota INTEGER NOT NULL CHECK (nota IN (1, 2, 3)),
  classificacao TEXT NOT NULL CHECK (classificacao IN ('PROMOTOR', 'NEUTRO', 'DETRATOR')),
  comentario TEXT NOT NULL DEFAULT '',
  alerta_resolvido INTEGER NOT NULL DEFAULT 0 CHECK (alerta_resolvido IN (0, 1)),
  resolvido_por_id INTEGER REFERENCES operadores(id),
  resolvido_em TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_nps_contencao ON nps_respostas(classificacao, alerta_resolvido);

-- 21. Caixa-Preta / Logs de Diagnostico do Sistema
CREATE TABLE IF NOT EXISTS sistema_diagnosticos_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  origem TEXT NOT NULL DEFAULT 'BACKEND',
  nivel TEXT NOT NULL DEFAULT 'INFO' CHECK (nivel IN ('INFO', 'WARN', 'ERROR', 'FATAL')),
  modulo TEXT NOT NULL DEFAULT 'SISTEMA',
  codigo_erro TEXT NOT NULL DEFAULT '',
  mensagem TEXT NOT NULL,
  stack_trace TEXT NOT NULL DEFAULT '',
  contexto_json TEXT NOT NULL DEFAULT '{}',
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_diag_nivel_data ON sistema_diagnosticos_logs(nivel, criado_em DESC);

-- ============================================================================
-- TRIGGERS POKA-YOKE: PROIBICAO DE DELETE FISICO EM REGISTROS OPERACIONAIS
-- ============================================================================
CREATE TRIGGER IF NOT EXISTS trg_clientes_no_physical_delete
BEFORE DELETE ON clientes
BEGIN
  SELECT RAISE(ABORT, 'SOFT_DELETE_OBRIGATORIO: Utilize UPDATE ativo = 0 em clientes.');
END;

CREATE TRIGGER IF NOT EXISTS trg_catalogo_no_physical_delete
BEFORE DELETE ON catalogo_itens
BEGIN SELECT RAISE(ABORT, 'SOFT_DELETE_OBRIGATORIO: Utilize UPDATE ativo = 0 em catalogo_itens.'); END;

CREATE TRIGGER IF NOT EXISTS trg_os_no_physical_delete
BEFORE DELETE ON ordens_servico
BEGIN SELECT RAISE(ABORT, 'SOFT_DELETE_OBRIGATORIO: Utilize UPDATE ativo = 0 ou status = CANCELADA em ordens_servico.'); END;

CREATE TRIGGER IF NOT EXISTS trg_caixa_sessoes_no_physical_delete
BEFORE DELETE ON caixa_sessoes
BEGIN SELECT RAISE(ABORT, 'SOFT_DELETE_OBRIGATORIO: Sessoes de caixa nao podem ser excluidas.'); END;

CREATE TRIGGER IF NOT EXISTS trg_estoque_mov_no_physical_delete
BEFORE DELETE ON estoque_movimentacoes
BEGIN SELECT RAISE(ABORT, 'SOFT_DELETE_OBRIGATORIO: Movimentacoes de estoque sao imutaveis.'); END;

CREATE TRIGGER IF NOT EXISTS trg_operadores_no_physical_delete
BEFORE DELETE ON operadores
BEGIN SELECT RAISE(ABORT, 'SOFT_DELETE_OBRIGATORIO: Utilize UPDATE ativo = 0 em operadores.'); END;

CREATE TRIGGER IF NOT EXISTS trg_contas_pagar_no_physical_delete
BEFORE DELETE ON contas_pagar
BEGIN SELECT RAISE(ABORT, 'SOFT_DELETE_OBRIGATORIO: Utilize UPDATE ativo = 0 em contas_pagar.'); END;

-- INDICES COMPLEMENTARES DE PERFORMANCE E TRAVA DE CAIXA UNICO (v1.1.0)
CREATE INDEX IF NOT EXISTS idx_os_fotos_os_ativo ON os_fotos(os_id, ativo);
CREATE UNIQUE INDEX IF NOT EXISTS idx_caixa_sessao_unica_aberta ON caixa_sessoes(status) WHERE status = 'ABERTO';
CREATE INDEX IF NOT EXISTS idx_ledger_origem_estorno ON caixa_ledger(ledger_origem_estorno_id);
CREATE INDEX IF NOT EXISTS idx_estoque_mov_os_tipo ON estoque_movimentacoes(os_id, tipo_movimento);
CREATE INDEX IF NOT EXISTS idx_estoque_mov_tipo_data ON estoque_movimentacoes(tipo_movimento, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_os_pendencias_pdv ON ordens_servico(ativo, eh_orcamento, status, saldo_devedor);
CREATE INDEX IF NOT EXISTS idx_wpp_fila_os ON whatsapp_fila_logs(os_id, ativo);
CREATE INDEX IF NOT EXISTS idx_wpp_fila_cliente ON whatsapp_fila_logs(cliente_id, ativo, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_bom_insumo ON ficha_tecnica_bom(insumo_id, ativo);

-- 22. Fotos do Catalogo (WebP em data/media/catalogo/)
CREATE TABLE IF NOT EXISTS catalogo_fotos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL REFERENCES catalogo_itens(id),
  caminho_arquivo TEXT NOT NULL, tamanho_bytes INTEGER NOT NULL DEFAULT 0,
  eh_ativa INTEGER NOT NULL DEFAULT 0 CHECK (eh_ativa IN (0, 1)),
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1))
);
CREATE INDEX IF NOT EXISTS idx_catalogo_fotos_item ON catalogo_fotos(item_id, ativo, eh_ativa);

-- 23. Snapshots de Indicadores (Ciclo 3)
CREATE TABLE IF NOT EXISTS indicadores_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  periodo_tipo TEXT NOT NULL CHECK (periodo_tipo IN ('week', 'fortnight', 'month', 'year')),
  periodo_ref TEXT NOT NULL, dominio TEXT NOT NULL DEFAULT 'TODOS',
  metricas_json TEXT NOT NULL DEFAULT '{}',
  calculado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  UNIQUE(periodo_tipo, periodo_ref, dominio)
);

-- 24. Insights Gerados (Ciclo 3)
CREATE TABLE IF NOT EXISTS insights_gerados (
  id INTEGER PRIMARY KEY AUTOINCREMENT, codigo_regra TEXT NOT NULL,
  severidade TEXT NOT NULL DEFAULT 'info' CHECK (severidade IN ('info', 'atencao', 'oportunidade')),
  modulo_alvo TEXT NOT NULL DEFAULT 'GERAL', periodo_ref TEXT NOT NULL, dominio TEXT NOT NULL DEFAULT 'TODOS',
  titulo TEXT NOT NULL, resumo TEXT NOT NULL, evidencia_json TEXT NOT NULL DEFAULT '{}',
  acao_sugerida TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'lido', 'dispensado')),
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  UNIQUE(codigo_regra, periodo_ref, dominio)
);
CREATE INDEX IF NOT EXISTS idx_insights_status_modulo ON insights_gerados(status, modulo_alvo, periodo_ref DESC);

-- 25. Historico e Cache de Conversas com IA (Ciclo 3)
CREATE TABLE IF NOT EXISTS ia_conversas (
  id INTEGER PRIMARY KEY AUTOINCREMENT, contexto_modulo TEXT NOT NULL DEFAULT 'GERAL',
  pergunta TEXT NOT NULL, resposta TEXT NOT NULL, context_hash TEXT NOT NULL DEFAULT '',
  provedor TEXT NOT NULL DEFAULT '', modelo TEXT NOT NULL DEFAULT '', operador_id INTEGER,
  criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);
CREATE INDEX IF NOT EXISTS idx_ia_conversas_hash ON ia_conversas(context_hash, criado_em DESC);
