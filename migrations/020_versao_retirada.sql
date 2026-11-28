-- 020. Retirada da versão de contrato que ficou sem resposta (tarefa 4.11).
--
-- O problema que esta migração resolve, achado na revisão da 4.11: aditivo
-- apresentado e não aceito travava o contrato vigente para sempre. A versão
-- congelada é imutável, `aceitePendenteDoContrato` passa a ser verdadeiro, e
-- com ele nenhuma outra versão se abre e a etapa contratual não libera — sem
-- nenhum caminho para a empresa recusar nem para a Flex retirar. Negociação
-- que morre é fato comum; contrato vigente travado por ela não pode ser.
--
-- A retirada **não apaga nada**: a versão continua na tabela, congelada, com o
-- documento que foi apresentado, e ganha a data, o autor e o motivo da
-- retirada. É o que a seção 5.4 pede ao dizer "mantendo histórico", e é o que
-- distingue retirar de fingir que não houve.
--
-- `atual` volta para a versão anterior, que é a que vigora — por isso a
-- retirada é da versão, não do contrato: o contrato nunca deixou de valer.
ALTER TABLE contrato_versoes ADD COLUMN retirada_em TEXT;
ALTER TABLE contrato_versoes ADD COLUMN retirada_por TEXT REFERENCES users (id);
ALTER TABLE contrato_versoes ADD COLUMN retirada_motivo TEXT;

-- Versão retirada tem as três colunas, ou nenhuma: meia retirada não diz quem
-- retirou nem por quê, e a trilha de auditoria depende das duas respostas.
CREATE TRIGGER trg_contrato_versoes_retirada_completa
BEFORE UPDATE ON contrato_versoes
FOR EACH ROW
WHEN NEW.retirada_em IS NOT NULL
  AND (NEW.retirada_por IS NULL OR NEW.retirada_motivo IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'versao retirada exige data, autor e motivo');
END;

-- Retirada não se desfaz, e não se reescreve: ela é evidência do que aconteceu
-- na negociação, pela mesma razão que o aceite não se reescreve.
CREATE TRIGGER trg_contrato_versoes_retirada_definitiva
BEFORE UPDATE ON contrato_versoes
FOR EACH ROW
WHEN OLD.retirada_em IS NOT NULL
  AND (NEW.retirada_em IS NOT OLD.retirada_em
       OR NEW.retirada_por IS NOT OLD.retirada_por
       OR NEW.retirada_motivo IS NOT OLD.retirada_motivo)
BEGIN
  SELECT RAISE(ABORT, 'retirada de versao nao se desfaz nem se reescreve');
END;

-- Versão retirada nunca é a atual: quem vigora é a anterior.
CREATE TRIGGER trg_contrato_versoes_retirada_nao_atual
BEFORE UPDATE ON contrato_versoes
FOR EACH ROW
WHEN NEW.retirada_em IS NOT NULL AND NEW.atual = 1
BEGIN
  SELECT RAISE(ABORT, 'versao retirada nao pode ser a versao atual');
END;

-- A versão original nunca se retira: retirar a única versão de um contrato
-- deixaria o contrato sem condição nenhuma em vigor.
CREATE TRIGGER trg_contrato_versoes_original_nao_retira
BEFORE UPDATE ON contrato_versoes
FOR EACH ROW
WHEN NEW.retirada_em IS NOT NULL AND OLD.numero = 1
BEGIN
  SELECT RAISE(ABORT, 'a versao original do contrato nao se retira');
END;
