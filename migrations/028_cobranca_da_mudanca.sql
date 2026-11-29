-- 028_cobranca_da_mudanca.sql — quem cobra a mudança de infraestrutura
-- (seções 5.6 e 7; tarefa 6.8, correção da revisão).
--
-- ---------------------------------------------------------------------------
-- O defeito que esta coluna corrige
-- ---------------------------------------------------------------------------
-- A regra da seção 5.6 é "confirmação de preço e aceite antes da execução", e a
-- primeira versão da tarefa 6.8 decidia se o aceite era exigido olhando só
-- `preco_centavos`: nulo, nenhum aceite. Só que nulo tem **dois** significados
-- opostos:
--
--   1. a Flex não fatura esta infraestrutura (`CLIENTE_DIRETO`): não há valor
--      da Flex, e não há aceite de preço a pedir;
--   2. a Flex fatura, e o preço ainda não foi definido (`SOB_CONSULTA`): há
--      valor, ele só não é conhecido — e é justamente o caso em que o aceite
--      mais importa.
--
-- Como `027_catalogo_upgrade.sql` semeia o catálogo inteiro sem preço (de
-- propósito: preço é decisão humana), o caso 2 é o **normal**, e o sistema saía
-- da migração executando toda mudança faturada pela Flex sem aceite nenhum.
--
-- A correção é guardar no pedido o que era verdade quando ele nasceu. Não é
-- derivável depois: o modelo de responsabilidade da empresa muda (tarefa 6.2),
-- e um pedido de março não pode passar a ser cobrado porque a configuração
-- mudou em agosto.
--
-- ---------------------------------------------------------------------------
-- O preenchimento das linhas que já existem
-- ---------------------------------------------------------------------------
-- A configuração vigente da empresa é a melhor verdade disponível para as
-- linhas anteriores a esta migração, e o padrão é 0 — "a Flex não cobra" — para
-- empresa sem configuração. O padrão conservador é esse e não o contrário:
-- marcar como faturado um pedido que não é faria a Central pedir aceite de um
-- valor que não existe, que é a outra metade do mesmo defeito.

ALTER TABLE change_requests
  ADD COLUMN cobranca_da_flex INTEGER NOT NULL DEFAULT 0
  CHECK (cobranca_da_flex IN (0, 1));

UPDATE change_requests
   SET cobranca_da_flex = 1
 WHERE EXISTS (
   SELECT 1
     FROM infrastructures i
    WHERE i.organization_id = change_requests.organization_id
      AND i.vigencia_fim IS NULL
      AND i.excluido_em IS NULL
      AND i.responsabilidade_financeira = 'FATURADO_FLEX'
 );

-- ---------------------------------------------------------------------------
-- Nenhuma execução de mudança faturada antes de o preço existir
-- ---------------------------------------------------------------------------
-- O mesmo desenho dos gatilhos de `024`: a regra que não se negocia é imposta
-- no banco, e não só na rotina que amanhã alguém reescreve. Mudança cobrada
-- pela Flex não chega a EXECUTANDO nem a CONCLUIDA com o preço por definir.
CREATE TRIGGER trg_change_requests_execucao_exige_preco_insert
BEFORE INSERT ON change_requests
FOR EACH ROW
WHEN NEW.status IN ('EXECUTANDO', 'CONCLUIDA')
  AND NEW.cobranca_da_flex = 1
  AND NEW.preco_centavos IS NULL
BEGIN
  SELECT RAISE(ABORT, 'mudanca faturada pela Flex exige preco definido antes da execucao');
END;

CREATE TRIGGER trg_change_requests_execucao_exige_preco
BEFORE UPDATE OF status ON change_requests
FOR EACH ROW
WHEN NEW.status IN ('EXECUTANDO', 'CONCLUIDA')
  AND NEW.cobranca_da_flex = 1
  AND NEW.preco_centavos IS NULL
BEGIN
  SELECT RAISE(ABORT, 'mudanca faturada pela Flex exige preco definido antes da execucao');
END;

-- ---------------------------------------------------------------------------
-- Nenhuma execução de mudança cobrada sem o aceite do cliente
-- ---------------------------------------------------------------------------
-- A seção 5.6 é literal: "aceite antes da execução". Valor zero é cortesia
-- decidida por uma pessoa e não pede aceite de preço; qualquer valor acima de
-- zero, sim.
CREATE TRIGGER trg_change_requests_execucao_exige_aceite_insert
BEFORE INSERT ON change_requests
FOR EACH ROW
WHEN NEW.status IN ('EXECUTANDO', 'CONCLUIDA')
  AND NEW.cobranca_da_flex = 1
  AND (COALESCE(NEW.preco_centavos, 0) > 0 OR COALESCE(NEW.proporcional_centavos, 0) > 0)
  AND NEW.aceito_em IS NULL
BEGIN
  SELECT RAISE(ABORT, 'mudanca com valor da Flex exige aceite do cliente antes da execucao');
END;

CREATE TRIGGER trg_change_requests_execucao_exige_aceite
BEFORE UPDATE OF status ON change_requests
FOR EACH ROW
WHEN NEW.status IN ('EXECUTANDO', 'CONCLUIDA')
  AND NEW.cobranca_da_flex = 1
  AND (COALESCE(NEW.preco_centavos, 0) > 0 OR COALESCE(NEW.proporcional_centavos, 0) > 0)
  AND NEW.aceito_em IS NULL
BEGIN
  SELECT RAISE(ABORT, 'mudanca com valor da Flex exige aceite do cliente antes da execucao');
END;

-- Apagar o aceite de uma mudança já em execução reabriria o portão pelo lado
-- de fora, como em `trg_change_requests_validacao_nao_se_apaga`.
CREATE TRIGGER trg_change_requests_aceite_nao_se_apaga
BEFORE UPDATE OF aceito_em ON change_requests
FOR EACH ROW
WHEN OLD.status IN ('EXECUTANDO', 'CONCLUIDA')
  AND OLD.aceito_em IS NOT NULL
  AND NEW.aceito_em IS NULL
BEGIN
  SELECT RAISE(ABORT, 'mudanca em execucao nao perde o aceite do cliente');
END;
