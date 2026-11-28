-- 018_contato_administrativo.sql — abre o papel ADMINISTRATIVO em
-- `organization_contatos` (seção 5.2, "gerenciar contatos administrativo,
-- financeiro e técnico"), que a Central passa a manter na tarefa 4.6.
--
-- Por que uma migração, e não reusar COMERCIAL: o contato comercial de
-- `011_clientes.sql` é quem a equipe da Flex procura para vender e renovar, e
-- quem o preenche é a Flex. O administrativo é quem a empresa indica para o
-- dia a dia da conta — cadastro, contrato, acesso. São duas pessoas
-- diferentes na maioria das empresas, e um papel só com dois rótulos faria a
-- Central e o Painel chamarem a mesma linha por dois nomes.
--
-- O CHECK de uma tabela SQLite não se altera: a migração reconstrói a tabela
-- com o papel novo na lista, copia as linhas e recria os três índices de
-- `011_clientes.sql` sem mudar nenhuma regra deles. Nenhuma outra tabela
-- referencia `organization_contatos`, então o DROP não arrasta ninguém.
--
-- Reverter: migração nova que reconstrua a tabela com a lista antiga de
-- papéis. Enquanto existir linha ADMINISTRATIVO, ela precisa virar OUTRO ou
-- sair antes, senão o CHECK recusa a cópia.

CREATE TABLE organization_contatos_novo (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  tipo            TEXT NOT NULL CHECK (tipo IN (
                    'REPRESENTANTE_LEGAL', 'ADMINISTRATIVO', 'COMERCIAL',
                    'FINANCEIRO', 'TECNICO', 'OUTRO'
                  )),
  nome            TEXT NOT NULL,
  email           TEXT,
  telefone        TEXT,
  cargo           TEXT,
  observacao      TEXT,
  origem_lead_contato_id TEXT REFERENCES lead_contatos (id) ON DELETE SET NULL,
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  excluido_em     TEXT
);

INSERT INTO organization_contatos_novo
  (id, organization_id, tipo, nome, email, telefone, cargo, observacao,
   origem_lead_contato_id, criado_em, atualizado_em, excluido_em)
SELECT id, organization_id, tipo, nome, email, telefone, cargo, observacao,
       origem_lead_contato_id, criado_em, atualizado_em, excluido_em
  FROM organization_contatos;

DROP TABLE organization_contatos;

ALTER TABLE organization_contatos_novo RENAME TO organization_contatos;

-- Um contato por função em cada cliente. `OUTRO` fica de fora, como antes.
CREATE UNIQUE INDEX idx_organization_contatos_tipo
  ON organization_contatos (organization_id, tipo)
  WHERE excluido_em IS NULL AND tipo <> 'OUTRO';

-- Idempotência da cópia feita na promoção a cliente.
CREATE UNIQUE INDEX idx_organization_contatos_origem
  ON organization_contatos (origem_lead_contato_id)
  WHERE origem_lead_contato_id IS NOT NULL;

-- Índice por organização **sem** filtro e sem o tipo: é a forma que
-- `012_estado_cliente_sem_atalho.sql` deixou, e não a de 011. Índice parcial
-- aqui não serve o `ON DELETE CASCADE` da organização, que varre inclusive a
-- linha já excluída logicamente (achado 12 da revisão da tarefa 3.8).
-- Recriar a forma de 011 seria desfazer 012 em silêncio.
CREATE INDEX idx_organization_contatos_org ON organization_contatos (organization_id);
