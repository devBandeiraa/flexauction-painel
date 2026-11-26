-- 011_clientes.sql — promoção do interessado ganho a cliente, ficha cadastral
-- própria do cliente, contatos do cliente e histórico de mudança de estado.
-- Seções 6.3 (ficha completa do cliente), 7 (estados do objeto Cliente),
-- 8 (separação por empresa) e 10 (Organization, Person/Contact).
--
-- Convenções herdadas de 001_base.sql: id TEXT opaco gerado na aplicação, data
-- e hora em TEXT ISO-8601 UTC, `organization_id` em toda tabela com dado de
-- cliente, exclusão lógica por `excluido_em`.
--
-- ---------------------------------------------------------------------------
-- O que esta migração NÃO faz
-- ---------------------------------------------------------------------------
-- Não cria `organizations.status` nem os cinco estados: eles já nasceram em
-- `001_base.sql`. O que falta e entra aqui é o resto: a ficha que a equipe
-- corrige, os contatos do cliente, a marca de quando a empresa virou cliente e
-- o histórico de cada mudança de estado.
--
-- E não libera nada. Promover a cliente não dá acesso ao sistema de leilões: a
-- liberação depende de contrato formalizado e provisionamento (seção 2 e
-- seção 14, item 18). Promover não muda nem o estado — o lead ganho mantém a
-- organização em PROSPECT, porque ganhar no funil é decisão comercial e
-- cadastro não é contratação.
--
-- ---------------------------------------------------------------------------
-- As quatro decisões de modelagem desta migração
-- ---------------------------------------------------------------------------
-- 1. A ficha do cliente são COLUNAS de `organizations`, não tabela nova. É um
--    valor atual por empresa, 1:1 com o tenant, e `organizations` já é o
--    registro dele — com razão social e CNPJ desde a primeira migração. Tabela
--    `organization_dados` à parte seria um JOIN obrigatório em toda leitura da
--    ficha para guardar exatamente uma linha.
--
--    O que o interessado declarou continua em `leads`, intacto (comentário de
--    `006_cadastro.sql`): aqui fica o que a equipe pode corrigir depois. Os
--    dois lados existem de propósito, e a diferença entre eles é auditável.
--
-- 2. O CPF do representante NÃO é copiado para cá. Ele já está em
--    `leads.representante_cpf`, é dado pessoal de acesso restrito, e duplicá-lo
--    dobraria a superfície de exposição sem necessidade (seção 8, LGPD:
--    necessidade). A ficha do cliente (tarefa 3.9) lê o CPF do lead de origem,
--    apontado por `organizations.lead_origem_id`, com a restrição de papel que
--    a tarefa 3.9 implementa. O que a equipe corrige na ficha é nome, cargo e
--    poderes; corrigir um CPF é corrigir o cadastro, não a ficha.
--
-- 3. `organization_status_transicoes` é tabela, e não só trilha em `audit_log`.
--    Isto divergirá de quem comparar com a decisão 1 de `009_crm.sql`, então o
--    motivo precisa estar escrito: a razão da suspensão e do encerramento é
--    dado de negócio que a **própria empresa** precisa ler na Central, e
--    `audit_log` é leitura de Painel, atrás de `auditoria.ler`, que nenhum
--    papel de cliente tem. Além disso "clientes em implantação desde quando" é
--    consulta de relatório (fase 7), e respondê-la varrendo `audit_log` por
--    `acao` e campo seria consulta sobre trilha, não sobre dado.
--    A trilha continua sendo gravada em paralelo: a tabela guarda o fato de
--    negócio, `audit_log` guarda quem fez, de onde e com qual sessão.
--
-- 4. O banco garante duas coisas sozinho, e deliberadamente só estas duas:
--    nenhuma mudança de estado acontece sem a linha de histórico que a explica
--    (gatilho abaixo), e suspensão e encerramento sem motivo não entram
--    (`CHECK`). Quais pares de estado são válidos fica em
--    `lib/dominio/cliente-status.ts`, único mapa, pelo mesmo motivo de D-006 —
--    repetir a lista de transições num `CHECK` criaria a segunda definição
--    esperando divergir da primeira.

-- ---------------------------------------------------------------------------
-- organizations — a ficha cadastral do cliente (seção 6.3, "dados cadastrais").
--
-- Todas as colunas entram anuláveis: `ALTER TABLE ADD COLUMN` no SQLite exige
-- default não nulo para NOT NULL, e default inventado aqui seria dado falso em
-- toda organização que já existe. Quem lê trata ausência como ausência.
-- ---------------------------------------------------------------------------

-- Quando o estado atual passou a valer. NULL significa "desde a criação";
-- quem precisa da data lê COALESCE(status_em, criado_em). O gatilho abaixo
-- exige que toda mudança de estado grave esta coluna.
ALTER TABLE organizations ADD COLUMN status_em TEXT;

-- Marca da promoção: quando esta empresa deixou de ser só um cadastro e passou
-- a ter ficha de cliente. NULL = ainda não promovida.
ALTER TABLE organizations ADD COLUMN cliente_desde TEXT;

-- O cadastro ganho que originou a ficha. ON DELETE SET NULL: a ficha do
-- cliente sobrevive à exclusão lógica ou física do lead.
-- (ADD COLUMN com REFERENCES exige default NULL no SQLite, que é o caso.)
ALTER TABLE organizations ADD COLUMN lead_origem_id TEXT REFERENCES leads (id) ON DELETE SET NULL;

ALTER TABLE organizations ADD COLUMN inscricao_estadual TEXT;
ALTER TABLE organizations ADD COLUMN inscricao_municipal TEXT;

-- Endereço completo (seção 4.3, repetido na ficha da seção 6.3).
ALTER TABLE organizations ADD COLUMN cep TEXT;
ALTER TABLE organizations ADD COLUMN logradouro TEXT;
ALTER TABLE organizations ADD COLUMN numero TEXT;
ALTER TABLE organizations ADD COLUMN complemento TEXT;
ALTER TABLE organizations ADD COLUMN bairro TEXT;
ALTER TABLE organizations ADD COLUMN cidade TEXT;
ALTER TABLE organizations ADD COLUMN uf TEXT CHECK (uf IS NULL OR length(uf) = 2);

ALTER TABLE organizations ADD COLUMN site TEXT;
ALTER TABLE organizations ADD COLUMN email_geral TEXT;
ALTER TABLE organizations ADD COLUMN telefone_geral TEXT;

-- Representante legal, sem o CPF (decisão 2 acima).
ALTER TABLE organizations ADD COLUMN representante_nome TEXT;
ALTER TABLE organizations ADD COLUMN representante_cargo TEXT;
ALTER TABLE organizations ADD COLUMN representante_poderes TEXT;

-- Observação interna da equipe sobre o cliente. Nunca vai para a Central.
ALTER TABLE organizations ADD COLUMN observacao_interna TEXT;

-- Estado atual vira o registro de quando passou a valer: sem isto, toda ficha
-- já existente ficaria com status sem data e o gatilho não teria referência.
UPDATE organizations SET status_em = criado_em WHERE status_em IS NULL;

-- Fila do Painel: "clientes promovidos, do mais recente para o mais antigo".
CREATE INDEX idx_organizations_cliente
  ON organizations (cliente_desde)
  WHERE cliente_desde IS NOT NULL AND excluido_em IS NULL;

CREATE INDEX idx_organizations_lead_origem ON organizations (lead_origem_id);

-- ---------------------------------------------------------------------------
-- organization_contatos — contatos do cliente por função (seção 6.3,
-- "Person/Contact" da seção 10).
--
-- Espelha `lead_contatos` de propósito, em vez de reaproveitá-la: o contato do
-- cadastro é o que o interessado declarou num cadastro específico, e o contato
-- do cliente é quem a Flex procura hoje. A empresa troca de pessoa financeira
-- sem que o cadastro de 2026 deixe de ser verdade sobre 2026. Na promoção os
-- contatos são copiados; daí em diante cada lado segue a própria vida.
--
-- `origem_lead_contato_id` guarda de qual contato do cadastro esta linha
-- nasceu, para que uma segunda promoção não duplique o que já foi copiado.
-- ---------------------------------------------------------------------------
CREATE TABLE organization_contatos (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  tipo            TEXT NOT NULL CHECK (tipo IN (
                    'REPRESENTANTE_LEGAL', 'COMERCIAL', 'FINANCEIRO', 'TECNICO', 'OUTRO'
                  )),
  nome            TEXT NOT NULL,
  email           TEXT,
  telefone        TEXT,
  cargo           TEXT,
  observacao      TEXT,
  -- Contato do cadastro que originou este. NULL = criado direto na ficha.
  origem_lead_contato_id TEXT REFERENCES lead_contatos (id) ON DELETE SET NULL,
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  excluido_em     TEXT
);

-- Um contato por função em cada cliente, mesma regra de `lead_contatos`:
-- "contato financeiro" é um papel, não uma lista. `OUTRO` fica de fora.
CREATE UNIQUE INDEX idx_organization_contatos_tipo
  ON organization_contatos (organization_id, tipo)
  WHERE excluido_em IS NULL AND tipo <> 'OUTRO';

-- Idempotência da cópia: um contato do cadastro origina no máximo uma linha.
CREATE UNIQUE INDEX idx_organization_contatos_origem
  ON organization_contatos (origem_lead_contato_id)
  WHERE origem_lead_contato_id IS NOT NULL;

CREATE INDEX idx_organization_contatos_org
  ON organization_contatos (organization_id, tipo)
  WHERE excluido_em IS NULL;

-- ---------------------------------------------------------------------------
-- organization_status_transicoes — histórico de estado do cliente (seção 7,
-- "transições controladas e auditadas").
--
-- Append-only, como `audit_log`: linha gravada não se corrige, se sucede. Não
-- tem `excluido_em` por isso mesmo — apagar o motivo de uma suspensão é apagar
-- a explicação que a empresa tem direito de ler.
-- ---------------------------------------------------------------------------
CREATE TABLE organization_status_transicoes (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,

  de              TEXT NOT NULL CHECK (de IN
                    ('PROSPECT', 'EM_IMPLANTACAO', 'ATIVO', 'SUSPENSO', 'ENCERRADO')),
  para            TEXT NOT NULL CHECK (para IN
                    ('PROSPECT', 'EM_IMPLANTACAO', 'ATIVO', 'SUSPENSO', 'ENCERRADO')),

  -- Motivo visível à empresa na Central. Obrigatório ao suspender e ao
  -- encerrar (CHECK abaixo); opcional nas transições que devolvem serviço.
  motivo          TEXT,
  -- Nota interna da equipe. Nunca sai para a Central.
  nota_interna    TEXT,

  -- Quem decidiu. O nome fica gravado junto do id porque sobrevive à exclusão
  -- do usuário, mesmo critério de `audit_log`. NULL = rotina do sistema.
  ator_user_id    TEXT REFERENCES users (id) ON DELETE SET NULL,
  ator_nome       TEXT,
  origem_area     TEXT NOT NULL DEFAULT 'PAINEL'
                  CHECK (origem_area IN ('PAINEL', 'CENTRAL', 'PUBLICO', 'API', 'SISTEMA')),

  -- Evento correspondente em `audit_log`, para ligar o fato de negócio à
  -- trilha completa (sessão, IP, user agent).
  auditoria_id    TEXT,

  ocorrido_em     TEXT NOT NULL,
  criado_em       TEXT NOT NULL,

  -- Transição que não muda nada não é transição: ela entraria no histórico
  -- como ruído e o gatilho de `organizations` a aceitaria sem o UPDATE existir.
  CHECK (de <> para),

  -- Suspender e encerrar exigem motivo escrito. É a única garantia de conteúdo
  -- que o banco dá aqui, e dá porque a ausência de motivo só aparece meses
  -- depois, quando alguém pergunta por que a empresa foi suspensa.
  CHECK (para NOT IN ('SUSPENSO', 'ENCERRADO') OR (motivo IS NOT NULL AND trim(motivo) <> ''))
);

CREATE INDEX idx_org_status_transicoes_org
  ON organization_status_transicoes (organization_id, ocorrido_em);

CREATE INDEX idx_org_status_transicoes_para
  ON organization_status_transicoes (para, ocorrido_em);

CREATE INDEX idx_org_status_transicoes_ator
  ON organization_status_transicoes (ator_user_id);

-- ---------------------------------------------------------------------------
-- Nenhuma mudança de estado sem o histórico que a explica.
--
-- O gatilho exige que a linha de `organization_status_transicoes` já exista
-- quando o UPDATE chega, com o mesmo par de estados e o mesmo instante gravado
-- em `status_em`. A ordem, dentro da transação, é: grava a transição, depois
-- atualiza a organização.
--
-- Por que gatilho e não só disciplina de código: `UPDATE organizations SET
-- status = ...` é uma linha que qualquer tarefa futura escreve sem pensar, e o
-- estado do cliente é o que decide se a empresa tem ou não serviço. Aqui o
-- esquecimento falha alto, na hora, em vez de virar um cliente suspenso sem
-- ninguém saber por quê.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_organizations_status_exige_transicao
AFTER UPDATE OF status ON organizations
FOR EACH ROW
WHEN NEW.status <> OLD.status
  AND NOT EXISTS (
    SELECT 1 FROM organization_status_transicoes
     WHERE organization_id = NEW.id
       AND de = OLD.status
       AND para = NEW.status
       AND ocorrido_em = NEW.status_em
  )
BEGIN
  SELECT RAISE(
    ABORT,
    'mudanca de status de cliente exige linha em organization_status_transicoes com o mesmo de/para e status_em'
  );
END;
