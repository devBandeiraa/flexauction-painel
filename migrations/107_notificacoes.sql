-- 107_notificacoes.sql — centro de notificações: notificação, preferência por
-- usuário e histórico de envio (seção 6.10; tarefa 7.7).
--
-- Faixa 100–199: migração nascida na frente B, que trabalha em paralelo com a
-- frente A (faixa 017–099). Nada aqui depende de tabela da faixa da outra
-- frente — `organizations` e `users` são de 001.
--
-- ---------------------------------------------------------------------------
-- A notificação é de uma pessoa, não de uma empresa
-- ---------------------------------------------------------------------------
-- `destinatario_user_id` é NOT NULL e é o recorte mais forte desta migração: a
-- leitura filtra por destinatário **e** por empresa, nessa ordem. Notificação
-- não tem "caixa de entrada da empresa" que um colega abre: avisar o financeiro
-- do cliente que a fatura venceu é avisar aquela pessoa, e quem mais precisar
-- saber recebe a sua própria linha. Um aviso, um destinatário, uma linha.
--
-- `organization_id` é anulável porque aviso interno da Flex não tem empresa (a
-- fila de chamados encheu, um contrato venceu e ninguém assumiu). Nulo aqui
-- significa "da Flex", nunca "de todas" — é o oposto de `comunicados` da 104, e
-- a diferença está no CHECK logo abaixo: `area = 'CENTRAL'` **exige** empresa, e
-- `area = 'PAINEL'` a proíbe. Sem esse par, uma notificação da Central sem
-- empresa escaparia de todo filtro por tenant.
--
-- ---------------------------------------------------------------------------
-- Preferência: o canal interno não entra
-- ---------------------------------------------------------------------------
-- `notificacao_preferencias.canal` só aceita `EMAIL` e `WHATSAPP`. O canal
-- interno — o sino — é a própria linha de `notificacoes`, e desligá-lo
-- esvaziaria o histórico que a pessoa consulta para saber o que aconteceu. O
-- opt-out existe para o que chega **de fora** do sistema, que é o que
-- interrompe o dia de alguém.
--
-- Ausência de linha não é opt-out: é o padrão do tipo, declarado em
-- `lib/notificacoes/catalogo.ts`. Gravar o padrão de todo tipo para todo
-- usuário encheria a tabela de linha redundante e, pior, congelaria o padrão no
-- dia do cadastro — mudar o padrão de um tipo deixaria de alcançar quem já
-- existia. A tabela guarda só a escolha explícita.
--
-- ---------------------------------------------------------------------------
-- Histórico de envio: uma linha por canal, com status e motivo
-- ---------------------------------------------------------------------------
-- `notificacao_envios` registra a tentativa pelos canais externos (o interno
-- não é envio). O ciclo é `ENFILEIRADO` -> `ENVIADO` ou `FALHOU`, e a linha
-- nasce **antes** da chamada ao fornecedor: envio que morre no meio deixa
-- rastro de que foi tentado, em vez de desaparecer. `FALHOU` exige
-- `motivo_falha`, e `ENVIADO` exige `enviado_em` — status sem a evidência
-- correspondente é status que ninguém pode conferir.
--
-- `chave_idempotencia` é UNIQUE e determinística (notificação + canal): a
-- segunda tentativa de despachar a mesma notificação pelo mesmo canal falha no
-- banco em vez de mandar o aviso duas vezes. É a mesma regra dos alertas de
-- cobrança da 023, e é o que a rodada das automações (tarefa 7.10) vai usar.
--
-- Reverter: `DROP TABLE` das três, na ordem inversa (envios, preferências,
-- notificações), e tirar `notificacoes` e `notificacao_envios` de
-- `TABELAS_MULTI_TENANT` em `lib/db/repositorio.ts`. Nenhuma tabela de fora as
-- referencia.

-- ---------------------------------------------------------------------------
-- Notificações
-- ---------------------------------------------------------------------------

CREATE TABLE notificacoes (
  id                   TEXT PRIMARY KEY,

  -- Empresa do dado avisado. Nulo = aviso interno da Flex (ver cabeçalho).
  organization_id      TEXT REFERENCES organizations (id) ON DELETE CASCADE,

  -- A pessoa que recebe. Uma linha por destinatário, sempre.
  destinatario_user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,

  -- Chave do catálogo em `lib/notificacoes/catalogo.ts`, ex.:
  -- `fatura.vencida`. O texto fica na linha porque ele conta o que aconteceu
  -- naquele dia; o catálogo diz como montá-lo e por quais canais mandar.
  tipo                 TEXT NOT NULL,

  -- Onde a pessoa lê o aviso. Decide o sino que o conta e a tela que o lista.
  area                 TEXT NOT NULL CHECK (area IN ('PAINEL', 'CENTRAL')),

  titulo               TEXT NOT NULL CHECK (length(titulo) BETWEEN 1 AND 160),
  corpo                TEXT NOT NULL CHECK (length(corpo) BETWEEN 1 AND 2000),

  -- A que o aviso se refere, nos mesmos nomes da trilha de auditoria.
  entidade             TEXT,
  entidade_id          TEXT,

  -- Para onde o aviso leva, como rota relativa da própria aplicação. Endereço
  -- absoluto não entra: notificação que leva para fora é vetor de phishing
  -- assinado pela plataforma.
  caminho              TEXT CHECK (caminho IS NULL OR caminho LIKE '/%'),

  -- Opcional, UNIQUE quando presente: evita o aviso repetido quando a mesma
  -- condição é avaliada duas vezes (a rodada das automações da 7.10).
  chave_idempotencia   TEXT UNIQUE,

  criada_em            TEXT NOT NULL,
  lida_em              TEXT,

  -- Central sem empresa escaparia do filtro por tenant; Painel com empresa
  -- faria aviso interno da Flex aparecer no recorte de um cliente.
  CHECK (
    (area = 'CENTRAL' AND organization_id IS NOT NULL) OR
    (area = 'PAINEL'  AND organization_id IS NULL)
  )
);

-- O sino: contagem de não lidas de uma pessoa, e a lista da tela na mesma
-- ordem. Destinatário primeiro, porque é por ele que toda leitura entra.
CREATE INDEX idx_notificacoes_destinatario
  ON notificacoes (destinatario_user_id, lida_em, criada_em DESC);

CREATE INDEX idx_notificacoes_organizacao
  ON notificacoes (organization_id, criada_em DESC);

-- ---------------------------------------------------------------------------
-- Preferências
-- ---------------------------------------------------------------------------

CREATE TABLE notificacao_preferencias (
  user_id        TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  tipo           TEXT NOT NULL,
  canal          TEXT NOT NULL CHECK (canal IN ('EMAIL', 'WHATSAPP')),
  ativo          INTEGER NOT NULL CHECK (ativo IN (0, 1)),
  atualizado_em  TEXT NOT NULL,

  PRIMARY KEY (user_id, tipo, canal)
) WITHOUT ROWID;

-- ---------------------------------------------------------------------------
-- Histórico de envio
-- ---------------------------------------------------------------------------

CREATE TABLE notificacao_envios (
  id                   TEXT PRIMARY KEY,
  notificacao_id       TEXT NOT NULL REFERENCES notificacoes (id) ON DELETE CASCADE,

  -- Copiados da notificação para que o histórico tenha recorte próprio: a tela
  -- de histórico filtra aqui, sem depender de JOIN para isolar empresa.
  organization_id      TEXT REFERENCES organizations (id) ON DELETE CASCADE,
  destinatario_user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,

  canal                TEXT NOT NULL CHECK (canal IN ('EMAIL', 'WHATSAPP')),

  -- Endereço ou telefone usado na tentativa. Fica guardado porque "mandamos
  -- para onde?" é a primeira pergunta de quem não recebeu.
  destino              TEXT NOT NULL,

  -- Classificação do envio na porta de integração, ex.:
  -- `notificacao.fatura.vencida`.
  etiqueta             TEXT NOT NULL,

  status               TEXT NOT NULL
                       CHECK (status IN ('ENFILEIRADO', 'ENVIADO', 'FALHOU')),
  motivo_falha         TEXT,

  -- Do fornecedor, quando o envio chega a acontecer.
  adaptador            TEXT,
  envio_id             TEXT,
  repetido             INTEGER NOT NULL DEFAULT 0 CHECK (repetido IN (0, 1)),

  chave_idempotencia   TEXT NOT NULL UNIQUE,

  criado_em            TEXT NOT NULL,
  atualizado_em        TEXT NOT NULL,
  enviado_em           TEXT,

  -- Status sem a evidência dele é status que ninguém confere.
  CHECK (status <> 'FALHOU' OR motivo_falha IS NOT NULL),
  CHECK ((status = 'ENVIADO') = (enviado_em IS NOT NULL))
);

CREATE INDEX idx_notificacao_envios_notificacao
  ON notificacao_envios (notificacao_id, canal);

CREATE INDEX idx_notificacao_envios_destinatario
  ON notificacao_envios (destinatario_user_id, criado_em DESC);

CREATE INDEX idx_notificacao_envios_organizacao
  ON notificacao_envios (organization_id, criado_em DESC);
