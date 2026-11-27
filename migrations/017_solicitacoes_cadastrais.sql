-- 017_solicitacoes_cadastrais.sql — o pedido de alteração de dado sensível
-- (seção 5.2, segundo item).
--
-- Razão social, CNPJ e os dados do representante legal constam do contrato e
-- identificam a empresa: o CNPJ, além disso, identifica o tenant (D-049). A
-- empresa não os edita na Central — ela **pede** a alteração, e a Flex confere.
-- Esta tabela é o pedido: o valor que a empresa quer, o valor que valia quando
-- ela pediu, e a decisão da equipe.
--
-- Por que o valor anterior fica guardado aqui, se a trilha já o registra: o
-- pedido precisa mostrar "de X para Y" enquanto está pendente, antes de haver
-- qualquer alteração para auditar. E, se a ficha mudar por outro caminho entre
-- o pedido e a decisão, a decisão compara o valor de **agora** com o que o
-- pedido viu — quem aprova precisa saber que o chão se moveu.
--
-- Um pedido pendente por campo (índice único parcial): dois pedidos abertos
-- para o mesmo campo são duas verdades sobre o mesmo valor, e aprovar os dois
-- em ordem qualquer deixaria o resultado na mão do relógio. Campo com pedido
-- pendente recusa pedido novo; decidido, libera outro.
--
-- Os CHECKs prendem o que o código promete: pendente não tem decisão, decidida
-- tem, e recusa tem motivo — o cliente lê esse motivo na Central, então ele não
-- pode ser opcional.
-- ---------------------------------------------------------------------------
CREATE TABLE solicitacoes_cadastrais (
  id                  TEXT PRIMARY KEY,
  organization_id     TEXT NOT NULL REFERENCES organizations(id),
  -- Mesmo nome da coluna de `organizations`: o rótulo da tela e o campo da
  -- trilha saem do mesmo lugar, e aprovar é UPDATE nessa coluna.
  campo               TEXT NOT NULL
                      CHECK (campo IN ('razao_social', 'cnpj', 'representante_nome',
                                       'representante_cargo', 'representante_poderes')),
  valor_anterior      TEXT,
  valor_solicitado    TEXT NOT NULL,
  justificativa       TEXT,
  status              TEXT NOT NULL DEFAULT 'PENDENTE'
                      CHECK (status IN ('PENDENTE', 'APROVADA', 'RECUSADA', 'CANCELADA')),
  -- Quem pediu. O nome fica congelado na linha porque o usuário pode sair da
  -- empresa, e o pedido continua tendo autor.
  solicitado_por      TEXT REFERENCES users(id) ON DELETE SET NULL,
  solicitado_por_nome TEXT NOT NULL,
  solicitado_em       TEXT NOT NULL,
  decidido_por        TEXT REFERENCES users(id) ON DELETE SET NULL,
  decidido_por_nome   TEXT,
  decidido_em         TEXT,
  motivo_decisao      TEXT,
  criado_em           TEXT NOT NULL,
  atualizado_em       TEXT NOT NULL,
  excluido_em         TEXT,

  CHECK ((status = 'PENDENTE') = (decidido_em IS NULL)),
  CHECK (status <> 'RECUSADA' OR (motivo_decisao IS NOT NULL AND motivo_decisao <> ''))
);

CREATE UNIQUE INDEX idx_solicitacoes_cadastrais_pendente
  ON solicitacoes_cadastrais (organization_id, campo)
  WHERE status = 'PENDENTE' AND excluido_em IS NULL;

CREATE INDEX idx_solicitacoes_cadastrais_empresa
  ON solicitacoes_cadastrais (organization_id, solicitado_em)
  WHERE excluido_em IS NULL;

