-- 022_webhook_pagamento.sql — eventos de webhook do gateway de pagamento.
-- Seções 5.5 ("sincronizar status por webhook do gateway, com validação de
-- assinatura e idempotência"), 7 (fatura: "webhooks idempotentes e
-- conciliação"), 8 e 13 ("faturas e pagamentos refletem eventos confirmados
-- pelo gateway, sem duplicidade por reenvio de webhook"). Tarefa 5.6.
--
-- Convenções herdadas de 001_base.sql e 021_financeiro.sql: id TEXT opaco
-- gerado na aplicação, instante em TEXT ISO-8601 UTC, dinheiro em centavos
-- inteiros, `organization_id` em toda linha que fala de um cliente.
--
-- ---------------------------------------------------------------------------
-- O que esta tabela é, e por que ela existe separada de `payments`
-- ---------------------------------------------------------------------------
-- `payments.gateway_pagamento_id` já é único: o mesmo pagamento do gateway não
-- entra duas vezes. Isso resolve a duplicidade do **dinheiro**, e não resolve a
-- duplicidade do **evento** — reenvio de um evento de recusa criaria uma
-- segunda tentativa de cobrança no histórico, reenvio de um estorno tentaria
-- estornar o que já voltou, e nenhum dos dois toca a chave de pagamento. Então
-- o registro do evento é o ponto de idempotência: um evento do fornecedor entra
-- uma vez, e o que ele produziu fica escrito ao lado dele.
--
-- ---------------------------------------------------------------------------
-- Por que evento com assinatura inválida NÃO entra aqui
-- ---------------------------------------------------------------------------
-- Esta é a decisão de segurança da migração. O corpo de um evento cuja
-- assinatura não confere é texto de desconhecido: dele não se extrai nem o
-- identificador. Se ele entrasse, qualquer um na internet poderia gravar
-- `evento_id` à escolha e, com isso, **bloquear** o evento verdadeiro que
-- chegasse depois — a idempotência viraria arma. Assinatura inválida vira
-- evento de auditoria (`pagamento.webhook.assinatura_invalida`) e nada mais; o
-- corpo não é interpretado, não é guardado e não é logado.
--
-- ---------------------------------------------------------------------------
-- Reprocessamento seguro
-- ---------------------------------------------------------------------------
-- `resultado` separa o que terminou do que falhou no meio:
--
--   * `APLICADO` — o evento mudou dinheiro ou histórico. Reenvio é recusado;
--   * `IGNORADO` — o evento é legítimo e não havia o que fazer (cobrança que a
--     plataforma não conhece, estado que não muda nada). Reenvio é recusado;
--   * `RETIDO` — o evento é legítimo, **deveria** ter efeito, e a plataforma não
--     pode aplicá-lo sozinha: confirmação sem valor, confirmação acima do saldo,
--     fatura em estado que não aceita pagamento, estorno parcial de fatura
--     quitada. Reenvio não resolve nenhum desses (achado da revisão: devolvê-los
--     como falha punha o fornecedor num laço eterno de 500), então a linha fica
--     na fila para uma pessoa decidir, pela conciliação manual da seção 6.5;
--   * `ERRO` — a aplicação falhou por defeito ou indisponibilidade. **Este, e só
--     este, é reprocessável**: o reenvio do mesmo evento retoma do começo e
--     incrementa `tentativas`.
--
-- O id interno não é regenerado no reprocessamento: a linha é a mesma, e é dela
-- que se lê quantas vezes o fornecedor insistiu.
--
-- Nada de PAN em nenhum campo de texto, pela mesma regra de 021: tirados
-- espaço, hífen e ponto, nenhum campo livre aceita 13 dígitos seguidos.

CREATE TABLE gateway_eventos (
  id              TEXT PRIMARY KEY,

  -- Qual adaptador validou e interpretou. Faz parte da identidade do evento:
  -- trocar de fornecedor não faz o id dele colidir com o do anterior.
  adaptador       TEXT NOT NULL,
  -- O identificador do evento no fornecedor. É a chave da idempotência.
  evento_id       TEXT NOT NULL,
  -- Tipo normalizado pela porta (vocabulário da Flex, não do fornecedor).
  tipo            TEXT NOT NULL,

  -- A cobrança a que o evento se refere, do lado do gateway. É por ela que a
  -- fatura é encontrada — nunca por organização vinda do corpo do evento.
  gateway_cobranca_id TEXT NOT NULL,

  -- A quem o evento acabou se referindo, resolvido **no servidor**. Nulo
  -- enquanto o evento não encontrou fatura (evento órfão, `IGNORADO`).
  organization_id TEXT REFERENCES organizations (id) ON DELETE CASCADE,
  invoice_id      TEXT,
  payment_id      TEXT,

  valor_centavos  INTEGER CHECK (valor_centavos IS NULL OR valor_centavos > 0),

  recebido_em     TEXT NOT NULL,
  processado_em   TEXT,
  resultado       TEXT NOT NULL
                  CHECK (resultado IN ('APLICADO', 'IGNORADO', 'RETIDO', 'ERRO')),
  -- Por que foi ignorado, ou o que falhou. Frase curta, de catálogo fechado na
  -- aplicação — não é mensagem de exceção crua.
  detalhe         TEXT,
  tentativas      INTEGER NOT NULL DEFAULT 1 CHECK (tentativas > 0),

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,

  CHECK (length(trim(adaptador)) > 0),
  CHECK (length(trim(evento_id)) > 0),
  CHECK (length(trim(tipo)) > 0),
  CHECK (length(trim(gateway_cobranca_id)) > 0),
  CHECK (detalhe IS NULL OR length(trim(detalhe)) > 0),
  -- Terminou é ter data de processamento; `ERRO` é o que ficou sem terminar.
  CHECK ((resultado = 'ERRO') = (processado_em IS NULL)),
  -- Falha e descarte explicam-se; aplicação bem-sucedida não precisa.
  CHECK (resultado = 'APLICADO' OR detalhe IS NOT NULL),
  -- Evento que mudou algo diz de quem é e qual fatura tocou.
  CHECK (resultado <> 'APLICADO' OR (organization_id IS NOT NULL AND invoice_id IS NOT NULL)),
  -- Nada de PAN em campo de **texto livre** (mesma regra de 021).
  --
  -- `evento_id` e `gateway_cobranca_id` ficam de fora da varredura de propósito,
  -- e o achado é da revisão desta tarefa: identificador de fornecedor costuma
  -- ser numérico — um epoch em milissegundos tem exatamente treze dígitos —, e
  -- a regra recusava evento de pagamento legítimo como se fosse cartão.
  -- Confirmação de dinheiro perdida por isso é pior que o risco coberto: esses
  -- dois campos são identificadores, não texto que alguém digita, e `detalhe`,
  -- que é frase, continua barrado. A porta recusa PAN em todo o corpo antes de
  -- chegar aqui (`validarEntradaDeCartao`).
  CHECK (detalhe IS NULL
         OR replace(replace(replace(detalhe, ' ', ''), '-', ''), '.', '') NOT GLOB
    '*[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]*'),

  -- FK de uma coluna só, pela decisão 7 de 021: `SET NULL` em chave composta
  -- anularia `organization_id` junto. Que fatura e pagamento sejam da mesma
  -- empresa do evento é cobrado por gatilho, adiante.
  FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE SET NULL,
  FOREIGN KEY (payment_id) REFERENCES payments (id) ON DELETE SET NULL
);

-- A idempotência, no banco: um evento por fornecedor.
CREATE UNIQUE INDEX idx_gateway_eventos_identidade
  ON gateway_eventos (adaptador, evento_id);

-- ---------------------------------------------------------------------------
-- A cobrança do gateway aponta para uma fatura, e só uma
-- ---------------------------------------------------------------------------
-- É por `invoices.gateway_fatura_id` que o evento encontra a fatura. Sem este
-- índice, duas faturas poderiam carregar a mesma cobrança do fornecedor e o
-- webhook escolheria uma delas por ordem de leitura — pagamento lançado na
-- fatura errada, sem erro nenhum aparecendo. 021 criou a coluna; a unicidade
-- entra agora, junto com o código que depende dela.
CREATE UNIQUE INDEX idx_invoices_gateway_fatura
  ON invoices (gateway_fatura_id)
  WHERE gateway_fatura_id IS NOT NULL;

CREATE INDEX idx_gateway_eventos_fatura ON gateway_eventos (invoice_id, organization_id);
CREATE INDEX idx_gateway_eventos_cobranca ON gateway_eventos (gateway_cobranca_id);
CREATE INDEX idx_gateway_eventos_organizacao ON gateway_eventos (organization_id, recebido_em);
-- Fila do que ficou para reprocessar e fila do que espera uma pessoa.
CREATE INDEX idx_gateway_eventos_erro ON gateway_eventos (recebido_em) WHERE resultado = 'ERRO';
CREATE INDEX idx_gateway_eventos_retido ON gateway_eventos (recebido_em) WHERE resultado = 'RETIDO';

-- ---------------------------------------------------------------------------
-- A identidade do evento não muda, e a empresa dele não muda
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_gateway_eventos_identidade_imutavel
BEFORE UPDATE OF adaptador, evento_id, gateway_cobranca_id, recebido_em ON gateway_eventos
FOR EACH ROW
WHEN NEW.adaptador IS NOT OLD.adaptador
  OR NEW.evento_id IS NOT OLD.evento_id
  OR NEW.gateway_cobranca_id IS NOT OLD.gateway_cobranca_id
  OR NEW.recebido_em IS NOT OLD.recebido_em
BEGIN
  SELECT RAISE(ABORT, 'a identidade de um evento de gateway nao muda');
END;

CREATE TRIGGER trg_gateway_eventos_organizacao_imutavel
BEFORE UPDATE OF organization_id ON gateway_eventos
FOR EACH ROW
WHEN OLD.organization_id IS NOT NULL AND NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a empresa de um evento de gateway nao muda depois de resolvida');
END;

-- ---------------------------------------------------------------------------
-- O evento só aponta para fatura e pagamento da própria empresa
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_gateway_eventos_fatura_mesma_organizacao_insert
BEFORE INSERT ON gateway_eventos
FOR EACH ROW
WHEN NEW.invoice_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM invoices
     WHERE id = NEW.invoice_id AND organization_id = NEW.organization_id)
BEGIN
  SELECT RAISE(ABORT, 'a fatura do evento e de outra empresa');
END;

CREATE TRIGGER trg_gateway_eventos_fatura_mesma_organizacao_update
BEFORE UPDATE OF invoice_id, organization_id ON gateway_eventos
FOR EACH ROW
WHEN NEW.invoice_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM invoices
     WHERE id = NEW.invoice_id AND organization_id = NEW.organization_id)
BEGIN
  SELECT RAISE(ABORT, 'a fatura do evento e de outra empresa');
END;

CREATE TRIGGER trg_gateway_eventos_pagamento_mesma_organizacao_insert
BEFORE INSERT ON gateway_eventos
FOR EACH ROW
WHEN NEW.payment_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM payments
     WHERE id = NEW.payment_id AND organization_id = NEW.organization_id)
BEGIN
  SELECT RAISE(ABORT, 'o pagamento do evento e de outra empresa');
END;

CREATE TRIGGER trg_gateway_eventos_pagamento_mesma_organizacao_update
BEFORE UPDATE OF payment_id, organization_id ON gateway_eventos
FOR EACH ROW
WHEN NEW.payment_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM payments
     WHERE id = NEW.payment_id AND organization_id = NEW.organization_id)
BEGIN
  SELECT RAISE(ABORT, 'o pagamento do evento e de outra empresa');
END;

-- ---------------------------------------------------------------------------
-- Evento concluído é fato consumado: não volta atrás e não se apaga
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_gateway_eventos_concluido_definitivo
BEFORE UPDATE OF resultado ON gateway_eventos
FOR EACH ROW
WHEN OLD.resultado IN ('APLICADO', 'IGNORADO', 'RETIDO') AND NEW.resultado IS NOT OLD.resultado
BEGIN
  SELECT RAISE(ABORT, 'evento de gateway ja concluido nao muda de resultado');
END;

CREATE TRIGGER trg_gateway_eventos_nao_apaga
BEFORE DELETE ON gateway_eventos
FOR EACH ROW
WHEN OLD.resultado = 'APLICADO'
BEGIN
  SELECT RAISE(ABORT, 'evento de gateway aplicado nao se apaga: ele explica o dinheiro que entrou');
END;
