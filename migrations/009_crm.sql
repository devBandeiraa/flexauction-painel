-- 009_crm.sql — CRM comercial: classificação, atribuição de responsável,
-- origem/campanha, histórico de interações e motivo de perda.
-- Seções 6.2 (CRM e interessados), 7 (estados do lead), 8 (separação por
-- empresa) e 10 (Lead/Qualification).
--
-- Convenções herdadas de 001_base.sql: id TEXT opaco gerado na aplicação, data
-- e hora em TEXT ISO-8601 UTC, `organization_id` em toda tabela com dado de
-- cliente, exclusão lógica por `excluido_em`.
--
-- ---------------------------------------------------------------------------
-- As quatro decisões de modelagem desta migração
-- ---------------------------------------------------------------------------
-- 1. Classificação e previsão de fechamento são COLUNAS do lead, não tabelas.
--    São um valor atual por cadastro, lidos em toda linha da lista do funil;
--    tabela à parte custaria um JOIN em cada listagem e não guardaria nada que
--    a auditoria (`audit_log`) já não guarde. Quem mudou, quando, de que valor
--    para qual: isso é a trilha, não coluna de histórico.
--
-- 2. `lead_atribuicoes` é HISTÓRICO, com uma linha aberta por cadastro. O
--    responsável de agora é a linha com `encerrada_em IS NULL`, garantida única
--    por índice parcial — mesma solução de `documento_versoes.atual`. Guardar
--    `leads.responsavel_user_id` em paralelo repetiria o erro que D-006 evita.
--
-- 3. `motivos_perda` NÃO tem tenant, como `tipos_documento`: é vocabulário da
--    Flex para o próprio relatório de perda. Se cada empresa tivesse a própria
--    lista, não daria para somar "quantos perdemos por preço".
--
-- 4. A obrigatoriedade do motivo em `PERDIDO` (seção 6.2) é garantida por
--    GATILHO, e não por `CHECK`. O SQLite não aceita acrescentar `CHECK` de
--    tabela a uma tabela existente, e recriar `leads` para isso trocaria uma
--    garantia pequena pelo risco de perder dado em migração. O gatilho barra
--    tanto o INSERT quanto o UPDATE, inclusive o UPDATE que apaga o motivo de
--    um lead que já está perdido.
--
-- `lead_origens` fica em tabela 1:1 e não em colunas do lead porque
-- `leads.origem` já existe com outro sentido — por qual porta o registro
-- entrou (cadastro público, Painel, importação). Origem de marketing é outra
-- pergunta, com campanha e parâmetros de rastreio, e misturar as duas na mesma
-- coluna apagaria uma das respostas.

-- ---------------------------------------------------------------------------
-- motivos_perda — vocabulário de perda, configurável pelo Painel (seção 6.2).
--
-- Motivo que saiu de uso é desativado (`ativo = 0`), não apagado: lead já
-- perdido precisa continuar sabendo por quê, e o relatório histórico também.
-- ---------------------------------------------------------------------------
CREATE TABLE motivos_perda (
  id            TEXT PRIMARY KEY,
  chave         TEXT NOT NULL UNIQUE,
  nome          TEXT NOT NULL,
  descricao     TEXT,
  -- Pede detalhe escrito junto do motivo. "Outro" sem explicação não serve a
  -- ninguém depois de três meses.
  exige_detalhe INTEGER NOT NULL DEFAULT 0 CHECK (exige_detalhe IN (0, 1)),
  ativo         INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  ordem         INTEGER NOT NULL DEFAULT 0,
  criado_em     TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

CREATE INDEX idx_motivos_perda_ativo ON motivos_perda (ativo, ordem);

-- Catálogo inicial. As chaves precisam bater com `MOTIVOS_PERDA_INICIAIS` de
-- lib/dominio/crm.ts; o teste de schema compara as duas listas.
INSERT INTO motivos_perda (id, chave, nome, descricao, exige_detalhe, ordem, criado_em, atualizado_em) VALUES
  ('mpd_preco', 'PRECO', 'Preço acima do esperado',
   'O interessado considerou o investimento alto para o momento.', 0, 10,
   '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('mpd_sem_orcamento', 'SEM_ORCAMENTO', 'Sem orçamento disponível',
   'Não há verba aprovada para contratar agora.', 0, 20,
   '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('mpd_concorrente', 'CONCORRENTE', 'Escolheu outro fornecedor',
   'Fechou com outra solução. Vale registrar qual no detalhe.', 1, 30,
   '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('mpd_sem_perfil', 'SEM_PERFIL', 'Fora do perfil atendido',
   'A operação do interessado não é atendida pela plataforma.', 0, 40,
   '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('mpd_sem_resposta', 'SEM_RESPOSTA', 'Sem resposta do interessado',
   'Tentativas de contato sem retorno.', 0, 50,
   '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('mpd_projeto_adiado', 'PROJETO_ADIADO', 'Projeto adiado',
   'A empresa decidiu postergar a decisão.', 0, 60,
   '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('mpd_documentacao', 'DOCUMENTACAO_INCOMPLETA', 'Documentação não concluída',
   'A documentação exigida não foi completada.', 0, 70,
   '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('mpd_outro', 'OUTRO', 'Outro motivo',
   'Qualquer razão fora da lista. Exige detalhe escrito.', 1, 999,
   '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');

-- ---------------------------------------------------------------------------
-- Colunas comerciais do lead (seção 6.2: classificar, prever fechamento,
-- registrar motivo de perda).
--
-- ALTER TABLE ADD COLUMN com valor nulo por padrão: nenhum lead existente muda
-- de sentido, porque "ainda não classificado" e "sem previsão" são exatamente
-- o estado em que eles estão.
-- ---------------------------------------------------------------------------
ALTER TABLE leads ADD COLUMN classificacao TEXT
  CHECK (classificacao IS NULL OR classificacao IN ('QUENTE', 'MORNO', 'FRIO'));

-- Data prevista de fechamento, em AAAA-MM-DD. É estimativa comercial, não
-- compromisso contratual.
ALTER TABLE leads ADD COLUMN previsao_fechamento_em TEXT
  CHECK (previsao_fechamento_em IS NULL
         OR previsao_fechamento_em GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');

-- Motivo de perda. ON DELETE não é declarável aqui (o SQLite não aceita
-- REFERENCES com ação em ADD COLUMN sem valor nulo por padrão), e o catálogo é
-- desativado em vez de apagado, então a referência não fica órfã.
ALTER TABLE leads ADD COLUMN motivo_perda_id TEXT REFERENCES motivos_perda (id);
ALTER TABLE leads ADD COLUMN motivo_perda_detalhe TEXT;

CREATE INDEX idx_leads_classificacao
  ON leads (classificacao, status) WHERE excluido_em IS NULL;
CREATE INDEX idx_leads_previsao
  ON leads (previsao_fechamento_em) WHERE excluido_em IS NULL AND previsao_fechamento_em IS NOT NULL;
CREATE INDEX idx_leads_motivo_perda ON leads (motivo_perda_id);

-- Lead perdido sem motivo é o relatório de perda vazio (seção 6.2: "registrar
-- motivo de perda"). O gatilho cobre as três formas de chegar lá: nascer
-- perdido, virar perdido e perder o motivo depois.
CREATE TRIGGER trg_leads_perda_exige_motivo_insert
BEFORE INSERT ON leads
WHEN NEW.status = 'PERDIDO' AND NEW.motivo_perda_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'lead perdido exige motivo de perda');
END;

CREATE TRIGGER trg_leads_perda_exige_motivo_update
BEFORE UPDATE ON leads
WHEN NEW.status = 'PERDIDO' AND NEW.motivo_perda_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'lead perdido exige motivo de perda');
END;

-- ---------------------------------------------------------------------------
-- lead_atribuicoes — responsável comercial, com histórico (seção 6.2).
--
-- O responsável é usuário da Flex (`users.escopo = 'FLEX'`), e isso é regra de
-- aplicação: o banco não enxerga o escopo pela chave estrangeira. O teste de
-- isolamento garante o outro lado, que é o que importa aqui — a atribuição
-- pertence à organização do lead.
-- ---------------------------------------------------------------------------
CREATE TABLE lead_atribuicoes (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  lead_id         TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,

  -- Quem passa a responder pelo cadastro. ON DELETE RESTRICT seria pior:
  -- impediria desligar quem saiu da Flex. A exclusão de usuário é lógica
  -- (`users.excluido_em`), então na prática a linha não fica órfã; se ficar,
  -- `responsavel_nome` ainda diz de quem era.
  responsavel_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  responsavel_nome    TEXT NOT NULL,

  atribuida_em        TEXT NOT NULL,
  atribuida_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  -- Por que mudou de responsável, quando houver o que dizer.
  motivo              TEXT,

  -- Fim da responsabilidade. NULL = é o responsável de agora.
  encerrada_em        TEXT,
  encerrada_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,

  criado_em           TEXT NOT NULL,
  atualizado_em       TEXT NOT NULL,

  CHECK (encerrada_em IS NULL OR encerrada_em >= atribuida_em)
);

-- Um responsável de cada vez. Dois abertos ao mesmo tempo é o defeito clássico
-- de histórico sem fechamento, e aqui o banco o impede.
CREATE UNIQUE INDEX idx_lead_atribuicoes_aberta
  ON lead_atribuicoes (lead_id) WHERE encerrada_em IS NULL;
CREATE INDEX idx_lead_atribuicoes_lead ON lead_atribuicoes (lead_id, atribuida_em);
CREATE INDEX idx_lead_atribuicoes_org ON lead_atribuicoes (organization_id);
-- Fila "meus interessados": o que está aberto para cada pessoa.
CREATE INDEX idx_lead_atribuicoes_responsavel
  ON lead_atribuicoes (responsavel_user_id) WHERE encerrada_em IS NULL;

-- ---------------------------------------------------------------------------
-- lead_origens — origem e campanha (seção 6.2).
--
-- Uma linha por cadastro. Tudo aqui é interno ao Painel: o interessado não vê
-- nem precisa ver de qual anúncio veio.
-- ---------------------------------------------------------------------------
CREATE TABLE lead_origens (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  lead_id         TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,

  canal           TEXT NOT NULL DEFAULT 'NAO_INFORMADO'
                  CHECK (canal IN (
                    'BUSCA_ORGANICA', 'ANUNCIO', 'REDE_SOCIAL', 'INDICACAO',
                    'EVENTO', 'PROSPECCAO_ATIVA', 'PARCEIRO', 'OUTRO',
                    'NAO_INFORMADO'
                  )),
  campanha        TEXT,
  -- Quem indicou, quando o canal é indicação ou parceiro.
  indicado_por    TEXT,

  -- Parâmetros de rastreio, se a landing os entregar. Guardados como vieram,
  -- sem interpretação: quem souber ler a campanha sabe ler isto.
  utm_source      TEXT,
  utm_medium      TEXT,
  utm_campaign    TEXT,
  utm_term        TEXT,
  utm_content     TEXT,

  observacao      TEXT,

  registrada_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL
);

-- Uma origem por cadastro: duas divergiriam em silêncio, e o relatório de
-- conversão da fase 7 passaria a contar o mesmo lead duas vezes.
CREATE UNIQUE INDEX idx_lead_origens_lead ON lead_origens (lead_id);
CREATE INDEX idx_lead_origens_org ON lead_origens (organization_id);
CREATE INDEX idx_lead_origens_canal ON lead_origens (canal, campanha);

-- ---------------------------------------------------------------------------
-- lead_interacoes — contatos, reuniões, notas e tarefas (seção 6.2).
--
-- Uma tabela e não quatro: os quatro tipos têm o mesmo uso — linha do tempo do
-- cadastro, em ordem — e separá-los obrigaria a unir quatro consultas para
-- montar o histórico, que é a tela que a seção pede. O que cada tipo tem de
-- próprio está em coluna nula com `CHECK` que amarra tipo e campo.
--
-- Tudo aqui é interno ao Painel. O que o interessado deve ler vive em
-- `lead_pendencias.descricao` (006), escrito para ele.
-- ---------------------------------------------------------------------------
CREATE TABLE lead_interacoes (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  lead_id         TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,

  tipo            TEXT NOT NULL CHECK (tipo IN ('CONTATO', 'REUNIAO', 'NOTA', 'TAREFA')),
  -- Como foi feito. Só contato e reunião têm canal; nota e tarefa são registro
  -- interno, sem interlocutor do outro lado.
  canal           TEXT CHECK (canal IS NULL OR canal IN (
                    'TELEFONE', 'EMAIL', 'WHATSAPP', 'PRESENCIAL', 'VIDEO', 'OUTRO'
                  )),
  assunto         TEXT NOT NULL,
  descricao       TEXT,

  -- Quando aconteceu (contato feito, reunião realizada, nota escrita).
  ocorrida_em     TEXT,
  -- Quando vai acontecer (reunião marcada) ou até quando (prazo da tarefa).
  agendada_em     TEXT,

  -- Só tarefa.
  tarefa_status   TEXT CHECK (tarefa_status IS NULL OR tarefa_status IN (
                    'ABERTA', 'CONCLUIDA', 'CANCELADA'
                  )),
  tarefa_responsavel_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  concluida_em    TEXT,

  -- Autoria. O nome fica solto porque a trilha precisa continuar dizendo quem
  -- registrou depois de a pessoa sair da Flex.
  registrada_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  registrada_por_nome    TEXT NOT NULL,

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  excluido_em     TEXT,

  -- Campo de tarefa em linha que não é tarefa seria tarefa invisível: não
  -- apareceria na lista de tarefas e ainda assim teria prazo e responsável.
  CHECK (tipo = 'TAREFA' OR (tarefa_status IS NULL
                             AND tarefa_responsavel_user_id IS NULL
                             AND concluida_em IS NULL)),
  CHECK (tipo <> 'TAREFA' OR tarefa_status IS NOT NULL),
  CHECK (tarefa_status <> 'CONCLUIDA' OR concluida_em IS NOT NULL),
  CHECK (tarefa_status IS NULL OR tarefa_status = 'CONCLUIDA' OR concluida_em IS NULL),
  -- Nota e tarefa não têm canal (ver comentário da coluna).
  CHECK (tipo NOT IN ('NOTA', 'TAREFA') OR canal IS NULL),
  -- Contato precisa dizer como foi feito, senão o histórico não reconstitui
  -- nada: "falamos com a empresa" sem canal nem data não é registro.
  CHECK (tipo <> 'CONTATO' OR (canal IS NOT NULL AND ocorrida_em IS NOT NULL)),
  CHECK (tipo <> 'NOTA' OR ocorrida_em IS NOT NULL),
  -- Reunião tem hora marcada; se já aconteceu, também tem hora de realização.
  CHECK (tipo <> 'REUNIAO' OR agendada_em IS NOT NULL)
);

-- A tela de histórico: do mais recente para o mais antigo.
CREATE INDEX idx_lead_interacoes_lead
  ON lead_interacoes (lead_id, criado_em) WHERE excluido_em IS NULL;
CREATE INDEX idx_lead_interacoes_org ON lead_interacoes (organization_id, lead_id);
-- Fila "minhas tarefas abertas", por prazo.
CREATE INDEX idx_lead_interacoes_tarefas
  ON lead_interacoes (tarefa_responsavel_user_id, tarefa_status, agendada_em)
  WHERE tipo = 'TAREFA' AND excluido_em IS NULL;
CREATE INDEX idx_lead_interacoes_agenda
  ON lead_interacoes (agendada_em)
  WHERE agendada_em IS NOT NULL AND excluido_em IS NULL;
