# PLANO_BI_DASHBOARD.md - Arquitetura de Evolucao: Dashboard & Super BI

Documento de planejamento tecnico e UX para implementacao na proxima iteracao do **CTI Pro CRM** (`FInal - 12-12`).  
Regido pelas regras de `AGENTS.md` e `DESIGN.md`: zero emojis, zero B2B, 100% SQLite Local-First, revelacao progressiva (**Balcao vs. Gestao**) e responsividade nos 5 viewports.

---

## 1. Contexto & Objetivo

Separar de forma cristalina o papel de cada tela de visao estrategica e operacional:

1. **Aba Dashboard (`#dashboard`):** leitura em 5 segundos do **agora / hoje**. O Balcao enxerga pulso de producao e SLA sem ver lucros/custos; a Gestao enxerga termometro de meta diaria, liquidez de 15 dias, gargalos e alertas acionaveis em 1 clique.
2. **Aba Super BI & DRE (`#bi`):** analise historica, comparativos multi-periodo (*Battle Mode*), DRE completa, dispersao/padronizacao de precos, simuladores *What-If*, SLA/Qualidade, Forecast e consumo dos dados historicos importados (`CTI2025.xlsx` -> usuario `historico`).

---

## 2. Diagnostico do Estado Atual (`FInal - 12-12`)

### 2.1 O que ja esta pronto e homologado
- **Backend existente (`src/services/`):**
  - `bi-analytics-service.js` + `bi-period-service.js`: DRE real (Receita Bruta, Taxas Cartao, Receita Liquida, Custo BOM, Nao-Qualidade/Retrabalho, Custos Fixos, Lucro Liquido Real), Curva ABC, Break-Even, Mapa de Calor semanal, Valor Hora, Simulador basico (`+R$/serv`), **Battle Mode** (comparativo multi-periodos no backend) e **Dispersao de Precos** (`min`, `mediana`, `media`, `max`).
  - `bi-forecast-service.js`: 3 cenarios de previsao (`conservador`, `realista`, `otimista`) e ruptura de insumos.
  - `bi-importer-service.js` + `cti-sheet-parser.js`: importacao `CTI2025.xlsx` / `.csv` para qualquer periodo vinculada ao usuario `historico` (Operador + Cliente LTV).
  - `bi-export-service.js`: exportacao zero-dep em **PDF**, **XLSX** e **CSV**.
  - `payables-service.js`: projecao de fluxo de caixa / semaforo de liquidez de 15 dias.
  - `local-ai-service.js`: plug-in opcional Ollama / LM Studio com `stripPii`.
- **Frontend existente (`public/js/views/view-bi.js`):**
  - Filtros de periodo (Mensal, Trimestre, Semestre, Anual, Todo Historico, Personalizado), 4 KPIs, 4 sub-abas (`DRE/Break-Even/Calor`, `Curva ABC + Simulador simples`, `Forecast/Ruptura`, `Usuario Historico`) e modal de importacao/IA.

### 2.2 Lacunas Identificadas para a Proxima Etapa
1. **Nao existe tela dedicada `#dashboard`:** hoje o operador cai direto em `#atendimento` (`view-balcao.js`), faltando uma visao executiva instantanea e uma fila semaforica SLA de bancada.
2. **Battle Mode ainda nao tem UI no `#bi`:** o backend ja calcula comparativos entre periodos (`2024 vs 2025 vs 2026`, mes contra mes), mas nao ha tela para comparar lados e deltas (`+X% / -X%`).
3. **Simulador de Dispersao/Mediana e What-If subaproveitados:** a tabela de dispersao (`Min | Mediana | Media | Max`) e o simulador de 3 sliders (`Preco %`, `Insumos %`, `Volume %`) ainda nao estao na UI.
4. **Falta Telemetria de Operacao, SLA & Qualidade:** tempo medio de bancada, taxa de ocupacao por estagio FSM, mix de materiais (`Acetato`, `Titanio`, `Metal`), taxa de cortesias e raio-X de causas de retrabalho.
5. **Falta Radar de Evasao (Churn > 90d) integrado ao `#whatsapp`:** cruzar clientes de alta recorrencia sem retorno com disparo rapido em 1 clique.

---

## 3. Mapa de Resgate das Versoes Anteriores

| Origem | Funcionalidade Resgatada | Onde Entra |
| :--- | :--- | :--- |
| **`Aplicacao CTI - 22-10`** | Studio KPIs com micro-sparklines, Fila Semaforica SLA (`< 2h` / atrasadas), Donut de Materiais, Gauge de Capacidade/Meta | `#dashboard` + `#bi` |
| **`Aplicacao CTI - 22-10`** | Simulador **What-If 3 Sliders** (`Reajuste Preco %`, `Custo Insumos %`, `Volume OS %` + Custos Fixos) | `#bi` (Aba 2) |
| **`Aplicacao CTI - 22-10`** | Alerta Preditivo de Clientes em Risco de Evasao (`> 90d`) + Ocupacao / Tempo Medio de Bancada | `#bi` (Abas 3 e 4) |
| **`CRM - Oficina - 17-11`** | **Battle Mode** multi-periodos (`2024 vs 2025 vs 2026`) com badges de delta (`is-up` / `is-down`) | `#bi` (Aba 4) |
| **`CRM - Oficina - 17-11`** | Simulador Interativo de **Dispersao & Piso na Mediana** (checkbox por servico + impacto mensal e anual x12) | `#bi` (Aba 2) |
| **`CRM - Oficina - 17-11`** | Metas Completas (Faturamento Mensal, Meta Diaria, Meta de OS, Ticket Medio, Horas/Dia) + Taxas Cartao | `#dashboard` + `#bi` |
| **`CRM - OFICINA` / `Oficina 2`** | Termometro Diario (`Hoje vs Meta`), Taxa de Cortesias, Simulador Reverso de Meta de Lucro e Liquidez 15 dias | `#dashboard` + `#bi` |

---

## 4. Projeto da Nova Aba: Dashboard (`#dashboard`)

A tela `#dashboard` obedece estritamente a **Revelacao Progressiva** (*Balcao vs. Gestao*) mantendo a mesma arquitetura de shell e zero ruido visual.

### 4.1 Camada 1 — Modo Balcao (Pulso Operacional do Dia)
Visivel para todos os operadores autenticados (sem exibir lucro, margem ou custos fixos):
- **4 KPIs Tabulares de Turno:**
  1. `Na Fila` (aguardando entrada em bancada).
  2. `Em Bancada` (pecas em reparo + `Aguardando Peca`).
  3. `Prontos p/ Retirada` (total + quantos aguardam aviso WhatsApp).
  4. `Entregas Hoje` (OS concluidas e entregues no expediente).
- **Fila Semaforica de SLA & Urgencias (1-clique):**
  - Lista compacta priorizando: (a) OS `URGENTE`, (b) prazo prometido vencido ou vencendo em `< 2h`, (c) OS paradas na bancada ha `>= 72h` (regra de 3 dias).
  - Acoes diretas na linha: `Abrir OS`, `Avancar Status` (com Undo 5s) ou `Chamar no WhatsApp`.
- **Faixa de Acoes Rapidas:** `Nova OS (F4)`, `PDV Express (Ctrl+Y)`, `Avisos WhatsApp (F3)`, `Imprimir Ultima OS (P)`.

### 4.2 Camada 2 — Modo Gestao (Cockpit Executivo)
Revelada automaticamente quando `activeMode === 'GESTAO'`:
- **Termometro Diario & Gauge de Meta Mensal:**
  - `Faturamento Hoje` (entradas liquidas do ledger hoje) vs `Meta Diaria` configurada, com barra de progresso e delta.
  - Gauge SVG semicircular de atingimento da `Meta Mensal` e projecao de fechamento do mes no ritmo atual.
- **Semaforo de Liquidez 15 Dias (`payables-service` + Caixa):**
  - Saldo atual em Caixa + Recebiveis de OS `PRONTO` menos Contas a Pagar dos proximos 15 dias (status `SAUDAVEL`, `ATENCAO` ou `DEFICIT`).
- **Mix de Meios de Pagamento (Hoje / Semana):**
  - Barras proporcionais de `PIX`, `Especie` e `Cartao (Debito/Credito)` com total de taxas absorvidas.
- **Painel de Alertas Acionaveis (3 cards clicaveis):**
  1. `Ruptura de Estoque` -> abre `#catalogo` filtrado em criticos.
  2. `Retrabalhos / Atrasos SLA` -> abre `#bancada` ou detalhe da OS.
  3. `Oportunidades WhatsApp (Garantia 80d / Reativacao)` -> abre `#whatsapp` na aba Campanhas.

### 4.3 Responsividade nos 5 Viewports
- **Celular (`< 768px`):** KPIs em grade 2x2, Fila SLA em cards empilhados com toque minimo `44px`, Termometro Diario em card unico.
- **Tablet (`768-1024px`) & Monitor Quadrado (`1024-1280px`):** grade 2 colunas para Cockpit + Fila SLA, zero overflow horizontal.
- **Wide (`1366-1920px`) & Ultrawide (`> 1920px`):** container ate `1680px`/`1960px` com grade 3-4 colunas sem esticar linhas de texto.

---

## 5. Projeto Evoluido da Aba: Super BI & Inteligencia (`#bi`)

Reorganizacao do `#bi` em **5 Sub-Abas Especializadas**, preservando os filtros globais de periodo (`Mensal`, `Trimestre`, `Semestre`, `Anual`, `Todo Historico`, `Personalizado`, filtro de Dominio em modo Hibrido) e botoes de exportacao (`PDF`, `XLSX`, `CSV`) + `IA Local`:

1. **Sub-Aba 1: DRE & Saude Financeira**
   - **Cascata DRE (Waterfall):** `Receita Bruta` -> `(-) Taxas Maquininha` -> `Receita Liquida` -> `(-) Custo BOM/Produtos` -> `(-) Custo Nao-Qualidade/Retrabalho` -> `Margem Contribuicao` -> `(-) Contas Pagas / Custos Fixos` -> `Lucro Liquido Real`.
   - **Curva Acumulada vs Meta + Break-Even:** grafico SVG com linha pontilhada do Ponto de Equilibrio e mensagem didatica de dias pagos.
   - **Simulador Reverso de Meta de Lucro:** input `Quero lucrar R$ X/mes` -> calcula `Faturamento necessario` e `Quantas OS/armacoes no ticket medio atual`.
   - **Mix de Pagamentos & Liquidez:** comparativo de entrada por meio de pagamento e peso real das taxas.

2. **Sub-Aba 2: Curva ABC, Pareto & Precificacao**
   - **Curva ABC & Pareto 80/20:** ordenacao por Receita e alternancia para **Lucro Liquido Real** (destacando servicos de alto faturamento mas margem baixa).
   - **Tabela de Dispersao de Precos (`Min | Mediana | Media | Max`):** identifica servicos cobrados abaixo do padrao com checkbox individual.
   - **Simulador de Padronizacao de Piso na Mediana:** slider `+R$ 0 a +R$ 25` + checkbox `Alinhar atendimentos abaixo da mediana`, exibindo impacto mensal e **Ganho Liquido Anual (x12)**.
   - **Simulador What-If Multi-Variavel (3 Sliders):** `Reajuste Tabela (%)`, `Oscilacao Custo Insumos (%)`, `Variacao Volume OS (%)` + `Custos Fixos (R$)`, comparando `Cenario Vigente` vs `Cenario Simulado`.

3. **Sub-Aba 3: Operacao, SLA & Qualidade**
   - **Mapa de Calor Semanal:** volume de OS e faturamento por dia da semana (identificando pico da oficina).
   - **Throughput & Gargalos da Esteira FSM:** tempo medio entre `FILA -> BANCADA -> PRONTO -> ENTREGUE`, quantidade parada por estagio e % de entregas dentro do prazo SLA.
   - **Mix por Material & Dominio (Donut SVG):** distribuicao (`Acetato`, `Titanio`, `Metal`, `Fio Nylon`, etc.; ou `Optica vs Afiacao` no modo `HYBRID`).
   - **Raio-X de Qualidade & Cortesias:** taxa de cortesias (`eh_cortesia = 1`), taxa de garantia/retrabalho (`eh_garantia = 1`), `custo_nao_qualidade` acumulado e ranking de `causa_raiz_retrabalho`.

4. **Sub-Aba 4: Battle Mode, Forecast & Retencao**
   - **Battle Mode Multi-Periodos:** seletores `Periodo A` vs `Periodo B` (ex: `Ano 2024` vs `Ano 2025` vs `Ano 2026`, ou `Mar/2025` vs `Mar/2026`), exibindo cards com deltas `%` em `Receita`, `Lucro`, `P.A`, `QNT` e `TMD` + grafico comparativo de barras.
   - **Sazonalidade 12 Meses (SVG):** evolucao mes a mes destacando melhor e pior mes do ano (usando dados ao vivo + usuario `historico`).
   - **Forecast & Ruptura de Estoque:** cenarios Conservador / Realista / Otimista e lista de insumos com `dias_restantes` e `sugestao_compra`.
   - **Radar de Risco de Evasao (Churn > 90d):** clientes recorrentes (`total_os >= 2` ou LTV alto) sem visita ha mais de 90 dias, com botao direto para disparar reativacao no `#whatsapp`.

5. **Sub-Aba 5: Historico (`CTI2025`) & Exportacoes**
   - Visao consolidada do usuario `historico` (`+5500000000001`), tabela auditavel de periodos importados (`2024`, `2025`, `2026+`), botao de importacao/reimportacao por intervalo de datas e central de exportacao `PDF / XLSX / CSV` + consulta `IA Local`.

---

## 6. Arquitetura Tecnica & Roteiro de Execucao (Proxima Interacao)

Todas as entregas respeitando o teto `<= 600` linhas por arquivo (alvo `220-400` linhas) e zero emojis:

### Etapa 1 — Backend Dashboard & Metricas Complementares
- Criar `src/services/dashboard-pulse-service.js` (~260 linhas):
  - `getOperationalPulse(db)` (KPIs do dia, fila SLA `< 2h` / `>= 72h`, atalhos de estado).
  - `getExecutiveCockpit(db)` (Faturamento Hoje vs Meta Diaria, Projecao do Mes, Liquidez 15d, Mix Pagamentos, Alertas Acionaveis).
- Criar `src/services/bi-ops-quality-service.js` (~250 linhas):
  - `getOpsAndQualityMetrics(db, query)` (Throughput FSM, Tempo Medio de Bancada, % SLA no prazo, Donut de Materiais, Taxa de Cortesias e Causas Raiz de Retrabalho).
  - `simulateWhatIfScenario(db, payload)` (3 sliders: Preco %, Insumos %, Volume % + Custos Fixos).
  - `simulateProfitGoalReverse(db, payload)` (Meta de lucro desejada -> Faturamento e OS necessarias).
- Atualizar `src/routes/bi-routes.js` expondo:
  - `GET /api/dashboard/pulse` (`requireOperator`, ocultando dados financeiros executivos quando `perfil !== 'GESTAO' && !gestaoElevated`).
  - `GET /api/bi/ops-quality` (`requireGestao`).
  - `POST /api/bi/simulate-whatif` e `POST /api/bi/simulate-profit-goal` (`requireGestao`).

### Etapa 2 — Frontend `#dashboard`
- Criar `public/js/utils/dashboard-svg.js` (~200 linhas): micro-sparklines, Gauge semicircular de meta mensal e Donut SVG de materiais/pagamentos.
- Criar `public/js/views/view-dashboard.js` (~330 linhas): renderizacao progressiva (Balcao vs Gestao), fila SLA com 1-clique + Undo 5s, WebSocket live refresh.
- Atualizar `public/css/dashboard.css` (ou `bi-catalog-wpp.css`), `public/js/views/view-balcao.js` (adicionar item `Dashboard` como primeira entrada ou alternavel com `#atendimento`), `public/js/app.js` e `public/index.html`.

### Etapa 3 — Upgrade do `#bi` (5 Sub-Abas)
- Criar `public/js/views/view-bi-widgets.js` (~350 linhas): modulos visuais do **Battle Mode**, **Simulador Dispersao/Mediana**, **What-If 3 Sliders**, **Waterfall DRE** e **Qualidade/SLA**.
- Atualizar `public/js/views/view-bi.js` (~360 linhas) e `public/js/utils/bi-charts.js` (adicionar barras comparativas de Battle Mode e sazonalidade 12 meses).

### Etapa 4 — Testes & Homologacao
- Criar `tests/phase7.test.js` (~260 linhas) cobrindo:
  - Isolamento de dados sensiveis em `GET /api/dashboard/pulse` (operador `BALCAO` recebe apenas dados operacionais; `GESTAO` recebe Cockpit completo).
  - `GET /api/bi/ops-quality` (tempo medio bancada, cortesias, retrabalhos, materiais).
  - `POST /api/bi/simulate-whatif` e `POST /api/bi/simulate-profit-goal`.
  - Integracao Battle Mode (`2024 vs 2025` com dados importados da `CTI2025.xlsx`).
  - Assets `/js/views/view-dashboard.js` e `/js/views/view-bi-widgets.js` retornando `200`, `npm test` **7/7** e `npm run audit` **100% <= 600 linhas e zero emojis**.

---

## 7. Checklist de Publicacao no GitHub (Hoje)

Antes de executar o push da pasta `FInal - 12-12`:
1. Confirmar `.gitignore` bloqueando `node_modules/`, `data/cti_oficina.db*`, `data/backups/`, `data/media/`, `releases/`, `*.log`.
2. Garantir `npm test` (6/6 verdes) e `npm run audit` (100% conforme).
3. Sequencia sugerida na pasta `FInal - 12-12`:
   - `git init` (se ainda nao inicializado) e `git branch -M main`
   - `git add .` e conferir `git status` (garantir que nenhum `.db` ou `.ctibkp` entrou no stage)
   - `git commit -m "feat: CTI Pro CRM definitivo (Fases 0-6, Hub Config e WhatsApp Unificado)"`
   - `git remote add origin https://github.com/<SEU_USUARIO>/<SEU_REPO>.git`
   - `git push -u origin main`
4. Apos subir no GitHub, para liberar atualizacoes futuras pelo **Auto-Updater** do proprio CRM (`Configuracoes > Cofre & Atualizacoes`):
   - Rodar `npm run release:zip`, criar uma tag `git tag v1.0.1 && git push --tags` e anexar o `.zip` gerado na Release do GitHub.
