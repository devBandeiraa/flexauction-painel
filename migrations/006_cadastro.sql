-- 006_cadastro.sql — cadastro público: lead, contatos, questionário, rascunho,
-- pendências de complementação e evidência de consentimento.
-- Seções 4.2 a 4.6 (cadastro), 7 (estados do lead), 8 (LGPD) e 10
-- (Lead/Qualification, Person/Contact).
--
-- Vale aqui tudo o que 001_base.sql fixou como convenção: id TEXT opaco gerado
-- na aplicação, data e hora em TEXT ISO-8601 UTC, `organization_id` em toda
-- tabela com dado de cliente e exclusão lógica por `excluido_em`.
--
-- ---------------------------------------------------------------------------
-- De quem é o cadastro (decisão D-047)
-- ---------------------------------------------------------------------------
-- O primeiro passo do cadastro público cria, numa só transação: o usuário
-- representante (escopo CLIENTE), a `organizations` em PROSPECT, o vínculo
-- CLIENTE_ADMIN e o `leads` em RASCUNHO. Por isso razão social e CNPJ são
-- pedidos nesse primeiro passo: a organização é o tenant de tudo o que vem
-- depois, e `criarSessao` recusa sessão de cliente sem organização.
--
-- PROSPECT é exatamente o estado de "quem só se cadastrou": não é cliente
-- ativo e não tem acesso ao produto. Cadastro não é contratação (seção 7):
-- nada nesta migração concede acesso ao sistema de leilões.
--
-- O lead guarda **valor validado**. O que foi digitado e ainda não passou pela
-- validação do servidor fica em `cadastro_rascunhos`, separado de propósito
-- (ver o comentário da tabela).

-- ---------------------------------------------------------------------------
-- leads — o cadastro da empresa interessada (seções 4.3 e 4.6).
--
-- `status` é a ÚNICA coluna canônica de estado (D-006): etapa do funil
-- (seção 6.2) e rótulo público (seção 4.6) são derivados em
-- lib/dominio/lead-status.ts, nunca gravados em paralelo. A lista do CHECK
-- precisa bater com `STATUS_LEAD` do módulo; o teste de schema compara as duas.
-- ---------------------------------------------------------------------------
CREATE TABLE leads (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,

  -- Protocolo de acompanhamento, gerado no envio (seção 4.6). NULL enquanto
  -- rascunho: cadastro não enviado não tem protocolo para citar.
  protocolo       TEXT,

  status          TEXT NOT NULL DEFAULT 'RASCUNHO'
                  CHECK (status IN (
                    'RASCUNHO', 'ENVIADO', 'EM_ANALISE', 'AGUARDANDO_DOCUMENTOS',
                    'QUALIFICADO', 'REUNIAO', 'PROPOSTA', 'NEGOCIACAO',
                    'GANHO', 'PERDIDO', 'ARQUIVADO'
                  )),
  status_em       TEXT NOT NULL,
  enviado_em      TEXT,

  -- Quem abriu o cadastro. ON DELETE SET NULL: o cadastro sobrevive à saída da
  -- pessoa, e o histórico de quem o abriu fica na auditoria.
  representante_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,

  -- Identificação da empresa (seção 4.3). Razão social e CNPJ também vivem em
  -- `organizations`, que é o registro do tenant; aqui ficam como foram
  -- declarados no cadastro, porque a ficha do cliente pode ser corrigida
  -- depois pela equipe e o que o interessado informou não deve ser reescrito.
  razao_social          TEXT NOT NULL,
  nome_fantasia         TEXT,
  cnpj                  TEXT NOT NULL,
  inscricao_estadual    TEXT,
  inscricao_municipal   TEXT,
  -- Situação cadastral consultada por serviço externo (seção 4.3, "se
  -- possível"). O fornecedor é pendência humana; a porta é neutra e, enquanto
  -- não houver consulta, fica NAO_CONSULTADA.
  situacao_cadastral    TEXT NOT NULL DEFAULT 'NAO_CONSULTADA'
                        CHECK (situacao_cadastral IN (
                          'NAO_CONSULTADA', 'ATIVA', 'INAPTA', 'SUSPENSA',
                          'BAIXADA', 'NAO_ENCONTRADA', 'INDISPONIVEL'
                        )),
  situacao_consultada_em TEXT,

  -- Endereço completo (seção 4.3).
  cep                   TEXT,
  logradouro            TEXT,
  numero                TEXT,
  complemento           TEXT,
  bairro                TEXT,
  cidade                TEXT,
  uf                    TEXT CHECK (uf IS NULL OR length(uf) = 2),

  site                  TEXT,
  email_geral           TEXT,
  telefone_geral        TEXT,

  -- Representante legal (seção 4.3). O CPF é dado pessoal de acesso restrito:
  -- só papel com `documento.sensivel.ler` o lê, e a leitura é auditada. Fica
  -- nulo quando não for necessário ao contrato.
  representante_nome    TEXT,
  representante_cpf     TEXT,
  representante_cargo   TEXT,
  representante_poderes TEXT,

  -- Origem do cadastro, para o relatório de conversão da fase 7. Campanha e
  -- atribuição comercial são da fase 3 (`lead_origens`, `lead_atribuicoes`).
  origem                TEXT NOT NULL DEFAULT 'CADASTRO_PUBLICO'
                        CHECK (origem IN ('CADASTRO_PUBLICO', 'PAINEL', 'IMPORTACAO')),

  criado_em             TEXT NOT NULL,
  atualizado_em         TEXT NOT NULL,
  excluido_em           TEXT,

  -- Enviado exige data de envio e protocolo; rascunho não tem nem um nem outro.
  -- O estado "enviado sem protocolo" existiria só por defeito de código, e é
  -- o protocolo que o interessado usa para falar com a Flex.
  CHECK (
    (status = 'RASCUNHO' AND enviado_em IS NULL AND protocolo IS NULL)
    OR (status <> 'RASCUNHO' AND enviado_em IS NOT NULL AND protocolo IS NOT NULL)
  )
);

CREATE UNIQUE INDEX idx_leads_protocolo ON leads (protocolo) WHERE protocolo IS NOT NULL;

-- Um cadastro aberto por organização. Depois de fechado (ganho, perdido ou
-- arquivado) a empresa pode voltar e abrir outro, e o histórico fica inteiro.
CREATE UNIQUE INDEX idx_leads_org_aberto
  ON leads (organization_id)
  WHERE excluido_em IS NULL
    AND status NOT IN ('GANHO', 'PERDIDO', 'ARQUIVADO');

CREATE INDEX idx_leads_org ON leads (organization_id, status) WHERE excluido_em IS NULL;
-- Fila do backoffice: "o que chegou, por status, mais recente primeiro".
CREATE INDEX idx_leads_status_fila ON leads (status, criado_em) WHERE excluido_em IS NULL;
CREATE INDEX idx_leads_representante ON leads (representante_user_id);

-- ---------------------------------------------------------------------------
-- lead_contatos — contato financeiro, técnico e demais papéis (seção 4.3,
-- "Person/Contact" da seção 10). Tabela e não colunas no lead porque a
-- especificação pede "contatos por função" e a quantidade varia.
-- ---------------------------------------------------------------------------
CREATE TABLE lead_contatos (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  lead_id         TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,
  tipo            TEXT NOT NULL CHECK (tipo IN (
                    'REPRESENTANTE_LEGAL', 'COMERCIAL', 'FINANCEIRO', 'TECNICO', 'OUTRO'
                  )),
  nome            TEXT NOT NULL,
  email           TEXT,
  telefone        TEXT,
  cargo           TEXT,
  observacao      TEXT,
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  excluido_em     TEXT
);

-- Um contato por função em cada cadastro: "contato financeiro" é um papel, não
-- uma lista. `OUTRO` fica de fora da regra, que é onde cabe o resto.
CREATE UNIQUE INDEX idx_lead_contatos_tipo
  ON lead_contatos (lead_id, tipo)
  WHERE excluido_em IS NULL AND tipo <> 'OUTRO';

CREATE INDEX idx_lead_contatos_org ON lead_contatos (organization_id, lead_id);

-- ---------------------------------------------------------------------------
-- lead_respostas_questionario — questionário de dimensionamento (seção 4.5).
--
-- Uma linha por pergunta. O catálogo das 14 perguntas e o formato de cada uma
-- vivem em lib/dominio/questionario.ts: pergunta nova é mudança de código, não
-- de schema. A tabela aceita as formas que a especificação admite — número,
-- faixa, seleção, seleção múltipla, sim/não e texto livre — e a opção
-- explícita "Não sei informar", que é resposta e não ausência de resposta.
--
-- Nada aqui é limite técnico: a seção 4.5 manda tratar as respostas como
-- estimativa até validação.
-- ---------------------------------------------------------------------------
CREATE TABLE lead_respostas_questionario (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  lead_id         TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,
  pergunta        TEXT NOT NULL,

  nao_sei         INTEGER NOT NULL DEFAULT 0 CHECK (nao_sei IN (0, 1)),
  valor_numero    INTEGER,
  valor_faixa     TEXT,
  valor_booleano  INTEGER CHECK (valor_booleano IS NULL OR valor_booleano IN (0, 1)),
  -- JSON de seleção múltipla, validado na aplicação contra o catálogo.
  valor_opcoes    TEXT,
  valor_texto     TEXT,

  respondido_em   TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,

  CHECK (valor_numero IS NULL OR valor_numero >= 0),
  -- "Não sei informar" é exclusivo: marcar a opção e mandar valor junto
  -- significaria duas respostas para a mesma pergunta.
  CHECK (
    nao_sei = 0
    OR (valor_numero IS NULL AND valor_faixa IS NULL AND valor_booleano IS NULL
        AND valor_opcoes IS NULL AND valor_texto IS NULL)
  ),
  -- Resposta vazia não é resposta: ou é "não sei", ou traz algum valor.
  CHECK (
    nao_sei = 1
    OR valor_numero IS NOT NULL OR valor_faixa IS NOT NULL OR valor_booleano IS NOT NULL
    OR valor_opcoes IS NOT NULL OR valor_texto IS NOT NULL
  )
);

CREATE UNIQUE INDEX idx_lead_respostas_pergunta
  ON lead_respostas_questionario (lead_id, pergunta);
CREATE INDEX idx_lead_respostas_org
  ON lead_respostas_questionario (organization_id, lead_id);

-- ---------------------------------------------------------------------------
-- cadastro_rascunhos — o que foi digitado e ainda não virou valor validado.
--
-- Por que separado de `leads`: o lead guarda só valor que passou pela validação
-- do servidor. O formulário tem vários passos, e quem sai no meio de um passo
-- precisa reencontrar o que escreveu — inclusive CNPJ incompleto e CEP com
-- dígito a menos, que não podem entrar no cadastro oficial. Misturar as duas
-- coisas na mesma tabela obrigaria a afrouxar a validação do lead para caber
-- rascunho, e é a validação do lead que protege a análise comercial.
--
-- `dados` é JSON opaco para o banco, com o conteúdo dos passos, e a aplicação
-- o interpreta. Some depois do envio (a aplicação apaga), porque rascunho de
-- cadastro enviado não tem para que servir e guarda dado pessoal sem
-- finalidade (seção 8).
-- ---------------------------------------------------------------------------
CREATE TABLE cadastro_rascunhos (
  id                 TEXT PRIMARY KEY,
  organization_id    TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  lead_id            TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,
  -- Quem está preenchendo. Serve ao aviso "outra pessoa da empresa mexeu neste
  -- cadastro", não ao isolamento — isolamento é por organização.
  atualizado_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  etapa_atual        TEXT NOT NULL,
  etapas_concluidas  TEXT NOT NULL DEFAULT '[]',
  dados              TEXT NOT NULL DEFAULT '{}',
  criado_em          TEXT NOT NULL,
  atualizado_em      TEXT NOT NULL
);

-- Um rascunho por cadastro: dois rascunhos do mesmo lead divergiriam em
-- silêncio, que é o defeito que este índice impede.
CREATE UNIQUE INDEX idx_cadastro_rascunhos_lead ON cadastro_rascunhos (lead_id);
CREATE INDEX idx_cadastro_rascunhos_org ON cadastro_rascunhos (organization_id);

-- ---------------------------------------------------------------------------
-- lead_pendencias — complementação pedida pela equipe (seção 4.6, último item).
--
-- É o que liga a análise ao acompanhamento: a equipe registra a pendência, o
-- interessado a vê na Central com o texto escrito para ele, e o status do lead
-- pode ir para AGUARDANDO_DOCUMENTOS enquanto houver pendência aberta.
-- `descricao` é o que o interessado lê; `nota_interna` nunca sai do Painel.
-- ---------------------------------------------------------------------------
CREATE TABLE lead_pendencias (
  id               TEXT PRIMARY KEY,
  organization_id  TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  lead_id          TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,
  tipo             TEXT NOT NULL CHECK (tipo IN ('DADO', 'DOCUMENTO')),
  -- Campo do cadastro ou tipo de documento a que a pendência se refere.
  referencia       TEXT,
  descricao        TEXT NOT NULL,
  nota_interna     TEXT,
  status           TEXT NOT NULL DEFAULT 'ABERTA'
                   CHECK (status IN ('ABERTA', 'RESPONDIDA', 'RESOLVIDA', 'CANCELADA')),
  prazo_em         TEXT,
  criada_por_user_id     TEXT REFERENCES users (id) ON DELETE SET NULL,
  respondida_em          TEXT,
  respondida_por_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  resolvida_em           TEXT,
  resolvida_por_user_id  TEXT REFERENCES users (id) ON DELETE SET NULL,
  criado_em        TEXT NOT NULL,
  atualizado_em    TEXT NOT NULL,

  CHECK (status <> 'RESOLVIDA' OR resolvida_em IS NOT NULL),
  CHECK (status <> 'RESPONDIDA' OR respondida_em IS NOT NULL)
);

CREATE INDEX idx_lead_pendencias_lead ON lead_pendencias (lead_id, status);
CREATE INDEX idx_lead_pendencias_org ON lead_pendencias (organization_id, status);

-- ---------------------------------------------------------------------------
-- consentimentos — versão e evidência do consentimento (seções 4.2 e 8).
--
-- O que prova consentimento não é um booleano: é a versão exata do texto que a
-- pessoa viu, a hora, o endereço de origem e o agente. A versão vem do
-- catálogo de lib/dominio/legal.ts, que é também o que a página serve — a
-- mesma constante nos dois lados, para não gravar evidência de um texto que
-- ninguém leu.
--
-- `organization_id` é nulo quando o consentimento acontece antes de existir
-- organização (não é o caso do cadastro de hoje, que cria a organização no
-- mesmo passo, mas um aceite de termos em convite avulso cabe aqui).
-- ---------------------------------------------------------------------------
CREATE TABLE consentimentos (
  id               TEXT PRIMARY KEY,
  organization_id  TEXT REFERENCES organizations (id) ON DELETE CASCADE,
  user_id          TEXT REFERENCES users (id) ON DELETE SET NULL,
  -- Guardado solto porque o vínculo com o usuário pode ser desfeito e a
  -- evidência precisa continuar identificando quem consentiu.
  email            TEXT NOT NULL,
  documento        TEXT NOT NULL CHECK (documento IN (
                     'AVISO_CADASTRO', 'POLITICA_PRIVACIDADE', 'TERMOS_USO'
                   )),
  versao           TEXT NOT NULL,
  aceito_em        TEXT NOT NULL,
  origem_ip        TEXT,
  origem_user_agent TEXT,
  -- Onde o aceite aconteceu, para reconstituir o contexto.
  origem_area      TEXT NOT NULL CHECK (origem_area IN ('PUBLICO', 'CENTRAL', 'PAINEL')),
  lead_id          TEXT REFERENCES leads (id) ON DELETE SET NULL,
  criado_em        TEXT NOT NULL
);

CREATE INDEX idx_consentimentos_user ON consentimentos (user_id, documento, aceito_em);
CREATE INDEX idx_consentimentos_org ON consentimentos (organization_id, documento);
CREATE INDEX idx_consentimentos_email ON consentimentos (email, documento);
