-- 001_base.sql — organizações, usuários, vínculos, papéis e permissões.
-- Seção 10 (Organization, User, Role/Permission) e seção 2 (multi-tenant).
--
-- Convenções do schema (valem para todas as migrações):
--   * chave primária TEXT opaca gerada na aplicação (lib/dominio/id.ts) — id
--     sequencial em URL convida a troca de id, que é o ataque que a seção 8
--     manda testar;
--   * data e hora em TEXT ISO-8601 UTC (`2026-11-25T12:00:00.000Z`);
--   * toda tabela com dado de cliente carrega `organization_id` e tem índice
--     que começa por ele;
--   * exclusão é lógica (`excluido_em`) onde há valor de auditoria.
--
-- O SQLite não tem Row-Level Security. O isolamento é imposto em
-- lib/db/repositorio.ts, que recusa consulta a tabela multi-tenant sem filtro
-- de organização, e provado pelo teste de isolamento da fase.

-- ---------------------------------------------------------------------------
-- Organizações (tenants). Uma organização é uma empresa interessada ou cliente.
-- A equipe da Flex NÃO é uma organização: usuários Flex têm escopo próprio.
-- ---------------------------------------------------------------------------
CREATE TABLE organizations (
  id             TEXT PRIMARY KEY,
  razao_social   TEXT NOT NULL,
  nome_fantasia  TEXT,
  cnpj           TEXT,
  -- Estados do objeto Cliente (seção 7). PROSPECT é o estado de quem só se
  -- cadastrou: não é cliente ativo e não tem acesso ao produto.
  status         TEXT NOT NULL DEFAULT 'PROSPECT'
                 CHECK (status IN ('PROSPECT', 'EM_IMPLANTACAO', 'ATIVO', 'SUSPENSO', 'ENCERRADO')),
  criado_em      TEXT NOT NULL,
  atualizado_em  TEXT NOT NULL,
  excluido_em    TEXT
);

CREATE UNIQUE INDEX idx_organizations_cnpj ON organizations (cnpj) WHERE cnpj IS NOT NULL;
CREATE INDEX idx_organizations_status ON organizations (status) WHERE excluido_em IS NULL;

-- ---------------------------------------------------------------------------
-- Usuários. `escopo` separa as duas autenticações da seção 2: quem entra pelo
-- Painel (FLEX) e quem entra pela Central (CLIENTE). Um usuário nunca atravessa
-- de um escopo para o outro; o login compara o escopo com a área acessada.
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id                  TEXT PRIMARY KEY,
  escopo              TEXT NOT NULL CHECK (escopo IN ('FLEX', 'CLIENTE')),
  nome                TEXT NOT NULL,
  email               TEXT NOT NULL,
  senha_hash          TEXT NOT NULL,
  telefone            TEXT,
  cargo               TEXT,
  ativo               INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  bloqueado_em        TEXT,
  motivo_bloqueio     TEXT,
  email_confirmado_em TEXT,
  ultimo_acesso_em    TEXT,
  criado_em           TEXT NOT NULL,
  atualizado_em       TEXT NOT NULL,
  excluido_em         TEXT
);

-- E-mail único na plataforma inteira: um endereço identifica uma só pessoa, e o
-- escopo decide por qual porta ela entra.
CREATE UNIQUE INDEX idx_users_email ON users (email);
CREATE INDEX idx_users_escopo ON users (escopo) WHERE excluido_em IS NULL;

-- ---------------------------------------------------------------------------
-- Papéis e permissões (RBAC da seção 6.6). Dado de referência estrutural, por
-- isso vive na migração e não no seed: o código depende destas chaves.
-- ---------------------------------------------------------------------------
CREATE TABLE roles (
  id        TEXT PRIMARY KEY,
  chave     TEXT NOT NULL UNIQUE,
  nome      TEXT NOT NULL,
  escopo    TEXT NOT NULL CHECK (escopo IN ('FLEX', 'CLIENTE')),
  descricao TEXT NOT NULL
);

CREATE TABLE permissions (
  id        TEXT PRIMARY KEY,
  chave     TEXT NOT NULL UNIQUE,
  area      TEXT NOT NULL CHECK (area IN ('PAINEL', 'CENTRAL', 'AMBAS')),
  descricao TEXT NOT NULL
);

CREATE TABLE role_permissions (
  role_id       TEXT NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
  permission_id TEXT NOT NULL REFERENCES permissions (id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE INDEX idx_role_permissions_permission ON role_permissions (permission_id);

-- ---------------------------------------------------------------------------
-- Vínculos. Usuário CLIENTE tem vínculo com uma organização; usuário FLEX tem
-- vínculo sem organização (organization_id NULL), porque a equipe interna não
-- pertence a nenhum tenant.
-- ---------------------------------------------------------------------------
CREATE TABLE memberships (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  organization_id TEXT REFERENCES organizations (id) ON DELETE CASCADE,
  role_id         TEXT NOT NULL REFERENCES roles (id),
  principal       INTEGER NOT NULL DEFAULT 0 CHECK (principal IN (0, 1)),
  criado_em       TEXT NOT NULL,
  atualizado_em   TEXT NOT NULL,
  revogado_em     TEXT
);

-- Um vínculo ativo por usuário em cada organização.
CREATE UNIQUE INDEX idx_memberships_user_org
  ON memberships (user_id, organization_id)
  WHERE organization_id IS NOT NULL AND revogado_em IS NULL;

-- Um único vínculo interno ativo por usuário da Flex.
CREATE UNIQUE INDEX idx_memberships_user_flex
  ON memberships (user_id)
  WHERE organization_id IS NULL AND revogado_em IS NULL;

CREATE INDEX idx_memberships_org ON memberships (organization_id, revogado_em);
CREATE INDEX idx_memberships_role ON memberships (role_id);

-- ---------------------------------------------------------------------------
-- Dado de referência: papéis da seção 6.6 (equipe Flex) e perfis do cliente
-- (seção 5.3). Ids fixos e legíveis para que a migração seja determinística.
-- ---------------------------------------------------------------------------
INSERT INTO roles (id, chave, nome, escopo, descricao) VALUES
  ('rol_admin_master',  'ADMIN_MASTER',  'Administrador master', 'FLEX',
   'Acesso total ao Painel, inclusive permissões, auditoria e preços.'),
  ('rol_comercial',     'COMERCIAL',     'Comercial',            'FLEX',
   'CRM, interessados, propostas, contratos e preços.'),
  ('rol_financeiro',    'FINANCEIRO',    'Financeiro',           'FLEX',
   'Assinaturas, faturas, pagamentos, conciliação e relatórios financeiros.'),
  ('rol_suporte',       'SUPORTE',       'Suporte',              'FLEX',
   'Chamados e comunicados. Não vê preço nem documento sensível.'),
  ('rol_tecnico',       'TECNICO',       'Técnico / desenvolvedor', 'FLEX',
   'Infraestrutura, implantação e releases. Não vê preço nem documento sensível.'),
  ('rol_cli_admin',     'CLIENTE_ADMIN', 'Administrador da empresa', 'CLIENTE',
   'Administra a conta da empresa na Central, inclusive usuários.'),
  ('rol_cli_financeiro','CLIENTE_FINANCEIRO', 'Financeiro da empresa', 'CLIENTE',
   'Faturas, meio de pagamento e dados de cobrança.'),
  ('rol_cli_tecnico',   'CLIENTE_TECNICO', 'Técnico da empresa',   'CLIENTE',
   'Infraestrutura contratada, chamados e acesso ao produto.'),
  ('rol_cli_consulta',  'CLIENTE_CONSULTA', 'Consulta',           'CLIENTE',
   'Somente leitura do que a empresa já tem na Central.'),
  ('rol_cli_legal',     'CLIENTE_REPRESENTANTE_LEGAL', 'Representante legal', 'CLIENTE',
   'Aceita contrato e aditivo em nome da empresa.');

INSERT INTO permissions (id, chave, area, descricao) VALUES
  ('per_lead_ler',        'lead.ler',           'PAINEL',  'Ver interessados e o funil.'),
  ('per_lead_editar',     'lead.editar',        'PAINEL',  'Classificar, mover de etapa e registrar interação.'),
  ('per_lead_atribuir',   'lead.atribuir',      'PAINEL',  'Atribuir responsável comercial.'),
  ('per_cliente_ler',     'cliente.ler',        'PAINEL',  'Ver a ficha do cliente.'),
  ('per_cliente_editar',  'cliente.editar',     'PAINEL',  'Alterar dados cadastrais do cliente.'),
  ('per_doc_ler',         'documento.ler',      'AMBAS',   'Ver a lista e os metadados de documentos.'),
  ('per_doc_sensivel',    'documento.sensivel.ler', 'PAINEL', 'Abrir documento sensível (societário, financeiro, pessoal).'),
  ('per_doc_analisar',    'documento.analisar', 'PAINEL',  'Aprovar, recusar ou exigir reenvio de documento.'),
  ('per_doc_enviar',      'documento.enviar',   'CENTRAL', 'Enviar e substituir documento da própria empresa.'),
  ('per_preco_ler',       'preco.ler',          'PAINEL',  'Ver preço, desconto e margem.'),
  ('per_proposta_ler',    'proposta.ler',       'PAINEL',  'Ver propostas.'),
  ('per_proposta_editar', 'proposta.editar',    'PAINEL',  'Montar, versionar e enviar proposta.'),
  ('per_contrato_ler',    'contrato.ler',       'AMBAS',   'Ver contrato e versões.'),
  ('per_contrato_editar', 'contrato.editar',    'PAINEL',  'Gerar contrato e aditivo.'),
  ('per_contrato_aceitar','contrato.aceitar',   'CENTRAL', 'Aceitar contrato em nome da empresa.'),
  ('per_fin_ler',         'financeiro.ler',     'AMBAS',   'Ver faturas, assinatura e histórico de cobrança.'),
  ('per_fin_editar',      'financeiro.editar',  'PAINEL',  'Lançar, conciliar e ajustar cobrança.'),
  ('per_pagamento_ger',   'pagamento.gerenciar','CENTRAL', 'Pagar fatura e trocar meio de pagamento.'),
  ('per_infra_ler',       'infra.ler',          'AMBAS',   'Ver ambientes e recursos contratados.'),
  ('per_infra_editar',    'infra.editar',       'PAINEL',  'Manter inventário, ambientes e manutenções.'),
  ('per_infra_solicitar', 'infra.solicitar',    'CENTRAL', 'Solicitar upgrade ou downgrade.'),
  ('per_infra_aprovar',   'infra.aprovar',      'PAINEL',  'Aprovar e agendar alteração de infraestrutura.'),
  ('per_ticket_ler',      'suporte.ler',        'AMBAS',   'Ver chamados.'),
  ('per_ticket_responder','suporte.responder',  'PAINEL',  'Responder, comentar internamente e fechar chamado.'),
  ('per_ticket_abrir',    'ticket.abrir',       'CENTRAL', 'Abrir chamado da própria empresa.'),
  ('per_usuario_ler',     'usuario.ler',        'AMBAS',   'Ver usuários.'),
  ('per_usuario_ger',     'usuario.gerenciar',  'AMBAS',   'Convidar, bloquear, trocar perfil e revogar sessão.'),
  ('per_cadastro_ler',    'cadastro.ler',       'CENTRAL', 'Ver o cadastro da própria empresa.'),
  ('per_cadastro_editar', 'cadastro.editar',    'CENTRAL', 'Editar o que a empresa pode mudar sem aprovação.'),
  ('per_cadastro_solic',  'cadastro.solicitar_alteracao', 'CENTRAL', 'Solicitar alteração de dado sujeito a aprovação.'),
  ('per_acesso_produto',  'acesso_produto.usar','CENTRAL', 'Abrir os links do sistema de leilões, quando liberados.'),
  ('per_release_ger',     'release.gerenciar',  'PAINEL',  'Cadastrar versão, agendar e registrar implantação.'),
  ('per_auditoria_ler',   'auditoria.ler',      'PAINEL',  'Consultar a trilha de auditoria.'),
  ('per_relatorio_ler',   'relatorio.ler',      'PAINEL',  'Ver dashboards e relatórios.'),
  ('per_relatorio_exp',   'relatorio.exportar', 'PAINEL',  'Exportar relatório.'),
  ('per_permissao_ger',   'permissao.gerenciar','PAINEL',  'Alterar papéis e permissões da equipe Flex.');

-- Administrador master: todas as permissões de Painel e as de escopo AMBAS.
INSERT INTO role_permissions (role_id, permission_id)
  SELECT 'rol_admin_master', id FROM permissions WHERE area IN ('PAINEL', 'AMBAS');

INSERT INTO role_permissions (role_id, permission_id) VALUES
  -- Comercial: ciclo do lead ao contrato, com preço.
  ('rol_comercial', 'per_lead_ler'), ('rol_comercial', 'per_lead_editar'),
  ('rol_comercial', 'per_lead_atribuir'), ('rol_comercial', 'per_cliente_ler'),
  ('rol_comercial', 'per_cliente_editar'), ('rol_comercial', 'per_doc_ler'),
  ('rol_comercial', 'per_doc_sensivel'), ('rol_comercial', 'per_doc_analisar'),
  ('rol_comercial', 'per_preco_ler'), ('rol_comercial', 'per_proposta_ler'),
  ('rol_comercial', 'per_proposta_editar'), ('rol_comercial', 'per_contrato_ler'),
  ('rol_comercial', 'per_contrato_editar'), ('rol_comercial', 'per_relatorio_ler'),
  ('rol_comercial', 'per_usuario_ler'),

  -- Financeiro: cobrança e conciliação, com preço; sem mexer em infraestrutura.
  ('rol_financeiro', 'per_cliente_ler'), ('rol_financeiro', 'per_doc_ler'),
  ('rol_financeiro', 'per_doc_sensivel'), ('rol_financeiro', 'per_preco_ler'),
  ('rol_financeiro', 'per_proposta_ler'), ('rol_financeiro', 'per_contrato_ler'),
  ('rol_financeiro', 'per_fin_ler'), ('rol_financeiro', 'per_fin_editar'),
  ('rol_financeiro', 'per_relatorio_ler'), ('rol_financeiro', 'per_relatorio_exp'),
  ('rol_financeiro', 'per_usuario_ler'),

  -- Suporte: chamado e cliente. Sem preço e sem documento sensível (seção 6.6).
  ('rol_suporte', 'per_cliente_ler'), ('rol_suporte', 'per_doc_ler'),
  ('rol_suporte', 'per_ticket_ler'), ('rol_suporte', 'per_ticket_responder'),
  ('rol_suporte', 'per_infra_ler'), ('rol_suporte', 'per_usuario_ler'),

  -- Técnico: infraestrutura e releases. Sem preço e sem documento sensível.
  ('rol_tecnico', 'per_cliente_ler'), ('rol_tecnico', 'per_infra_ler'),
  ('rol_tecnico', 'per_infra_editar'), ('rol_tecnico', 'per_infra_aprovar'),
  ('rol_tecnico', 'per_ticket_ler'), ('rol_tecnico', 'per_ticket_responder'),
  ('rol_tecnico', 'per_release_ger'), ('rol_tecnico', 'per_usuario_ler'),

  -- Administrador da empresa: tudo o que a Central oferece ao cliente, menos
  -- aceitar contrato (ato do representante legal).
  ('rol_cli_admin', 'per_cadastro_ler'), ('rol_cli_admin', 'per_cadastro_editar'),
  ('rol_cli_admin', 'per_cadastro_solic'), ('rol_cli_admin', 'per_doc_ler'),
  ('rol_cli_admin', 'per_doc_enviar'), ('rol_cli_admin', 'per_contrato_ler'),
  ('rol_cli_admin', 'per_fin_ler'), ('rol_cli_admin', 'per_infra_ler'),
  ('rol_cli_admin', 'per_infra_solicitar'), ('rol_cli_admin', 'per_ticket_ler'),
  ('rol_cli_admin', 'per_ticket_abrir'), ('rol_cli_admin', 'per_usuario_ler'),
  ('rol_cli_admin', 'per_usuario_ger'), ('rol_cli_admin', 'per_acesso_produto'),

  -- Financeiro da empresa.
  ('rol_cli_financeiro', 'per_cadastro_ler'), ('rol_cli_financeiro', 'per_doc_ler'),
  ('rol_cli_financeiro', 'per_doc_enviar'), ('rol_cli_financeiro', 'per_contrato_ler'),
  ('rol_cli_financeiro', 'per_fin_ler'), ('rol_cli_financeiro', 'per_pagamento_ger'),
  ('rol_cli_financeiro', 'per_ticket_ler'), ('rol_cli_financeiro', 'per_ticket_abrir'),

  -- Técnico da empresa.
  ('rol_cli_tecnico', 'per_cadastro_ler'), ('rol_cli_tecnico', 'per_doc_ler'),
  ('rol_cli_tecnico', 'per_infra_ler'), ('rol_cli_tecnico', 'per_infra_solicitar'),
  ('rol_cli_tecnico', 'per_ticket_ler'), ('rol_cli_tecnico', 'per_ticket_abrir'),
  ('rol_cli_tecnico', 'per_acesso_produto'),

  -- Consulta: só leitura.
  ('rol_cli_consulta', 'per_cadastro_ler'), ('rol_cli_consulta', 'per_doc_ler'),
  ('rol_cli_consulta', 'per_contrato_ler'), ('rol_cli_consulta', 'per_fin_ler'),
  ('rol_cli_consulta', 'per_infra_ler'), ('rol_cli_consulta', 'per_ticket_ler'),

  -- Representante legal: aceita contrato e acompanha o essencial.
  ('rol_cli_legal', 'per_cadastro_ler'), ('rol_cli_legal', 'per_doc_ler'),
  ('rol_cli_legal', 'per_contrato_ler'), ('rol_cli_legal', 'per_contrato_aceitar'),
  ('rol_cli_legal', 'per_fin_ler'), ('rol_cli_legal', 'per_ticket_ler');
