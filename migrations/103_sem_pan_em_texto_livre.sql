-- 103 — nenhum número de cartão em texto livre do financeiro
-- ===========================================================================
--
-- Numerada em 103, e não em 024, porque trava um campo de `dados_cobranca`,
-- tabela criada na 102 pela frente B: migração só enxerga o que veio antes
-- dela. As duas frentes já estão juntas, então a numeração segue a última que
-- existe em `migrations/`.
--
-- Achado da revisão do portão da fase 5. `payment_method_tokens` recusa PAN e
-- CVV por `CHECK` desde a 021, e o cabeçalho da 102 afirma, por escrito, que
-- "aqui não entra número de cartão, CVV, validade nem titular". Só que três
-- campos de texto livre do financeiro ficaram de fora da trava:
--
--   * `dados_cobranca.observacao_nota` (600 caracteres, digitados pelo cliente
--     num formulário rotulado "o que deve constar na nota" — exatamente o
--     "campinho para anotar o cartão" contra o qual a 102 adverte);
--   * `payments.justificativa` (texto do operador no lançamento manual);
--   * `invoice_itens.descricao` (texto do operador na cobrança avulsa).
--
-- Os três vão crus para `audit_log`, que é append-only: um PAN digitado ali
-- ficaria guardado para sempre, contra o limite "nenhum número de cartão ou
-- CVV armazenado".
--
-- **Por que gatilho e não `CHECK`.** Acrescentar `CHECK` a tabela que já existe
-- exige, no SQLite, recriar a tabela inteira e recarregar os dados — operação
-- cara e arriscada em três tabelas de dinheiro, com chaves estrangeiras
-- apontando para elas. O gatilho `BEFORE INSERT`/`BEFORE UPDATE` com
-- `RAISE(ABORT)` faz a mesma recusa, no mesmo instante, e é reversível com um
-- `DROP TRIGGER`. A regra é a mesma da 021: 13 dígitos contíguos — o menor PAN
-- que existe — depois de tirados espaço, hífen e ponto.
--
-- A guarda do banco é a última, não a primeira: `lib/central/dados-cobranca.ts`
-- e `lib/financeiro/interno/conciliacao.ts` recusam antes, com mensagem de
-- tela. Esta aqui é a que vale mesmo que alguém escreva SQL à mão.
--
-- Reverter: `DROP TRIGGER` nos seis gatilhos abaixo.

-- dados_cobranca.observacao_nota ---------------------------------------------
CREATE TRIGGER trg_dados_cobranca_observacao_sem_pan_insert
BEFORE INSERT ON dados_cobranca
WHEN NEW.observacao_nota IS NOT NULL
 AND replace(replace(replace(NEW.observacao_nota, ' ', ''), '-', ''), '.', '') GLOB
     '*[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]*'
BEGIN
  SELECT RAISE(ABORT, 'observacao_nota: sequencia longa de digitos parece numero de cartao');
END;

CREATE TRIGGER trg_dados_cobranca_observacao_sem_pan_update
BEFORE UPDATE OF observacao_nota ON dados_cobranca
WHEN NEW.observacao_nota IS NOT NULL
 AND replace(replace(replace(NEW.observacao_nota, ' ', ''), '-', ''), '.', '') GLOB
     '*[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]*'
BEGIN
  SELECT RAISE(ABORT, 'observacao_nota: sequencia longa de digitos parece numero de cartao');
END;

-- payments.justificativa ------------------------------------------------------
CREATE TRIGGER trg_payments_justificativa_sem_pan_insert
BEFORE INSERT ON payments
WHEN NEW.justificativa IS NOT NULL
 AND replace(replace(replace(NEW.justificativa, ' ', ''), '-', ''), '.', '') GLOB
     '*[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]*'
BEGIN
  SELECT RAISE(ABORT, 'justificativa: sequencia longa de digitos parece numero de cartao');
END;

CREATE TRIGGER trg_payments_justificativa_sem_pan_update
BEFORE UPDATE OF justificativa ON payments
WHEN NEW.justificativa IS NOT NULL
 AND replace(replace(replace(NEW.justificativa, ' ', ''), '-', ''), '.', '') GLOB
     '*[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]*'
BEGIN
  SELECT RAISE(ABORT, 'justificativa: sequencia longa de digitos parece numero de cartao');
END;

-- invoice_itens.descricao -----------------------------------------------------
CREATE TRIGGER trg_invoice_itens_descricao_sem_pan_insert
BEFORE INSERT ON invoice_itens
WHEN NEW.descricao IS NOT NULL
 AND replace(replace(replace(NEW.descricao, ' ', ''), '-', ''), '.', '') GLOB
     '*[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]*'
BEGIN
  SELECT RAISE(ABORT, 'descricao: sequencia longa de digitos parece numero de cartao');
END;

CREATE TRIGGER trg_invoice_itens_descricao_sem_pan_update
BEFORE UPDATE OF descricao ON invoice_itens
WHEN NEW.descricao IS NOT NULL
 AND replace(replace(replace(NEW.descricao, ' ', ''), '-', ''), '.', '') GLOB
     '*[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]*'
BEGIN
  SELECT RAISE(ABORT, 'descricao: sequencia longa de digitos parece numero de cartao');
END;
