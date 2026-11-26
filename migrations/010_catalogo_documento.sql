-- 010_catalogo_documento.sql — quem pode configurar a lista de documentos
-- exigidos (seção 4.4: "a lista deve ser configurável pelo Painel
-- Administrativo"; seção 6.6: RBAC).
--
-- A tabela `tipos_documento` já nasceu em `008_documentos.sql` com tudo o que a
-- configuração precisa: obrigatoriedade, condição, escopo, formatos, teto de
-- tamanho, sensibilidade, múltiplos dossiês, ordem e `ativo`. O que faltava não
-- era coluna: era a permissão que separa "analisar documento de um
-- interessado" de "mudar a exigência para todos os interessados".
--
-- Por que permissão nova, e não `documento.analisar`: a análise é ato sobre o
-- arquivo de uma empresa, e o catálogo é configuração da plataforma inteira —
-- quem muda um item para OBRIGATORIO passa a cobrar o documento de todo
-- cadastro aberto. São decisões de alcance diferente, e a seção 6.6 manda
-- restringir pelo que o papel precisa.
--
-- Por que só o administrador master: configurar exigência documental é ajuste
-- de política, não trabalho de fila. Comercial, financeiro, suporte e técnico
-- seguem sem ela; se a Flex quiser dar ao comercial, é uma linha em
-- `role_permissions` numa migração nova — nenhum código muda.
INSERT INTO permissions (id, chave, area, descricao) VALUES
  ('per_cat_doc_ger', 'catalogo_documento.gerenciar', 'PAINEL',
   'Configurar a lista de documentos exigidos: obrigatoriedade, condição, formatos e ordem.');

-- `001_base.sql` deu ao administrador master toda permissão de Painel por
-- SELECT, e aquele SELECT rodou antes desta linha existir. Permissão nova
-- precisa do vínculo explícito — é a pegadinha de quem semeia papel por
-- consulta.
INSERT INTO role_permissions (role_id, permission_id) VALUES
  ('rol_admin_master', 'per_cat_doc_ger');
