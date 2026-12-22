'use strict';

/**
 * DatabaseMigrator - Migrador transacional idempotente do esquema SQLite.
 */

const { canonicalKey, accentScore } = require('../utils/text-canonical');

const CURRENT_SCHEMA_VERSION = '1.9.0';

const STANDARD_CATALOG_ITEMS_V14 = [
  ['OPT-SRV-PLAQUETAS-RB', 'SERVICO', 'OPTICA', 'Troca de Par de Plaquetas Ray-Ban', 'Plaquetas Ray-Ban', 50, 4, 'PAR', 90, 20, 92, 'INS-OPT-PLAQUETA'],
  ['OPT-SRV-CRIATIVOS', 'SERVICO', 'OPTICA', 'Serviços Criativos e Adaptações Especiais', 'Serviços Criativos', 60, 4, 'UN', 90, 60, 68, null],
  ['OPT-SRV-LIMPEZA', 'SERVICO', 'OPTICA', 'Limpeza Ultrassônica e Higienização Geral', 'Limpeza Geral', 40, 1.5, 'UN', 30, 20, 86, null],
  ['OPT-SRV-HASTES-RB', 'SERVICO', 'OPTICA', 'Troca ou Recuperação de Hastes Ray-Ban', 'Hastes Ray-Ban', 110, 16, 'UN', 90, 60, 74, null],
  ['OPT-SRV-SOLDA-ACETATO', 'SERVICO', 'OPTICA', 'Solda e Restauração em Acetato', 'Solda Acetato', 60, 3.5, 'UN', 90, 60, 90, null],
  ['OPT-SRV-SOLDA-PECA', 'SERVICO', 'OPTICA', 'Solda com Reposição de Peça', 'Solda com Peça', 60, 5.5, 'UN', 90, 60, 82, 'INS-OPT-FLUXO'],
  ['OPT-SRV-RESTAURACAO', 'SERVICO', 'OPTICA', 'Restauração Completa de Armação', 'Restauração', 350, 45, 'UN', 180, 1440, 34, null],
  ['CUT-SRV-STALEKS', 'SERVICO', 'CUTELARIA', 'Afiação de Alicate Staleks', 'Afiação Staleks', 45, 1.5, 'UN', 30, 30, 96, null],
  ['CUT-SRV-OUTROS', 'SERVICO', 'CUTELARIA', 'Afiação de Alicate (Outros Modelos)', 'Afiação Outros', 15, 0.8, 'UN', 30, 20, 88, null]
];

const STANDARD_PRICE_UPDATES_V14 = [
  ['OPT-SRV-MOLA', 45, 50, null, null],
  ['OPT-SRV-PLAQUETAS', 20, 15, null, null],
  ['OPT-SRV-CHARNEIRA', 60, 50, null, null],
  ['OPT-SRV-PARAFUSO', 15, 10, null, null],
  ['OPT-SRV-HASTE', 65, 100, null, null],
  ['OPT-SRV-PONTEIRAS', 30, 45, null, null],
  ['OPT-SRV-SOLDA', 55, 60, 'Solda Metálica de Precisão (Prata/Estanho)', 'Solda Metal'],
  ['OPT-SRV-BANHO-OURO', 180, 200, null, null],
  ['CUT-SRV-ALICATE', 18, 15, 'Afiação de Alicate Mundial', 'Afiação Mundial']
];

const SEED_SKU_ACCENT_LABELS = {
  'OPT-SRV-MOLA': ['Substituição e Alinhamento de Mola Flex', 'Mola'],
  'OPT-SRV-HASTE': ['Troca ou Recuperação de Hastes', 'Hastes'],
  'OPT-SRV-SOLDA': ['Solda Metálica de Precisão (Prata/Estanho)', 'Solda'],
  'OPT-SRV-SOLDA-TI': ['Solda Laser / Micro-Solda em Titânio', 'Solda Titânio'],
  'OPT-SRV-CHARNEIRA': ['Reconstrução e Fixação de Charneira', 'Charneira'],
  'OPT-SRV-AJUSTE': ['Ajuste Geométrico e Desempeno de Armação', 'Ajuste'],
  'OPT-SRV-PARAFUSO': ['Extração e Reposição de Micro-Parafuso', 'Parafuso'],
  'OPT-SRV-ADAPTACAO': ['Adaptação Técnica de Lentes em Armação', 'Adaptação'],
  'OPT-SRV-PONTEIRAS': ['Substituição de Par de Ponteiras', 'Ponteiras'],
  'OPT-SRV-PLAQUETAS': ['Troca de Par de Plaquetas Anatômicas', 'Plaquetas'],
  'OPT-SRV-BANHO-OURO': ['Banho Eletrolítico de Ouro e Polimento', 'Banho de Ouro'],
  'CUT-SRV-ALICATE': ['Afiação de Precisão Alicate de Cutícula', 'Afiação Alicate'],
  'CUT-SRV-TESOURA': ['Afiação de Tesoura Profissional Fio Laser/Navalha', 'Afiação Tesoura'],
  'CUT-SRV-FACA': ["Afiação em Pedra D'Água Faca Chef / Cutelaria", 'Afiação Faca'],
  'CUT-SRV-LAMINA': ['Retífica de Lâmina de Máquina de Cortar Cabelo', 'Lâmina Máquina'],
  'OPT-PRD-SPRAY': ['Spray Limpa-Lentes Antiestático 30ml', 'Spray Limpa-Lentes'],
  'OPT-PRD-ESTOJO': ['Estojo Rígido Forrado com Flanela', 'Estojo Rígido'],
  'OPT-PRD-CORDAO': ['Cordão Retentor Esportivo em Silicone', 'Cordão Silicone'],
  'CUT-PRD-OLEO': ['Óleo Mineral Protetivo para Aço Inox e Carbono', 'Óleo Protetivo'],
  'INS-OPT-PONTEIRA': ['Par de Ponteiras em Acetato Termomoldável', 'Insumo Ponteira'],
  'INS-OPT-FLUXO': ['Vareta Solda Prata e Fluxo Técnico', 'Insumo Solda'],
  'INS-CUT-MOLA': ['Mola Espiral Inox para Alicate de Cutícula', 'Insumo Mola Alicate']
};

function parseSemverTuple(versionStr) {
  const clean = String(versionStr || '0.0.0').trim().replace(/^v/i, '');
  const parts = clean.split('.').slice(0, 3);
  return [
    Math.max(0, parseInt(parts[0] || '0', 10) || 0),
    Math.max(0, parseInt(parts[1] || '0', 10) || 0),
    Math.max(0, parseInt(parts[2] || '0', 10) || 0)
  ];
}

function compareSemver(a, b) {
  const va = parseSemverTuple(a);
  const vb = parseSemverTuple(b);
  for (let i = 0; i < 3; i += 1) {
    if (va[i] > vb[i]) return 1;
    if (va[i] < vb[i]) return -1;
  }
  return 0;
}

function getDatabaseSchemaVersion(db) {
  try {
    const row = db
      .prepare("SELECT valor FROM configuracoes WHERE chave = 'schema_version'")
      .get();
    return row && row.valor ? String(row.valor).trim() : '1.0.0';
  } catch (_err) {
    return '1.0.0';
  }
}

function getTableColumnNames(db, tableName) {
  const cols = db.pragma(`table_info(${tableName})`);
  return new Set((Array.isArray(cols) ? cols : []).map((col) => col.name));
}

const MIGRATIONS = [
  {
    version: '1.1.0',
    description: 'Indices de performance e trava unica de sessao de caixa aberta',
    sql: [
      'CREATE INDEX IF NOT EXISTS idx_os_fotos_os_ativo ON os_fotos(os_id, ativo);',
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_caixa_sessao_unica_aberta ON caixa_sessoes(status) WHERE status = 'ABERTO';",
      'CREATE INDEX IF NOT EXISTS idx_ledger_origem_estorno ON caixa_ledger(ledger_origem_estorno_id);',
      'CREATE INDEX IF NOT EXISTS idx_estoque_mov_os_tipo ON estoque_movimentacoes(os_id, tipo_movimento);',
      'CREATE INDEX IF NOT EXISTS idx_estoque_mov_tipo_data ON estoque_movimentacoes(tipo_movimento, criado_em DESC);',
      'CREATE INDEX IF NOT EXISTS idx_os_pendencias_pdv ON ordens_servico(ativo, eh_orcamento, status, saldo_devedor);',
      'CREATE INDEX IF NOT EXISTS idx_wpp_fila_os ON whatsapp_fila_logs(os_id, ativo);',
      'CREATE INDEX IF NOT EXISTS idx_wpp_fila_cliente ON whatsapp_fila_logs(cliente_id, ativo, criado_em DESC);',
      'CREATE INDEX IF NOT EXISTS idx_bom_insumo ON ficha_tecnica_bom(insumo_id, ativo);'
    ]
  },
  {
    version: '1.2.0',
    description: 'Tabela relacional clientes_telefones para multiplos contatos por cliente',
    sql: [
      `CREATE TABLE IF NOT EXISTS clientes_telefones (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cliente_id INTEGER NOT NULL REFERENCES clientes(id),
        telefone_e164 TEXT NOT NULL UNIQUE,
        rotulo TEXT NOT NULL DEFAULT 'SECUNDARIO',
        ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
        criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );`,
      'CREATE INDEX IF NOT EXISTS idx_cli_tel_cliente ON clientes_telefones(cliente_id, ativo);'
    ]
  },
  {
    version: '1.3.0',
    description: 'Deduplicacao canonica de atributos (com/sem acento) e acentuacao segura do catalogo padrao',
    up: (db) => {
      const attrs = db
        .prepare('SELECT id, categoria, dominio, valor, frequencia_uso FROM memoria_atributos WHERE ativo = 1 ORDER BY id ASC')
        .all();
      const groups = new Map();
      for (const row of attrs) {
        const gKey = `${row.categoria}|${row.dominio}|${canonicalKey(row.valor)}`;
        if (!groups.has(gKey)) groups.set(gKey, []);
        groups.get(gKey).push(row);
      }

      const updFreq = db.prepare('UPDATE memoria_atributos SET frequencia_uso = ? WHERE id = ?');
      const softDel = db.prepare('UPDATE memoria_atributos SET ativo = 0 WHERE id = ?');
      for (const list of groups.values()) {
        if (list.length <= 1) continue;
        list.sort((a, b) => (accentScore(b.valor) - accentScore(a.valor)) || (b.frequencia_uso - a.frequencia_uso) || (a.id - b.id));
        const keeper = list[0];
        const totalFreq = list.reduce((sum, item) => sum + Number(item.frequencia_uso || 0), 0);
        updFreq.run(totalFreq, keeper.id);
        for (let i = 1; i < list.length; i += 1) {
          softDel.run(list[i].id);
        }
      }

      const updCat = db.prepare('UPDATE catalogo_itens SET nome_tecnico = ?, abreviacao_balcao = ? WHERE id = ?');
      const catRows = db.prepare('SELECT id, codigo_sku, nome_tecnico FROM catalogo_itens WHERE ativo = 1').all();
      for (const row of catRows) {
        const target = SEED_SKU_ACCENT_LABELS[row.codigo_sku];
        if (!target) continue;
        if (canonicalKey(row.nome_tecnico) === canonicalKey(target[0])) {
          updCat.run(target[0], target[1], row.id);
        }
      }
    }
  },
  {
    version: '1.4.0',
    description: 'Padronizacao da tabela sugerida de servicos e precos de Optica e Cutelaria',
    up: (db) => {
      const insItem = db.prepare(
        `INSERT OR IGNORE INTO catalogo_itens
          (codigo_sku, tipo, dominio, nome_tecnico, abreviacao_balcao, preco_venda, custo_medio_ponderado, estoque_atual, estoque_minimo, unidade, garantia_dias, sla_padrao_minutos, frequencia_uso)
         VALUES (?, ?, ?, ?, ?, ROUND(?, 2), ROUND(?, 2), 0, 0, ?, ?, ?, ?)`
      );
      const findBySku = db.prepare('SELECT id FROM catalogo_itens WHERE codigo_sku = ? AND ativo = 1');
      const insBom = db.prepare(
        'INSERT OR IGNORE INTO ficha_tecnica_bom (servico_id, insumo_id, quantidade_consumida) VALUES (?, ?, 1)'
      );
      for (const [sku, tipo, dom, nome, abrev, preco, cmp, un, gar, sla, freq, bomSku] of STANDARD_CATALOG_ITEMS_V14) {
        insItem.run(sku, tipo, dom, nome, abrev, preco, cmp, un, gar, sla, freq);
        if (bomSku) {
          const srv = findBySku.get(sku);
          const ins = findBySku.get(bomSku);
          if (srv && ins) insBom.run(srv.id, ins.id);
        }
      }

      const updPrice = db.prepare('UPDATE catalogo_itens SET preco_venda = ROUND(?, 2) WHERE codigo_sku = ? AND ROUND(preco_venda, 2) = ROUND(?, 2)');
      const updFull = db.prepare('UPDATE catalogo_itens SET preco_venda = ROUND(?, 2), nome_tecnico = ?, abreviacao_balcao = ? WHERE codigo_sku = ? AND ROUND(preco_venda, 2) = ROUND(?, 2)');
      for (const [sku, oldP, newP, nome, abrev] of STANDARD_PRICE_UPDATES_V14) {
        if (nome && abrev) updFull.run(newP, nome, abrev, sku, oldP);
        else updPrice.run(newP, sku, oldP);
      }
    }
  },
  {
    version: '1.5.0',
    description: 'Central de custos integrada: manutencao de equipamentos e fechamentos mensais',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS equipamentos_manutencao (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          nome TEXT NOT NULL,
          categoria TEXT NOT NULL DEFAULT 'EQUIPAMENTO',
          intervalo_dias INTEGER NOT NULL DEFAULT 90,
          custo_estimado REAL NOT NULL DEFAULT 0,
          ultima_manutencao_em TEXT,
          proxima_manutencao_em TEXT,
          observacoes TEXT DEFAULT '',
          ativo INTEGER NOT NULL DEFAULT 1,
          criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS fechamentos_mensais (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          competencia TEXT NOT NULL UNIQUE,
          receita_bruta REAL NOT NULL DEFAULT 0,
          receita_liquida REAL NOT NULL DEFAULT 0,
          taxas_cartao REAL NOT NULL DEFAULT 0,
          custo_bom REAL NOT NULL DEFAULT 0,
          despesas_pagas REAL NOT NULL DEFAULT 0,
          despesas_pendentes REAL NOT NULL DEFAULT 0,
          comissoes_pagas REAL NOT NULL DEFAULT 0,
          lucro_liquido REAL NOT NULL DEFAULT 0,
          margem_pct REAL NOT NULL DEFAULT 0,
          reserva_estoque_sugerida REAL NOT NULL DEFAULT 0,
          resumo_json TEXT NOT NULL DEFAULT '{}',
          observacoes TEXT DEFAULT '',
          operador_id INTEGER REFERENCES operadores(id),
          operador_nome TEXT DEFAULT '',
          fechado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
      `);
    }
  },
  {
    version: '1.6.0',
    description: 'Galeria de fotos WebP para itens do catalogo (servicos, produtos e insumos)',
    sql: [
      `CREATE TABLE IF NOT EXISTS catalogo_fotos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id INTEGER NOT NULL REFERENCES catalogo_itens(id),
        caminho_arquivo TEXT NOT NULL,
        tamanho_bytes INTEGER NOT NULL DEFAULT 0,
        eh_ativa INTEGER NOT NULL DEFAULT 0 CHECK (eh_ativa IN (0, 1)),
        criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1))
      );`,
      'CREATE INDEX IF NOT EXISTS idx_catalogo_fotos_item ON catalogo_fotos(item_id, ativo, eh_ativa);'
    ]
  },
  {
    version: '1.7.0',
    description: 'Badges personalizaveis de clientes com gatilhos automaticos e aplicacao manual',
    sql: [
      `CREATE TABLE IF NOT EXISTS cliente_badges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        codigo TEXT NOT NULL UNIQUE,
        nome TEXT NOT NULL,
        cor TEXT NOT NULL DEFAULT 'accent' CHECK (cor IN ('accent', 'ok', 'warn', 'danger', 'info', 'neutral')),
        descricao TEXT,
        permitir_manual INTEGER NOT NULL DEFAULT 1 CHECK (permitir_manual IN (0, 1)),
        auto_ativo INTEGER NOT NULL DEFAULT 0 CHECK (auto_ativo IN (0, 1)),
        logica_regras TEXT NOT NULL DEFAULT 'ALL' CHECK (logica_regras IN ('ALL', 'ANY')),
        regras_json TEXT NOT NULL DEFAULT '[]',
        mostrar_filtro INTEGER NOT NULL DEFAULT 1 CHECK (mostrar_filtro IN (0, 1)),
        ordem INTEGER NOT NULL DEFAULT 0,
        ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
        criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );`
    ]
  },
  {
    version: '1.8.0',
    description: 'Controle leve de ocultacao diaria reversivel na Fila de Atencao',
    up: (db) => {
      const cols = getTableColumnNames(db, 'ordens_servico');
      if (!cols.has('oculta_fila_data')) {
        db.exec("ALTER TABLE ordens_servico ADD COLUMN oculta_fila_data TEXT NOT NULL DEFAULT '';");
      }
      if (!cols.has('oculta_fila_status')) {
        db.exec("ALTER TABLE ordens_servico ADD COLUMN oculta_fila_status TEXT NOT NULL DEFAULT '';");
      }
    }
  },
  {
    version: '1.9.0',
    description: 'Coluna parcelas (1..12) no caixa_ledger para motor central de taxas',
    up: (db) => {
      const cols = getTableColumnNames(db, 'caixa_ledger');
      if (!cols.has('parcelas')) {
        db.exec('ALTER TABLE caixa_ledger ADD COLUMN parcelas INTEGER NOT NULL DEFAULT 1 CHECK (parcelas BETWEEN 1 AND 12);');
      }
    }
  },
  {
    version: '1.10.0',
    description: 'Expande triggers de configuracoes para 5 temas curados (crisp-studio, midnight-slate, forest-craft)',
    up: (db) => {
      db.exec(`
        DROP TRIGGER IF EXISTS trg_configuracoes_validate_insert;
        DROP TRIGGER IF EXISTS trg_configuracoes_validate_update;
        CREATE TRIGGER trg_configuracoes_validate_insert
        BEFORE INSERT ON configuracoes
        BEGIN
          SELECT CASE
            WHEN NEW.chave = 'operation_mode' AND NEW.valor NOT IN ('OPTICAL_ONLY', 'CUTLERY_ONLY', 'HYBRID')
            THEN RAISE(ABORT, 'MODO_OPERACAO_INVALIDO')
            WHEN NEW.chave = 'partners_mode_enabled' AND NEW.valor NOT IN ('0', '1')
            THEN RAISE(ABORT, 'MODO_PARCEIROS_INVALIDO')
            WHEN NEW.chave = 'theme_mode' AND NEW.valor NOT IN ('warm-atelier', 'titanium-dark', 'crisp-studio', 'midnight-slate', 'forest-craft')
            THEN RAISE(ABORT, 'TEMA_INVALIDO')
            WHEN NEW.chave = 'focus_mode' AND NEW.valor NOT IN ('0', '1')
            THEN RAISE(ABORT, 'MODO_FOCO_INVALIDO')
          END;
        END;
        CREATE TRIGGER trg_configuracoes_validate_update
        BEFORE UPDATE ON configuracoes
        BEGIN
          SELECT CASE
            WHEN NEW.chave = 'operation_mode' AND NEW.valor NOT IN ('OPTICAL_ONLY', 'CUTLERY_ONLY', 'HYBRID')
            THEN RAISE(ABORT, 'MODO_OPERACAO_INVALIDO')
            WHEN NEW.chave = 'partners_mode_enabled' AND NEW.valor NOT IN ('0', '1')
            THEN RAISE(ABORT, 'MODO_PARCEIROS_INVALIDO')
            WHEN NEW.chave = 'theme_mode' AND NEW.valor NOT IN ('warm-atelier', 'titanium-dark', 'crisp-studio', 'midnight-slate', 'forest-craft')
            THEN RAISE(ABORT, 'TEMA_INVALIDO')
            WHEN NEW.chave = 'focus_mode' AND NEW.valor NOT IN ('0', '1')
            THEN RAISE(ABORT, 'MODO_FOCO_INVALIDO')
          END;
        END;
      `);
    }
  },
  {
    version: '1.11.0',
    description: 'Banco de indicadores_snapshots, insights_gerados e ia_conversas (Ciclo 3)',
    sql: [
      `CREATE TABLE IF NOT EXISTS indicadores_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        periodo_tipo TEXT NOT NULL CHECK (periodo_tipo IN ('week', 'fortnight', 'month', 'year')),
        periodo_ref TEXT NOT NULL,
        dominio TEXT NOT NULL DEFAULT 'TODOS',
        metricas_json TEXT NOT NULL DEFAULT '{}',
        calculado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        UNIQUE(periodo_tipo, periodo_ref, dominio)
      );`,
      `CREATE TABLE IF NOT EXISTS insights_gerados (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        codigo_regra TEXT NOT NULL,
        severidade TEXT NOT NULL DEFAULT 'info' CHECK (severidade IN ('info', 'atencao', 'oportunidade')),
        modulo_alvo TEXT NOT NULL DEFAULT 'GERAL',
        periodo_ref TEXT NOT NULL,
        dominio TEXT NOT NULL DEFAULT 'TODOS',
        titulo TEXT NOT NULL,
        resumo TEXT NOT NULL,
        evidencia_json TEXT NOT NULL DEFAULT '{}',
        acao_sugerida TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'lido', 'dispensado')),
        criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        atualizado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        UNIQUE(codigo_regra, periodo_ref, dominio)
      );`,
      'CREATE INDEX IF NOT EXISTS idx_insights_status_modulo ON insights_gerados(status, modulo_alvo, periodo_ref DESC);',
      `CREATE TABLE IF NOT EXISTS ia_conversas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        contexto_modulo TEXT NOT NULL DEFAULT 'GERAL',
        pergunta TEXT NOT NULL,
        resposta TEXT NOT NULL,
        context_hash TEXT NOT NULL DEFAULT '',
        provedor TEXT NOT NULL DEFAULT '',
        modelo TEXT NOT NULL DEFAULT '',
        operador_id INTEGER,
        criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );`,
      'CREATE INDEX IF NOT EXISTS idx_ia_conversas_hash ON ia_conversas(context_hash, criado_em DESC);'
    ]
  }
];

function runInImmediateTransaction(db, fn) {
  if (typeof db.transaction === 'function') {
    return db.transaction(fn)();
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch (_rollbackErr) {
      // Ignora erro secundario de rollback
    }
    throw err;
  }
}

function mergeMigrations(customMigrations) {
  const byVersion = new Map();
  for (const mig of MIGRATIONS) {
    if (mig && mig.version) byVersion.set(String(mig.version).trim(), mig);
  }
  if (Array.isArray(customMigrations)) {
    for (const mig of customMigrations) {
      if (mig && mig.version) byVersion.set(String(mig.version).trim(), mig);
    }
  }
  return Array.from(byVersion.values()).sort((a, b) => compareSemver(a.version, b.version));
}

function executeMigrationStep(db, migration) {
  if (typeof migration.up === 'function') {
    migration.up(db);
    return;
  }
  if (Array.isArray(migration.sql)) {
    for (const statement of migration.sql) {
      if (statement && String(statement).trim()) db.exec(String(statement));
    }
    return;
  }
  if (typeof migration.sql === 'string' && migration.sql.trim()) {
    db.exec(migration.sql);
  }
}

function setSchemaVersion(db, version) {
  db.prepare(
    `INSERT INTO configuracoes (chave, valor, descricao, atualizado_em)
     VALUES ('schema_version', ?, 'Versao atual do esquema SQLite', datetime('now', 'localtime'))
     ON CONFLICT(chave) DO UPDATE SET
       valor = excluded.valor,
       atualizado_em = datetime('now', 'localtime')`
  ).run(String(version));
}

function runPendingMigrations(db, customMigrations) {
  const initialVersion = getDatabaseSchemaVersion(db);
  const allMigrations = mergeMigrations(customMigrations);
  const applied = [];
  let activeVersion = initialVersion;

  for (const migration of allMigrations) {
    if (compareSemver(migration.version, activeVersion) <= 0) continue;

    runInImmediateTransaction(db, () => {
      executeMigrationStep(db, migration);
      setSchemaVersion(db, migration.version);
    });

    activeVersion = migration.version;
    applied.push({
      version: migration.version,
      description: migration.description || `Migracao ${migration.version}`
    });
  }

  return {
    previous_version: initialVersion,
    current_version: activeVersion,
    applied_count: applied.length,
    applied_versions: applied.map((item) => item.version),
    applied
  };
}

module.exports = {
  CURRENT_SCHEMA_VERSION,
  MIGRATIONS,
  compareSemver,
  getDatabaseSchemaVersion,
  getTableColumnNames,
  runPendingMigrations
};
