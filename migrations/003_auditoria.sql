-- 003_auditoria.sql — trilha de auditoria.
-- Seção 2 ("alterações relevantes devem gerar histórico com autor, data/hora,
-- origem e valores anteriores/novos") e seção 6.10 (auditoria consultável).
--
-- Decisões do formato:
--   * uma linha por campo alterado, não uma linha por requisição. É o que
--     permite responder "quem mudou este valor e de quanto para quanto";
--   * o ator é guardado por id E por e-mail. O id dá o vínculo; o e-mail
--     sobrevive à exclusão do usuário, e trilha que desaparece não é trilha;
--   * `organization_id` é o tenant do dado tocado, não o do ator. Evento
--     interno da Flex fica com NULL;
--   * a tabela é append-only por contrato de código (lib/auditoria.ts não expõe
--     update nem delete) e o teste de cobertura da fase 7 vigia isso.

CREATE TABLE audit_log (
  id              TEXT PRIMARY KEY,

  -- Quem
  ator_user_id    TEXT REFERENCES users (id) ON DELETE SET NULL,
  ator_email      TEXT,
  ator_nome       TEXT,
  ator_tipo       TEXT NOT NULL DEFAULT 'USUARIO'
                  CHECK (ator_tipo IN ('USUARIO', 'SISTEMA', 'ANONIMO')),

  -- Quando
  ocorrido_em     TEXT NOT NULL,

  -- De onde
  origem_area     TEXT NOT NULL CHECK (origem_area IN ('PAINEL', 'CENTRAL', 'PUBLICO', 'API', 'SISTEMA')),
  origem_ip       TEXT,
  origem_user_agent TEXT,
  sessao_id       TEXT,

  -- O que
  organization_id TEXT REFERENCES organizations (id) ON DELETE SET NULL,
  acao            TEXT NOT NULL,
  entidade        TEXT NOT NULL,
  entidade_id     TEXT,
  campo           TEXT,
  valor_anterior  TEXT,
  valor_novo      TEXT,
  -- Contexto extra em JSON, para o que não cabe em campo/valor (ex.: motivo).
  detalhe         TEXT
);

-- Consulta da seção 6.10: por período, cliente, responsável e status.
CREATE INDEX idx_audit_org_data ON audit_log (organization_id, ocorrido_em);
CREATE INDEX idx_audit_entidade ON audit_log (entidade, entidade_id, ocorrido_em);
CREATE INDEX idx_audit_ator ON audit_log (ator_user_id, ocorrido_em);
CREATE INDEX idx_audit_acao ON audit_log (acao, ocorrido_em);
