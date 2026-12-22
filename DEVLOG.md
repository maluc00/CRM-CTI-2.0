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

---

## Ondas 1 a 3 - Polimento UI/UX, Fontes Offline, Paridade Mobile & Portugues Acentuado (2026-12-17)
- **Onda 1 & Onda 2 (Fluxos Criticos, Busca Global & Kanban Drag-and-Drop):**
  - `public/js/core/dom-morph.js` + integracao nao-destrutiva no shell (`app.js`, `state-sync.js`, `app-shell-helpers.js`), modais (`modal-os-checkin.js`, `modal-pdv.js`) e `payment-widget.js`.
  - Cockpit unificado em 5 areas (`view-dashboard.js` + `view-balcao.js`), `AGUARDANDO_PECA` na Bancada e `modal-os-detail.js`, `Spotlight` (`Ctrl+K`) com teclado e busca global real, e Kanban Drag-and-Drop com janela Undo 5s.
- **Onda 3 (Fontes Locais, CSS Semantico, SVGs, Paridade Mobile & Portugues Acentuado):**
  - **Fontes Offline (`public/fonts/` + `public/css/fonts.css`):** 12 arquivos `.woff2` (`Sora` e `JetBrains Mono`, pesos `400`, `600`, `700`, `latin` e `latin-ext`) servidos localmente sob CSP `font-src 'self' data:`.
  - **Tokens Semanticos & Skeletons (`design-tokens.css`, `modals-ui.css`, `ui-dialogs.js`):** tokens de contraste/borda/toast nos 3 temas (Warm Atelier, Titanium Dark, F8 OLED), utilitarios (`.stack-sm`, `.stack-md`, `.row-between`) e `renderViewSkeleton()` nas views principais.
  - **Graficos SVG & Icones (`bi-charts.js`, `dashboard-svg.js`, `view-clients.js`):** linha `Break-Even` em `var(--status-warn)` sem colisao, tooltips `<title>` na Curva Acumulada/Donut/Cascata DRE, valores compactos >= 10k na Cascata DRE e substituicao do `"x"` literal por icone SVG `close`.
  - **Paridade Mobile & Portugues Acentuado:** `.list-cards-mobile` + estado vazio (e sincronizacao de checkboxes em Dispersao) em `view-catalog.js`, `view-gestao-finance.js`, `view-gestao-config.js`, `view-bi.js` e `view-bi-widgets.js`; revisao de acentuacao em todo texto visivel da UI.
- **Validacao:** `node --check` em `public/js/`, smoke check HTTP/SQLite (`PRAGMA integrity_check = ok`, 12 `.woff2` validos), `npm run audit` (`131` arquivos `<= 600` linhas, zero emojis) e `npm test` (`11/11` suites). Observacao: validacao automatica via MCP Chrome DevTools ficou pendente de liberacao de `chrome://inspect/#remote-debugging` no ambiente local.

---

## Ciclo de Refinamento Pre-Testes - Fases 0 a 11 (2026-12-17)
- **Fase 0 & 0.5 (Fundacao PT-BR e Chave Canonica):** `public/js/core/format-masks.js` (`CTI_FMT` com captura global), `src/utils/money.js` (`parseMoney`/`roundMoney`), `src/utils/phone.js` (DV CPF/CNPJ + `normalizeIsoDate`), `src/utils/text-canonical.js` (`canonicalKey` e `preferAccentedLabel`), migracao `1.3.0`, `Regra 4` no `AGENTS.md` e registro de achados em `ACHADOS_POS_REFINAMENTO.md`.
- **Casca Global, Topbar `(i)` e Infraestrutura (`app.js`, `shell.css`, `server.js`, `iniciar.bat`):** alinhamento exato da borda `.brand-box`, barra `.module-toolbar` de 1 linha com popover `(i)` nas 10 telas, `Cache-Control: no-cache` para assets, opcao `[7]` no `iniciar.bat` para reiniciar porta `3000` e travas anti-duplo-clique no Auth.
- **Modulos Operacionais & Financeiros (Fases 2 a 11):**
  - `Atendimento`, `Fluxo de OS & Recibo`, `Bancada` e `Clientes`: mascaras e busca canonica sem acento, bloqueio de telefone secundario duplicado, exclusao de foto WebP, Modo Cirurgico com `Anterior`/`Proxima`, Kanban mobile e trava de Drag-and-Drop em entregues.
  - `Caixa / PDV`, `WhatsApp`, `Catalogo / BOM / Kardex`, `Controladoria`, `Super BI / DRE` e `Configuracoes / Cofre / Updater`: mascaras monetarias/percentuais/horarios, QR PIX dinamico no Split, chip `10% PIX/Dinheiro`, dominio propagado no Battle Mode e IA Local, layout 2 colunas na DRE, datas `DD/MM/AAAA` e travas anti-duplo-clique em formularios e acoes criticas.
- **Validacao de Release:** `npm run audit` (`136` arquivos `<= 600` linhas, zero emojis), `npm test` (`14/14` suites aprovadas), boot limpo SQLite (`PRAGMA integrity_check = ok`, schema `1.3.0`) e `npm run release:zip` (`releases/cti-pro-crm-v1.0.0.zip`, 126 arquivos + `manifest.json`).
- **Backlog Pos-Refinamento & Tabela Oficial Sugerida (`1.4.0`):** `seed.sql` e migracao `1.4.0` padronizados com tabela sugerida de Optica e Afiacao de Alicates (preservando precos customizados), startup SQLite condicional (`database.js`), agrupamento canonico no BI (`bi-analytics-service.js`), atalho `10% PIX/Dinheiro` e recarga de dominio na `Nova OS` (`modal-os-checkin.js`), e deep-links do Cockpit para sub-abas em `#bi`, `#catalogo` e `#bancada`.

---

## Pos-Testes de Campo - Etapas 1 a 4 (2026-12-17)
- **Etapa 1 & 4 (Shell Sidebar-First Limpo):** Eliminada a barra superior no desktop (`>= 768px`, mantendo apenas `mobile-only-topbar` no celular), removida a barra HUD inferior (atalhos integrados ao `Ctrl+K`) e a antiga central `openPreferencesF9Modal`, alternancia de tema na logo (`.brand-box`), `Configuracoes` movido para o rodape da sidebar e menu unico do usuario posicionado acima da pilula LAN clicavel (`#btn-top-qr`) + botao Atualizar (`#btn-top-refresh`).
- **Etapa 2 (Check-in Anti-Duplicidade, Pagamentos N-Formas & Regra Caixa vs BI):** `findClientByPhone` com `last_frame`, trava do campo nome com `Trocar cliente` e 1 clique em `Usar Armacao Anterior` (`modal-os-checkin.js`); `payment-widget.js` com N linhas dinamicas + PIX QR somado e integrado em `Nova OS`, `PDV` e `Pagamentos / Desconto` (`modal-os-detail.js`) com descontos/cortesia editaveis em qualquer etapa (`os-service.js`, `pdv-service.js`); Caixa registra sinais na entrada enquanto BI contabiliza receita de OS apenas apos `ENTREGUE` (`bi-analytics-service.js`).
- **Etapa 3 (Comprovante PNG WhatsApp & Sound Design Reativo):** Gerador Canvas PNG (`receipt-image.js`) com copiar para area de transferencia (`Ctrl+V`) ou disparo de imagem via API REST (`whatsapp-crm-service.js`), filtro WhatsApp focado em Prontos/Avaliacao Pos-Entrega, correcao `sync:clients` no `state-sync.js` e sintetizador Web Audio offline (`audio-synth.js`) conectado a entrada LAN, OS `PRONTO`, Nova OS, Caixa/PDV e scanner USB.
- **Etapa A (Bug F5, Scroll Kanban & Paginacao 10..100):** Corrigida a causa raiz da tela em branco no `F5` (`dom-morph.js` + `app.js`), scroll contido por coluna no Kanban (`balcao-views.css`), componente `CTI_PAGINATION` (`pagination-bar.js`) e paginacao com busca/periodo nos Logs de Auditoria (`audit-service.js`, `view-gestao.js`).
- **Etapa B (Bancada Enxuta, Historico & Modo Cirurgico):** Renomeacoes **Em Andamento** e **Em Producao**, remocao de Cards/Orcamentos/Aguardando Peca na UI operacional (`view-balcao.js`, modais), Historico paginado com periodo e ordenacao (`os-service.js`) e **Modo Cirurgico** em 2 colunas com filtros por estagio, prioridade e tipo (`surgical-mode.js`).
- **Etapa C (Super BI & DRE Bento Zero-Scroll):** Graficos SVG com gradientes e animacoes CSS (`bi-charts.js`, `dashboard-svg.js`, `bi-catalog-wpp.css`), layout Bento sem scroll no desktop em janela cheia (`view-bi.js`, `view-bi-widgets.js`) e 4 abas objetivas (`Visao & DRE`, `Precos & Cenarios`, `Comparar & Previsao`, `Oficina & Dados`).
- **Validacao Final:** `npm run audit` (`<= 600` linhas, zero emojis), `npm test` (`14/14` suites) e `npm run release:zip` atualizados.

---

## Custos Integrados, Otimizacao Zero-Topbar & Faxina (Etapas 1 a 3 - 2026-12-17)
- **Etapa 1 (Central de Custos, Reposicao, Equipamentos & Fechamento Mensal - 1.5.0):** Migracao `1.5.0` (`equipamentos_manutencao` e `fechamentos_mensais`), `monthly-closing-service.js` e `view-gestao-closing.js` integrando Contas a Pagar por categoria, giro real para reposicao de estoque, manutencao preventiva e fechamento/DRE mensal na aba **Custos & Fechamento**.
- **Etapa 2 (Otimizacao UI Zero-Topbar / Sidebar-First):** Botoes contextuais **`+ Nova OS`** no Atendimento (`view-dashboard.js`) e Bancada (`view-balcao.js`), faixa discreta `.collapsed-route-bar` ao recolher a sidebar desktop (`app.js`, `shell.css`), barra unica compacta no Catalogo (`view-catalog.js`) e remocao segura de tokens/seletores legados de topbar/HUD (`design-tokens.css`, `shell.css`).
- **Etapa 3 (Faxina de Codigos Legados):** Removidos handlers e estados mortos (`data-os-wait`, `data-os-approve`, `isOrcamento` em `modal-os-checkin.js`, IDs desktop antigos em `app-shell-helpers.js`), alinhados textos legados (`Em Producao` no Atendimento/Clientes, filtro `Orcamentos` no WhatsApp apenas quando houver saldo legado) e removidos seletores CSS orfaos (`.bi-filter-bar`, `.nps-detractor-banner`, `.disclosure-toggle`, `.show-mobile-only`, `.focus-banner`).
- **Validacao:** `node --check`, `npm run audit` (`142` arquivos `<= 600` linhas, zero emojis), `npm test` (`14/14` suites aprovadas) e pacote `npm run release:zip` atualizado.

---

## Releases Automaticas & Atualizacao Controlada pelo Usuario (v1.1.1 - 2026-12-17)
- **Agendamento na Proxima Abertura:** `updater-staging-service.js`, `updater-service.js`, `vault-updater-routes.js` (`POST /api/updater/schedule`), `server.js` (auto-aplicacao no boot com reinicio codigo `75` apenas quando agendado) e `view-gestao-updater.js` (escolha explicita entre **Instalar Agora**, **Instalar na Proxima Abertura** ou **Decidir Depois**, ignorando `*-instalador.zip` na selecao do asset).
- **Pipeline GitHub Actions & Regra 9 (`AGENTS.md`):** criado `.github/workflows/release.yml` (Node 24 + fallback CSV sintetico na `phase5.test.js` sem arquivo externo) para publicar Releases automaticamente a cada tag `v*` com `sha256:`, pacote de update (`cti-pro-crm-v1.1.1.zip`) e instalador limpo (`cti-pro-crm-v1.1.1-instalador.zip`); documentado como **Regra 9** no `AGENTS.md`.
- **Higienizacao do Repositorio & Validacao Final (`b18c9eb`):** Release `v1.1.1` publicada via Actions (`#50197574826`) com teste ao vivo ponta-a-ponta do Auto-Updater direto do GitHub; 7 documentos internos movidos para `desenvolvimento/` (fora do Git via `.gitignore` e ignorados em `audit-lines.js`) e `README.md` atualizado (`npm run audit` com `135` arquivos ok e `npm test` com `14/14` suites aprovadas).

---

## Refinamento de Servicos & Estoque (Linguagem Popular, Lotes, Combo Inteligente, Fotos & Exibicao - 2026-12-18)
- **Nomenclatura Popular na UI:** trocados `Catalogo & BOM`, `Ficha Tecnica BOM`, `Kardex`, `Compra (CMP)` e `Liquido BOM` por **Servicos & Estoque**, **Servicos & Materiais**, **Materiais usados**, **Movimentacoes**, **Registrar Compra** e **Liquido (s/ materiais)** em toda a interface e toasts (sem alterar nomes internos de tabelas/APIs).
- **Banco `1.6.0` & Backend Modular:** nova tabela `catalogo_fotos` (`data/schema.sql`, `migrator.js`), `catalog-media-service.js` (WebP em `data/media/catalogo/`, foto ativa + galeria, automaticamente incluido no backup `.ctibkp` e fora do recycle de OS), `catalog-history-service.js` (resumo 30d, capital investido, retorno estimado, previsao e paginacao real de movimentacoes) e `catalog-stock-service.js` (`POST /api/catalog/purchase-batch` atomico), alem de validacao de SKU customizado duplicado (`409 SKU_DUPLICADO`).
- **Frontend Modular (`public/`):** `catalog-views.css`, `catalog-controls.js`, `catalog-renderers.js`, `modal-catalog-item.js` (2 abas: Dados/Edicao + Historico/Resumo/Fotos), `modal-catalog-ops.js` (Compra em Lote + Combo Inteligente com editar/desativar, busca por digitacao apenas em Servicos e Produtos) e `view-catalog.js` com busca, sort, paginacao em todas as 4 abas, colunas configuraveis e 3 modos de exibicao (Tabela, Cards e Lista Compacta).
- **Validacao:** nova suite `tests/wave5-catalog-ux.test.js` (incluindo verificacao de `media/catalogo/` dentro do ZIP `.ctibkp`), `npm run audit` (`144` arquivos `<= 600` linhas, zero emojis) e `npm test` (`15/15` suites aprovadas).

---

## Refinamentos Pos-Uso Real - Onda 8 & Fechamento (2026-12-21)
- **Sidebar & Bancada (`app.js`, `shell.css`, `app-shell-helpers.js`, `view-balcao.js`, `bench-kpi-strip.js`, `balcao-views.css`):** removida `.collapsed-route-bar` no desktop com tooltip CSS flutuante curto (`position: fixed`), alinhamento unificado à esquerda em `.content-wrap`, banner de simulação dispensável por sessão (`#btn-dismiss-sim-banner`), Bancada em 1 linha (`>= 1280px`) sem `A Receber`/`Entregues Hoje` e paginação client-side na `Lista` de `Ativas` (`CTI_PAGINATION`).
- **Fila de Atencao Compacta & "Ocultar hoje" (`1.8.0`):** colunas `oculta_fila_data`/`oculta_fila_status` (`schema.sql`, `migrator.js`), paginação real em `dashboard-pulse-service.js` + rotas `hide-today`/`unhide`/`unhide-all` (`bi-routes.js`), acordeão de 1 linha (`queue-accordion.js`, `view-dashboard.js`) com reexibição automática ao virar o dia ou mudar status.
- **Impressao por Via & Editor Guiado (sem QR):** `printer-service.js` + `printer-routes.js` separados em `CLIENT_DIGITAL`, `CLIENT_PRINT`, `WORKSHOP_ORDER` e `COMBINED_STUB` (UTF-8 no preview/PNG, ASCII só no ESC/POS bruto); removido QR Code dos comprovantes (mantido só em LAN/PIX); `print-composer-modal.js`, `thermal-printer.js` (`Marcar como padrão` + `@page` dinâmico) e `receipt-image.js` usando `brand_name`/`brand_slogan` reais.
- **Atalhos, Clientes & Check-in por Nome:** `keyboard-shortcuts.js` (`?`/`F1`, `/`, `G + letra`, `J/K`, `1-4`, `P/W/E/H/V/F`, `[ / ]`) + botão `Atalhos (?)` na sidebar e menu do usuário; `bench-hotkeys.js`; `view-clients.js` (`Badges` ocultas por padrão na lista em `cti_cli_list_prefs_v2` e filtro movido para `<select>`); `client-name-suggest.js` no check-in (`modal-os-checkin.js`).
- **BI Resumo Anual & Validacao:** `bi-annual-summary-service.js` (`GET /api/bi/annual-summary`) + `view-bi-annual.js` (12 meses, Trimestre/Semestre/Anual, ranking, `Óptica` vs `Cutelaria` e `A Receber`); `package.json` atualizado para rodar `wave6`–`wave8`; `npm run audit` (`167` arquivos `<= 600` linhas, 0 emojis) e `npm test` (`18/18` aprovados). Garantias completas seguem pausadas para ciclo futuro (`desenvolvimento/PLANO_REFINAMENTO_POS_USO.md`).

---

## Ciclo 2 - Motor de Taxas, UX Financeira, Fechamento PDF, PNG Tipografico & 5 Temas (2026-12-21)
- **Fase 1 - Motor Central de Taxas (`1.9.0`):** criado `src/utils/payment-fees.js` (`pix_pct`, `debito_pct`, `credito_1x_pct`, `credito_parcelado_pct`, `credito_parcelas` 2x..12x) e coluna `parcelas` em `caixa_ledger`; integrado em `os-bom-service.js`, `pdv-service.js`, `sim-engine-service.js` e `settings-service.js`; novo editor `card-fees-editor.js` e seletor `1x..12x` no `payment-widget.js` (`wave9-payment-fees.test.js`).
- **Fase 2 - Caixa Unificado & Contas/DRE Humana:** `view-cash.js` condensado em 1 card horizontal *Resumo do Turno* com conciliacao discreta e exibicao de parcelas; `view-gestao-finance.js` e `view-gestao-closing.js` reorganizados em *O Que Pagar*, *Extrato do Mes* (com `Exportar PDF` via `PdfDocBuilder`) e *Oficina (Mais)*.
- **Fase 3 - Configuracoes em 4 Areas & Backup em 1 Clique:** `view-gestao.js`, `view-gestao-config.js`, `view-gestao-vault.js` e `view-gestao-backup-adv.js` consolidados em *Minha Oficina*, *Financeiro*, *Equipe & Acesso* e *Backup & Sistema* (salvamentos desacoplados, rotas legadas e `Ctrl+K` preservados, botao *Voltar para AUTO* conectado).
- **Fase 4 - Fechamento & Resumo no Atendimento (Gestao) + PDF:** `closing-summary-service.js` + rotas `/api/closing/summary` e `/api/closing/export/pdf` (`requireGestao`, 403 para `BALCAO`) + `view-closing-summary.js` dentro de `view-dashboard.js` (`Semanal | Quinzenal | Mensal | Anual`, ranking canonico sem duplicidade, medias diarias, retorno e Top 3; `wave10-closing-summary.test.js`).
- **Fase 5 - Comprovante PNG Tipografico & Termica Limpa:** removido `A4` com fallback seguro para `80mm` (`printer-service.js`, `thermal-printer.js`, `print.css`, `view-gestao-config.js`); `receipt-image.js` redesenhado em cartao tipografico 2x Retina com contraste YIQ no cabecalho; `print-composer-modal.js` com 3 presets (`Enxuto`, `Completo`, `Oficina`) e preview com a ultima OS real.
- **Fase 6 & Persistencia (`1.10.0`):** migracao `1.10.0` expandindo triggers para 5 temas (`warm-atelier`, `crisp-studio`, `forest-craft`, `titanium-dark`, `midnight-slate`) + `ui_custom_theme` (`radius`, `density`, `accent_preset`); seletor compacto em pilulas (`theme-picker.js`, `design-tokens.css`) e `wave11-themes-config.test.js`; persistencia corrigida no F5 (`sessionStorage` para aviso de simulacao, auto-save imediato do tema, abas, sidebar e dominio em `cti_ui_prefs`).
- **Fase 7 - Auditoria & Fechamento:** `npm run audit` (`176` arquivos `<= 600` linhas, 0 emojis) e `npm test` (`21/21` suites aprovadas). Garantias seguem pausadas; insights registrados em `desenvolvimento/INSIGHTS_CICLO_2.md`.

---

## Ciclo 3 - Indicadores, Insights Offline, IA Generica & Unificacao (2026-12-21)
- **Fase 1 - Raio-X de Taxas & Delta:** `src/utils/payment-breakdown.js` compartilhado em Caixa (`view-cash.js`), *Extrato do Mes* (`view-gestao-closing.js`) e *Fechamento & Resumo* + PDF (`closing-summary-service.js`); delta `% vs ant.`; filtro por categoria em *O Que Pagar* e ponto ambar discreto de backup vencido em *Configuracoes*.
- **Fase 2 - Banco de Indicadores & Insights (`1.11.0`):** tabelas `indicadores_snapshots`, `insights_gerados` e `ia_conversas` (`schema.sql`, `migrator.js`); motor deterministico com 7 regras (`insights-engine-service.js`, `insights-strip.js`, `wave12-insights-engine.test.js`).
- **Fase 3 - Gateway Generico de IA:** `ai-provider-service.js` suportando `disabled | ollama | local_openai | gemini | openai_compatible` com chave selada (`vault-crypto.js`, header `x-goog-api-key`), zero PII (`stripPii` + `/api/ai/context-preview`), cache de 30 min e painel `ai-settings-card.js` (`wave13-ai-gateway.test.js`).
- **Fase 4 - Assistente de Gestao:** `modal-ai-assistant.js` exclusivo do Modo Gestao (`Alt+A`, `Ctrl+Shift+I`, `Ctrl+K`), 3 perguntas rapidas, historico e botoes contextuais no *Fechamento* (*Resumir em 3 pontos*) e *BI*.
- **Fase 5 - Unificacao, Confortos & Fechamento:** `annual-tables.js` compartilhado entre BI *Resumo Anual* e *Fechamento & Resumo*; *Pre-visualizar PNG* no editor de comprovantes; memoria de tema claro/escuro favorito e opcao *"Salvar aparencia so neste aparelho"*. `npm run audit` (`185` arquivos `<= 600` linhas, 0 emojis) e `npm test` (`23/23`). Garantias seguem pausadas.
