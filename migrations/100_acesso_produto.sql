-- 100_acesso_produto.sql — acesso ao sistema de leilões (seção 5.7; tarefa 4.13).
--
-- Numeração na faixa 100–199 de propósito: esta migração nasce na frente B, que
-- trabalha em paralelo com a frente A (faixa 017–099). As duas faixas nunca se
-- cruzam, e nenhuma tabela daqui depende de tabela criada na faixa da outra
-- frente antes de as branches estarem juntas.
--
-- ---------------------------------------------------------------------------
-- O que esta tabela guarda — e o que ela nunca guarda
-- ---------------------------------------------------------------------------
-- Guarda **endereço** e **permissão de mostrar o endereço**: os links do
-- ambiente do cliente (back-end do leiloeiro, site público, homologação) e os
-- links de treinamento e documentação, mais o estado da liberação.
--
-- **Nenhuma coluna aqui é capaz de guardar senha, credencial, token ou chave do
-- produto** (seção 5.7: "não expor credenciais compartilhadas nem armazenar
-- senhas do back-end do cliente"; seção 8). Não há coluna de usuário, de senha,
-- de segredo nem de "observação" livre — observação livre é exatamente onde uma
-- senha acaba colada. Quem precisar de acesso entra com a credencial própria na
-- aplicação de destino; o papel desta tabela termina no endereço.
--
-- ---------------------------------------------------------------------------
-- `implantacao_id` sem chave estrangeira, de propósito
-- ---------------------------------------------------------------------------
-- A liberação dos links pertence ao provisionamento, e o inventário de
-- implantações só nasce na fase 6 (seção 6.7). A coluna existe desde já para
-- que a ligação não exija alterar linha depois, mas fica **anulável e sem
-- REFERENCES**: apontar para tabela inexistente não compila no SQLite, e criar
-- aqui uma tabela de implantação pela metade seria inventar modelo de dados
-- fora da fase dele. A migração da fase 6 acrescenta a restrição.
--
-- ---------------------------------------------------------------------------
-- Uma linha viva por empresa
-- ---------------------------------------------------------------------------
-- O registro é a ficha de acesso da empresa, não um histórico: o histórico é a
-- trilha (`audit_log`), que guarda autor, data, origem, valor anterior e valor
-- novo de cada campo. O índice único parcial cobra a linha única.
--
-- Reverter: `DROP TABLE product_access` e tirar `product_access` de
-- `TABELAS_MULTI_TENANT` em `lib/db/repositorio.ts`. Nenhuma outra tabela a
-- referencia.

CREATE TABLE product_access (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,

  -- Os quatro endereços da tabela da seção 5.7. Todos anuláveis: a ficha nasce
  -- vazia quando a Flex começa a preencher, e homologação é opcional por
  -- especificação. A aplicação exige `https://` e recusa qualquer outro esquema
  -- (`lib/produto/acesso-produto.ts`): `javascript:` num link que a Central
  -- desenha seria execução de script escolhida por quem preencheu o campo.
  url_backend      TEXT,
  url_site         TEXT,
  url_homologacao  TEXT,
  url_treinamento  TEXT,
  url_documentacao TEXT,

  -- Estado da liberação do ambiente. Começa bloqueado: o padrão do sistema é
  -- não dar acesso (seções 2 e 14), e liberar é ato explícito e auditado.
  liberacao_status TEXT NOT NULL DEFAULT 'BLOQUEADO'
                   CHECK (liberacao_status IN ('BLOQUEADO', 'LIBERADO')),
  -- Quando e por quem. Preenchidos na transição para LIBERADO e mantidos
  -- depois do bloqueio, porque "já esteve liberado, por decisão de alguém" é
  -- fato que a trilha e a tela precisam.
  liberado_em      TEXT,
  liberado_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,

  -- Vínculo com a implantação da fase 6. Anulável e sem FK: ver o cabeçalho.
  implantacao_id   TEXT,

  criado_em        TEXT NOT NULL,
  atualizado_em    TEXT NOT NULL,
  excluido_em      TEXT
);

-- Uma ficha de acesso viva por empresa.
CREATE UNIQUE INDEX idx_product_access_org
  ON product_access (organization_id)
  WHERE excluido_em IS NULL;

-- Índice sem filtro parcial, pelo mesmo motivo de 012 e 019: o
-- `ON DELETE CASCADE` da organização varre inclusive linha já excluída.
CREATE INDEX idx_product_access_org_todas ON product_access (organization_id);
