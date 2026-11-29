-- 029_provisionamento.sql — ordens enviadas ao provedor cloud (seções 6.7, 6.9
-- e 9; tarefa 6.9).
--
-- ---------------------------------------------------------------------------
-- Por que existe uma tabela e não uma chamada solta
-- ---------------------------------------------------------------------------
-- Nenhum provedor cloud foi contratado (seção 9: "automação depende do provedor
-- e do modelo de contratação"), e a regra que não se negocia é "nenhum upgrade
-- de infraestrutura executado sem validação". As duas coisas juntas pedem o
-- mesmo registro: toda vez que a execução de uma mudança chama a porta de
-- provedor, fica gravado **o que foi pedido, a quem, e se alguma coisa real
-- aconteceu do outro lado**.
--
-- Com o adaptador `dev` nada acontece de verdade, e é exatamente isso que
-- `realiza_operacao_real = 0` diz. Sem esta linha, a mudança apareceria como
-- CONCLUIDA na tela e ninguém saberia que o ambiente não foi tocado — que é a
-- pior leitura possível de uma tela de infraestrutura.
--
-- A tabela é só trilha: ela não autoriza nada. A autorização continua sendo a
-- lista vazia de `requisitosDaExecucao` (solicitacoes-tipos.ts), repetida aqui
-- pelo gatilho de baixo, porque trilha que aceita o que a regra proíbe deixa de
-- ser trilha.
CREATE TABLE provisionamentos (
  id                TEXT PRIMARY KEY,
  organization_id   TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  change_request_id TEXT NOT NULL,
  environment_id    TEXT,
  -- O que foi pedido ao provedor, na linguagem neutra da porta.
  operacao          TEXT NOT NULL
                    CHECK (operacao IN ('REDIMENSIONAR', 'MIGRAR', 'MANUTENCAO')),
  -- Nome do adaptador em uso (`dev` hoje). Guardado porque a resposta só se
  -- interpreta sabendo quem respondeu.
  adaptador         TEXT NOT NULL CHECK (length(trim(adaptador)) BETWEEN 2 AND 40),
  -- 0 = o adaptador só simulou. É a diferença entre "o ambiente mudou" e "o
  -- sistema registrou um pedido que ninguém executou".
  realiza_operacao_real INTEGER NOT NULL CHECK (realiza_operacao_real IN (0, 1)),
  status            TEXT NOT NULL
                    CHECK (status IN ('SIMULADO', 'APLICADO', 'FALHOU')),
  -- Resumo legível do que foi pedido e da resposta. Nenhuma credencial entra
  -- aqui: a porta nunca recebe segredo do cliente.
  detalhe           TEXT CHECK (detalhe IS NULL OR length(detalhe) <= 4000),
  mensagem_erro     TEXT CHECK (mensagem_erro IS NULL OR length(mensagem_erro) <= 2000),
  solicitado_por      TEXT REFERENCES users (id) ON DELETE SET NULL,
  solicitado_por_nome TEXT NOT NULL,
  criado_em         TEXT NOT NULL,
  CHECK (status <> 'FALHOU' OR mensagem_erro IS NOT NULL),
  -- Só quem opera de verdade pode dizer "aplicado". A trava é de um lado só:
  -- FALHOU é possível nos dois adaptadores — o que não provisiona falha ao
  -- montar a porta ou ao chamar, e precisa poder registrar isso (achado da
  -- revisão: a equivalência nos dois sentidos proibia o adaptador dev de
  -- gravar falha, e o INSERT abortava com o erro cru subindo pela tela).
  CHECK (status <> 'APLICADO' OR realiza_operacao_real = 1),
  CHECK (status <> 'SIMULADO' OR realiza_operacao_real = 0),
  UNIQUE (id, organization_id),
  FOREIGN KEY (change_request_id, organization_id)
    REFERENCES change_requests (id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (environment_id, organization_id)
    REFERENCES environments (id, organization_id) ON DELETE SET NULL
);

CREATE INDEX idx_provisionamentos_mudanca
  ON provisionamentos (change_request_id, organization_id, criado_em);

CREATE INDEX idx_provisionamentos_empresa
  ON provisionamentos (organization_id, criado_em);

-- ---------------------------------------------------------------------------
-- A regra que não se negocia, no banco
-- ---------------------------------------------------------------------------
-- "Nenhum upgrade de infraestrutura executado sem validação." A ordem só pode
-- existir se a mudança já passou por validação técnica e aprovação, e se ela
-- está em execução ou concluída — nunca a partir de SOLICITADA ou RECUSADA. A
-- janela e o backup entram pela mesma porta quando a mudança derruba o
-- ambiente, repetindo o que a seção 5.6 exige.
CREATE TRIGGER trg_provisionamentos_exige_autorizacao
BEFORE INSERT ON provisionamentos
WHEN NOT EXISTS (
  SELECT 1 FROM change_requests c
   WHERE c.id = NEW.change_request_id
     AND c.organization_id = NEW.organization_id
     AND c.validado_tecnicamente_em IS NOT NULL
     AND c.aprovado_em IS NOT NULL
     AND c.agendado_para IS NOT NULL
     AND c.status IN ('EXECUTANDO', 'CONCLUIDA')
     AND (c.risco_indisponibilidade = 0
          OR (c.janela_manutencao_id IS NOT NULL AND c.politica_backup IS NOT NULL))
)
BEGIN
  SELECT RAISE(ABORT, 'ordem de provisionamento exige mudanca validada, aprovada, agendada e em execucao');
END;

-- A ordem não muda de mão: ela registra o que aconteceu num instante. Permitir
-- UPDATE deixaria uma simulação virar "aplicado" sem nada ter sido aplicado.
CREATE TRIGGER trg_provisionamentos_sem_update
BEFORE UPDATE ON provisionamentos
BEGIN
  SELECT RAISE(ABORT, 'ordem de provisionamento nao se altera: registre outra');
END;
