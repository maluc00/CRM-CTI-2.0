-- ============================================================================
-- CTI PRO CRM - DADOS INICIAIS IDEMPOTENTES (SEED OFICIAL)
-- Zero emojis | Zero senhas em texto plano | Padrao OPTICAL_ONLY limpo
-- ============================================================================

-- 1. Configuracoes Globais Padrao & White-Label
INSERT OR IGNORE INTO configuracoes (chave, valor, descricao) VALUES
  ('operation_mode', 'OPTICAL_ONLY', 'Modo da oficina: OPTICAL_ONLY, CUTLERY_ONLY ou HYBRID'),
  ('partners_mode_enabled', '0', 'Modo parceiros e comissoes: 0 (Solo) ou 1 (Ativo)'),
  ('brand_name', 'CTI Pro Oficina', 'Nome exibido na barra lateral e documentos'),
  ('brand_slogan', 'Oficina de Precisão Óptica', 'Subtitulo institucional White-Label'),
  ('brand_icon_svg', '', 'Icone SVG vetorial da marca (vazio = automatico conforme modo)'),
  ('theme_mode', 'warm-atelier', 'Superficie visual: warm-atelier ou titanium-dark'),
  ('focus_mode', '0', 'Modo foco universal F8: 0 (Desligado) ou 1 (Ativo)'),
  ('accent_color', '#0F766E', 'Cor de destaque hexadecimal White-Label'),
  ('pix_key', '', 'Chave PIX padrao da oficina para recebimentos'),
  ('server_port', '3000', 'Porta HTTP do servidor local'),
  ('lan_enabled', '1', 'Expor servidor na rede local Wi-Fi: 1 (Ativo) ou 0 (Somente localhost)'),
  ('lan_preferred_ip', '', 'Interface/IP LAN preferencial selecionado pelo usuario'),
  ('lan_pin_enabled', '1', 'Exigir PIN de rede para acesso via LAN mobile'),
  ('regra_72h_ativa', '1', 'Manter OS entregue visivel na bancada por 72h'),
  ('printer_config_json', '{"paper_width":"80mm","driver":"BROWSER","tcp_host":"","tcp_port":9100,"usb_printer_name":"","auto_cut":true,"auto_print_os":false}', 'Configuracao adaptativa da impressora termica'),
  ('ia_local_config_json', '{"enabled":false,"provider":"ollama","endpoint":"http://localhost:11434","model":""}', 'Plug-in opcional de IA local (Ollama / LM Studio)'),
  ('card_fees_json', '{"debito_pct":1.49,"credito_1x_pct":3.19,"credito_parcelado_pct":4.89}', 'Taxas de cartao por modalidade'),
  ('fixed_costs_json', '{"aluguel":1800.00,"energia":320.00,"internet":120.00,"pro_labore":3500.00}', 'Custos fixos mensais de referencia'),
  ('monthly_goals_json', '{"faturamento_meta":18000.00,"os_meta":180,"ticket_medio_meta":100.00}', 'Metas mensais do painel BI'),
  ('switches_json', '{"hud_f9_visible":true,"compact_tables":false,"sound_feedback":false,"floating_pill":true,"chart_animations":true,"express_change_keys":true}', 'Preferencias operacionais da interface e Central F9'),
  ('scoring_rules_json', '{"ltv_vip_min":350.00,"frequencia_vip_os":4,"dias_tolerancia_retirada":10,"penalidade_atraso_pontos":1,"penalidade_inadimplencia_pontos":2}', 'Regras do motor automatico de scoring de clientes'),
  ('schema_version', '1.0.0', 'Versao atual do esquema SQLite');

-- 2. Parceiros Tecnicos (Operador Padrao Solo + Especialista Opcional)
INSERT INTO parceiros_tecnicos (nome, documento, telefone, eh_operador_padrao, regra_comissao_json, ativo)
SELECT 'Bancada Principal (Titular)', '', '', 1, '{"optica_pct":0,"cutelaria_pct":0}', 1
WHERE NOT EXISTS (SELECT 1 FROM parceiros_tecnicos WHERE eh_operador_padrao = 1);

INSERT INTO parceiros_tecnicos (nome, documento, telefone, eh_operador_padrao, regra_comissao_json, ativo)
SELECT 'Técnico Parceiro Associado', '', '', 0, '{"optica_pct":30,"cutelaria_pct":35}', 1
WHERE NOT EXISTS (SELECT 1 FROM parceiros_tecnicos WHERE nome IN ('Tecnico Parceiro Associado', 'Técnico Parceiro Associado'));

-- 3. Catalogo Padrao Sugerido: Servicos Opticos (Tabela Oficial)
INSERT OR IGNORE INTO catalogo_itens
  (codigo_sku, tipo, dominio, nome_tecnico, abreviacao_balcao, preco_venda, custo_medio_ponderado, estoque_atual, estoque_minimo, unidade, garantia_dias, sla_padrao_minutos, frequencia_uso)
VALUES
  ('OPT-SRV-MOLA', 'SERVICO', 'OPTICA', 'Substituição e Alinhamento de Mola Flex', 'Mola', ROUND(50.00, 2), ROUND(4.50, 2), 0, 0, 'UN', 90, 40, 95),
  ('OPT-SRV-PLAQUETAS', 'SERVICO', 'OPTICA', 'Troca de Par de Plaquetas Anatômicas', 'Plaquetas', ROUND(15.00, 2), ROUND(1.80, 2), 0, 0, 'PAR', 90, 15, 140),
  ('OPT-SRV-PLAQUETAS-RB', 'SERVICO', 'OPTICA', 'Troca de Par de Plaquetas Ray-Ban', 'Plaquetas Ray-Ban', ROUND(50.00, 2), ROUND(4.00, 2), 0, 0, 'PAR', 90, 20, 92),
  ('OPT-SRV-CHARNEIRA', 'SERVICO', 'OPTICA', 'Reconstrução e Fixação de Charneira', 'Charneira', ROUND(50.00, 2), ROUND(5.50, 2), 0, 0, 'UN', 90, 60, 84),
  ('OPT-SRV-PARAFUSO', 'SERVICO', 'OPTICA', 'Extração e Reposição de Micro-Parafuso', 'Parafuso', ROUND(10.00, 2), ROUND(0.45, 2), 0, 0, 'UN', 30, 10, 145),
  ('OPT-SRV-AJUSTE', 'SERVICO', 'OPTICA', 'Ajuste Geométrico e Desempeno de Armação', 'Ajuste', ROUND(25.00, 2), ROUND(0.50, 2), 0, 0, 'UN', 30, 15, 130),
  ('OPT-SRV-CRIATIVOS', 'SERVICO', 'OPTICA', 'Serviços Criativos e Adaptações Especiais', 'Serviços Criativos', ROUND(60.00, 2), ROUND(4.00, 2), 0, 0, 'UN', 90, 60, 68),
  ('OPT-SRV-LIMPEZA', 'SERVICO', 'OPTICA', 'Limpeza Ultrassônica e Higienização Geral', 'Limpeza Geral', ROUND(40.00, 2), ROUND(1.50, 2), 0, 0, 'UN', 30, 20, 86),
  ('OPT-SRV-HASTE', 'SERVICO', 'OPTICA', 'Troca ou Recuperação de Hastes', 'Hastes', ROUND(100.00, 2), ROUND(12.00, 2), 0, 0, 'UN', 90, 60, 88),
  ('OPT-SRV-HASTES-RB', 'SERVICO', 'OPTICA', 'Troca ou Recuperação de Hastes Ray-Ban', 'Hastes Ray-Ban', ROUND(110.00, 2), ROUND(16.00, 2), 0, 0, 'UN', 90, 60, 74),
  ('OPT-SRV-PONTEIRAS', 'SERVICO', 'OPTICA', 'Substituição de Par de Ponteiras', 'Ponteiras', ROUND(45.00, 2), ROUND(3.80, 2), 0, 0, 'PAR', 90, 20, 76),
  ('OPT-SRV-SOLDA-ACETATO', 'SERVICO', 'OPTICA', 'Solda e Restauração em Acetato', 'Solda Acetato', ROUND(60.00, 2), ROUND(3.50, 2), 0, 0, 'UN', 90, 60, 90),
  ('OPT-SRV-SOLDA', 'SERVICO', 'OPTICA', 'Solda Metálica de Precisão (Prata/Estanho)', 'Solda Metal', ROUND(60.00, 2), ROUND(3.20, 2), 0, 0, 'UN', 90, 50, 110),
  ('OPT-SRV-SOLDA-PECA', 'SERVICO', 'OPTICA', 'Solda com Reposição de Peça', 'Solda com Peça', ROUND(60.00, 2), ROUND(5.50, 2), 0, 0, 'UN', 90, 60, 82),
  ('OPT-SRV-RESTAURACAO', 'SERVICO', 'OPTICA', 'Restauração Completa de Armação', 'Restauração', ROUND(350.00, 2), ROUND(45.00, 2), 0, 0, 'UN', 180, 1440, 34),
  ('OPT-SRV-BANHO-OURO', 'SERVICO', 'OPTICA', 'Banho Eletrolítico de Ouro e Polimento', 'Banho de Ouro', ROUND(200.00, 2), ROUND(38.00, 2), 0, 0, 'UN', 180, 1440, 28),
  ('OPT-SRV-SOLDA-TI', 'SERVICO', 'OPTICA', 'Solda Laser / Micro-Solda em Titânio', 'Solda Titânio', ROUND(120.00, 2), ROUND(14.00, 2), 0, 0, 'UN', 90, 90, 52),
  ('OPT-SRV-ADAPTACAO', 'SERVICO', 'OPTICA', 'Adaptação Técnica de Lentes em Armação', 'Adaptação', ROUND(75.00, 2), ROUND(2.00, 2), 0, 0, 'UN', 90, 60, 64);

-- 4. Catalogo Opcional: Servicos de Cutelaria e Afiacao (oculto enquanto OPTICAL_ONLY)
INSERT OR IGNORE INTO catalogo_itens
  (codigo_sku, tipo, dominio, nome_tecnico, abreviacao_balcao, preco_venda, custo_medio_ponderado, estoque_atual, estoque_minimo, unidade, garantia_dias, sla_padrao_minutos, frequencia_uso)
VALUES
  ('CUT-SRV-ALICATE', 'SERVICO', 'CUTELARIA', 'Afiação de Alicate Mundial', 'Afiação Mundial', ROUND(15.00, 2), ROUND(0.80, 2), 0, 0, 'UN', 30, 20, 150),
  ('CUT-SRV-STALEKS', 'SERVICO', 'CUTELARIA', 'Afiação de Alicate Staleks', 'Afiação Staleks', ROUND(45.00, 2), ROUND(1.50, 2), 0, 0, 'UN', 30, 30, 96),
  ('CUT-SRV-OUTROS', 'SERVICO', 'CUTELARIA', 'Afiação de Alicate (Outros Modelos)', 'Afiação Outros', ROUND(15.00, 2), ROUND(0.80, 2), 0, 0, 'UN', 30, 20, 88),
  ('CUT-SRV-TESOURA', 'SERVICO', 'CUTELARIA', 'Afiação de Tesoura Profissional Fio Laser/Navalha', 'Afiação Tesoura', ROUND(38.00, 2), ROUND(1.20, 2), 0, 0, 'UN', 30, 35, 72),
  ('CUT-SRV-FACA', 'SERVICO', 'CUTELARIA', 'Afiação em Pedra D''Água Faca Chef / Cutelaria', 'Afiação Faca', ROUND(28.00, 2), ROUND(1.00, 2), 0, 0, 'UN', 30, 30, 65),
  ('CUT-SRV-LAMINA', 'SERVICO', 'CUTELARIA', 'Retífica de Lâmina de Máquina de Cortar Cabelo', 'Lâmina Máquina', ROUND(42.00, 2), ROUND(1.50, 2), 0, 0, 'UN', 30, 40, 48),
  ('CUT-SRV-MOLA-EIXO', 'SERVICO', 'CUTELARIA', 'Troca de Mola e Ajuste de Eixo de Alicate', 'Mola/Eixo Alicate', ROUND(14.00, 2), ROUND(1.40, 2), 0, 0, 'UN', 60, 15, 82);

-- 5. Produtos de Revenda Balcao (PDV)
INSERT OR IGNORE INTO catalogo_itens
  (codigo_sku, tipo, dominio, nome_tecnico, abreviacao_balcao, preco_venda, custo_medio_ponderado, estoque_atual, estoque_minimo, unidade, garantia_dias, sla_padrao_minutos, frequencia_uso)
VALUES
  ('OPT-PRD-SPRAY', 'PRODUTO', 'OPTICA', 'Spray Limpa-Lentes Antiestático 30ml', 'Spray Limpa-Lentes', ROUND(22.00, 2), ROUND(6.50, 2), 24, 6, 'UN', 30, 5, 58),
  ('OPT-PRD-ESTOJO', 'PRODUTO', 'OPTICA', 'Estojo Rígido Forrado com Flanela', 'Estojo Rígido', ROUND(35.00, 2), ROUND(11.00, 2), 18, 5, 'UN', 90, 5, 44),
  ('OPT-PRD-CORDAO', 'PRODUTO', 'OPTICA', 'Cordão Retentor Esportivo em Silicone', 'Cordão Silicone', ROUND(18.00, 2), ROUND(4.20, 2), 20, 5, 'UN', 30, 5, 31),
  ('CUT-PRD-OLEO', 'PRODUTO', 'CUTELARIA', 'Óleo Mineral Protetivo para Aço Inox e Carbono', 'Óleo Protetivo', ROUND(24.00, 2), ROUND(7.10, 2), 15, 4, 'UN', 30, 5, 29);

-- 6. Insumos de Almoxarifado (BOM)
INSERT OR IGNORE INTO catalogo_itens
  (codigo_sku, tipo, dominio, nome_tecnico, abreviacao_balcao, preco_venda, custo_medio_ponderado, estoque_atual, estoque_minimo, unidade, garantia_dias, sla_padrao_minutos, frequencia_uso)
VALUES
  ('INS-OPT-PLAQUETA', 'INSUMO', 'OPTICA', 'Par de Plaquetas Silicone Encaixe/Parafuso', 'Insumo Plaqueta', ROUND(0.00, 2), ROUND(1.80, 2), 120, 25, 'PAR', 0, 0, 100),
  ('INS-OPT-PARAFUSO', 'INSUMO', 'OPTICA', 'Micro-Parafuso Inox 1.4mm', 'Insumo Parafuso', ROUND(0.00, 2), ROUND(0.45, 2), 300, 50, 'UN', 0, 0, 115),
  ('INS-OPT-MOLA', 'INSUMO', 'OPTICA', 'Mola Flex Universal para Charneira', 'Insumo Mola', ROUND(0.00, 2), ROUND(4.50, 2), 45, 10, 'UN', 0, 0, 70),
  ('INS-OPT-PONTEIRA', 'INSUMO', 'OPTICA', 'Par de Ponteiras em Acetato Termomoldável', 'Insumo Ponteira', ROUND(0.00, 2), ROUND(3.80, 2), 40, 10, 'PAR', 0, 0, 62),
  ('INS-OPT-FLUXO', 'INSUMO', 'OPTICA', 'Vareta Solda Prata e Fluxo Técnico', 'Insumo Solda', ROUND(0.00, 2), ROUND(3.20, 2), 60, 12, 'UN', 0, 0, 80),
  ('INS-CUT-MOLA', 'INSUMO', 'CUTELARIA', 'Mola Espiral Inox para Alicate de Cutícula', 'Insumo Mola Alicate', ROUND(0.00, 2), ROUND(1.40, 2), 80, 20, 'UN', 0, 0, 60),
  ('INS-GER-LIXA', 'INSUMO', 'AMBOS', 'Disco de Polimento e Pasta Abrasiva Fina', 'Insumo Polimento', ROUND(0.00, 2), ROUND(0.90, 2), 90, 15, 'UN', 0, 0, 55);

-- 7. Ficha Tecnica BOM (Baixa automatica de insumos por servico)
INSERT OR IGNORE INTO ficha_tecnica_bom (servico_id, insumo_id, quantidade_consumida)
SELECT s.id, i.id, 1
FROM catalogo_itens s, catalogo_itens i
WHERE (s.codigo_sku IN ('OPT-SRV-PLAQUETAS', 'OPT-SRV-PLAQUETAS-RB') AND i.codigo_sku = 'INS-OPT-PLAQUETA')
   OR (s.codigo_sku = 'OPT-SRV-PARAFUSO' AND i.codigo_sku = 'INS-OPT-PARAFUSO')
   OR (s.codigo_sku = 'OPT-SRV-MOLA' AND i.codigo_sku = 'INS-OPT-MOLA')
   OR (s.codigo_sku = 'OPT-SRV-PONTEIRAS' AND i.codigo_sku = 'INS-OPT-PONTEIRA')
   OR (s.codigo_sku IN ('OPT-SRV-SOLDA', 'OPT-SRV-SOLDA-PECA') AND i.codigo_sku = 'INS-OPT-FLUXO')
   OR (s.codigo_sku = 'CUT-SRV-MOLA-EIXO' AND i.codigo_sku = 'INS-CUT-MOLA');

-- 8. Combos Promocionais
INSERT OR IGNORE INTO combos (codigo_combo, nome, abreviacao, dominio, preco_combo, economia_gerada)
VALUES
  ('CMB-OPT-REV', 'Revisão Óptica Completa (Ajuste + Plaquetas + Spray)', 'Revisão Óptica', 'OPTICA', ROUND(55.00, 2), ROUND(7.00, 2)),
  ('CMB-CUT-LOTE5', 'Pacote Salão 5 Afiações de Alicate + Óleo Protetivo', 'Pacote 5 Alicates', 'CUTELARIA', ROUND(89.00, 2), ROUND(10.00, 2));

INSERT OR IGNORE INTO combos_itens (combo_id, item_id, quantidade)
SELECT c.id, i.id, 1
FROM combos c, catalogo_itens i
WHERE c.codigo_combo = 'CMB-OPT-REV'
  AND i.codigo_sku IN ('OPT-SRV-AJUSTE', 'OPT-SRV-PLAQUETAS', 'OPT-PRD-SPRAY');

INSERT OR IGNORE INTO combos_itens (combo_id, item_id, quantidade)
SELECT c.id, i.id, CASE WHEN i.codigo_sku = 'CUT-SRV-ALICATE' THEN 5 ELSE 1 END
FROM combos c, catalogo_itens i
WHERE c.codigo_combo = 'CMB-CUT-LOTE5'
  AND i.codigo_sku IN ('CUT-SRV-ALICATE', 'CUT-PRD-OLEO');

-- 9. Memoria de Atributos (Spotlight Auto-Aprendizado)
INSERT OR IGNORE INTO memoria_atributos (categoria, dominio, valor, frequencia_uso) VALUES
  ('MATERIAL', 'OPTICA', 'Titânio', 95),
  ('MATERIAL', 'OPTICA', 'Acetato', 120),
  ('MATERIAL', 'OPTICA', 'Zilo', 65),
  ('MATERIAL', 'OPTICA', 'Monel', 55),
  ('MATERIAL', 'OPTICA', 'Ouro', 25),
  ('MATERIAL', 'OPTICA', 'TR-90', 88),
  ('MATERIAL', 'OPTICA', 'Metal', 92),
  ('MATERIAL', 'OPTICA', 'Grilamid', 60),
  ('MATERIAL', 'OPTICA', 'Alumínio', 48),
  ('MATERIAL', 'OPTICA', 'Injetado', 54),
  ('MATERIAL', 'CUTELARIA', 'Aço Inox', 140),
  ('MATERIAL', 'CUTELARIA', 'Aço Carbono', 75),
  ('MATERIAL', 'CUTELARIA', 'Titânio', 40),
  ('LOCAL_AVARIA', 'OPTICA', 'Ponte', 80),
  ('LOCAL_AVARIA', 'OPTICA', 'Charneira D/E', 105),
  ('LOCAL_AVARIA', 'OPTICA', 'Charneira Direita', 102),
  ('LOCAL_AVARIA', 'OPTICA', 'Charneira Esquerda', 101),
  ('LOCAL_AVARIA', 'OPTICA', 'Aro Direito', 84),
  ('LOCAL_AVARIA', 'OPTICA', 'Aro Esquerdo', 83),
  ('LOCAL_AVARIA', 'OPTICA', 'Haste Direita', 97),
  ('LOCAL_AVARIA', 'OPTICA', 'Haste Esquerda', 96),
  ('LOCAL_AVARIA', 'OPTICA', 'Plaqueta D', 108),
  ('LOCAL_AVARIA', 'OPTICA', 'Plaqueta E', 107),
  ('LOCAL_AVARIA', 'CUTELARIA', 'Ponta Caída/Curta', 132),
  ('LOCAL_AVARIA', 'CUTELARIA', 'Mola Quebrada', 90),
  ('LOCAL_AVARIA', 'CUTELARIA', 'Folga no Eixo', 88),
  ('LOCAL_AVARIA', 'CUTELARIA', 'Oxidação', 62),
  ('LOCAL_AVARIA', 'CUTELARIA', 'Dente Quebrado', 55),
  ('LOCAL_AVARIA', 'CUTELARIA', 'Ponta', 130),
  ('LOCAL_AVARIA', 'CUTELARIA', 'Mola', 85),
  ('LOCAL_AVARIA', 'CUTELARIA', 'Lâmina', 118),
  ('LOCAL_AVARIA', 'CUTELARIA', 'Parafuso/Eixo', 74),
  ('ESTADO_LENTE', 'OPTICA', 'Microtrincas/Bisel', 60),
  ('ESTADO_LENTE', 'OPTICA', 'Riscos Ópticos', 95),
  ('ESTADO_LENTE', 'OPTICA', 'Antirreflexo Craquelado', 70),
  ('ESTADO_LENTE', 'OPTICA', 'Trinca Furação/Rimless', 48),
  ('ESTADO_LENTE', 'OPTICA', 'Película Descolando', 42),
  ('ESTADO_LENTE', 'OPTICA', 'Lente Ressecada', 39),
  ('ESTADO_LENTE', 'OPTICA', 'Ciente Desmonte', 110);

-- 10. Templates WhatsApp (Sem Emojis, Linguagem Tecnica e Direta)
INSERT OR IGNORE INTO whatsapp_templates (codigo, titulo, dominio, gatilho, variacoes_texto_json) VALUES
  ('OS_ABERTA', 'Confirmação de Entrada de OS', 'AMBOS', 'AO_CRIAR_OS',
   '["Olá {cliente}, sua ordem de serviço {codigo_os} foi registrada na {marca}. Previsão de entrega: {prazo}.","Confirmamos o recebimento na {marca}. Protocolo {codigo_os} em fila técnica. Previsão: {prazo}."]'),
  ('OS_PRONTA', 'Aviso de Serviço Concluído', 'AMBOS', 'AO_MARCAR_PRONTO',
   '["Olá {cliente}, o serviço da OS {codigo_os} está concluído e pronto para retirada na {marca}. Saldo: {saldo}.","Sua peça referente à OS {codigo_os} foi finalizada na bancada técnica e já pode ser retirada. Valor pendente: {saldo}."]'),
  ('LEMBRETE_RETIRADA', 'Lembrete de Retirada Pendente', 'AMBOS', 'ESQUECIDOS_GAVETA',
   '["Olá {cliente}, lembramos que a OS {codigo_os} encontra-se aguardando retirada na {marca}."]'),
  ('GARANTIA_POS_VENDA', 'Acompanhamento de Garantia 7 Dias', 'AMBOS', 'POS_ENTREGA_DX',
   '["Olá {cliente}, gostaríamos de confirmar se o ajuste realizado na OS {codigo_os} ficou perfeito. Seguimos à disposição na {marca}."]');
