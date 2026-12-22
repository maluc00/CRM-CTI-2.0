# CTI Pro CRM

Sistema de gestão para oficinas de óculos, com módulo opcional para afiação e cutelaria. Roda localmente em um computador da oficina (servidor Node.js + banco SQLite) e pode ser acessado pelo navegador do próprio PC ou por celulares e tablets na mesma rede Wi-Fi.

Não depende de internet nem de serviços em nuvem para funcionar. Internet só é usada, se o usuário quiser, para verificar atualizações, enviar mensagens por uma API de WhatsApp ou espelhar backups em uma pasta sincronizada.

## Sumário

- [Funcionalidades](#funcionalidades)
- [Requisitos](#requisitos)
- [Instalação e execução](#instalação-e-execução)
- [Primeiro acesso](#primeiro-acesso)
- [Acesso pelo celular (rede local)](#acesso-pelo-celular-rede-local)
- [Atalhos de teclado](#atalhos-de-teclado)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Banco de dados](#banco-de-dados)
- [Segurança](#segurança)
- [Backup e restauração](#backup-e-restauração)
- [Atualizações](#atualizações)
- [Impressão](#impressão)
- [Testes e auditoria](#testes-e-auditoria)
- [Documentação](#documentação)

## Funcionalidades

### Balcão (uso diário)

- **Atendimento e ordens de serviço:** abertura instantânea de OS (cache de catálogo em memória com invalidação via WebSocket) em três formatos (Express em uma linha, Completo e Lote), chips rápidos, `+ Novo Item` inline, câmera/observação rápida no modo `Express`, **`Salvar e Nova`** (`Ctrl+Shift+Enter`), edição completa pós-abertura com Spotlight e `10% PIX/Dinheiro`, busca/autocompletar por nome com proteção contra toque acidental no celular, pagamentos em múltiplas formas (`1x` a `12x`, taxa PIX opcional, split validado, troco preservado, sinal, cortesia e desconto editável), **Fila de Atenção** compacta paginada com **entrega/quitação em 1 clique** na linha de OS `PRONTO`, **KPIs acionáveis** (abrem a `Bancada` filtrada ou `Histórico` em `Hoje`), *"Ocultar hoje"*, e **cartão digital PNG tipográfico (2x Retina)** com abertura imediata e compartilhamento nativo no celular.
- **Bancada:** visualização em Kanban e Lista paginada com navegação **Ativas** e **Histórico** paginado, navegação por teclado (`J`/`K`/`V`/`F`) 100% local com scroll automático, clique no corpo do card para abrir o prontuário, botão **`Pagar`** direto em `FILA`/`BANCADA`, botão **`Avisar`** em `PRONTO`, idade compacta (`Hoje`, `2d`), avanço de status em um clique, desfazer em até 5 segundos (`Ctrl+Z`), **Modo Cirúrgico** em 2 colunas com barra de ações fixa no mobile e destaque para OS paradas.
- **Fluxo da OS:** `FILA` → `BANCADA` → `PRONTO` → `ENTREGUE`, com `CANCELADA` como saída a qualquer momento (`AGUARDANDO_PECA` preservado apenas para compatibilidade de dados legados).
- **Clientes:** cadastro sem duplicidade com telefone normalizado (E.164), atalho direto **`+ OS`** em 1 clique na lista (herdando o cliente), reutilização da última armação em 1 clique, detecção de linha fixa, busca sem acento, filtro de garantia ativa clicável no dossiê, badges manuais/automáticas (ocultáveis na lista), prontuário completo e fotos antes/depois comprimidas em WebP atualizadas *in-place*.
- **Caixa e PDV:** **Resumo do Turno** unificado em 1 card horizontal com quebra de taxas por modalidade (`Espécie`, `PIX`, `Débito`, `Crédito 1x`, `Parcelado 2x–5x / 6x+`), conferência otimista sem perder o scroll (`morphHtml`), histórico sob demanda, motor central de taxas (`1x–12x` + PIX opcional com snapshot imutável), venda avulsa e baixa de OS pelo PDV (`Ctrl+Y`) com **desconto rápido e `10% PIX/Dinheiro` na aba `Pendências`**, troco rápido inteligente, QR Code PIX local com cache/debounce (BRCode EMVCo), sangria, suprimento, estorno exato e fechamento cego por contagem de cédulas com navegação por `Enter`.
- **Avisos de WhatsApp:** fila focada em OS prontas e réguas de retorno (pós-venda, fim de garantia, reativação, aniversariantes), filtros locais instantâneos, histórico com busca isolada (`AbortController`), editor de mensagens com variações (spintax) e tags dinâmicas.

### Gestão (acesso restrito)

- **Fechamento & Resumo (dentro de Atendimento):** recortes **Semanal, Quinzenal, Mensal e Anual**, delta `% vs período anterior`, quebra de meios de pagamento e taxas, **Ranking de Serviços** sem duplicidades (nome canônico), tabela anual unificada (12 meses, trimestres e semestres), **Banco de Indicadores & Insights** determinísticos offline e **exportação em PDF**.
- **Super BI & DRE:** painel com 4 abas (`Visão & DRE`, `Preços & Cenários`, `Comparar & Previsão`, `Oficina & Dados`) mais `Resumo Anual`, custo da não-qualidade (retrabalho), curva ABC, ponto de equilíbrio, mapa de calor semanal, comparação entre períodos, simulador de reajuste, previsão em três cenários e exportação para PDF, XLSX e CSV.
- **Importação de histórico:** leitura de planilhas XLSX ou CSV para trazer o faturamento de anos anteriores para dentro do BI.
- **Serviços & Estoque:** serviços, produtos e insumos, ficha técnica (BOM) com custo médio ponderado, compra em lote atômica, combos inteligentes com margem real, galeria WebP e movimentações paginadas. Estoque baixo ou negativo gera alerta, mas não bloqueia o técnico.
- **Contas & DRE (linguagem humana):** abas **`O Que Pagar`** (com filtro por categoria), **`Extrato do Mês`** (com quebra de meios/taxas e **Exportar PDF**) e **`Oficina (Mais)`** (reposição sugerida pelo giro e manutenção preventiva de equipamentos), além da projeção de liquidez em 15 dias.
- **Comissões:** opcional, para oficinas que trabalham com parceiros técnicos.
- **Configurações (4 áreas limpas):** **`Minha Oficina`** (identidade, 5 temas curados + cor YIQ + cantos/densidade + opção por aparelho, impressora térmica e *Opções Avançadas*), **`Financeiro`** (chave PIX e tabela de taxas `1x–12x` + PIX), **`Equipe & Acesso`** (operadores/auditoria, rede LAN/QR e badges) e **`Backup & Sistema`** (backup em 1 clique + *Opções Avançadas* com nuvem, atualizações, simulador e diagnóstico SQLite).

### Módulos opcionais

- **Afiação e cutelaria:** desligado por padrão (`OPTICAL_ONLY`). Pode ser ativado como modo híbrido ou exclusivo nas configurações. Enquanto desligado, nada relacionado aparece na interface.
- **Envio automático de WhatsApp:** por padrão as mensagens abrem no `wa.me`. É possível configurar um conector de API (Evolution, Z-API, Meta Cloud API ou webhook), com janela de horário comercial, intervalo aleatório entre envios e bloqueio automático de telefones fixos.
- **Assistente de IA (Modo Gestão):** desligado por padrão. Suporta **IA Local** (Ollama / LM Studio) ou **API Externa** (**Gemini API** ou compatível com **OpenAI/OpenRouter/Groq**), com chave de API selada apenas no servidor, cache local de 30 min e auditoria prévia do contexto. Apenas totais agregados e insights anonimizados são enviados (zero nomes, telefones, CPFs ou CNPJs).

## Requisitos

- Windows 10 ou 11 (o inicializador `iniciar.bat` e a impressão USB são específicos do Windows; o servidor em si roda em qualquer sistema com Node.js).
- Node.js 22 LTS ou superior.

O projeto usa `better-sqlite3` quando o binário nativo está disponível e, caso contrário, o módulo `node:sqlite` embutido no Node.js. O `iniciar.bat` instala as dependências sem os pacotes opcionais, então nesse caso o driver usado é o `node:sqlite`, que exige Node.js 22 ou superior. O `package.json` declara Node 20 como mínimo, mas isso só vale se o `better-sqlite3` for compilado com sucesso.

## Instalação e execução

### Pelo inicializador (recomendado para a oficina)

1. Instale o Node.js 22 LTS.
2. Baixe ou clone este repositório.
3. Dê dois cliques em `iniciar.bat`.

O inicializador verifica se o Node.js está instalado, instala dependências na primeira execução (`npm install --omit=optional`) e abre uma central com opções diretas:

- **`[1]` Janela Própria (Modo App):** inicia o servidor na porta 3000 e abre em janela isolada do Edge/Chrome (`--app=`) sem barra de endereço nem abas (experiência de aplicativo desktop).
- **`[2]` Navegador Padrão:** inicia o servidor e abre no navegador comum.
- **`[3]` Servidor Silencioso:** inicia apenas o servidor no terminal (ideal para acesso somente por celulares/tablets na rede Wi-Fi).
- **`[4]` Auditoria + Testes:** executa `npm run audit` e `npm test`.
- **`[5]` Gerar Release ZIP:** audita, testa e gera o pacote + `manifest.json` em `releases/`.
- **`[6]` Pasta de Backups:** abre `data/backups/`.
- **`[7]` Reiniciar Servidor:** reinicia o servidor na porta configurada para aplicar alterações.

Também aceita argumentos diretos (ideal para criar um atalho na Área de Trabalho que abre direto sem passar pelo menu):

- `iniciar.bat app` — abre direto em janela isolada sem barra de navegador
- `iniciar.bat web` — abre direto no navegador padrão
- `iniciar.bat server` — sobe apenas o servidor silencioso
- `iniciar.bat test` — executa auditoria e testes
- `iniciar.bat release` — executa auditoria, testes e gera o ZIP em `releases/`
- `iniciar.bat restart` — reinicia o servidor na porta ativa

Quando uma atualização é aplicada pela interface (ou agendada para a próxima abertura), o servidor encerra com o código 75 e o `iniciar.bat` o reinicia automaticamente. Para usar outra porta, defina a variável de ambiente `PORT` antes de executar ou altere em Configurações > Rede LAN.

### Instalação limpa em um computador novo

Baixe o arquivo `cti-pro-crm-vX.Y.Z-instalador.zip` na página de **Releases** do GitHub, extraia em uma pasta dedicada (por exemplo `C:\CTI_Pro`, evitando pastas sincronizadas em nuvem para o banco ativo) e execute `iniciar.bat`.

### Pela linha de comando

```bash
git clone https://github.com/maluc00/CRM-CTI-2.0.git
cd CRM-CTI-2.0
npm install
npm start
```

Scripts disponíveis:

| Comando | Descrição |
| :--- | :--- |
| `npm start` | Inicia o servidor |
| `npm run dev` | Inicia o servidor e reinicia ao alterar `server.js` ou `src/` |
| `npm test` | Executa as suítes de teste (`node --test`) |
| `npm run audit` | Verifica limite de linhas por arquivo e ausência de emojis |
| `npm run release:zip` | Gera o pacote de atualização + `manifest.json` em `releases/` |
| `npm run release:installer` | Gera o pacote completo para instalação limpa em `releases/` |

## Primeiro acesso

Na primeira execução o banco é criado automaticamente em `data/cti_oficina.db` a partir de `data/schema.sql` e `data/seed.sql`. Não existe usuário ou senha padrão: a primeira tela pede o cadastro do operador gestor.

Depois disso, cada pessoa entra com login e senha próprios. Há dois perfis:

- **BALCAO:** vê apenas Atendimento, Bancada, Clientes, Caixa/PDV e Avisos de WhatsApp. Pode pedir liberação temporária da Gestão com o PIN de Gestão.
- **GESTAO:** alterna em um clique entre o Modo Balcão e o Modo Gestão.

## Acesso pelo celular (rede local)

1. No PC, abra Configurações > Rede LAN e ative o acesso pela rede local. O servidor passa a escutar em `0.0.0.0` em vez de apenas `127.0.0.1`.
2. Defina o PIN de Rede.
3. Pressione `F7` para exibir o QR Code e leia com a câmera do celular conectado ao mesmo Wi-Fi.

O QR Code já contém o PIN, então o celular entra direto na tela de login. Pelo celular é possível usar a câmera para anexar fotos à OS. Alterações feitas em qualquer dispositivo aparecem nos demais em tempo real via WebSocket, sem fechar formulários que estejam sendo preenchidos.

A conexão é HTTP simples dentro da rede local.

## Atalhos de teclado

| Atalho | Ação |
| :--- | :--- |
| `?` ou `F1` | Guia rápido de atalhos da tela atual |
| `/` | Focar busca da tela atual |
| `G` + letra | Navegação rápida (`A/B/C/X/W` e `I/E/P/,` na Gestão) |
| `Alt+A` / `Ctrl+Shift+I` | Assistente IA de Gestão (somente no Modo Gestão) |
| `F2` | Caixa |
| `F3` | WhatsApp |
| `F4` | Nova ordem de serviço |
| `F6` | BI (somente no Modo Gestão) |
| `F7` | QR Code para conectar celular |
| `F8` | Modo Foco |
| `F9` | Configurações (Modo Gestão) ou menu do usuário (Modo Balcão) |
| `Ctrl+K` | Busca global (OS, clientes, catálogo, comandos e barra de atalhos) |
| `Ctrl+Y` | PDV |
| `Ctrl+Enter` / `Ctrl+Shift+Enter` | Salvar/confirmar no modal ativo (`Ctrl+Shift+Enter`: Salvar e Nova OS) |
| `Ctrl+Z` | Desfazer a última mudança de status na bancada |
| `Esc` | Fecha o modal aberto (ou menus/popovers) |

Leitores de código de barras e QR Code USB são reconhecidos automaticamente.

## Estrutura do projeto

```text
.
├── server.js              Ponto de entrada: Express, WebSocket e montagem das rotas
├── iniciar.bat            Inicializador para Windows com reinício automático
├── package.json
├── data/
│   ├── schema.sql         Estrutura do banco
│   ├── seed.sql           Configurações e itens iniciais
│   ├── cti_oficina.db     Banco SQLite (criado na primeira execução, fora do Git)
│   ├── media/             Fotos das OS em WebP (fora do Git)
│   └── backups/           Arquivos .ctibkp (fora do Git)
├── src/
│   ├── db/                Driver SQLite, inicialização e migrações
│   ├── middleware/        Filtro de rede local, sessão e idempotência
│   ├── routes/            Rotas da API REST (/api)
│   ├── services/          Regras de negócio por domínio
│   ├── utils/             Dinheiro, telefone, PIX, criptografia, XLSX, ZIP
│   └── ws/                Hub de sincronização em tempo real
├── public/
│   ├── index.html
│   ├── css/               Tokens de design, layout e estilos por módulo
│   └── js/                Núcleo, telas, modais e utilitários do front-end
├── scripts/
│   └── build-release-zip.js
└── tests/                 Testes por fase e auditoria de linhas
```

O front-end é JavaScript puro, sem framework e sem etapa de build. O back-end tem apenas três dependências obrigatórias: `express`, `ws` e `qrcode`. Exportação de PDF/XLSX/CSV, leitura de planilhas, compactação ZIP e criptografia usam somente módulos nativos do Node.js.

## Banco de dados

O SQLite em `data/cti_oficina.db` é a única fonte de dados. O navegador não guarda cópia dos registros, apenas preferências de interface.

- Aberto com `journal_mode = WAL`, `foreign_keys = ON`, `synchronous = NORMAL` e `busy_timeout = 5000`.
- Checkpoint do WAL e `PRAGMA optimize` a cada 15 minutos.
- Migrações transacionais executadas automaticamente ao iniciar.
- O código da OS é gerado dentro de `BEGIN IMMEDIATE`, evitando duplicidade quando PC e celular criam OS ao mesmo tempo.
- O livro do caixa (`caixa_ledger`) e a trilha de auditoria (`auditoria_acoes`) são protegidos por triggers contra alteração e exclusão. Correções no caixa são feitas por lançamento de estorno.
- Tabelas operacionais usam exclusão lógica.
- Requisições de criação de OS, pagamentos, PDV e sangrias aceitam o cabeçalho `x-idempotency-key`, o que impede lançamentos duplicados por clique duplo.

A pasta `data/` nunca é sobrescrita por atualizações.

## Segurança

- **Somente rede privada:** o servidor recusa conexões que não venham do próprio PC ou de faixas privadas (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`).
- **Duas etapas para acesso remoto:** dispositivos da rede precisam primeiro do PIN de Rede e depois do login do operador. Cinco tentativas erradas de PIN bloqueiam o IP por 5 minutos.
- **Senhas e PINs:** armazenados com PBKDF2-SHA256 e salt individual. Nada é gravado em texto plano.
- **Sessão:** cookie `HttpOnly; SameSite=Lax` assinado com HMAC-SHA256.
- **Auditoria:** alterações em OS, caixa, estoque, clientes e configurações registram operador, ação, entidade e IP de origem.
- **Dispositivos conectados:** a tela de Rede LAN lista as sessões ativas e permite revogar qualquer uma.

## Backup e restauração

Os backups são arquivos `.ctibkp`, gerados com `VACUUM INTO`, verificados com `PRAGMA integrity_check`, compactados e criptografados com AES-256-GCM (chave derivada por PBKDF2-SHA256).

- Backup automático ao fechar o caixa e botão de backup manual.
- Espelhamento opcional para uma pasta sincronizada (Google Drive para Desktop, OneDrive, Dropbox ou pendrive). O arquivo já sai criptografado do PC.
- Backup incremental das fotos em `data/media/`.
- Retenção configurável.
- A restauração cria um backup preventivo antes de substituir o banco e aplica as migrações pendentes em seguida.

## Atualizações

O sistema verifica novas versões pelo GitHub Releases (informando `usuario/repositorio`) ou por um `manifest.json` em qualquer URL. Também aceita o envio manual de um `.zip` para instalação sem internet.

Ao detectar uma atualização em segundo plano, o sistema baixa e valida o SHA-256 sem interromper o atendimento, deixando o gestor escolher entre **Instalar Agora**, **Instalar na Próxima Abertura** ou **Decidir Depois**. Ao aplicar, o sistema:

1. cria um backup `pre-update`;
2. confere a assinatura SHA-256 e bloqueia escrita fora do projeto ou em `data/`, `*.db` e `*.ctibkp`;
3. extrai os arquivos atualizados e executa as migrações pendentes;
4. reinicia o servidor automaticamente (quando iniciado pelo `iniciar.bat`, código 75).

Sem internet, a verificação falha silenciosamente e o sistema continua funcionando.

### Publicando uma nova versão

1. Atualize o campo `version` em `package.json`, registre no `DEVLOG.md` e valide `npm run audit` e `npm test`.
2. Crie e envie a tag `vX.Y.Z` para o GitHub (`git tag -a vX.Y.Z -m "..." && git push origin main --tags`).
3. O workflow `.github/workflows/release.yml` executa auditoria e testes, gera os dois `.zip` (`release:zip` e `release:installer`) e publica automaticamente a GitHub Release com `sha256:` na descrição.

## Impressão

Comprovantes e etiquetas são gerados em ESC/POS com vias separadas (**Cliente Impressa**, **Cliente Digital/PNG**, **Oficina** e **Completa c/ Picote**) e formatos térmicos: **bobina de 80 mm, 76 mm ou 58 mm** e **etiqueta 50x30 mm** (com editor de composição, 3 presets em 1 clique e prévia com a última OS real ou cartão PNG).

Três formas de saída:

- **Rede/Wi-Fi:** envio direto para o IP da impressora na porta 9100. Funciona também quando o comando parte de um celular.
- **USB no Windows:** envio RAW pelo spooler do Windows (`src/utils/winspool-raw.ps1`), sem caixa de diálogo do navegador, com suporte a corte de papel e abertura de gaveta.
- **Navegador:** pré-visualização e impressão comum com `@page` dinâmico, usada para PDF ou quando não há impressora térmica configurada.

## Testes e auditoria

```bash
npm test
npm run audit
```

Os testes usam o executor nativo `node --test` (**23 suítes**: `phase0`–`phase6` e `wave1`–`wave13`). A auditoria verifica se nenhum arquivo passa de 600 linhas e se não há emojis no repositório.

## Documentação

| Arquivo | Conteúdo |
| :--- | :--- |
| [`AGENTS.md`](AGENTS.md) | Regras de arquitetura, segurança, releases e código do projeto |
| [`DESIGN.md`](DESIGN.md) | Sistema visual: temas, tipografia, cores, componentes e responsividade |
| [`DEVLOG.md`](DEVLOG.md) | Registro histórico do que foi entregue em cada versão |
