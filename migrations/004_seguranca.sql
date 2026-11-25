-- 004_seguranca.sql — janela de rate limiting por IP e por identidade.
-- Seção 8: "implementar rate limiting e proteção contra CSRF, XSS, SQL
-- injection e abuso".
--
-- Por que no banco e não em memória: o processo do Next.js pode ser reiniciado
-- ou replicado, e um contador em memória zera no restart — o que transforma o
-- limite em teatro. A contagem é de janela deslizante: uma linha por tentativa,
-- contagem das que caem dentro da janela.
--
-- `chave` é opaca de propósito (`ip:<endereço>` ou `id:<identidade>`): o módulo
-- de limite decide a dimensão, a tabela só conta. A identidade é o e-mail
-- tentado ou o id do usuário — nunca a senha nem o token tentados.
CREATE TABLE rate_limit_eventos (
  id          TEXT PRIMARY KEY,
  acao        TEXT NOT NULL,
  dimensao    TEXT NOT NULL CHECK (dimensao IN ('IP', 'IDENTIDADE')),
  chave       TEXT NOT NULL,
  ocorrido_em TEXT NOT NULL
);

-- A consulta quente é sempre "quantos eventos desta ação, nesta chave, depois
-- de tal instante": o índice cobre exatamente isso, na ordem da cláusula.
CREATE INDEX idx_rate_limit_janela
  ON rate_limit_eventos (acao, dimensao, chave, ocorrido_em);

-- A limpeza periódica varre por data, sem olhar chave.
CREATE INDEX idx_rate_limit_idade ON rate_limit_eventos (ocorrido_em);
