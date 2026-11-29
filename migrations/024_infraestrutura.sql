-- 024_infraestrutura.sql — configuração de infraestrutura, ambientes, recursos
-- contratados e provisionados, solicitações de mudança, janelas de manutenção e
-- incidentes. Seções 5.6 (infraestrutura contratada e expansão), 6.7
-- (infraestrutura e instalações), 7 (estados de Infraestrutura), 8 (separação
-- por empresa) e 10 (Infrastructure/Environment/Resource/ChangeRequest).
--
-- Convenções herdadas de 001_base.sql: id TEXT opaco gerado na aplicação, data
-- e hora em TEXT ISO-8601 UTC, data civil em AAAA-MM-DD, `organization_id` em
-- toda tabela com dado de cliente, dinheiro em centavos inteiros.
--
-- ---------------------------------------------------------------------------
-- O que esta migração cria, e o que fica para as tarefas seguintes
-- ---------------------------------------------------------------------------
-- A tarefa 6.1 traz o esquema inteiro da fase (as seis tabelas) e usa em código
-- só o inventário de ambientes do Painel. As tabelas de solicitação, manutenção
-- e incidente nascem aqui porque o ambiente aponta para elas e porque dividir o
-- esquema em três migrações faria a segunda alterar a primeira antes de
-- qualquer linha existir. O fluxo de cada uma entra na sua tarefa:
-- responsabilidade financeira na 6.2, telemetria na 6.5, comparação de limites
-- na 6.6, catálogo e simulação na 6.7, solicitação de upgrade na 6.8, porta de
-- provedor e janela/backup na 6.9, histórico na 6.10.
--
-- ---------------------------------------------------------------------------
-- Nenhuma credencial, nenhuma chave, em lugar nenhum
-- ---------------------------------------------------------------------------
-- Nenhuma tabela aqui tem coluna capaz de guardar senha, chave de API, token de
-- provedor, chave SSH ou segredo de qualquer natureza — pelo mesmo motivo de
-- `100_acesso_produto.sql`: o que a Flex guarda do ambiente do cliente é
-- endereço e inventário, e a credencial do provedor fica na conta do provedor.
-- `instancia_identificador` é o id público da instância (i-0abc...), que não
-- autentica ninguém. Quando a porta de provedor cloud entrar (tarefa 6.9), a
-- credencial dela mora em variável de ambiente, nunca em linha de banco.
--
-- ---------------------------------------------------------------------------
-- As decisões de modelagem
-- ---------------------------------------------------------------------------
-- 1. Mesma arquitetura de 013, 014 e 021: FK composta levando o tenant para
--    todo filho, UNIQUE (id, organization_id) como destino dessas chaves,
--    índice na ordem exata da chave filha, e IS NOT nas comparações de gatilho
--    (<> com NULL é nulo, e WHEN nulo é falso).
--
-- 2. Uma configuração vigente por empresa, e as anteriores ficam. A seção 5.6
--    pede "configuração atual, data de vigência"; a 6.7 pede histórico. Então a
--    configuração é uma linha com vigencia_inicio e vigencia_fim, e o índice
--    único parcial admite uma sem fim por empresa. Trocar de configuração é
--    encerrar a vigente e abrir outra, não reescrever a linha: o que o cliente
--    tinha em março continua legível.
--
-- 3. Responsabilidade financeira é coluna obrigatória, sem padrão. É a regra
--    mais consequente da seção 5.6 ("quando a infraestrutura for contratada e
--    faturada diretamente pelo cliente junto ao provedor cloud, a Central deve
--    apresentar a infraestrutura como gerenciada/monitorada pela Flex, sem
--    simular cobrança da Flex"). Sem padrão de propósito: quem cadastra tem de
--    dizer qual é o modelo, porque o errado faz a Central mostrar cobrança que
--    não existe. A regra de tela é a tarefa 6.2.
--
-- 4. Contratado e provisionado são duas colunas da mesma linha de recurso, e
--    não duas tabelas. A seção 5.6 pede comparar os dois, e a comparação é a
--    razão de o recurso existir. `quantidade_provisionada` é anulável: "ainda
--    não sei o que está de pé" é o estado real de quem acabou de contratar, e
--    zero diria outra coisa.
--
-- 5. Consumo não entra nesta migração. A seção 5.6 manda exibir consumo
--    "somente quando houver telemetria confiável", e não há integração de
--    monitoramento nesta fase. Criar coluna de consumo agora convidaria a
--    preenchê-la à mão e chamar de telemetria. O status de monitoramento começa
--    em SEM_DADO, que é a verdade.
--
-- 6. Execução de mudança exige validação técnica e aprovação, no banco. A seção
--    7 resume a regra em uma linha ("Upgrade requer validação técnica e
--    comercial") e os gatilhos de execução a impõem: nenhuma linha chega a
--    EXECUTANDO ou CONCLUIDA sem validado_tecnicamente_em e aprovado_em, e
--    mudança marcada com risco de indisponibilidade também exige janela de
--    manutenção e política de backup declaradas. É regra que não se negocia,
--    então ela não fica só na rotina que amanhã alguém reescreve.
--
-- 7. Incidente guarda causa raiz, impacto e resolução como texto, e o custo em
--    centavos (seção 6.7: "histórico de incidentes e custos associados, quando
--    disponíveis"). Resolver exige as três: incidente fechado sem causa raiz é
--    incidente que vai repetir sem ninguém saber por quê.

-- ---------------------------------------------------------------------------
-- A configuração de infraestrutura da empresa
-- ---------------------------------------------------------------------------
CREATE TABLE infrastructures (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  -- Nome do provedor como a operação o chama ("AWS", "Magalu Cloud", "data
  -- center próprio"). Texto livre e não lista fechada: a Flex não escolheu
  -- fornecedor (seção 9), e lista fechada aqui viraria decisão de fornecedor
  -- tomada por migração.
  provedor        TEXT NOT NULL CHECK (length(trim(provedor)) BETWEEN 2 AND 80),
  -- Quem paga o provedor. Ver decisão 3.
  responsabilidade_financeira TEXT NOT NULL
                  CHECK (responsabilidade_financeira IN ('CLIENTE_DIRETO', 'FATURADO_FLEX')),
  -- Vigência da configuração. vigencia_fim nula é a configuração atual.
  vigencia_inicio TEXT NOT NULL CHECK (vigencia_inicio LIKE '____-__-__'),
  vigencia_fim    TEXT CHECK (vigencia_fim IS NULL OR vigencia_fim LIKE '____-__-__'),
  -- Responsável técnico da Flex por esta configuração (seção 6.7: "status e
  -- responsável"). SET NULL porque a pessoa sai da empresa e a configuração
  -- continua; o nome fica congelado para a tela não mostrar vazio.
  responsavel_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  responsavel_nome    TEXT,
  observacao      TEXT CHECK (observacao IS NULL OR length(observacao) <= 2000),
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  excluido_em     TEXT,
  CHECK (vigencia_fim IS NULL OR vigencia_fim >= vigencia_inicio),
  UNIQUE (id, organization_id)
);

CREATE UNIQUE INDEX idx_infrastructures_vigente
  ON infrastructures (organization_id)
  WHERE vigencia_fim IS NULL AND excluido_em IS NULL;

CREATE INDEX idx_infrastructures_empresa
  ON infrastructures (organization_id, vigencia_inicio)
  WHERE excluido_em IS NULL;

-- ---------------------------------------------------------------------------
-- Os ambientes
-- ---------------------------------------------------------------------------
CREATE TABLE environments (
  id                TEXT PRIMARY KEY,
  organization_id   TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  -- A configuração a que o ambiente pertence. FK composta: o ambiente de uma
  -- empresa nunca pende da configuração de outra.
  infrastructure_id TEXT NOT NULL,
  nome              TEXT NOT NULL CHECK (length(trim(nome)) BETWEEN 2 AND 80),
  tipo              TEXT NOT NULL
                    CHECK (tipo IN ('PRODUCAO', 'HOMOLOGACAO', 'TREINAMENTO', 'REDUNDANCIA', 'OUTRO')),
  -- Inventário da seção 6.7. Provedor e região ficam no ambiente, e não só na
  -- configuração, porque homologação em outra região do mesmo provedor é caso
  -- comum e a tela precisa dizer onde cada coisa está.
  provedor                TEXT CHECK (provedor IS NULL OR length(trim(provedor)) BETWEEN 2 AND 80),
  regiao                  TEXT CHECK (regiao IS NULL OR length(trim(regiao)) <= 40),
  instancia_identificador TEXT CHECK (instancia_identificador IS NULL OR length(trim(instancia_identificador)) <= 120),
  dominio                 TEXT CHECK (dominio IS NULL OR length(trim(dominio)) <= 253),
  -- IP "quando necessário" (seção 6.7): anulável, e a tela não cobra.
  ip                      TEXT CHECK (ip IS NULL OR length(trim(ip)) <= 45),
  status            TEXT NOT NULL DEFAULT 'PROVISIONANDO'
                    CHECK (status IN ('PROVISIONANDO', 'ATIVO', 'EM_MANUTENCAO', 'INDISPONIVEL', 'DESATIVADO')),
  responsavel_user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  responsavel_nome    TEXT,
  -- Versão do sistema e última atualização (seção 6.7). Quem escreve é a tarefa
  -- de releases (6.16, frente B); aqui a coluna existe para o inventário
  -- mostrar o que já se sabe.
  versao_sistema        TEXT CHECK (versao_sistema IS NULL OR length(trim(versao_sistema)) <= 40),
  atualizado_sistema_em TEXT,
  -- Janela de manutenção combinada, em texto ("domingo, 2h às 5h"). Texto e não
  -- cron: é combinado comercial lido por pessoas, e a janela de uma mudança
  -- específica tem tabela própria (manutencoes).
  janela_manutencao     TEXT CHECK (janela_manutencao IS NULL OR length(janela_manutencao) <= 200),
  -- Os quatro status da seção 6.7, "se integrado". SEM_DADO é o padrão e é a
  -- verdade enquanto não houver monitoramento (decisão 5).
  status_aplicacao     TEXT NOT NULL DEFAULT 'SEM_DADO'
                       CHECK (status_aplicacao IN ('SEM_DADO', 'OK', 'ALERTA', 'FALHA')),
  status_banco         TEXT NOT NULL DEFAULT 'SEM_DADO'
                       CHECK (status_banco IN ('SEM_DADO', 'OK', 'ALERTA', 'FALHA')),
  status_backup        TEXT NOT NULL DEFAULT 'SEM_DADO'
                       CHECK (status_backup IN ('SEM_DADO', 'OK', 'ALERTA', 'FALHA')),
  status_monitoramento TEXT NOT NULL DEFAULT 'SEM_DADO'
                       CHECK (status_monitoramento IN ('SEM_DADO', 'OK', 'ALERTA', 'FALHA')),
  criado_em         TEXT NOT NULL,
  atualizado_em     TEXT NOT NULL,
  excluido_em       TEXT,
  UNIQUE (id, organization_id),
  FOREIGN KEY (infrastructure_id, organization_id)
    REFERENCES infrastructures (id, organization_id) ON DELETE CASCADE
);

CREATE INDEX idx_environments_infra
  ON environments (infrastructure_id, organization_id);

CREATE INDEX idx_environments_empresa
  ON environments (organization_id, tipo, nome)
  WHERE excluido_em IS NULL;

-- Um nome de ambiente por empresa: duas linhas "Produção" na mesma carteira é
-- inventário que ninguém consegue ler.
CREATE UNIQUE INDEX idx_environments_nome_unico
  ON environments (organization_id, nome)
  WHERE excluido_em IS NULL;

-- ---------------------------------------------------------------------------
-- Recursos contratados e provisionados
-- ---------------------------------------------------------------------------
CREATE TABLE resources (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  environment_id  TEXT NOT NULL,
  tipo            TEXT NOT NULL
                  CHECK (tipo IN ('VCPU', 'RAM', 'ARMAZENAMENTO', 'TRAFEGO', 'OUTRO')),
  -- Rótulo que a tela mostra, sempre obrigatório: "armazenamento de objetos" e
  -- "banco gerenciado" precisam de nome próprio para não virarem OUTRO anônimo.
  rotulo          TEXT NOT NULL CHECK (length(trim(rotulo)) BETWEEN 2 AND 80),
  unidade         TEXT NOT NULL CHECK (length(trim(unidade)) BETWEEN 1 AND 20),
  -- Quantidades em inteiro, na unidade declarada. Contratado é o limite do
  -- contrato; provisionado é o que está de pé, e nulo quer dizer "não
  -- informado" (decisão 4).
  quantidade_contratada   INTEGER NOT NULL CHECK (quantidade_contratada > 0),
  quantidade_provisionada INTEGER CHECK (quantidade_provisionada IS NULL OR quantidade_provisionada >= 0),
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  excluido_em     TEXT,
  UNIQUE (id, organization_id),
  FOREIGN KEY (environment_id, organization_id)
    REFERENCES environments (id, organization_id) ON DELETE CASCADE
);

CREATE INDEX idx_resources_ambiente
  ON resources (environment_id, organization_id);

CREATE INDEX idx_resources_empresa
  ON resources (organization_id, tipo)
  WHERE excluido_em IS NULL;

-- ---------------------------------------------------------------------------
-- Solicitações de mudança: os oito estados da seção 7
-- ---------------------------------------------------------------------------
CREATE TABLE change_requests (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  -- O ambiente alvo. Anulável porque "máquina adicional" (seção 5.6) é pedido
  -- que cria ambiente, e nesse caso ainda não existe alvo.
  environment_id  TEXT,
  tipo            TEXT NOT NULL
                  CHECK (tipo IN ('UPGRADE', 'DOWNGRADE', 'EXPANSAO', 'MIGRACAO', 'MANUTENCAO')),
  escopo          TEXT NOT NULL CHECK (length(trim(escopo)) BETWEEN 5 AND 4000),
  status          TEXT NOT NULL DEFAULT 'SOLICITADA'
                  CHECK (status IN ('SOLICITADA', 'EM_ANALISE', 'APROVADA', 'AGUARDANDO_PAGAMENTO',
                                    'AGENDADA', 'EXECUTANDO', 'CONCLUIDA', 'RECUSADA')),
  -- Preço da mudança, quando a Flex cobra. Nulo quando a infraestrutura é paga
  -- direto ao provedor: ali o pedido é técnico e a cobrança não é da Flex
  -- (seção 5.6).
  preco_centavos        INTEGER CHECK (preco_centavos IS NULL OR preco_centavos >= 0),
  proporcional_centavos INTEGER CHECK (proporcional_centavos IS NULL OR proporcional_centavos >= 0),
  -- Quem pediu. O nome fica congelado: a pessoa sai e o pedido continua tendo
  -- autor.
  solicitado_por      TEXT REFERENCES users (id) ON DELETE SET NULL,
  solicitado_por_nome TEXT NOT NULL,
  solicitado_em       TEXT NOT NULL,
  -- As duas condições que liberam a execução (decisão 6).
  validado_tecnicamente_em  TEXT,
  validado_tecnicamente_por TEXT REFERENCES users (id) ON DELETE SET NULL,
  aprovado_em               TEXT,
  aprovado_por              TEXT REFERENCES users (id) ON DELETE SET NULL,
  -- Aceite do cliente ao preço, quando há preço (seção 5.6: "confirmação de
  -- preço e aceite antes da execução").
  aceito_em       TEXT,
  aceito_por      TEXT REFERENCES users (id) ON DELETE SET NULL,
  -- Risco de indisponibilidade: quando verdadeiro, a execução exige janela e
  -- política de backup declaradas.
  risco_indisponibilidade INTEGER NOT NULL DEFAULT 0
                          CHECK (risco_indisponibilidade IN (0, 1)),
  janela_manutencao_id    TEXT,
  politica_backup         TEXT CHECK (politica_backup IS NULL OR length(trim(politica_backup)) BETWEEN 5 AND 2000),
  agendado_para   TEXT,
  executado_em    TEXT,
  concluido_em    TEXT,
  motivo_recusa   TEXT,
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  excluido_em     TEXT,
  CHECK (status <> 'RECUSADA' OR (motivo_recusa IS NOT NULL AND trim(motivo_recusa) <> '')),
  CHECK (status <> 'AGENDADA' OR agendado_para IS NOT NULL),
  CHECK (status <> 'CONCLUIDA' OR concluido_em IS NOT NULL),
  UNIQUE (id, organization_id),
  FOREIGN KEY (environment_id, organization_id)
    REFERENCES environments (id, organization_id) ON DELETE SET NULL
);

CREATE INDEX idx_change_requests_empresa
  ON change_requests (organization_id, status, solicitado_em)
  WHERE excluido_em IS NULL;

CREATE INDEX idx_change_requests_ambiente
  ON change_requests (environment_id, organization_id);

-- ---------------------------------------------------------------------------
-- Janelas de manutenção
-- ---------------------------------------------------------------------------
CREATE TABLE manutencoes (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  environment_id  TEXT,
  titulo          TEXT NOT NULL CHECK (length(trim(titulo)) BETWEEN 3 AND 160),
  descricao       TEXT CHECK (descricao IS NULL OR length(descricao) <= 4000),
  -- Estado da janela. PLANEJADA é o padrão: janela nasce combinada, não em
  -- andamento.
  status          TEXT NOT NULL DEFAULT 'PLANEJADA'
                  CHECK (status IN ('PLANEJADA', 'EM_ANDAMENTO', 'CONCLUIDA', 'CANCELADA')),
  -- Se a janela derruba o ambiente. É o que a Central avisa ao cliente.
  indisponibilidade_prevista INTEGER NOT NULL DEFAULT 0
                  CHECK (indisponibilidade_prevista IN (0, 1)),
  inicio_previsto  TEXT NOT NULL,
  fim_previsto     TEXT NOT NULL,
  inicio_real      TEXT,
  fim_real         TEXT,
  responsavel_nome TEXT,
  criado_em        TEXT NOT NULL,
  atualizado_em    TEXT NOT NULL,
  excluido_em      TEXT,
  CHECK (fim_previsto >= inicio_previsto),
  CHECK (fim_real IS NULL OR inicio_real IS NOT NULL),
  CHECK (fim_real IS NULL OR fim_real >= inicio_real),
  CHECK (status <> 'CONCLUIDA' OR fim_real IS NOT NULL),
  UNIQUE (id, organization_id),
  FOREIGN KEY (environment_id, organization_id)
    REFERENCES environments (id, organization_id) ON DELETE SET NULL
);

CREATE INDEX idx_manutencoes_empresa
  ON manutencoes (organization_id, inicio_previsto)
  WHERE excluido_em IS NULL;

CREATE INDEX idx_manutencoes_ambiente
  ON manutencoes (environment_id, organization_id);

-- ---------------------------------------------------------------------------
-- Incidentes
-- ---------------------------------------------------------------------------
CREATE TABLE incidentes (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  environment_id  TEXT,
  titulo          TEXT NOT NULL CHECK (length(trim(titulo)) BETWEEN 3 AND 160),
  severidade      TEXT NOT NULL
                  CHECK (severidade IN ('BAIXA', 'MEDIA', 'ALTA', 'CRITICA')),
  status          TEXT NOT NULL DEFAULT 'ABERTO'
                  CHECK (status IN ('ABERTO', 'EM_ANALISE', 'MITIGADO', 'RESOLVIDO')),
  detectado_em    TEXT NOT NULL,
  resolvido_em    TEXT,
  impacto         TEXT CHECK (impacto IS NULL OR length(impacto) <= 4000),
  causa_raiz      TEXT CHECK (causa_raiz IS NULL OR length(causa_raiz) <= 4000),
  resolucao       TEXT CHECK (resolucao IS NULL OR length(resolucao) <= 4000),
  -- Custo associado, "quando disponível" (seção 6.7), em centavos.
  custo_centavos  INTEGER CHECK (custo_centavos IS NULL OR custo_centavos >= 0),
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  excluido_em     TEXT,
  -- Incidente resolvido conta a história inteira (decisão 7).
  CHECK (status <> 'RESOLVIDO' OR (
    resolvido_em IS NOT NULL
    AND causa_raiz IS NOT NULL AND trim(causa_raiz) <> ''
    AND impacto IS NOT NULL AND trim(impacto) <> ''
    AND resolucao IS NOT NULL AND trim(resolucao) <> ''
  )),
  CHECK (resolvido_em IS NULL OR resolvido_em >= detectado_em),
  UNIQUE (id, organization_id),
  FOREIGN KEY (environment_id, organization_id)
    REFERENCES environments (id, organization_id) ON DELETE SET NULL
);

CREATE INDEX idx_incidentes_empresa
  ON incidentes (organization_id, detectado_em)
  WHERE excluido_em IS NULL;

CREATE INDEX idx_incidentes_ambiente
  ON incidentes (environment_id, organization_id);

-- ---------------------------------------------------------------------------
-- A empresa de uma linha de infraestrutura não muda
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_infrastructures_organizacao_imutavel
BEFORE UPDATE OF organization_id ON infrastructures
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a empresa de uma configuracao de infraestrutura nao muda');
END;

CREATE TRIGGER trg_environments_organizacao_imutavel
BEFORE UPDATE OF organization_id ON environments
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a empresa de um ambiente nao muda');
END;

CREATE TRIGGER trg_resources_organizacao_imutavel
BEFORE UPDATE OF organization_id ON resources
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a empresa de um recurso nao muda');
END;

CREATE TRIGGER trg_change_requests_organizacao_imutavel
BEFORE UPDATE OF organization_id ON change_requests
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a empresa de uma solicitacao nao muda');
END;

CREATE TRIGGER trg_manutencoes_organizacao_imutavel
BEFORE UPDATE OF organization_id ON manutencoes
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a empresa de uma manutencao nao muda');
END;

CREATE TRIGGER trg_incidentes_organizacao_imutavel
BEFORE UPDATE OF organization_id ON incidentes
FOR EACH ROW
WHEN NEW.organization_id IS NOT OLD.organization_id
BEGIN
  SELECT RAISE(ABORT, 'a empresa de um incidente nao muda');
END;

-- ---------------------------------------------------------------------------
-- O elo entre solicitação e janela é da mesma empresa
--
-- A FK de janela_manutencao_id não existe de propósito: ela apontaria para
-- manutencoes, que aponta de volta para environments, e o cascade resolveria
-- numa ordem que apagaria a janela de uma mudança ainda em execução. O gatilho
-- faz o trabalho que importa: a janela citada existe e é da mesma empresa.
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_change_requests_janela_mesma_organizacao_insert
BEFORE INSERT ON change_requests
FOR EACH ROW
WHEN NEW.janela_manutencao_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM manutencoes
     WHERE id = NEW.janela_manutencao_id AND organization_id = NEW.organization_id)
BEGIN
  SELECT RAISE(ABORT, 'a janela de manutencao da solicitacao e de outra empresa');
END;

CREATE TRIGGER trg_change_requests_janela_mesma_organizacao_update
BEFORE UPDATE OF janela_manutencao_id ON change_requests
FOR EACH ROW
WHEN NEW.janela_manutencao_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM manutencoes
     WHERE id = NEW.janela_manutencao_id AND organization_id = NEW.organization_id)
BEGIN
  SELECT RAISE(ABORT, 'a janela de manutencao da solicitacao e de outra empresa');
END;

-- ---------------------------------------------------------------------------
-- Nenhuma execução sem validação técnica e aprovação (decisão 6)
--
-- A regra vale na entrada e na mudança de estado, porque uma linha inserida já
-- em EXECUTANDO burlaria um gatilho que só olhasse UPDATE. Mudança com risco de
-- indisponibilidade também exige janela e política de backup: é o que a seção
-- 5.6 chama de "não executar upgrade destrutivo ou com risco de
-- indisponibilidade sem confirmação, validação técnica, política de backup e
-- janela de manutenção".
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_change_requests_execucao_exige_validacao_insert
BEFORE INSERT ON change_requests
FOR EACH ROW
WHEN NEW.status IN ('EXECUTANDO', 'CONCLUIDA')
  AND (NEW.validado_tecnicamente_em IS NULL OR NEW.aprovado_em IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'execucao de mudanca exige validacao tecnica e aprovacao');
END;

CREATE TRIGGER trg_change_requests_execucao_exige_validacao
BEFORE UPDATE OF status ON change_requests
FOR EACH ROW
WHEN NEW.status IN ('EXECUTANDO', 'CONCLUIDA')
  AND (NEW.validado_tecnicamente_em IS NULL OR NEW.aprovado_em IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'execucao de mudanca exige validacao tecnica e aprovacao');
END;

CREATE TRIGGER trg_change_requests_risco_exige_janela_insert
BEFORE INSERT ON change_requests
FOR EACH ROW
WHEN NEW.status IN ('EXECUTANDO', 'CONCLUIDA')
  AND NEW.risco_indisponibilidade = 1
  AND (NEW.janela_manutencao_id IS NULL OR NEW.politica_backup IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'mudanca com risco de indisponibilidade exige janela de manutencao e politica de backup');
END;

CREATE TRIGGER trg_change_requests_risco_exige_janela
BEFORE UPDATE OF status ON change_requests
FOR EACH ROW
WHEN NEW.status IN ('EXECUTANDO', 'CONCLUIDA')
  AND NEW.risco_indisponibilidade = 1
  AND (NEW.janela_manutencao_id IS NULL OR NEW.politica_backup IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'mudanca com risco de indisponibilidade exige janela de manutencao e politica de backup');
END;

-- Apagar a validação ou a aprovação de uma mudança que já está em execução
-- reabriria o portão por outro caminho: o status não muda, então o gatilho de
-- status não dispara.
CREATE TRIGGER trg_change_requests_validacao_nao_se_apaga
BEFORE UPDATE OF validado_tecnicamente_em, aprovado_em ON change_requests
FOR EACH ROW
WHEN OLD.status IN ('EXECUTANDO', 'CONCLUIDA')
  AND (NEW.validado_tecnicamente_em IS NULL OR NEW.aprovado_em IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'mudanca em execucao nao perde a validacao tecnica nem a aprovacao');
END;
