-- 002_auth.sql — sessão, redefinição de senha, MFA e tentativas de login.
-- Seções 2 (autenticação própria por área), 6.6 (MFA para administradores) e
-- 8 (rate limiting, nunca guardar segredo em texto puro).
--
-- Regra que vale para as três tabelas de credencial: o banco guarda o HASH do
-- valor, nunca o valor. Vazamento de banco não pode virar sessão ativa nem
-- redefinição de senha.

-- ---------------------------------------------------------------------------
-- Sessões. O cookie carrega o token aleatório; aqui fica só o sha256 dele.
-- `escopo` repete o escopo do usuário de propósito: a checagem de área não
-- depende de um JOIN que alguém pode esquecer.
-- `organization_id` é a organização ativa da sessão, resolvida no login a
-- partir do vínculo — nunca de parâmetro de URL (seção 2).
-- ---------------------------------------------------------------------------
CREATE TABLE sessions (
  id              TEXT PRIMARY KEY,
  token_hash      TEXT NOT NULL UNIQUE,
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  escopo          TEXT NOT NULL CHECK (escopo IN ('FLEX', 'CLIENTE')),
  organization_id TEXT REFERENCES organizations (id) ON DELETE CASCADE,
  mfa_exigido     INTEGER NOT NULL DEFAULT 0 CHECK (mfa_exigido IN (0, 1)),
  mfa_verificado_em TEXT,
  ip              TEXT,
  user_agent      TEXT,
  criado_em       TEXT NOT NULL,
  ultimo_uso_em   TEXT NOT NULL,
  expira_em       TEXT NOT NULL,
  revogada_em     TEXT,
  motivo_revogacao TEXT
);

CREATE INDEX idx_sessions_user ON sessions (user_id, revogada_em);
CREATE INDEX idx_sessions_org ON sessions (organization_id) WHERE organization_id IS NOT NULL;
CREATE INDEX idx_sessions_expira ON sessions (expira_em) WHERE revogada_em IS NULL;

-- ---------------------------------------------------------------------------
-- Redefinição de senha. Token de uso único com expiração (tarefa 1.17).
-- ---------------------------------------------------------------------------
CREATE TABLE password_reset_tokens (
  id            TEXT PRIMARY KEY,
  token_hash    TEXT NOT NULL UNIQUE,
  user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  ip_solicitante TEXT,
  criado_em     TEXT NOT NULL,
  expira_em     TEXT NOT NULL,
  usado_em      TEXT,
  invalidado_em TEXT
);

CREATE INDEX idx_password_reset_user ON password_reset_tokens (user_id, usado_em);

-- ---------------------------------------------------------------------------
-- MFA TOTP. O segredo fica cifrado (AES-256-GCM com chave derivada de
-- APP_SECRET) porque é equivalente a uma credencial.
-- ---------------------------------------------------------------------------
CREATE TABLE mfa_secrets (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  segredo_cifrado TEXT NOT NULL,
  algoritmo       TEXT NOT NULL DEFAULT 'TOTP-SHA1-6-30',
  confirmado_em   TEXT,
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  -- Último passo TOTP aceito: barra reuso do mesmo código dentro da janela.
  ultimo_passo    INTEGER
);

CREATE TABLE mfa_recovery_codes (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  codigo_hash TEXT NOT NULL,
  criado_em   TEXT NOT NULL,
  usado_em    TEXT,
  UNIQUE (user_id, codigo_hash)
);

CREATE INDEX idx_mfa_recovery_user ON mfa_recovery_codes (user_id, usado_em);

-- ---------------------------------------------------------------------------
-- Tentativas de login. Base do bloqueio por tentativas e do rate limiting por
-- identidade e por IP (seção 8). Guarda o e-mail tentado mesmo quando ele não
-- existe, para detectar varredura — e nunca a senha tentada.
-- ---------------------------------------------------------------------------
CREATE TABLE login_attempts (
  id          TEXT PRIMARY KEY,
  email       TEXT NOT NULL,
  escopo      TEXT NOT NULL CHECK (escopo IN ('FLEX', 'CLIENTE')),
  user_id     TEXT REFERENCES users (id) ON DELETE SET NULL,
  sucesso     INTEGER NOT NULL CHECK (sucesso IN (0, 1)),
  motivo      TEXT,
  ip          TEXT,
  user_agent  TEXT,
  ocorrido_em TEXT NOT NULL
);

CREATE INDEX idx_login_attempts_email ON login_attempts (email, escopo, ocorrido_em);
CREATE INDEX idx_login_attempts_ip ON login_attempts (ip, ocorrido_em);
