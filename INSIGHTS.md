# INSIGHTS.md - Radar de Melhorias e Otimizacoes Futuras

Documento vivo regido pela **Regra 7** de `AGENTS.md`. Ideias uteis descobertas durante a implementacao que estejam fora do escopo imediato devem ser registradas aqui de forma objetiva, deduplicada e sem emojis, mantendo as entregas enxutas.

---

## Itens Pendentes para Planejamento Futuro

- **Upload direto S3/R2 (AWS SigV4) e WebDAV para `.ctibkp`:** Permitir envio direto do cofre criptografado para buckets S3-compativeis (Cloudflare R2, Backblaze B2, MinIO) ou servidores WebDAV (Nextcloud, pCloud) sem depender de pasta sincronizada local no Windows (`mirror_dir`).
- **HTTPS Local Opcional (`data/certs/`):** Suporte opcional a certificado local (ex.: via `mkcert`) para habilitar instalacao completa de Service Worker PWA em dispositivos moveis acessando via IP na rede local.

---

## Itens Resolvidos

- **Unificacao da Aba Lateral Gestao em Hub Unico de Configuracoes:** Consolidados os modulos administrativos (`Geral & Impressora`, `Operadores & Auditoria`, `Rede LAN & Celular`, `Cofre & Atualizacoes`, `Diagnostico Sistema`) em uma unica entrada lateral `Configuracoes` com barra de sub-abas responsiva, atalhos no Spotlight (`Ctrl+K`) e compatibilidade para links antigos (`#rede`, `#cofre`, `#operadores`, `#ajustes`, `#diagnostico`).
