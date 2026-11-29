-- 106_implantacao.sql — implantação e checklist de entrada em produção
-- (seções 6.8 e 7; tarefa 6.15).
--
-- Numeração na faixa 100–199 de propósito: esta migração nasce na frente B, que
-- trabalha em paralelo com a frente A (faixa 017–099). Nenhuma tabela daqui
-- depende de tabela criada na faixa da outra frente.
--
-- ---------------------------------------------------------------------------
-- O que esta migração resolve
-- ---------------------------------------------------------------------------
-- A seção 6.8 fecha com "tarefas de implantação e checklist de entrada em
-- produção", e a seção 7 dá à implantação seis estados e uma regra essencial:
-- "acesso ao produto só é liberado quando autorizado". As duas frases juntas
-- viram duas tabelas e uma trava:
--
--   * `implantacoes` é o projeto de entrada em produção de uma empresa: em que
--     estado está, quem responde por ele e quando começou e terminou;
--   * `implantacao_itens` é o checklist: o que precisa estar feito, se é
--     obrigatório, de que lado está a tarefa, quem concluiu e quando;
--   * a trava mora em `lib/produto/acesso-produto.ts`: liberar o acesso exige
--     implantação `CONCLUIDA` **e** todo item obrigatório concluído. A regra é
--     do servidor, não da tela.
--
-- ---------------------------------------------------------------------------
-- Uma implantação viva por empresa
-- ---------------------------------------------------------------------------
-- A entrada em produção acontece uma vez por empresa: ela é o projeto de
-- admissão, não um ciclo que se repete. O índice único parcial cobra isso, e o
-- histórico de quem mudou o estado e quando é a trilha (`audit_log`), que já
-- guarda autor, data, origem, valor anterior e valor novo.
--
-- Reimplantação depois de uma migração de ambiente é mudança de infraestrutura
-- (seção 6.7, tabela `change_requests`), e não um segundo projeto de admissão.
--
-- ---------------------------------------------------------------------------
-- `product_access.implantacao_id` ganha sentido agora
-- ---------------------------------------------------------------------------
-- A coluna nasceu anulável e sem `REFERENCES` na migração `100`, com o
-- comentário de que a restrição entraria na fase 6. Ela continua **sem** chave
-- estrangeira, e isso é deliberado: o SQLite não acrescenta `REFERENCES` a
-- coluna existente sem reescrever a tabela, e reescrever `product_access` para
-- ganhar uma FK que a aplicação já garante (ver `salvarAcessoAoProduto`) seria
-- risco sem retorno numa tabela que guarda o estado da liberação. A ligação é
-- cobrada no servidor, e a conferência roda em `tests/implantacao/`.
--
-- Reverter: `DROP TABLE implantacao_itens; DROP TABLE implantacoes;`, tirar as
-- duas de `TABELAS_MULTI_TENANT` em `lib/db/repositorio.ts` e devolver
-- `salvarAcessoAoProduto` ao estado anterior à trava. Nenhuma outra tabela as
-- referencia.

CREATE TABLE implantacoes (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,

  -- Os seis estados da seção 7, nos mesmos nomes e na mesma ordem. Começa em
  -- `NAO_INICIADA`: o padrão do sistema é não ter nada feito, e dizer
  -- "em andamento" sem ninguém ter trabalhado seria a ficha afirmando algo
  -- falso.
  estado          TEXT NOT NULL DEFAULT 'NAO_INICIADA'
                    CHECK (estado IN ('NAO_INICIADA', 'EM_ANDAMENTO',
                                      'AGUARDANDO_CLIENTE', 'HOMOLOGACAO',
                                      'CONCLUIDA', 'BLOQUEADA')),

  -- Quem responde pela implantação, do lado da Flex. Anulável: a implantação
  -- pode existir antes de alguém assumi-la, e `ON DELETE SET NULL` porque
  -- desligar a pessoa não apaga o projeto.
  responsavel_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,

  -- Por que está bloqueada, ou o que o cliente precisa devolver. Texto curto e
  -- de propósito: observação longa vira diário paralelo à trilha.
  observacao      TEXT CHECK (observacao IS NULL OR length(observacao) <= 2000),

  iniciada_em     TEXT,
  concluida_em    TEXT,

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  excluido_em     TEXT,

  -- Datas coerentes com o estado: implantação concluída tem data de conclusão,
  -- e implantação que não está concluída não tem. O CHECK existe porque é a
  -- data de conclusão que a trava do acesso ao produto lê junto com o estado.
  CHECK ((estado = 'CONCLUIDA') = (concluida_em IS NOT NULL)),
  CHECK (estado = 'NAO_INICIADA' OR iniciada_em IS NOT NULL),

  -- A chave composta que as filhas referenciam, para que o banco exija que o
  -- item e a implantação pertençam à mesma empresa.
  UNIQUE (id, organization_id)
);

-- Uma implantação viva por empresa.
CREATE UNIQUE INDEX idx_implantacoes_org
  ON implantacoes (organization_id)
  WHERE excluido_em IS NULL;

-- Índice sem filtro parcial, pelo mesmo motivo de 012, 019 e 100: o
-- `ON DELETE CASCADE` da organização varre inclusive linha já excluída.
CREATE INDEX idx_implantacoes_org_todas ON implantacoes (organization_id);

-- A lista do Painel é "todas as implantações, as não concluídas primeiro".
CREATE INDEX idx_implantacoes_painel ON implantacoes (estado, atualizado_em DESC);

CREATE TABLE implantacao_itens (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  implantacao_id  TEXT NOT NULL,

  titulo          TEXT NOT NULL CHECK (length(trim(titulo)) BETWEEN 3 AND 160),

  -- Item obrigatório é o que trava a liberação do acesso ao produto. O padrão é
  -- `1`: checklist de entrada em produção nasce obrigatório, e dispensar um
  -- item é a decisão que precisa ser tomada de propósito.
  obrigatorio     INTEGER NOT NULL DEFAULT 1 CHECK (obrigatorio IN (0, 1)),

  -- De que lado está a tarefa. É o que explica um estado `AGUARDANDO_CLIENTE`
  -- sem precisar de texto livre.
  responsavel     TEXT NOT NULL DEFAULT 'FLEX'
                    CHECK (responsavel IN ('FLEX', 'CLIENTE')),

  ordem           INTEGER NOT NULL DEFAULT 0,

  concluido_em    TEXT,
  concluido_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,

  observacao      TEXT CHECK (observacao IS NULL OR length(observacao) <= 1000),

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  excluido_em     TEXT,

  -- Item concluído tem autor. Sem isto, "quem marcou" se perderia justamente
  -- no dado que autoriza a entrada em produção.
  CHECK ((concluido_em IS NULL) = (concluido_por_user_id IS NULL)),

  UNIQUE (id, organization_id),

  FOREIGN KEY (implantacao_id, organization_id)
    REFERENCES implantacoes (id, organization_id) ON DELETE CASCADE
);

CREATE INDEX idx_implantacao_itens_lista
  ON implantacao_itens (implantacao_id, ordem, criado_em);

-- A trava do acesso ao produto pergunta "sobrou item obrigatório pendente?".
CREATE INDEX idx_implantacao_itens_pendentes
  ON implantacao_itens (implantacao_id, obrigatorio, concluido_em);
