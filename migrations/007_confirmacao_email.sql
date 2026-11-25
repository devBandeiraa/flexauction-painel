-- 007_confirmacao_email.sql — prova de posse do e-mail do representante
-- (seção 4.2: "validar e confirmar posse por link ou código").
--
-- Tabela separada de `password_reset_tokens` de propósito: são dois direitos
-- diferentes. O token de redefinição troca a senha de uma conta existente; o
-- de confirmação só atesta que quem recebeu o e-mail controla a caixa. Juntar
-- os dois numa tabela com coluna `tipo` significaria que um defeito de consulta
-- transforma confirmação em troca de senha.
--
-- Como no reset, o banco guarda apenas o **sha256** do token: nem o segredo da
-- URL nem o código digitado existem em texto no banco (seção 8).
CREATE TABLE email_confirmation_tokens (
  id             TEXT PRIMARY KEY,
  token_hash     TEXT NOT NULL UNIQUE,
  user_id        TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- O endereço a que o token se refere. Guardado solto porque a pessoa pode
  -- corrigir o e-mail antes de confirmar: token emitido para o endereço antigo
  -- não vale para o novo.
  email          TEXT NOT NULL,
  ip_solicitante TEXT,
  criado_em      TEXT NOT NULL,
  expira_em      TEXT NOT NULL,
  usado_em       TEXT,
  invalidado_em  TEXT
);

CREATE INDEX idx_email_confirmation_user
  ON email_confirmation_tokens (user_id, usado_em);
-- A contagem de reenvio por janela varre por usuário e data.
CREATE INDEX idx_email_confirmation_janela
  ON email_confirmation_tokens (user_id, criado_em);
