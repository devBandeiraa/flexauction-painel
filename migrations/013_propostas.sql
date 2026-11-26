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
-- **Aditivo não é versão de proposta.** A seção 6.4 pede "histórico de
-- versões, aditivos e condições anteriores": versões e condições anteriores
-- são desta migração, e `aditivo` é alteração de **contrato vigente** — ela
-- mora em `contrato_versoes` (tarefa 3.13) e exige aceite novo (tarefa 4.11).
-- Uma coluna `tipo` aqui prometeria guardar aditivo numa tabela que não tem
-- contrato para aditar.
--
-- **Não grava transição de estado em tabela própria**, diferente de
-- `organization_status_transicoes` — decisão 4 abaixo.
--
-- ---------------------------------------------------------------------------
-- As seis decisões de modelagem desta migração
-- ---------------------------------------------------------------------------
-- 1. **Dinheiro é INTEGER de centavos, nunca REAL.** Ponto flutuante binário
--    não representa 0,10 exatamente, e o total de uma proposta é o valor que a
--    empresa vai pagar: erro de arredondamento ali não aparece em teste e
--    aparece na fatura. O sufixo `_centavos` fica no nome da coluna para que
--    nenhuma leitura confunda a unidade. É o primeiro dinheiro do projeto, e
--    esta é a convenção que a fase 5 herda.
--
--    O teto por linha vale para o **produto** `quantidade × valor_unitario`, e
--    não só para o valor unitário: acima de ~9,2×10¹⁸ o SQLite promove inteiro
--    a ponto flutuante em silêncio, e aí "nenhum centavo se perde" deixa de
--    ser verdade. Teto no fator sem teto no produto é meia rede.
--
-- 2. **As condições ficam na VERSÃO, não na proposta.** A seção 6.4 pede
--    "manter histórico de versões, aditivos e condições anteriores": se prazo,
--    fidelidade, reajuste e escopo fossem colunas de `propostas`, a segunda
--    rodada de negociação apagaria a primeira. Então `propostas` guarda só
--    identidade e estado, e cada `proposta_versoes` é uma rodada completa —
--    condições, itens e o documento apresentado.
--
-- 3. **Nenhum total é gravado.** O total da versão é
--    `SUM(quantidade * valor_unitario_centavos)` dos itens dela, separado por
--    recorrência. Coluna de total seria a segunda definição do mesmo número,
--    esperando divergir da primeira (D-006), e o que a justificaria — "o valor
--    que a empresa aceitou não pode mudar depois" — já está garantido de outro
--    jeito: **versão congelada é imutável no banco**, itens inclusive. A soma
--    de hoje é a mesma de dois anos atrás.
--
--    Essa garantia é a mais atacada desta migração, e por isso ela tem seção
--    própria no fim do arquivo, com os seis caminhos de escrita fechados um a
--    um. Enquanto um deles estiver aberto, a decisão 3 é falsa.
--
--    O desconto participa da soma pelo sinal: item de `DESCONTO` tem valor
--    negativo, todos os outros positivos, e o `CHECK` amarra os dois. Assim a
--    consulta óbvia já é a certa, em vez de depender de quem lê lembrar de
--    subtrair uma categoria.
--
-- 4. **O ciclo é estado na proposta + decisão por versão, como
--    `documento_versoes`, e não tabela de transições como o cliente.** A
--    diferença com D-164 é quem lê: a razão da suspensão de um cliente é dado
--    que a **própria empresa** precisa ler na Central, onde `audit_log` não
--    alcança. O histórico da negociação é leitura de Painel, e cada rodada já
--    tem a linha de versão que a registra — quando foi enviada, o que foi
--    decidido, quando e por quem.
--
--    E as duas pontas são **amarradas pelo banco**: `propostas.status` não
--    chega a `ENVIADA` sem versão enviada, nem a `ACEITA`, `RECUSADA` ou
--    `EXPIRADA` sem que a versão atual tenha exatamente essa decisão. Os três
--    nomes são iguais aos três de `decisao` de propósito — é o que permite a
--    amarra ser uma comparação, e não um segundo mapa de correspondência. Sem
--    isso a coluna seria a segunda cópia da verdade que a decisão 3 recusa, e
--    pior: `ACEITA` é o gatilho comercial da tarefa 3.14, então proposta
--    marcada aceita sem ninguém ter aceitado produziria contrato — contra a
--    seção 2.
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
--    A FK diz a quem a linha pertence; ela não impede a linha de **mudar de
--    dono**. Isso são três gatilhos: proposta não muda de empresa, versão não
--    muda de proposta nem de empresa, item não muda de proposta nem de
--    empresa. O caso que nenhuma FK alcança é a proposta apontar para um
--    cadastro de **outra** empresa, porque `leads` tem o próprio
--    `organization_id`.
--
-- 6. **O documento apresentado nasce com o congelamento.** `proposta_versoes`
--    tem as colunas do arquivo gerado (chave no armazenamento privado,
--    adaptador, `sha256`, tipo e data), no mesmo desenho de
--    `documento_versoes` — e elas entram **no UPDATE que congela**, porque
--    depois disso a versão é imutável e o arquivo não teria mais como chegar.
--    A seção 6.4 pede "gerar proposta/documento", e a seção 7 pede guardar
--    versão e evidência: sem isto, seis meses depois o banco reproduz as
--    condições e não tem o PDF que a empresa recebeu. Gerar o arquivo é
--    trabalho das tarefas 3.11 e 3.12; o lugar dele é aqui.

-- ---------------------------------------------------------------------------
-- propostas — identidade e estado da proposta (seção 6.4).
--
-- `codigo` é o número que a equipe cita por telefone e por e-mail ("proposta
-- PROP-2026-0007"), único em toda a Flex e não por empresa: duas propostas com
-- o mesmo número em clientes diferentes é confusão garantida na primeira
-- ligação. Quem o gera é a aplicação (tarefa 3.11). Consequência a lembrar em
-- 3.11: busca por `codigo` continua precisando do filtro de empresa, porque o
-- código é único globalmente e não diz de quem é.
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
  -- equivalente nasceu. O gatilho de estado exige que esta data ande para
  -- frente, mesma garantia de 012.
  status_em       TEXT NOT NULL,

  -- Quem conduz a negociação, e quem abriu a proposta. ON DELETE SET NULL: a
  -- proposta sobrevive à saída da pessoa, e quem fez o quê fica na trilha.
  responsavel_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  criado_por_user_id  TEXT REFERENCES users (id) ON DELETE SET NULL,

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  -- Exclusão lógica: proposta descartada sai da lista e continua existindo
  -- para o relatório comercial ("quantas propostas foram abandonadas"). Note
  -- que versões e itens **não** têm esta coluna: quem somar por versão sem
  -- passar pela proposta conta rodada de proposta descartada. Quem lê junta.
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
-- `organization_contatos`, e há teste cobrando que ele exista sem `WHERE`.
CREATE INDEX idx_propostas_organizacao ON propostas (organization_id);

CREATE INDEX idx_propostas_lead ON propostas (lead_id);
CREATE INDEX idx_propostas_responsavel ON propostas (responsavel_user_id);
CREATE INDEX idx_propostas_criado_por ON propostas (criado_por_user_id);

-- ---------------------------------------------------------------------------
-- proposta_versoes — uma rodada completa de negociação (seção 6.4, "histórico
-- de versões e condições anteriores").
--
-- Mesmo desenho de `documento_versoes`: `numero` cresce de um em um, no máximo
-- uma linha com `atual = 1` por proposta, e o estado da seção 7 sai de
-- `decisao` — `NULL` é "sem decisão".
--
-- `congelada_em` é a fronteira entre rascunho e documento. Enquanto nula, a
-- versão é editável e é o rascunho que a equipe monta; ao congelar, ela vira a
-- proposta que foi apresentada, e o banco deixa de aceitar mudança nas
-- condições e nos itens. Negociar de novo cria a versão seguinte, copiando a
-- anterior — nunca reescrevendo.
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
  -- é cláusula negociada e não conjunto fechado. É campo onde cabe digitar
  -- número de cartão — a tela de 3.11 avisa; o banco não tem como saber.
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
  -- `leads.previsao_fechamento_em`). É o que a tarefa 3.12 usa para expirar, e
  -- por isso o `CHECK` confere **calendário**, não só forma: `date()` devolve
  -- nulo em mês 13 e normaliza 31 de fevereiro para 3 de março, então
  -- `valida_ate = date(valida_ate)` recusa as duas. Data impossível aqui é
  -- validade que nunca vence.
  --
  -- `date(...) IS NOT NULL` não é redundante, e a primeira escrita deste
  -- `CHECK` não o tinha: `'2026-13-45' = NULL` é **NULL**, não falso, e
  -- `CHECK` que resulta em NULL **passa** no SQLite. Sem esta linha o mês 13
  -- entrava, e foi o teste de calendário que mostrou.
  valida_ate      TEXT CHECK (valida_ate IS NULL
                              OR (valida_ate GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
                                  AND date(valida_ate) IS NOT NULL
                                  AND valida_ate = date(valida_ate))),

  -- A fronteira: nula enquanto rascunho editável, preenchida quando a versão
  -- vira documento apresentado.
  congelada_em    TEXT,

  -- O documento gerado (decisão 6). Chave de objeto no armazenamento privado,
  -- nunca URL, com os mesmos `CHECK` de `documento_versoes`: link assinado com
  -- expiração é construído na leitura, não guardado. Escrito no UPDATE que
  -- congela; depois dele, imutável como o resto.
  documento_storage_chave TEXT,
  documento_storage_adaptador TEXT,
  documento_sha256 TEXT CHECK (documento_sha256 IS NULL OR length(documento_sha256) = 64),
  documento_tipo_mime TEXT,
  documento_gerado_em TEXT,

  enviada_em      TEXT,
  -- Quem enviou e quem decidiu. O id pode virar nulo pela saída da pessoa
  -- (`ON DELETE SET NULL`), e por isso o **nome** fica gravado ao lado e é ele
  -- que entra na lista de colunas congeladas — mesmo critério de
  -- `audit_log` e de `organization_status_transicoes.ator_nome`. Congelar a
  -- coluna de id seria barrar a exclusão do usuário, porque ação de chave
  -- estrangeira dispara gatilho (ver a seção do fim).
  enviada_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  enviada_por_nome TEXT,

  -- A decisão sobre esta rodada. `NULL` = ainda sem resposta.
  decisao         TEXT CHECK (decisao IS NULL OR decisao IN ('ACEITA', 'RECUSADA', 'EXPIRADA')),
  decidida_em     TEXT,
  decidida_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  decidida_por_nome TEXT,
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
  -- O documento vem inteiro ou não vem: chave sem hash é arquivo sem prova de
  -- integridade, e hash sem chave é prova de um arquivo que ninguém acha.
  CHECK ((documento_storage_chave IS NULL) = (documento_sha256 IS NULL)),
  CHECK ((documento_storage_chave IS NULL) = (documento_storage_adaptador IS NULL)),
  CHECK ((documento_storage_chave IS NULL) = (documento_gerado_em IS NULL)),
  -- Documento é de versão congelada: rascunho não tem documento apresentado.
  CHECK (documento_storage_chave IS NULL OR congelada_em IS NOT NULL),
  -- Armazenamento privado: chave de objeto, nunca endereço, nunca travessia.
  CHECK (documento_storage_chave IS NULL OR (
           documento_storage_chave NOT LIKE '%://%'
           AND documento_storage_chave NOT LIKE '%..%'
           AND length(trim(documento_storage_chave)) > 0
         )),

  -- Versão é identificada por proposta e número, e o par não repete.
  UNIQUE (proposta_id, numero),
  -- Chave de destino da FK composta de `proposta_itens` (decisão 5).
  UNIQUE (id, proposta_id, organization_id),

  -- O filho carrega o tenant do pai, e o banco exige (decisão 5).
  FOREIGN KEY (proposta_id, organization_id)
    REFERENCES propostas (id, organization_id) ON DELETE CASCADE
);

-- No máximo uma versão atual por proposta, mesma solução de
-- `documento_versoes.atual`. É teto, não piso: proposta sem versão nenhuma
-- existe, e é o estado de quem acabou de ser criada.
CREATE UNIQUE INDEX idx_proposta_versoes_atual
  ON proposta_versoes (proposta_id)
  WHERE atual = 1;

-- Índice na ordem exata da chave filha, para o `ON DELETE CASCADE` de
-- `propostas`: sem ele o SQLite cai no índice de `organization_id`, e apagar
-- **uma** proposta varre todas as versões da empresa (medido no plano de
-- consulta). O de `(proposta_id, numero)` serviria para a busca, mas este é
-- de cobertura exata e é o que o cascade usa.
CREATE INDEX idx_proposta_versoes_proposta ON proposta_versoes (proposta_id, organization_id);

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

  -- Teto em 1.000.000 porque é o fator que multiplica dinheiro: sem ele, uma
  -- quantidade absurda com um valor no teto estoura `int64` e o SQLite devolve
  -- a soma em ponto flutuante, contra a decisão 1.
  quantidade      INTEGER NOT NULL DEFAULT 1 CHECK (quantidade BETWEEN 1 AND 1000000),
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
  -- que chegou em reais onde se esperava centavos. No fator **e** no produto,
  -- porque teto só no fator é meia rede (decisão 1).
  CHECK (abs(valor_unitario_centavos) <= 100000000000),
  CHECK (abs(quantidade * valor_unitario_centavos) <= 100000000000),

  -- Item pertence a uma versão de uma proposta de uma empresa, e as três
  -- coisas são conferidas juntas (decisão 5).
  FOREIGN KEY (versao_id, proposta_id, organization_id)
    REFERENCES proposta_versoes (id, proposta_id, organization_id) ON DELETE CASCADE
);

-- Leitura natural: "os itens desta versão, na ordem em que aparecem".
CREATE INDEX idx_proposta_itens_versao ON proposta_itens (versao_id, ordem);
-- Índice na ordem exata da chave filha, pelo mesmo motivo de
-- `idx_proposta_versoes_proposta`: sem ele, apagar uma versão varre todos os
-- itens da empresa.
CREATE INDEX idx_proposta_itens_cascata
  ON proposta_itens (versao_id, proposta_id, organization_id);
CREATE INDEX idx_proposta_itens_proposta ON proposta_itens (proposta_id);
CREATE INDEX idx_proposta_itens_organizacao ON proposta_itens (organization_id);

-- ===========================================================================
-- As garantias de escrita
-- ===========================================================================
-- Tudo daqui para baixo existe para sustentar três frases:
--
--   * nenhuma linha muda de empresa (decisão 5);
--   * versão congelada é imutável, itens inclusive (decisão 3);
--   * `propostas.status` não se afasta da decisão da versão atual (decisão 4).
--
-- A lição de `012_estado_cliente_sem_atalho.sql` é que gatilho de UPDATE não
-- basta: sobram `INSERT`, `INSERT OR REPLACE`, `UPDATE OR REPLACE` e `DELETE`.
-- Os caminhos desta migração foram **medidos** antes do commit, e o que segue
-- é o que a medição ensinou.
--
-- ---------------------------------------------------------------------------
-- O que o SQLite faz de fato, medido
-- ---------------------------------------------------------------------------
-- 1. **Ação de chave estrangeira DISPARA gatilho** da tabela filha, com
--    `recursive_triggers` desligado (o padrão, e o caso deste projeto). Duas
--    consequências: gatilho de DELETE escrito sem cuidado barra
--    `DELETE FROM organizations`, e congelar uma coluna sujeita a
--    `ON DELETE SET NULL` barra a exclusão do usuário. É por isso que as
--    colunas congeladas de autoria são os **nomes**, e não os ids.
--
-- 2. **O cascade apaga o pai primeiro.** Quando o gatilho da versão dispara,
--    a linha de `propostas` já não existe; quando o do item dispara, a versão
--    já foi. Daí sai a condição que separa a mutação cirúrgica — apagar a
--    versão aceita deixando a proposta com cara de intacta — do cascade
--    deliberado, que leva tudo junto.
--
-- 3. **A resolução `REPLACE` não dispara gatilho de DELETE da linha
--    substituída, mas executa as ações de chave estrangeira.** Isto torna
--    `REPLACE` estritamente pior que `DELETE`: os itens somem por cascade e
--    nenhum gatilho de item é consultado. E a colisão não precisa ser no `id`
--    — serve qualquer chave única: `codigo`, `(proposta_id, numero)` ou o
--    índice parcial de `atual = 1`. Medido: `INSERT OR REPLACE` com id novo e
--    `numero` repetido apagava a versão aceita e os itens dela.
--
--    Por isso os gatilhos de não-substituição olham **todas** as chaves
--    únicas da tabela, e existem em INSERT e em UPDATE — `UPDATE OR REPLACE`
--    resolve conflito apagando a outra linha, que não passa por gatilho
--    nenhum.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- A proposta e o cadastro são da mesma empresa, e a proposta não troca de dono.
--
-- `organization_id` chega da sessão pelo porteiro do Painel, e `lead_id` chega
-- de um formulário: é exatamente o par em que um id trocado na requisição
-- ligaria o cadastro da empresa B a uma proposta da empresa A.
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

-- Proposta não muda de empresa, e o gatilho de cima não cobre isto: o `WHEN`
-- dele começa em `NEW.lead_id IS NOT NULL`, então a proposta de renovação, que
-- nasce sem cadastro de origem, atravessava a fronteira com um UPDATE.
CREATE TRIGGER trg_propostas_organizacao_imutavel
BEFORE UPDATE OF organization_id ON propostas
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'proposta nao muda de empresa');
END;

-- Versão e item também não trocam de dono. A FK composta diz a quem a linha
-- pertence; ela aceita a linha **mudar** de pai, e versão aberta sem item
-- passava inteira de uma empresa para a outra, levando escopo, observação e
-- nota interna escritos para a primeira.
CREATE TRIGGER trg_proposta_versoes_vinculo_imutavel
BEFORE UPDATE OF proposta_id, organization_id ON proposta_versoes
FOR EACH ROW
WHEN NEW.proposta_id IS NOT OLD.proposta_id
  OR NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'versao de proposta nao muda de proposta nem de empresa');
END;

CREATE TRIGGER trg_proposta_itens_vinculo_imutavel
BEFORE UPDATE OF proposta_id, organization_id ON proposta_itens
FOR EACH ROW
WHEN NEW.proposta_id IS NOT OLD.proposta_id
  OR NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'item de proposta nao muda de proposta nem de empresa');
END;

-- ---------------------------------------------------------------------------
-- `propostas.status` fica amarrado à decisão da versão atual (decisão 4).
--
-- A proposta nasce `RASCUNHO`, a data do estado anda para frente, e cada
-- destino exige a versão que o justifica:
--
--   RASCUNHO  — rodada nova aberta: a versão atual não está congelada;
--   ENVIADA   — a versão atual foi enviada e ainda não teve resposta;
--   ACEITA / RECUSADA / EXPIRADA — a versão atual tem exatamente esta decisão.
--
-- Os três últimos nomes são iguais aos três de `decisao` de propósito: é o que
-- deixa a amarra ser uma comparação (`decisao = NEW.status`) em vez de um
-- segundo mapa de correspondência esperando divergir do primeiro.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_propostas_nasce_rascunho
BEFORE INSERT ON propostas
FOR EACH ROW
WHEN NEW.status <> 'RASCUNHO'
BEGIN
  SELECT RAISE(
    ABORT,
    'proposta nasce RASCUNHO: envio, aceite, recusa e expiracao acontecem sobre uma versao'
  );
END;

CREATE TRIGGER trg_propostas_status_exige_versao
BEFORE UPDATE OF status ON propostas
FOR EACH ROW
WHEN NEW.status IS NOT OLD.status
  AND (
    -- A data do estado anda para frente, mesma garantia de 012: sem isto, o
    -- estado recua no tempo e o histórico passa a contradizer a proposta.
    NEW.status_em IS NULL
    OR NEW.status_em <= OLD.status_em
    OR (NEW.status = 'RASCUNHO' AND NOT EXISTS (
          SELECT 1 FROM proposta_versoes
           WHERE proposta_id = NEW.id AND atual = 1 AND congelada_em IS NULL))
    OR (NEW.status = 'ENVIADA' AND NOT EXISTS (
          SELECT 1 FROM proposta_versoes
           WHERE proposta_id = NEW.id AND atual = 1
             AND enviada_em IS NOT NULL AND decisao IS NULL))
    OR (NEW.status IN ('ACEITA', 'RECUSADA', 'EXPIRADA') AND NOT EXISTS (
          SELECT 1 FROM proposta_versoes
           WHERE proposta_id = NEW.id AND atual = 1 AND decisao = NEW.status))
  )
BEGIN
  SELECT RAISE(
    ABORT,
    'estado da proposta exige a versao que o justifica, e status_em posterior ao anterior'
  );
END;

-- ---------------------------------------------------------------------------
-- Versão congelada é imutável, e por isso o total dela é reproduzível.
--
-- Esta é a garantia que substitui a coluna de total (decisão 3) e a que a
-- tarefa 3.14 usa para converter a proposta aceita em contrato "sem
-- redigitação": o que o cliente aceitou é o que está gravado, e ninguém o
-- reescreve depois — nem por UPDATE à mão, nem por uma rotina futura que
-- resolva "corrigir" a versão em vez de criar a seguinte.
--
-- O que continua mutável depois do congelamento é só o ciclo: `atual`, o
-- envio, a decisão, a nota interna e `atualizado_em`. Travam: as condições, o
-- documento gerado, o número, a proposta, a empresa, `criado_em`, o **nome** de
-- quem enviou e decidiu, e o vínculo com a trilha. `congelada_em` não se
-- altera nem se desfaz: descongelar seria reabrir para edição o documento que
-- foi apresentado.
--
-- Os ids de usuário ficam de fora da lista, e não por esquecimento: eles são
-- `ON DELETE SET NULL`, a ação dispara este gatilho, e congelá-los barraria a
-- exclusão de qualquer usuário que já enviou proposta. Quem guarda a autoria
-- contra o tempo é o nome ao lado, que está congelado.
--
-- Decisão tomada é definitiva, no mesmo espírito de `documento_versoes`:
-- aceitar e depois reescrever para "recusada" apaga o que aconteceu. Quem
-- mudou de ideia registra na versão seguinte. Envio também não se reescreve.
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
    OR NEW.documento_storage_chave IS NOT OLD.documento_storage_chave
    OR NEW.documento_storage_adaptador IS NOT OLD.documento_storage_adaptador
    OR NEW.documento_sha256 IS NOT OLD.documento_sha256
    OR NEW.documento_tipo_mime IS NOT OLD.documento_tipo_mime
    OR NEW.documento_gerado_em IS NOT OLD.documento_gerado_em
    OR (OLD.enviada_em IS NOT NULL AND NEW.enviada_em IS NOT OLD.enviada_em)
    OR (OLD.enviada_em IS NOT NULL AND NEW.enviada_por_nome IS NOT OLD.enviada_por_nome)
    OR (OLD.decisao IS NOT NULL AND NEW.decisao IS NOT OLD.decisao)
    OR (OLD.decisao IS NOT NULL AND NEW.decidida_em IS NOT OLD.decidida_em)
    OR (OLD.decisao IS NOT NULL AND NEW.decidida_por_nome IS NOT OLD.decidida_por_nome)
    OR (OLD.decisao IS NOT NULL AND NEW.decisao_motivo IS NOT OLD.decisao_motivo)
    OR (OLD.auditoria_id IS NOT NULL AND NEW.auditoria_id IS NOT OLD.auditoria_id)
  )
BEGIN
  SELECT RAISE(
    ABORT,
    'versao de proposta congelada e imutavel: condicoes, documento, numero, autoria e decisao nao se reescrevem. Crie a versao seguinte'
  );
END;

-- Descongelar pela porta dos fundos: um UPDATE que zera `congelada_em` numa
-- versão já congelada cai no gatilho de cima. O caminho inverso — congelar já
-- com decisão tomada — não precisa de gatilho porque não existe: os `CHECK` de
-- tabela exigem, em toda linha, que decidir implique ter enviado e enviar
-- implique estar congelada. A ordem fica garantida pelo estado final.

-- ---------------------------------------------------------------------------
-- Nada se substitui: `INSERT OR REPLACE` e `UPDATE OR REPLACE` fechados nas
-- três tabelas, em todas as chaves únicas.
--
-- É o item 3 da medição acima, e o furo mais grave que esta migração teve: a
-- colisão em `codigo`, em `(proposta_id, numero)` ou no índice parcial de
-- `atual = 1` apagava a linha conflitante sem passar por gatilho de DELETE,
-- levando por cascade os itens da versão aceita. Rodada nova é número novo e
-- linha nova; correção de linha existente é UPDATE, que passa pelos gatilhos.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_propostas_nao_substitui_insert
BEFORE INSERT ON propostas
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM propostas WHERE id = NEW.id OR codigo = NEW.codigo)
BEGIN
  SELECT RAISE(
    ABORT,
    'ja existe proposta com este id ou com este codigo: proposta nao se substitui, e codigo nao se repete'
  );
END;

CREATE TRIGGER trg_propostas_nao_substitui_update
BEFORE UPDATE ON propostas
FOR EACH ROW
WHEN EXISTS (
  SELECT 1 FROM propostas
   WHERE id <> OLD.id AND (id = NEW.id OR codigo = NEW.codigo)
)
BEGIN
  SELECT RAISE(
    ABORT,
    'o destino deste UPDATE colide com outra proposta: proposta nao se substitui'
  );
END;

CREATE TRIGGER trg_proposta_versoes_nao_substitui_insert
BEFORE INSERT ON proposta_versoes
FOR EACH ROW
WHEN EXISTS (
  SELECT 1 FROM proposta_versoes
   WHERE id = NEW.id
      OR (proposta_id = NEW.proposta_id AND numero = NEW.numero)
      OR (NEW.atual = 1 AND proposta_id = NEW.proposta_id AND atual = 1)
)
BEGIN
  SELECT RAISE(
    ABORT,
    'ja existe versao com este id, com este numero na proposta, ou outra versao atual: versao de proposta nao se substitui'
  );
END;

CREATE TRIGGER trg_proposta_versoes_nao_substitui_update
BEFORE UPDATE ON proposta_versoes
FOR EACH ROW
WHEN EXISTS (
  SELECT 1 FROM proposta_versoes
   WHERE id <> OLD.id
     AND (id = NEW.id
          OR (proposta_id = NEW.proposta_id AND numero = NEW.numero)
          OR (NEW.atual = 1 AND proposta_id = NEW.proposta_id AND atual = 1))
)
BEGIN
  SELECT RAISE(
    ABORT,
    'o destino deste UPDATE colide com outra versao: versao de proposta nao se substitui'
  );
END;

CREATE TRIGGER trg_proposta_itens_nao_substitui_insert
BEFORE INSERT ON proposta_itens
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM proposta_itens WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'ja existe item com este id: item de proposta nao se substitui');
END;

CREATE TRIGGER trg_proposta_itens_nao_substitui_update
BEFORE UPDATE ON proposta_itens
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM proposta_itens WHERE id <> OLD.id AND id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'o destino deste UPDATE colide com outro item: item de proposta nao se substitui');
END;

-- ---------------------------------------------------------------------------
-- Versão congelada não se apaga enquanto a proposta dela existir.
--
-- A segunda condição é o que separa a mutação cirúrgica do cascade
-- deliberado: sob cascade, a linha de `propostas` já foi apagada quando este
-- gatilho dispara (item 2 da medição). Apagar a proposta ou a empresa inteira
-- é ato deliberado e leva tudo junto; o caminho normal continua sendo a
-- exclusão lógica por `propostas.excluido_em`.
-- ---------------------------------------------------------------------------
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

-- Versão nasce aberta: congelamento é ato de UPDATE, com a versão já montada,
-- e é nesse UPDATE que o documento gerado entra.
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
-- um item ali. O caminho que faltava — tirar o item da versão congelada por
-- `REPLACE`, que não dispara DELETE — está fechado pelos gatilhos de
-- não-substituição acima.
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
