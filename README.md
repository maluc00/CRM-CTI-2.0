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
- [Documentação interna](#documentação-interna)

## Funcionalidades

### Balcão (uso diário)

- **Atendimento e ordens de serviço:** abertura de OS em três formatos (Express em uma linha, Completo e Lote), orçamentos, edição de OS já aberta com estorno e nova baixa de insumos, retrabalho e garantia vinculados à OS de origem com causa raiz obrigatória.
- **Bancada:** visualização em Kanban, lista ou cards, avanço de status em um clique, desfazer em até 5 segundos (`Ctrl+Z`), modo foco para o técnico e alerta de OS paradas após a entrega (regra das 72h, configurável).
- **Fluxo da OS:** `FILA` → `BANCADA` ↔ `AGUARDANDO_PECA` → `PRONTO` → `ENTREGUE`, com `CANCELADA` como saída a qualquer momento. Orçamentos são marcados por flag, não por status.
- **Clientes:** cadastro com telefone normalizado (E.164), detecção de linha fixa, busca sem acento, histórico do cliente, alerta de garantia e fotos de antes/depois comprimidas em WebP.
- **Caixa e PDV:** caixa separado em três colunas (dinheiro na gaveta, PIX e maquininha com bruto, taxa e líquido), venda avulsa e baixa de OS pelo PDV (`Ctrl+Y`), troco rápido, QR Code PIX gerado localmente (BRCode EMVCo), sangria, suprimento, estorno e fechamento cego por contagem de cédulas e moedas.
- **Avisos de WhatsApp:** lista de OS prontas e orçamentos pendentes para avisar o cliente, campanhas de retorno (pós-venda, fim de garantia, reativação, aniversariantes), histórico de envios e editor de mensagens com variações (spintax) e tags dinâmicas.

### Gestão (acesso restrito)

- **BI e DRE:** resultado do período, custo da não-qualidade (retrabalho), curva ABC, ponto de equilíbrio, mapa de calor semanal, comparação entre períodos, simulador de reajuste e previsão em três cenários. Exportação para PDF, XLSX e CSV.
- **Importação de histórico:** leitura da planilha `CTI2025.xlsx` (ou CSV) para trazer o faturamento de anos anteriores para dentro do BI.
- **Catálogo, ficha técnica e estoque:** serviços, produtos e insumos, ficha técnica (BOM) com custo médio ponderado, combos com margem real e kardex de movimentações. Estoque baixo ou negativo gera alerta, mas não bloqueia o técnico.
- **Contas a pagar:** despesas fixas e recorrentes, com projeção de caixa para os próximos 15 dias.
- **Comissões:** opcional, para oficinas que trabalham com parceiros técnicos.
- **Configurações:** operadores e auditoria, rede local e dispositivos conectados, impressora, cofre de backup, atualizações, diagnóstico do sistema e IA local.

### Módulos opcionais

- **Afiação e cutelaria:** desligado por padrão (`OPTICAL_ONLY`). Pode ser ativado como modo híbrido ou exclusivo nas configurações. Enquanto desligado, nada relacionado aparece na interface.
- **Envio automático de WhatsApp:** por padrão as mensagens abrem no `wa.me`. É possível configurar um conector de API (Evolution, Z-API, Meta Cloud API ou webhook), com janela de horário comercial, intervalo aleatório entre envios e bloqueio automático de telefones fixos.
- **IA local:** desligada por padrão. Aceita apenas servidores rodando na própria máquina ou na rede (Ollama ou LM Studio / compatível com OpenAI). Dados pessoais como CPF e telefone são removidos antes do envio.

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

Também aceita argumentos diretos (ideal para criar um atalho na Área de Trabalho que abre direto sem passar pelo menu):

- `iniciar.bat app` — abre direto em janela isolada sem barra de navegador
- `iniciar.bat web` — abre direto no navegador padrão
- `iniciar.bat server` — sobe apenas o servidor silencioso
- `iniciar.bat test` — executa auditoria e testes
- `iniciar.bat release` — executa auditoria, testes e gera o ZIP em `releases/`

Quando uma atualização é aplicada pela interface, o servidor encerra com o código 75 e o `iniciar.bat` o reinicia automaticamente. Para usar outra porta, defina a variável de ambiente `PORT` antes de executar ou altere em Configurações > Rede LAN.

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
| `npm run release:zip` | Gera o pacote de atualização em `releases/` |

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

A conexão é HTTP simples dentro da rede local. HTTPS local está registrado como melhoria futura em `INSIGHTS.md`.

## Atalhos de teclado

| Atalho | Ação |
| :--- | :--- |
| `F2` | Caixa |
| `F3` | WhatsApp |
| `F4` | Nova ordem de serviço |
| `F6` | BI (somente no Modo Gestão) |
| `F7` | QR Code para conectar celular |
| `F8` | Modo Foco |
| `F9` | Preferências |
| `Ctrl+K` | Busca global (OS, clientes, catálogo e ações) |
| `Ctrl+Y` | PDV |
| `Ctrl+Z` | Desfazer a última mudança de status na bancada |
| `Esc` | Fecha o modal aberto |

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

Envio direto para S3/R2 e WebDAV está registrado como melhoria futura em `INSIGHTS.md`.

## Atualizações

O sistema verifica novas versões pelo GitHub Releases (informando `usuario/repositorio`) ou por um `manifest.json` em qualquer URL. Também aceita o envio manual de um `.zip` para instalação sem internet.

Ao aplicar uma atualização, o sistema:

1. cria um backup `pre-update`;
2. baixa o pacote e confere o SHA-256;
3. extrai os arquivos bloqueando caminhos fora do projeto e qualquer escrita em `data/`, `*.db` ou `*.ctibkp`;
4. executa as migrações pendentes;
5. reinicia o servidor (quando iniciado pelo `iniciar.bat`).

Sem internet, a verificação falha silenciosamente e o sistema continua funcionando.

### Publicando uma nova versão

1. Atualize o campo `version` em `package.json`.
2. Execute `npm run release:zip`. O pacote e o manifesto são gerados em `releases/`, contendo apenas `server.js`, `package.json`, `iniciar.bat`, `src/`, `public/` e `scripts/`.
3. Crie a tag e a release no GitHub e anexe o `.zip` gerado.

## Impressão

Comprovantes e etiquetas são gerados em ESC/POS e se ajustam ao formato configurado: bobina de 80 mm, 76 mm ou 58 mm, etiqueta 50x30 mm ou folha A4.

Três formas de saída:

- **Rede/Wi-Fi:** envio direto para o IP da impressora na porta 9100. Funciona também quando o comando parte de um celular.
- **USB no Windows:** envio RAW pelo spooler do Windows (`src/utils/winspool-raw.ps1`), sem caixa de diálogo do navegador, com suporte a corte de papel e abertura de gaveta.
- **Navegador:** pré-visualização e impressão comum, usada para A4, PDF ou quando não há impressora térmica configurada.

## Testes e auditoria

```bash
npm test
npm run audit
```

Os testes usam o executor nativo `node --test` e estão organizados por fase de desenvolvimento (`tests/phase1.test.js` a `tests/phase6.test.js`). A auditoria verifica se nenhum arquivo passa de 600 linhas e se não há emojis no repositório.

## Documentação interna

| Arquivo | Conteúdo |
| :--- | :--- |
| [`AGENTS.md`](AGENTS.md) | Regras de arquitetura, segurança e código que todo contribuidor deve seguir |
| [`DESIGN.md`](DESIGN.md) | Sistema visual: temas, tipografia, cores, componentes e responsividade |
| [`PLANO_MESTRE_FINAL.md`](PLANO_MESTRE_FINAL.md) | Visão do produto, decisões de escopo e roadmap por fases |
| [`PLANO_BI_DASHBOARD.md`](PLANO_BI_DASHBOARD.md) | Especificação da próxima etapa: dashboard e evolução do BI |
| [`DEVLOG.md`](DEVLOG.md) | Registro do que foi entregue em cada fase |
| [`INSIGHTS.md`](INSIGHTS.md) | Melhorias identificadas e ainda não implementadas |
