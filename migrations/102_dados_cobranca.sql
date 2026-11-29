-- 102_dados_cobranca.sql — dados de cobrança e contato financeiro da empresa,
-- mantidos pela própria empresa na Central (seção 5.5, último marcador:
-- "permitir atualização dos dados de cobrança e contato financeiro"; tarefa 5.9).
--
-- Faixa 100–199: migração nascida na frente B, que trabalha em paralelo com a
-- frente A (faixa 017–099). Nada aqui depende de tabela da faixa da outra
-- frente — `organizations` e `organization_contatos` são de 001 e 011.
--
-- ---------------------------------------------------------------------------
-- Nenhuma coluna capaz de guardar cartão
-- ---------------------------------------------------------------------------
-- Meio de pagamento é `payment_method_tokens` (021), e lá o banco já recusa
-- qualquer texto com 13 dígitos seguidos. Aqui não entra número de cartão, CVV,
-- validade nem titular: estes são os dados de **faturamento** — para onde a
-- nota e o aviso vão —, e misturar os dois assuntos numa tabela é o que acaba
-- virando "só um campinho para anotar o cartão do cliente".
--
-- ---------------------------------------------------------------------------
-- Uma linha por empresa, e ela nasce vazia
-- ---------------------------------------------------------------------------
-- Vazia e não ausente: a tela precisa dizer "nenhum dado de cobrança informado
-- — a Flex usa o cadastro da empresa", e ter a linha evita que a primeira
-- leitura a crie. Leitura que grava é escrita sem auditoria.
--
-- Ainda assim, `lerDadosDeCobranca` trata a ausência da linha como linha vazia
-- e `gravarDadosDeCobranca` a cria se faltar: empresa admitida **depois** desta
-- migração não passa por aqui, e a tela não pode depender de um INSERT que
-- mora em outro módulo.
--
-- Todos os campos são anuláveis de propósito. Não há "endereço obrigatório":
-- quem não informa nada é faturado pelo cadastro da empresa, que é o que a
-- seção 5.5 já pressupõe. O que a validação do servidor cobra é **coerência**
-- (CEP com 8 dígitos, UF da lista, CNPJ com dígito verificador), não presença.
--
-- ---------------------------------------------------------------------------
-- Razão social e CNPJ **de faturamento**
-- ---------------------------------------------------------------------------
-- Existem porque a nota pode sair para outro CNPJ do mesmo grupo. Não
-- substituem o cadastro: `organizations.cnpj` continua sendo quem a empresa é,
-- e isto é para quem a nota é emitida. Alterar o cadastro é outro caminho,
-- com conferência da Flex (`solicitacoes_cadastrais`, 017) — e é por isso que
-- este CNPJ **não** reescreve aquele.
--
-- ---------------------------------------------------------------------------
-- O contato financeiro é uma referência, não uma cópia
-- ---------------------------------------------------------------------------
-- FK para `organization_contatos`, e não nome e e-mail repetidos aqui: com
-- cópia, trocar a pessoa em "Contatos" deixaria esta tela mostrando quem já
-- saiu. O gatilho cobra as duas coisas que a FK de uma coluna não cobra — que
-- o contato seja da **mesma** empresa e que seja do tipo `FINANCEIRO`.
--
-- Contato apagado depois de escolhido: `ON DELETE SET NULL` cuida do apagamento
-- físico, e a exclusão lógica (`excluido_em`) é tratada na leitura, que mostra
-- "o contato escolhido foi removido" em vez de um nome que já não vale.
--
-- O histórico de quem mudou o quê fica em `audit_log`, append-only, com autor,
-- data, origem, valor anterior e valor novo (seção 8). A linha aqui é só o
-- estado vigente.
--
-- Reverter: `DROP TABLE dados_cobranca` e tirar `dados_cobranca` de
-- `TABELAS_MULTI_TENANT` em `lib/db/repositorio.ts`. Nenhuma outra tabela a
-- referencia.

CREATE TABLE dados_cobranca (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,

  -- -------------------------------------------------------------------------
  -- Canais de cobrança
  -- -------------------------------------------------------------------------
  -- Para onde a fatura e o aviso vão, quando a empresa quer um endereço
  -- diferente do contato financeiro. O CHECK cobra forma mínima; a validação
  -- do servidor é que cobra plausibilidade.
  email_cobranca    TEXT CHECK (email_cobranca IS NULL
                                OR (length(email_cobranca) BETWEEN 5 AND 254
                                    AND email_cobranca LIKE '%_@_%._%')),
  -- Só dígitos, como todo telefone do esquema (ver `normalizarTelefone`).
  telefone_cobranca TEXT CHECK (telefone_cobranca IS NULL
                                OR (length(telefone_cobranca) BETWEEN 10 AND 11
                                    AND telefone_cobranca NOT GLOB '*[^0-9]*')),

  -- -------------------------------------------------------------------------
  -- Endereço de faturamento
  -- -------------------------------------------------------------------------
  cep         TEXT CHECK (cep IS NULL
                          OR (length(cep) = 8 AND cep GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]')),
  logradouro  TEXT CHECK (logradouro  IS NULL OR length(logradouro)  <= 180),
  numero      TEXT CHECK (numero      IS NULL OR length(numero)      <= 20),
  complemento TEXT CHECK (complemento IS NULL OR length(complemento) <= 80),
  bairro      TEXT CHECK (bairro      IS NULL OR length(bairro)      <= 80),
  cidade      TEXT CHECK (cidade      IS NULL OR length(cidade)      <= 80),
  uf          TEXT CHECK (uf IS NULL OR (length(uf) = 2 AND uf GLOB '[A-Z][A-Z]')),

  -- -------------------------------------------------------------------------
  -- Para quem a nota é emitida, quando não é o próprio cadastro
  -- -------------------------------------------------------------------------
  razao_social_faturamento TEXT CHECK (razao_social_faturamento IS NULL
                                       OR length(razao_social_faturamento) <= 200),
  -- Catorze dígitos, sem máscara. O dígito verificador é conferido no servidor
  -- (`analisarCnpj`): aritmética de módulo 11 não é trabalho de CHECK.
  cnpj_faturamento         TEXT CHECK (cnpj_faturamento IS NULL
                                       OR (length(cnpj_faturamento) = 14
                                           AND cnpj_faturamento NOT GLOB '*[^0-9]*')),
  -- Observação que a empresa pede que conste na nota (centro de custo, número
  -- de pedido interno). Texto livre, limitado.
  observacao_nota          TEXT CHECK (observacao_nota IS NULL
                                       OR length(observacao_nota) <= 600),

  -- -------------------------------------------------------------------------
  -- Quem responde pela cobrança do lado da empresa
  -- -------------------------------------------------------------------------
  contato_financeiro_id TEXT REFERENCES organization_contatos (id) ON DELETE SET NULL,

  criado_em     TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

-- Uma linha por empresa. UNIQUE e não chave primária composta: o id opaco é a
-- convenção do esquema, e a tela referencia a linha por empresa, nunca por id.
CREATE UNIQUE INDEX idx_dados_cobranca_org ON dados_cobranca (organization_id);

-- O ON DELETE SET NULL do contato varre esta tabela por `contato_financeiro_id`.
CREATE INDEX idx_dados_cobranca_contato
  ON dados_cobranca (contato_financeiro_id)
  WHERE contato_financeiro_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- A empresa de uma linha de cobrança não muda
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_dados_cobranca_organizacao_imutavel
BEFORE UPDATE OF organization_id ON dados_cobranca
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a empresa dos dados de cobranca nao muda');
END;

-- ---------------------------------------------------------------------------
-- O contato escolhido é da mesma empresa e é do financeiro
-- ---------------------------------------------------------------------------
-- A FK de uma coluna garante que o contato existe, não de quem ele é. Sem este
-- gatilho, uma empresa podia apontar para o contato de outra — e a tela
-- mostraria nome, e-mail e telefone de pessoa de outro cliente, que é
-- vazamento de dado pessoal entre empresas, não detalhe de modelagem.
--
-- O tipo entra na mesma condição porque a seção 5.5 fala do **contato
-- financeiro**: apontar para o técnico faria o aviso de cobrança chegar a quem
-- não responde por ele.
CREATE TRIGGER trg_dados_cobranca_contato_valido_insert
BEFORE INSERT ON dados_cobranca
FOR EACH ROW
WHEN NEW.contato_financeiro_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM organization_contatos
     WHERE id = NEW.contato_financeiro_id
       AND organization_id = NEW.organization_id
       AND tipo = 'FINANCEIRO'
       AND excluido_em IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'o contato financeiro escolhido nao e um contato financeiro vivo desta empresa');
END;

-- O UPDATE confere quando o contato **muda**. Sem o `IS NOT OLD`, o gatilho
-- dispararia também quando a linha é regravada com o mesmo contato — e, no dia
-- em que a empresa removesse esse contato em "Contatos", nenhuma alteração de
-- endereço passaria mais, porque o id vigente teria deixado de ser válido.
-- Trocar a pessoa continua passando pela conferência; manter quem já estava,
-- não.
CREATE TRIGGER trg_dados_cobranca_contato_valido_update
BEFORE UPDATE OF contato_financeiro_id ON dados_cobranca
FOR EACH ROW
WHEN NEW.contato_financeiro_id IS NOT NULL
  AND NEW.contato_financeiro_id IS NOT OLD.contato_financeiro_id
  AND NOT EXISTS (
    SELECT 1 FROM organization_contatos
     WHERE id = NEW.contato_financeiro_id
       AND organization_id = NEW.organization_id
       AND tipo = 'FINANCEIRO'
       AND excluido_em IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'o contato financeiro escolhido nao e um contato financeiro vivo desta empresa');
END;

-- ---------------------------------------------------------------------------
-- Uma linha vazia para cada empresa que já existe
-- ---------------------------------------------------------------------------
-- O id é derivado do id da organização para a migração ser determinística —
-- não há gerador de id dentro do SQL, e `novoId` mora na aplicação.
INSERT INTO dados_cobranca (id, organization_id, criado_em, atualizado_em)
SELECT 'dco_' || o.id, o.id, '2026-11-29T00:00:00.000Z', '2026-11-29T00:00:00.000Z'
  FROM organizations o;
