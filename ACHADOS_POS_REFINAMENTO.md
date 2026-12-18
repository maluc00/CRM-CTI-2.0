# ACHADOS_POS_REFINAMENTO.md - Backlog Tecnico Pos-Refinamento

Documento vivo criado na **Fase 0.5** para registrar incongruencias, oportunidades de otimizacao e refatoracoes nao-urgentes encontradas enquanto auditamos o sistema modulo a modulo (`PLANO_REFINAMENTO_MODULOS.md`). Ao final da Fase 11, revisaremos e executaremos os itens selecionados. Zero emojis.

---

## 1. Otimizacoes & Consolidacoes Executadas (2026-12-17)

- **[Concluido - P1 DRY Frontend] Consolidacao final de formatadores `formatMoney`:** todas as views, modais e graficos SVG delegam formatacao monetaria para `window.CTI_FMT.formatBrl` / `parseMoney`.
- **[Concluido - P2 Startup SQLite] Execucao condicional de `seed.sql` (`src/db/database.js`):** o seed inicial e executado apenas no primeiro boot (antes de `schema_version` existir), reduzindo escritas redundantes na inicializacao.
- **[Concluido - P2 BI Unificacao] Alinhamento canonico em `src/services/bi-analytics-service.js`:** usa `canonicalKey`, `cleanDisplayText` e `preferAccentedLabel` (`text-canonical.js`) para agrupar servicos sem duplicidade com/sem acento.
- **[Concluido - P2 Navegacao Profunda] Deep-link direto entre Cockpit e sub-abas (`#bi`, `#catalogo`, `#bancada`):** atalhos do Cockpit posicionam automaticamente `Ver Raio-X no BI` -> `Servicos & Qualidade`, `Abrir Estoque / BOM` -> `Produtos & Insumos` e `Ver todas` / KPIs -> `Esteira Ativa` / `Historico`.
- **[Concluido - P2 Check-in Hibrido] Recarga de catalogo/atributos ao trocar dominio (`modal-os-checkin.js`):** alternar entre `Optica` e `Cutelaria` recarrega itens, combos, materiais e avarias sem fechar o modal.

---

## 2. Melhorias de Negocio Executadas (2026-12-17)

- **[Concluido - Fase 3 / Check-in] Atalho `10% PIX/Dinheiro` na `Nova OS` (`modal-os-checkin.js`):** chip de 1 clique aplica `10%` de desconto ao lado da opcao de Cortesia.
- **[Concluido - Fase 8 / Seed & Migracao 1.4.0] Padronizacao da tabela oficial sugerida (`data/seed.sql`, `src/db/migrator.js`):** adicionados os servicos e precos sugeridos para Optica (`Mola`, `Plaquetas`, `Plaquetas Ray-Ban`, `Charneira`, `Parafuso`, `Ajuste`, `Servicos Criativos`, `Limpeza Geral`, `Hastes`, `Hastes Ray-Ban`, `Ponteiras`, `Solda Acetato`, `Solda Metal`, `Solda com Peca`, `Restauracao`, `Banho de Ouro`) e Afiacao de Alicates (`Mundial`, `Staleks`, `Outros`), preservando precos customizados em bancos existentes e mantendo dados pessoais/CNPJ livres para configuracao em Ajustes.
