-- Unicidade de e-mail sem distinção de caixa.
--
-- O índice anterior era sobre a coluna crua, então `admin@flex.test` e
-- `Admin@Flex.test` conviviam como contas diferentes — enquanto toda consulta
-- de autenticação filtra por `lower(email)` e pega a primeira linha, sem
-- ordem definida. Qual conta autentica e qual recebe o link de redefinição
-- ficava indeterminado. Nada explora isso na fase 1 (não há autocadastro), e é
-- exatamente por isso que a hora de fechar é agora, antes da fase 2.
DROP INDEX IF EXISTS idx_users_email;

CREATE UNIQUE INDEX idx_users_email ON users (lower(email));
