# FUNCOES_ANTERIORES.md - Guia Permanente de Funcionalidades & Versoes Anteriores

Documento de referencia permanente do **CTI Pro CRM** (`FInal - 12-12`). Registra o que a aplicacao atual ja entrega, tudo o que existia nas 5 versoes anteriores (para consulta futura caso alguma ideia volte a fazer sentido) e as decisoes de produto que orientam o plano de evolucao em ondas.

> Regra de higiene: zero emojis e linguagem direta para consulta rapida.

---

## 1. O Que a Aplicacao Atual (`FInal - 12-12`) Ja Faz Hoje

### 1.1 Balcao (Uso Diario)
- **Atendimento & Ordens de Servico (`#atendimento`):** abertura em 3 formatos (Express, Completo e Lote Rapido), orcamentos (flag `eh_orcamento = 1`), edicao de OS aberta com estorno e nova baixa de insumos, retrabalho/garantia vinculados a OS de origem com causa raiz obrigatoria e custo de nao-qualidade.
- **Bancada (`#bancada`):** visualizacao em Kanban, Lista ou Cards, mudanca de status em 1 clique com Undo de 5s (`Ctrl+Z`), Modo Foco (`F8`) e regra de visibilidade pos-entrega (72h configuravel).
- **Fluxo da OS:** `FILA` -> `BANCADA` <-> `AGUARDANDO_PECA` -> `PRONTO` -> `ENTREGUE` (ou `CANCELADA`).
- **Clientes (`#clientes`):** cadastro com telefone normalizado (E.164), deteccao de linha fixa, busca sem acento, prontuario com historico e alerta de garantia ativa, fotos de Antes/Depois comprimidas em WebP (`data/media/`).
- **Caixa e PDV (`#caixa`, `F2`, `Ctrl+Y`):** livro-razao imutavel (`caixa_ledger`) separado em 3 colunas (dinheiro, PIX e maquininha com bruto/taxa/liquido), baixa rapida de OS, venda avulsa, troco rapido, PIX BRCode local, sangria, suprimento, estorno rastreavel e fechamento cego por contagem de cedulas e moedas.
- **Avisos e Campanhas WhatsApp (`#whatsapp`, `F3`):** avisos de OS prontas e orcamentos pendentes, campanhas de retorno (pos-venda, garantia, reativacao, aniversariantes), historico de envios, editor de templates com spintax e 36+ tags dinamicas + simulador.

### 1.2 Gestao (Acesso Restrito por Perfil ou PIN)
- **Super BI & DRE (`#bi`, `F6`):** DRE real do periodo, custo de nao-qualidade, Curva ABC, Break-Even, mapa de calor semanal, simulador simples, forecast em 3 cenarios + ruptura, exportacao zero-deps (PDF, XLSX, CSV) e importacao da planilha `CTI2025.xlsx`/CSV para o usuario `historico`.
- **Catalogo, Ficha Tecnica BOM & Estoque (`#catalogo`):** servicos, produtos, insumos, BOM com baixa e estorno automaticos (trava flexivel sem bloquear bancada), Custo Medio Ponderado (CMP), combos com margem real e kardex.
- **Contas a Pagar (`#contas-pagar`):** despesas fixas/recorrentes e projecao de caixa de 15 dias.
- **Comissoes (`#comissoes`):** opcional (`partners_mode_enabled`), oculto no modo Solo.
- **Hub Configuracoes (`#configuracoes`):** sub-abas `Geral & Impressora` (adaptativa 80mm/76mm/58mm/50x30mm/A4, TCP 9100 / USB Windows / Browser, IA Local), `Operadores & Auditoria`, `Rede LAN & Celular` (QR Code, PIN LAN, revogacao de sessoes), `Cofre & Atualizacoes` (AES-256-GCM `.ctibkp`, pasta espelho, backup incremental de midia, Auto-Updater ZIP/GitHub) e `Diagnostico Sistema`.

### 1.3 Modulos Opcionais
- **Cutelaria / Afiacao:** oculto em `OPTICAL_ONLY`; ativavel como `HYBRID` ou `CUTLERY_ONLY`.
- **Gateway WhatsApp API:** fallback padrao via `wa.me`, com conector opcional (Evolution, Z-API, Meta Cloud API, Webhook) e motor anti-ban.
- **IA Local:** desligada por padrao; aceita endpoints locais (Ollama / OpenAI-compatible local) com remocao previa de PII (`stripPii`).

---

## 2. Inventario das 5 Versoes Anteriores (Arquivo Historico)

### 2.1 `Aplicacao CTI - 22-10` (OptiCraft Pro CRM)
- **Stack:** Node.js ESM + Express + `node:sqlite` + Vanilla JS.
- **Destaques:**
  - FSM rigorosa de 9 estados com guardas (`os-state-machine.js`, `os-guards.js`).
  - **Cronometro de Bancada** (`cronometro_ativo`, `tempo_bancada_segundos`) e **Checklist de Controle de Qualidade (QC 3 pontos)** obrigatorio antes da entrega.
  - **Dashboard de Boas-Vindas** com sparklines, throughput horario, donut SVG de mix e fila SLA (`welcome-view.js`, `welcome-charts.js`).
  - **BI What-If** (reajuste de preco %, insumos %, volume % e custos fixos) + Pareto de retrabalho + capacidade/alertas preditivos.
  - **Estudio Design Lab (`/design-lab/`):** playground visual interativo separado para testar arquiteturas de tela e temas.

### 2.2 `CRM - OFICINA` (CTI dos Oculos — PowerShell/C# v1)
- **Stack:** Servidor HTTP em PowerShell + C# inline (`server.ps1`) + `winsqlite3.dll` + IndexedDB hibrido.
- **Destaques:**
  - **Combobox Canguru (`canguru-combo.js`):** seletor inline que cria novos itens nos dicionarios sem sair do formulario.
  - **Formulario Modular Liga/Desliga (`modal-campos.js`):** ativa/desativa secoes do check-in da OS.
  - **Editor Modular de Modelos de Impressao (`modal-config-impressao.js`):** liga/desliga blocos e textos por formato.
  - **Popover de Calendario no Header com Simulador de Prazos** (`header-calendar.js`: SOS, 24h, Padrao, 7d).
  - **Modal de Boas-Vindas + 30 frases inspiradoras** (`welcome-modal.js`, `frases.json`) + feedback auditivo via Web Audio API pura.
  - **Termometro de Saude do Atelier (0-100)** + widgets customizaveis + consultor e copiloto via Google Gemini na nuvem.

### 2.3 `CRM - Oficina - 17-11` (CTI Pro CRM Multi-Dominio)
- **Stack:** Node.js + Express + `ws` + `qrcode` + SQLite (`better-sqlite3`/`node:sqlite`) + PWA.
- **Destaques:**
  - Multi-dominio nativo (`OPTICAL_ONLY`, `CUTLERY_ONLY`, `HYBRID`), Parceiros Tecnicos e preco progressivo por quantidade.
  - **Lote Rapido com checklist individual por peca** (`concluido_lote`, `identificacao_peca`).
  - **Impressao com DOIS QR Codes lado a lado** (rastreio LAN + **QR Code PIX BRCode EMV** com valor dinamico do saldo).
  - **Battle Mode no BI** (comparativo multi-periodos `/api/bi/comparar`), velocimetro de meta/break-even e regressao linear.
  - **6 Reguas Oficiais WhatsApp** (Pronta, Pos-Venda D+3, Esquecidos na Gaveta D+7/15/30, Reativacao 180d/40d, Garantia D+80, Aniversariante).
  - **PWA instalavel** (`manifest.webmanifest`, `sw.js`) e HUD de teclado permanente no rodape.

### 2.4 `CRM - Oficina 2` (Arquitetura Nativa C# + Hardware Windows)
- **Stack:** Bootstrap PowerShell + 16 modulos C# compilados (`src-native/*.cs`) + `winsqlite3.dll` + Servico Windows + storage em 3 camadas (RAM cache + IndexedDB + delta-sync).
- **Destaques:**
  - **Ponte Nativa de Hardware (`PrinterBridge.cs`):** listagem WinSpool, impressao ESC/POS RAW direta e abertura fisica de gaveta de dinheiro (`/api/hardware/gaveta`).
  - **3 Esteiras na Bancada:** Kanban, Scrum (capacidade do dia) e Waterfall (7 micro-etapas).
  - **Balcao Mobile Expresso (`mobile-quick-os.js`):** Bottom Sheet otimizado para polegar em `< 768px`.
  - **Multi-telefones em pills** por cliente (`/api/clientes/:id/telefones`) + reconhecimento reativo O(1) na OS.
  - **PDV Sandbox em RAM (`:memory:`):** simula cenarios complexos sem gravar no banco real.
  - **Motor RFM 100% customizavel** (faixas de LTV, frequencia, recencia, cores e icones).
  - **Scheduler Daemon + Webhook NPS** (alerta de detratores no dashboard).
  - **Cold Storage por ano** (`/api/sistema/cold-storage/arquivar-ano`) + manutencao de banco.
  - **Telemetria & Bug Report (`Ctrl+Shift+D`):** trilha circular das ultimas 30 acoes + exportacao Markdown pronta para depuracao.
  - **Alternador de Densidade de Interface** (Confortavel vs Compacto).

### 2.5 `Legado` (`Legado\CRM - Oficina 2`)
- **Stack:** Ramo anterior de `CRM - Oficina 2`.
- **Destaques exclusivos:**
  - **Hub B2B completo de Oticas Parceiras (`B2BEndpoints.cs`):** perfis `B2B_OTICA_PARCEIRA`, tabelas de preco (`PADRAO`, `BRONZE`, `PRATA`, `OURO`, `CUSTOM`), campo `cliente_final_otica`, faturamento consolidado em lote (`faturas_b2b`), extrato 80mm/A4 e liquidacao atomica.
  - Arquivo exemplo de Cold Storage: `data/cti_archive_2023.db`.

---

## 3. Decisoes de Produto Registradas (15/12/2026)

1. **Negocio focado em Gestao de Servicos:** nao usar cronometro de bancada nem fluxo burocratico baseado em prazo de abertura/fechamento de ordens.
2. **Celular (`< 768px`) enxuto e confortavel vs. Tablet/PC completo:** no celular fica apenas o minimo confortavel da operacao diaria (abrir/consultar OS, bancada simples, clientes e lancamentos basicos do dia), sem sobrecarregar com graficos pesados ou administracao complexa, que permanecem no Tablet/PC.
3. **Itens eliminados do escopo atual** (mantidos apenas na Secao 2 deste guia):
   - QR Code PIX no comprovante impresso.
   - Funcao Abrir Gaveta (`open_drawer`) — removida por completo, pois a operacao hoje e digital/online.
   - Checklist de Qualidade (QC 3 pontos).
   - Simulador de Prazos no header.
   - PWA instalavel (`manifest.webmanifest` / Service Worker).
   - Cronometro de bancada.
   - Hub B2B de oticas parceiras (regra Zero B2B).
   - Google Gemini na nuvem (substituido por IA local opcional).
   - Banco paralelo no navegador (IndexedDB).

---

## 4. Plano de Evolucao em 4 Ondas (`FInal - 12-12`)

- **Onda 1 — Blindagem Critica (Bugs P0, Seguranca, Cofre Portatil e Regressao):**
  - Corrigir Lote Rapido `999999` e clamp de pagamentos em `os-service.js` + atualizar totais do cliente na abertura.
  - Corrigir estorno de sangria/despesa/comissao em `cash-service.js` e eliminar inflacao de estoque em `os-bom-service.js`.
  - Corrigir trava de 10 min da idempotencia em respostas `4xx` e tornar chave do Cofre portatil entre pastas.
  - Proteger `/media` com login, travar `targetRootDir` e exigir HTTPS/SHA-256 no Auto-Updater, confinar `filePath` do importador BI, restringir IA Local a localhost/LAN privada, travar SSRF da impressora/WhatsApp, proteger ZIP contra ZIP bomb e corrigir 4 pontos de XSS em `innerHTML`.
  - Remover completamente o pulso `open_drawer` de impressao/configuracoes e adicionar testes automatizados de regressao.
- **Onda 2 — Modo Celular Simplificado (`< 768px`) + Polimento Diario + Poka-Yoke + Banco:**
  - Criar visualizacao mobile enxuta e confortavel (sem esconder telas em branco e deixando graficos/BI pesados para Tablet/PC).
  - Corrigir filtro A-Z de clientes, perda de foco na busca da bancada, refresh seletivo no WebSocket, seletor de impressora USB na UI, edicao completa de cliente (com aniversario) e travas Poka-Yoke no fechamento de caixa e acoes criticas.
  - Ajustar contraste do tema escuro, fontes locais, indices SQLite e dividir arquivos proximos ao teto (`app.js`, `view-gestao-vault.js`, `modal-os-checkin.js`).
- **Onda 3 — Resgate Enxuto de Usabilidade:**
  - Edicao completa de itens/descontos na OS, multi-telefones por cliente, Caixa-Preta visivel + Exportar Markdown (`Ctrl+Shift+D`), editor visual dos blocos de impressao e alternador de densidade Confortavel/Compacto.
- **Onda 4 — Dashboard `#dashboard` & Super BI (Tablet/PC):**
  - Tela inicial focada em gestao de servicos, faturamento e liquidez de 15 dias (sem cronometro nem burocracia de prazos), alem do upgrade completo do `#bi` (Battle Mode, Dispersao/Mediana, What-If 3 sliders, Simulador Reverso de Lucro, Raio-X de Retrabalho/Cortesias e Radar Churn >90d).
