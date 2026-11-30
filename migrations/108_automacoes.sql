-- 108_automacoes.sql — automações de eficiência: a rodada registrada e o prazo
-- de validade por tipo de documento (seção 6.10; tarefa 7.10).
--
-- Faixa 100–199: migração nascida na frente B. Nada aqui depende de tabela da
-- faixa da outra frente — `tipos_documento` é de 008 e `notificacoes` é da 107,
-- desta mesma frente.
--
-- ---------------------------------------------------------------------------
-- Por que a rodada é registrada, e por que a chave de idempotência não está aqui
-- ---------------------------------------------------------------------------
-- A automação roda por calendário, sem ninguém olhando. Quando um aviso não
-- chega, a primeira pergunta é "a rodada rodou?", e sem registro a resposta é
-- um palpite. `automacao_rodadas` guarda uma linha por execução de cada
-- automação, com os contadores do que foi avaliado, avisado, repetido e
-- falhou — é o extrato que a operação lê depois.
--
-- A **chave de idempotência** do aviso, essa não ganha tabela: ela é
-- `notificacoes.chave_idempotencia`, que já é UNIQUE desde a 107 e já carrega
-- empresa e destinatário no prefixo. As automações a montam como
-- `<automacao>:<entidade>:<entidade_id>:<janela>`, e é o banco que recusa o
-- segundo aviso — não uma conferência em memória que some quando dois
-- processos rodam juntos. Tabela de "disparos" ao lado seria um segundo
-- registro da mesma verdade, com o risco de os dois discordarem.
--
-- A rodada **não tem** `organization_id`, e não é esquecimento: ela varre
-- todas as empresas de propósito (é rotina de sistema, sem sessão) e guarda só
-- contadores — nenhum dado de cliente. Por isso fica fora de
-- `TABELAS_MULTI_TENANT`: o recorte por empresa mora em cada aviso gerado, que
-- nasce com a empresa da linha de origem.
--
-- ---------------------------------------------------------------------------
-- O prazo de validade é do tipo de documento, não do arquivo
-- ---------------------------------------------------------------------------
-- "Documento vencido ou a vencer" exige saber até quando o documento vale, e
-- não havia onde guardar isso. A coluna entra em `tipos_documento` — o
-- catálogo da Flex — e não em `documento_versoes`, porque a validade é
-- propriedade da **exigência**: certidão negativa vale 90 dias para toda
-- empresa, contrato social não vence para nenhuma. Guardá-la na versão pediria
-- que o analista digitasse a mesma data em cada aprovação, que é a redigitação
-- que a seção 6.4 proíbe — e a primeira digitada errado viraria aviso errado.
--
-- Nulo = não vence, que é o padrão de todo tipo já cadastrado: a migração não
-- inventa prazo para exigência nenhuma.
--
-- Reverter: `DROP TABLE automacao_rodadas` e
-- `ALTER TABLE tipos_documento DROP COLUMN validade_meses`. Nenhuma tabela as
-- referencia, e as automações que as leem param de achar o que avisar.

-- ---------------------------------------------------------------------------
-- Registro das rodadas
-- ---------------------------------------------------------------------------

CREATE TABLE automacao_rodadas (
  id              TEXT PRIMARY KEY,

  -- Chave do catálogo em `lib/automacoes/catalogo.ts`, ex.:
  -- `contrato.vencendo`.
  automacao       TEXT NOT NULL,

  -- O dia civil de Brasília que a rodada avaliou. Duas rodadas no mesmo dia
  -- são duas linhas: a segunda é a que mostra que nada novo saiu.
  dia             TEXT NOT NULL
                  CHECK (dia GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
                         AND date(dia) IS NOT NULL AND dia = date(dia)),

  iniciada_em     TEXT NOT NULL,
  -- Nulo enquanto a rodada corre. Rodada que morre no meio fica com nulo aqui,
  -- que é o rastro de que ela foi tentada — o oposto de desaparecer.
  concluida_em    TEXT,

  -- Linhas que casaram com a condição da automação.
  avaliados       INTEGER NOT NULL DEFAULT 0 CHECK (avaliados >= 0),
  -- Avisos criados agora.
  notificados     INTEGER NOT NULL DEFAULT 0 CHECK (notificados >= 0),
  -- Avisos que a chave de idempotência já cobria: a prova de que rodar de novo
  -- não duplica.
  repetidos       INTEGER NOT NULL DEFAULT 0 CHECK (repetidos >= 0),
  -- Condição devida que não tinha a quem avisar (ninguém com a permissão, ou
  -- sem vínculo ativo). Não é falha: é lacuna de cadastro, e precisa aparecer.
  sem_destinatario INTEGER NOT NULL DEFAULT 0 CHECK (sem_destinatario >= 0),
  -- Erro ao gerar ou despachar um aviso. O motivo do primeiro fica em `erro`.
  falhas          INTEGER NOT NULL DEFAULT 0 CHECK (falhas >= 0),
  erro            TEXT,

  CHECK (erro IS NULL OR falhas > 0)
);

-- "A rodada de ontem rodou?" é a consulta da operação.
CREATE INDEX idx_automacao_rodadas_dia
  ON automacao_rodadas (automacao, dia, iniciada_em DESC);

-- ---------------------------------------------------------------------------
-- Prazo de validade por tipo de documento
-- ---------------------------------------------------------------------------

ALTER TABLE tipos_documento
  ADD COLUMN validade_meses INTEGER
  CHECK (validade_meses IS NULL OR validade_meses > 0);
