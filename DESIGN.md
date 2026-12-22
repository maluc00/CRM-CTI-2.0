# DESIGN.md - Constituicao Visual, UX & Responsividade Multi-Viewport

Este documento define a identidade visual, ergonomia de balcao, orcamento de cliques e regras de responsividade para o **CTI Pro CRM**.

---

## 1. Estetica & Paleta de Superficies

A interface rejeita o visual cinza generico e combina o acolhimento de uma oficina artesanal com precisao tecnica:

- **Tema Claro (`warm-atelier`, padrao):**
  - Canvas: `#F8F6F0` (papel acetinado quente, sem branco estourado)
  - Card / Superficie: `#FFFFFF` com relevo *Double-Bezel* (`inset 0 1px 0 rgba(255, 255, 255, 0.9)` + sombra difusa)
  - Borda sutil: `#E5E0D8` | Texto primario: `#2D2824` | Secundario: `#6E675F`
  - Acento padrao: `#0F766E` (verde botanico) | Apoio: `#B45309` (ambar) e `#047857` (esmeralda)
- **Tema Escuro (`titanium-dark`):**
  - Canvas: `#131418` | Card: `#1A1B21` | Card elevado: `#1F2028`
  - Borda: `#2E3039` | Texto primario: `#F4F4F6` | Secundario: `#9A9DA8`
  - Acento padrao: `#14B8A6`
- **Modo Foco Universal (`F8`, `data-focus="true"`):**
  - Sobre tema claro: pergaminho desaturado (`#F4F3EE`) para leitura calma sem ruido cromatico.
  - Sobre tema escuro: **Preto Absoluto OLED (`#000000`)**, cards em `#0A0A0C` e tipografia em creme suave (`#FDFBF7`) para uso sob luminaria de bancada e solda laser.
- **Motor Anti-Quebra de Contraste (YIQ):**
  - Qualquer cor de acento personalizada pelo usuario passa pelo calculo de luminancia relativa:
    `Y = 0.299 * R + 0.587 * G + 0.114 * B`
  - Se `Y >= 155`, o texto sobre o acento assume `#121316`; caso contrario, assume `#FFFFFF`. O anel de foco recalcula automaticamente com alpha `0.16`.

---

## 2. Tipografia, Fisica de Movimento & Iconografia

- **Fontes Locais (`public/fonts/`, 100% offline):**
  - `Sora` (400, 600, 700) para interface, titulos e labels `.eyebrow` (`10px`, uppercase, `letter-spacing: 0.08em`).
  - `JetBrains Mono` (400, 600) com `font-variant-numeric: tabular-nums` obrigatorio em codigos de OS, valores monetarios, cronometros, medidas opticas e tabelas financeiras.
- **Movimento:**
  - Curva padrao *Apple Spring*: `cubic-bezier(0.16, 1, 0.3, 1)` (`250ms` a `320ms`).
  - *Micro-Haptic Press*: botoes principais comprimem suavemente (`scale(0.97)`) ao clicar.
  - Respeito integral a `@media (prefers-reduced-motion: reduce)`.
- **Iconografia Zero Emoji:**
  - Somente SVGs inline de traco fino (`1.5px` a `1.75px`, `currentColor`) e micro-LEDs geometricos de `6px`.

---

## 3. Padroes de Componentes & Ergonomia

- **Modais Centralizados:**
  - Todo fluxo de criacao, edicao, quitacao, fechamento ou configuracao abre em modal centralizado com `backdrop-filter: blur(10px)` e fundo `rgba(0, 0, 0, 0.45)`.
  - Anatomia obrigatoria: `.modal-header` fixo, `.modal-body` com scroll interno (`max-height: 92dvh`), `.modal-footer` fixo. Fechamento por `Esc` e clique no backdrop (exigindo `mousedown` e `click` iniciados e finalizados no proprio backdrop para evitar fechamento acidental ao arrastar selecao, e protegidos por `DirtyFormGuard` se houver alteracoes nao salvas). Trap global de `Tab` / `Shift+Tab` mantem o foco preso na janela ativa, e dialogos destrutivos (`danger: true`) focam inicialmente o botao **Cancelar**.
  - Autofocus no primeiro campo util em ate `50ms`.
- **Controles de Formulario:**
  - Proibido usar classe `.btn` em `<input>`, `<select>` ou `<textarea>`. Usar sempre `.form-control`, `.form-select` e `.form-group`.
  - Nenhum `alert()`, `confirm()` ou `prompt()` nativo do navegador; substituir sempre por `ActionDialog`.
- **Notificacoes & Undo:**
  - **Floating Spring Pill:** toast central inferior (`bottom: 1.5rem; left: 50%`) com `z-index` acima dos modais (`>= 10000`), respeitando `env(safe-area-inset-bottom)` no mobile, limite maximo de 3 toasts comuns simultaneos (preservando sempre o pill de Undo ativo) e sem bloquear cabeçalhos ou botoes de fechar.
  - **Undo Toast (`Ctrl+Z`):** barra regressiva de 5 segundos ao mover status na bancada, retendo o gatilho automatico de WhatsApp `PRONTO` ate o fim da janela ou confirmacao.
- **Spotlight Universal (`Ctrl+K`) & Combobox com Auto-Aprendizado:**
  - Busca instantanea por digito com navegacao `Seta Cima/Baixo`, `Enter` e `Esc`, oferecendo `+ Adicionar "[termo]"` inline para materiais, avarias e itens sem sair do modal ativo.

---

## 4. Revelacao Progressiva: Modo Balcao vs. Modo Gestao

| Aspecto | Modo Balcao (Expediente) | Modo Gestao (Analise) |
| :--- | :--- | :--- |
| Objetivo | Velocidade maxima, zero distracao, menos cliques | Auditoria, margem real, estoque, equipe e configuracoes |
| Navegacao Visivel | `Atendimento`, `Bancada`, `Clientes`, `Caixa / PDV`, `Avisos WhatsApp` | Tudo do Balcao + `BI & DRE`, `Catalogo/BOM/Kardex`, `Contas a Pagar`, `Comissoes` (se ativo), `Reguas/NPS`, `Auditoria`, `Cofre/Nuvem`, `Impressora/Rede`, `IA Local`, `Atualizacoes` |
| Dados nos Cards/Listas | Nome, telefone, status, prazo, valor/saldo e 1 botao principal de acao | Expoe custo BOM, margem liquida, causa raiz de retrabalho, operador responsavel e indicadores de ruptura |
| Formularios | Modo `Express` por padrao no Check-in; campos raros recolhidos | Edicao completa de Ficha Tecnica BOM, CMP, taxas, metas e regras |

---

## 5. Mapa de Atalhos & Orcamento de Cliques

- **Atalhos Globais:** `F2` Caixa/PDV, `F3` Central WhatsApp, `F4` Nova OS, `F6` BI (em Gestao), `F7` QR Code LAN, `F8` Modo Foco, `F9` Central de Preferencias, `Ctrl+K` Spotlight Global, `Ctrl+Y` PDV Express, `Ctrl+Z` Desfazer status (5s), `Ctrl+Enter` Salvar/Confirmar no modal ativo (`Ctrl+Shift+Enter` Salvar e Nova OS), `Esc` Fechar modal.
- **Atalhos de Bancada / Modo Foco Cirurgico:** `J`/`K` navegar cards visiveis (com scroll automatico), `1..3` mudar estagio (`FILA`/`BANCADA`/`PRONTO`), `P` imprimir OS direto, `W` comprovante PNG WhatsApp, `E` entregar/quitar, `V` alternar Kanban/Lista, `F` Modo Cirurgico, `Espaco`/`Enter` abrir prontuario da OS.
- **Leitor USB de Codigo de Barras/QR:** captura global de buffer rapido (`<95ms` entre teclas fora de inputs) abrindo direto a Quitacao (se `PRONTO` com saldo) ou Detalhe da OS.
- **Metas de Cliques:** OS Express `<= 3` acoes; avancar status `1` clique; imprimir OS `1` clique; quitar + entregar `2` cliques; venda PDV `2` cliques; alternar Balcao/Gestao `1` clique.

---

## 6. Responsividade Obrigatoria em 5 Viewports

1. **Celular (`< 768px`):**
   - Barra inferior fixa com 4 atalhos principais (`Atendimento`, `Bancada`, `Clientes`, `Caixa`) + drawer `Mais`.
   - Tabelas densas convertem-se em `.list-card` verticais (Topo: identificador + status; Meio: resumo; Base: botoes `>= 44px`).
   - Modais ocupam `100vw` / `96dvh`, zero scroll horizontal no `body`, input de camera direto para fotos WebP.
2. **Tablet (`768px - 1024px`):**
   - Sidebar colapsada em `68px` (somente icones com tooltip) ou gaveta sob demanda.
   - Grid de 2 colunas; alvos de toque minimos de `44x44px`; modais `min(92vw, 760px)`.
3. **Monitor Quadrado (`1024px - 1280px`, ex.: `1024x768`, `1280x1024`):**
   - Sidebar inicia **recolhida por padrao (`68px`)** para preservar area util horizontal (expansivel por clique).
   - Colunas secundarias de tabelas ocultas automaticamente via `.col-hide-compact` para evitar quebra ou scroll horizontal.
   - Modais respeitam `max-height: 92dvh` para caberem inteiros em `768px` de altura.
4. **Monitor Wide (`1366px - 1920px`):**
   - Sidebar expandida (`240px`) + grid de 12 colunas + Kanban horizontal fluido.
5. **Monitor Ultrawide (`> 1920px`):**
   - Container de leitura, formularios, tabelas e dashboard limitado a `max-width: 1680px` centralizado (`margin-inline: auto`), evitando fadiga visual e deslocamento longo de mouse; apenas o Kanban de bancada pode expandir ate `1960px`.

---

## 7. Impressao Termica Adaptativa (`80mm`, `76mm`, `58mm`, `50x30mm`, `A4`)

- O layout adapta largura, colunas de texto, alinhamento tabular e dimensao do QR Code ao perfil escolhido em *Gestao > Ajustes > Impressora*.
- **Comprovante de OS:** Via 1 (Envelope de Bancada com laudo tecnico + termo de risco em lentes frageis quando marcado) + linha de picote + Via 2 (Canhoto do Cliente com QR de rastreio e PIX).
- **Etiqueta `50x30mm`:** codigo da OS, nome resumido, servico/peca, localizador fisico e mini QR Code.
