-- ---------------------------------------------------------------------------
-- Responsabilidade financeira da infraestrutura (seções 5.6 e 6.7; tarefa 6.2)
-- ---------------------------------------------------------------------------
-- A seção 5.6 trata este modelo como regra, e não como preferência de tela:
--
--   "quando a infraestrutura for contratada e faturada diretamente pelo
--    cliente junto ao provedor cloud, a Central deve apresentar a
--    infraestrutura como gerenciada/monitorada pela Flex, sem simular cobrança
--    da Flex. (...) Se a Flex contratar e faturar, discriminar claramente os
--    itens e valores."
--
-- A coluna `infrastructures.responsabilidade_financeira` já existe desde a
-- `024`. O que falta é o outro lado da frase: **valor**. Discriminar itens e
-- valores exige um valor por item contratado, e `resources` não tinha nenhum.
--
-- Decisões desta migração:
--
-- 1. O valor mora no recurso, não na configuração. "Discriminar claramente os
--    itens e valores" (seção 5.6) é linha a linha: 4 vCPU, 16 GB de RAM, 200 GB
--    de armazenamento, cada um com o seu preço. Um total na configuração diria
--    quanto, e não de quê.
--
-- 2. O valor é mensal, em centavos inteiros, e anulável. Anulável porque item
--    sem preço acordado é caso real no meio de uma negociação, e zero diria
--    "este item é de graça". A tela soma o que tem e **diz** que a soma é
--    parcial quando falta item — nunca completa o total por conta própria.
--
-- 3. Cobrança da Flex não existe no modelo CLIENTE_DIRETO, e o banco é quem
--    impõe isso. Três gatilhos:
--      - recurso com valor da Flex sob configuração CLIENTE_DIRETO: aborta;
--      - virar CLIENTE_DIRETO com valor da Flex ainda gravado: aborta (quem
--        muda o modelo limpa os valores primeiro, na mesma transação, e a
--        trilha guarda cada valor apagado);
--      - solicitação de mudança com preço ou proporcional sob CLIENTE_DIRETO:
--        aborta. É a simulação de cobrança que a seção 5.6 proíbe, barrada
--        antes de a tarefa 6.7 existir.
--    A regra podia viver só no serviço. No banco ela sobrevive a quem
--    amanhã escrever outro caminho de escrita, e é por isso que ela está aqui:
--    uma tela que simula cobrança da Flex de uma conta que não é da Flex é a
--    tela mentindo sobre dinheiro.
-- ---------------------------------------------------------------------------

ALTER TABLE resources
  ADD COLUMN custo_mensal_centavos INTEGER
  CHECK (custo_mensal_centavos IS NULL OR custo_mensal_centavos >= 0);

-- ---------------------------------------------------------------------------
-- Valor da Flex só existe quando a Flex fatura
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_resources_custo_exige_flex_insert
BEFORE INSERT ON resources
FOR EACH ROW
WHEN NEW.custo_mensal_centavos IS NOT NULL
  AND (
    SELECT i.responsabilidade_financeira
      FROM environments e
      JOIN infrastructures i
        ON i.id = e.infrastructure_id AND i.organization_id = e.organization_id
     WHERE e.id = NEW.environment_id AND e.organization_id = NEW.organization_id
  ) = 'CLIENTE_DIRETO'
BEGIN
  SELECT RAISE(ABORT, 'infraestrutura paga direto ao provedor nao tem valor da Flex');
END;

CREATE TRIGGER trg_resources_custo_exige_flex_update
BEFORE UPDATE OF custo_mensal_centavos ON resources
FOR EACH ROW
WHEN NEW.custo_mensal_centavos IS NOT NULL
  AND (
    SELECT i.responsabilidade_financeira
      FROM environments e
      JOIN infrastructures i
        ON i.id = e.infrastructure_id AND i.organization_id = e.organization_id
     WHERE e.id = NEW.environment_id AND e.organization_id = NEW.organization_id
  ) = 'CLIENTE_DIRETO'
BEGIN
  SELECT RAISE(ABORT, 'infraestrutura paga direto ao provedor nao tem valor da Flex');
END;

-- ---------------------------------------------------------------------------
-- Virar CLIENTE_DIRETO deixando valor da Flex gravado: aborta
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_infrastructures_cliente_direto_sem_valor
BEFORE UPDATE OF responsabilidade_financeira ON infrastructures
FOR EACH ROW
WHEN NEW.responsabilidade_financeira = 'CLIENTE_DIRETO'
  AND EXISTS (
    SELECT 1
      FROM resources r
      JOIN environments e
        ON e.id = r.environment_id AND e.organization_id = r.organization_id
     WHERE e.infrastructure_id = NEW.id
       AND e.organization_id = NEW.organization_id
       AND r.custo_mensal_centavos IS NOT NULL
       AND r.excluido_em IS NULL
  )
BEGIN
  SELECT RAISE(ABORT, 'limpe os valores da Flex antes de passar a cobranca para o provedor');
END;

-- ---------------------------------------------------------------------------
-- Preço de mudança só existe quando a Flex fatura
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_change_requests_preco_exige_flex_insert
BEFORE INSERT ON change_requests
FOR EACH ROW
WHEN (NEW.preco_centavos IS NOT NULL OR NEW.proporcional_centavos IS NOT NULL)
  AND NEW.environment_id IS NOT NULL
  AND (
    SELECT i.responsabilidade_financeira
      FROM environments e
      JOIN infrastructures i
        ON i.id = e.infrastructure_id AND i.organization_id = e.organization_id
     WHERE e.id = NEW.environment_id AND e.organization_id = NEW.organization_id
  ) = 'CLIENTE_DIRETO'
BEGIN
  SELECT RAISE(ABORT, 'mudanca em infraestrutura paga direto ao provedor nao tem preco da Flex');
END;

CREATE TRIGGER trg_change_requests_preco_exige_flex_update
BEFORE UPDATE OF preco_centavos, proporcional_centavos, environment_id ON change_requests
FOR EACH ROW
WHEN (NEW.preco_centavos IS NOT NULL OR NEW.proporcional_centavos IS NOT NULL)
  AND NEW.environment_id IS NOT NULL
  AND (
    SELECT i.responsabilidade_financeira
      FROM environments e
      JOIN infrastructures i
        ON i.id = e.infrastructure_id AND i.organization_id = e.organization_id
     WHERE e.id = NEW.environment_id AND e.organization_id = NEW.organization_id
  ) = 'CLIENTE_DIRETO'
BEGIN
  SELECT RAISE(ABORT, 'mudanca em infraestrutura paga direto ao provedor nao tem preco da Flex');
END;
