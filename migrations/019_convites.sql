-- 019_convites.sql — convite de colaborador da empresa (seção 5.3, "permitir
-- convidar colaboradores, definir perfis, ativar/bloquear usuários, revogar
-- sessões e consultar último acesso"; tarefa 4.8).
--
-- Por que uma tabela, e não um usuário criado logo com senha sorteada: quem
-- convida não deve escolher a senha de outra pessoa, e usuário sem senha
-- própria no banco seria conta com credencial conhecida por um terceiro. O
-- convite guarda a intenção — este e-mail, neste perfil, nesta empresa, até
-- esta hora — e a conta só nasce quando a pessoa convidada aceita e escolhe a
-- senha dela.
--
-- Como nas outras três tabelas de credencial (`002_auth.sql`, `007`), o banco
-- guarda apenas o **sha256** do token: o segredo que vai no link do e-mail não
-- existe em texto em lugar nenhum do banco (seção 8).
--
-- `role_id` referencia `roles` em vez de guardar a chave em texto: o perfil do
-- convite é o mesmo objeto que o vínculo vai receber, e texto solto deixaria
-- aceitar convite para papel que não existe mais. A regra de que só papel de
-- escopo CLIENTE pode ser convidado é da aplicação (`lib/central/usuarios.ts`),
-- porque o CHECK do SQLite não consulta outra tabela.
--
-- Reverter: `DROP TABLE convites_usuario`. Nenhuma outra tabela a referencia;
-- os usuários que nasceram de convite aceito continuam existindo, e o vínculo
-- deles não depende desta linha.

CREATE TABLE convites_usuario (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  -- Em minúsculas, normalizado pela aplicação: o índice de aberto por e-mail
  -- compara texto, e "Ana@" e "ana@" são a mesma caixa postal.
  email           TEXT NOT NULL,
  nome            TEXT NOT NULL,
  role_id         TEXT NOT NULL REFERENCES roles (id),
  token_hash      TEXT NOT NULL UNIQUE,
  convidado_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  criado_em       TEXT NOT NULL,
  expira_em       TEXT NOT NULL,
  aceito_em       TEXT,
  -- Quem a aceitação criou. Fica aqui para a trilha ligar o convite à conta.
  aceito_user_id  TEXT REFERENCES users (id) ON DELETE SET NULL,
  cancelado_em    TEXT,
  cancelado_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  -- Motivo do cancelamento: 'CANCELADO' pela empresa, ou 'SUBSTITUIDO' quando
  -- um convite novo para o mesmo e-mail tomou o lugar deste.
  motivo_cancelamento TEXT
);

-- Um convite aberto por e-mail em cada empresa. Convidar de novo o mesmo
-- endereço substitui o anterior (um link válido por vez, como no reset de
-- senha), e é este índice que impede dois links vivos para a mesma pessoa.
CREATE UNIQUE INDEX idx_convites_abertos
  ON convites_usuario (organization_id, email)
  WHERE aceito_em IS NULL AND cancelado_em IS NULL;

-- Índice por organização sem filtro parcial, pelo mesmo motivo de 012: o
-- `ON DELETE CASCADE` da organização varre inclusive convite já encerrado.
CREATE INDEX idx_convites_org ON convites_usuario (organization_id);

-- A contagem de convites por janela (limite contra enxurrada de e-mail) varre
-- por empresa e data.
CREATE INDEX idx_convites_janela ON convites_usuario (organization_id, criado_em);
