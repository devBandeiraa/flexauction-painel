-- 101_politica_inadimplencia.sql — política de suspensão por inadimplência
-- (seções 5.5, 6.5 e 15; tarefa 5.14).
--
-- Numeração na faixa 100–199 de propósito: esta migração nasce na frente B,
-- que trabalha em paralelo com a frente A (faixa 017–099). As duas faixas nunca
-- se cruzam, e nada aqui depende de tabela criada na faixa da outra frente.
--
-- ---------------------------------------------------------------------------
-- Esta tabela não decide nada: ela guarda o que uma pessoa decidiu
-- ---------------------------------------------------------------------------
-- A seção 15 lista "política de suspensão por inadimplência, tolerância,
-- reativação e cancelamento" como decisão **pendente**, e pendente ela fica: a
-- migração cria a linha padrão da Flex com todos os números nulos, e o sistema
-- não suspende, não cancela e não avisa ninguém enquanto os três campos de
-- regra não tiverem valor gravado por um usuário identificado.
--
-- É por isso que `definida_por_user_id` e `definida_em` existem: a política só
-- vale quando se sabe quem respondeu por ela. `politicaEstaDefinida`
-- (`lib/dominio/financeiro-interno.ts`) é a única leitura dessa condição, e
-- `acaoDevida` devolve `NENHUMA` sempre que ela é falsa.
--
-- ---------------------------------------------------------------------------
-- Uma linha por alvo, e o alvo pode ser a própria Flex
-- ---------------------------------------------------------------------------
-- A política é **por organização** (seção 6.5), com o padrão da Flex valendo
-- para quem não tiver a sua. Os dois moram na mesma tabela porque a leitura
-- vigente é "a da empresa, senão a da Flex" — duas tabelas dariam dois
-- caminhos de leitura para a mesma pergunta.
--
-- `alvo` existe para que o "uma linha só" seja cobrado pelo banco inclusive na
-- linha padrão: `UNIQUE (organization_id)` deixa passar vários NULL no SQLite,
-- e índice único sobre expressão constante não é portável. O `CHECK` amarra
-- `alvo` a `organization_id`, então a redundância não pode divergir.
--
-- ---------------------------------------------------------------------------
-- Não há coluna de "ligada"
-- ---------------------------------------------------------------------------
-- Estado vale por si: política com os três campos preenchidos e um autor está
-- em vigor; política sem eles não faz nada. Uma chave de liga-desliga seria um
-- quarto estado ("preenchida mas dormindo") que nenhuma tela desta fase pede, e
-- acrescentá-la depois é uma coluna anulável a mais, sem reescrever dado.
--
-- ---------------------------------------------------------------------------
-- O histórico é a trilha
-- ---------------------------------------------------------------------------
-- A linha é a política vigente, não um log de versões: quem mudou o quê,
-- quando, de que valor para que valor fica em `audit_log`, que é append-only e
-- guarda autor, data, origem, valor anterior e valor novo (seção 8). A tela lê
-- o histórico de lá.
--
-- Reverter: `DROP TABLE politicas_inadimplencia` e tirar
-- `politicas_inadimplencia` de `TABELAS_MULTI_TENANT` em
-- `lib/db/repositorio.ts`. Nenhuma outra tabela a referencia.

CREATE TABLE politicas_inadimplencia (
  id              TEXT PRIMARY KEY,

  -- Empresa a que a política pertence. NULL é o padrão da Flex.
  organization_id TEXT REFERENCES organizations (id) ON DELETE CASCADE,
  -- Espelho de `organization_id` com 'PADRAO_FLEX' no lugar do NULL, só para o
  -- índice único poder cobrar uma linha por alvo. Ver o cabeçalho.
  alvo            TEXT NOT NULL,

  -- -------------------------------------------------------------------------
  -- Os três campos de regra. Todos anuláveis, todos nulos ao nascer.
  -- -------------------------------------------------------------------------
  -- Dias corridos depois do vencimento que a empresa tem antes de a suspensão
  -- ser devida. Zero é decisão válida ("suspende no dia seguinte"), e por isso
  -- o padrão é NULL e não 0: nulo quer dizer "ninguém decidiu ainda".
  dias_tolerancia       INTEGER CHECK (dias_tolerancia IS NULL
                                       OR (dias_tolerancia >= 0 AND dias_tolerancia <= 365)),

  -- Dias corridos **desde o vencimento** (não desde a suspensão) a partir dos
  -- quais o cancelamento é devido. Contar do vencimento deixa a régua inteira
  -- numa só origem: duas origens obrigariam toda leitura a saber a data em que
  -- a suspensão aconteceu, que é dado de outra tabela.
  dias_ate_cancelamento INTEGER CHECK (dias_ate_cancelamento IS NULL
                                       OR (dias_ate_cancelamento >= 0
                                           AND dias_ate_cancelamento <= 1095)),
  -- O que acontece quando a empresa quita o atraso: volta sozinha, ou espera
  -- liberação de alguém da Flex.
  reativacao      TEXT CHECK (reativacao IS NULL
                              OR reativacao IN ('AUTOMATICA', 'MANUAL')),

  -- -------------------------------------------------------------------------
  -- Quem respondeu pela política que está aí
  -- -------------------------------------------------------------------------
  -- Sem autor não há política: `politicaEstaDefinida` exige os dois campos.
  -- `ON DELETE SET NULL` segue o resto do esquema — e a trilha, que guarda nome
  -- e e-mail do ator, continua sabendo quem foi mesmo se o usuário sair.
  definida_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  definida_em          TEXT,

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,

  -- -------------------------------------------------------------------------
  -- Restrições de tabela. Ficam no fim porque o SQLite não aceita coluna
  -- depois da primeira restrição de tabela.
  -- -------------------------------------------------------------------------
  -- `alvo` é espelho de `organization_id`, e o CHECK impede que os dois
  -- divirjam: sem ele a redundância de que o índice único precisa viraria porta
  -- para uma linha de empresa se passar pelo padrão da Flex.
  CHECK (
    (organization_id IS NULL AND alvo = 'PADRAO_FLEX')
    OR (organization_id IS NOT NULL AND alvo = organization_id)
  ),
  -- Cancelar antes de suspender não é régua, é erro de digitação.
  CHECK (dias_tolerancia IS NULL
         OR dias_ate_cancelamento IS NULL
         OR dias_ate_cancelamento >= dias_tolerancia)
);

-- Uma política por alvo, inclusive a padrão da Flex.
CREATE UNIQUE INDEX idx_politica_inadimplencia_alvo
  ON politicas_inadimplencia (alvo);

-- Índice sem filtro parcial, pelo mesmo motivo de 012, 019 e 100: o
-- `ON DELETE CASCADE` da organização varre a tabela por `organization_id`.
CREATE INDEX idx_politica_inadimplencia_org
  ON politicas_inadimplencia (organization_id);

-- A linha padrão da Flex, vazia. Ela nasce aqui para que a tela tenha o que
-- mostrar ("padrão não definido") sem precisar criar linha na primeira
-- leitura — leitura que cria dado é leitura que grava sem auditoria.
INSERT INTO politicas_inadimplencia
  (id, organization_id, alvo, criado_em, atualizado_em)
VALUES
  ('pin_padrao_flex', NULL, 'PADRAO_FLEX', '2026-11-29T00:00:00.000Z',
   '2026-11-29T00:00:00.000Z');
