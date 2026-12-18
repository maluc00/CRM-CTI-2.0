# INSIGHTS.md - Radar de Melhorias e Otimizacoes Futuras

Documento vivo regido pela **Regra 7** de `AGENTS.md`. Ideias uteis descobertas durante a implementacao que estejam fora do escopo imediato devem ser registradas aqui de forma objetiva, deduplicada e sem emojis, mantendo as entregas enxutas.

---

## Itens Pendentes para Planejamento Futuro

- **HTTPS Local Opcional (`data/certs/`):** Suporte opcional a certificado local (ex.: via `mkcert`) para habilitar instalacao completa de Service Worker PWA em dispositivos moveis acessando via IP na rede local.
- **Personalizacao de Campos na Nova OS (Inspirado em `ModalCampos` da `Oficina 2`):** Permitir ocultar blocos opcionais do formulario Completo (ex.: medida, localizador, estado de lentes, coleta/entrega) em Configuracoes > Geral para acelerar ainda mais o balcao de alto volume.

---

## Itens Resolvidos

- **Limpeza de Codigo Morto da Antiga Central F9 & Arquitetura Sidebar-First (`app.js`, `app-shell-helpers.js`, `shell.css`):** Removida `openPreferencesF9Modal`, eliminada a barra superior no desktop (`>= 768px`) e movidos atalhos rapidos, configuracoes (no rodape da sidebar) e menu do operador (acima da pilula LAN) para a barra lateral.

- **Sound Design Reativo via Web Audio & WebSocket + Correcao `sync:clients` (`audio-synth.js`, `state-sync.js`, `sync-hub.js`):** Corrigido bug silencioso em `state-sync.js` que filtrava `ws:clients` em vez de `sync:clients` (fazendo eventos de presenca LAN recarregarem views desnecessariamente). Criado sintetizador zero-dep (`CTI_AUDIO`) conectado a entrada na rede LAN, OS `PRONTO`, nova OS, recebimento no Caixa/PDV e scanner USB, com interruptor e botoes de teste em Configuracoes > Geral.

- **Upload direto S3/R2 (AWS SigV4) e WebDAV para `.ctibkp`:** Implementado na Onda 3.5 (`cloud-upload-service.js`), junto ao Cofre duplo em 2 pastas (`automaticos/` e `manuais/`), backup completo com fotos e staging de atualizacoes em segundo plano.
- **Unificacao da Aba Lateral Gestao em Hub Unico de Configuracoes:** Consolidados os modulos administrativos (`Geral & Impressora`, `Operadores & Auditoria`, `Rede LAN & Celular`, `Cofre & Atualizacoes`, `Diagnostico Sistema`) em uma unica entrada lateral `Configuracoes` com barra de sub-abas responsiva, atalhos no Spotlight (`Ctrl+K`) e compatibilidade para links antigos (`#rede`, `#cofre`, `#operadores`, `#ajustes`, `#diagnostico`).
