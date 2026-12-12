# DEVLOG.md - Registro de Evolucao (CTI Pro CRM)

Regido pela **Regra 7** de `AGENTS.md` (rotacionar ao atingir 180 linhas; zero emojis).

---

## Fase 0 - Consolidacao Arquitetural e Governanca (2026-12-12)
- Definida a arquitetura definitiva em `PLANO_MESTRE_FINAL.md` unindo a base Node + SQLite + WebSocket da `17-11`, a estetica *Warm Atelier* / *Titanium Dark* / *Modo Foco* e ergonomia da `22-10`, e as solucoes operacionais/hardware da `Oficina 2`.
- Consolidados `AGENTS.md`, `DESIGN.md` e `INSIGHTS.md` com corte definitivo de B2B, IA externa obrigatoria e complexidade excessiva.
- Decisoes fechadas com o operador: HTTP LAN padrao plug-and-play, Backup `.ctibkp` com espelho em pasta local sincronizada (`mirror_dir`, Opcao A) e executor `iniciar.bat`.

---

## Fase 1 - Fundacao, SQLite, Operadores/Auditoria & LAN Segura (2026-12-12)
- **Launcher & Projeto:** criados `package.json`, `.gitignore` e `iniciar.bat` (verificacao de porta, instalacao automatica de dependencias e loop de reinicio seguro).
- **Banco SQLite & Migrator (`src/db/` + `data/`):**
  - `data/schema.sql`: 22 tabelas unificadas (17 do nucleo + `operadores`, `auditoria_acoes`, `contas_pagar`, `nps_respostas`, `sistema_diagnosticos_logs`) com triggers imutaveis em `caixa_ledger` e `auditoria_acoes`, e soft-delete nas tabelas principais.
  - `data/seed.sql`: padrao `operation_mode = 'OPTICAL_ONLY'` e `partners_mode_enabled = '0'`, sem senhas ou PINs em texto plano.
  - `src/db/driver.js`: `better-sqlite3` com fallback para `node:sqlite`, `BEGIN IMMEDIATE` unificado em ambos os drivers e `runWalMaintenance`.
- **Seguranca, Autenticacao & LAN (`src/utils/`, `src/middleware/`, `src/services/`, `src/routes/`):**
  - PBKDF2-SHA256 (100k iteracoes) para senhas de operadores e PINs; sessoes em cookies `HttpOnly; SameSite=Lax` assinados via HMAC-SHA256.
  - Filtro estrito RFC1918 (`createPrivateLanGuard`), PIN de Rede com rate-limit (5 falhas -> 5 min), pareamento por QR Code SVG (`/?pin=XXXX`), elevacao temporaria por PIN de Gestao e revogacao de sessoes em 1 clique.
  - Trava `x-idempotency-key` contra duplo clique e WebSocket `/ws` com heartbeat de 30s (`src/ws/sync-hub.js`).
- **Validacao:** `npm test` (Fase 1), `npm run audit` (`<= 600` linhas e zero emojis) e smoke test HTTP executados na pasta `FInal - 12-12`.

---

## Fase 2 - Design System, Boas-Vindas, Modo Balcao vs. Gestao & 5 Viewports (2026-12-12)
- **CSS Offline-First (`public/css/`):** `design-tokens.css` (Warm Atelier, Titanium Dark, Modo Foco F8/OLED, Double-Bezel, Apple Spring, controles estritos), `shell.css` (5 viewports: Celular, Tablet, Quadrado 1024-1280px, Wide, Ultrawide 1680px/1960px) e `modals-ui.css` (Modais centralizados, Floating Spring Pill, Undo progress, Spotlight).
- **Core JS (`public/js/`):** `icons.js` (SVGs finos, zero emojis), `api.js` (suporte `x-idempotency-key`), `theme-engine.js` (luminancia YIQ), `ui-dialogs.js` (`ModalManager`, `DirtyFormGuard`, `ActionDialog`, `Toast`, `UndoManager` 5s `Ctrl+Z`), `state-sync.js` (`isInteractingWithModalOrForm()` + WebSocket + scanner USB), `spotlight.js` (`Ctrl+K` + combobox auto-aprendizado).
- **Telas (`public/js/views/` + `app.js`):** `auth-screen.js` (LAN PIN, Setup Gestor, Login + escolha Balcao/Gestao), `view-balcao.js` (Atendimento enxuto + previa interativa de Bancada com Undo 5s), `view-gestao.js` + `view-gestao-config.js` (Operadores/Sessoes/Auditoria, Rede LAN + QR, Ajustes/Temas/Impressora, Diagnostico Raio-X ao vivo).
- **Validacao:** `npm test` (Fases 1 e 2) e `npm run audit` (`<= 600` linhas, zero emojis).

---

## Fase 3 - Nucleo de Balcao, Fotos WebP & Impressao Termica Adaptativa (2026-12-12)
- **Backend Balcao (`src/services/`, `src/routes/`):**
  - `clients-service.js` + `clients-routes.js`: normalizacao E.164, deteccao de linha fixa (`is_landline`), busca `unaccent()`, alerta de garantia 90d e prontuario em 2 zonas.
  - `catalog-lookup-service.js`: busca respeitando `OPTICAL_ONLY`/`HYBRID`/`CUTLERY_ONLY`, criacao inline de itens e auto-aprendizado de atributos.
  - `os-bom-service.js`, `os-service.js`, `os-fsm.js`, `os-routes.js`: Check-in Tri-Modal (`Express`/`Completo`/`Lote`), `codigo_os` atomico sob `BEGIN IMMEDIATE`, Trava Flexivel BOM (alerta sem travar), `amendOrder` com re-baixa atomica, Retrabalho/Garantia com `custo_nao_qualidade`, cancelamento com estorno BOM + ledger, e `os-media-service.js` (WebP validada por magic bytes).
  - `printer-service.js` + `winspool-raw.ps1` + `printer-routes.js`: ESC/POS adaptativo (`80mm`/`76mm`/`58mm`/`50x30mm`/`A4`), TCP `9100`, USB Windows Spooler RAW e fallback browser com QR Code e termo de risco em lentes.
- **Frontend Balcao (`public/`):** `modal-os-checkin.js`, `modal-os-detail.js`, `view-clients.js`, `view-balcao.js` (Bancada 3-Modos + Modo Foco Cirurgico + Undo 5s real), `webp-photo.js` (comparador Antes/Depois), `thermal-printer.js`, `balcao-views.css` e `print.css`.
- **Validacao:** `npm test` (Fases 1 a 3) e `npm run audit` (`<= 600` linhas, zero emojis).

---

## Fase 4 - Caixa em 3 Colunas, PDV Popup Rapido, PIX BRCode, Contas a Pagar & Comissoes (2026-12-12)
- **Backend Financeiro & PDV (`src/utils/`, `src/services/`, `src/routes/`):**
  - `src/utils/pix-brcode.js`: gerador EMVCo TLV com CRC16-CCITT (`0x1021`) e QR Code SVG para recebimento instantaneo.
  - `src/services/cash-service.js`: sessoes de caixa, Caminho do Dinheiro em 3 Colunas (`Gaveta Especie`, `PIX App Banco`, `Maquininha Cartao`), conciliacao, Sangria/Suprimento, Estorno imutavel (bloqueando duplicidade e recalculando saldo da OS), Fechamento Cego por 12 cedulas/moedas BRL com trava de justificativa (`409 JUSTIFICATIVA_QUEBRA_OBRIGATORIA`) e Raio-X de turnos.
  - `src/services/pdv-service.js`: busca rapida de pendencias, baixa parcial/total com troco rapido e entrega automatica opcional (`entregar_agora`), e venda avulsa de balcao com baixa de estoque/BOM.
  - `src/services/payables-service.js` & `partners-commission-service.js` + `src/routes/cash-routes.js`: Contas a Pagar com recorrencia mensal + Semaforo de Liquidez 15 dias, e Comissoes (`BRUTO` / `LIQUIDO_BOM`) com bloqueio de pagamento duplo.
- **Frontend UX-First (`public/`):**
  - `spotlight.js` (`Ctrl+K`) + `modal-pdv.js` (`Ctrl+Y` / topbar `PDV`): baixa rapida de pendencia chamavel direto pelo `Ctrl+K` (com busca ao vivo de OS pendentes), method pills, PIX QR ao vivo, troco rapido e venda avulsa.
  - `modal-cash-close.js`, `view-cash.js`, `view-gestao-finance.js` e `finance-views.css`: Caixa em 3 Colunas, Fechamento Cego, Contas a Pagar 15d e Comissoes.
- **Validacao:** `npm test` (Fases 1 a 4) e `npm run audit` (`<= 600` linhas, zero emojis).

---

## Fase 5 - Catalogo/BOM/Kardex, Super BI + Importador CTI2025 -> Historico, WhatsApp & IA Local (2026-12-12)
- **Catalogo, Ficha Tecnica BOM, CMP & Combos (`src/services/catalog-service.js`, `combo-service.js`, `src/routes/catalog-routes.js`):**
  - Cadastro de Servicos/Produtos/Insumos respeitando `operation_mode`, propagacao automatica de CMP na Ficha BOM, ajuste manual auditado e combos com calculo de margem liquida.
- **Importador Universal `CTI2025.xlsx` -> Usuario `historico` (`src/utils/xlsx-lite.js`, `src/services/bi-importer-service.js`):**
  - Parser OOXML XLSX/CSV para qualquer periodo (`start_date`/`end_date` ou arquivo inteiro), higienizacao canonica de servicos, deduplicacao contra dupla contagem (`Planilha2` 2024 + abas mensais 2025), e consolidacao no usuario `historico` (Operador `historico` + Cliente `+5500000000001` com prontuario e LTV sincronizados).
- **Super BI, Forecast, Exportacoes & IA Local (`bi-analytics-service.js`, `bi-forecast-service.js`, `bi-export-service.js`, `local-ai-service.js`, `bi-routes.js`):**
  - DRE com Custo da Nao-Qualidade/Retrabalho, Curva ABC, Break-Even, Mapa de Calor Semanal, Simulador de Reajuste, Battle Mode multi-periodos, Forecast 3 cenarios + ruptura de estoque, exportacao zero-dep PDF/XLSX/CSV e plug-in opcional IA Local (Ollama / LM Studio) com `stripPii`.
- **WhatsApp Anti-Ban, 6 Reguas & NPS Protetivo (`whatsapp-antiban-service.js`, `whatsapp-rulers-service.js`, `whatsapp-routes.js`):**
  - Spintax com hash FNV-1a unico, janela comercial, jitter anti-ban, bloqueio automatico de telefones fixos (`IGNORADO_FIXO`), 6 reguas automaticas e NPS em 3 etapas com contencao imediata de detratores.
- **Frontend (`public/`):** `bi-catalog-wpp.css`, `bi-charts.js`, `view-catalog.js`, `view-bi.js`, `view-whatsapp.js`, prontuario do cliente `Historico` em `view-clients.js` e card IA Local em `view-gestao-config.js`.
- **Validacao:** `npm test` (Fases 1 a 5) e `npm run audit` (`<= 600` linhas, zero emojis).

---

## Fase 6 - Cofre AES-256-GCM, Espelhamento Nuvem, Auto-Updater Git & Homologacao Final (2026-12-12)
- **Criptografia & ZIP Zero-Dep (`src/utils/vault-crypto.js`, `src/utils/zip-lite.js`):**
  - Envelope binario `CTIBKP01` com AES-256-GCM + AAD autenticado e PBKDF2-SHA256 (100k iteracoes), selagem local para modo AUTO, deteccao de pasta sincronizada em nuvem e espelhamento atomico (`mirror_dir`, Opcao A).
- **Cofre Criptografado (`src/services/backup-vault-service.js` + `src/routes/cash-routes.js`):**
  - Backup relampago via `VACUUM INTO` + `PRAGMA integrity_check`, retencao configuravel, backup incremental de midias WebP, reciclagem segura de fotos antigas de OS entregues, restauracao validada com backup preventivo `pre-restore` + `db.reopen()` + `runPendingMigrations()`, e auto-backup automatico ao fechar o Caixa.
- **Auto-Updater GitHub Releases / Manifest / ZIP (`src/services/updater-service.js`, `scripts/build-release-zip.js`, `src/routes/vault-updater-routes.js`):**
  - Verificacao online via GitHub Releases (`owner/repo`) ou `manifest.json` (com degradacao offline), criacao automatica de backup `pre-update`, bloqueio de path traversal e isolamento estrito de `data/`, `*.db` e `*.ctibkp`, aplicacao de migracoes e reinicio seguro via `iniciar.bat` (codigo 75).
- **Interface & Testes (`public/js/views/view-gestao-vault.js`, `tests/phase6.test.js`, `INSIGHTS.md`):**
  - Tela `#cofre` completa substituindo o ultimo placeholder da Gestao; `INSIGHTS.md` atualizado com a consolidacao futura de modulos administrativos em um hub unico de Configuracoes.
- **Hub Unificado de Configuracoes (`public/js/views/view-gestao.js`, `view-gestao-config.js`, `app.js`, `shell.css`):**
  - Consolidados os 5 modulos administrativos da aba lateral da Gestao (`Geral & Impressora`, `Operadores & Auditoria`, `Rede LAN & Celular`, `Cofre & Atualizacoes`, `Diagnostico Sistema`) em um unico item `Configuracoes` com barra horizontal de sub-abas, modo `embedded: true`, retrocompatibilidade de hashes e busca direta por secao no Spotlight `Ctrl+K`.
- **Modulo Unificado WhatsApp & Mensagens (`public/js/views/view-whatsapp.js`, `view-balcao.js`, `view-gestao.js`, `app.js`):**
  - Consolidado em 4 abas objetivas (sem NPS na UI), resgatando o melhor dos legados via `src/services/whatsapp-crm-service.js` e `whatsapp-tags-catalog.js`: Avisos ao vivo da Bancada (Prontos + Orcamentos), Campanhas de Retorno (`Pos-Venda`, `Fim Garantia 70-90d`, `Reativacao 180d+`, `Aniversariantes`), Livro de Historico filtravel com Reenvio, Estudio Spintax com +36 Tags dinamicas + Simulador Smartphone (`public/js/utils/wpp-tags-sim.js`), Semaforo Anti-Flood e Conector API REST (Evolution, Z-API, Meta, Webhook com fallback `wa.me`).
- **Planejamento Pos-Fase 6 (`PLANO_BI_DASHBOARD.md`):**
  - Mapeamento completo dos modulos de Dashboard e BI das versoes legadas (`22-10`, `17-11`, `CRM - OFICINA`, `Oficina 2`) e especificacao em 4 etapas para a nova aba `#dashboard` (Balcao vs. Gestao) e evolucao do `#bi` (5 sub-abas incluindo Battle Mode, Dispersao/Mediana, What-If 3 sliders, SLA/Qualidade e Radar Churn).
- **Validacao Final:** `npm test` (Fases 1 a 6) e `npm run audit` (`<= 600` linhas, zero emojis).
