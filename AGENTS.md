# AGENTS.md - Constituicao de Engenharia & Regras Inviolaveis

Este documento define as regras obrigatorias de arquitetura, seguranca, experiencia de uso e qualidade de codigo para o **CTI Pro CRM** na pasta `FInal - 12-12`. Nenhum codigo pode violar estas diretrizes.

---

## Regra 1: Modularidade e Teto de Linhas (Regra 450 / 600)

- **Faixa ideal:** arquivos `.js`, `.css`, `.html` e `.sql` devem operar entre **250 e 450 linhas**, com responsabilidade unica e alta coesao.
- **Teto maximo estrito:** **600 linhas** por arquivo. Ao atingir ~450 linhas, avalie decompor em submodulos coesos antes de acrescentar novas responsabilidades.
- **Sem fragmentacao artificial:** evite quebrar um modulo coeso em dezenas de micro-arquivos de 30 linhas apenas por burocracia.

---

## Regra 2: Zero Emojis ou Pictogramas Unicode

- E proibido usar emojis ou pictogramas Unicode em interface, botoes, cabecalhos, badges, alertas, graficos, toasts, logs, SQL, seeds ou documentacao.
- Toda iconografia utiliza exclusivamente **SVGs inline de traco fino** (`stroke-width: 1.5px` a `1.75px`, `stroke="currentColor"`, `fill="none"`) e **micro-LEDs CSS geometricos** (`6px`).

---

## Regra 3: Fonte Unica da Verdade & Isolamento de Dados

- **SQLite Central (`data/cti_oficina.db`):** hospedado pelo servidor Node.js local, aberto sempre com `PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, `PRAGMA synchronous = NORMAL` e `PRAGMA busy_timeout = 5000`.
- **Proibido banco paralelo no navegador:** nao duplicar colecoes operacionais em `IndexedDB` ou `localStorage`. O navegador guarda apenas preferencias leves de UI e sessao.
- **Sincronizacao LAN com trava Poka-Yoke:** eventos recebidos via WebSocket `/ws` respeitam obrigatoriamente `isInteractingWithModalOrForm()` — atualizacoes remotas nunca fecham modais nem apagam inputs em digitacao.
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

---

## Regra 5: Seguranca, Operadores, LAN & Auditoria

- **Autenticacao Pessoal:** senhas de operadores e senhas mestras usam PBKDF2-SHA256 com salt aleatorio (100.000 iteracoes) e comparacao `crypto.timingSafeEqual`. Proibido armazenar PIN/senha em texto plano ou criar backdoors hardcoded no codigo.
- **Sessoes e Perfis:** sessao via cookie `HttpOnly; SameSite=Lax` assinado em HMAC-SHA256. Acoes no banco gravam `operador_id` na tabela `auditoria_acoes`.
- **Blindagem LAN:** o servidor aceita conexoes apenas de loopback e faixas privadas RFC1918, aplica PIN de Rede com rate-limit (5 falhas -> bloqueio de 5 min), oferece troca de IP/porta e revogacao de dispositivos conectados em 1 clique.
- **Soberania de Backup:** arquivos `.ctibkp` sao sempre criptografados localmente em **AES-256-GCM + AAD** antes de gravar em disco ou enviar para qualquer destino em nuvem (Mirror, S3/R2 SigV4, WebDAV ou Webhook).

---

## Regra 6: UX, Ergonomia, Orcamento de Cliques & 5 Viewports

- **Fidelidade ao `DESIGN.md`:** temas *Warm Atelier*, *Titanium Dark* e *Modo Foco (`F8`)*; fontes locais `Sora` e `JetBrains Mono` (`tabular-nums`); Motor Anti-Quebra de Contraste (YIQ).
- **Revelacao Progressiva (`Modo Balcao` vs. `Modo Gestao`):** o expediente diario exibe somente Atendimento, Bancada, Clientes, Caixa/PDV e Avisos WhatsApp; o Modo Gestao (protegido por perfil ou PIN trocavel) libera BI/DRE, Catalogo/BOM/Kardex, Contas a Pagar, Comissoes, Reguas/NPS, Auditoria, Cofre/Nuvem, Impressora, IA Local e Updater.
- **Zero Beco Sem Saida e Zero Dialogos Nativos:** nenhum botao sem acao; proibido `alert()`, `confirm()` e `prompt()` nativos do browser (usar `ActionDialog`); formularios alterados sao protegidos por `DirtyFormGuard`; proibida classe `.btn` em `<input>`, `<select>` ou `<textarea>`.
- **Operacao por Teclado & Impressao Direta:** modais centralizados com autofocus `< 50ms`, fechamento por `Esc`, atalhos de balcao (`F2`, `F3`, `F4`, `F6`, `F7`, `F8`, `F9`, `Ctrl+K`, `Ctrl+Y`, `Ctrl+Z`) e impressao termica direta adaptavel (`80mm`/`76mm`/`58mm`/`50x30mm`/`A4`).
- **5 Viewports Nativos:** toda tela e modal deve funcionar sem scroll horizontal ou esmagamento em **Celular** (`<768px`), **Tablet** (`768-1024px`), **Monitor Quadrado** (`1024-1280px`), **Wide** (`1366-1920px`) e **Ultrawide** (`>1920px`, com largura maxima de leitura `1680px`).

---

## Regra 7: Disciplina de Escopo & Radar de Melhorias

- **Zero B2B:** nao reintroduzir faturamento em lote ou convenios B2B.
- **Dominio Opcional de Cutelaria:** `operation_mode` nasce em `OPTICAL_ONLY` (zero mencao a cutelaria na tela) e `partners_mode_enabled` nasce em `0` (Solo). O usuario ativa `HYBRID`/`CUTLERY_ONLY` ou Parceiros quando desejar.
- **IA Estritamente Opcional & Local:** nao adicionar SDKs ou APIs de IA em nuvem obrigatorias. O modulo opcional aceita apenas endpoints locais (Ollama / OpenAI-compatible local) sem envio de PII.
- **Controle de Escopo (`INSIGHTS.md` & `DEVLOG.md`):** ideias fora do escopo da tarefa atual sao registradas de forma enxuta em `INSIGHTS.md` sem inflar a entrega corrente. Alteracoes concluidas sao registradas em `DEVLOG.md` (rotacionado ao atingir 180 linhas).

---

## Regra 8: Portao de Validacao Antes de Concluir

Nenhuma fase ou entrega e considerada pronta sem comprovar:
1. Suite de testes automatizados (`node --test`) 100% aprovada com banco limpo/transacional.
2. Auditoria de linhas (`<= 600` linhas) e ausencia de emojis em todo o repositorio.
3. `PRAGMA integrity_check` OK e ausencia de rotas mortas ou botoes sem acao.
4. Verificacao visual e de layout nos viewports alvo (incluindo celular, quadrado e ultrawide).
