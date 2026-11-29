-- 105_releases.sql — versões, notas de versão e implantações de versão
-- (seção 6.9; tarefa 6.16).
--
-- Numeração na faixa 100–199 de propósito: esta migração nasce na frente B, que
-- trabalha em paralelo com a frente A (faixa 017–099).
--
-- ---------------------------------------------------------------------------
-- O que esta migração resolve
-- ---------------------------------------------------------------------------
-- A seção 6.9 pede cinco coisas, e elas viram três tabelas:
--
--   * "cadastro de versões e notas de versão" → `releases` e `release_notas`;
--   * "registro de correções, melhorias e funcionalidades" → o `tipo` da nota;
--   * "controle de quais clientes/ambientes receberam cada versão",
--     "agendamento e histórico de atualização" e "registro de falha e
--     possibilidade de rollback" → `deployments`.
--
-- Nada aqui executa deploy. A plataforma de gestão **registra** o que a equipe
-- fez no ambiente do cliente; quem muda ambiente de verdade é o provedor, e a
-- porta dele é da seção 6.7. Por isso não há coluna de "executar": há datas de
-- agendamento, início, fim e falha, todas escritas por uma pessoa com nome na
-- trilha.
--
-- ---------------------------------------------------------------------------
-- `releases` e `release_notas` não têm tenant
-- ---------------------------------------------------------------------------
-- A versão é do produto da Flex, não de um cliente: a 2.4.0 é a mesma 2.4.0
-- para todo mundo. As duas ficam **fora** de `TABELAS_MULTI_TENANT`, pelo mesmo
-- motivo de `tipos_documento` e `motivos_perda` — não têm coluna de tenant, e
-- registrá-las ali faria o repositório exigir um filtro que não existe. Quem
-- carrega empresa é `deployments`, e é lá que o isolamento é cobrado.
--
-- Isso não as deixa públicas: a leitura exige escopo `FLEX` e `infra.ler`, e a
-- escrita, `release.gerenciar` (ver `lib/releases/permissoes.ts`). A Central do
-- Cliente não lê nenhuma das três nesta fase.
--
-- ---------------------------------------------------------------------------
-- `deployments.environment_id` nasce sem chave estrangeira
-- ---------------------------------------------------------------------------
-- O ambiente que recebeu a versão é `environments.id`, tabela da migração `024`
-- — faixa da frente A. Uma FK daqui para lá tornaria esta migração dependente
-- de uma tabela da outra frente, que é exatamente o que a divisão proíbe
-- enquanto as duas branches não estiverem juntas. A coluna fica `TEXT` anulável
-- e sem `REFERENCES`; a aplicação confere que o ambiente existe e é da mesma
-- empresa (ver `ambienteDaEmpresa` em `lib/releases/releases.ts`).
-- A FK entra na junção das frentes, numa migração própria. Ver D-B61.
--
-- Reverter: `DROP TABLE deployments; DROP TABLE release_notas;
-- DROP TABLE releases;` e tirar `deployments` de `TABELAS_MULTI_TENANT` em
-- `lib/db/repositorio.ts`. Nenhuma outra tabela as referencia.

CREATE TABLE releases (
  id              TEXT PRIMARY KEY,

  -- A versão como a equipe a escreve. Única entre as vivas (índice abaixo):
  -- duas linhas "2.4.0" transformariam a cobertura por cliente em adivinhação.
  versao          TEXT NOT NULL CHECK (length(trim(versao)) BETWEEN 1 AND 40),

  -- O tamanho da mudança, no vocabulário de quem opera: `MAIOR` quebra
  -- compatibilidade ou muda fluxo, `MENOR` acrescenta, `CORRECAO` só conserta.
  -- É o que decide o cuidado do agendamento, e por isso é coluna e não texto.
  tipo            TEXT NOT NULL
                    CHECK (tipo IN ('MAIOR', 'MENOR', 'CORRECAO')),

  -- Resumo de uma linha, para a lista não obrigar a abrir a ficha.
  resumo          TEXT CHECK (resumo IS NULL OR length(resumo) <= 400),

  -- Nulo é rascunho: a versão existe no cadastro e ainda não foi publicada.
  -- Data civil (`AAAA-MM-DD`), e não instante: publicação de versão é um dia,
  -- e fingir precisão de minuto seria inventar dado.
  publicado_em    TEXT CHECK (publicado_em IS NULL OR length(publicado_em) = 10),

  -- "Registro de falha e possibilidade de rollback conforme estratégia
  -- técnica" (seção 6.9): a estratégia é desta versão, porque é ela que decide
  -- se dá para voltar e como. Texto, porque é procedimento, não enumeração.
  estrategia_rollback TEXT
                    CHECK (estrategia_rollback IS NULL
                           OR length(estrategia_rollback) <= 2000),

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  excluido_em     TEXT
);

-- Uma versão viva por número.
CREATE UNIQUE INDEX idx_releases_versao
  ON releases (versao)
  WHERE excluido_em IS NULL;

-- A lista do Painel é "as mais recentes primeiro, rascunho no topo".
CREATE INDEX idx_releases_lista ON releases (publicado_em DESC, criado_em DESC);

CREATE TABLE release_notas (
  id              TEXT PRIMARY KEY,
  release_id      TEXT NOT NULL REFERENCES releases (id) ON DELETE CASCADE,

  -- Os três tipos que a seção 6.9 nomeia, nos mesmos nomes dela.
  tipo            TEXT NOT NULL
                    CHECK (tipo IN ('CORRECAO', 'MELHORIA', 'FUNCIONALIDADE')),

  titulo          TEXT NOT NULL CHECK (length(trim(titulo)) BETWEEN 3 AND 200),
  detalhe         TEXT CHECK (detalhe IS NULL OR length(detalhe) <= 2000),

  ordem           INTEGER NOT NULL DEFAULT 0,

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  excluido_em     TEXT
);

CREATE INDEX idx_release_notas_lista
  ON release_notas (release_id, tipo, ordem, criado_em);

CREATE TABLE deployments (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  release_id      TEXT NOT NULL REFERENCES releases (id) ON DELETE CASCADE,

  -- O ambiente que recebeu a versão. Sem `REFERENCES` de propósito: ver o
  -- cabeçalho desta migração. A FK para `environments (id, organization_id)`
  -- entra na junção das frentes. Anulável porque o cliente pode ter um
  -- ambiente só e a equipe registrar a atualização sem escolhê-lo.
  environment_id  TEXT,

  -- Os cinco estados que a tarefa nomeia. Começa em `AGENDADO`: a atualização
  -- nasce marcada para uma data, e dizer "executando" sem ninguém ter começado
  -- seria o histórico afirmando algo falso.
  estado          TEXT NOT NULL DEFAULT 'AGENDADO'
                    CHECK (estado IN ('AGENDADO', 'EXECUTANDO', 'CONCLUIDO',
                                      'FALHOU', 'REVERTIDO')),

  -- Agendamento, início, fim: o histórico de atualização da seção 6.9.
  agendado_para   TEXT NOT NULL,
  iniciado_em     TEXT,
  concluido_em    TEXT,

  -- Falha e causa andam juntas. A causa é obrigatória quando há falha, e é o
  -- CHECK que cobra: "falhou" sem motivo é a linha que ninguém consegue
  -- investigar depois.
  falhou_em       TEXT,
  causa_falha     TEXT CHECK (causa_falha IS NULL
                              OR length(trim(causa_falha)) BETWEEN 3 AND 2000),

  revertido_em    TEXT,

  observacao      TEXT CHECK (observacao IS NULL OR length(observacao) <= 2000),

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  excluido_em     TEXT,

  -- Datas coerentes com o estado, pelo mesmo motivo da `106`: é a data que a
  -- tela imprime, e data sem o estado que a justifica (ou o contrário) é a
  -- ficha mentindo sobre o que aconteceu. O `<=` é implicação: estado exige a
  -- data, sem proibir que a data sobreviva a um recuo de estado — uma falha
  -- aconteceu mesmo que a equipe retome a execução depois.
  CHECK ((falhou_em IS NULL) = (causa_falha IS NULL)),
  CHECK ((estado = 'FALHOU') <= (falhou_em IS NOT NULL)),
  CHECK ((estado = 'CONCLUIDO') <= (concluido_em IS NOT NULL)),
  CHECK ((estado = 'REVERTIDO') = (revertido_em IS NOT NULL)),
  CHECK (estado = 'AGENDADO' OR iniciado_em IS NOT NULL),

  -- A chave composta que uma FK futura de `environments` vai espelhar, e que já
  -- serve ao repositório multi-tenant.
  UNIQUE (id, organization_id)
);

-- Uma versão por ambiente de uma empresa, entre as vivas: registrar a mesma
-- atualização duas vezes no mesmo ambiente é erro de digitação, não histórico.
-- `environment_id` nulo fica fora do índice (o SQLite trata nulo como
-- distinto), e é o caso de "a empresa tem um ambiente só".
CREATE UNIQUE INDEX idx_deployments_unico
  ON deployments (organization_id, release_id, environment_id)
  WHERE excluido_em IS NULL AND environment_id IS NOT NULL;

-- Índice sem filtro parcial, pelo mesmo motivo de 012, 019, 100 e 106: o
-- `ON DELETE CASCADE` da organização varre inclusive linha já excluída.
CREATE INDEX idx_deployments_org_todas ON deployments (organization_id);

-- "Quais clientes/ambientes receberam cada versão" é a consulta da ficha.
CREATE INDEX idx_deployments_por_release
  ON deployments (release_id, estado, agendado_para DESC);

-- "O que está agendado" é a consulta da lista.
CREATE INDEX idx_deployments_agenda
  ON deployments (estado, agendado_para);
