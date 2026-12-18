# PLANO_REFINAMENTO_MODULOS.md - Homologacao Pre-Testes Modulo a Modulo

Documento vivo de desenvolvimento para consolidar UX, hierarquia visual, mascaras de entrada, logica de negocio e integridade de dados do **CTI Pro CRM** (`FInal - 12-12`) antes do envio para testes reais na oficina. Regido por `AGENTS.md` (zero emojis, `<= 600` linhas, SQLite Local-First, portugues acentuado).

---

## 1. Padrao Transversal de Entradas, Mascaras, Formatacao & Integridade (Front + Back)

Conflitos reais ja identificados no codigo atual que serao resolvidos de forma centralizada na **Fase 0** e auditados em cada modulo:
- **Busca de CPF/CNPJ mascarado vs. digitos puros (`src/services/clients-service.js`):** o banco grava `cpf_cnpj` formatado (`000.000.000-00`), mas `listClients` busca com `LIKE '%digits%'`. Sem remover `.`/`-`/`/`, buscar `123456` falha.
- **Validacao estrutural de CPF/CNPJ (`src/utils/phone.js`):** hoje `normalizeCpfCnpj` aceita qualquer sequencia de 11 ou 14 digitos (ex.: `00000000000` ou digito verificador invalido) sem checar digitos verificadores nem duplicidade.
- **Campos de dinheiro (`type="number"` espalhados no frontend):** aceitam formatos mistos (ponto/virgula), nao exibem mascara `R$ 0,00` ao digitar e cada view tem seu proprio `formatMoney()` sem separador de milhar (`R$ 1234,56` em vez de `R$ 1.234,56`).
- **Datas na interface:** exibicao em formato ISO (`2026-12-17`) em KPIs e tabelas operacionais onde o usuario espera `17/12/2026`.

### Regras Oficiais de Formatacao e Normalizacao

| Tipo de Dado | Mascara ao Digitar (Frontend) | Exibicao na Interface | Gravacao no Banco / Validacao Backend |
| :--- | :--- | :--- | :--- |
| **Telefone / WhatsApp** | `(00) 00000-0000` (11 dig.) ou `(00) 0000-0000` (10 dig.); preserva `+` internacional se iniciar com `+` | `(11) 98765-4321` com badge `Fixo` quando nao for celular | E.164 estrito (`+5511987654321`) via `normalizePhoneE164`; rejeita DDD invalido (`< 11`) e bloqueia duplicidade em `clientes` e `clientes_telefones` |
| **Documento (CPF / CNPJ)** | Alterna automaticamente conforme quantidade de digitos: ate 11 -> `000.000.000-00`; 12 a 14 -> `00.000.000/0000-00` (trava em 14 digitos) | `000.000.000-00` ou `00.000.000/0000-00` | `normalizeCpfCnpj` valida quantidade exata (11 ou 14) + digitos verificadores (modulo 11, rejeitando digitos repetidos); busca SQL normaliza pontuacao (`REPLACE`) para encontrar com ou sem mascara |
| **Dinheiro (BRL)** | Modulo central `CTI_FMT` com entrada estilo centavos ou decimal PT-BR (`1.234,56`) convertida com seguranca antes do envio | `R$ 1.234,56` via `CTI_FMT.formatBrl` (com `JetBrains Mono` e `tabular-nums`) | `parseMoney()` + `roundMoney()` em `src/utils/money.js` aceitando numero ou string PT-BR/EN limpa, rejeitando `NaN`, negativos indevidos e `Infinity`; triggers SQLite mantem `ROUND(x, 2)` |
| **Datas & Horas** | `<input type="date">` nativo para selecao ou mascara `DD/MM/AAAA` | `DD/MM/AAAA` e `DD/MM/AAAA HH:mm` via `CTI_FMT.formatDateBr` / `formatDateTimeBr` | Armazenamento canonico em ISO (`YYYY-MM-DD` / `YYYY-MM-DD HH:MM:SS`) no SQLite |
| **Percentuais & Qtd.** | Limites explicitos (`0` a `100%`, passo `0,1` ou `1`), bloqueando caracteres nao numericos | `12,5%` / `2 un.` | `Number.isFinite` + clamp de intervalo no backend |
| **CEP & Horarios** | CEP `00000-000` (8 digitos); Horario `HH:MM` (`00:00` a `23:59`) | `00000-000` / `08:30` | `normalizeCep` (8 digitos) e regex estrita de horario |
| **Chave PIX & Medidas** | Sanitizacao de espacos e caracteres invalidos conforme tipo (CPF, CNPJ, E-mail, Celular, EVP) | Chave limpa + QR Code EMVCo | Validacao CRC16-CCITT em `pix-brcode.js` |

---

## 2. Checklist Fixo de Homologacao por Modulo (Aplicar em TODA Fase)

1. **Sem redundancia de acoes:** eliminar botoes duplicados entre Topbar, Sidebar e cabecalho do modulo; manter 1 acao primaria destacada por bloco.
2. **Hierarquia & Agrupamento:** informacao critica de decisao rapida no topo; detalhes secundarios agrupados ou recolhidos; zero textos cortados ou quebrando em 2 linhas indevidamente.
3. **Entradas, Mascaras & Sanitizacao:** todos os inputs do modulo usando `CTI_FMT` / mascaras ao digitar + validacao correspondente no backend sem aceitar lixo ou formatos conflitantes.
4. **Logica & Fluxo Ponta-a-Ponta:** testar o reflexo nos modulos conectados (OS -> Estoque BOM -> PDV/Caixa -> WhatsApp -> DRE/BI) e garantir que cancelar/estornar desfaz saldos e estoque corretamente.
5. **Casos de Borda da Oficina:** caixa fechado, estoque zerado/negativo, telefone fixo no WhatsApp, duplo clique (`x-idempotency-key`), lista vazia, reconexao WebSocket e troca de perfis (`Balcao` vs `Gestao`, `OPTICAL_ONLY` vs `HYBRID`, `Solo` vs `Parceiros`).
6. **Portao Tecnico da Fase:** portugues acentuado revisado (zero emojis), desktop + tablet/quadrado + mobile sem quebra, `npm run audit` (`<= 600` linhas, zero emojis) e `npm test` 100% aprovado.

---

## 3. Plano Faseado de Refinamento (Fase 0 a Fase 11)

### Fase 0 — Base Transversal de Formatacao, Mascaras & Validacao (Front + Back)
- **Objetivo:** criar utilitario compartilhado `public/js/core/format-masks.js` (`CTI_FMT`: `formatBrl`, `parseMoneyInput`, `maskMoneyInput`, `maskPhoneBr`, `maskCpfCnpj`, `isValidCpfCnpj`, `maskCep`, `maskTimeHm`, `formatDateBr`, `formatDateTimeBr`, `bindInputMasks`) e registrar em `public/index.html`.
- **Backend:** endurecer `src/utils/phone.js` (digito verificador real de CPF/CNPJ modulo 11), `src/utils/money.js` (`parseMoney()` seguro para strings PT-BR/EN) e corrigir busca de CPF/CNPJ em `src/services/clients-service.js` ignorando pontuacao.
- **Testes:** adicionar testes unitarios de CPF/CNPJ (valido, invalido, repetido, busca com e sem pontuacao), telefone E.164 e `parseMoney` em `tests/`.
- **Pronto quando:** `CTI_FMT` disponivel em toda a aplicacao e 100% das validacoes de entrada protegidas no backend.

### Fase 0.5 — Blindagem Canonica Anti-Duplicidade (com/sem acento) & Governanca
- **Objetivo:** impedir duplicatas por variacao de acento, caixa ou espacos extras entre termos de catalogo, combos, atributos auto-aprendidos e agrupamentos do BI (`Mix de Materiais` e `Causas Raiz`), mantendo exibicao acentuada.
- **Implementacao:** `src/utils/text-canonical.js` (`cleanDisplayText`, `canonicalKey`, `preferAccentedLabel`), `CTI_FMT.canonicalKey`, `spotlight.js`, deduplicacao em `catalog-lookup-service.js`, `catalog-service.js`, `combo-service.js`, `bi-ops-quality-service.js`, `data/seed.sql` acentuado e migracao `1.3.0` em `src/db/migrator.js`.
- **Governanca & Backlog:** regras das Fases 0 e 0.5 consolidadas em `AGENTS.md` e criado `ACHADOS_POS_REFINAMENTO.md` para acumular otimizacoes e incongruencias ate o fim da Fase 11.

### Fase 1 — Casca Global, Navegacao & Acesso (`Auth`, `Sidebar`, `Topbar`, `Spotlight Ctrl+K`, `Preferencias F9`, `HUD`)
- **Arquivos-alvo:** `public/js/app.js`, `public/js/core/app-shell-helpers.js`, `public/js/core/spotlight.js`, `public/js/views/auth-screen.js`, `public/css/shell.css`, `public/css/modals-ui.css`.
- **Achados do print ja mapeados:**
  - Barra de busca na Topbar quebrando em 2 linhas ("Buscar cliente, OS, catalogo ou comando..."): ajustar largura/ellipsis em `shell.css` para manter 1 linha limpa.
  - Conflito de atalho na Sidebar: item `Atendimento` exibe `F4`, que na verdade abre `Nova OS` (`app.js` / `view-balcao.js`); corrigir exibicao de atalhos para refletir exatamente o comportamento real.
  - Reduzir repeticao entre botoes globais da Topbar (`PDV`, `Nova OS`) e cabeçalhos internos dos modulos.
  - Revisar acentuacao residual em `app.js` (`Modo Balcão`, `Modo Gestão`) e telas de Auth (`LAN_PIN`, `SETUP`, `LOGIN`), mascaras de PIN numerico e atalhos `F2..F9`, `Ctrl+K`, `Ctrl+Y`, `Ctrl+Z`, leitor USB e menu `Mais` no celular.
- **Pronto quando:** navegacao, busca global e autenticacao sem conflitos visuais ou de atalhos nos 5 viewports.

### Fase 2 — Atendimento & Cockpit (`#atendimento`)
- **Arquivos-alvo:** `public/js/views/view-dashboard.js`, `src/services/dashboard-service.js`, `public/css/balcao-views.css`.
- **Refinamentos previstos:**
  - Remover botoes redundantes do cabecalho (`Nova OS`, `PDV Express`, `Bancada` ja fixos na casca), mantendo acoes contextuais (`Imprimir Ultima`, `Atualizar`) e hierarquia clara.
  - Corrigir data ISO (`Finalizados em 2026-12-17`) no card `Entregas Hoje` e na fila para `DD/MM/AAAA` via `CTI_FMT.formatDateBr`.
  - Avaliar agrupamento entre os 4 KPIs de turno, a Fila Semaforica SLA (Urgentes / Prontos / Atrasadas) e o Bloco Executivo (`Modo Gestao`), testando `Avisar` WhatsApp, `Imprimir` e `Entregar/Quitar` em 1 clique.
- **Pronto quando:** leitura em 5 segundos no Balcao e Gestao sem duplicidade de botoes nem datas ISO.

### Fase 3 — Fluxo de OS & Impressao (`Check-in`, `Detalhe`, `Edicao`, `Fotos WebP`, `Impressora Termica`)
- **Arquivos-alvo:** `public/js/modals/modal-os-checkin.js`, `modal-os-detail.js`, `modal-os-amend.js`, `public/js/utils/webp-photo.js`, `thermal-printer.js`, `src/services/os-service.js`, `printer-service.js`.
- **Refinamentos previstos:**
  - Aplicar mascaras `CTI_FMT` em telefone inline, valores unitarios, descontos e taxa de entrega; validar `DirtyFormGuard` e autofoco `< 50ms`.
  - Testar os 3 modos do Check-in (`Express`, `Completo`, `Lote`), criacao inline no SpotlightSelect, edicao completa (`amendOrder`), `Aguardando Peca` + `Retomar Bancada`, fotos WebP (Antes/Depois + remover), `Garantia / Retrabalho` e `Cancelar OS` (estorno de BOM e caixa).
  - Conferir alinhamento e UTF-8 dos recibos em `80mm`, `76mm`, `58mm`, `50x30mm` e `A4` + personalizacao de blocos.
- **Pronto quando:** todo ciclo de vida da OS funciona ponta-a-ponta sem perda de foco/scroll nem divergencia de saldo/BOM.

### Fase 4 — Bancada de Producao (`#bancada`)
- **Arquivos-alvo:** `public/js/views/view-balcao.js`, `public/css/balcao-views.css`.
- **Refinamentos previstos:**
  - Revisar hierarquia e limpeza dos cards de OS (`Modo Balcao` enxuto vs `Modo Gestao` com margem/operador), datas em `DD/MM/AAAA` e valores `CTI_FMT.formatBrl`.
  - Validar `Kanban` (Drag-and-Drop + Undo 5s `Ctrl+Z`), `Lista`, `Modo Foco Cirurgico` (`J/K`, `1-4`, `Espaco`, `P`), destaque `Urgente` e alerta da regra das `72h`.
- **Pronto quando:** transicoes de estagio na bancada preservam scroll/filtro e respeitam Undo e quitacao com saldo pendente.

### Fase 5 — Clientes & Prontuario (`#clientes`)
- **Arquivos-alvo:** `public/js/views/view-clients.js`, `src/services/clients-service.js`, `src/routes/clients-routes.js`.
- **Refinamentos previstos:**
  - Aplicar mascaras ao digitar em Telefone (`(00) 00000-0000`), CPF/CNPJ (`000.000.000-00` / `00.000.000/0000-00`) e telefones secundarios, com feedback imediato de erro de digito verificador ou linha fixa.
  - Revisar organizacao em 2 colunas do Prontuario (LTV, garantias 90d, top servicos, historico legado, acoes `Nova OS` / `2a Via` / `Retrabalho`) e formatar datas de nascimento/OS para `DD/MM/AAAA`.
- **Pronto quando:** cadastro, edicao, busca sem acento e busca por CPF com ou sem pontuacao funcionam 100%.

### Fase 6 — Caixa em 3 Colunas & PDV Express (`#caixa`, `Modal PDV`, `Fechamento Cego`)
- **Arquivos-alvo:** `public/js/views/view-cash.js`, `public/js/modals/modal-pdv.js`, `modal-cash-close.js`, `public/js/utils/payment-widget.js`, `src/services/cash-service.js`, `pdv-service.js`.
- **Refinamentos previstos:**
  - Aplicar `CTI_FMT` nos campos monetarios (abertura, sangria/suprimento, recebimento parcial, dividido, troco, fechamento cego manual) e validar alinhamento das 3 colunas (`Especie`, `PIX`, `Cartao`) + datas em `DD/MM/AAAA`.
  - Testar baixa parcial/total, Split, PIX QR Code, teclas rapidas de troco, venda avulsa com baixa de estoque, estorno imutavel com justificativa, trava de caixa fechado e quebra/sobra no fechamento cego.
- **Pronto quando:** todo centavo do ledger bate com os 3 canais e nenhum erro de arredondamento ou caixa fechado passa sem tratamento claro.

### Fase 7 — WhatsApp & Mensagens (`#whatsapp`)
- **Arquivos-alvo:** `public/js/views/view-whatsapp.js`, `public/js/utils/wpp-tags-sim.js`, `src/services/whatsapp-crm-service.js`, `whatsapp-antiban-service.js`, `whatsapp-rulers-service.js`.
- **Refinamentos previstos:**
  - Revisar hierarquia das 4 abas (`Avisos da Bancada`, `Campanhas de Retorno`, `Historico`, `Modelos & API`), mascara `HH:MM` na janela comercial e validacao de intervalos em dias.
  - Testar semaforo anti-flood, bloqueio de fixo (`IGNORADO_FIXO`), reenvio, Estudio Spintax + simulador smartphone e fallback `wa.me`.
- **Pronto quando:** disparos, campanhas e edicao de modelos funcionam sem duplicidade ou erro com telefone fixo/API offline.

### Fase 8 — Catalogo, Ficha Tecnica BOM, CMP & Kardex (`#catalogo`)
- **Arquivos-alvo:** `public/js/views/view-catalog.js`, `src/services/catalog-service.js`, `combo-service.js`.
- **Refinamentos previstos:**
  - Aplicar `CTI_FMT` em precos, CMP e entradas monetarias de compra; formatar timestamps do Kardex para `DD/MM/AAAA HH:mm`.
  - Testar compra (CMP) recalculando automaticamente custo e margem dos servicos na Ficha BOM, ajuste manual auditado, combos, alerta de ruptura (trava flexivel) e filtragem de dominio (`OPTICAL_ONLY`, `HYBRID`, `CUTLERY_ONLY`).
- **Pronto quando:** custos, margens e movimentacoes do Kardex refletem exatamente entradas, baixas de OS e estornos.

### Fase 9 — Controladoria Financeira (`#contas-pagar` e `#comissoes`)
- **Arquivos-alvo:** `public/js/views/view-gestao-finance.js`, `src/services/payables-service.js`, `partners-commission-service.js`.
- **Refinamentos previstos:**
  - Aplicar `CTI_FMT` em valores, percentuais de comissao e telefone do parceiro; exibir vencimentos em `DD/MM/AAAA`.
  - Validar calculo do Semaforo de Liquidez 15 dias (`Caixa + OS a receber - Contas 15d`), recorrencia mensal automatica ao pagar, cancelamento, calculo `Sobre Bruto` vs `Liquido BOM` e trava anti-pagamento duplo.
- **Pronto quando:** fluxo projetado de 15 dias e acertos de parceiros fecham sem divergencia entre Balcao/Solo e Parceiros.

### Fase 10 — Super BI, DRE & Analise Historica (`#bi`)
- **Arquivos-alvo:** `public/js/views/view-bi.js`, `view-bi-widgets.js`, `public/js/utils/bi-charts.js`, `dashboard-svg.js`, `src/services/bi-*.js`.
- **Refinamentos previstos:**
  - Avaliar agrupamento nas 5 sub-abas (`DRE & Liquidez`, `ABC/Dispersao/What-If`, `Servicos & Qualidade`, `Battle Mode/Forecast/Churn`, `Usuario Historico`) para reduzir rolagem excessiva e melhorar leitura em notebook/wide/mobile.
  - Conferir matematica, legendas, datas `DD/MM/AAAA` e valores `R$ 1.234,56` nos graficos SVG (`Curva Acumulada + Break-Even`, `Cascata DRE`, `Mapa de Calor`, `Donut Materiais`, `Barras Battle Mode`, `Sazonalidade 12M`), simuladores (`Meta Reversa`, `Piso Mediana`, `What-If`), exportacoes (`PDF`/`XLSX`/`CSV`), importacao `CTI2025` e degradacao offline da IA Local.
- **Pronto quando:** numeros do DRE/BI batem com o Caixa/OS e todos os graficos e exportacoes estao legiveis e coerentes.

### Fase 11 — Hub de Configuracoes, Backup & Prontidao para Testes (`#configuracoes` + Release)
- **Arquivos-alvo:** `public/js/views/view-gestao.js`, `view-gestao-config.js`, `view-gestao-vault.js`, `view-gestao-updater.js`, `public/js/core/diagnostic-telemetry.js`, `iniciar.bat`, `scripts/build-release-zip.js`.
- **Refinamentos previstos:**
  - Validar as 5 sub-abas (`Geral & Impressora`, `Operadores & Auditoria`, `Rede LAN & Celular`, `Cofre & Atualizacoes`, `Diagnostico Sistema`), mascaras em taxas de cartao (`%`), chave PIX, porta LAN (`1024-65535`) e PIN (`4-8` digitos).
  - Testar ciclo real de backup `.ctibkp` (rapido e completo), restauracao com `pre-restore`, revogacao de sessao LAN, `Ctrl+Shift+D` e inicializacao limpa em banco zerado (`iniciar.bat` / `npm run release:zip`).
- **Pronto quando:** `PRAGMA integrity_check = ok`, `npm run audit` OK, `npm test` 100% verde, pacote release gerado e `DEVLOG.md` atualizado.

---

## 4. Quadro de Acompanhamento

| Fase | Escopo | Status | Observacoes |
| :--- | :--- | :--- | :--- |
| Fase 0 | Mascaras, formatacao BRL/CPF/CNPJ/Tel/Data & sanitizacao Back | Concluida (2026-12-17) | `CTI_FMT` (`format-masks.js`), `parseMoney`, DV CPF/CNPJ, busca sem mascara e `tests/phase0-masks-integrity.test.js` |
| Fase 0.5 | Chave canonica anti-duplicidade com/sem acento + regras no `AGENTS.md` | Concluida (2026-12-17) | `text-canonical.js`, migracao `1.3.0`, `seed.sql` acentuado, `ACHADOS_POS_REFINAMENTO.md` |
| Fase 1 | Casca global (`Auth`, `Sidebar`, `Topbar`, `Ctrl+K`, `F9`, `HUD`) | Concluida (2026-12-17) | Busca 1 linha, conflito `F4` removido, lupa mobile, trava anti-duplo-clique no Auth |
| Fase 2 | Atendimento & Cockpit (`#atendimento`) | Concluida (2026-12-17) | Cabecalho enxuto, datas `DD/MM/AAAA`, `CTI_FMT` nos SVGs, busca canonica sem acento, sem badges duplicados e bloqueio de fixo no `Avisar` |
| Fase 3 | Fluxo de OS & Impressao (`Check-in`, `Detalhe`, `Edicao`, `WebP`, `ESC/POS`) | Concluida (2026-12-17) | Mascaras `CTI_FMT` em Check-in/Edicao, `Iniciar Bancada`, excluir foto WebP, morph DOM na edicao, anti-duplo-clique e Data/Obs/Desconto no recibo |
| Fase 4 | Bancada de Producao (`#bancada`) | Concluida (2026-12-17) | Cards Balcao vs Gestao, `CTI_FMT` nas datas/saldos, destaque Urgente/Garantia, trava de Drag-and-Drop em entregues, Modo Cirurgico com Anterior/Proxima e Kanban mobile |
| Fase 5 | Clientes & Prontuario (`#clientes`) | Concluida (2026-12-17) | Bloqueio de telefone ja usado como secundario, agrupamento canonico em Top 3 Servicos, feedback imediato de Fixo/CPF/CNPJ, prontuario com datas BR e debounce na busca |
| Fase 6 | Caixa em 3 Colunas & PDV Express (`#caixa`, `PDV`, `Fechamento`) | Concluida (2026-12-17) | Mascaras `CTI_FMT` no PDV/Caixa/Fechamento/Split, QR PIX dinâmico no Split, chip `10% PIX/Dinheiro` na venda balcao, busca de pendencia por telefone mascarado e datas/rotulos PT-BR |
| Fase 7 | WhatsApp & Mensagens (`#whatsapp`) | Concluida (2026-12-17) | Mascaras `HH:MM`/dias no Estudio, busca canonica + telefone no historico, datas BR, rotulos PT-BR completos, preservacao de foco e anti-duplo-clique nos disparos |
| Fase 8 | Catalogo, BOM, CMP & Kardex (`#catalogo`) | Concluida (2026-12-17) | `CTI_FMT` em precos/CMP/compras, Kardex `DD/MM/AAAA HH:mm`, rotulos PT-BR, virgula em quantidades, BOM reativo ao tipo e anti-duplo-clique |
| Fase 9 | Controladoria (`#contas-pagar` e `#comissoes`) | Concluida (2026-12-17) | `CTI_FMT` em moeda/CPF-CNPJ/telefone/datas, validacao real de vencimento no back, rotulos PT-BR, Custo BOM visivel e travas anti-duplo-clique |
| Fase 10 | Super BI, DRE & Analise Historica (`#bi`) | Concluida (2026-12-17) | `CTI_FMT` nos KPIs/SVGs/simuladores, datas BR, 2 colunas na DRE, dominio no Battle Mode e IA Local, meses PT-BR e travas anti-duplo-clique |
| Fase 11 | Configuracoes, Cofre, Updater & Release para Testes | Concluida (2026-12-17) | Mascaras LAN/taxas/PIN, datas BR, traducao de badges, travas anti-duplo-clique, boot limpo `ok`, `release:zip` e `DEVLOG.md` |
