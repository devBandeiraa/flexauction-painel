-- 008_documentos.sql — documentos do cadastro: catálogo configurável, dossiê,
-- versões e registro de acesso.
-- Seções 4.4 (upload e análise documental), 5.2 (documentos na Central),
-- 7 (estados do documento), 8 (armazenamento privado, link assinado, antivírus,
-- registro de download) e 10 (Document/Attachment).
--
-- Convenções herdadas de 001_base.sql: id TEXT opaco gerado na aplicação, data
-- e hora em TEXT ISO-8601 UTC, `organization_id` em toda tabela com dado de
-- cliente, exclusão lógica por `excluido_em`.
--
-- ---------------------------------------------------------------------------
-- As quatro decisões de modelagem que importam aqui
-- ---------------------------------------------------------------------------
-- 1. `tipos_documento` NÃO tem tenant. A lista de documentos exigidos é
--    configurada pela equipe Flex no Painel (seção 4.4) e vale para todos os
--    interessados. Se cada empresa tivesse a própria lista, a equipe perderia
--    o que a seção pede: uma exigência única, ajustável em um lugar.
--
-- 2. O estado do documento (seção 7: pendente, aprovado, recusado, reenviar)
--    mora na VERSÃO, não no dossiê. É a versão que é analisada, e a decisão
--    sobre ela é histórico imutável. O estado "agora" é o da versão atual, e
--    `lib/dominio/documentos.ts` o deriva — mesma lição de D-006: duas colunas
--    de estado sincronizadas à mão divergem em silêncio.
--
-- 3. Não existe `documentos.versao_atual_id`. A versão atual é marcada na
--    própria versão (`atual = 1`), com índice único parcial por dossiê. Isso
--    evita a chave estrangeira circular entre as duas tabelas e transforma
--    "exatamente uma versão atual" em garantia do banco, não em disciplina de
--    código.
--
-- 4. Nada aqui guarda URL. `storage_chave` é chave de objeto em armazenamento
--    privado, e dois CHECK barram o que parece endereço (`://`) e travessia de
--    caminho (`..`). O acesso é sempre por link assinado de curta validade
--    emitido no servidor (seção 8: "não disponibilizar documentos por URL
--    pública").

-- ---------------------------------------------------------------------------
-- tipos_documento — o que a Flex exige, configurável pelo Painel (seção 4.4).
--
-- `chave` é o identificador estável usado em código e em
-- `lead_pendencias.referencia`; `nome` é o rótulo que o interessado lê e a
-- equipe pode reescrever. Tipo que saiu de uso é desativado (`ativo = 0`), não
-- apagado: documento já enviado precisa continuar sabendo a que exigência
-- respondeu.
-- ---------------------------------------------------------------------------
CREATE TABLE tipos_documento (
  id              TEXT PRIMARY KEY,
  chave           TEXT NOT NULL UNIQUE,
  nome            TEXT NOT NULL,
  descricao       TEXT,

  -- Obrigatório para todos, condicional (depende do caso) ou opcional. Qual
  -- documento cai em qual faixa é decisão da Flex: a coluna é editável no
  -- Painel e o conteúdo inicial abaixo segue a literalidade da seção 4.4.
  obrigatoriedade TEXT NOT NULL DEFAULT 'CONDICIONAL'
                  CHECK (obrigatoriedade IN ('OBRIGATORIO', 'CONDICIONAL', 'OPCIONAL')),
  -- Quando o condicional é exigido, escrito para o interessado. Condicional
  -- sem dizer quando se aplica é exigência que ninguém sabe cumprir.
  condicao        TEXT,

  -- Documento da empresa ou da pessoa que a representa (seção 4.4 separa os
  -- dois grupos).
  escopo          TEXT NOT NULL DEFAULT 'EMPRESA'
                  CHECK (escopo IN ('EMPRESA', 'REPRESENTANTE')),

  -- Formatos aceitos, em JSON de tipos MIME, e teto de tamanho em bytes
  -- (seção 4.4: "limitar formatos" e "tamanho máximo configurável"). NULL no
  -- tamanho significa "usa o teto global da aplicação".
  formatos_mime   TEXT NOT NULL DEFAULT '["application/pdf","image/jpeg","image/png"]',
  tamanho_maximo_bytes INTEGER,

  -- Documento societário, financeiro ou pessoal: abrir exige
  -- `documento.sensivel.ler` (seção 6.6).
  sensivel        INTEGER NOT NULL DEFAULT 0 CHECK (sensivel IN (0, 1)),
  -- Alguns tipos admitem mais de um dossiê por empresa (procuração de dois
  -- representantes, "outros documentos"); a maioria é um só.
  multiplos       INTEGER NOT NULL DEFAULT 0 CHECK (multiplos IN (0, 1)),

  ordem           INTEGER NOT NULL DEFAULT 0,
  ativo           INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  atualizado_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,

  CHECK (tamanho_maximo_bytes IS NULL OR tamanho_maximo_bytes > 0),
  CHECK (obrigatoriedade <> 'CONDICIONAL' OR condicao IS NOT NULL),
  CHECK (length(trim(nome)) > 0),
  CHECK (chave = upper(chave))
);

CREATE INDEX idx_tipos_documento_ativo ON tipos_documento (ativo, ordem);

-- Conteúdo inicial: os seis itens da seção 4.4, com a obrigatoriedade lida da
-- própria redação da especificação — "cartão CNPJ" e "contrato social" vêm sem
-- ressalva, os três seguintes trazem "quando necessário" ou "quando aplicável",
-- e o último é pedido caso a caso. A equipe ajusta pelo Painel (tarefa 3.7);
-- o que não pode é a plataforma nascer sem exigência nenhuma e deixar o
-- interessado adivinhar o que enviar.
INSERT INTO tipos_documento
  (id, chave, nome, descricao, obrigatoriedade, condicao, escopo, sensivel, multiplos, ordem, criado_em, atualizado_em)
VALUES
  ('tpd_cartao_cnpj', 'CARTAO_CNPJ',
   'Cartão CNPJ ou comprovante de inscrição e situação cadastral',
   'Comprovante emitido pela Receita Federal com a inscrição e a situação cadastral da empresa.',
   'OBRIGATORIO', NULL, 'EMPRESA', 0, 0, 10,
   '2026-11-25T00:00:00.000Z', '2026-11-25T00:00:00.000Z'),

  ('tpd_contrato_social', 'CONTRATO_SOCIAL',
   'Contrato social ou última alteração consolidada',
   'Ato constitutivo vigente da empresa. Serve para conferir razão social, sócios e poderes.',
   'OBRIGATORIO', NULL, 'EMPRESA', 1, 0, 20,
   '2026-11-25T00:00:00.000Z', '2026-11-25T00:00:00.000Z'),

  ('tpd_doc_representante', 'DOCUMENTO_REPRESENTANTE',
   'Documento de identificação do representante',
   'Documento oficial com foto do representante legal.',
   'CONDICIONAL', 'Somente quando necessário à formalização do contrato.',
   'REPRESENTANTE', 1, 0, 30,
   '2026-11-25T00:00:00.000Z', '2026-11-25T00:00:00.000Z'),

  ('tpd_comprovante_endereco', 'COMPROVANTE_ENDERECO',
   'Comprovante de endereço empresarial',
   'Conta de consumo ou documento equivalente no endereço declarado.',
   'CONDICIONAL', 'Quando necessário para confirmar o endereço informado no cadastro.',
   'EMPRESA', 0, 0, 40,
   '2026-11-25T00:00:00.000Z', '2026-11-25T00:00:00.000Z'),

  ('tpd_procuracao', 'PROCURACAO',
   'Procuração ou documento que comprove poderes de representação',
   'Necessário quando quem assina não tem poderes no contrato social.',
   'CONDICIONAL', 'Quando quem assina não consta como representante no contrato social.',
   'REPRESENTANTE', 1, 1, 50,
   '2026-11-25T00:00:00.000Z', '2026-11-25T00:00:00.000Z'),

  ('tpd_outros', 'OUTROS',
   'Outros documentos solicitados pela equipe Flex',
   'Documento pedido pela equipe durante a análise.',
   'OPCIONAL', NULL, 'EMPRESA', 0, 1, 90,
   '2026-11-25T00:00:00.000Z', '2026-11-25T00:00:00.000Z');

-- ---------------------------------------------------------------------------
-- documentos — o dossiê: um tipo de documento de uma empresa, com as versões
-- que já foram enviadas para ele (seção 4.4, "histórico de versões").
--
-- O dossiê existe a partir do primeiro envio, ou quando a equipe pede um
-- documento específico. Exigência sem envio não é linha aqui: ela é a ausência
-- de linha diante de `tipos_documento`, e é assim que a tela monta "pendente de
-- envio" sem inventar registro.
-- ---------------------------------------------------------------------------
CREATE TABLE documentos (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  -- Nulo quando o documento pertence à empresa já cliente e não a um cadastro
  -- em análise (fase 4). ON DELETE SET NULL: o documento sobrevive ao
  -- arquivamento do lead.
  lead_id         TEXT REFERENCES leads (id) ON DELETE SET NULL,
  -- RESTRICT de propósito: tipo em uso não desaparece do catálogo. Para tirar
  -- de circulação, `ativo = 0`.
  tipo_documento_id TEXT NOT NULL REFERENCES tipos_documento (id) ON DELETE RESTRICT,

  -- Rótulo livre, usado quando o tipo admite vários dossiês ("Procuração —
  -- Maria", "Outros — ata de assembleia").
  titulo          TEXT,

  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  excluido_em     TEXT
);

-- Um dossiê por empresa, tipo e título. Sem este índice, dois envios paralelos
-- criariam dois dossiês do mesmo documento e a análise não saberia qual vale.
-- O título entra na chave porque é ele que distingue os dossiês dos tipos que
-- admitem vários ("Procuração — Maria" e "Procuração — João"); tipo sem título
-- colapsa em um só. Que um tipo aceite vários é conferido na aplicação, que é
-- quem conhece o catálogo.
CREATE UNIQUE INDEX idx_documentos_unico
  ON documentos (organization_id, tipo_documento_id, coalesce(titulo, ''))
  WHERE excluido_em IS NULL;

CREATE INDEX idx_documentos_org ON documentos (organization_id, tipo_documento_id)
  WHERE excluido_em IS NULL;
CREATE INDEX idx_documentos_lead ON documentos (lead_id) WHERE excluido_em IS NULL;
CREATE INDEX idx_documentos_tipo ON documentos (tipo_documento_id);

-- ---------------------------------------------------------------------------
-- documento_versoes — cada arquivo enviado e a decisão tomada sobre ele.
--
-- Metadados exigidos pela seção 4.4: nome, tipo, tamanho, data de envio,
-- usuário remetente, status e motivo da recusa. O status da seção 7 vem de
-- `decisao`: NULL é "pendente", e as outras três são as decisões possíveis.
--
-- Versão é imutável depois de decidida: substituir documento recusado cria
-- versão nova (`numero` + 1) e rebaixa a anterior (`atual = 0`). O arquivo
-- antigo continua no armazenamento e na trilha — "manter histórico e
-- justificativa" (seção 7).
-- ---------------------------------------------------------------------------
CREATE TABLE documento_versoes (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  documento_id    TEXT NOT NULL REFERENCES documentos (id) ON DELETE CASCADE,
  numero          INTEGER NOT NULL CHECK (numero > 0),
  atual           INTEGER NOT NULL DEFAULT 1 CHECK (atual IN (0, 1)),

  -- O arquivo
  nome_original   TEXT NOT NULL,
  tipo_mime       TEXT NOT NULL,
  tamanho_bytes   INTEGER NOT NULL CHECK (tamanho_bytes > 0),
  -- Impressão digital do conteúdo: detecta reenvio do mesmo arquivo e prova
  -- que a cópia baixada é a que foi analisada.
  sha256          TEXT NOT NULL CHECK (length(sha256) = 64),
  -- Chave do objeto no armazenamento privado e qual adaptador a escreveu. Ver
  -- a decisão 4 no topo: não é URL, e os CHECK barram o que parece endereço ou
  -- travessia de caminho.
  storage_chave   TEXT NOT NULL,
  storage_adaptador TEXT NOT NULL,

  -- Varredura antivírus (seção 4.4). `NAO_VERIFICADO` é o estado honesto de
  -- quando não há fornecedor configurado: fingir `LIMPO` sem varrer seria
  -- dizer à equipe que o arquivo foi checado.
  antivirus_status TEXT NOT NULL DEFAULT 'PENDENTE'
                   CHECK (antivirus_status IN
                     ('PENDENTE', 'LIMPO', 'INFECTADO', 'ERRO', 'NAO_VERIFICADO')),
  antivirus_verificado_em TEXT,
  antivirus_detalhe TEXT,

  -- Quem enviou (seção 4.4, "usuário remetente"). O e-mail fica solto porque a
  -- trilha precisa continuar identificando o remetente depois da saída da
  -- pessoa.
  enviado_em      TEXT NOT NULL,
  enviado_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  enviado_por_email TEXT NOT NULL,
  enviado_por_area TEXT NOT NULL DEFAULT 'CENTRAL'
                   CHECK (enviado_por_area IN ('CENTRAL', 'PAINEL')),

  -- A análise documental (seções 4.4 e 7). Preenchida pela fase 3, tarefa 3.6.
  decisao         TEXT CHECK (decisao IS NULL OR decisao IN
                    ('APROVADO', 'RECUSADO', 'REENVIAR')),
  decidido_em     TEXT,
  decidido_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  -- O que o interessado lê quando o documento é recusado.
  motivo          TEXT,
  -- Observação que não sai do Painel.
  nota_interna    TEXT,

  -- Decisão e data andam juntas: uma sem a outra é registro pela metade.
  CHECK ((decisao IS NULL) = (decidido_em IS NULL)),
  -- Recusa sem motivo não é recusa: o interessado precisa saber o que corrigir
  -- (seção 4.4 pede "motivo da recusa" e a seção 7, "justificativa").
  CHECK (decisao IS NULL OR decisao = 'APROVADO' OR (motivo IS NOT NULL AND length(trim(motivo)) > 0)),
  CHECK (motivo IS NULL OR decisao IS NOT NULL),
  CHECK (antivirus_status = 'PENDENTE' OR antivirus_verificado_em IS NOT NULL),
  -- Armazenamento privado: chave de objeto, nunca endereço, nunca travessia.
  CHECK (storage_chave NOT LIKE '%://%'),
  CHECK (storage_chave NOT LIKE '%..%'),
  CHECK (length(trim(storage_chave)) > 0)
);

-- Exatamente uma versão atual por dossiê (decisão 3 no topo).
CREATE UNIQUE INDEX idx_documento_versoes_atual
  ON documento_versoes (documento_id) WHERE atual = 1;
CREATE UNIQUE INDEX idx_documento_versoes_numero
  ON documento_versoes (documento_id, numero);
CREATE UNIQUE INDEX idx_documento_versoes_chave
  ON documento_versoes (storage_chave);
-- Fila de análise do Painel: "o que está pendente, mais antigo primeiro".
CREATE INDEX idx_documento_versoes_fila
  ON documento_versoes (decisao, enviado_em) WHERE atual = 1;
-- Estado dos documentos de uma empresa, para a Central e para a ficha.
CREATE INDEX idx_documento_versoes_org
  ON documento_versoes (organization_id, atual);
CREATE INDEX idx_documento_versoes_doc
  ON documento_versoes (documento_id, numero);

-- ---------------------------------------------------------------------------
-- documento_acessos — quem viu, quem baixou e para quem foi emitido link
-- (seções 4.4, "registro de download/visualização", e 8).
--
-- Tabela própria, e não só linhas em `audit_log`, por dois motivos: a tela do
-- documento precisa listar os acessos daquele documento sem varrer a trilha
-- inteira, e o registro guarda coisa que não é alteração de campo — emissão de
-- link, expiração do link e recusa de acesso. A política de o que também vai
-- para `audit_log` é da tarefa 2.12.
--
-- `organization_id` é o tenant do DOCUMENTO, não o de quem acessou — mesma
-- convenção de `audit_log`. Pessoa da Flex abrindo documento de um interessado
-- gera linha no tenant do interessado, que é onde a pergunta "quem viu meu
-- documento" é feita.
-- ---------------------------------------------------------------------------
CREATE TABLE documento_acessos (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  documento_id    TEXT NOT NULL REFERENCES documentos (id) ON DELETE CASCADE,
  -- Nulo quando o acesso não é de uma versão específica (listagem recusada).
  versao_id       TEXT REFERENCES documento_versoes (id) ON DELETE SET NULL,

  acao            TEXT NOT NULL CHECK (acao IN
                    ('LINK_EMITIDO', 'VISUALIZACAO', 'DOWNLOAD', 'ACESSO_RECUSADO')),

  user_id         TEXT REFERENCES users (id) ON DELETE SET NULL,
  user_email      TEXT,
  -- Da Central (a própria empresa) ou do Painel (equipe Flex).
  area            TEXT NOT NULL CHECK (area IN ('CENTRAL', 'PAINEL', 'SISTEMA')),
  origem_ip       TEXT,
  origem_user_agent TEXT,

  -- Por que o acesso foi recusado (link expirado, outra organização, sem
  -- permissão). Preenchido só em `ACESSO_RECUSADO`.
  motivo          TEXT,
  -- Validade do link assinado emitido, para saber depois se um acesso chegou
  -- dentro da janela.
  link_expira_em  TEXT,

  ocorrido_em     TEXT NOT NULL,

  CHECK (acao <> 'ACESSO_RECUSADO' OR motivo IS NOT NULL),
  CHECK (acao <> 'LINK_EMITIDO' OR link_expira_em IS NOT NULL)
);

CREATE INDEX idx_documento_acessos_doc ON documento_acessos (documento_id, ocorrido_em);
CREATE INDEX idx_documento_acessos_org ON documento_acessos (organization_id, ocorrido_em);
CREATE INDEX idx_documento_acessos_user ON documento_acessos (user_id, ocorrido_em);
CREATE INDEX idx_documento_acessos_acao ON documento_acessos (acao, ocorrido_em);
