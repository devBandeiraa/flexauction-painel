-- 012_estado_cliente_sem_atalho.sql — fecha os três atalhos que sobraram na
-- garantia de `011_clientes.sql`: "nenhuma mudança de estado do cliente sem o
-- histórico que a explica" (D-165).
--
-- Migração aplicada é imutável, então a correção é uma migração nova. Achados
-- 2 da revisão independente da tarefa 3.8 — e o registro de progresso que
-- afirmava não haver furo estava errado, corrigido junto.
--
-- ---------------------------------------------------------------------------
-- Os três atalhos
-- ---------------------------------------------------------------------------
-- 1. **Reuso de linha antiga.** O gatilho de 011 exigia *existir* uma linha
--    com o mesmo `de`, `para` e `ocorrido_em`, sem exigir que fosse a linha
--    desta mudança. Todo cliente que já foi suspenso e voltou tem, no passado,
--    uma transição cujo `de` é o estado atual — e um UPDATE à mão podia
--    reapontar para ela:
--
--      -- ciclo normal: PROSPECT→EM_IMPLANTACAO→ATIVO→SUSPENSO→ATIVO
--      UPDATE organizations SET status = 'SUSPENSO', status_em = '…T18:00Z';
--      -- passava, sem linha nova, com o histórico terminando em SUSPENSO→ATIVO
--
--    O cliente ficava suspenso, `status_em` recuava uma hora, e o histórico
--    passava a contradizer o estado. A correção é exigir que o tempo do estado
--    **ande para frente**: uma linha antiga tem `ocorrido_em` anterior ao
--    `status_em` vigente, então deixa de servir. De quebra resolve o empate de
--    milissegundo, em que duas transições casavam com o mesmo `status_em`.
--
-- 2. **Nascer pronto.** `INSERT` criava organização em qualquer estado, sem
--    histórico e sem data. Organização nasce `PROSPECT` — é o que a seção 2
--    já dizia em palavras ("cadastro não é contratação") e o que
--    `STATUS_ORGANIZACAO_AO_GANHAR` afirma em código.
--
-- 3. **`INSERT OR REPLACE`.** Ele apaga e insere, então não dispara gatilho de
--    UPDATE nenhum: trocava o estado de uma linha existente passando por fora.
--    O gatilho de INSERT do item 2 é o que o barra, porque a linha substituta
--    também nasce por INSERT e também precisa ser `PROSPECT`.

DROP TRIGGER trg_organizations_status_exige_transicao;

-- ---------------------------------------------------------------------------
-- Mudança de estado: exige histórico desta mudança, e o tempo anda para frente.
--
-- Aborta quando qualquer uma das três coisas é verdade:
--   * a mudança não grava `status_em` — sem ele não há como dizer qual
--     transição é esta;
--   * `status_em` não é posterior ao anterior — recuar ou repetir o instante é
--     o que permitia reaproveitar linha antiga;
--   * não existe a linha de histórico com este `de`, este `para` e este
--     instante.
--
-- `COALESCE(OLD.status_em, '')` cobre a organização cujo `status_em` ainda é
-- nulo: string vazia é menor que qualquer data ISO, então a primeira transição
-- sempre anda para frente.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_organizations_status_exige_transicao
AFTER UPDATE OF status ON organizations
FOR EACH ROW
WHEN NEW.status <> OLD.status
  AND (
    NEW.status_em IS NULL
    OR NEW.status_em <= COALESCE(OLD.status_em, '')
    OR NOT EXISTS (
      SELECT 1 FROM organization_status_transicoes
       WHERE organization_id = NEW.id
         AND de = OLD.status
         AND para = NEW.status
         AND ocorrido_em = NEW.status_em
    )
  )
BEGIN
  SELECT RAISE(
    ABORT,
    'mudanca de status de cliente exige linha nova em organization_status_transicoes com o mesmo de/para e status_em posterior ao anterior'
  );
END;

-- ---------------------------------------------------------------------------
-- Nascimento: organização nasce PROSPECT, sempre.
--
-- Fecha o INSERT direto e o INSERT OR REPLACE. Quem quiser um cliente em
-- implantação grava a transição e atualiza, que é o caminho que deixa rastro —
-- inclusive o seed de desenvolvimento, que fazia o atalho.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_organizations_nasce_prospect
BEFORE INSERT ON organizations
FOR EACH ROW
WHEN NEW.status <> 'PROSPECT'
BEGIN
  SELECT RAISE(
    ABORT,
    'organizacao nasce PROSPECT: cadastro nao e contratacao. Mude o estado por organization_status_transicoes'
  );
END;

-- ---------------------------------------------------------------------------
-- Índice simples por organização em `organization_contatos`.
--
-- Os dois índices de 011 que começam por `organization_id` são parciais
-- (`WHERE excluido_em IS NULL`), então o `ON DELETE CASCADE` da organização
-- varria a tabela para achar as linhas já excluídas logicamente. O índice
-- não-único parcial era, ainda por cima, quase idêntico ao único — sai.
-- Achado 12 da revisão.
-- ---------------------------------------------------------------------------
DROP INDEX idx_organization_contatos_org;
CREATE INDEX idx_organization_contatos_org ON organization_contatos (organization_id);
