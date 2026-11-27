-- 014_contratos.sql — contrato, versões (inclusive aditivo) e evidência de
-- aceite. Seções 5.4 (contratos, termos e aceite), 6.4 (converter proposta
-- aprovada em contrato), 7 (estados do contrato), 8 (separação por empresa) e
-- 10 (Contract/ContractVersion/Acceptance).
--
-- Convenções herdadas de 001_base.sql: id TEXT opaco gerado na aplicação, data
-- e hora em TEXT ISO-8601 UTC, `organization_id` em toda tabela com dado de
-- cliente, exclusão lógica por `excluido_em`.
--
-- ---------------------------------------------------------------------------
-- O que esta migração NÃO faz
-- ---------------------------------------------------------------------------
-- **Contrato ativo não libera o produto.** O acesso ao sistema de leilões
-- depende de implantação liberada, status contratual válido *e* permissão
-- individual (seção 5.7, tarefa 4.14), e vive em `product_access`
-- (`016_acesso_produto.sql`, fase 4). Nenhuma coluna daqui concede acesso, e é
-- de propósito: a regra da seção 2 é que cadastro não é contratação e que
-- aceite não é provisionamento.
--
-- **Não cria assinatura nem cobrança.** Assinatura derivada do contrato é a
-- tarefa 5.3; nada aqui gera fatura.
--
-- **Não é assinatura eletrônica.** `aceites` guarda aceite explícito em tela,
-- com evidência técnica — não equivale a assinatura qualificada ou avançada
-- (seção 5.4, recomendação final). A porta de assinatura é a tarefa 4.12, e o
-- aviso na tela é dela.
--
-- **Não guarda dinheiro.** Nenhuma coluna de valor: os preços do contrato são
-- os itens da versão de proposta congelada de onde ele nasceu (decisão 2
-- abaixo). Uma segunda cópia do total é uma segunda verdade esperando divergir
-- da primeira, e aqui ela divergiria do número que a empresa aceitou.
--
-- ---------------------------------------------------------------------------
-- As cinco decisões de modelagem desta migração
-- ---------------------------------------------------------------------------
-- 1. **Mesma arquitetura de `013_propostas.sql`**: identidade e estado no pai,
--    condições na versão, versão congelada imutável, FK composta levando o
--    tenant, e nada se substitui por `REPLACE`. Não é cópia por hábito: o que
--    013 aprendeu medindo o SQLite (ação de FK dispara gatilho; o cascade apaga
--    o pai primeiro; `REPLACE` não dispara gatilho de DELETE mas executa as
--    ações de FK) vale igual aqui, e divergir do padrão custaria os mesmos
--    furos de novo.
--
-- 2. **Toda versão de contrato nasce de uma versão de proposta congelada e
--    aceita** (`proposta_versao_id NOT NULL`). É o que cumpre literalmente a
--    seção 6.4 — "converter proposta aprovada em contrato sem redigitação" — e
--    o que mantém o dinheiro num só lugar: os itens de `proposta_itens`,
--    imutáveis desde o congelamento. Aditivo também passa por proposta: mudar
--    preço de contrato vigente é negociação, e negociação tem documento
--    apresentado e resposta registrada.
--
--    A FK é composta e `NO ACTION` (o padrão): a versão de proposta aceita já
--    não se apaga por gatilho de 013, e aqui o banco também passa a recusar.
--    Esta é a única guarda do arquivo que **não** é ciente de cascade, e a
--    consequência está medida: apagar a empresa funciona porque o SQLite
--    resolve o cascade de `contratos` antes do de `propostas` — ordem que o
--    teste "apagar a empresa leva tudo, com duas empresas e dois contratos"
--    existe para flagrar se mudar. Se mudar, o sintoma é
--    `FOREIGN KEY constraint failed` na exclusão de dados do titular.
--
-- 3. **`contratos.status` fica amarrado à evidência da versão atual**, do
--    mesmo jeito que `propostas.status` (decisão 4 de 013). O estado não é um
--    campo que alguém escreve: cada destino da seção 7 exige o fato que o
--    justifica, e `ATIVO` exige aceite registrado quando a versão o exige.
--    Sem isso, um UPDATE de uma linha coloca um contrato em vigor sem ninguém
--    ter aceitado nada.
--
--    A amarra do gatilho vale **no instante da transição**, e é de propósito:
--    depois de ativo, abrir uma versão nova (aditivo em negociação) deixa o
--    contrato `ATIVO` com uma versão atual ainda sem aceite — que é o estado
--    legítimo de quem está negociando uma alteração enquanto o contrato
--    vigente continua valendo. O que **não** vale no instante nenhum está em
--    `CHECK` de tabela, reavaliado em toda escrita: ativo não tem rescisão,
--    ativo tem início de vigência, e contrato excluído não vigora.
--
-- 4. **`aceites` é só-escrita: não muda e não se apaga.** É a evidência de que
--    uma pessoa identificada aceitou um documento identificado numa data, com
--    IP e agente. Evidência que se edita depois não é evidência. Por isso o
--    nome e o e-mail de quem aceitou ficam gravados ao lado do id (que o
--    `ON DELETE SET NULL` pode zerar) **e são conferidos contra a linha de
--    `users` na entrada** — cópia que nasce diferente do original não é cópia,
--    é outra pessoa. E por isso a linha guarda o `sha256` do documento aceito:
--    seis meses depois a conferência é uma comparação, não uma suposição.
--    Aceite lançado pelo Painel diz quem o lançou (`registrado_por_*`), porque
--    senão a evidência afirmaria um clique que a pessoa da empresa não deu.
--
-- 5. **A vigência mora no contrato, as condições na versão.** `prazo_meses`
--    está na versão porque é condição negociada; `vigencia_inicio_em` e
--    `vigencia_fim_em` estão em `contratos` porque só existem quando o
--    contrato entra em vigor, e porque aditivo de prorrogação muda a vigência
--    sem reescrever a versão anterior. Não é duplicação: a versão diz quantos
--    meses foram contratados, o contrato diz desde quando eles correm.

-- ---------------------------------------------------------------------------
-- Pré-requisito da decisão 2: chave de destino em `proposta_versoes`.
--
-- A FK composta de `contrato_versoes` precisa de um índice único exatamente em
-- `(id, organization_id)` de `proposta_versoes`. A tabela tem
-- `UNIQUE (id, proposta_id, organization_id)`, que o SQLite não aceita como
-- destino de um par — a lista de colunas da FK tem de bater com a chave.
-- Criar o índice aqui não muda dado nem comportamento de 013: `id` já é único
-- sozinho, então o par também era.
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX idx_proposta_versoes_id_organizacao
  ON proposta_versoes (id, organization_id);

-- ---------------------------------------------------------------------------
-- contratos — identidade, estado e vigência (seções 5.4 e 7).
--
-- `codigo` é o número que a equipe e o cliente citam ("contrato CTR-2026-0004"),
-- único em toda a Flex e não por empresa, mesmo critério de `propostas.codigo`:
-- dois contratos com o mesmo número em clientes diferentes é confusão garantida
-- na primeira ligação. Quem o gera é a aplicação (tarefa 3.14). Consequência a
-- lembrar: busca por `codigo` continua precisando do filtro de empresa, porque
-- o código é único globalmente e não diz de quem é.
--
-- `proposta_id` é a proposta de origem, anulável por `ON DELETE SET NULL`: o
-- contrato e sua vigência sobrevivem ao desaparecimento do registro comercial
-- de origem. O vínculo que **não** é anulável é o da versão com a versão de
-- proposta (decisão 2) — é dele que vêm as condições e os valores.
-- ---------------------------------------------------------------------------
CREATE TABLE contratos (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  proposta_id     TEXT REFERENCES propostas (id) ON DELETE SET NULL,

  codigo          TEXT NOT NULL UNIQUE,
  titulo          TEXT NOT NULL,

  -- Os seis estados da seção 7, com os nomes dela.
  status          TEXT NOT NULL DEFAULT 'RASCUNHO'
                  CHECK (status IN ('RASCUNHO', 'ENVIADO', 'AGUARDANDO_ACEITE',
                                    'ATIVO', 'EXPIRADO', 'RESCINDIDO')),
  -- Quando o estado atual passou a valer; o gatilho de estado exige que ande
  -- para frente, mesma garantia de 012 e de 013.
  status_em       TEXT NOT NULL,

  -- Vigência (decisão 5), em data civil AAAA-MM-DD. O `CHECK` confere
  -- **calendário** e não só forma, pela lição de `propostas.valida_ate`:
  -- `'2026-13-45' = NULL` é NULL, e `CHECK` que resulta em NULL passa no
  -- SQLite, então `date(...) IS NOT NULL` não é redundante.
  vigencia_inicio_em TEXT CHECK (vigencia_inicio_em IS NULL
                        OR (vigencia_inicio_em GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
                            AND date(vigencia_inicio_em) IS NOT NULL
                            AND vigencia_inicio_em = date(vigencia_inicio_em))),
  vigencia_fim_em TEXT CHECK (vigencia_fim_em IS NULL
                        OR (vigencia_fim_em GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
                            AND date(vigencia_fim_em) IS NOT NULL
                            AND vigencia_fim_em = date(vigencia_fim_em))),

  -- Rescisão: motivo obrigatório, pelo mesmo princípio de
  -- `proposta_versoes.decisao_motivo` na recusa. Contrato rescindido sem motivo
  -- é um fim de relação que ninguém consegue explicar depois.
  rescindido_em   TEXT,
  rescisao_motivo TEXT,

  -- Quem conduz, e quem abriu. ON DELETE SET NULL: o contrato sobrevive à
  -- saída da pessoa, e quem fez o quê fica na trilha.
  responsavel_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  criado_por_user_id  TEXT REFERENCES users (id) ON DELETE SET NULL,

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  -- Exclusão lógica: rascunho descartado sai da lista e continua existindo
  -- para o relatório. Versões e aceites **não** têm esta coluna — quem somar
  -- por versão sem passar pelo contrato conta rascunho descartado. Quem lê
  -- junta.
  excluido_em     TEXT,

  CHECK (length(trim(codigo)) > 0),
  CHECK (length(trim(titulo)) > 0),

  -- Fim antes do começo é vigência impossível.
  CHECK (vigencia_fim_em IS NULL OR vigencia_inicio_em IS NULL
         OR vigencia_fim_em >= vigencia_inicio_em),
  -- Rescisão vem inteira: data e motivo, ou nenhum dos dois.
  CHECK ((rescindido_em IS NULL) = (rescisao_motivo IS NULL)),
  CHECK (rescisao_motivo IS NULL OR length(trim(rescisao_motivo)) > 0),
  -- Os dois estados terminais exigem o fato que os sustenta: `RESCINDIDO`
  -- exige a rescisão registrada, `EXPIRADO` exige a data em que a vigência
  -- acabou. Sem isto, "expirado" é adjetivo sem data e "rescindido" é fim sem
  -- motivo. O resto das amarras de estado é gatilho, porque depende de outra
  -- tabela.
  CHECK (status <> 'RESCINDIDO' OR rescindido_em IS NOT NULL),
  CHECK (status <> 'EXPIRADO' OR vigencia_fim_em IS NOT NULL),
  -- Rescisão é ato sobre contrato que vigorou ou foi enviado: não se rescinde
  -- rascunho, descarta-se.
  CHECK (rescindido_em IS NULL OR status <> 'RASCUNHO'),
  -- Contrato ativo não tem rescisão registrada. A revisão independente da
  -- tarefa 3.13 mostrou por que isto é `CHECK` e não só gatilho: gatilho de
  -- `UPDATE OF status` não vê o UPDATE que mexe em **outra** coluna, e
  -- `CHECK` é reavaliado em toda escrita da linha. Sem ele, um contrato
  -- rescindido voltava a `ATIVO` carregando `rescindido_em` — e `ATIVO` é o
  -- que a fase 5 lê para cobrar.
  CHECK (status <> 'ATIVO' OR rescindido_em IS NULL),
  -- Quem vigora, venceu ou foi rescindido tem começo de vigência, e isto
  -- continua verdade depois da transição: pelo mesmo motivo do `CHECK` acima,
  -- `UPDATE contratos SET vigencia_inicio_em = NULL` escapava do gatilho e
  -- deixava um contrato `ATIVO` sem data nenhuma.
  CHECK (status NOT IN ('ATIVO', 'EXPIRADO', 'RESCINDIDO')
         OR vigencia_inicio_em IS NOT NULL),
  -- Contrato logicamente excluído não vigora. Sem isto, um contrato com
  -- `excluido_em` chegava a `ATIVO`: invisível na fila do Painel (o índice
  -- filtra), ativo para a cobrança. As duas coisas ao mesmo tempo são o pior
  -- dos mundos.
  CHECK (excluido_em IS NULL OR status = 'RASCUNHO'),

  -- Chave de destino das FK compostas dos filhos (decisão 1). Não é regra de
  -- negócio: `id` já é único sozinho. É o que permite ao banco exigir que o
  -- filho carregue o tenant do pai.
  UNIQUE (id, organization_id)
);

-- Fila do Painel: "contratos desta empresa, por estado, do mais recente para o
-- mais antigo".
CREATE INDEX idx_contratos_org_status
  ON contratos (organization_id, status, criado_em)
  WHERE excluido_em IS NULL;

-- Índice **não** parcial para o `ON DELETE CASCADE` de `organizations`: o de
-- cima não serve, porque a varredura do cascade também precisa achar as linhas
-- já excluídas logicamente. Foi a lição de 012 em `organization_contatos`, e há
-- teste cobrando que ele exista sem `WHERE`.
CREATE INDEX idx_contratos_organizacao ON contratos (organization_id);

CREATE INDEX idx_contratos_proposta ON contratos (proposta_id);
CREATE INDEX idx_contratos_responsavel ON contratos (responsavel_user_id);
CREATE INDEX idx_contratos_criado_por ON contratos (criado_por_user_id);
-- Varredura de vencimento e renovação (tarefas 7.3 e 7.10): contratos em vigor
-- com fim de vigência à vista.
CREATE INDEX idx_contratos_vigencia_fim
  ON contratos (vigencia_fim_em)
  WHERE status = 'ATIVO' AND vigencia_fim_em IS NOT NULL;

-- ---------------------------------------------------------------------------
-- contrato_versoes — a versão original, os aditivos e as renovações
-- (seções 5.4 e 6.4: "permitir aditivos e novas versões, mantendo histórico").
--
-- Mesmo desenho de `proposta_versoes`: `numero` é a ordem das versões, no
-- máximo uma linha com `atual = 1` por contrato, e `congelada_em` é a fronteira
-- entre o rascunho editável e o documento apresentado para aceite. Quem faz
-- `numero` crescer de um em um é a aplicação (tarefa 3.14): o banco garante que
-- o par `(contrato, numero)` não repete, não que não haja buraco.
--
-- `tipo` existe aqui e **não** existe em `proposta_versoes`, e é a diferença
-- real entre as duas tabelas: rodada de negociação não tem espécie, alteração
-- de contrato vigente tem — aditivo muda escopo ou preço, renovação prorroga.
-- A primeira versão é sempre `ORIGINAL`, e só ela.
--
-- `exige_aceite` é a parte "quando aplicável" da seção 5.4. Começa em 1: o
-- padrão é exigir aceite, e dispensá-lo é a exceção que alguém escreve de
-- propósito (correção de erro material, por exemplo). Com 1, o contrato não
-- chega a `ATIVO` sem uma linha em `aceites`.
-- ---------------------------------------------------------------------------
CREATE TABLE contrato_versoes (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  contrato_id     TEXT NOT NULL,
  numero          INTEGER NOT NULL CHECK (numero > 0),
  atual           INTEGER NOT NULL DEFAULT 1 CHECK (atual IN (0, 1)),

  tipo            TEXT NOT NULL
                  CHECK (tipo IN ('ORIGINAL', 'ADITIVO', 'RENOVACAO')),

  -- De onde vêm escopo, condições e valores, sem redigitação (decisão 2).
  proposta_versao_id TEXT NOT NULL,

  -- As condições contratuais (seção 6.4: "prazo, fidelidade, vencimento,
  -- reajuste, condições de pagamento e escopo"). Mesmos nomes, mesmos `CHECK`
  -- e mesmas listas de `proposta_versoes`, porque são o mesmo vocabulário:
  -- `lib/dominio/proposta.ts` é a única lista das duas, e o teste de schema
  -- compara. Anuláveis porque o rascunho é preenchido aos poucos — o que
  -- exige valor para congelar é regra da tarefa 3.14.
  prazo_meses     INTEGER CHECK (prazo_meses IS NULL OR prazo_meses > 0),
  fidelidade_meses INTEGER CHECK (fidelidade_meses IS NULL OR fidelidade_meses >= 0),

  pagamento_periodicidade TEXT NOT NULL DEFAULT 'MENSAL'
                  CHECK (pagamento_periodicidade IN
                    ('MENSAL', 'TRIMESTRAL', 'SEMESTRAL', 'ANUAL')),
  -- Dia de 1 a 28, e o teto é 28 porque fevereiro existe.
  pagamento_dia_vencimento INTEGER
                  CHECK (pagamento_dia_vencimento IS NULL
                         OR pagamento_dia_vencimento BETWEEN 1 AND 28),
  pagamento_condicoes TEXT,

  reajuste_indice TEXT NOT NULL DEFAULT 'NENHUM'
                  CHECK (reajuste_indice IN ('NENHUM', 'IPCA', 'IGPM', 'INPC', 'OUTRO')),
  reajuste_periodicidade_meses INTEGER
                  CHECK (reajuste_periodicidade_meses IS NULL
                         OR reajuste_periodicidade_meses > 0),
  reajuste_observacao TEXT,

  escopo          TEXT,
  observacoes     TEXT,

  -- O que esta versão mudou em relação à anterior. Obrigatório em aditivo e
  -- renovação: "aditivo 3" sem dizer o que aditou obriga a diferença de dois
  -- documentos para entender uma frase.
  alteracao_resumo TEXT,

  exige_aceite    INTEGER NOT NULL DEFAULT 1 CHECK (exige_aceite IN (0, 1)),

  -- A fronteira: nula enquanto rascunho editável, preenchida quando a versão
  -- vira o documento apresentado para leitura e aceite.
  congelada_em    TEXT,

  -- A cópia imutável do documento (seção 5.4: "guardar cópia imutável do
  -- documento aceito"). Chave de objeto no armazenamento privado, nunca URL,
  -- com os mesmos `CHECK` de `documento_versoes` e `proposta_versoes`: link
  -- assinado com expiração é construído na leitura, não guardado. Escrito no
  -- UPDATE que congela; depois dele, imutável como o resto.
  documento_storage_chave TEXT,
  documento_storage_adaptador TEXT,
  -- Hash em hexadecimal minúsculo, 64 caracteres. Só o comprimento não basta:
  -- 64 letras quaisquer passariam como prova de integridade (achado da
  -- revisão da 3.13).
  documento_sha256 TEXT CHECK (documento_sha256 IS NULL
                               OR (length(documento_sha256) = 64
                                   AND documento_sha256 NOT GLOB '*[^0-9a-f]*')),
  documento_tipo_mime TEXT,
  documento_gerado_em TEXT,

  enviada_em      TEXT,
  -- Quem enviou. O id pode virar nulo pela saída da pessoa
  -- (`ON DELETE SET NULL`), e por isso o **nome** fica gravado ao lado e é ele
  -- que entra na lista de colunas congeladas — mesmo critério de `audit_log` e
  -- de `proposta_versoes`. Congelar a coluna de id seria barrar a exclusão do
  -- usuário, porque ação de chave estrangeira dispara gatilho.
  enviada_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  enviada_por_nome TEXT,

  -- Evento correspondente em `audit_log`, para ligar o fato contratual à
  -- trilha completa (sessão, IP, user agent).
  auditoria_id    TEXT,

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,

  CHECK (reajuste_indice = 'NENHUM' OR reajuste_periodicidade_meses IS NOT NULL),
  CHECK (reajuste_indice <> 'NENHUM' OR reajuste_periodicidade_meses IS NULL),
  CHECK (reajuste_indice <> 'OUTRO'
         OR (reajuste_observacao IS NOT NULL AND length(trim(reajuste_observacao)) > 0)),

  -- A primeira versão é a original, e só ela: `ORIGINAL` com número 2 seria um
  -- segundo contrato dentro do mesmo contrato, e aditivo número 1 seria
  -- alteração de um contrato que nunca existiu.
  CHECK ((numero = 1) = (tipo = 'ORIGINAL')),
  -- Aditivo e renovação dizem o que mudaram.
  CHECK (tipo = 'ORIGINAL'
         OR (alteracao_resumo IS NOT NULL AND length(trim(alteracao_resumo)) > 0)),

  -- O documento vem inteiro ou não vem: chave sem hash é arquivo sem prova de
  -- integridade, e hash sem chave é prova de um arquivo que ninguém acha.
  CHECK ((documento_storage_chave IS NULL) = (documento_sha256 IS NULL)),
  CHECK ((documento_storage_chave IS NULL) = (documento_storage_adaptador IS NULL)),
  CHECK ((documento_storage_chave IS NULL) = (documento_gerado_em IS NULL)),
  -- Documento é de versão congelada: rascunho não tem documento apresentado.
  CHECK (documento_storage_chave IS NULL OR congelada_em IS NOT NULL),
  -- Armazenamento privado: chave de objeto, nunca endereço, nunca travessia,
  -- nunca caminho absoluto. A revisão independente da 3.13 mostrou que uma
  -- chave começando em barra e uma chave com contrabarra do Windows passavam
  -- pelos dois primeiros testes: `/etc/passwd` não tem `://` nem `..`.
  CHECK (documento_storage_chave IS NULL OR (
           documento_storage_chave NOT LIKE '%://%'
           AND documento_storage_chave NOT LIKE '%..%'
           AND documento_storage_chave NOT GLOB '/*'
           AND documento_storage_chave NOT GLOB '*\*'
           AND length(trim(documento_storage_chave)) > 0
         )),
  -- Versão congelada tem documento: é a cópia imutável que a seção 5.4 exige, e
  -- aceitar um contrato sem documento gravado seria aceitar o que ninguém pode
  -- reler. Mais forte que em `proposta_versoes`, onde o documento é
  -- apresentação comercial; aqui é o instrumento.
  CHECK (congelada_em IS NULL OR documento_storage_chave IS NOT NULL),
  -- Não se envia rascunho para aceite.
  CHECK (enviada_em IS NULL OR congelada_em IS NOT NULL),

  -- Versão é identificada por contrato e número, e o par não repete.
  UNIQUE (contrato_id, numero),
  -- Chave de destino da FK composta de `aceites` (decisão 1).
  UNIQUE (id, contrato_id, organization_id),

  -- O filho carrega o tenant do pai, e o banco exige (decisão 1).
  FOREIGN KEY (contrato_id, organization_id)
    REFERENCES contratos (id, organization_id) ON DELETE CASCADE,
  -- A versão de proposta de origem é da mesma empresa, e o banco exige
  -- (decisão 2). `NO ACTION`, o padrão: a versão aceita não se apaga.
  FOREIGN KEY (proposta_versao_id, organization_id)
    REFERENCES proposta_versoes (id, organization_id)
);

-- No máximo uma versão atual por contrato, mesma solução de
-- `proposta_versoes.atual`. É teto, não piso: contrato sem versão nenhuma
-- existe, e é o estado de quem acabou de ser criado.
CREATE UNIQUE INDEX idx_contrato_versoes_atual
  ON contrato_versoes (contrato_id)
  WHERE atual = 1;

-- Índice na ordem exata da chave filha, para o `ON DELETE CASCADE` de
-- `contratos`: sem ele o SQLite cai no índice de `organization_id`, e apagar
-- **um** contrato varre todas as versões da empresa. Mesma lição de
-- `idx_proposta_versoes_proposta`.
CREATE INDEX idx_contrato_versoes_contrato ON contrato_versoes (contrato_id, organization_id);

CREATE INDEX idx_contrato_versoes_organizacao ON contrato_versoes (organization_id);
CREATE INDEX idx_contrato_versoes_proposta_versao ON contrato_versoes (proposta_versao_id);
CREATE INDEX idx_contrato_versoes_enviada_por ON contrato_versoes (enviada_por_user_id);
-- Fila da Central (tarefa 4.11): versões enviadas que esperam aceite.
CREATE INDEX idx_contrato_versoes_aceite_pendente
  ON contrato_versoes (organization_id, contrato_id)
  WHERE enviada_em IS NOT NULL AND exige_aceite = 1;

-- ---------------------------------------------------------------------------
-- aceites — a evidência (seção 5.4: "registrar usuário, empresa, versão do
-- documento, data/hora, IP e evidências técnicas disponíveis").
--
-- Uma linha por pessoa que aceitou uma versão. Não muda e não se apaga
-- (decisão 4), e por isso guarda cópia do que poderia desaparecer: o nome e o
-- e-mail de quem aceitou, e o `sha256` do documento no momento do aceite.
--
-- `declaracao` é o texto que a pessoa confirmou, palavra por palavra. A seção
-- 5.4 pede "caixa de confirmação e ação afirmativa": a prova disso não é o
-- clique, é saber **o que** estava escrito ao lado da caixa — e o texto da
-- tela muda com o tempo. Guardar a frase é a diferença entre evidência e
-- registro de que algo foi clicado.
--
-- `ip` e `user_agent` são as evidências técnicas disponíveis. São dado pessoal
-- (seção 8) e existem para fim probatório, não para análise de uso.
-- ---------------------------------------------------------------------------
CREATE TABLE aceites (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  contrato_id     TEXT NOT NULL,
  versao_id       TEXT NOT NULL,

  -- Quem aceitou. O id pode virar nulo pela saída da pessoa; nome e e-mail
  -- ficam gravados e são a identificação que resiste ao tempo.
  user_id         TEXT REFERENCES users (id) ON DELETE SET NULL,
  usuario_nome    TEXT NOT NULL,
  usuario_email   TEXT NOT NULL,

  -- Data e hora do ato, em ISO-8601 UTC. O `CHECK` confere a forma pela mesma
  -- razão das datas de vigência: campo de evidência com texto livre dentro
  -- aceita "ontem" e aceita 1999.
  aceito_em       TEXT NOT NULL
                  CHECK (aceito_em GLOB
                    '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:*Z'),

  -- A frase confirmada e a origem do ato.
  declaracao      TEXT NOT NULL,
  origem          TEXT NOT NULL CHECK (origem IN ('CENTRAL', 'PAINEL')),

  -- Quem **registrou** o aceite, quando ele não foi dado na própria conta.
  -- Aceite de origem `PAINEL` é a equipe da Flex lançando um fato que
  -- aconteceu fora da tela (contrato assinado em papel, por exemplo): sem
  -- estas duas colunas, a evidência diria que a pessoa da empresa clicou em
  -- algo que ela não clicou, e não haveria rastro de quem lançou. Achado da
  -- revisão independente da 3.13.
  registrado_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  registrado_por_nome TEXT,

  -- Evidências técnicas disponíveis. Em `CENTRAL` são obrigatórias — o aceite
  -- veio de uma requisição, e requisição tem IP e agente; o que não se admite
  -- é um aceite em tela sem a evidência que a seção 5.4 pede.
  ip              TEXT,
  user_agent      TEXT,

  -- O documento que foi aceito, conferível: o hash da cópia imutável da versão
  -- no instante do aceite. Gatilho exige que bata com o da versão.
  documento_sha256 TEXT NOT NULL CHECK (length(documento_sha256) = 64
                                        AND documento_sha256 NOT GLOB '*[^0-9a-f]*'),

  -- O comprovante do aceite (seção 5.4), no mesmo desenho das outras cópias em
  -- armazenamento privado. Anulável porque gerar o arquivo é a tarefa 4.10, e
  -- a evidência no banco não depende dele para existir.
  comprovante_storage_chave TEXT,
  comprovante_storage_adaptador TEXT,
  comprovante_sha256 TEXT CHECK (comprovante_sha256 IS NULL
                                 OR (length(comprovante_sha256) = 64
                                     AND comprovante_sha256 NOT GLOB '*[^0-9a-f]*')),
  comprovante_tipo_mime TEXT,
  comprovante_gerado_em TEXT,

  -- Evento correspondente em `audit_log`.
  auditoria_id    TEXT,

  criado_em       TEXT NOT NULL,

  CHECK (length(trim(usuario_nome)) > 0),
  CHECK (length(trim(usuario_email)) > 0),
  CHECK (length(trim(declaracao)) > 0),
  -- IP e agente, quando vêm, vêm com conteúdo: string vazia é pior que nula,
  -- porque parece dado.
  CHECK (ip IS NULL OR length(trim(ip)) > 0),
  CHECK (user_agent IS NULL OR length(trim(user_agent)) > 0),
  -- Aceite em tela traz as evidências técnicas da requisição.
  CHECK (origem <> 'CENTRAL' OR (ip IS NOT NULL AND user_agent IS NOT NULL)),
  -- Aceite lançado pelo Painel diz quem o lançou.
  CHECK (origem <> 'PAINEL'
         OR (registrado_por_nome IS NOT NULL AND length(trim(registrado_por_nome)) > 0)),
  -- E quem não foi lançado pelo Painel não tem lançador: a coluna não serve
  -- para dizer que a pessoa aceitou "por intermédio de" alguém.
  CHECK (origem = 'PAINEL' OR (registrado_por_nome IS NULL AND registrado_por_user_id IS NULL)),
  -- O comprovante vem inteiro ou não vem.
  CHECK ((comprovante_storage_chave IS NULL) = (comprovante_sha256 IS NULL)),
  CHECK ((comprovante_storage_chave IS NULL) = (comprovante_storage_adaptador IS NULL)),
  CHECK ((comprovante_storage_chave IS NULL) = (comprovante_gerado_em IS NULL)),
  CHECK (comprovante_storage_chave IS NULL OR (
           comprovante_storage_chave NOT LIKE '%://%'
           AND comprovante_storage_chave NOT LIKE '%..%'
           AND comprovante_storage_chave NOT GLOB '/*'
           AND comprovante_storage_chave NOT GLOB '*\*'
           AND length(trim(comprovante_storage_chave)) > 0
         )),

  -- O aceite pertence a uma versão de um contrato de uma empresa, e as três
  -- coisas são conferidas juntas (decisão 1).
  FOREIGN KEY (versao_id, contrato_id, organization_id)
    REFERENCES contrato_versoes (id, contrato_id, organization_id) ON DELETE CASCADE
);

-- Uma pessoa aceita uma versão uma vez. Clique duplo e reenvio de formulário
-- não viram duas evidências do mesmo ato.
CREATE UNIQUE INDEX idx_aceites_versao_usuario
  ON aceites (versao_id, user_id)
  WHERE user_id IS NOT NULL;

-- Leitura natural: "os aceites desta versão, do mais recente para o mais
-- antigo" — e, na ordem exata da chave filha, o índice que o
-- `ON DELETE CASCADE` de `contrato_versoes` usa.
CREATE INDEX idx_aceites_cascata ON aceites (versao_id, contrato_id, organization_id);
CREATE INDEX idx_aceites_versao ON aceites (versao_id, aceito_em);
CREATE INDEX idx_aceites_contrato ON aceites (contrato_id);
CREATE INDEX idx_aceites_organizacao ON aceites (organization_id);
CREATE INDEX idx_aceites_usuario ON aceites (user_id);
CREATE INDEX idx_aceites_registrado_por ON aceites (registrado_por_user_id);

-- ===========================================================================
-- As garantias de escrita
-- ===========================================================================
-- Tudo daqui para baixo existe para sustentar quatro frases:
--
--   * nenhuma linha muda de empresa;
--   * versão congelada é imutável, e o documento aceito não se reescreve;
--   * aceite não muda, não se apaga e é de quem tem vínculo com a empresa;
--   * `contratos.status` não se afasta da evidência da versão atual — e
--     `ATIVO` exige aceite quando a versão o exige.
--
-- A lição de 012 e de 013 é que gatilho de UPDATE não basta: sobram `INSERT`,
-- `INSERT OR REPLACE`, `UPDATE OR REPLACE` e `DELETE`. E a lição medida em 013
-- continua valendo aqui: ação de chave estrangeira dispara gatilho da tabela
-- filha; o cascade apaga o pai antes do filho; e a resolução `REPLACE` não
-- dispara gatilho de DELETE da linha substituída, mas executa as ações de
-- chave estrangeira — o que a torna estritamente pior que `DELETE`.

-- ---------------------------------------------------------------------------
-- Nada atravessa a fronteira da empresa.
--
-- `organization_id` chega da sessão pelo porteiro; `proposta_id` chega de
-- formulário. É exatamente o par em que um id trocado na requisição ligaria a
-- proposta da empresa B a um contrato da empresa A. Nas versões e nos aceites
-- a FK composta já garante o vínculo, mas ela aceita a linha **mudar** de pai:
-- é o que os gatilhos de imutabilidade abaixo fecham.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_contratos_proposta_mesma_organizacao_insert
BEFORE INSERT ON contratos
FOR EACH ROW
WHEN NEW.proposta_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM propostas
     WHERE id = NEW.proposta_id AND organization_id = NEW.organization_id
  )
BEGIN
  SELECT RAISE(ABORT, 'contrato e proposta de origem precisam ser da mesma organizacao');
END;

CREATE TRIGGER trg_contratos_proposta_mesma_organizacao_update
BEFORE UPDATE OF proposta_id, organization_id ON contratos
FOR EACH ROW
WHEN NEW.proposta_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM propostas
     WHERE id = NEW.proposta_id AND organization_id = NEW.organization_id
  )
BEGIN
  SELECT RAISE(ABORT, 'contrato e proposta de origem precisam ser da mesma organizacao');
END;

-- Contrato não muda de empresa, e o gatilho de cima não cobre isto: o `WHEN`
-- dele começa em `NEW.proposta_id IS NOT NULL`, então o contrato sem proposta
-- de origem atravessaria a fronteira com um UPDATE.
CREATE TRIGGER trg_contratos_organizacao_imutavel
BEFORE UPDATE OF organization_id ON contratos
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'contrato nao muda de empresa');
END;

-- ---------------------------------------------------------------------------
-- Contrato que vigorou, ou que já tem aceite, não se apaga.
--
-- Os gatilhos de versão e de aceite condicionam o bloqueio à existência do
-- pai, para distinguir mutação cirúrgica de cascade deliberado — e a revisão
-- independente da 3.13 mostrou o furo que isso deixava: `DELETE FROM contratos`
-- é a raiz da cadeia, e uma instrução apagava versão congelada e aceite sem
-- erro nenhum. A exclusão lógica (`excluido_em`) é para rascunho descartado; o
-- que teve efeito jurídico fica.
--
-- A condição de existência da empresa preserva o cascade deliberado: apagar a
-- organização inteira (exclusão de dados a pedido do titular) continua levando
-- tudo junto.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_contratos_vigente_nao_apaga
BEFORE DELETE ON contratos
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM organizations WHERE id = OLD.organization_id)
  AND (
    OLD.status <> 'RASCUNHO'
    OR EXISTS (SELECT 1 FROM aceites WHERE contrato_id = OLD.id)
    OR EXISTS (SELECT 1 FROM contrato_versoes
                WHERE contrato_id = OLD.id AND congelada_em IS NOT NULL)
  )
BEGIN
  SELECT RAISE(
    ABORT,
    'contrato que foi apresentado, vigorou ou tem aceite nao se apaga: use excluido_em'
  );
END;

-- ---------------------------------------------------------------------------
-- Rescisão registrada não se reescreve, no mesmo espírito de "decisão tomada é
-- definitiva" de 013: mudar o motivo, ou recuar a data, apaga o que aconteceu.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_contratos_rescisao_definitiva
BEFORE UPDATE OF rescindido_em, rescisao_motivo ON contratos
FOR EACH ROW
WHEN OLD.rescindido_em IS NOT NULL
  AND (NEW.rescindido_em IS NOT OLD.rescindido_em
       OR NEW.rescisao_motivo IS NOT OLD.rescisao_motivo)
BEGIN
  SELECT RAISE(ABORT, 'rescisao registrada nao se reescreve');
END;

CREATE TRIGGER trg_contrato_versoes_vinculo_imutavel
BEFORE UPDATE OF contrato_id, organization_id ON contrato_versoes
FOR EACH ROW
WHEN NEW.contrato_id IS NOT OLD.contrato_id
  OR NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'versao de contrato nao muda de contrato nem de empresa');
END;

CREATE TRIGGER trg_aceites_vinculo_imutavel
BEFORE UPDATE OF contrato_id, organization_id, versao_id ON aceites
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'aceite nao muda de versao, de contrato nem de empresa');
END;

-- ---------------------------------------------------------------------------
-- A versão de proposta de origem está congelada e foi aceita (decisão 2).
--
-- A FK composta garante que ela é da mesma empresa; não garante que ela é um
-- documento apresentado e aprovado. Sem este gatilho, um contrato herdaria as
-- condições de um rascunho de proposta — que ainda muda — ou de uma proposta
-- recusada, e o contrato diria que a empresa contratou o que ela negou.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_contrato_versoes_proposta_aceita_insert
BEFORE INSERT ON contrato_versoes
FOR EACH ROW
WHEN NOT EXISTS (
  SELECT 1 FROM proposta_versoes
   WHERE id = NEW.proposta_versao_id
     AND congelada_em IS NOT NULL
     AND decisao = 'ACEITA'
)
BEGIN
  SELECT RAISE(
    ABORT,
    'versao de contrato nasce de versao de proposta congelada e aceita: contrato nao herda rascunho nem recusa'
  );
END;

CREATE TRIGGER trg_contrato_versoes_proposta_aceita_update
BEFORE UPDATE OF proposta_versao_id ON contrato_versoes
FOR EACH ROW
WHEN NOT EXISTS (
  SELECT 1 FROM proposta_versoes
   WHERE id = NEW.proposta_versao_id
     AND congelada_em IS NOT NULL
     AND decisao = 'ACEITA'
)
BEGIN
  SELECT RAISE(
    ABORT,
    'versao de contrato nasce de versao de proposta congelada e aceita: contrato nao herda rascunho nem recusa'
  );
END;

-- ---------------------------------------------------------------------------
-- `contratos.status` fica amarrado à evidência da versão atual (decisão 3).
--
-- O contrato nasce `RASCUNHO`, a data do estado anda para frente, e cada
-- destino exige o fato que o justifica:
--
--   RASCUNHO          — a versão atual não está congelada;
--   ENVIADO           — a versão atual foi enviada;
--   AGUARDANDO_ACEITE — a versão atual foi enviada, exige aceite e ainda não
--                       tem nenhum;
--   ATIVO             — a versão atual tem aceite registrado (ou dispensa
--                       aceite) **e** a vigência começou;
--   EXPIRADO          — o contrato já vigorou e tem fim de vigência;
--   RESCINDIDO        — a rescisão está registrada com motivo (o `CHECK` da
--                       tabela cobre isto; aqui fica a exigência de ter
--                       vigorado).
--
-- `ATIVO` é a linha que importa: é o estado que a fase 5 lê para cobrar e que
-- a tarefa 4.14 lê como "status contratual válido". Sem este gatilho, um
-- UPDATE de uma linha põe um contrato em vigor sem ninguém ter aceitado nada.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_contratos_nasce_rascunho
BEFORE INSERT ON contratos
FOR EACH ROW
WHEN NEW.status <> 'RASCUNHO'
BEGIN
  SELECT RAISE(
    ABORT,
    'contrato nasce RASCUNHO: envio, aceite, vigencia e rescisao acontecem sobre uma versao'
  );
END;

CREATE TRIGGER trg_contratos_status_exige_evidencia
BEFORE UPDATE OF status ON contratos
FOR EACH ROW
WHEN NEW.status IS NOT OLD.status
  AND (
    -- A data do estado anda para frente, mesma garantia de 012 e 013.
    NEW.status_em IS NULL
    OR NEW.status_em <= OLD.status_em
    OR (NEW.status = 'RASCUNHO' AND NOT EXISTS (
          SELECT 1 FROM contrato_versoes
           WHERE contrato_id = NEW.id AND atual = 1 AND congelada_em IS NULL))
    OR (NEW.status = 'ENVIADO' AND NOT EXISTS (
          SELECT 1 FROM contrato_versoes
           WHERE contrato_id = NEW.id AND atual = 1 AND enviada_em IS NOT NULL))
    OR (NEW.status = 'AGUARDANDO_ACEITE' AND NOT EXISTS (
          SELECT 1 FROM contrato_versoes v
           WHERE v.contrato_id = NEW.id AND v.atual = 1
             AND v.enviada_em IS NOT NULL AND v.exige_aceite = 1
             AND NOT EXISTS (SELECT 1 FROM aceites WHERE versao_id = v.id)))
    -- Vigor exige as duas coisas: a evidência do aceite e a data de início.
    OR (NEW.status = 'ATIVO' AND (
          NEW.vigencia_inicio_em IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM contrato_versoes v
             WHERE v.contrato_id = NEW.id AND v.atual = 1
               AND v.enviada_em IS NOT NULL
               AND (v.exige_aceite = 0
                    OR EXISTS (SELECT 1 FROM aceites WHERE versao_id = v.id)))))
    -- Os dois fins só acontecem com um começo: contrato que não vigorou é
    -- rascunho descartado ou proposta que não virou nada.
    OR (NEW.status IN ('EXPIRADO', 'RESCINDIDO') AND NEW.vigencia_inicio_em IS NULL)
    -- Fim é fim: contrato vencido ou rescindido não volta a vigorar. Quem
    -- quer contratar de novo assina outro contrato, ou renova por versão nova
    -- enquanto o atual ainda vale. Achado da revisão independente da 3.13: o
    -- gatilho validava só o destino, e `RESCINDIDO → ATIVO` passava — com
    -- `ATIVO` sendo justamente o que a fase 5 lê para cobrar.
    OR (OLD.status IN ('EXPIRADO', 'RESCINDIDO') AND NEW.status <> OLD.status)
  )
BEGIN
  SELECT RAISE(
    ABORT,
    'estado do contrato exige a evidencia que o justifica (ATIVO exige aceite e inicio de vigencia), e status_em posterior ao anterior'
  );
END;

-- ---------------------------------------------------------------------------
-- Versão congelada é imutável, documento inclusive.
--
-- É o que cumpre "guardar cópia imutável do documento aceito" (seção 5.4) e o
-- que torna o aceite verificável: o `sha256` gravado no aceite continua
-- batendo com o da versão porque nenhum dos dois pode mudar.
--
-- O que continua mutável depois do congelamento é só o ciclo: `atual`, o
-- envio, `atualizado_em` e o elo de trilha enquanto nulo. Travam: as
-- condições, o tipo, o resumo da alteração, a exigência de aceite, o
-- documento, o número, o contrato, a empresa, `criado_em` e o **nome** de quem
-- enviou. `congelada_em` não se altera nem se desfaz: descongelar seria
-- reabrir para edição o instrumento que foi apresentado.
--
-- Os ids de usuário ficam de fora da lista, e não por esquecimento: são
-- `ON DELETE SET NULL`, a ação dispara este gatilho, e congelá-los barraria a
-- exclusão de qualquer usuário que já enviou contrato. Quem guarda a autoria
-- contra o tempo é o nome ao lado, que está congelado.
--
-- `IS NOT` é a comparação que trata NULL como valor: `NEW.x <> OLD.x` seria
-- nulo (e o WHEN falso) sempre que um dos lados fosse nulo, que é justamente o
-- caso de apagar uma condição preenchida.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_contrato_versoes_congelada_imutavel
BEFORE UPDATE ON contrato_versoes
FOR EACH ROW
WHEN OLD.congelada_em IS NOT NULL
  AND (
    NEW.congelada_em IS NOT OLD.congelada_em
    OR NEW.organization_id IS NOT OLD.organization_id
    OR NEW.contrato_id IS NOT OLD.contrato_id
    OR NEW.numero IS NOT OLD.numero
    OR NEW.tipo IS NOT OLD.tipo
    OR NEW.proposta_versao_id IS NOT OLD.proposta_versao_id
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
    OR NEW.alteracao_resumo IS NOT OLD.alteracao_resumo
    OR NEW.exige_aceite IS NOT OLD.exige_aceite
    OR NEW.documento_storage_chave IS NOT OLD.documento_storage_chave
    OR NEW.documento_storage_adaptador IS NOT OLD.documento_storage_adaptador
    OR NEW.documento_sha256 IS NOT OLD.documento_sha256
    OR NEW.documento_tipo_mime IS NOT OLD.documento_tipo_mime
    OR NEW.documento_gerado_em IS NOT OLD.documento_gerado_em
    OR (OLD.enviada_em IS NOT NULL AND NEW.enviada_em IS NOT OLD.enviada_em)
    OR (OLD.enviada_em IS NOT NULL AND NEW.enviada_por_nome IS NOT OLD.enviada_por_nome)
    -- O id de quem enviou pode ser **zerado** pelo `ON DELETE SET NULL`, mas
    -- não repontado para outra pessoa: o registro ficaria contradizendo o nome
    -- congelado ao lado. Mesmo desenho de `trg_aceites_imutavel` (achado da
    -- revisão independente da 3.13).
    OR (OLD.enviada_por_user_id IS NOT NULL AND NEW.enviada_por_user_id IS NOT NULL
        AND NEW.enviada_por_user_id IS NOT OLD.enviada_por_user_id)
    OR (OLD.enviada_por_user_id IS NULL AND NEW.enviada_por_user_id IS NOT NULL
        AND OLD.enviada_em IS NOT NULL)
    OR (OLD.auditoria_id IS NOT NULL AND NEW.auditoria_id IS NOT OLD.auditoria_id)
  )
BEGIN
  SELECT RAISE(
    ABORT,
    'versao de contrato congelada e imutavel: condicoes, documento, numero, tipo e autoria nao se reescrevem. Crie o aditivo'
  );
END;

-- Versão nasce aberta: congelamento é ato de UPDATE, com a versão já montada, e
-- é nesse UPDATE que o documento gerado entra — o `CHECK` da tabela exige que
-- ele entre junto.
CREATE TRIGGER trg_contrato_versoes_nasce_aberta
BEFORE INSERT ON contrato_versoes
FOR EACH ROW
WHEN NEW.congelada_em IS NOT NULL
BEGIN
  SELECT RAISE(
    ABORT,
    'versao de contrato nasce aberta: congele por UPDATE, depois de montada'
  );
END;

-- ---------------------------------------------------------------------------
-- Versão com aceite, e versão congelada, não se apagam enquanto o contrato
-- existir.
--
-- A segunda condição é o que separa a mutação cirúrgica do cascade deliberado:
-- sob cascade a linha de `contratos` já foi apagada quando este gatilho
-- dispara. Apagar o contrato ou a empresa inteira é ato deliberado e leva tudo
-- junto; o caminho normal continua sendo a exclusão lógica por
-- `contratos.excluido_em`.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_contrato_versoes_congelada_nao_apaga
BEFORE DELETE ON contrato_versoes
FOR EACH ROW
WHEN OLD.congelada_em IS NOT NULL
  AND EXISTS (SELECT 1 FROM contratos WHERE id = OLD.contrato_id)
BEGIN
  SELECT RAISE(
    ABORT,
    'versao de contrato congelada nao se apaga: ela e o instrumento que foi apresentado'
  );
END;

-- ---------------------------------------------------------------------------
-- O aceite é da versão apresentada, de quem tem vínculo com a empresa, e sobre
-- o documento que está gravado.
--
-- Três exigências num gatilho só porque as três são a mesma frase: a evidência
-- tem de corresponder ao que aconteceu.
--
--   * versão congelada e enviada — ninguém aceita rascunho, nem documento que
--     não lhe foi apresentado;
--   * `documento_sha256` igual ao da versão — o que foi aceito é o que está
--     guardado, e a conferência futura é uma comparação;
--   * vínculo ativo com a empresa do contrato (seção 5.4: "usuário
--     autorizado"). Qual perfil pode aceitar é regra da tarefa 4.10, com
--     permissão; o que o banco garante é o mínimo que nenhuma tela pode
--     afrouxar: quem aceita pertence à empresa que está contratando. Usuário
--     da Flex (vínculo com `organization_id` nulo) **não** aceita contrato em
--     nome do cliente.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_aceites_versao_apresentada
BEFORE INSERT ON aceites
FOR EACH ROW
WHEN NOT EXISTS (
  SELECT 1 FROM contrato_versoes
   WHERE id = NEW.versao_id
     AND congelada_em IS NOT NULL
     AND enviada_em IS NOT NULL
     AND documento_sha256 = NEW.documento_sha256
     -- A versão aceita é a que está valendo: aceitar uma rodada já superada
     -- produz evidência de um documento que ninguém está mais oferecendo.
     AND atual = 1
     -- E ninguém aceita depois de... antes. Data de aceite anterior ao envio é
     -- evidência que contradiz o próprio envio (achado da revisão da 3.13).
     AND enviada_em <= NEW.aceito_em
)
BEGIN
  SELECT RAISE(
    ABORT,
    'aceite exige a versao atual, congelada, enviada antes do aceite, e o sha256 do documento gravado nela'
  );
END;

-- O contrato logicamente excluído não recebe aceite: ele está fora da fila do
-- Painel, e evidência de aceite num contrato invisível é o pior dos dois
-- mundos (achado da revisão da 3.13; o `CHECK` de estado fecha o outro lado).
CREATE TRIGGER trg_aceites_contrato_vivo
BEFORE INSERT ON aceites
FOR EACH ROW
WHEN NOT EXISTS (
  SELECT 1 FROM contratos WHERE id = NEW.contrato_id AND excluido_em IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'contrato excluido nao recebe aceite');
END;

CREATE TRIGGER trg_aceites_usuario_da_empresa
BEFORE INSERT ON aceites
FOR EACH ROW
WHEN NEW.user_id IS NULL
  OR NOT EXISTS (
    SELECT 1 FROM memberships
     WHERE user_id = NEW.user_id
       AND organization_id = NEW.organization_id
       AND revogado_em IS NULL
  )
  -- O nome e o e-mail gravados são a cópia da identidade de quem aceitou, não
  -- texto livre: sem esta conferência, a evidência apontava para uma pessoa
  -- real com o nome e o e-mail de outra (achado da revisão da 3.13). A cópia
  -- existe para sobreviver à exclusão do usuário, e é por isso que ela tem de
  -- nascer igual ao original.
  OR NOT EXISTS (
    SELECT 1 FROM users
     WHERE id = NEW.user_id
       AND email = NEW.usuario_email
       AND nome = NEW.usuario_nome
  )
BEGIN
  SELECT RAISE(
    ABORT,
    'aceite exige usuario com vinculo ativo na empresa, e nome e e-mail iguais aos dele'
  );
END;

-- Quem registra aceite pelo Painel é da equipe da Flex, e o nome gravado é o
-- dele. Vínculo interno é o que tem `organization_id` nulo (001_base.sql).
CREATE TRIGGER trg_aceites_registrado_por_equipe
BEFORE INSERT ON aceites
FOR EACH ROW
WHEN NEW.registrado_por_user_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM users u
      JOIN memberships m ON m.user_id = u.id
     WHERE u.id = NEW.registrado_por_user_id
       AND u.escopo = 'FLEX'
       AND m.organization_id IS NULL
       AND m.revogado_em IS NULL
       AND u.nome = NEW.registrado_por_nome
  )
BEGIN
  SELECT RAISE(
    ABORT,
    'quem registra aceite pelo Painel e usuario da Flex, com o nome igual ao dele'
  );
END;

-- ---------------------------------------------------------------------------
-- Aceite é só-escrita (decisão 4).
--
-- Nenhum UPDATE, exceto o preenchimento do comprovante e do elo de trilha
-- enquanto estiverem nulos — os dois são gerados logo depois da evidência, no
-- mesmo fluxo, e nunca substituídos. E nenhum DELETE enquanto a versão
-- existir: sob cascade (contrato apagado, empresa apagada) a linha-mãe já não
-- está lá, e o aceite vai junto com o resto.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_aceites_imutavel
BEFORE UPDATE ON aceites
FOR EACH ROW
WHEN NEW.id IS NOT OLD.id
  -- O id de quem aceitou pode ser **zerado** — é o `ON DELETE SET NULL` da
  -- saída da pessoa, e ação de chave estrangeira dispara este gatilho (lição
  -- medida em 013): congelar a coluna barraria a exclusão de qualquer usuário
  -- que já aceitou contrato. O que não pode é apontar para **outra** pessoa,
  -- que seria trocar o autor da evidência. Quem guarda a identidade contra o
  -- tempo são o nome e o e-mail ao lado, que estão congelados.
  OR (OLD.user_id IS NOT NULL AND NEW.user_id IS NOT NULL
      AND NEW.user_id IS NOT OLD.user_id)
  OR (OLD.user_id IS NULL AND NEW.user_id IS NOT NULL)
  OR NEW.usuario_nome IS NOT OLD.usuario_nome
  OR NEW.usuario_email IS NOT OLD.usuario_email
  -- Mesmo desenho para quem lançou o aceite pelo Painel: o id pode ser zerado
  -- pela saída da pessoa, o nome não muda, e o id não reponta.
  OR NEW.registrado_por_nome IS NOT OLD.registrado_por_nome
  OR (OLD.registrado_por_user_id IS NOT NULL AND NEW.registrado_por_user_id IS NOT NULL
      AND NEW.registrado_por_user_id IS NOT OLD.registrado_por_user_id)
  OR (OLD.registrado_por_user_id IS NULL AND NEW.registrado_por_user_id IS NOT NULL)
  OR NEW.aceito_em IS NOT OLD.aceito_em
  OR NEW.declaracao IS NOT OLD.declaracao
  OR NEW.origem IS NOT OLD.origem
  OR NEW.ip IS NOT OLD.ip
  OR NEW.user_agent IS NOT OLD.user_agent
  OR NEW.documento_sha256 IS NOT OLD.documento_sha256
  OR NEW.criado_em IS NOT OLD.criado_em
  OR (OLD.comprovante_storage_chave IS NOT NULL
      AND (NEW.comprovante_storage_chave IS NOT OLD.comprovante_storage_chave
           OR NEW.comprovante_storage_adaptador IS NOT OLD.comprovante_storage_adaptador
           OR NEW.comprovante_sha256 IS NOT OLD.comprovante_sha256
           OR NEW.comprovante_tipo_mime IS NOT OLD.comprovante_tipo_mime
           OR NEW.comprovante_gerado_em IS NOT OLD.comprovante_gerado_em))
  OR (OLD.auditoria_id IS NOT NULL AND NEW.auditoria_id IS NOT OLD.auditoria_id)
BEGIN
  SELECT RAISE(
    ABORT,
    'aceite e evidencia: nao se reescreve. So o comprovante e o elo de trilha podem ser preenchidos uma vez'
  );
END;

CREATE TRIGGER trg_aceites_nao_apaga
BEFORE DELETE ON aceites
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM contrato_versoes WHERE id = OLD.versao_id)
BEGIN
  SELECT RAISE(ABORT, 'aceite nao se apaga: ele e a evidencia do que foi aceito');
END;

-- ---------------------------------------------------------------------------
-- Nada se substitui: `INSERT OR REPLACE` e `UPDATE OR REPLACE` fechados nas
-- três tabelas, em todas as chaves únicas.
--
-- Foi o furo mais grave de 013, e aqui seria pior: a colisão em `codigo`, em
-- `(contrato_id, numero)`, no índice parcial de `atual = 1` ou no de
-- `(versao_id, user_id)` apagaria a linha conflitante sem passar por gatilho de
-- DELETE — levando por cascade os aceites da versão em vigor. Versão nova é
-- número novo e linha nova; correção de linha existente é UPDATE, que passa
-- pelos gatilhos.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_contratos_nao_substitui_insert
BEFORE INSERT ON contratos
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM contratos WHERE id = NEW.id OR codigo = NEW.codigo)
BEGIN
  SELECT RAISE(
    ABORT,
    'ja existe contrato com este id ou com este codigo: contrato nao se substitui, e codigo nao se repete'
  );
END;

CREATE TRIGGER trg_contratos_nao_substitui_update
BEFORE UPDATE ON contratos
FOR EACH ROW
WHEN EXISTS (
  SELECT 1 FROM contratos
   WHERE id <> OLD.id AND (id = NEW.id OR codigo = NEW.codigo)
)
BEGIN
  SELECT RAISE(
    ABORT,
    'o destino deste UPDATE colide com outro contrato: contrato nao se substitui'
  );
END;

CREATE TRIGGER trg_contrato_versoes_nao_substitui_insert
BEFORE INSERT ON contrato_versoes
FOR EACH ROW
WHEN EXISTS (
  SELECT 1 FROM contrato_versoes
   WHERE id = NEW.id
      OR (contrato_id = NEW.contrato_id AND numero = NEW.numero)
      OR (NEW.atual = 1 AND contrato_id = NEW.contrato_id AND atual = 1)
)
BEGIN
  SELECT RAISE(
    ABORT,
    'ja existe versao com este id, com este numero no contrato, ou outra versao atual: versao de contrato nao se substitui'
  );
END;

CREATE TRIGGER trg_contrato_versoes_nao_substitui_update
BEFORE UPDATE ON contrato_versoes
FOR EACH ROW
WHEN EXISTS (
  SELECT 1 FROM contrato_versoes
   WHERE id <> OLD.id
     AND (id = NEW.id
          OR (contrato_id = NEW.contrato_id AND numero = NEW.numero)
          OR (NEW.atual = 1 AND contrato_id = NEW.contrato_id AND atual = 1))
)
BEGIN
  SELECT RAISE(
    ABORT,
    'o destino deste UPDATE colide com outra versao: versao de contrato nao se substitui'
  );
END;

CREATE TRIGGER trg_aceites_nao_substitui_insert
BEFORE INSERT ON aceites
FOR EACH ROW
WHEN EXISTS (
  SELECT 1 FROM aceites
   WHERE id = NEW.id
      OR (NEW.user_id IS NOT NULL AND versao_id = NEW.versao_id AND user_id = NEW.user_id)
)
BEGIN
  SELECT RAISE(
    ABORT,
    'ja existe aceite com este id, ou desta pessoa nesta versao: aceite nao se substitui'
  );
END;

CREATE TRIGGER trg_aceites_nao_substitui_update
BEFORE UPDATE ON aceites
FOR EACH ROW
WHEN EXISTS (
  SELECT 1 FROM aceites
   WHERE id <> OLD.id
     AND (id = NEW.id
          OR (NEW.user_id IS NOT NULL AND versao_id = NEW.versao_id AND user_id = NEW.user_id))
)
BEGIN
  SELECT RAISE(
    ABORT,
    'o destino deste UPDATE colide com outro aceite: aceite nao se substitui'
  );
END;
