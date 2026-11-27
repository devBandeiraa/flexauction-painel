-- 016_documento_por_cadastro.sql — um dossiê por cadastro, não por empresa.
--
-- D-144 e D-261 recortaram a **leitura** dos documentos pelo cadastro: o
-- dossiê do cadastro fechado não conta na exigência do cadastro novo. Faltava
-- a contraparte da **escrita**, e a revisão da 3.24 mediu o beco sem saída:
-- `dossieExistente` procurava por empresa + tipo + título, então o reenvio no
-- cadastro novo caía como versão 2 do dossiê do cadastro velho, com o
-- `lead_id` antigo intacto; a leitura recortada escondia essa versão, e este
-- índice recusava criar o dossiê do cadastro novo. O arquivo era aceito,
-- gravado e auditado — e sumia da tela, com a exigência obrigatória parada em
-- "ausente" para sempre.
--
-- O cadastro entra na chave do dossiê. `coalesce(lead_id, '')` porque em
-- SQLite `NULL` não colide com `NULL` em índice único, e o dossiê sem cadastro
-- (empresa já cliente, fase 4) também precisa de vaga única.
--
-- Ressalva: 008 declarou `ON DELETE SET NULL` em `documentos.lead_id` para o
-- documento sobreviver ao lead apagado. Com o cadastro dentro do índice único,
-- essa garantia passa a ser condicional: se a empresa já tiver um dossiê sem
-- cadastro do mesmo tipo e título, apagar o lead fisicamente viola a
-- unicidade. Nenhum código de aplicação apaga lead, e falhar alto é melhor que
-- colapsar dois dossiês em um — mas fica escrito.
--
-- Efeito colateral desejado: o dossiê do cadastro fechado continua onde está,
-- com as versões, as decisões e o motivo da recusa presos ao cadastro que os
-- gerou. Nada é remendado nem movido, e a análise do cadastro antigo continua
-- contando a mesma história.
-- ---------------------------------------------------------------------------
DROP INDEX idx_documentos_unico;

CREATE UNIQUE INDEX idx_documentos_unico
  ON documentos (organization_id, coalesce(lead_id, ''), tipo_documento_id, coalesce(titulo, ''))
  WHERE excluido_em IS NULL;
