-- 013_propostas.sql — proposta comercial: itens, condições e histórico de
-- versões. Seções 6.4 (propostas e planos personalizados), 7 (estados),
-- 8 (separação por empresa) e 10 (Proposal/ProposalItem).
--
-- Convenções herdadas de 001_base.sql: id TEXT opaco gerado na aplicação, data
-- e hora em TEXT ISO-8601 UTC, `organization_id` em toda tabela com dado de
-- cliente, exclusão lógica por `excluido_em`.
--
-- ---------------------------------------------------------------------------
-- O que esta migração NÃO faz
-- ---------------------------------------------------------------------------
-- Não cria contrato, assinatura nem cobrança: contrato é a tarefa 3.13
-- (`014_contratos.sql`) e o financeiro é a fase 5. E não libera nada — aceitar
-- proposta não dá acesso ao sistema de leilões, que depende de contrato
-- formalizado e provisionamento (seção 2 e seção 14, item 18).
--
-- Também não grava transição de estado em tabela própria, diferente de
-- `organization_status_transicoes`. O motivo está na decisão 4 abaixo.
--
-- ---------------------------------------------------------------------------
-- As cinco decisões de modelagem desta migração
-- ---------------------------------------------------------------------------
-- 1. **Dinheiro é INTEGER de centavos, nunca REAL.** Ponto flutuante binário
--    não representa 0,10 exatamente, e o total de uma proposta é o valor que a
--    empresa vai pagar: erro de arredondamento ali não aparece em teste e
--    aparece na fatura. O sufixo `_centavos` fica no nome da coluna para que
--    nenhuma leitura confunda a unidade. É o primeiro dinheiro do projeto, e
--    esta é a convenção que a fase 5 herda.
--
-- 2. **As condições ficam na VERSÃO, não na proposta.** A seção 6.4 pede
--    "manter histórico de versões, aditivos e condições anteriores": se prazo,
--    fidelidade, reajuste e escopo fossem colunas de `propostas`, a segunda
--    rodada de negociação apagaria a primeira. Então `propostas` guarda só
--    identidade e estado, e cada `proposta_versoes` é uma rodada completa —
--    condições e itens.
--
-- 3. **Nenhum total é gravado.** O total da versão é
--    `SUM(quantidade * valor_unitario_centavos)` dos itens dela, separado por
--    recorrência. Coluna de total seria a segunda definição do mesmo número,
--    esperando divergir da primeira (D-006), e o que a justificaria — "o valor
--    que a empresa aceitou não pode mudar depois" — já está garantido de outro
--    jeito: **versão congelada é imutável no banco**, itens inclusive
--    (gatilhos abaixo). A soma de hoje é a mesma de dois anos atrás.
--
--    O desconto participa dessa soma pelo sinal: item de `DESCONTO` tem valor
--    negativo, todos os outros positivos, e o `CHECK` amarra os dois. Assim a
--    consulta óbvia já é a certa, em vez de depender de quem lê lembrar de
--    subtrair uma categoria.
--
-- 4. **O ciclo da proposta é coluna de estado + decisão por versão, como
--    `documento_versoes`, e não tabela de transições como o cliente.** A
--    diferença com D-164 é quem lê: a razão da suspensão de um cliente é dado
--    que a **própria empresa** precisa ler na Central, onde `audit_log` não
--    alcança. O histórico da negociação é leitura de Painel, e cada rodada já
--    tem a linha de versão que a registra — com quando foi enviada, o que foi
--    decidido, quando e por quem. Uma tabela de transições repetiria, por
--    rodada, o que a rodada já diz.
--
-- 5. **O tenant do filho é garantido por chave estrangeira composta, não por
--    gatilho nem por disciplina de código.** `proposta_versoes` referencia
--    `(proposta_id, organization_id)` e `proposta_itens` referencia
--    `(versao_id, proposta_id, organization_id)`: é impossível um item
--    pertencer a uma versão de outra proposta, ou a uma proposta de outra
--    empresa, porque o banco não aceita a linha. Isolamento entre empresas é
--    inegociável (seção 8), e aqui ele não depende de ninguém lembrar de
--    filtrar.
--
--    O que a FK composta não cobre é a proposta apontar para um cadastro de
--    **outra** empresa — `leads` tem o próprio `organization_id`, e nenhuma
--    coluna de `propostas` o alcança. Essa é a única garantia que precisou de
--    gatilho.

-- ---------------------------------------------------------------------------
-- propostas — identidade e estado da proposta (seção 6.4).
--
-- `codigo` é o número que a equipe cita por telefone e por e-mail ("proposta
-- PROP-2026-0007"), único em toda a Flex e não por empresa: duas propostas com
-- o mesmo número em clientes diferentes é confusão garantida na primeira
-- ligação. Quem o gera é a aplicação (tarefa 3.11).
--
-- `lead_id` é anulável de propósito. Hoje toda proposta nasce de um cadastro em
-- negociação, e é o caminho que a fase 3 abre; `NULL` é o espaço da proposta
-- feita direto a uma empresa já cliente — renovação e expansão —, que é fase 6.
-- Anulável também porque `ON DELETE SET NULL`: a proposta e seus valores
-- sobrevivem ao desaparecimento do cadastro de origem.
-- ---------------------------------------------------------------------------
CREATE TABLE propostas (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  lead_id         TEXT REFERENCES leads (id) ON DELETE SET NULL,

  codigo          TEXT NOT NULL UNIQUE,
  titulo          TEXT NOT NULL,

  status          TEXT NOT NULL DEFAULT 'RASCUNHO'
                  CHECK (status IN ('RASCUNHO', 'ENVIADA', 'ACEITA', 'RECUSADA', 'EXPIRADA')),
  -- Quando o estado atual passou a valer. NOT NULL: proposta nasce com estado
  -- e com data, diferente de `organizations`, que já existia quando a coluna
  -- equivalente nasceu.
  status_em       TEXT NOT NULL,

  -- Quem conduz a negociação, e quem abriu a proposta. ON DELETE SET NULL: a
  -- proposta sobrevive à saída da pessoa, e quem fez o quê fica na trilha.
  responsavel_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  criado_por_user_id  TEXT REFERENCES users (id) ON DELETE SET NULL,

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  -- Exclusão lógica: proposta descartada sai da lista e continua existindo
  -- para o relatório comercial ("quantas propostas foram abandonadas").
  excluido_em     TEXT,

  CHECK (length(trim(codigo)) > 0),
  CHECK (length(trim(titulo)) > 0),

  -- Chave de destino das FK compostas dos filhos (decisão 5 acima). Não é
  -- regra de negócio: `id` já é único sozinho. É o que permite ao banco exigir
  -- que o filho carregue o tenant do pai.
  UNIQUE (id, organization_id)
);

-- Fila do Painel: "propostas desta empresa, por estado, da mais recente para a
-- mais antiga".
CREATE INDEX idx_propostas_org_status
  ON propostas (organization_id, status, criado_em)
  WHERE excluido_em IS NULL;

-- Índice **não** parcial para o `ON DELETE CASCADE` de `organizations`: o
-- índice de cima não serve, porque a varredura do cascade também precisa achar
-- as linhas já excluídas logicamente. Foi a lição de 012 em
-- `organization_contatos`.
CREATE INDEX idx_propostas_organizacao ON propostas (organization_id);

CREATE INDEX idx_propostas_lead ON propostas (lead_id);
CREATE INDEX idx_propostas_responsavel ON propostas (responsavel_user_id);
CREATE INDEX idx_propostas_criado_por ON propostas (criado_por_user_id);

-- ---------------------------------------------------------------------------
-- A proposta e o cadastro são da mesma empresa.
--
-- `organization_id` chega da sessão pelo porteiro do Painel, e `lead_id` chega
-- de um formulário: é exatamente o par em que um id trocado na requisição
-- ligaria o cadastro da empresa B a uma proposta da empresa A. A FK composta
-- dos filhos não alcança este caso, porque `leads` guarda o próprio tenant.
--
-- Dois gatilhos, um por caminho de escrita, porque o SQLite não tem gatilho de
-- INSERT OR UPDATE. O de UPDATE observa as duas colunas: trocar o cadastro e
-- trocar a empresa levam ao mesmo lugar errado.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_propostas_lead_mesma_organizacao_insert
BEFORE INSERT ON propostas
FOR EACH ROW
WHEN NEW.lead_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM leads
     WHERE id = NEW.lead_id AND organization_id = NEW.organization_id
  )
BEGIN
  SELECT RAISE(ABORT, 'proposta e cadastro de origem precisam ser da mesma organizacao');
END;

CREATE TRIGGER trg_propostas_lead_mesma_organizacao_update
BEFORE UPDATE OF lead_id, organization_id ON propostas
FOR EACH ROW
WHEN NEW.lead_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM leads
     WHERE id = NEW.lead_id AND organization_id = NEW.organization_id
  )
BEGIN
  SELECT RAISE(ABORT, 'proposta e cadastro de origem precisam ser da mesma organizacao');
END;

-- ---------------------------------------------------------------------------
-- proposta_versoes — uma rodada completa de negociação (seção 6.4, "histórico
-- de versões, aditivos e condições anteriores").
--
-- Mesmo desenho de `documento_versoes`: `numero` cresce de um em um, exatamente
-- uma linha com `atual = 1` por proposta, e o estado da seção 7 sai de
-- `decisao` — `NULL` é "sem decisão".
--
-- `congelada_em` é a fronteira entre rascunho e documento. Enquanto nula, a
-- versão é editável e é o rascunho que a equipe monta; ao congelar, ela vira a
-- proposta que foi apresentada, e o banco deixa de aceitar mudança nas
-- condições e nos itens (gatilhos adiante). Negociar de novo cria a versão
-- seguinte, copiando a anterior — nunca reescrevendo.
-- ---------------------------------------------------------------------------
CREATE TABLE proposta_versoes (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  proposta_id     TEXT NOT NULL,
  numero          INTEGER NOT NULL CHECK (numero > 0),
  atual           INTEGER NOT NULL DEFAULT 1 CHECK (atual IN (0, 1)),

  -- As condições comerciais (seção 6.4: "prazo, fidelidade, vencimento,
  -- reajuste, condições de pagamento e escopo"). Anuláveis porque o rascunho
  -- nasce vazio e é preenchido aos poucos; o que exige valor para a versão ser
  -- congelável é regra da tarefa 3.11, não do banco — aqui o que não se aceita
  -- é valor impossível.
  prazo_meses     INTEGER CHECK (prazo_meses IS NULL OR prazo_meses > 0),
  -- Fidelidade zero é fidelidade nenhuma, e é diferente de não ter sido
  -- definida: por isso `>= 0` e não `> 0`.
  fidelidade_meses INTEGER CHECK (fidelidade_meses IS NULL OR fidelidade_meses >= 0),

  pagamento_periodicidade TEXT NOT NULL DEFAULT 'MENSAL'
                  CHECK (pagamento_periodicidade IN
                    ('MENSAL', 'TRIMESTRAL', 'SEMESTRAL', 'ANUAL')),
  -- Dia de vencimento de 1 a 28, e o teto é 28 porque fevereiro existe:
  -- vencimento 31 é uma data que não acontece em sete meses do ano, e cada
  -- sistema a resolve de um jeito diferente. Igual em `lib/dominio/proposta.ts`.
  pagamento_dia_vencimento INTEGER
                  CHECK (pagamento_dia_vencimento IS NULL
                         OR pagamento_dia_vencimento BETWEEN 1 AND 28),
  -- Forma de pagamento, parcelamento da implantação, carência: texto, porque
  -- é cláusula negociada e não conjunto fechado.
  pagamento_condicoes TEXT,

  reajuste_indice TEXT NOT NULL DEFAULT 'NENHUM'
                  CHECK (reajuste_indice IN ('NENHUM', 'IPCA', 'IGPM', 'INPC', 'OUTRO')),
  reajuste_periodicidade_meses INTEGER
                  CHECK (reajuste_periodicidade_meses IS NULL
                         OR reajuste_periodicidade_meses > 0),
  reajuste_observacao TEXT,

  -- O escopo contratado, em texto, e as observações da proposta.
  escopo          TEXT,
  observacoes     TEXT,

  -- Até quando a proposta vale, em data civil AAAA-MM-DD (mesmo formato de
  -- `leads.previsao_fechamento_em`). É o que a tarefa 3.12 usa para expirar.
  valida_ate      TEXT CHECK (valida_ate IS NULL
                              OR valida_ate GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),

  -- A fronteira: nula enquanto rascunho editável, preenchida quando a versão
  -- vira documento apresentado.
  congelada_em    TEXT,

  enviada_em      TEXT,
  enviada_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,

  -- A decisão sobre esta rodada. `NULL` = ainda sem resposta.
  decisao         TEXT CHECK (decisao IS NULL OR decisao IN ('ACEITA', 'RECUSADA', 'EXPIRADA')),
  decidida_em     TEXT,
  decidida_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  -- O que o interessado respondeu, e por quê. Obrigatório na recusa.
  decisao_motivo  TEXT,
  -- Observação que não sai do Painel.
  nota_interna    TEXT,

  -- Evento correspondente em `audit_log`, para ligar o fato comercial à trilha
  -- completa (sessão, IP, user agent). Mesmo papel de
  -- `organization_status_transicoes.auditoria_id`.
  auditoria_id    TEXT,

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,

  -- Decisão e data andam juntas: uma sem a outra é registro pela metade
  -- (mesmo CHECK de `documento_versoes`).
  CHECK ((decisao IS NULL) = (decidida_em IS NULL)),
  -- Recusa sem motivo não é recusa: o relatório de perda e a rodada seguinte
  -- dependem de saber o que foi recusado.
  CHECK (decisao IS NULL OR decisao <> 'RECUSADA'
         OR (decisao_motivo IS NOT NULL AND length(trim(decisao_motivo)) > 0)),
  -- Rascunho não se decide nem se envia: a versão que o interessado respondeu
  -- é, necessariamente, uma versão que foi congelada e apresentada.
  CHECK (decisao IS NULL OR congelada_em IS NOT NULL),
  CHECK (enviada_em IS NULL OR congelada_em IS NOT NULL),
  CHECK (decisao IS NULL OR enviada_em IS NOT NULL),
  -- Índice de reajuste sem periodicidade é cláusula pela metade: "reajustado
  -- pelo IPCA" sem dizer de quantos em quantos meses é a discussão que aparece
  -- no primeiro aniversário do contrato. E periodicidade sem índice é número
  -- sem significado.
  CHECK (reajuste_indice = 'NENHUM' OR reajuste_periodicidade_meses IS NOT NULL),
  CHECK (reajuste_indice <> 'NENHUM' OR reajuste_periodicidade_meses IS NULL),
  -- `OUTRO` exige dizer qual, mesma ideia de `motivos_perda.exige_detalhe`.
  CHECK (reajuste_indice <> 'OUTRO'
         OR (reajuste_observacao IS NOT NULL AND length(trim(reajuste_observacao)) > 0)),

  -- Versão é identificada por proposta e número, e o par não repete.
  UNIQUE (proposta_id, numero),
  -- Chave de destino da FK composta de `proposta_itens` (decisão 5).
  UNIQUE (id, proposta_id, organization_id),

  -- O filho carrega o tenant do pai, e o banco exige (decisão 5).
  FOREIGN KEY (proposta_id, organization_id)
    REFERENCES propostas (id, organization_id) ON DELETE CASCADE
);

-- Exatamente uma versão atual por proposta, mesma solução de
-- `documento_versoes.atual`.
CREATE UNIQUE INDEX idx_proposta_versoes_atual
  ON proposta_versoes (proposta_id)
  WHERE atual = 1;

CREATE INDEX idx_proposta_versoes_organizacao ON proposta_versoes (organization_id);
CREATE INDEX idx_proposta_versoes_enviada_por ON proposta_versoes (enviada_por_user_id);
CREATE INDEX idx_proposta_versoes_decidida_por ON proposta_versoes (decidida_por_user_id);
-- Varredura da expiração (tarefa 3.12): versões apresentadas, sem decisão, com
-- validade vencida.
CREATE INDEX idx_proposta_versoes_validade
  ON proposta_versoes (valida_ate)
  WHERE decisao IS NULL AND valida_ate IS NOT NULL;

-- ---------------------------------------------------------------------------
-- proposta_itens — as linhas de preço de uma versão (seção 6.4).
--
-- Sem `excluido_em`, de propósito. Item de rascunho é apagado de verdade, e o
-- histórico fica na versão congelada, não em lápides dentro da versão viva:
-- exclusão lógica aqui faria `SUM(...)` devolver o total errado para quem
-- esquecesse o filtro — e o total é o número que vai para o contrato.
--
-- `categoria` e `recorrencia` são dois campos porque a segunda não sai da
-- primeira: módulo pode ser mensal ou de uma vez, serviço também, e desconto
-- pode incidir sobre a implantação ou sobre a mensalidade.
-- ---------------------------------------------------------------------------
CREATE TABLE proposta_itens (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  proposta_id     TEXT NOT NULL,
  versao_id       TEXT NOT NULL,

  categoria       TEXT NOT NULL CHECK (categoria IN (
                    'IMPLANTACAO', 'MENSALIDADE', 'MODULO', 'INTEGRACAO',
                    'INFRAESTRUTURA', 'SERVICO', 'DESCONTO'
                  )),
  recorrencia     TEXT NOT NULL CHECK (recorrencia IN ('UNICA', 'MENSAL')),

  descricao       TEXT NOT NULL,
  detalhe         TEXT,

  quantidade      INTEGER NOT NULL DEFAULT 1 CHECK (quantidade > 0),
  -- Centavos, inteiro, com sinal (decisões 1 e 3). Negativo é desconto.
  valor_unitario_centavos INTEGER NOT NULL,

  ordem           INTEGER NOT NULL DEFAULT 0,

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,

  CHECK (length(trim(descricao)) > 0),
  -- Desconto é negativo, e só desconto é negativo. Os dois lados da
  -- equivalência importam: sem o primeiro, um desconto positivo somaria; sem o
  -- segundo, uma mensalidade negativa passaria por reembolso silencioso.
  CHECK ((categoria = 'DESCONTO') = (valor_unitario_centavos < 0)),
  -- Item de valor zero não é item: é linha de escopo, e escopo é texto.
  CHECK (valor_unitario_centavos <> 0),
  -- Teto de sanidade, igual a `VALOR_ITEM_MAXIMO_CENTAVOS`: rede contra valor
  -- que chegou em reais onde se esperava centavos.
  CHECK (abs(valor_unitario_centavos) <= 100000000000),

  -- Item pertence a uma versão de uma proposta de uma empresa, e as três
  -- coisas são conferidas juntas (decisão 5).
  FOREIGN KEY (versao_id, proposta_id, organization_id)
    REFERENCES proposta_versoes (id, proposta_id, organization_id) ON DELETE CASCADE
);

-- Leitura natural: "os itens desta versão, na ordem em que aparecem".
CREATE INDEX idx_proposta_itens_versao ON proposta_itens (versao_id, ordem);
CREATE INDEX idx_proposta_itens_proposta ON proposta_itens (proposta_id);
CREATE INDEX idx_proposta_itens_organizacao ON proposta_itens (organization_id);

-- ---------------------------------------------------------------------------
-- Versão congelada é imutável, e por isso o total dela é reproduzível.
--
-- Esta é a garantia que substitui a coluna de total (decisão 3) e a que a
-- tarefa 3.14 usa para converter a proposta aceita em contrato "sem
-- redigitação": o que o cliente aceitou é o que está gravado, e ninguém o
-- reescreve depois — nem por UPDATE à mão, nem por uma rotina futura que
-- resolva "corrigir" a versão em vez de criar a seguinte.
--
-- O que continua mutável depois do congelamento é só o ciclo: `atual`, o envio,
-- a decisão, a nota interna, o vínculo com a trilha e `atualizado_em`. As
-- condições, o número, a proposta, a empresa e `criado_em` ficam travados.
-- `congelada_em` não se altera nem se desfaz: descongelar seria reabrir para
-- edição o documento que foi apresentado.
--
-- Decisão tomada é definitiva, no mesmo espírito de `documento_versoes`:
-- aceitar e depois reescrever para "recusada" apaga o que aconteceu. Quem
-- mudou de ideia registra na versão seguinte. Envio também não se reescreve
-- depois de feito.
--
-- `IS NOT` é a comparação que trata NULL como valor: `NEW.x <> OLD.x` seria
-- nulo (e o WHEN falso) sempre que um dos lados fosse nulo, que é justamente o
-- caso de apagar uma condição preenchida.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_proposta_versoes_congelada_imutavel
BEFORE UPDATE ON proposta_versoes
FOR EACH ROW
WHEN OLD.congelada_em IS NOT NULL
  AND (
    NEW.congelada_em IS NOT OLD.congelada_em
    OR NEW.organization_id IS NOT OLD.organization_id
    OR NEW.proposta_id IS NOT OLD.proposta_id
    OR NEW.numero IS NOT OLD.numero
    OR NEW.criado_em IS NOT OLD.criado_em
    OR NEW.prazo_meses IS NOT OLD.prazo_meses
    OR NEW.fidelidade_meses IS NOT OLD.fidelidade_meses
    OR NEW.pagamento_periodicidade IS NOT OLD.pagamento_periodicidade
    OR NEW.pagamento_dia_vencimento IS NOT OLD.pagamento_dia_vencimento
    OR NEW.pagamento_condicoes IS NOT OLD.pagamento_condicoes
    OR NEW.reajuste_indice IS NOT OLD.reajuste_indice
    OR NEW.reajuste_periodicidade_meses IS NOT OLD.reajuste_periodicidade_meses
    OR NEW.reajuste_observacao IS NOT OLD.reajuste_observacao
    OR NEW.escopo IS NOT OLD.escopo
    OR NEW.observacoes IS NOT OLD.observacoes
    OR NEW.valida_ate IS NOT OLD.valida_ate
    OR (OLD.enviada_em IS NOT NULL AND NEW.enviada_em IS NOT OLD.enviada_em)
    OR (OLD.decisao IS NOT NULL AND NEW.decisao IS NOT OLD.decisao)
    OR (OLD.decisao IS NOT NULL AND NEW.decidida_em IS NOT OLD.decidida_em)
    OR (OLD.decisao IS NOT NULL AND NEW.decisao_motivo IS NOT OLD.decisao_motivo)
  )
BEGIN
  SELECT RAISE(
    ABORT,
    'versao de proposta congelada e imutavel: condicoes, numero e decisao nao se reescrevem. Crie a versao seguinte'
  );
END;

-- Descongelar pela porta dos fundos: um UPDATE que zera `congelada_em` numa
-- versão já congelada cai no gatilho de cima (`NEW.congelada_em IS NOT
-- OLD.congelada_em`). O caminho inverso — congelar já com decisão tomada — não
-- precisa de gatilho porque não existe: os `CHECK` de tabela exigem, em toda
-- linha, que decidir implique ter enviado e enviar implique estar congelada.
-- A ordem fica garantida pelo estado final de cada linha.

-- ---------------------------------------------------------------------------
-- Os três atalhos que a lição de 012 manda procurar, fechados aqui.
--
-- `012_estado_cliente_sem_atalho.sql` existiu porque o gatilho de 011 só
-- cobria o UPDATE, e sobravam caminhos. Medidos nesta migração antes do
-- commit, com os três abertos:
--
--   1. **`INSERT OR REPLACE` reescrevia a versão congelada.** Ele apaga e
--      insere, então nenhum gatilho de UPDATE dispara, e o DELETE implícito
--      levava embora, por `ON DELETE CASCADE`, os itens da versão. O total da
--      proposta aceita mudava em silêncio.
--   2. **`INSERT OR REPLACE` descongelava a versão**, pelo mesmo caminho.
--   3. **`DELETE` direto apagava a versão congelada**, levando os itens.
--
-- Os três se fecham com três declarações, e a ordem do raciocínio é a de 012:
-- a versão **nasce aberta**, não se **substitui** e, depois de congelada, não
-- se **apaga**.
--
-- Por que gatilho e não só disciplina: `INSERT OR REPLACE` é o que alguém
-- escreve para "garantir que a linha existe", e `DELETE FROM proposta_versoes`
-- é o que uma correção apressada faz. Aqui o esquecimento falha alto, na hora,
-- em vez de virar um contrato herdando valores que ninguém aceitou.
--
-- ---------------------------------------------------------------------------
-- E o que o SQLite faz de fato com gatilho sob chave estrangeira
-- ---------------------------------------------------------------------------
-- Medido, porque a primeira versão deste comentário afirmava o contrário e
-- estava errada: **ação de chave estrangeira DISPARA gatilho** da tabela
-- filha, com `recursive_triggers` desligado (o padrão, e o caso deste
-- projeto). O gatilho de DELETE escrito sem cuidado, portanto, barraria
-- também `DELETE FROM propostas` e `DELETE FROM organizations` — e a mensagem
-- de erro falaria de versão de proposta a quem só quis apagar uma empresa.
--
-- O que o cascade faz é apagar **o pai primeiro**: quando o gatilho da versão
-- dispara, a linha de `propostas` já não existe. É daí que sai a distinção que
-- este gatilho usa, e ela é exatamente a que se quer:
--
--   * apagar **a versão** de uma proposta que continua lá é a mutação
--     cirúrgica que destrói o que foi aceito deixando a proposta com cara de
--     intacta — barrado;
--   * apagar **a proposta ou a empresa** inteira é um ato deliberado, com
--     outra autorização, e leva tudo junto — permitido. O caminho normal
--     continua sendo `propostas.excluido_em`, exclusão lógica.
--
-- A mesma ordem explica por que o cascade não cai nos gatilhos de item
-- congelado: quando os itens são apagados, a versão deles já foi.
-- ---------------------------------------------------------------------------

-- Versão nasce aberta: congelamento é ato de UPDATE, com a versão já montada.
CREATE TRIGGER trg_proposta_versoes_nasce_aberta
BEFORE INSERT ON proposta_versoes
FOR EACH ROW
WHEN NEW.congelada_em IS NOT NULL
BEGIN
  SELECT RAISE(
    ABORT,
    'versao de proposta nasce aberta: congele por UPDATE, depois de montada'
  );
END;

-- Versão não se substitui: fecha `INSERT OR REPLACE` sobre linha existente,
-- congelada ou não. Rodada nova é número novo, nunca a mesma linha de novo.
CREATE TRIGGER trg_proposta_versoes_nao_substitui
BEFORE INSERT ON proposta_versoes
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM proposta_versoes WHERE id = NEW.id)
BEGIN
  SELECT RAISE(
    ABORT,
    'versao de proposta nao se substitui: crie a versao seguinte em vez de reinserir esta'
  );
END;

-- Versão congelada não se apaga enquanto a proposta dela existir. A segunda
-- condição é o que separa a mutação cirúrgica do cascade deliberado: sob
-- cascade, a linha de `propostas` já foi apagada quando este gatilho dispara.
CREATE TRIGGER trg_proposta_versoes_congelada_nao_apaga
BEFORE DELETE ON proposta_versoes
FOR EACH ROW
WHEN OLD.congelada_em IS NOT NULL
  AND EXISTS (SELECT 1 FROM propostas WHERE id = OLD.proposta_id)
BEGIN
  SELECT RAISE(
    ABORT,
    'versao de proposta congelada nao se apaga: ela e o registro do que foi apresentado'
  );
END;

-- E a proposta também não se substitui: `INSERT OR REPLACE` sobre uma linha
-- existente apagaria, por cascade e sem gatilho nenhum, todas as versões e
-- todos os itens dela.
CREATE TRIGGER trg_propostas_nao_substitui
BEFORE INSERT ON propostas
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM propostas WHERE id = NEW.id)
BEGIN
  SELECT RAISE(
    ABORT,
    'proposta nao se substitui: atualize a linha ou crie uma proposta nova'
  );
END;

-- ---------------------------------------------------------------------------
-- Itens de versão congelada: nem entram, nem mudam, nem saem.
--
-- Três gatilhos porque o SQLite não tem gatilho combinado, e os três são
-- necessários: sem o de INSERT, uma linha nova apareceria numa proposta já
-- apresentada; sem o de UPDATE, o preço mudaria por baixo; sem o de DELETE, o
-- desconto que a empresa aceitou poderia desaparecer.
--
-- O de UPDATE olha a versão de origem **e** a de destino, porque mover um item
-- para dentro de uma versão congelada altera o total dela tanto quanto criar
-- um item ali.
--
-- Apagar a proposta inteira é outro ato, com outra autorização, e não a edição
-- de uma versão fechada: o `ON DELETE CASCADE` segue funcionando, porque o
-- cascade apaga primeiro o pai e as linhas filhas somem por ação de chave
-- estrangeira — e quando a versão já não existe, o `WHEN` destes gatilhos é
-- falso.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_proposta_itens_congelada_insert
BEFORE INSERT ON proposta_itens
FOR EACH ROW
WHEN EXISTS (
  SELECT 1 FROM proposta_versoes WHERE id = NEW.versao_id AND congelada_em IS NOT NULL
)
BEGIN
  SELECT RAISE(ABORT, 'versao de proposta congelada nao recebe item: crie a versao seguinte');
END;

CREATE TRIGGER trg_proposta_itens_congelada_update
BEFORE UPDATE ON proposta_itens
FOR EACH ROW
WHEN EXISTS (
  SELECT 1 FROM proposta_versoes
   WHERE id IN (OLD.versao_id, NEW.versao_id) AND congelada_em IS NOT NULL
)
BEGIN
  SELECT RAISE(ABORT, 'item de versao congelada e imutavel: crie a versao seguinte');
END;

CREATE TRIGGER trg_proposta_itens_congelada_delete
BEFORE DELETE ON proposta_itens
FOR EACH ROW
WHEN EXISTS (
  SELECT 1 FROM proposta_versoes WHERE id = OLD.versao_id AND congelada_em IS NOT NULL
)
BEGIN
  SELECT RAISE(ABORT, 'item de versao congelada nao se apaga: crie a versao seguinte');
END;
