-- 023_alertas_cobranca.sql — o aviso de cobrança que já saiu (tarefa 5.8).
-- Seções 5.5 ("enviar alertas antes/depois do vencimento e sobre falhas"),
-- 6.10 (histórico de notificações), 8 (trilha e separação por empresa) e 10.
--
-- Convenções herdadas de 001_base.sql e 021_financeiro.sql: id TEXT opaco
-- gerado na aplicação, data e hora em TEXT ISO-8601 UTC, `organization_id` em
-- toda tabela com dado de cliente, FK composta levando o tenant ao filho.
--
-- ---------------------------------------------------------------------------
-- Por que esta tabela existe
-- ---------------------------------------------------------------------------
-- O e-mail não volta para contar que saiu. Sem registro local, a rotina de
-- alertas reenviaria o mesmo aviso em toda execução — o cliente receberia
-- "sua fatura vence em 3 dias" de hora em hora — e ninguém conseguiria
-- responder depois se o aviso de vencimento foi mandado.
--
-- A unicidade é a trava: `(invoice_id, tipo, marco)`. `marco` é o ponto exato
-- do calendário ou do evento que motivou o aviso (`D-3`, `D0`, `D+5`,
-- `tentativa:<id>`), e não a data do envio: assim o aviso dos três dias antes
-- sai uma vez só, mesmo que a rotina rode dez vezes naquele dia, e o aviso de
-- **outro** marco da mesma fatura continua podendo sair.
--
-- Linha de histórico: entra e não muda (decisão 6 de 021). Aviso que já saiu
-- do servidor não se reescreve — se o conteúdo estava errado, manda-se outro.
-- Por isso não há `atualizado_em`.
--
-- Não há coluna de corpo do e-mail: o texto é derivado do tipo e da fatura
-- (`lib/financeiro/mensagens-alerta.ts`), e guardar o corpo inteiro faria esta
-- tabela crescer sem necessidade e duplicaria dado pessoal do destinatário.
-- O assunto fica porque é o que a tela mostra, e os destinatários ficam porque
-- a pergunta "para quem foi?" é a primeira de toda reclamação de cobrança.
--
-- Esta migração **não decide prazo nenhum**. Quais dias antes e depois do
-- vencimento geram aviso é parâmetro de configuração, e nasce vazio: sem valor
-- gravado por uma pessoa, a rotina não manda aviso de calendário (o de falha
-- de cobrança é evento, não prazo, e esse sai sempre).

CREATE TABLE cobranca_alertas (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  invoice_id      TEXT NOT NULL,

  tipo            TEXT NOT NULL
                  CHECK (tipo IN ('ANTES_VENCIMENTO', 'NO_VENCIMENTO',
                                  'APOS_VENCIMENTO', 'FALHA_COBRANCA')),
  -- O ponto que motivou o aviso, não a data em que ele saiu. Ver o cabeçalho.
  marco           TEXT NOT NULL,

  -- Para quem foi, como foi para a porta de e-mail: endereços separados por
  -- vírgula. Texto e não tabela filha: a lista é lida inteira, sempre junto do
  -- alerta, e nunca consultada por endereço.
  destinatarios   TEXT NOT NULL,
  assunto         TEXT NOT NULL,

  -- A etiqueta que foi para a porta (`cobranca.alerta.<tipo>`): é por ela que
  -- o histórico de envio da seção 6.10 agrupa.
  etiqueta        TEXT NOT NULL,

  -- Quem mandou e o que respondeu. `envio_id` é do fornecedor quando houver;
  -- no adaptador `dev` é local. `repetido` guarda que a porta reconheceu a
  -- chave de idempotência — o aviso não saiu duas vezes, e a linha registra
  -- esse fato em vez de fingir um envio novo.
  adaptador       TEXT NOT NULL,
  envio_id        TEXT NOT NULL,
  repetido        INTEGER NOT NULL DEFAULT 0 CHECK (repetido IN (0, 1)),

  enviado_em      TEXT NOT NULL,
  criado_em       TEXT NOT NULL,

  CHECK (length(trim(marco)) > 0),
  CHECK (length(trim(destinatarios)) > 0),
  CHECK (length(trim(assunto)) > 0),
  CHECK (length(trim(etiqueta)) > 0),
  CHECK (length(trim(adaptador)) > 0),
  CHECK (length(trim(envio_id)) > 0),

  -- A trava do reenvio (ver cabeçalho).
  UNIQUE (invoice_id, tipo, marco),

  FOREIGN KEY (invoice_id, organization_id)
    REFERENCES invoices (id, organization_id) ON DELETE CASCADE
);

-- A ordem é a da chave filha, para o cascade da fatura não varrer a empresa.
CREATE INDEX idx_cobranca_alertas_invoice
  ON cobranca_alertas (invoice_id, organization_id);
CREATE INDEX idx_cobranca_alertas_organizacao
  ON cobranca_alertas (organization_id, enviado_em);

-- ---------------------------------------------------------------------------
-- Histórico não se reescreve
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_cobranca_alertas_imutavel
BEFORE UPDATE ON cobranca_alertas
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'aviso de cobranca enviado nao muda: mande outro');
END;
