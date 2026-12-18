# PLANO_CONTINUACAO_UI_UX.md - Retomada da Evolucao de Interface

Documento de passagem de bastao gerado em **2026-12-15** para retomar a evolucao de UI/UX do **CTI Pro CRM** (`FInal - 12-12`) exatamente de onde paramos, respeitando as regras atualizadas em `AGENTS.md`.

---

## 1. O Que Ja Foi Concluido e Validado

### 1.1 Governanca (`AGENTS.md` + Auditoria)

- `AGENTS.md` revisado com:
  - Liberacao de bibliotecas frontend leves e offline em `public/vendor/` (zero CDN externo, sem bundler pesado, compativeis com Auto-Updater ZIP).
  - Exigencia de **portugues correto com acentuacao** em toda a interface visivel ao usuario final (mantendo zero emojis/pictogramas).
  - Regra de atualizacao nao-destrutiva do DOM (preservar scroll, foco e selecao ativa).
  - Unificacao da entrada do Balcao (5 areas) + barra inferior mobile fixa com `Atendimento`, `Bancada`, `Clientes`, `Caixa` + `Mais`.
  - Obrigatoriedade de transicao acionavel na UI para `AGUARDANDO_PECA` e estados vazios visiveis no mobile.
- `tests/audit-lines.js` atualizado para isentar `public/vendor/` e `releases/`.

### 1.2 Onda 1 (Fluxos Criticos, Reatividade Cirurgica & Mobile)

- **DOM Morphing & Shell nao-destrutivo:** criado `public/js/core/dom-morph.js` e integrados `public/index.html`, `public/js/core/state-sync.js`, `public/js/app.js`, `public/js/core/app-shell-helpers.js`. Pings/status WebSocket, colapso da sidebar e troca de tema/F8 nao destroem `#view-container`.
- **Modais sem perda de foco/scroll:** `public/js/modals/modal-os-checkin.js`, `public/js/modals/modal-pdv.js` e `public/js/utils/payment-widget.js` convertidos para `CTI_DOM.morphHtml` + delegacao unica de eventos.
- **Cockpit unico & barra mobile corrigida:** `public/js/views/view-dashboard.js` e `public/js/views/view-balcao.js` unificados em 5 areas (`Atendimento`, `Bancada`, `Clientes`, `Caixa / PDV`, `WhatsApp & Mensagens`), mantendo `#dashboard` como alias. Botao **Avisar** na fila agora dispara `/api/whatsapp/send`, e **Imprimir** / **Entregar** funcionam em 1 clique.
- **FSM & Pagamento completo:** adicionado estagio `AGUARDANDO_PECA` na Bancada (cards/lista/Modo Cirurgico tecla `4`) e em `public/js/modals/modal-os-detail.js` (com motivo opcional + `Retomar Bancada` + `Marcar Pronto`), alem de `CTI_PAYMENT_WIDGET` na quitacao da OS.
- **Check-in & Mobile:** preview/remocao de fotos `ANTES` anexadas no Check-in; `env(safe-area-inset-bottom)` e alvos maiores em `public/css/shell.css`; barra A-Z horizontal no mobile em `public/css/balcao-views.css` e `public/js/views/view-clients.js`; estados vazios mobile + cards de turnos/historico em `public/js/views/view-cash.js` e `public/js/views/view-whatsapp.js`.

### 1.3 Onda 2 (Ergonomia, Busca Global & Kanban Drag-and-Drop)

- **SpotlightSelect com teclado:** `public/js/core/spotlight.js` agora suporta `ArrowUp`, `ArrowDown`, `Enter` (inclusive para `+ Adicionar "[termo]"`) e `Esc` (fecha so a lista sem fechar o modal).
- **Busca Global real (`Ctrl+K`):** `public/js/core/spotlight.js` + `public/js/core/app-shell-helpers.js` buscam em paralelo OS (`scope=all`), Clientes e Catalogo com debounce e `AbortController`.
- **Topbar & HUD contextual:** removida badge duplicada na Topbar em `public/js/app.js`; barra inferior de atalhos (`.keyboard-hud`) exibe atalhos da Bancada quando o usuario esta na Bancada.
- **Kanban Drag-and-Drop:** `public/js/views/view-balcao.js` + `public/css/balcao-views.css` suportam arrastar cards entre `FILA`, `BANCADA`, `PRONTO` e `ENTREGUE` com janela Undo 5s (ou modal de quitacao se houver saldo) + destaque `Urgente` e selecao `J/K` no Kanban.

**Estado atual validado:** `npm run audit` OK (129 arquivos <= 600 linhas, 0 emojis), `npm test` 11/11 suites passando, sintaxe JS de `public/js/` OK.

---

## 2. O Que Faltou (Onda 3 - Polimento Visual, Identidade & Fechamento)

Ao retomar em uma nova sessao, execute os itens abaixo nesta ordem:

### Passo 1 — Fontes Locais Offline (`public/fonts/`)

- Baixar e salvar em `public/fonts/` os arquivos `.woff2` de:
  - `Sora` (pesos `400`, `600`, `700`)
  - `JetBrains Mono` (pesos `400`, `600`, `700`)
- Adicionar declaracoes `@font-face` com `font-display: swap` no topo de `public/css/design-tokens.css` (ou `public/css/fonts.css` importado em `public/index.html`).
- Confirmar que a CSP em `src/utils/http-security.js` permite `font-src 'self'` (ja e local, validar no navegador).

### Passo 2 — Revisao Completa de Portugues Acentuado na Interface

- Revisar todos os textos visiveis ao usuario (titulos, subtitulos, botoes, labels, placeholders, toasts, dialogos e comprovantes UTF-8) para cumprir a **Regra 6** do `AGENTS.md` nos arquivos restantes:
  - `public/js/views/auth-screen.js`
  - `public/js/views/view-catalog.js`
  - `public/js/views/view-bi.js` e `public/js/views/view-bi-widgets.js`
  - `public/js/views/view-gestao.js`, `view-gestao-config.js`, `view-gestao-finance.js`, `view-gestao-vault.js`, `view-gestao-updater.js`
  - `public/js/modals/modal-os-amend.js`, `modal-cash-close.js`, `modal-os-detail.js` (linhas restantes), `modal-pdv.js` (toasts/titulos restantes)
  - `public/js/core/ui-dialogs.js`, `app-shell-helpers.js`, `diagnostic-telemetry.js`
  - `public/js/utils/wpp-tags-sim.js`, `thermal-printer.js`, `webp-photo.js`, `bi-charts.js`, `dashboard-svg.js`
- Manter identificadores internos, rotas, SQL e chaves JSON em ASCII.

### Passo 3 — Paridade Mobile nas Tabelas de Gestao & BI

- Adicionar blocos `.list-cards-mobile` + estado vazio visivel no celular (`< 768px`) nas telas que ainda usam apenas `table.data-table`:
  - `public/js/views/view-catalog.js` (`Servicos & BOM`, `Produtos & Insumos`, `Kardex`)
  - `public/js/views/view-gestao-finance.js` (`Contas a Pagar`)
  - `public/js/views/view-gestao-config.js` (`Caixa-Preta` no Diagnostico)
  - `public/js/views/view-bi.js` e `public/js/views/view-bi-widgets.js` (tabelas ABC, Historico, Dispersao, Churn e Ruptura)

### Passo 4 — Graficos SVG, Semantica CSS & Skeletons

- **SVGs (`public/js/utils/bi-charts.js` e `dashboard-svg.js`):**
  - Substituir `#B45309` hardcoded do label `Break-Even` por `var(--status-warn)` (garante contraste no `titanium-dark` e `F8 OLED`).
  - Melhorar posicionamento do rotulo `Break-Even` e adicionar `<title>` (tooltip nativo) nos pontos da Curva Acumulada e barras da Cascata DRE.
  - Evitar colisao de texto nos valores monetarios da Cascata DRE quando houver valores altos.
- **CSS & Estados de Loading (`public/css/design-tokens.css`, `modals-ui.css`):**
  - Usar tokens semanticos em `.btn-danger` e `.toast-pill` (melhor contraste da borda no tema escuro).
  - Introduzir classes utilitarias leves (`.stack-sm`, `.stack-md`, `.row-between`) e _skeletons_ simples de carregamento nas views principais para evitar salto visual (CLS).
  - Substituir qualquer `"x"` literal restante em botoes de remover (ex.: `view-clients.js` linha 171) por icone SVG `close`.

### Passo 5 — Portao Final de Validacao (Regra 8 do `AGENTS.md`)

1. Rodar `npm run audit` (100% <= 600 linhas fora `public/vendor/`, 0 emojis).
2. Rodar `npm test` (100% aprovado).
3. Rodar validacao visual no navegador (`chrome://inspect/#remote-debugging` ativo) em `1440x900`, `1024x768` e `390x844`, nos temas claro, escuro e F8 OLED, confirmando `0` erros de console e `0` overflow horizontal.
4. Registrar entrega final no `DEVLOG.md` (respeitando rotacao de 180 linhas).

---

## 3. Status da Entrega (2026-12-17)

- **Onda 3 concluida no codigo:** Passos 1 a 4 implementados integralmente e registrados em `DEVLOG.md`.
- **Portoes automatizados aprovados:** sintaxe JS (`public/js/`), `npm run audit` (`<= 600` linhas e 0 emojis), `npm test` (`11/11` suites) e smoke check HTTP/SQLite (`PRAGMA integrity_check = ok`, 12 `.woff2` servidos com `wOF2` e CSP `font-src 'self' data:`).
- **Pendencia externa (ambiente):** a vistoria automatizada via subagente `browser` (`chrome_devtools`) sofreu timeout porque `chrome://inspect/#remote-debugging` nao estava liberado no Chrome do ambiente; pode ser rodada posteriormente a qualquer momento.
