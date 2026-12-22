# AGENTS.md - Constituicao de Engenharia & Regras Inviolaveis

Este documento define as regras obrigatorias de arquitetura, seguranca, experiencia de uso e qualidade de codigo para o **CTI Pro CRM** na pasta `FInal - 12-12`. Nenhum codigo pode violar estas diretrizes.

---

## Regra 1: Modularidade, Teto de Linhas e Dependencias Offline

- **Faixa ideal:** arquivos `.js`, `.css`, `.html` e `.sql` autorais do projeto devem operar entre **250 e 450 linhas**, com responsabilidade unica e alta coesao.
- **Teto maximo estrito:** **600 linhas** por arquivo autoral. Ao atingir ~450 linhas, avalie decompor em submodulos coesos antes de acrescentar novas responsabilidades.
- **Sem fragmentacao artificial:** evite quebrar um modulo coeso em dezenas de micro-arquivos de 30 linhas apenas por burocracia.
- **Zero CDN externo em runtime:** fontes (`public/fonts/`), icones e bibliotecas de interface devem residir localmente dentro de `public/` para garantir operacao 100% offline na oficina.
- **Bibliotecas de Frontend (`public/vendor/`):** permitidas quando resolverem problemas reais de UI/UX melhor que codigo manual (ex.: *DOM morphing* para preservar foco/scroll, *drag-and-drop* no Kanban, graficos interativos no BI, mascaras), desde que sejam leves, armazenadas localmente em `public/vendor/` sem etapa pesada de *build* (*bundler*) e compativeis com o Auto-Updater ZIP. Arquivos de terceiros em `public/vendor/` ficam isentos da auditoria de linhas em `tests/audit-lines.js`.
- **Dependencias de Backend (`package.json`):** manter o servidor enxuto; caso uma nova dependencia de runtime seja indispensavel no servidor, e obrigatorio atualizar o `iniciar.bat` e o fluxo de atualizacao para garantir instalacao automatica em ambientes ja existentes.

---

## Regra 2: Zero Emojis ou Pictogramas Unicode

- E proibido usar emojis ou pictogramas Unicode em interface, botoes, cabecalhos, badges, alertas, graficos, toasts, logs, SQL, seeds ou documentacao.
- Toda iconografia utiliza exclusivamente **SVGs inline de traco fino** (`stroke-width: 1.5px` a `1.75px`, `stroke="currentColor"`, `fill="none"`) e **micro-LEDs CSS geometricos** (`6px`).
- **Acentuacao do portugues:** caracteres acentuados do portugues (`a, e, i, o, u` com acento, `c` cedilha, til, etc.) sao permitidos e **exigidos** na interface (ver Regra 6) e nao configuram violacao desta regra.

---

## Regra 3: Fonte Unica da Verdade, Isolamento & Atualizacao Nao-Destrutiva

- **SQLite Central (`data/cti_oficina.db`):** hospedado pelo servidor Node.js local, aberto sempre com `PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, `PRAGMA synchronous = NORMAL` e `PRAGMA busy_timeout = 5000`.
- **Proibido banco paralelo no navegador:** nao duplicar colecoes operacionais em `IndexedDB` ou `localStorage`. O navegador guarda apenas preferencias leves de UI e sessao.
- **Sincronizacao LAN e re-renderizacao nao-destrutiva:** eventos recebidos via WebSocket `/ws` respeitam obrigatoriamente `isInteractingWithModalOrForm()` — atualizacoes remotas nunca fecham modais nem apagam inputs em digitacao. Alem disso, atualizacoes de tela, filtros, chips e reconexoes devem atualizar apenas o trecho necessario do DOM (ou usar *DOM morphing* via `public/vendor/`), **preservando posicao de scroll, foco de teclado e selecao ativa**.
- **Isolamento da pasta `data/`:** banco SQLite, midias WebP (`data/media/`) e backups (`data/backups/`) residem exclusivamente em `data/`. Atualizacoes de codigo jamais tocam ou sobrescrevem `data/`.

---

## Regra 4: Invariantes Financeiras, de Estoque & Sequenciamento

- **Livro-Razao Imutavel (`caixa_ledger`):** triggers SQLite bloqueiam `UPDATE` e `DELETE`. Toda correcao exige um novo lancamento `ESTORNO` com `justificativa_estorno` obrigatoria e vinculo ao registro original.
- **Saldo dinamico e caixa aberto:** saldo devedor e calculado de forma deterministica (`ROUND(x, 2)` no SQLite e `roundMoney()` / `formatBrl()` no JS). Nenhum pagamento entra sem sessao de caixa `ABERTO`.
- **Soft Delete obrigatorio:** proibido `DELETE` fisico em `clientes`, `catalogo_itens`, `ordens_servico`, `caixa_sessoes`, `estoque_movimentacoes` e `operadores`. Utilize `ativo = 0` ou status terminal `CANCELADA`.
- **Sequenciamento atomico (`BEGIN IMMEDIATE`):** geracao de `codigo_os` e transacoes criticas que geram codigos sequenciais devem executar sob `BEGIN IMMEDIATE` para impedir colisoes simultaneas entre PC e celular.
- **Idempotencia contra duplo clique:** rotas de criacao de OS, recebimento, PDV e sangria validam chave de idempotencia (`x-idempotency-key`) e bloqueiam o botao durante o envio.
- **Trava Flexivel de BOM:** baixar insumos abaixo do estoque minimo ou negativo acende alerta visual de reposicao urgente, mas **jamais bloqueia** o tecnico de iniciar ou concluir uma OS na bancada.
- **Imunidade de OS Cancelada & Retrabalho:** OS `CANCELADA` exige motivo, estorna BOM e bloqueia faturamento. OS de garantia/retrabalho registra `os_origem_garantia_id`, exige causa raiz, tem receita `R$ 0,00` e contabiliza custo de insumos em `custo_nao_qualidade`.
- **Padronizacao de Entradas, Mascaras & Sanitizacao (Fase 0):** toda entrada de documento, telefone, dinheiro, data, CEP e horario usa `CTI_FMT` (`public/js/core/format-masks.js` / `data-mask`) no frontend e validacao central no backend (`parseMoney`, `normalizePhoneE164`, `normalizeCpfCnpj` com digito verificador modulo 11 e bloqueio de duplicidade, `normalizeIsoDate`, `sanitizePixKeyForEmv`). Buscas SQL de CPF/CNPJ devem normalizar pontuacao (`REPLACE`) e a UI deve exibir datas em `DD/MM/AAAA` e valores em `R$ 1.234,56`.
- **Chave Canonica Anti-Duplicidade com/sem Acento (Fase 0.5):** toda criacao, busca, auto-aprendizado e agrupamento analitico de texto livre (catalogo, combos, atributos, clientes e BI) deve comparar, deduplicar e agrupar via `canonicalKey()` (`src/utils/text-canonical.js`: espacos colapsados + NFD sem acento + minusculo), bloqueando duplicatas por variacao de acento/caixa e preservando a forma acentuada na exibicao (`preferAccentedLabel`).

---

## Regra 5: Seguranca, Operadores, LAN & Auditoria

- **Autenticacao Pessoal:** senhas de operadores e senhas mestras usam PBKDF2-SHA256 com salt aleatorio (100.000 iteracoes) e comparacao `crypto.timingSafeEqual`. Proibido armazenar PIN/senha em texto plano ou criar backdoors hardcoded no codigo.
- **Sessoes e Perfis:** sessao via cookie `HttpOnly; SameSite=Lax` assinado em HMAC-SHA256. Acoes no banco gravam `operador_id` na tabela `auditoria_acoes`.
- **Blindagem LAN:** o servidor aceita conexoes apenas de loopback e faixas privadas RFC1918, aplica PIN de Rede com rate-limit (5 falhas -> bloqueio de 5 min), oferece troca de IP/porta e revogacao de dispositivos conectados em 1 clique.
- **Soberania de Backup:** arquivos `.ctibkp` sao sempre criptografados localmente em **AES-256-GCM + AAD** antes de gravar em disco ou enviar para qualquer destino em nuvem (Mirror, S3/R2 SigV4, WebDAV ou Webhook).

---

## Regra 6: UX, Portugues Acentuado, Ergonomia & 5 Viewports

- **Fidelidade ao `DESIGN.md`:** temas *Warm Atelier*, *Titanium Dark* e *Modo Foco (`F8`)*; fontes locais `Sora` e `JetBrains Mono` em `public/fonts/` (`tabular-nums`); Motor Anti-Quebra de Contraste (YIQ).
- **Portugues Acentuado na Interface:** todo texto visivel ao usuario final (titulos, menus, botoes, labels, placeholders, badges, toasts, dialogos, alertas e comprovantes UTF-8) deve ser escrito em **portugues correto com acentuacao**. Chaves tecnicas, rotas, SQL e identificadores de codigo permanecem em ASCII.
- **Revelacao Progressiva (`Modo Balcao` vs. `Modo Gestao`):**
  - O expediente diario no Balcao exibe **5 areas principais** sem duplicidade de tela inicial: `Atendimento` (cockpit unico de entrada com KPIs do dia, busca rapida e fila de prontos/atencao), `Bancada`, `Clientes`, `Caixa / PDV` e `WhatsApp & Mensagens`.
  - No celular (`< 768px`), a barra inferior fixa exibe obrigatoriamente **`Atendimento`, `Bancada`, `Clientes`, `Caixa`** + drawer **`Mais`** (nunca deixando o Caixa fora da barra principal).
  - O `Modo Gestao` (protegido por perfil ou PIN trocavel) acrescenta o bloco executivo na tela inicial e libera `BI & DRE`, `Catalogo & BOM`, `Contas a Pagar`, `Comissoes` (se ativo) e `Configuracoes` (Operadores/Auditoria, Rede LAN, Cofre/Nuvem, Impressora, IA Local, Atualizacoes e Diagnostico).
- **Zero Beco Sem Saida, Zero Dialogos Nativos & Fluxos Completos:**
  - Nenhum botao sem acao; todo estagio ativo da FSM exibido na interface (`FILA`, `BANCADA`, `PRONTO`, `ENTREGUE` e saida `CANCELADA`) deve ter transicao acionavel (`AGUARDANDO_PECA` mantido apenas para compatibilidade de dados legados).
  - Proibido `alert()`, `confirm()` e `prompt()` nativos do browser (usar `ActionDialog`); formularios alterados sao protegidos por `DirtyFormGuard`; proibida classe `.btn` em `<input>`, `<select>` ou `<textarea>`.
- **Operacao por Teclado & Impressao Direta:** modais centralizados com autofocus `< 50ms`, fechamento por `Esc`, atalhos de balcao (`F2`, `F3`, `F4`, `F6`, `F7`, `F8`, `F9`, `Ctrl+K`, `Ctrl+Y`, `Ctrl+Z`), busca global real no Spotlight e navegacao completa por teclado (`Seta Cima/Baixo`, `Enter`, `Esc`) em comboboxes inline, alem de impressao termica direta adaptavel (`80mm`/`76mm`/`58mm`/`50x30mm`/`A4`).
- **5 Viewports Nativos & Paridade Mobile:** toda tela, tabela operacional e modal deve funcionar sem scroll horizontal ou esmagamento em **Celular** (`<768px`, com alvos `>= 44px` e `env(safe-area-inset-bottom)`), **Tablet** (`768-1024px`), **Monitor Quadrado** (`1024-1280px`), **Wide** (`1366-1920px`) e **Ultrawide** (`>1920px`, max `1680px` / Kanban `1960px`). Toda tabela com versao mobile (`.list-cards-mobile`) deve exibir também seu estado vazio no celular.

---

## Regra 7: Disciplina de Escopo & Radar de Melhorias

- **Zero B2B:** nao reintroduzir faturamento em lote ou convenios B2B.
- **Dominio Opcional de Cutelaria:** `operation_mode` nasce em `OPTICAL_ONLY` (zero mencao a cutelaria na tela) e `partners_mode_enabled` nasce em `0` (Solo). O usuario ativa `HYBRID`/`CUTLERY_ONLY` ou Parceiros quando desejar.
- **IA Estritamente Opcional & Zero PII:** nao adicionar SDKs ou APIs de IA em nuvem obrigatorias. O modulo opcional suporta endpoint local (Ollama / LM Studio) ou gateway externo opcional (Gemini / OpenAI-compatible) com chave selada apenas no servidor, enviando exclusivamente totais agregados e insights anonimizados (zero PII).
- **Controle de Escopo (`INSIGHTS.md` & `DEVLOG.md`):** ideias fora do escopo da tarefa atual sao registradas de forma enxuta em `INSIGHTS.md` sem inflar a entrega corrente. Alteracoes concluidas sao registradas em `DEVLOG.md` (rotacionado ao atingir 180 linhas).

---

## Regra 8: Portao de Validacao Antes de Concluir

Nenhuma fase ou entrega e considerada pronta sem comprovar:
1. Suite de testes automatizados (`npm test` / `node --test`) 100% aprovada com banco limpo/transacional.
2. Auditoria modular (`npm run audit`) aprovada: 100% dos arquivos autorais `<= 600` linhas (isentando `public/vendor/`) e zero emojis em todo o repositorio.
3. `PRAGMA integrity_check` OK e ausencia de rotas mortas ou botoes sem acao.
4. Verificacao visual e de layout em navegador nos viewports alvo (`1440x900`, `1024x768` e `390x844`), confirmando `0` erros no console e `0` overflow horizontal.

---

## Regra 9: Politica de Releases & Atualizacao Controlada pelo Usuario

1. **Nova versao e publicacao automatica:** toda nova release deve atualizar `"version"` no `package.json` (semver), passar em `npm run audit` e `npm test`, registrar no `DEVLOG.md` e subir uma tag `vX.Y.Z` no GitHub para o workflow `.github/workflows/release.yml` publicar automaticamente a GitHub Release com `sha256:` na descricao + pacote de atualizacao (`cti-pro-crm-vX.Y.Z.zip`) + instalador limpo (`cti-pro-crm-vX.Y.Z-instalador.zip`).
2. **Controle do usuario (nunca forcar reinicio em atendimento):** o Auto-Updater consulta o GitHub e baixa a nova release em segundo plano com validacao de `sha256` e protecao estrita da pasta `data/`. A instalacao nunca interrompe o expediente: o gestor sempre escolhe se quer **Instalar Agora**, **Instalar na Proxima Abertura** ou **Decidir Depois**.
