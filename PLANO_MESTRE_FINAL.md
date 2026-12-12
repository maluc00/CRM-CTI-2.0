# PLANO MESTRE FINAL - CTI Pro CRM (Versao Definitiva)

Documento arquitetural e de produto que consolida o melhor das versoes anteriores (`CRM - Oficina - 17-11`, `Aplicacao CTI - 22-10`, `CRM - Oficina 2` e `CRM - OFICINA`) em uma aplicacao unica, limpa, rapida no balcao e profunda na gestao.

---

## 1. Visao do Produto Final & Matriz de Consolidacao

O objetivo e unir **o motor confiavel da `17-11`**, **a calma visual e ergonomia da `22-10`** e **as sacadas operacionais/hardware da `Oficina 2`**, eliminando overengineering e corrigindo dividas historicas desde o dia 1.

### 1.1 De Onde Vem Cada Peca

- **Base Logica e Arquitetural (origem: `CRM - Oficina - 17-11`):**
  - Runtime Node.js `>=20`, Express, WebSocket (`/ws`) e `qrcode`.
  - SQLite sincrono (`better-sqlite3` com fallback nativo `node:sqlite`) como **Unica Fonte da Verdade** em modo `WAL`, sem duplicar banco em IndexedDB/LocalStorage.
  - `DatabaseMigrator` transacional (`BEGIN IMMEDIATE`) e isolamento integral de dados mutaveis na pasta `data/` (`cti_oficina.db`, `media/`, `backups/`).
  - Triggers de imutabilidade em `caixa_ledger` (correcoes somente por `ESTORNO`) e soft-delete obrigatorio nas tabelas operacionais.
  - Camaleao de Dominio (`OPTICAL_ONLY`, `CUTLERY_ONLY`, `HYBRID`) e chave `partners_mode_enabled` (`Solo` vs. `Parceiros`).
  - **Caminho do Dinheiro em 3 Colunas** (Gaveta Especie, PIX App, Maquininha Bruto/Taxa/Liquido) + separacao de `TAXA_ENTREGA` no DRE.
  - **OS Editavel (`amendOrder`)** com estorno e re-baixa atomica de BOM, Orcamento limpo (`eh_orcamento = 1`), Combos com margem liquida real, PIX BRCode EMVCo CRC16, fotos WebP comprimidas, leitor USB de codigo de barras/QR, importador `xlsx-lite` (`CTI2025.xlsx`), exportador zero-dep (PDF/XLSX/CSV), Cofre AES-256-GCM `.ctibkp` e nucleo do `updater-service.js`.

- **Identidade Visual, Calma e Ergonomia (origem: `Aplicacao CTI - 22-10`):**
  - Estetica *Warm Atelier* (`#F8F6F0`), *Titanium Dark* (`#131418`) e *Modo Foco Universal* (`F8`: pergaminho suave no claro e OLED `#000000` no escuro).
  - Relevo *Double-Bezel*, fisica *Apple Spring* (`cubic-bezier(0.16, 1, 0.3, 1)`), tipografia `Sora` + `JetBrains Mono` (`tabular-nums`).
  - Motor Anti-Quebra de Contraste por luminancia relativa YIQ (`Y = 0.299R + 0.587G + 0.114B`).
  - Notificacoes *Floating Spring Pill*, *Central de Preferencias* (`F9`), *Check-in Tri-Modal* (Express 1 linha sem scroll / Completo / Lote), *Spotlight Universal com Auto-Aprendizado*, proibicao de `.btn` em inputs e disciplina *Zero Beco Sem Saida*.

- **Sacadas Operacionais e Hardware (origem: `CRM - Oficina 2`):**
  - Impressao termica direta ESC/POS sem dialogo do navegador (TCP Raw porta `9100` + bridge enxuto `winspool.drv` para USB Windows + corte de guilhotina + pulso de gaveta RJ12 + fallback browser).
  - **Trava Flexivel de BOM:** saldo critico ou negativo dispara alerta visual de reposicao, mas nunca trava o tecnico na bancada.
  - **Undo rapido (`Ctrl+Z` / janela de 5s):** barra regressiva para desfazer transicoes na bancada, inclusive segurando o disparo automatico P1 de WhatsApp ao marcar `PRONTO`.
  - **Retrabalho / Garantia:** OS vinculada a OS de origem, causa raiz obrigatoria, receita `R$ 0,00` e `custo_nao_qualidade` contabilizado separado no DRE.
  - **NPS Protetivo em 3 Etapas:** promotor recebe link de avaliacao Google; neutro recebe cortesia; detrator tem link Google bloqueado e acende alerta vermelho de contencao no balcao.
  - **Contas a Pagar + Projecao de Caixa 15 dias**, **DirtyFormGuard**, **ActionDialog** (zero `alert`/`prompt`/`confirm` nativos), **Regra das 72h** pos-entrega na bancada (configuravel), **Modo Foco Cirurgico** na bancada, **Blindagem de Linha Fixa** (`IGNORADO_FIXO`) no WhatsApp e **Caixa-Preta / Diagnostico** (`PRAGMA integrity_check` + log de erros).

### 1.2 O Que Fica Definitivamente Fora (Corte de Escopo)

- Fluxos B2B / faturamento em lote mensalista de oticas parceiras.
- Esteiras Scrum e Waterfall na bancada (manter apenas Kanban, Lista e Cards/Stepper enxuto).
- Simulacao estocastica Monte Carlo, What-If de elasticidade-preco e PDV Sandbox `:memory:`.
- Cold Storage federado multi-banco (`ATTACH DATABASE`) e motor combinatorio de 500 frases.
- Servidor PowerShell/C# como host principal e cache operacional duplicado em IndexedDB.
- IA em nuvem obrigatoria (Gemini/API externa).

### 1.3 Dividas e Bugs das Versoes Anteriores Corrigidos na Raiz

1. Geracao atomica de `codigo_os` sob `BEGIN IMMEDIATE` em ambos os drivers (`better-sqlite3` e `node:sqlite`) para evitar colisao simultanea entre PC e celular.
2. Heartbeat `ping/pong` (30s) no WebSocket `/ws` para derrubar conexoes zumbis de celulares hibernados.
3. Rotina periodica de `PRAGMA wal_checkpoint(PASSIVE)` e `PRAGMA optimize`.
4. Trava anti-duplo-clique (`x-idempotency-key` no backend + lock visual no botao) em criacao de OS, pagamentos, PDV e sangrias.
5. Fontes `Sora` e `JetBrains Mono` hospedadas localmente em `public/fonts/` (operacao 100% offline).
6. Desacoplamento completo de mocks de laboratorio: todos os fluxos consomem SQLite real desde o inicio.
7. FSM enxuta (`ORCAMENTO` via flag -> `FILA` -> `BANCADA` <-> `AGUARDANDO_PECA` -> `PRONTO` -> `ENTREGUE` | `CANCELADA`) sem conflito com a bancada agil.

---

## 2. Solucao Tecnica para os 7 Pilares do Produto

### Pilar 1: Modulo Cutelaria/Afiacao Opcional (Zero Peso Visual)
- Padrao de fabrica: `operation_mode = 'OPTICAL_ONLY'` e `partners_mode_enabled = 0`.
- Quando em `OPTICAL_ONLY`, toda referencia, filtro, aba, servico, atributo e regua de cutelaria/afiacao fica oculta da UI e dos prompts.
- Em *Gestao > Ajustes > Dominio*, o administrador alterna a qualquer momento para `HYBRID` (ativa seletor `[ Todos | Optica | Afiacao ]`) ou `CUTLERY_ONLY`.

### Pilar 2: Boas-Vindas, Login Pessoal, Perfis (Balcao vs. Gestao), PIN & Auditoria
- **Tabela `operadores`:** `id`, `nome`, `login`, `senha_hash` (PBKDF2-SHA256 + salt unico, nunca texto plano), `perfil` (`BALCAO` ou `GESTAO`), `pin_rapido_hash` (opcional para troca agil no balcao), `ativo`, `criado_em`.
- **Tela de Boas-Vindas:** ao abrir o sistema (ou clicar em Trocar Operador), o usuario informa nome/login + senha pessoal e escolhe iniciar em **Balcao** ou **Gestao** (se tiver permissao).
- **Sessao:** cookie `HttpOnly; SameSite=Lax` assinado com HMAC-SHA256 identificando `operador_id` e `perfil`.
- **PIN de Gestao:** trocavel em *Gestao > Ajustes > Seguranca*. Operadores `BALCAO` veem apenas a camada de balcao e podem solicitar elevacao temporaria via PIN de Gestao quando necessario. Usuarios `GESTAO` alternam em 1 clique entre **Modo Balcao** (limpo para expediente) e **Modo Gestao** (analitico completo).
- **Tabela `auditoria_acoes`:** registra `operador_id`, `operador_nome`, `modulo`, `acao`, `entidade`, `entidade_id`, `resumo`, `ip_origem` e `criado_em` em todas as mutacoes de OS, caixa, estoque, clientes e configuracoes.

### Pilar 3: Impressao Termica Direta Adaptativa (Wireless / Rede / PC)
- **Layout Adaptativo Unico:** o motor de impressao ajusta automaticamente largura em caracteres/mm, tamanho de fonte, quebra de linhas e dimensao do QR Code conforme o perfil ativo:
  - Bobina `80mm` (48 colunas)
  - Bobina `76mm` (42 colunas)
  - Bobina `58mm` (32 colunas)
  - Etiqueta adesiva `50x30mm` (codigo OS, cliente, marca/lente, localizador + mini QR)
  - Folha `A4` (comprovante completo / relatorios)
- **3 Drivers de Saida Transparentes:**
  1. **Rede / Wi-Fi (TCP Raw porta `9100`):** implementado nativamente em Node (`node:net`), enviando bytes ESC/POS diretamente para o IP da impressora na rede local. Funciona inclusive quando um celular ou tablet na LAN clica em "Imprimir".
  2. **USB no PC Windows (Spooler RAW `winspool.drv`):** micro-utilitario auxiliar chamado pelo Node para enviar ESC/POS bruto a impressoras instaladas no Windows (Epson, Bematech, Elgin, POS) sem abrir popup do navegador, suportando corte de guilhotina (`GS V 1`) e pulso de gaveta RJ12 (`ESC p 0 25 250`).
  3. **Fallback Browser (`@page`):** preview na tela e impressao via navegador para A4, PDF ou dispositivos sem impressora direta configurada.
- **Ergonomia de Balcao:** botao de 1 clique "Imprimir OS" no header do card/modal e switch opcional de impressao automatica ao abrir ou quitar OS.

### Pilar 4: Zero IA Externa Complexa + Plug-in Opcional de IA Local
- Nenhuma dependencia de Gemini, OpenAI ou chaves em nuvem. Todas as analises de BI, DRE, estoque e mensagens funcionam 100% offline por regras deterministicas.
- **Modulo Opcional (`ia_local_config`):** desligado por padrao. Em *Gestao > Ajustes > IA Local*, o usuario pode ativar e apontar para qualquer runtime local instalado na maquina ou LAN:
  - **Ollama** (`http://localhost:11434`, leitura automatica `/api/tags` para listar e trocar modelos em 1 clique).
  - **LM Studio / OpenAI-compatible** (`http://localhost:1234/v1`, leitura `/v1/models`).
- **Privacidade Estrita:** quando ativado, envia somente agregados numericos ou rascunhos sem PII (nunca CPF, telefone ou dados pessoais). Se o servidor local estiver desligado, degrada silenciosamente sem travar nenhuma tela.

### Pilar 5: Atualizacoes pela Internet via Git (GitHub Releases)
- Evolucao do `updater-service.js` para fluxo em 1 clique sem exigir Git instalado no computador do cliente:
  - **Publicacao (desenvolvedor):** dar `git tag vX.Y.Z && git push --tags`. Um workflow de GitHub Actions (ou script de release) gera o pacote `.zip` contendo apenas codigo permitido (`server.js`, `package.json`, `src/`, `public/`) + `manifest.json` com `version`, `notes`, `sha256` e `download_url`.
  - **Consumo (oficina):** ao abrir no Modo Gestao (ou clicar "Verificar Atualizacoes"), o servidor consulta o `manifest.json` / GitHub Releases API com timeout curto (4s) e sem bloquear se estiver offline. Havendo versao maior, exibe banner discreto no topo da Gestao com notas da versao e botao **"Atualizar Agora"**.
  - **Aplicacao Segura em 4 Passos:** (1) cria backup preventivo `.ctibkp` AES-256-GCM; (2) baixa o `.zip` e valida checksum SHA-256 + anti-path-traversal + bloqueio absoluto de qualquer escrita em `data/`; (3) executa `runPendingMigrations(db)`; (4) reinicia o processo Node graciosamente (quando iniciado pelo launcher com loop de restart ou servico).

### Pilar 6: Servidor Local LAN para Celular + Endereco/Porta Configuraveis + Blindagem
- Servidor HTTP + WebSocket `/ws` configuravel pelo usuario em *Gestao > Ajustes > Rede Local*:
  - **HTTP LAN padrao plug-and-play** (`http://192.168.x.x:<porta>`): conecta celular e tablet pelo navegador em segundos sem alertas de certificado autoassinado, com suporte a upload/camera WebP e atalho na tela inicial. (Suporte opcional a HTTPS local em `data/certs/` fica registrado em `INSIGHTS.md` para expansao futura.)
  - Escolha da **porta HTTP** (ex.: `3000`, `8080`), selecao de **interface de rede / IP preferencial** (entre os adaptadores fisicos detectados), alem de toggle mestre **Somente este PC (`127.0.0.1`)** vs. **Rede Local (`0.0.0.0`)**.
  - Geracao instantanea de **QR Code SVG** para pareamento do celular (`F7`).
- **Camadas de Protecao:**
  1. **Filtro RFC1918:** middleware aceita apenas requisicoes originadas de loopback ou faixas privadas (`127.0.0.1`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), bloqueando exposicao acidental na internet.
  2. **Dupla Barreira:** acesso via LAN exige primeiro o **PIN de Rede** (rate-limit de 5 erros -> bloqueio de 5 min, validacao `timingSafeEqual`, cookie `HttpOnly` assinado) e em seguida o **Login do Operador** com perfil (`BALCAO` ou `GESTAO`).
  3. **Painel de Dispositivos Conectados:** lista sessoes/IPs ativos na LAN com botao de **revogacao imediata em 1 clique**.

### Pilar 7: Backup Criptografado + Espelhamento Automatico em Nuvem (Opcao A)
- **Cofre Local (`.ctibkp`):** snapshot SQLite via `VACUUM INTO` + `PRAGMA integrity_check`, comprimido em gzip e criptografado localmente com **AES-256-GCM + AAD + PBKDF2-SHA256 (100.000 iteracoes)**. Nenhum dado legivel sai do PC.
- **Destino em Nuvem V1 — Opcao A (`mirror_dir`):** espelhamento automatico atomico do `.ctibkp` ja criptografado para a pasta sincronizada local escolhida pelo usuario (**Google Drive Desktop, OneDrive, Dropbox ou pendrive**), sem OAuth pesado e sem custo adicional. (Adaptadores diretos S3/R2 SigV4 e WebDAV ficam registrados em `INSIGHTS.md` para expansao futura.)
- **Politica de Execucao:** disparo automatico local + espelhamento ao fechar o caixa diario, backup incremental de midia WebP (`data/media/`), botao manual "Backup + Espelhar Agora" e indicador visual de status (`Espelhado`, `Sem pasta configurada`, `Falha no espelho`).

---

## 3. Arquitetura de UX, Revelacao Progressiva & Orcamento de Cliques

### 3.1 Separacao Clara: Modo Balcao vs. Modo Gestao

- **Modo Balcao (Tela Padrao do Expediente):**
  - Navegacao enxuta com apenas **5 areas**: `Atendimento`, `Bancada`, `Clientes`, `Caixa / PDV` e `Avisos WhatsApp`.
  - Oculta: BI/DRE, custos unitarios/CMP, margens de lucro, comissoes, contas a pagar, configuracao de reguas, auditoria, cofre/nuvem e atualizacoes.
  - Cards e tabelas mostram somente o necessario para atender, reparar, cobrar e entregar rapido.
- **Modo Gestao (Analise Passo a Passo):**
  - Libera barra/menu completo com: `BI & DRE`, `Catalogo, BOM & Kardex`, `Contas a Pagar & Projecao`, `Comissoes` (se `partners_mode_enabled = 1`), `Reguas WhatsApp & NPS`, `Operadores & Auditoria`, `Cofre & Nuvem`, `Impressora & Rede`, `IA Local` e `Atualizacoes`.
  - Permite inspecionar cada etapa, margens reais por servico, custo da nao-qualidade e historico de acoes por operador.

### 3.2 Orcamento de Cliques e Posicao Canonica de Botoes

| Acao Critica | Atalho | Limite de Cliques | Posicao & Comportamento Canonico |
| :--- | :--- | :--- | :--- |
| Abrir OS Express | `F4` | <= 3 acoes (< 30s) | Botao primario fixo no topo direito + card no Atendimento; telefone/cliente no topo, Spotlight de 1 linha, pagamento/sinal inline |
| Abrir OS Completa / Lote | `F4` | Revelacao progressiva | Segmented control no topo do modal (`Express` \| `Completo` \| `Lote`); campos raros recolhidos em secoes expansiveis |
| Avancar status na Bancada | `1..5` / clique | 1 clique | Botao contextual unico de proximo passo no card + barra de Undo (`Ctrl+Z`, 5s) |
| Imprimir comprovante / etiqueta | `P` | 1 clique | Botao direto no card da OS e no rodape de criacao/quitacao (dispara direto para impressora configurada) |
| Quitar e Entregar OS | `Enter` | 2 cliques | Ao tentar entregar com saldo > 0, abre modal de quitacao com PIX QR + troco rapido e conclui entrega atomicamente |
| Venda Direta PDV Express | `Ctrl+Y` | 2 cliques | Modal centralizado com Spotlight de produtos/OS, atalho de cedulas `[20][50][100]` e troco em tempo real |
| Registrar Retrabalho / Garantia | Menu OS | 2 cliques | Acao no prontuario ou menu da OS; herda armacao/cliente, exige causa raiz e zera cobranca |
| Buscar qualquer coisa | `Ctrl+K` | 1 atalho + texto | Spotlight global cruzando OSs, Clientes, Catalogo e Acoes rapidas |
| Trocar Modo Balcao/Gestao | Topo | 1 clique (+ PIN se Balcao) | Pill discreta no canto superior direito junto ao operador logado |

### 3.3 Matriz de Responsividade em 5 Viewports (Desde o Dia 1)

| Viewport | Faixa | Navegacao | Layout & Densidade |
| :--- | :--- | :--- | :--- |
| Celular | `< 768px` | Bottom Nav fixa (4 itens + `Mais`) | Coluna unica, tabelas viram `.list-card` verticais, botoes `>= 44px`, câmera nativa WebP, zero scroll horizontal |
| Tablet | `768px - 1024px` | Sidebar colapsada (`68px`) | Grid 2 colunas fluido, alvos de toque `>= 44px`, modais `94vw` |
| Monitor Quadrado | `1024px - 1280px` | Sidebar inicia colapsada (`68px`) | Tabelas ocultam colunas secundarias via classes de prioridade; modais `max-height: 92dvh` com scroll interno |
| Monitor Wide | `1366px - 1920px` | Sidebar expandida (`240px`) | Grid de 12 colunas completo, Kanban horizontal fluido |
| Monitor Ultrawide | `> 1920px` | Sidebar expandida (`240px`) | Container de leitura/formularios/dashboard limitado a `max-width: 1680px` centralizado; Kanban pode expandir ate `1960px` |

---

## 4. Arquitetura de Dados (SQLite) & Estrutura de Diretorios

### 4.1 Arvore de Diretorios Alvo (`FInal - 12-12/`)

```text
FInal - 12-12/
├── package.json
├── server.js
├── iniciar.bat
├── AGENTS.md
├── DESIGN.md
├── PLANO_MESTRE_FINAL.md
├── INSIGHTS.md
├── DEVLOG.md
├── data/                         # Isolamento total de dados mutaveis
│   ├── schema.sql
│   ├── seed.sql
│   ├── cti_oficina.db
│   ├── media/
│   └── backups/
├── src/
│   ├── db/                       # driver.js, database.js, migrator.js
│   ├── middleware/               # auth-session.js, lan-guard.js, idempotency.js
│   ├── routes/                   # auth, system, catalog, clients, os, cash, bi, whatsapp, printer
│   ├── services/                 # servicos de dominio coesos (<= 450/600 linhas)
│   ├── utils/                    # money.js, phone.js, pix-brcode.js, xlsx-lite.js, sigv4.js
│   └── ws/                       # sync-hub.js (com heartbeat 30s)
├── public/
│   ├── fonts/                    # Sora & JetBrains Mono locais (100% offline)
│   ├── css/                      # design-tokens.css, shell.css, responsive.css, views/, print.css
│   ├── js/                       # core/, modals/, views/, components/
│   └── index.html
└── tests/                        # suites node --test + audit-lines.js
```

### 4.2 Evolucao do Schema SQLite

Base consolidada das **17 tabelas da `17-11`** (`configuracoes`, `parceiros_tecnicos`, `clientes`, `catalogo_itens`, `ficha_tecnica_bom`, `combos`, `combos_itens`, `memoria_atributos`, `ordens_servico`, `os_itens`, `os_fotos`, `estoque_movimentacoes`, `caixa_sessoes`, `caixa_ledger`, `historico_consolidado_legado`, `whatsapp_templates`, `whatsapp_fila_logs`) somada a **5 novas tabelas essenciais**:
- `operadores` (autenticacao pessoal, senha PBKDF2, perfil `BALCAO`/`GESTAO`).
- `auditoria_acoes` (trilha imutavel de quem fez cada alteracao).
- `contas_pagar` (agenda de despesas fixas/recorrentes e baixa no caixa).
- `nps_respostas` (controle de NPS protetivo e alertas de contencao).
- `sistema_diagnosticos_logs` (caixa-preta de erros e telemetria).

E colunas incrementais em `ordens_servico`: `causa_raiz_retrabalho`, `custo_nao_qualidade`, `medida_aro_ponte_haste` (opcional) e `operador_criacao_id` / `operador_bancada_id`.

---

## 5. Roadmap Faseado de Execucao

- **Fase 0 — Governanca, Blueprint & Validacao de UX (Atual):**
  - Entregaveis: `PLANO_MESTRE_FINAL.md`, `AGENTS.md`, `DESIGN.md`, `INSIGHTS.md`.
  - Criterio de pronto: revisao e aprovacao do usuario antes da primeira linha de codigo.
- **Fase 1 — Fundacao, Banco, Auth/Auditoria & LAN Segura:**
  - Servidor Node + Express + HTTP/WS com heartbeat, SQLite `WAL` + migrator, `operadores` + `auditoria_acoes`, Tela de Boas-Vindas, PIN de Gestao, controle de sessoes LAN e `sistema_diagnosticos_logs`.
- **Fase 2 — Design System, 5 Viewports & App Shell:**
  - Fontes locais `Sora`/`JetBrains Mono`, 3 superficies + Motor YIQ, shell responsivo (Celular/Tablet/Quadrado/Wide/Ultrawide), separacao `Modo Balcao` vs. `Modo Gestao`, `ActionDialog`, `DirtyFormGuard`, `Floating Spring Pill`, `UndoManager` e `Spotlight`.
- **Fase 3 — Nucleo de Balcao & Impressao Adaptativa:**
  - Check-in Tri-Modal (`Express`/`Completo`/`Lote`), `Bancada` 3-Modos + Modo Foco Cirurgico + Regra 72h + Retrabalho/Garantia + `amendOrder`, `Clientes` + Prontuario 2 Zonas + Fotos WebP, Motor de Impressao Termica Adaptativa (`80mm`/`76mm`/`58mm`/`50x30mm`/`A4`) via TCP `9100`, USB RAW Windows e fallback browser.
- **Fase 4 — Nucleo Financeiro & Controladoria:**
  - Caixa em 3 Colunas, PDV Express (`Ctrl+Y`) com idempotencia, Fechamento Cego por cedulas, PIX BRCode, Contas a Pagar + Projecao 15 dias e Comissoes opcionais.
- **Fase 5 — Gestao, BI, WhatsApp & Plug-in IA Local:**
  - Catalogo/BOM/CMP/Kardex com Trava Flexivel, Combos, BI/DRE/ABC/Forecast + Importacao `CTI2025.xlsx` + Export PDF/XLSX/CSV, WhatsApp Anti-Ban + 6 Reguas + NPS Protetivo + Bloqueio Linha Fixa, e Plug-in opcional de IA Local (Ollama / LM Studio).
- **Fase 6 — Soberania, Nuvem (Mirror), Auto-Updater & Homologacao Final:**
  - Cofre AES-256-GCM + espelhamento automatico em pasta sincronizada de nuvem (`mirror_dir`: Drive Desktop, OneDrive, Dropbox), Auto-Updater via GitHub Releases, suite completa `node --test`, auditoria de linhas (`<= 600`) e checagem visual nos 5 viewports.
