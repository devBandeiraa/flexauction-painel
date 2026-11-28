-- 021_financeiro.sql — assinatura, fatura, itens, pagamento, cartão
-- tokenizado e tentativas de cobrança. Seções 5.5 (pagamentos, cartão e
-- faturas), 6.5 (financeiro interno), 7 (estados de assinatura e fatura), 8
-- (nada de dado sensível de cartão; separação por empresa) e 10
-- (Subscription/Invoice/Payment/PaymentMethodToken).
--
-- Convenções herdadas de 001_base.sql: id TEXT opaco gerado na aplicação, data
-- e hora em TEXT ISO-8601 UTC, data civil em AAAA-MM-DD, `organization_id` em
-- toda tabela com dado de cliente, dinheiro em centavos inteiros.
--
-- ---------------------------------------------------------------------------
-- O que esta migração NÃO faz, e não pode fazer
-- ---------------------------------------------------------------------------
-- **Nenhuma coluna capaz de guardar número de cartão ou CVV.** Não é só
-- ausência: `payment_method_tokens` guarda o token do gateway, a bandeira e os
-- **quatro** últimos dígitos, e todos os campos de texto dela recusam valor que,
-- **tirados espaço, hífen e ponto**, tenha 13 dígitos seguidos — que é o menor
-- PAN que existe. `apelido` também recusa três ou quatro dígitos sozinhos, que
-- é a cara de um CVV digitado por engano. Se alguém um dia tentar gravar o
-- cartão ali "só para testar", o banco recusa. Validade entra porque a tela
-- precisa avisar cartão a vencer; titular, não, porque não é necessário para
-- cobrar.
--
-- **Não cria cobrança a partir do cadastro.** Toda assinatura nasce de um
-- contrato **ATIVO** (gatilho `trg_subscriptions_contrato_ativo_insert`), e é
-- assim que "não presumir cobrança automática no cadastro inicial" (seção 5.5)
-- e "cadastro público não gera cliente ativo" (seção 7) ficam garantidos pelo
-- banco, e não pela lembrança de quem escreve a rotina de faturamento.
--
-- **Não guarda evento de webhook.** Idempotência de webhook é a tarefa 5.6, e
-- ela traz a tabela de eventos recebidos. O que já está aqui é a metade que
-- pertence ao dinheiro: `payments.gateway_payment_id` é único, então o mesmo
-- pagamento do gateway não entra duas vezes nem que o evento chegue dez.
--
-- **Não decide política de inadimplência.** Tolerância, suspensão e reativação
-- são a tarefa 5.14 e envolvem decisão humana (prazo e consequência
-- comercial). O que existe aqui é o estado `SUSPENSA`, para ela ocupar.
--
-- ---------------------------------------------------------------------------
-- As decisões de modelagem desta migração
-- ---------------------------------------------------------------------------
-- 1. **Mesma arquitetura de 013 e 014**: FK composta levando o tenant para
--    todo filho, `UNIQUE (id, organization_id)` como destino dessas chaves,
--    índice na ordem exata da chave filha para o cascade não varrer a empresa
--    inteira, e `IS NOT` nas comparações de gatilho (`<>` com NULL é nulo, e
--    `WHEN` nulo é falso — o gatilho não dispararia justamente quando um dos
--    lados é apagado).
--
-- 2. **A assinatura aponta para a versão de contrato**, não só para o
--    contrato: o valor cobrado tem de ser rastreável até o documento que a
--    empresa aceitou. O dinheiro continua vivendo nos itens da proposta
--    congelada; `valor_mensal_centavos` aqui é a condição vigente da
--    assinatura, que aditivo muda — e por isso ela é escrita, não derivada.
--
-- 3. **Fatura abre com itens, e o total é a soma deles.** O gatilho exige, na
--    transição `RASCUNHO → ABERTA`, pelo menos um item e
--    `valor_total_centavos = SUM(quantidade * valor_unitario_centavos)`. Sem
--    isso, o total é um número solto que divergiria da fatura que o cliente
--    vê. Depois de aberta, os itens são imutáveis: fatura apresentada não se
--    reescreve, corrige-se por cancelamento e emissão nova.
--
-- 4. **`valor_pago_centavos` é escrito, e o banco confere contra os
--    pagamentos.** Guardar a soma é o que permite listar inadimplência sem
--    varrer `payments` a cada linha; conferir é o que impede a soma de virar
--    uma segunda verdade. A soma do que abate (PARCIAL e RECEBIDO) nunca passa
--    do total da fatura — multa e juros são **item** da fatura, não excedente
--    de pagamento.
--
-- 5. **Lançamento manual vem com justificativa e autor** (seção 6.5:
--    "lançamento manual com justificativa e auditoria"). `CHECK` e não só
--    gatilho, porque `CHECK` é reavaliado em toda escrita da linha: sem ele um
--    UPDATE em outra coluna apagaria a justificativa de um pagamento que
--    alguém digitou.
--
-- 6. **Tentativa de cobrança é histórico: entra e não muda.** É o que a seção
--    5.5 pede exibir ("histórico de cobranças, tentativas e falhas") e o que
--    permite explicar depois por que a cobrança falhou. Linha de log que pode
--    ser editada não serve de explicação. A exceção é `payment_id`, que a ação
--    de FK anula quando um pagamento pendente é apagado — congelá-lo barraria
--    essa ação, como os ids de usuário em 014.
--
-- 7. **`ON DELETE SET NULL` nunca em chave estrangeira composta.** Medido
--    aqui: o SQLite anula **todas** as colunas da chave filha, inclusive a que
--    carrega o tenant — e `organization_id` é `NOT NULL`, então apagar a
--    empresa falhava com "constraint failed" no meio do cascade, e apagar uma
--    assinatura tentava mudar a empresa da fatura. Os três elos opcionais
--    (`invoices.subscription_id`, `payments.payment_method_token_id` e
--    `cobranca_tentativas.payment_id`) são FK de uma coluna, e um gatilho cobra
--    que o pai seja da mesma empresa. Os elos obrigatórios seguem compostos,
--    como em 013 e 014: lá o cascade apaga, não anula.

-- ---------------------------------------------------------------------------
-- subscriptions — a contratação recorrente (seção 10; estados da seção 7)
-- ---------------------------------------------------------------------------
CREATE TABLE subscriptions (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  -- De onde a cobrança vem. NOT NULL: assinatura sem contrato é cobrança sem
  -- causa, e a seção 5.5 manda a cobrança refletir o contrato aprovado.
  contrato_id     TEXT NOT NULL,
  -- A versão exata que estabeleceu estas condições (decisão 2).
  contrato_versao_id TEXT NOT NULL,

  codigo          TEXT NOT NULL UNIQUE,

  status          TEXT NOT NULL DEFAULT 'PENDENTE'
                  CHECK (status IN ('PENDENTE', 'ATIVA', 'EM_ATRASO', 'SUSPENSA',
                                    'CANCELADA', 'ENCERRADA')),
  status_em       TEXT NOT NULL,

  -- Condições de cobrança. Os nomes e as listas são os de
  -- `lib/dominio/proposta.ts` e `lib/dominio/financeiro.ts`, porque é o mesmo
  -- vocabulário do contrato de onde elas vieram.
  periodicidade   TEXT NOT NULL DEFAULT 'MENSAL'
                  CHECK (periodicidade IN ('MENSAL', 'TRIMESTRAL', 'SEMESTRAL', 'ANUAL')),
  -- Dia de 1 a 28; o teto é 28 porque fevereiro existe (mesma regra de 013).
  dia_vencimento  INTEGER NOT NULL CHECK (dia_vencimento BETWEEN 1 AND 28),
  -- Mensalidade em centavos. Zero é permitido (cortesia, piloto acordado em
  -- contrato); negativo, não: desconto é item de fatura, não mensalidade.
  valor_mensal_centavos INTEGER NOT NULL CHECK (valor_mensal_centavos >= 0),

  inicio_em       TEXT NOT NULL CHECK (inicio_em GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
                        AND date(inicio_em) IS NOT NULL AND inicio_em = date(inicio_em)),
  -- Fim programado (prazo do contrato). Nulo enquanto a renovação for
  -- automática ou indeterminada.
  fim_em          TEXT CHECK (fim_em IS NULL
                        OR (fim_em GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
                            AND date(fim_em) IS NOT NULL AND fim_em = date(fim_em))),
  -- Competência do próximo ciclo a faturar, em AAAA-MM. Quem gera fatura lê
  -- daqui; nulo quando a assinatura não cobra (pendente, suspensa, encerrada).
  proxima_competencia TEXT CHECK (proxima_competencia IS NULL
                        OR (proxima_competencia GLOB '[2-9][0-9][0-9][0-9]-[0-1][0-9]'
                            AND CAST(substr(proxima_competencia, 6, 2) AS INTEGER)
                                BETWEEN 1 AND 12)),

  cancelado_em    TEXT,
  cancelamento_motivo TEXT,
  encerrado_em    TEXT,
  suspenso_em     TEXT,

  -- Identificador da assinatura no gateway, quando houver. Nulo enquanto
  -- nenhum fornecedor estiver contratado — que é o estado de hoje.
  gateway_assinatura_id TEXT,

  criado_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,

  CHECK (length(trim(codigo)) > 0),
  CHECK (fim_em IS NULL OR fim_em >= inicio_em),
  -- Cancelamento vem inteiro: data e motivo, ou nenhum dos dois.
  CHECK ((cancelado_em IS NULL) = (cancelamento_motivo IS NULL)),
  CHECK (cancelamento_motivo IS NULL OR length(trim(cancelamento_motivo)) > 0),
  -- Cada estado terminal exige o fato que o sustenta, e continua exigindo
  -- depois da transição (`CHECK` é reavaliado em toda escrita da linha).
  CHECK (status <> 'CANCELADA' OR cancelado_em IS NOT NULL),
  CHECK (status <> 'ENCERRADA' OR encerrado_em IS NOT NULL),
  CHECK (status <> 'SUSPENSA' OR suspenso_em IS NOT NULL),
  -- Assinatura que cobra não carrega cancelamento, e sabe de que ciclo cobrar.
  CHECK (status NOT IN ('ATIVA', 'EM_ATRASO') OR cancelado_em IS NULL),
  CHECK (status NOT IN ('ATIVA', 'EM_ATRASO') OR proxima_competencia IS NOT NULL),
  CHECK (gateway_assinatura_id IS NULL OR length(trim(gateway_assinatura_id)) > 0),

  UNIQUE (id, organization_id),

  FOREIGN KEY (contrato_id, organization_id)
    REFERENCES contratos (id, organization_id) ON DELETE CASCADE,
  -- A versão é do mesmo contrato e da mesma empresa, e o banco exige.
  FOREIGN KEY (contrato_versao_id, contrato_id, organization_id)
    REFERENCES contrato_versoes (id, contrato_id, organization_id)
);

-- Uma assinatura viva por contrato. Teto, não piso: contrato sem assinatura
-- existe (implantação em andamento), e as encerradas ficam no histórico.
CREATE UNIQUE INDEX idx_subscriptions_viva_por_contrato
  ON subscriptions (contrato_id)
  WHERE status NOT IN ('CANCELADA', 'ENCERRADA');

-- Índice na ordem exata da chave filha, para o cascade de `contratos` não
-- varrer todas as assinaturas da empresa (lição de 013).
CREATE INDEX idx_subscriptions_contrato ON subscriptions (contrato_id, organization_id);
CREATE INDEX idx_subscriptions_organizacao ON subscriptions (organization_id);
CREATE INDEX idx_subscriptions_versao ON subscriptions (contrato_versao_id);
CREATE INDEX idx_subscriptions_criado_por ON subscriptions (criado_por_user_id);
-- Fila do faturamento: o que cobrar, por competência.
CREATE INDEX idx_subscriptions_a_faturar
  ON subscriptions (proxima_competencia, organization_id)
  WHERE status IN ('ATIVA', 'EM_ATRASO');
CREATE INDEX idx_subscriptions_org_status ON subscriptions (organization_id, status);

-- ---------------------------------------------------------------------------
-- invoices — a fatura (seção 5.5; estados da seção 7)
-- ---------------------------------------------------------------------------
CREATE TABLE invoices (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  -- Nulo em fatura avulsa (seção 6.5: "cobranças recorrentes e avulsas").
  subscription_id TEXT,

  numero          TEXT NOT NULL UNIQUE,
  -- Competência contábil AAAA-MM (seção 6.5). O mês a que a receita pertence,
  -- que não é o mês em que a fatura vence.
  competencia     TEXT NOT NULL CHECK (competencia GLOB '[2-9][0-9][0-9][0-9]-[0-1][0-9]'
                        AND CAST(substr(competencia, 6, 2) AS INTEGER) BETWEEN 1 AND 12),

  status          TEXT NOT NULL DEFAULT 'RASCUNHO'
                  CHECK (status IN ('RASCUNHO', 'ABERTA', 'EM_PROCESSAMENTO', 'PAGA',
                                    'VENCIDA', 'ESTORNADA', 'CANCELADA')),
  status_em       TEXT NOT NULL,

  vencimento_em   TEXT NOT NULL CHECK (vencimento_em GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
                        AND date(vencimento_em) IS NOT NULL
                        AND vencimento_em = date(vencimento_em)),
  -- Quando a fatura foi apresentada ao cliente. Nulo em rascunho.
  aberta_em       TEXT,

  valor_total_centavos INTEGER NOT NULL DEFAULT 0 CHECK (valor_total_centavos >= 0),
  -- Soma do que já entrou (decisão 4). Conferida por gatilho contra `payments`.
  valor_pago_centavos  INTEGER NOT NULL DEFAULT 0 CHECK (valor_pago_centavos >= 0),

  pago_em         TEXT,
  cancelado_em    TEXT,
  cancelamento_motivo TEXT,
  estornado_em    TEXT,
  estorno_motivo  TEXT,

  -- Identificador da cobrança no gateway, quando houver.
  gateway_fatura_id TEXT,

  criado_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,

  CHECK (length(trim(numero)) > 0),
  CHECK (valor_pago_centavos <= valor_total_centavos),
  -- Mesmo teto de sanidade dos itens, e aqui também contra float: comparar
  -- inteiro com `real` faria a conferência "total = soma dos itens" passar por
  -- arredondamento.
  CHECK (valor_total_centavos <= 100000000000 AND typeof(valor_total_centavos) = 'integer'),
  CHECK (typeof(valor_pago_centavos) = 'integer'),
  -- Cancelamento e estorno vêm inteiros: data e motivo, ou nenhum dos dois.
  CHECK ((cancelado_em IS NULL) = (cancelamento_motivo IS NULL)),
  CHECK (cancelamento_motivo IS NULL OR length(trim(cancelamento_motivo)) > 0),
  CHECK ((estornado_em IS NULL) = (estorno_motivo IS NULL)),
  CHECK (estorno_motivo IS NULL OR length(trim(estorno_motivo)) > 0),
  -- Cada estado exige o fato que o sustenta, em toda escrita da linha.
  -- `PAGA` exige a data e o valor inteiro recebido: fatura paga pela metade é
  -- fatura aberta com pagamento parcial, e chamá-la de paga esconderia dívida.
  CHECK (status <> 'PAGA' OR (pago_em IS NOT NULL
                              AND valor_pago_centavos >= valor_total_centavos)),
  CHECK (status <> 'CANCELADA' OR cancelado_em IS NOT NULL),
  CHECK (status <> 'ESTORNADA' OR estornado_em IS NOT NULL),
  -- Fatura cancelada não é fatura paga, e vice-versa.
  CHECK (pago_em IS NULL OR cancelado_em IS NULL),
  -- Estorno é ato sobre o que foi pago: não se estorna o que não entrou.
  CHECK (estornado_em IS NULL OR pago_em IS NOT NULL),
  -- Rascunho não foi apresentado a ninguém; fatura que entrou em cobrança, sim.
  -- São dois `CHECK` e não uma igualdade porque rascunho descartado existe:
  -- ele vai para `CANCELADA` sem nunca ter sido aberto, e uma igualdade
  -- `(status = 'RASCUNHO') = (aberta_em IS NULL)` barraria justamente isso.
  CHECK (status <> 'RASCUNHO' OR aberta_em IS NULL),
  CHECK (status IN ('RASCUNHO', 'CANCELADA') OR aberta_em IS NOT NULL),
  CHECK (gateway_fatura_id IS NULL OR length(trim(gateway_fatura_id)) > 0),

  UNIQUE (id, organization_id),

  -- `ON DELETE SET NULL` em **uma** coluna, e não na chave composta
  -- (decisão 7): a fatura sobrevive ao fim da assinatura, porque receita
  -- emitida não desaparece do histórico contábil quando a contratação acaba.
  -- Que a assinatura seja da mesma empresa é cobrado por gatilho, adiante.
  FOREIGN KEY (subscription_id) REFERENCES subscriptions (id) ON DELETE SET NULL
);

CREATE INDEX idx_invoices_subscription ON invoices (subscription_id, organization_id);
CREATE INDEX idx_invoices_organizacao ON invoices (organization_id);
CREATE INDEX idx_invoices_criado_por ON invoices (criado_por_user_id);
-- Contas a receber por cliente e competência (seção 6.5).
CREATE INDEX idx_invoices_org_competencia ON invoices (organization_id, competencia);
CREATE INDEX idx_invoices_org_status ON invoices (organization_id, status, vencimento_em);
-- Fila de vencimento e de alerta (tarefa 5.8), de todas as empresas.
CREATE INDEX idx_invoices_a_vencer
  ON invoices (vencimento_em)
  WHERE status IN ('ABERTA', 'EM_PROCESSAMENTO', 'VENCIDA');
-- Uma fatura por assinatura e competência: o faturamento pode rodar duas vezes
-- no mesmo dia sem cobrar o cliente duas vezes pelo mesmo mês. Fatura
-- cancelada sai do índice, para que a reemissão depois de um erro seja
-- possível.
CREATE UNIQUE INDEX idx_invoices_assinatura_competencia
  ON invoices (subscription_id, competencia)
  WHERE subscription_id IS NOT NULL AND status <> 'CANCELADA';

-- ---------------------------------------------------------------------------
-- invoice_itens — o que a fatura cobra, linha por linha
-- ---------------------------------------------------------------------------
CREATE TABLE invoice_itens (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  invoice_id      TEXT NOT NULL,
  ordem           INTEGER NOT NULL CHECK (ordem > 0),

  descricao       TEXT NOT NULL,
  tipo_receita    TEXT NOT NULL
                  CHECK (tipo_receita IN ('MENSALIDADE', 'IMPLANTACAO', 'INTEGRACAO',
                                          'SERVICO_ADICIONAL', 'INFRAESTRUTURA',
                                          'MULTA_OU_JUROS', 'OUTRO')),
  quantidade      INTEGER NOT NULL DEFAULT 1 CHECK (quantidade > 0),
  -- Em centavos, como todo dinheiro aqui. Pode ser negativo: desconto é linha
  -- de fatura, e é assim que ele aparece para quem lê a fatura.
  valor_unitario_centavos INTEGER NOT NULL,

  criado_em       TEXT NOT NULL,

  CHECK (length(trim(descricao)) > 0),
  -- Item de valor zero não é item: é linha de escopo, e escopo é texto. Mesma
  -- regra de `proposta_itens` (013).
  CHECK (valor_unitario_centavos <> 0),
  -- Teto de sanidade, o mesmo de `proposta_itens`: rede contra valor que
  -- chegou em reais onde se esperava centavos. No fator **e** no produto,
  -- porque teto só no fator é meia rede — e sem o teto no produto o `SUM` do
  -- gatilho de abertura estourava o inteiro de 64 bits e a fatura abria com
  -- dinheiro guardado em ponto flutuante. Achado da revisão desta tarefa.
  CHECK (abs(valor_unitario_centavos) <= 100000000000),
  CHECK (abs(quantidade * valor_unitario_centavos) <= 100000000000),

  UNIQUE (invoice_id, ordem),

  FOREIGN KEY (invoice_id, organization_id)
    REFERENCES invoices (id, organization_id) ON DELETE CASCADE
);

CREATE INDEX idx_invoice_itens_invoice ON invoice_itens (invoice_id, organization_id);
CREATE INDEX idx_invoice_itens_organizacao ON invoice_itens (organization_id);
CREATE INDEX idx_invoice_itens_tipo ON invoice_itens (tipo_receita);

-- ---------------------------------------------------------------------------
-- payment_method_tokens — o cartão, sem o cartão (seções 5.5 e 8)
-- ---------------------------------------------------------------------------
CREATE TABLE payment_method_tokens (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,

  -- O token do gateway. É o que substitui o cartão: com ele a Flex cobra, e
  -- dele não se reconstrói o número. O `CHECK` recusa 13 dígitos seguidos —
  -- o menor PAN existente — para que o campo não possa ser usado como esconderijo
  -- do número do cartão.
  token           TEXT NOT NULL,
  -- Cliente correspondente no gateway, quando o fornecedor trabalhar assim.
  gateway_cliente_id TEXT,

  -- O que a tela mostra para a pessoa reconhecer o cartão. Quatro dígitos é o
  -- que PCI-DSS permite exibir, e é o que basta para reconhecer.
  bandeira        TEXT,
  ultimos_digitos TEXT NOT NULL CHECK (ultimos_digitos GLOB '[0-9][0-9][0-9][0-9]'),
  validade_mes    INTEGER CHECK (validade_mes IS NULL OR validade_mes BETWEEN 1 AND 12),
  validade_ano    INTEGER CHECK (validade_ano IS NULL OR validade_ano BETWEEN 2000 AND 2999),

  -- Qual cobra primeiro (seção 5.5: principal e alternativo).
  principal       INTEGER NOT NULL DEFAULT 0 CHECK (principal IN (0, 1)),
  apelido         TEXT,

  status          TEXT NOT NULL DEFAULT 'ATIVO'
                  CHECK (status IN ('ATIVO', 'REMOVIDO', 'EXPIRADO')),
  removido_em     TEXT,

  criado_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,

  -- Nada de PAN em nenhum campo de texto desta tabela (decisão do cabeçalho).
  -- 13 dígitos é o menor cartão que existe, e a conferência é feita **sem os
  -- separadores**: "4111 1111 1111 1111" não tem treze dígitos contíguos, e a
  -- primeira versão deste `CHECK` o deixava entrar — achado da revisão desta
  -- tarefa. O mesmo vale para `apelido`, que é texto que o cliente digita e é
  -- o campo mais provável de receber um número de cartão por engano.
  CHECK (replace(replace(replace(token, ' ', ''), '-', ''), '.', '') NOT GLOB
    '*[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]*'),
  CHECK (apelido IS NULL
         OR replace(replace(replace(apelido, ' ', ''), '-', ''), '.', '') NOT GLOB
    '*[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]*'),
  CHECK (bandeira IS NULL
         OR replace(replace(replace(bandeira, ' ', ''), '-', ''), '.', '') NOT GLOB
    '*[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]*'),
  CHECK (gateway_cliente_id IS NULL
         OR replace(replace(replace(gateway_cliente_id, ' ', ''), '-', ''), '.', '') NOT GLOB
    '*[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]*'),
  -- Apelido também não é lugar de CVV: três ou quatro dígitos sozinhos no
  -- campo, sem mais nada, é o que um CVV digitado por engano parece.
  CHECK (apelido IS NULL OR trim(apelido) NOT GLOB '[0-9][0-9][0-9]'),
  CHECK (apelido IS NULL OR trim(apelido) NOT GLOB '[0-9][0-9][0-9][0-9]'),
  CHECK (length(trim(token)) > 0),
  CHECK (bandeira IS NULL OR length(trim(bandeira)) > 0),
  CHECK (apelido IS NULL OR length(trim(apelido)) > 0),
  CHECK (gateway_cliente_id IS NULL OR length(trim(gateway_cliente_id)) > 0),
  -- Validade vem inteira ou não vem: mês sem ano não avisa nada.
  CHECK ((validade_mes IS NULL) = (validade_ano IS NULL)),
  -- Removido tem data; o que ainda serve, não.
  CHECK ((status = 'REMOVIDO') = (removido_em IS NOT NULL)),
  -- Cartão fora de uso não cobra nada: `principal` é só de quem está ativo.
  CHECK (principal = 0 OR status = 'ATIVO'),

  UNIQUE (id, organization_id),
  -- O mesmo cartão não entra duas vezes para a mesma empresa.
  UNIQUE (organization_id, token)
);

-- Um principal por empresa.
CREATE UNIQUE INDEX idx_payment_method_tokens_principal
  ON payment_method_tokens (organization_id)
  WHERE principal = 1;

CREATE INDEX idx_payment_method_tokens_organizacao
  ON payment_method_tokens (organization_id, status);
CREATE INDEX idx_payment_method_tokens_criado_por
  ON payment_method_tokens (criado_por_user_id);

-- ---------------------------------------------------------------------------
-- payments — o dinheiro que entrou (seções 5.5 e 6.5)
-- ---------------------------------------------------------------------------
CREATE TABLE payments (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  invoice_id      TEXT NOT NULL,

  status          TEXT NOT NULL DEFAULT 'PENDENTE'
                  CHECK (status IN ('PENDENTE', 'PARCIAL', 'RECEBIDO', 'ESTORNADO')),
  valor_centavos  INTEGER NOT NULL CHECK (valor_centavos > 0),
  meio            TEXT NOT NULL
                  CHECK (meio IN ('CARTAO', 'PIX', 'BOLETO', 'TRANSFERENCIA', 'OUTRO')),
  origem          TEXT NOT NULL CHECK (origem IN ('GATEWAY', 'MANUAL')),

  -- Identificador no gateway. Único: o mesmo pagamento não entra duas vezes,
  -- nem que o webhook chegue dez (base da idempotência da tarefa 5.6).
  gateway_pagamento_id TEXT,
  -- Qual cartão foi cobrado, quando foi cartão. `ON DELETE SET NULL`: o
  -- pagamento sobrevive à remoção do cartão.
  payment_method_token_id TEXT,
  -- Onde está o comprovante no gateway (seção 5.5: "consulta de comprovante").
  -- Referência, e não arquivo: o comprovante é do fornecedor, e guardar cópia
  -- antes de saber qual fornecedor é inventar formato.
  comprovante_referencia TEXT,

  recebido_em     TEXT,
  estornado_em    TEXT,
  estorno_motivo  TEXT,

  -- Lançamento manual (decisão 5): justificativa escrita e autor, sempre.
  justificativa   TEXT,
  registrado_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  -- Conciliação (seção 6.5), via gateway ou manual.
  conciliado_em   TEXT,

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,

  CHECK (gateway_pagamento_id IS NULL OR length(trim(gateway_pagamento_id)) > 0),
  CHECK (comprovante_referencia IS NULL OR length(trim(comprovante_referencia)) > 0),
  -- Quem veio do gateway traz o identificador dele; quem foi digitado, não
  -- traz identificador nenhum e traz justificativa e autor.
  CHECK (origem <> 'GATEWAY' OR gateway_pagamento_id IS NOT NULL),
  CHECK (origem <> 'MANUAL' OR (gateway_pagamento_id IS NULL
                                AND justificativa IS NOT NULL
                                AND length(trim(justificativa)) >= 10
                                AND registrado_por_user_id IS NOT NULL)),
  CHECK (justificativa IS NULL OR length(trim(justificativa)) > 0),
  -- Cada estado exige o fato que o sustenta, em toda escrita da linha.
  CHECK (status NOT IN ('PARCIAL', 'RECEBIDO') OR recebido_em IS NOT NULL),
  CHECK ((estornado_em IS NULL) = (estorno_motivo IS NULL)),
  CHECK (estorno_motivo IS NULL OR length(trim(estorno_motivo)) > 0),
  CHECK ((status = 'ESTORNADO') = (estornado_em IS NOT NULL)),
  -- Só se estorna o que entrou.
  CHECK (estornado_em IS NULL OR recebido_em IS NOT NULL),
  -- Cartão só em pagamento de cartão.
  CHECK (payment_method_token_id IS NULL OR meio = 'CARTAO'),

  UNIQUE (id, organization_id),

  FOREIGN KEY (invoice_id, organization_id)
    REFERENCES invoices (id, organization_id) ON DELETE CASCADE,
  -- Uma coluna só, pelo mesmo motivo da fatura (decisão 7). Que o cartão seja
  -- da mesma empresa é cobrado por gatilho, adiante.
  FOREIGN KEY (payment_method_token_id)
    REFERENCES payment_method_tokens (id) ON DELETE SET NULL
);

-- Idempotência do gateway: um pagamento por identificador de lá.
CREATE UNIQUE INDEX idx_payments_gateway
  ON payments (gateway_pagamento_id)
  WHERE gateway_pagamento_id IS NOT NULL;

CREATE INDEX idx_payments_invoice ON payments (invoice_id, organization_id);
CREATE INDEX idx_payments_organizacao ON payments (organization_id, status);
CREATE INDEX idx_payments_cartao ON payments (payment_method_token_id, organization_id);
CREATE INDEX idx_payments_registrado_por ON payments (registrado_por_user_id);
-- Fila da conciliação (seção 6.5): o que entrou e ninguém conferiu.
CREATE INDEX idx_payments_a_conciliar
  ON payments (organization_id, recebido_em)
  WHERE conciliado_em IS NULL AND status IN ('PARCIAL', 'RECEBIDO');

-- ---------------------------------------------------------------------------
-- cobranca_tentativas — por que a cobrança falhou (seção 5.5)
-- ---------------------------------------------------------------------------
CREATE TABLE cobranca_tentativas (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  invoice_id      TEXT NOT NULL,
  -- O pagamento que a tentativa gerou, quando gerou algum.
  payment_id      TEXT,

  numero          INTEGER NOT NULL CHECK (numero > 0),
  tentado_em      TEXT NOT NULL,
  resultado       TEXT NOT NULL CHECK (resultado IN ('SUCESSO', 'FALHA', 'PENDENTE')),
  meio            TEXT NOT NULL
                  CHECK (meio IN ('CARTAO', 'PIX', 'BOLETO', 'TRANSFERENCIA', 'OUTRO')),

  -- O que o gateway respondeu. Código para agrupar, mensagem para ler. A falha
  -- exige ao menos um dos dois: "falhou" sem motivo não explica nada a quem
  -- vai ligar para o cliente.
  erro_codigo     TEXT,
  erro_mensagem   TEXT,

  -- Qual adaptador de gateway respondeu, e o evento que trouxe a resposta.
  adaptador       TEXT NOT NULL,
  gateway_evento_id TEXT,

  criado_em       TEXT NOT NULL,

  CHECK (length(trim(adaptador)) > 0),
  CHECK (erro_codigo IS NULL OR length(trim(erro_codigo)) > 0),
  CHECK (erro_mensagem IS NULL OR length(trim(erro_mensagem)) > 0),
  CHECK (resultado <> 'FALHA' OR erro_codigo IS NOT NULL OR erro_mensagem IS NOT NULL),
  CHECK (resultado <> 'SUCESSO' OR payment_id IS NOT NULL),

  UNIQUE (invoice_id, numero),

  FOREIGN KEY (invoice_id, organization_id)
    REFERENCES invoices (id, organization_id) ON DELETE CASCADE,
  -- Uma coluna só, pela decisão 7: `SET NULL` em chave composta anularia
  -- `organization_id`, que é NOT NULL. A mesma empresa é cobrada por gatilho.
  FOREIGN KEY (payment_id) REFERENCES payments (id) ON DELETE SET NULL
);

CREATE INDEX idx_cobranca_tentativas_invoice
  ON cobranca_tentativas (invoice_id, organization_id);
CREATE INDEX idx_cobranca_tentativas_organizacao
  ON cobranca_tentativas (organization_id, tentado_em);
CREATE INDEX idx_cobranca_tentativas_payment
  ON cobranca_tentativas (payment_id, organization_id);
CREATE INDEX idx_cobranca_tentativas_falha
  ON cobranca_tentativas (organization_id, tentado_em)
  WHERE resultado = 'FALHA';

-- ---------------------------------------------------------------------------
-- A empresa de uma linha de dinheiro não muda
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_subscriptions_organizacao_imutavel
BEFORE UPDATE OF organization_id ON subscriptions
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a empresa de uma assinatura nao muda');
END;

CREATE TRIGGER trg_invoices_organizacao_imutavel
BEFORE UPDATE OF organization_id ON invoices
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a empresa de uma fatura nao muda');
END;

CREATE TRIGGER trg_payments_organizacao_imutavel
BEFORE UPDATE OF organization_id ON payments
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a empresa de um pagamento nao muda');
END;

CREATE TRIGGER trg_payment_method_tokens_organizacao_imutavel
BEFORE UPDATE OF organization_id ON payment_method_tokens
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a empresa de um cartao nao muda');
END;

-- A fatura de um pagamento e de uma tentativa também não muda: dinheiro
-- movido de fatura é conciliação reescrita.
CREATE TRIGGER trg_payments_vinculo_imutavel
BEFORE UPDATE OF invoice_id ON payments
FOR EACH ROW
WHEN NEW.invoice_id IS NOT OLD.invoice_id
BEGIN
  SELECT RAISE(ABORT, 'a fatura de um pagamento nao muda');
END;

-- ---------------------------------------------------------------------------
-- Os dois elos opcionais são da mesma empresa (decisão 7)
--
-- A FK de uma coluna garante que o pai existe, não de quem ele é. Sem estes
-- gatilhos, a fatura de uma empresa podia apontar para a assinatura de outra, e
-- o pagamento de uma podia dizer que foi cobrado no cartão de outra — que é
-- vazamento de dado de pagamento entre clientes, não detalhe de modelagem.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_invoices_assinatura_mesma_organizacao_insert
BEFORE INSERT ON invoices
FOR EACH ROW
WHEN NEW.subscription_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM subscriptions
     WHERE id = NEW.subscription_id AND organization_id = NEW.organization_id)
BEGIN
  SELECT RAISE(ABORT, 'a assinatura da fatura e de outra empresa');
END;

CREATE TRIGGER trg_invoices_assinatura_mesma_organizacao_update
BEFORE UPDATE OF subscription_id ON invoices
FOR EACH ROW
WHEN NEW.subscription_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM subscriptions
     WHERE id = NEW.subscription_id AND organization_id = NEW.organization_id)
BEGIN
  SELECT RAISE(ABORT, 'a assinatura da fatura e de outra empresa');
END;

CREATE TRIGGER trg_payments_cartao_mesma_organizacao_insert
BEFORE INSERT ON payments
FOR EACH ROW
WHEN NEW.payment_method_token_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM payment_method_tokens
     WHERE id = NEW.payment_method_token_id AND organization_id = NEW.organization_id)
BEGIN
  SELECT RAISE(ABORT, 'o cartao cobrado e de outra empresa');
END;

CREATE TRIGGER trg_cobranca_tentativas_pagamento_mesma_organizacao
BEFORE INSERT ON cobranca_tentativas
FOR EACH ROW
WHEN NEW.payment_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM payments
     WHERE id = NEW.payment_id AND organization_id = NEW.organization_id)
BEGIN
  SELECT RAISE(ABORT, 'o pagamento da tentativa e de outra empresa');
END;

CREATE TRIGGER trg_cobranca_tentativas_pagamento_mesma_organizacao_update
BEFORE UPDATE OF payment_id ON cobranca_tentativas
FOR EACH ROW
WHEN NEW.payment_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM payments
     WHERE id = NEW.payment_id AND organization_id = NEW.organization_id)
BEGIN
  SELECT RAISE(ABORT, 'o pagamento da tentativa e de outra empresa');
END;

CREATE TRIGGER trg_payments_cartao_mesma_organizacao_update
BEFORE UPDATE OF payment_method_token_id ON payments
FOR EACH ROW
WHEN NEW.payment_method_token_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM payment_method_tokens
     WHERE id = NEW.payment_method_token_id AND organization_id = NEW.organization_id)
BEGIN
  SELECT RAISE(ABORT, 'o cartao cobrado e de outra empresa');
END;

-- ---------------------------------------------------------------------------
-- Assinatura nasce de contrato ATIVO, e nasce PENDENTE
--
-- É a regra do cabeçalho: cadastro não gera cobrança, e cobrança reflete
-- contrato aprovado. O gatilho vale no instante da criação — contrato que
-- expira depois não apaga a assinatura que existiu, e o que ela faz a partir
-- dali é decisão de cobrança (tarefas 5.3 e 5.14), não de banco.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_subscriptions_contrato_ativo_insert
BEFORE INSERT ON subscriptions
FOR EACH ROW
WHEN NOT EXISTS (
  SELECT 1 FROM contratos
   WHERE id = NEW.contrato_id
     AND organization_id = NEW.organization_id
     AND status = 'ATIVO'
     AND excluido_em IS NULL
)
BEGIN
  SELECT RAISE(
    ABORT,
    'assinatura so nasce de contrato ATIVO da mesma empresa: cadastro nao gera cobranca'
  );
END;

CREATE TRIGGER trg_subscriptions_nasce_pendente
BEFORE INSERT ON subscriptions
FOR EACH ROW
WHEN NEW.status <> 'PENDENTE'
BEGIN
  SELECT RAISE(
    ABORT,
    'assinatura nasce PENDENTE: ativar e um ato registrado, com data de estado propria'
  );
END;

CREATE TRIGGER trg_subscriptions_vinculo_imutavel
BEFORE UPDATE OF contrato_id ON subscriptions
FOR EACH ROW
WHEN NEW.contrato_id IS NOT OLD.contrato_id
BEGIN
  SELECT RAISE(ABORT, 'o contrato de uma assinatura nao muda: aditivo troca a versao, nao o contrato');
END;

-- Transições da assinatura, conforme `TRANSICOES_ASSINATURA`
-- (`lib/dominio/financeiro.ts`) e a seção 7.
CREATE TRIGGER trg_subscriptions_transicao
BEFORE UPDATE OF status ON subscriptions
FOR EACH ROW
WHEN NEW.status IS NOT OLD.status
  AND (
    NEW.status_em IS NULL
    OR NEW.status_em <= OLD.status_em
    -- Estado terminal é terminal: assinatura cancelada ou encerrada não
    -- volta a cobrar. Quem volta a ser cliente assina outro contrato.
    OR OLD.status IN ('CANCELADA', 'ENCERRADA')
    OR (OLD.status = 'PENDENTE' AND NEW.status NOT IN ('ATIVA', 'CANCELADA'))
    OR (OLD.status = 'ATIVA'
        AND NEW.status NOT IN ('EM_ATRASO', 'SUSPENSA', 'CANCELADA', 'ENCERRADA'))
    OR (OLD.status = 'EM_ATRASO'
        AND NEW.status NOT IN ('ATIVA', 'SUSPENSA', 'CANCELADA', 'ENCERRADA'))
    OR (OLD.status = 'SUSPENSA' AND NEW.status NOT IN ('ATIVA', 'CANCELADA', 'ENCERRADA'))
  )
BEGIN
  SELECT RAISE(
    ABORT,
    'transicao de assinatura nao permitida, ou status_em anterior ao estado atual'
  );
END;

-- ---------------------------------------------------------------------------
-- Fatura abre com itens, e o total é a soma deles (decisão 3)
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_invoices_abre_com_itens
BEFORE UPDATE OF status ON invoices
FOR EACH ROW
WHEN OLD.status = 'RASCUNHO' AND NEW.status = 'ABERTA'
  AND (
    NOT EXISTS (SELECT 1 FROM invoice_itens WHERE invoice_id = NEW.id)
    OR NEW.valor_total_centavos <> (
         SELECT COALESCE(SUM(quantidade * valor_unitario_centavos), 0)
           FROM invoice_itens WHERE invoice_id = NEW.id)
  )
BEGIN
  SELECT RAISE(
    ABORT,
    'fatura abre com ao menos um item e com total igual a soma dos itens'
  );
END;

-- O total de uma fatura apresentada é tão imutável quanto os itens dela.
--
-- Achado da revisão desta tarefa: a igualdade "total = soma dos itens" era
-- cobrada só na abertura, e depois um UPDATE no total deixava a fatura cobrando
-- um número que os itens não sustentam — e ainda fazia `PAGA` ser alcançável
-- com um total rebaixado para o que já havia entrado.
CREATE TRIGGER trg_invoices_total_imutavel_depois_de_abrir
BEFORE UPDATE OF valor_total_centavos ON invoices
FOR EACH ROW
WHEN NEW.valor_total_centavos IS NOT OLD.valor_total_centavos
  AND OLD.status <> 'RASCUNHO'
BEGIN
  SELECT RAISE(
    ABORT,
    'o total de uma fatura apresentada nao muda: cancele e emita outra'
  );
END;

CREATE TRIGGER trg_invoices_nasce_rascunho
BEFORE INSERT ON invoices
FOR EACH ROW
WHEN NEW.status <> 'RASCUNHO'
BEGIN
  SELECT RAISE(
    ABORT,
    'fatura nasce RASCUNHO: abrir e um ato, e exige itens e total conferido'
  );
END;

-- Transições da fatura, conforme `TRANSICOES_FATURA` (`lib/dominio/financeiro.ts`).
CREATE TRIGGER trg_invoices_transicao
BEFORE UPDATE OF status ON invoices
FOR EACH ROW
WHEN NEW.status IS NOT OLD.status
  AND (
    NEW.status_em IS NULL
    OR NEW.status_em <= OLD.status_em
    OR OLD.status IN ('ESTORNADA', 'CANCELADA')
    OR (OLD.status = 'RASCUNHO' AND NEW.status NOT IN ('ABERTA', 'CANCELADA'))
    OR (OLD.status = 'ABERTA'
        AND NEW.status NOT IN ('EM_PROCESSAMENTO', 'PAGA', 'VENCIDA', 'CANCELADA'))
    OR (OLD.status = 'EM_PROCESSAMENTO'
        AND NEW.status NOT IN ('ABERTA', 'PAGA', 'VENCIDA', 'CANCELADA'))
    OR (OLD.status = 'VENCIDA'
        AND NEW.status NOT IN ('EM_PROCESSAMENTO', 'PAGA', 'CANCELADA'))
    -- Fatura paga só sai de lá por estorno, e estorno é o fim da linha.
    OR (OLD.status = 'PAGA' AND NEW.status <> 'ESTORNADA')
  )
BEGIN
  SELECT RAISE(
    ABORT,
    'transicao de fatura nao permitida, ou status_em anterior ao estado atual'
  );
END;

-- Itens de fatura apresentada são imutáveis (decisão 3): depois de aberta, a
-- fatura se corrige por cancelamento e emissão nova, não por reescrita.
CREATE TRIGGER trg_invoice_itens_fatura_aberta_insert
BEFORE INSERT ON invoice_itens
FOR EACH ROW
WHEN EXISTS (
  SELECT 1 FROM invoices
   WHERE id = NEW.invoice_id AND organization_id = NEW.organization_id
     AND status <> 'RASCUNHO'
)
BEGIN
  SELECT RAISE(ABORT, 'fatura apresentada nao recebe item novo: cancele e emita outra');
END;

CREATE TRIGGER trg_invoice_itens_fatura_aberta_update
BEFORE UPDATE ON invoice_itens
FOR EACH ROW
WHEN EXISTS (
  SELECT 1 FROM invoices
   WHERE id = OLD.invoice_id AND organization_id = OLD.organization_id
     AND status <> 'RASCUNHO'
)
BEGIN
  SELECT RAISE(ABORT, 'item de fatura apresentada nao muda: cancele e emita outra');
END;

-- O DELETE precisa deixar passar o cascade de `invoices`, que apaga o pai
-- primeiro: quando o gatilho roda, a fatura já não existe, e o `EXISTS` é
-- falso. Item apagado a mão de fatura aberta é o que isto barra.
CREATE TRIGGER trg_invoice_itens_fatura_aberta_delete
BEFORE DELETE ON invoice_itens
FOR EACH ROW
WHEN EXISTS (
  SELECT 1 FROM invoices
   WHERE id = OLD.invoice_id AND organization_id = OLD.organization_id
     AND status <> 'RASCUNHO'
)
BEGIN
  SELECT RAISE(ABORT, 'item de fatura apresentada nao se apaga: cancele e emita outra');
END;

-- ---------------------------------------------------------------------------
-- O pagamento e a fatura contam a mesma história (decisão 4)
--
-- `valor_pago_centavos` da fatura é a soma dos pagamentos que abatem (PARCIAL
-- e RECEBIDO). São duas guardas com alcances diferentes, e vale dizer qual é
-- qual: ao **escrever a soma** na fatura, o banco exige que ela seja exatamente
-- a soma dos pagamentos daquele instante; ao **escrever o pagamento**, exige que
-- a soma não passe do total cobrado. O que o banco não faz é atualizar a fatura
-- sozinho — quem registra pagamento atualiza a soma na mesma transação, e é
-- tarefa da 5.7 fazer isso por um caminho só.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_invoices_valor_pago_confere
BEFORE UPDATE OF valor_pago_centavos ON invoices
FOR EACH ROW
WHEN NEW.valor_pago_centavos IS NOT OLD.valor_pago_centavos
  AND NEW.valor_pago_centavos <> (
    SELECT COALESCE(SUM(valor_centavos), 0) FROM payments
     WHERE invoice_id = NEW.id AND organization_id = NEW.organization_id
       AND status IN ('PARCIAL', 'RECEBIDO'))
BEGIN
  SELECT RAISE(
    ABORT,
    'valor pago da fatura tem de ser a soma dos pagamentos que abatem (PARCIAL e RECEBIDO)'
  );
END;

CREATE TRIGGER trg_payments_nao_excede_fatura_insert
BEFORE INSERT ON payments
FOR EACH ROW
WHEN NEW.status IN ('PARCIAL', 'RECEBIDO')
  AND (
    SELECT valor_total_centavos FROM invoices
     WHERE id = NEW.invoice_id AND organization_id = NEW.organization_id
  ) < NEW.valor_centavos + (
    SELECT COALESCE(SUM(valor_centavos), 0) FROM payments
     WHERE invoice_id = NEW.invoice_id AND organization_id = NEW.organization_id
       AND status IN ('PARCIAL', 'RECEBIDO'))
BEGIN
  SELECT RAISE(
    ABORT,
    'pagamento faria a fatura receber mais do que cobra: multa e juros sao item da fatura'
  );
END;

CREATE TRIGGER trg_payments_nao_excede_fatura_update
BEFORE UPDATE OF status, valor_centavos ON payments
FOR EACH ROW
WHEN NEW.status IN ('PARCIAL', 'RECEBIDO')
  AND (
    SELECT valor_total_centavos FROM invoices
     WHERE id = NEW.invoice_id AND organization_id = NEW.organization_id
  ) < NEW.valor_centavos + (
    SELECT COALESCE(SUM(valor_centavos), 0) FROM payments
     WHERE invoice_id = NEW.invoice_id AND organization_id = NEW.organization_id
       AND id <> NEW.id
       AND status IN ('PARCIAL', 'RECEBIDO'))
BEGIN
  SELECT RAISE(
    ABORT,
    'pagamento faria a fatura receber mais do que cobra: multa e juros sao item da fatura'
  );
END;

-- Pagamento não entra em fatura que ninguém apresentou nem em fatura encerrada.
CREATE TRIGGER trg_payments_fatura_cobravel
BEFORE INSERT ON payments
FOR EACH ROW
WHEN NOT EXISTS (
  SELECT 1 FROM invoices
   WHERE id = NEW.invoice_id AND organization_id = NEW.organization_id
     AND status IN ('ABERTA', 'EM_PROCESSAMENTO', 'VENCIDA', 'PAGA')
)
BEGIN
  SELECT RAISE(
    ABORT,
    'pagamento exige fatura apresentada e nao cancelada nem estornada'
  );
END;

-- Transição do pagamento: estorno é o fim, e recebido não volta a pendente.
CREATE TRIGGER trg_payments_transicao
BEFORE UPDATE OF status ON payments
FOR EACH ROW
WHEN NEW.status IS NOT OLD.status
  AND (
    OLD.status = 'ESTORNADO'
    OR (OLD.status IN ('PARCIAL', 'RECEBIDO') AND NEW.status = 'PENDENTE')
  )
BEGIN
  SELECT RAISE(
    ABORT,
    'pagamento estornado nao volta, e pagamento recebido nao volta a pendente'
  );
END;

-- Pagamento não se apaga: conciliação se corrige por estorno, com motivo.
CREATE TRIGGER trg_payments_nao_apaga
BEFORE DELETE ON payments
FOR EACH ROW
WHEN OLD.status IN ('PARCIAL', 'RECEBIDO')
  AND EXISTS (SELECT 1 FROM invoices
                WHERE id = OLD.invoice_id AND organization_id = OLD.organization_id)
BEGIN
  SELECT RAISE(
    ABORT,
    'pagamento recebido nao se apaga: estorne, com motivo, para desfazer'
  );
END;

-- ---------------------------------------------------------------------------
-- Cartão: no máximo dois ativos, e o segundo não vira principal sozinho
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_payment_method_tokens_teto_insert
BEFORE INSERT ON payment_method_tokens
FOR EACH ROW
WHEN NEW.status = 'ATIVO'
  AND (SELECT COUNT(*) FROM payment_method_tokens
        WHERE organization_id = NEW.organization_id AND status = 'ATIVO') >= 2
BEGIN
  SELECT RAISE(
    ABORT,
    'a empresa mantem no maximo dois cartoes ativos: o principal e o alternativo'
  );
END;

CREATE TRIGGER trg_payment_method_tokens_teto_update
BEFORE UPDATE OF status ON payment_method_tokens
FOR EACH ROW
WHEN NEW.status = 'ATIVO' AND OLD.status <> 'ATIVO'
  AND (SELECT COUNT(*) FROM payment_method_tokens
        WHERE organization_id = NEW.organization_id AND status = 'ATIVO'
          AND id <> NEW.id) >= 2
BEGIN
  SELECT RAISE(
    ABORT,
    'a empresa mantem no maximo dois cartoes ativos: o principal e o alternativo'
  );
END;

-- Cartão removido não volta: tokenize de novo. Reativar um token que o cliente
-- pediu para apagar é cobrar num cartão descadastrado.
CREATE TRIGGER trg_payment_method_tokens_removido_definitivo
BEFORE UPDATE OF status ON payment_method_tokens
FOR EACH ROW
WHEN OLD.status = 'REMOVIDO' AND NEW.status <> 'REMOVIDO'
BEGIN
  SELECT RAISE(ABORT, 'cartao removido nao volta: cadastre outro pelo checkout do gateway');
END;

-- O token não muda de valor: trocar o token de uma linha é trocar o cartão sem
-- ninguém ver. Cartão novo é linha nova.
CREATE TRIGGER trg_payment_method_tokens_token_imutavel
BEFORE UPDATE OF token ON payment_method_tokens
FOR EACH ROW
WHEN NEW.token IS NOT OLD.token
BEGIN
  SELECT RAISE(ABORT, 'o token de um cartao nao muda: cartao novo e registro novo');
END;

-- ---------------------------------------------------------------------------
-- Tentativa de cobrança é histórico: entra e não muda (decisão 6)
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_cobranca_tentativas_imutavel
BEFORE UPDATE ON cobranca_tentativas
FOR EACH ROW
WHEN NEW.id IS NOT OLD.id
  OR NEW.organization_id IS NOT OLD.organization_id
  OR NEW.invoice_id IS NOT OLD.invoice_id
  OR NEW.numero IS NOT OLD.numero
  OR NEW.tentado_em IS NOT OLD.tentado_em
  OR NEW.resultado IS NOT OLD.resultado
  OR NEW.meio IS NOT OLD.meio
  OR NEW.erro_codigo IS NOT OLD.erro_codigo
  OR NEW.erro_mensagem IS NOT OLD.erro_mensagem
  OR NEW.adaptador IS NOT OLD.adaptador
  OR NEW.gateway_evento_id IS NOT OLD.gateway_evento_id
  OR NEW.criado_em IS NOT OLD.criado_em
BEGIN
  SELECT RAISE(
    ABORT,
    'tentativa de cobranca e historico: nao se reescreve'
  );
END;

-- O DELETE deixa passar o cascade de `invoices` (o pai já não existe quando o
-- gatilho roda); apagar a tentativa de uma fatura viva é o que isto barra.
CREATE TRIGGER trg_cobranca_tentativas_nao_apaga
BEFORE DELETE ON cobranca_tentativas
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM invoices
              WHERE id = OLD.invoice_id AND organization_id = OLD.organization_id)
BEGIN
  SELECT RAISE(
    ABORT,
    'tentativa de cobranca e historico: nao se apaga'
  );
END;
