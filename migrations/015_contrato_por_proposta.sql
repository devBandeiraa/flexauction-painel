-- 015_contrato_por_proposta.sql — uma proposta, um contrato vivo.
--
-- D-232 decidiu a regra e `converterPropostaEmContrato` a cumpre: a segunda
-- conversão da mesma proposta é recusada, e a conferência roda dentro da
-- transação. Faltava o árbitro do banco. A revisão da 3.14 (achado 4) mediu o
-- furo: um `INSERT INTO contratos` direto com o mesmo `proposta_id` era aceito,
-- e ficavam dois contratos vivos para a mesma proposta — o irmão gêmeo que
-- ninguém sabe qual vale, e que a leitura da tela só mostrava pela metade.
--
-- Mesmo princípio de D-228: invariante que tem de valer depois da escrita é
-- regra de banco, não promessa de aplicação. O irmão desta regra (`codigo`) já
-- tinha `UNIQUE`; esta passa a ter também.
--
-- Índice **parcial**, e os dois recortes são deliberados:
--   * `proposta_id IS NOT NULL` — contrato de renovação nasce sem proposta de
--     origem (a coluna é anulável de propósito), e `NULL` não colide em
--     SQLite, mas o predicado deixa a intenção escrita;
--   * `excluido_em IS NULL` — rascunho descartado não ocupa a vaga, que é o
--     que permite converter de novo depois do descarte (D-230 e D-232).
--
-- Reverter: `DROP INDEX idx_contratos_proposta_viva`.

CREATE UNIQUE INDEX idx_contratos_proposta_viva
  ON contratos (proposta_id)
  WHERE proposta_id IS NOT NULL AND excluido_em IS NULL;
