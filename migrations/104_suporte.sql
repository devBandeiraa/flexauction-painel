-- 104_suporte.sql — chamados, mensagens, anexos, SLA, comunicados e base de
-- conhecimento (seções 5.8 e 6.8; tarefas 6.11, 6.13 e 6.14).
--
-- Faixa 100–199: migração nascida na frente B, que trabalha em paralelo com a
-- frente A (faixa 017–099). Nada aqui depende de tabela da faixa da outra
-- frente — `organizations` e `users` são de 001.
--
-- ---------------------------------------------------------------------------
-- Mensagem ao cliente e comentário interno são a mesma tabela, com coluna
-- ---------------------------------------------------------------------------
-- `ticket_mensagens.visibilidade` é `PUBLICA` ou `INTERNA`, e é a única coisa
-- que decide se o cliente lê a linha. A alternativa — convenção de texto
-- ("[interno] ..."), prefixo, ou uma tabela separada que alguém esquece de
-- consultar — é como vaza comentário de equipe para o cliente. Coluna com
-- CHECK, índice que a inclui e leitura da Central que a filtra: três lugares
-- onde o engano aparece em vez de passar.
--
-- `INTERNA` só existe do lado da Flex (CHECK abaixo): comentário interno é
-- recado entre colegas, e cliente não tem nada que escrever um.
--
-- ---------------------------------------------------------------------------
-- Prioridade sugerida e prioridade efetiva são duas colunas
-- ---------------------------------------------------------------------------
-- O cliente **sugere** (`prioridade_sugerida`); quem decide é a Flex
-- (`prioridade`). Uma coluna só, sobrescrita pela equipe, apagaria o que o
-- cliente disse — e "você marcou crítica, nós classificamos como média" é
-- justamente a conversa que a fila precisa sustentar. `prioridade` nasce nula:
-- até a Flex classificar, não existe prioridade efetiva, e a 6.13 mostra
-- "SLA não definido" em vez de inventar prazo.
--
-- ---------------------------------------------------------------------------
-- Anexo: nenhuma coluna de conteúdo
-- ---------------------------------------------------------------------------
-- Aqui ficam só metadados e a **chave** do objeto no armazenamento privado. O
-- byte vive na porta de armazenamento (`lib/integracoes/armazenamento`), que
-- não devolve URL, e a entrega é por link assinado de validade curta
-- (`lib/documentos/link-assinado.ts`), pela rota da aplicação. É a regra da
-- seção 8, e é por isso que esta tabela não tem BLOB nem campo de caminho
-- público.
--
-- ---------------------------------------------------------------------------
-- O que é global da Flex e o que é do cliente
-- ---------------------------------------------------------------------------
-- `tickets`, `ticket_mensagens` e `ticket_anexos` são dado do cliente:
-- `organization_id NOT NULL`, e as filhas o repetem com chave estrangeira
-- composta. `sla_politicas`, `comunicados` e `base_conhecimento` são da Flex,
-- com `organization_id` **anulável** no sentido de "vale para todas": nulo é o
-- padrão/público geral, preenchido é o override/público-alvo de uma empresa. A
-- leitura dessas três nunca pode usar só o recorte por empresa — ela pega
-- `organization_id IS NULL OR organization_id = ?`, e é por isso que elas
-- entram em `TABELAS_MULTI_TENANT` com a ressalva escrita lá.
--
-- Reverter: `DROP TABLE` das seis, na ordem inversa (anexos, mensagens,
-- tickets, sla_politicas, comunicados, base_conhecimento), e tirar as seis de
-- `TABELAS_MULTI_TENANT` em `lib/db/repositorio.ts`. Nenhuma tabela de fora as
-- referencia.

-- ---------------------------------------------------------------------------
-- Chamados
-- ---------------------------------------------------------------------------

CREATE TABLE tickets (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,

  -- Protocolo que a pessoa cita ao telefone. Sequencial por ano, único na
  -- plataforma: o id é opaco de propósito (seção 8) e não serve para isso.
  codigo          TEXT NOT NULL UNIQUE,

  categoria       TEXT NOT NULL
                    CHECK (categoria IN ('ACESSO', 'FINANCEIRO', 'TECNICO',
                                         'CADASTRO', 'DUVIDA', 'OUTRO')),
  assunto         TEXT NOT NULL CHECK (length(trim(assunto)) BETWEEN 3 AND 160),
  descricao       TEXT NOT NULL CHECK (length(trim(descricao)) BETWEEN 10 AND 5000),

  -- O que o cliente pediu.
  prioridade_sugerida TEXT
                    CHECK (prioridade_sugerida IN ('BAIXA', 'MEDIA', 'ALTA', 'CRITICA')),
  -- O que a Flex decidiu. Nula até alguém classificar.
  prioridade      TEXT
                    CHECK (prioridade IN ('BAIXA', 'MEDIA', 'ALTA', 'CRITICA')),

  status          TEXT NOT NULL DEFAULT 'ABERTO'
                    CHECK (status IN ('ABERTO', 'EM_ATENDIMENTO', 'AGUARDANDO_CLIENTE',
                                      'RESOLVIDO', 'FECHADO')),

  -- Quem atende, do lado da Flex. O gatilho cobra o escopo.
  responsavel_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  -- Quem abriu, do lado do cliente. `SET NULL` porque a pessoa pode sair da
  -- empresa e o chamado continua existindo; o nome de quem escreveu fica
  -- copiado em `ticket_mensagens.autor_nome`.
  aberto_por_user_id  TEXT REFERENCES users (id) ON DELETE SET NULL,

  aberto_em            TEXT NOT NULL,
  -- Primeira resposta **ao cliente**. É o marco do SLA da 6.13, e por isso não
  -- conta comentário interno: a equipe conversando entre si não é resposta.
  primeira_resposta_em TEXT,
  fechado_em           TEXT,
  atualizado_em        TEXT NOT NULL,

  -- Data de fechamento só existe em chamado encerrado.
  CHECK (fechado_em IS NULL OR status IN ('RESOLVIDO', 'FECHADO')),

  -- Exigida pela chave estrangeira composta das filhas.
  UNIQUE (id, organization_id)
);

CREATE INDEX idx_tickets_org_status ON tickets (organization_id, status, aberto_em DESC);
-- A fila do Painel (6.13) varre todos os clientes por status e prioridade.
CREATE INDEX idx_tickets_fila ON tickets (status, prioridade, aberto_em);
CREATE INDEX idx_tickets_responsavel ON tickets (responsavel_user_id, status);

CREATE TRIGGER trg_tickets_organizacao_imutavel
BEFORE UPDATE OF organization_id ON tickets
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a empresa do chamado nao muda');
END;

-- Responsável é gente da Flex. Sem isto, uma atribuição errada poria um usuário
-- do cliente como atendente — e ele passaria a aparecer na fila interna.
CREATE TRIGGER trg_tickets_responsavel_flex_insert
BEFORE INSERT ON tickets
FOR EACH ROW
WHEN NEW.responsavel_user_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM users
                   WHERE id = NEW.responsavel_user_id AND escopo = 'FLEX')
BEGIN
  SELECT RAISE(ABORT, 'responsavel de chamado tem de ser usuario da Flex');
END;

CREATE TRIGGER trg_tickets_responsavel_flex_update
BEFORE UPDATE OF responsavel_user_id ON tickets
FOR EACH ROW
WHEN NEW.responsavel_user_id IS NOT NULL
  AND NEW.responsavel_user_id IS NOT OLD.responsavel_user_id
  AND NOT EXISTS (SELECT 1 FROM users
                   WHERE id = NEW.responsavel_user_id AND escopo = 'FLEX')
BEGIN
  SELECT RAISE(ABORT, 'responsavel de chamado tem de ser usuario da Flex');
END;

-- ---------------------------------------------------------------------------
-- Mensagens do chamado
-- ---------------------------------------------------------------------------

CREATE TABLE ticket_mensagens (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  ticket_id       TEXT NOT NULL,

  -- A coluna que decide quem lê. Nunca derivada do texto.
  visibilidade    TEXT NOT NULL CHECK (visibilidade IN ('PUBLICA', 'INTERNA')),
  -- De que lado do balcão a linha nasceu.
  lado            TEXT NOT NULL CHECK (lado IN ('CLIENTE', 'FLEX')),

  autor_user_id   TEXT REFERENCES users (id) ON DELETE SET NULL,
  -- Cópia do nome, para a linha sobreviver à saída da pessoa. O e-mail não é
  -- copiado: a Central não mostra e-mail de atendente, e o Painel tem o
  -- vínculo pelo id.
  autor_nome      TEXT NOT NULL,

  corpo           TEXT NOT NULL CHECK (length(trim(corpo)) BETWEEN 1 AND 5000),
  criado_em       TEXT NOT NULL,

  -- Comentário interno é coisa da equipe. Cliente não escreve nota interna.
  CHECK (visibilidade = 'PUBLICA' OR lado = 'FLEX'),

  UNIQUE (id, organization_id),

  FOREIGN KEY (ticket_id, organization_id)
    REFERENCES tickets (id, organization_id) ON DELETE CASCADE
);

-- A visibilidade entra no índice porque a leitura da Central sempre a filtra.
CREATE INDEX idx_ticket_mensagens_leitura
  ON ticket_mensagens (ticket_id, visibilidade, criado_em);

CREATE TRIGGER trg_ticket_mensagens_imutaveis
BEFORE UPDATE ON ticket_mensagens
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'mensagem de chamado nao e editada: escreva outra');
END;

-- ---------------------------------------------------------------------------
-- Anexos do chamado
-- ---------------------------------------------------------------------------

CREATE TABLE ticket_anexos (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  ticket_id       TEXT NOT NULL,
  -- Nulo no anexo da abertura, que não pertence a mensagem nenhuma.
  mensagem_id     TEXT,

  -- Chave do objeto no armazenamento privado. A regra completa está em
  -- `lib/integracoes/armazenamento/porta.ts`; o banco repete o essencial para
  -- que nem uma gravação direta plante caminho de sistema aqui.
  chave_armazenamento TEXT NOT NULL UNIQUE
                    CHECK (chave_armazenamento NOT LIKE '%..%'
                           AND chave_armazenamento NOT LIKE '/%'
                           AND chave_armazenamento NOT LIKE '%://%'),

  nome_original   TEXT NOT NULL CHECK (length(trim(nome_original)) BETWEEN 1 AND 180),
  tipo_mime       TEXT NOT NULL,
  tamanho_bytes   INTEGER NOT NULL CHECK (tamanho_bytes > 0),
  sha256          TEXT NOT NULL CHECK (length(sha256) = 64),

  enviado_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  -- De que lado o arquivo veio. A Central lista só o que ela pode ver, e anexo
  -- de comentário interno não é dela.
  lado            TEXT NOT NULL CHECK (lado IN ('CLIENTE', 'FLEX')),
  visibilidade    TEXT NOT NULL CHECK (visibilidade IN ('PUBLICA', 'INTERNA')),

  criado_em       TEXT NOT NULL,

  CHECK (visibilidade = 'PUBLICA' OR lado = 'FLEX'),

  FOREIGN KEY (ticket_id, organization_id)
    REFERENCES tickets (id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (mensagem_id, organization_id)
    REFERENCES ticket_mensagens (id, organization_id) ON DELETE CASCADE
);

CREATE INDEX idx_ticket_anexos_ticket ON ticket_anexos (ticket_id, visibilidade, criado_em);

-- A visibilidade do anexo é a da mensagem dele, e o banco cobra isso.
--
-- A coluna aqui é cópia: ela existe para a leitura da Central não precisar de
-- junção em toda consulta. Cópia que ninguém confere diverge, e a divergência
-- aqui tem nome — anexo de comentário interno marcado `PUBLICA` chega ao
-- cliente com o texto do comentário filtrado e o arquivo entregue. Quem vai
-- escrever a linha é a fila do Painel (6.13), que não passa pela leitura da
-- Central: então a regra mora no banco, por onde as duas passam. A leitura
-- também confere, por junção (`lib/suporte/anexos.ts`), porque dado já gravado
-- torto não é corrigido por CHECK que só vale daqui para a frente.
--
-- Só INSERT: a linha é imutável pelo gatilho logo abaixo.
CREATE TRIGGER trg_ticket_anexos_visibilidade_coerente
BEFORE INSERT ON ticket_anexos
FOR EACH ROW
WHEN NEW.mensagem_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM ticket_mensagens
               WHERE id = NEW.mensagem_id
                 AND organization_id = NEW.organization_id
                 AND visibilidade <> NEW.visibilidade)
BEGIN
  SELECT RAISE(ABORT, 'a visibilidade do anexo tem de ser a da mensagem dele');
END;

CREATE TRIGGER trg_ticket_anexos_imutaveis
BEFORE UPDATE ON ticket_anexos
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'anexo de chamado nao e editado: envie outro');
END;

-- ---------------------------------------------------------------------------
-- SLA por prioridade e por contrato (seção 6.8; a tela é da 6.13)
-- ---------------------------------------------------------------------------

CREATE TABLE sla_politicas (
  -- Nulo = política padrão da Flex. Preenchido = override do contrato daquela
  -- empresa.
  id              TEXT PRIMARY KEY,
  organization_id TEXT REFERENCES organizations (id) ON DELETE CASCADE,

  prioridade      TEXT NOT NULL
                    CHECK (prioridade IN ('BAIXA', 'MEDIA', 'ALTA', 'CRITICA')),

  -- Em minutos, contados da abertura. O cálculo é do servidor (6.13).
  primeira_resposta_minutos INTEGER NOT NULL CHECK (primeira_resposta_minutos > 0),
  resolucao_minutos         INTEGER NOT NULL CHECK (resolucao_minutos > 0),

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,

  -- Resolver antes de responder não é prazo: é erro de cadastro.
  CHECK (resolucao_minutos >= primeira_resposta_minutos)
);

-- Uma política padrão por prioridade, e uma por empresa e prioridade. Dois
-- índices parciais em vez de um único com nulo, porque no SQLite dois nulos
-- não colidem — e sem isto haveria duas políticas padrão para `ALTA`.
CREATE UNIQUE INDEX idx_sla_padrao ON sla_politicas (prioridade)
  WHERE organization_id IS NULL;
CREATE UNIQUE INDEX idx_sla_empresa ON sla_politicas (organization_id, prioridade)
  WHERE organization_id IS NOT NULL;

-- A política padrão da Flex. Ids fixos: a migração é a dona desta linha, e
-- `lib/suporte/sla.ts` conta com ela existir. Valores conservadores e em
-- minutos — quem os ajustar o faz pela tela da 6.13, com auditoria.
INSERT INTO sla_politicas
  (id, organization_id, prioridade, primeira_resposta_minutos, resolucao_minutos,
   criado_em, atualizado_em)
VALUES
  ('sla_padrao_critica', NULL, 'CRITICA',   60,  240,  '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('sla_padrao_alta',    NULL, 'ALTA',     240, 1440,  '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('sla_padrao_media',   NULL, 'MEDIA',    480, 2880,  '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('sla_padrao_baixa',   NULL, 'BAIXA',   1440, 5760,  '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');

-- ---------------------------------------------------------------------------
-- Comunicados (seções 5.8 e 6.8; a tela é da 6.14)
-- ---------------------------------------------------------------------------

CREATE TABLE comunicados (
  id              TEXT PRIMARY KEY,
  -- Nulo = todas as empresas. Preenchido = público-alvo de uma empresa.
  organization_id TEXT REFERENCES organizations (id) ON DELETE CASCADE,

  tipo            TEXT NOT NULL
                    CHECK (tipo IN ('MANUTENCAO', 'INDISPONIBILIDADE', 'ATUALIZACAO')),
  titulo          TEXT NOT NULL CHECK (length(trim(titulo)) BETWEEN 3 AND 160),
  corpo           TEXT NOT NULL CHECK (length(trim(corpo)) BETWEEN 10 AND 10000),

  vigencia_inicio TEXT NOT NULL,
  -- Nulo = sem prazo de fim.
  vigencia_fim    TEXT,

  -- Nulo = rascunho. Cliente só lê comunicado publicado e vigente.
  publicado_em    TEXT,

  criado_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,

  CHECK (vigencia_fim IS NULL OR vigencia_fim > vigencia_inicio)
);

CREATE INDEX idx_comunicados_vigencia
  ON comunicados (publicado_em, vigencia_inicio, vigencia_fim);

-- ---------------------------------------------------------------------------
-- Base de conhecimento e perguntas frequentes (seção 5.8; a tela é da 6.14)
-- ---------------------------------------------------------------------------

CREATE TABLE base_conhecimento (
  id              TEXT PRIMARY KEY,
  -- Nulo = todas as empresas, que é o caso normal: a base é da Flex.
  organization_id TEXT REFERENCES organizations (id) ON DELETE CASCADE,

  tipo            TEXT NOT NULL CHECK (tipo IN ('ARTIGO', 'FAQ', 'VIDEO')),
  categoria       TEXT NOT NULL CHECK (length(trim(categoria)) BETWEEN 2 AND 60),
  titulo          TEXT NOT NULL CHECK (length(trim(titulo)) BETWEEN 3 AND 160),
  corpo           TEXT NOT NULL CHECK (length(trim(corpo)) BETWEEN 10 AND 20000),
  -- Só em `VIDEO`. O conteúdo é texto da Flex e sai da tela sem HTML cru.
  video_url       TEXT,

  publicado_em    TEXT,
  ordem           INTEGER NOT NULL DEFAULT 0,

  criado_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,

  CHECK (tipo = 'VIDEO' OR video_url IS NULL)
);

CREATE INDEX idx_base_conhecimento_busca
  ON base_conhecimento (publicado_em, categoria, ordem, titulo);
