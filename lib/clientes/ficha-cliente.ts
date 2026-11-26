/**
 * Leitura da ficha completa do cliente no Painel (seção 6.3; tarefa 3.9).
 *
 * ---------------------------------------------------------------------------
 * O que a seção 6.3 pede e o que existe hoje
 * ---------------------------------------------------------------------------
 * A seção lista nove itens. Três têm dado para mostrar agora: dados
 * cadastrais com contatos e documentos, representante com usuários vinculados,
 * e histórico de atividades e alterações. Os outros seis dependem de tabela
 * que ainda não existe — proposta e contrato (tarefas 3.10 a 3.14),
 * assinatura e condições (fase 5), fatura e pagamento (fase 5),
 * infraestrutura e ambiente (fase 6), chamado e incidente (fase 6), e os
 * links do produto (tarefa 4.13), que ficam junto da infraestrutura por serem
 * o endereço dos ambientes dela.
 *
 * Eles aparecem na ficha como **seção declarada e vazia**, com a tarefa que
 * vai preenchê-la — nunca com número inventado, caixa de "R$ 0,00" ou aba
 * fingindo que a consulta voltou vazia. A seção 14 proíbe simular dado, e
 * "nenhuma fatura" e "faturamento ainda não existe no sistema" são afirmações
 * diferentes para quem decide com a tela na frente.
 *
 * ---------------------------------------------------------------------------
 * Porteiro do backoffice, não repositório
 * ---------------------------------------------------------------------------
 * A ficha atravessa organizações como a fila de interessados: a equipe da
 * Flex abre a ficha de qualquer empresa por dever de ofício. Então o porteiro
 * é `exigirAcessoDeClientes` (escopo `FLEX` + `cliente.ler`), no mesmo desenho
 * de `exigirAcessoDeBackoffice`, e a consulta é crua com todo valor por `?`.
 * Sessão de cliente não passa: `cliente.ler` é permissão de área `PAINEL`.
 *
 * O id da organização vem da URL e é o único dado da requisição que entra na
 * consulta. Nada mais do pedido chega ao SQL.
 *
 * ---------------------------------------------------------------------------
 * Três leituras dentro da ficha pedem a própria permissão
 * ---------------------------------------------------------------------------
 * `cliente.ler` abre a ficha; não abre tudo que a ficha poderia conter:
 *
 *  - **documentos** exigem `documento.ler`, e o nome do arquivo de tipo
 *    sensível exige `documento.sensivel.ler` (a mesma regra de D-139: nome de
 *    arquivo conta história — "procuracao-revogada.pdf");
 *  - **usuários vinculados** exigem `usuario.ler`;
 *  - **CPF do representante** sai sempre mascarado daqui. O número inteiro só
 *    por `revelarCpfDoRepresentante`, que cobra `documento.sensivel.ler` e
 *    registra a leitura.
 *
 * Seção sem permissão vem `disponivel: false` com o motivo, e não some: a
 * pessoa precisa saber que existe documento nesta empresa e que o perfil dela
 * não abre. Se a seção sumisse, a tela mentiria por omissão.
 *
 * ---------------------------------------------------------------------------
 * Toda linha é copiada para objeto novo
 * ---------------------------------------------------------------------------
 * `node:sqlite` devolve linha com protótipo `null` e o React recusa o objeto
 * na fronteira servidor/cliente ("Classes or null prototypes are not
 * supported"). Mesmo defeito medido na ficha do interessado, mesma regra aqui:
 * nada sai desta função sem ter sido copiado campo a campo, já em camelCase.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import {
  eStatusCliente,
  rotuloInternoCliente,
  rotuloPublicoCliente,
  descricaoPublicaCliente,
  transicoesValidasCliente,
  bloqueiaAcessoAoProduto,
  type StatusCliente,
} from '../dominio/cliente-status.ts';
import { eStatusLead, rotuloInterno as rotuloInternoLead, type StatusLead } from '../dominio/lead-status.ts';
import { statusDoDocumento, decisaoDoBanco, type StatusDocumento } from '../dominio/documentos.ts';
import { cpfMascarado, formatarCnpj } from '../dominio/documentos-br.ts';
import { cpfRevelavelPor } from './cpf-representante.ts';

/** Porteiro único da leitura de cliente feita pelo backoffice. */
export function exigirAcessoDeClientes(ctx: Contexto): void {
  exigirEscopo(ctx, 'FLEX');
  exigirPermissao(ctx, 'cliente.ler');
}

// ---------------------------------------------------------------------------
// Tipos da ficha
// ---------------------------------------------------------------------------

/** Bloco que depende de permissão: ou tem conteúdo, ou tem o motivo de não ter. */
export type BlocoRestrito<T> =
  | { disponivel: true; itens: T[] }
  | { disponivel: false; motivo: string };

export type ContatoDoCliente = {
  id: string;
  tipo: string;
  rotuloTipo: string;
  nome: string;
  email: string | null;
  telefone: string | null;
  cargo: string | null;
  observacao: string | null;
  /** Veio copiado do cadastro, e não digitado na ficha. */
  doCadastro: boolean;
};

export type UsuarioVinculado = {
  id: string;
  nome: string;
  email: string;
  cargo: string | null;
  telefone: string | null;
  papel: string;
  papelNome: string;
  principal: boolean;
  ativo: boolean;
  bloqueadoEm: string | null;
  motivoBloqueio: string | null;
  emailConfirmadoEm: string | null;
  ultimoAcessoEm: string | null;
  vinculadoEm: string;
};

export type DocumentoNaFicha = {
  id: string;
  tipoChave: string;
  tipoNome: string;
  sensivel: boolean;
  status: StatusDocumento;
  /**
   * Título do dossiê e nome do arquivo da versão atual. Nulos quando o tipo é
   * sensível e o perfil não tem `documento.sensivel.ler` — o metadado fica, o
   * texto que identifica o conteúdo não.
   */
  titulo: string | null;
  nomeArquivo: string | null;
  versoes: number;
  enviadoEm: string | null;
  decididoEm: string | null;
  /** Cadastro em que o dossiê foi enviado, quando houve um. */
  cadastroId: string | null;
};

export type AtividadeDaFicha = {
  id: string;
  ocorridoEm: string;
  acao: string;
  rotulo: string;
  entidade: string;
  campo: string | null;
  valorAnterior: string | null;
  valorNovo: string | null;
  autor: string;
  autorTipo: string;
  origemArea: string;
};

export type TransicaoDeStatus = {
  id: string;
  de: StatusCliente;
  para: StatusCliente;
  rotuloDe: string;
  rotuloPara: string;
  motivo: string | null;
  notaInterna: string | null;
  autor: string;
  origemArea: string;
  ocorridoEm: string;
};

/** Bloco que uma fase seguinte preenche. Declarado, e vazio de verdade. */
export type SecaoFutura = {
  chave: string;
  titulo: string;
  /** O que vai aparecer aqui, na linguagem de quem usa a ficha. */
  conteudo: string;
  /** Onde o trabalho está previsto, para a tela não prometer prazo. */
  tarefa: string;
};

export type RepresentanteDaFicha = {
  nome: string | null;
  cargo: string | null;
  poderes: string | null;
  /** Sempre mascarado. O número inteiro é `revelarCpfDoRepresentante`. */
  cpfMascarado: string | null;
  /** O perfil desta sessão pode pedir o número inteiro. */
  cpfRevelavel: boolean;
  /** Conta que abriu o cadastro na Central, quando existe. */
  conta: { nome: string; email: string } | null;
};

export type CadastroDeOrigem = {
  id: string;
  protocolo: string | null;
  status: StatusLead;
  rotuloStatus: string;
  enviadoEm: string | null;
  criadoEm: string;
};

export type FichaCliente = {
  id: string;
  razaoSocial: string;
  nomeFantasia: string | null;
  cnpj: string | null;
  cnpjFormatado: string | null;
  inscricaoEstadual: string | null;
  inscricaoMunicipal: string | null;

  status: StatusCliente;
  rotuloStatus: string;
  rotuloStatusPublico: string;
  descricaoStatusPublica: string;
  statusEm: string | null;
  transicoesValidas: StatusCliente[];
  /** Estado em que o acesso ao sistema de leilões fica barrado (seção 7). */
  acessoAoProdutoBloqueado: boolean;

  /** `null` enquanto a empresa não foi promovida (tarefa 3.8). */
  clienteDesde: string | null;
  promovido: boolean;
  criadoEm: string;
  atualizadoEm: string;

  cep: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;

  site: string | null;
  emailGeral: string | null;
  telefoneGeral: string | null;
  observacaoInterna: string | null;

  representante: RepresentanteDaFicha;
  cadastroDeOrigem: CadastroDeOrigem | null;

  contatos: ContatoDoCliente[];
  usuarios: BlocoRestrito<UsuarioVinculado>;
  documentos: BlocoRestrito<DocumentoNaFicha>;

  historicoStatus: TransicaoDeStatus[];
  atividades: AtividadeDaFicha[];
  /** Houve mais atividade do que o limite pedido: a lista está cortada. */
  atividadesCortadas: boolean;

  secoesFuturas: SecaoFutura[];
};

// ---------------------------------------------------------------------------
// Rótulos
// ---------------------------------------------------------------------------

const ROTULO_CONTATO: Record<string, string> = {
  REPRESENTANTE_LEGAL: 'Representante legal',
  COMERCIAL: 'Comercial',
  FINANCEIRO: 'Financeiro',
  TECNICO: 'Técnico',
  OUTRO: 'Outro contato',
};

export function tipoContatoClienteRotulo(valor: string): string {
  return ROTULO_CONTATO[valor] ?? 'Outro contato';
}

/**
 * Rótulo das ações que a ficha já é capaz de mostrar.
 *
 * Ação fora do mapa aparece com a própria chave (`lead.status.mudou`), e isso
 * é melhor que esconder a linha: a trilha é append-only e cresce com cada
 * fase, então uma ficha que só mostrasse o que este mapa conhece esconderia
 * atividade real. A chave crua é feia e verdadeira.
 */
const ROTULO_ACAO: Record<string, string> = {
  'cliente.promovido': 'Empresa promovida a cliente',
  'cliente.status.alterado': 'Estado do cliente alterado',
  'cliente.ficha.atualizada': 'Ficha cadastral atualizada',
  'cliente.cpf_representante.revelado': 'CPF do representante consultado',
  'lead.criado': 'Cadastro iniciado',
  'lead.enviado': 'Cadastro enviado',
  'lead.status.mudou': 'Etapa do cadastro alterada',
  'lead.classificado': 'Interessado classificado',
  'lead.atribuido': 'Responsável comercial definido',
  'lead.liberado': 'Responsável comercial liberado',
  'lead.origem.registrada': 'Origem e campanha registradas',
  'lead.previsao.definida': 'Previsão de fechamento definida',
  'lead.empresa.atualizada': 'Dados da empresa atualizados',
  'documento.enviado': 'Documento enviado',
  'documento.analisado': 'Documento analisado',
  'documento.baixado': 'Documento aberto',
  'pendencia.aberta': 'Complementação solicitada',
  'pendencia.resolvida': 'Complementação resolvida',
  'login.sucesso': 'Entrada na plataforma',
  'senha.alterada': 'Senha alterada',
};

export function rotuloDaAcao(acao: string): string {
  return ROTULO_ACAO[acao] ?? acao;
}

/**
 * Os blocos da seção 6.3 que ainda não têm dado nenhum no sistema.
 *
 * A lista é fixa e escrita à mão de propósito: ela é a diferença entre "está
 * vazio" e "ainda não existe", e essa diferença é decisão de produto, não
 * cálculo. Quando a fase chegar, o bloco sai desta lista e entra na ficha com
 * dado real — e o teste que conta os blocos falha, cobrando a troca.
 */
export const SECOES_FUTURAS: readonly SecaoFutura[] = [
  {
    chave: 'propostas',
    titulo: 'Propostas e contratos',
    conteudo:
      'Propostas montadas para esta empresa, versões, contratos, aditivos e aceites.',
    tarefa: 'tarefas 3.10 a 3.14 (propostas e contratos) e 4.10 (aceite na Central)',
  },
  {
    chave: 'assinatura',
    titulo: 'Assinatura e condições comerciais',
    conteudo:
      'Mensalidade, itens adicionais, vencimento, reajuste e fidelidade, derivados do contrato aprovado.',
    tarefa: 'tarefa 5.3 (assinatura derivada do contrato)',
  },
  {
    chave: 'financeiro',
    titulo: 'Faturas e pagamentos',
    conteudo:
      'Faturas, pagamentos, tentativas de cobrança, inadimplência e histórico financeiro.',
    tarefa: 'tarefas 5.4 a 5.7 e 5.10 (financeiro interno)',
  },
  {
    chave: 'infraestrutura',
    titulo: 'Infraestrutura e ambientes',
    conteudo:
      'Provedor, região, ambientes, domínios, versão instalada, janelas de manutenção e links de front-end, back-end e homologação.',
    tarefa: 'tarefas 6.3 e 6.4 (inventário e infraestrutura contratada) e 4.13 (acesso ao produto)',
  },
  {
    chave: 'suporte',
    titulo: 'Chamados e incidentes',
    conteudo: 'Chamados abertos, histórico de atendimento, incidentes e comunicados enviados.',
    tarefa: 'tarefas 6.12 e 6.13 (chamados na Central e fila no Painel)',
  },
] as const;

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

type OrganizacaoBruta = {
  id: string;
  razao_social: string;
  nome_fantasia: string | null;
  cnpj: string | null;
  status: string;
  status_em: string | null;
  cliente_desde: string | null;
  lead_origem_id: string | null;
  inscricao_estadual: string | null;
  inscricao_municipal: string | null;
  cep: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  site: string | null;
  email_geral: string | null;
  telefone_geral: string | null;
  representante_nome: string | null;
  representante_cargo: string | null;
  representante_poderes: string | null;
  observacao_interna: string | null;
  criado_em: string;
  atualizado_em: string;
};

const COLUNAS_ORGANIZACAO = `id, razao_social, nome_fantasia, cnpj, status, status_em,
         cliente_desde, lead_origem_id, inscricao_estadual, inscricao_municipal,
         cep, logradouro, numero, complemento, bairro, cidade, uf,
         site, email_geral, telefone_geral,
         representante_nome, representante_cargo, representante_poderes,
         observacao_interna, criado_em, atualizado_em`;

export const LIMITE_ATIVIDADES = 30;

/**
 * A empresa, confirmada pelo porteiro do backoffice.
 *
 * Existe à parte da ficha inteira pelo mesmo motivo de `organizacaoDoLead`: as
 * ações de escrita precisam exatamente disto — o id confirmado — e nada mais.
 */
export function organizacaoDaFicha(
  db: Banco,
  ctx: Contexto,
  organizacaoId: string,
): { id: string } | null {
  exigirAcessoDeClientes(ctx);
  if (typeof organizacaoId !== 'string' || organizacaoId === '') return null;
  const linha = db.one<{ id: string }>(
    'SELECT id FROM organizations WHERE id = ? AND excluido_em IS NULL',
    [organizacaoId],
  );
  return linha ? { id: linha.id } : null;
}

/**
 * A ficha inteira. `null` quando a empresa não existe, foi excluída, ou o id é
 * lixo — a tela responde a mesma coisa nos três casos, porque distinguir "não
 * existe" de "existe e você não devia saber" é o que vaza informação.
 */
export function fichaDoCliente(
  db: Banco,
  ctx: Contexto,
  organizacaoId: string,
  opcoes?: { limiteAtividades?: number },
): FichaCliente | null {
  exigirAcessoDeClientes(ctx);
  if (typeof organizacaoId !== 'string' || organizacaoId === '') return null;

  const org = db.one<OrganizacaoBruta>(
    `SELECT ${COLUNAS_ORGANIZACAO} FROM organizations WHERE id = ? AND excluido_em IS NULL`,
    [organizacaoId],
  );
  if (!org) return null;

  // Estado fora do catálogo levanta, mesmo critério de `clienteDaEquipe`: a
  // ficha é a tela em que a pessoa muda o estado, e decidir sobre um estado
  // que o domínio não entende é pior que ver o erro.
  if (!eStatusCliente(org.status)) {
    throw new Error(`Status de cliente desconhecido no banco: ${String(org.status)}`);
  }
  const status: StatusCliente = org.status;

  return {
    id: org.id,
    razaoSocial: org.razao_social,
    nomeFantasia: org.nome_fantasia,
    cnpj: org.cnpj,
    cnpjFormatado: org.cnpj ? formatarCnpj(org.cnpj) : null,
    inscricaoEstadual: org.inscricao_estadual,
    inscricaoMunicipal: org.inscricao_municipal,

    status,
    rotuloStatus: rotuloInternoCliente(status),
    rotuloStatusPublico: rotuloPublicoCliente(status),
    descricaoStatusPublica: descricaoPublicaCliente(status),
    statusEm: org.status_em,
    transicoesValidas: [...transicoesValidasCliente(status)],
    acessoAoProdutoBloqueado: bloqueiaAcessoAoProduto(status),

    clienteDesde: org.cliente_desde,
    promovido: org.cliente_desde !== null,
    criadoEm: org.criado_em,
    atualizadoEm: org.atualizado_em,

    cep: org.cep,
    logradouro: org.logradouro,
    numero: org.numero,
    complemento: org.complemento,
    bairro: org.bairro,
    cidade: org.cidade,
    uf: org.uf,

    site: org.site,
    emailGeral: org.email_geral,
    telefoneGeral: org.telefone_geral,
    observacaoInterna: org.observacao_interna,

    representante: representanteDaFicha(db, ctx, org),
    cadastroDeOrigem: cadastroDeOrigem(db, org.lead_origem_id, org.id),

    contatos: contatosDoCliente(db, org.id),
    usuarios: usuariosVinculados(db, ctx, org.id),
    documentos: documentosDaFicha(db, ctx, org.id),

    historicoStatus: historicoDeStatusDaFicha(db, org.id),
    ...atividadesDaFicha(db, org.id, opcoes?.limiteAtividades ?? LIMITE_ATIVIDADES),

    secoesFuturas: SECOES_FUTURAS.map((s) => ({ ...s })),
  };
}

/**
 * O representante, com o CPF lido do cadastro de origem e **sempre** mascarado.
 *
 * O número mora em `leads.representante_cpf` e não foi copiado para a ficha
 * (decisão 2 de `011_clientes.sql`): duplicar dado pessoal dobra a superfície
 * de exposição. Nome, cargo e poderes vêm da ficha, que é o que a equipe
 * corrige; o CPF vem do cadastro, que é o que a empresa declarou.
 */
function representanteDaFicha(
  db: Banco,
  ctx: Contexto,
  org: OrganizacaoBruta,
): RepresentanteDaFicha {
  const lead = org.lead_origem_id
    ? db.one<{
        representante_cpf: string | null;
        representante_user_id: string | null;
      }>(
        `SELECT representante_cpf, representante_user_id
           FROM leads WHERE id = ? AND organization_id = ?`,
        [org.lead_origem_id, org.id],
      )
    : null;

  const contaBruta = lead?.representante_user_id
    ? db.one<{ nome: string; email: string }>(
        'SELECT nome, email FROM users WHERE id = ? AND excluido_em IS NULL',
        [lead.representante_user_id],
      )
    : null;

  return {
    nome: org.representante_nome,
    cargo: org.representante_cargo,
    poderes: org.representante_poderes,
    cpfMascarado: lead?.representante_cpf ? cpfMascarado(lead.representante_cpf) : null,
    cpfRevelavel: cpfRevelavelPor(ctx),
    // Cópia campo a campo: linha de `node:sqlite` tem protótipo `null` e o
    // React a recusa na fronteira servidor/cliente.
    conta: contaBruta ? { nome: contaBruta.nome, email: contaBruta.email } : null,
  };
}

function cadastroDeOrigem(
  db: Banco,
  leadId: string | null,
  organizacaoId: string,
): CadastroDeOrigem | null {
  if (!leadId) return null;
  const lead = db.one<{
    id: string;
    protocolo: string | null;
    status: string;
    enviado_em: string | null;
    criado_em: string;
  }>(
    `SELECT id, protocolo, status, enviado_em, criado_em
       FROM leads
      WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
    [leadId, organizacaoId],
  );
  if (!lead) return null;
  if (!eStatusLead(lead.status)) {
    throw new Error(`Status de lead desconhecido no banco: ${String(lead.status)}`);
  }
  return {
    id: lead.id,
    protocolo: lead.protocolo,
    status: lead.status,
    rotuloStatus: rotuloInternoLead(lead.status),
    enviadoEm: lead.enviado_em,
    criadoEm: lead.criado_em,
  };
}

function contatosDoCliente(db: Banco, organizacaoId: string): ContatoDoCliente[] {
  const linhas = db.query<{
    id: string;
    tipo: string;
    nome: string;
    email: string | null;
    telefone: string | null;
    cargo: string | null;
    observacao: string | null;
    origem_lead_contato_id: string | null;
  }>(
    `SELECT id, tipo, nome, email, telefone, cargo, observacao, origem_lead_contato_id
       FROM organization_contatos
      WHERE organization_id = ? AND excluido_em IS NULL
      ORDER BY CASE tipo
                 WHEN 'REPRESENTANTE_LEGAL' THEN 1
                 WHEN 'COMERCIAL' THEN 2
                 WHEN 'FINANCEIRO' THEN 3
                 WHEN 'TECNICO' THEN 4
                 ELSE 5
               END,
               nome COLLATE NOCASE ASC`,
    [organizacaoId],
  );
  return linhas.map((c) => ({
    id: c.id,
    tipo: c.tipo,
    rotuloTipo: tipoContatoClienteRotulo(c.tipo),
    nome: c.nome,
    email: c.email,
    telefone: c.telefone,
    cargo: c.cargo,
    observacao: c.observacao,
    doCadastro: c.origem_lead_contato_id !== null,
  }));
}

export const MOTIVO_SEM_USUARIOS =
  'Seu perfil não inclui a permissão de ver usuários. A empresa pode ter usuários vinculados que esta tela não mostra.';

export const MOTIVO_SEM_DOCUMENTOS =
  'Seu perfil não inclui a permissão de ver documentos. A empresa pode ter documentos enviados que esta tela não mostra.';

/**
 * Usuários da empresa, com papel, estado da conta e último acesso (seção 6.3).
 *
 * Só vínculo vivo (`revogado_em IS NULL`): quem foi desvinculado não é usuário
 * desta empresa, e mostrá-lo como se fosse é dizer que alguém tem acesso que
 * não tem. O histórico de vínculo é da fase 4, onde revogar passa a ser ação
 * da Central.
 */
function usuariosVinculados(
  db: Banco,
  ctx: Contexto,
  organizacaoId: string,
): BlocoRestrito<UsuarioVinculado> {
  if (!pode(ctx, 'usuario.ler')) {
    return { disponivel: false, motivo: MOTIVO_SEM_USUARIOS };
  }
  const linhas = db.query<{
    id: string;
    nome: string;
    email: string;
    cargo: string | null;
    telefone: string | null;
    ativo: number;
    bloqueado_em: string | null;
    motivo_bloqueio: string | null;
    email_confirmado_em: string | null;
    ultimo_acesso_em: string | null;
    papel: string;
    papel_nome: string;
    principal: number;
    vinculado_em: string;
  }>(
    `SELECT u.id, u.nome, u.email, u.cargo, u.telefone, u.ativo,
            u.bloqueado_em, u.motivo_bloqueio, u.email_confirmado_em, u.ultimo_acesso_em,
            r.chave AS papel, r.nome AS papel_nome,
            m.principal, m.criado_em AS vinculado_em
       FROM memberships m
       JOIN users u ON u.id = m.user_id
       JOIN roles r ON r.id = m.role_id
      WHERE m.organization_id = ? AND m.revogado_em IS NULL AND u.excluido_em IS NULL
      ORDER BY m.principal DESC, u.nome COLLATE NOCASE ASC`,
    [organizacaoId],
  );
  return {
    disponivel: true,
    itens: linhas.map((u) => ({
      id: u.id,
      nome: u.nome,
      email: u.email,
      cargo: u.cargo,
      telefone: u.telefone,
      papel: u.papel,
      papelNome: u.papel_nome,
      principal: u.principal === 1,
      ativo: u.ativo === 1,
      bloqueadoEm: u.bloqueado_em,
      motivoBloqueio: u.motivo_bloqueio,
      emailConfirmadoEm: u.email_confirmado_em,
      ultimoAcessoEm: u.ultimo_acesso_em,
      vinculadoEm: u.vinculado_em,
    })),
  };
}

/**
 * Documentos da empresa, em resumo: um item por dossiê, com o estado da versão
 * atual.
 *
 * A ficha do cliente **não** decide documento — quem aprova, recusa e pede
 * reenvio é a tela de análise do cadastro (tarefa 3.6b), que já existe e é
 * para onde a ficha aponta. Aqui a pergunta é outra: "a documentação desta
 * empresa está em ordem?".
 *
 * Diferente da análise, este leitor **não** recorta por cadastro: na ficha do
 * cliente a pergunta é da empresa, não de um cadastro — e o dossiê do cadastro
 * anterior é documento desta empresa. O recorte por cadastro é o certo na
 * análise e seria errado aqui.
 */
function documentosDaFicha(
  db: Banco,
  ctx: Contexto,
  organizacaoId: string,
): BlocoRestrito<DocumentoNaFicha> {
  if (!pode(ctx, 'documento.ler')) {
    return { disponivel: false, motivo: MOTIVO_SEM_DOCUMENTOS };
  }
  const podeSensivel = pode(ctx, 'documento.sensivel.ler');

  const linhas = db.query<{
    id: string;
    lead_id: string | null;
    titulo: string | null;
    tipo_chave: string;
    tipo_nome: string;
    sensivel: number;
    ordem: number;
    versao_id: string | null;
    nome_original: string | null;
    decisao: string | null;
    decidido_em: string | null;
    enviado_em: string | null;
    versoes: number;
  }>(
    `SELECT d.id, d.lead_id, d.titulo,
            t.chave AS tipo_chave, t.nome AS tipo_nome, t.sensivel, t.ordem,
            v.id AS versao_id, v.nome_original, v.decisao, v.decidido_em, v.enviado_em,
            (SELECT COUNT(*) FROM documento_versoes WHERE documento_id = d.id) AS versoes
       FROM documentos d
       JOIN tipos_documento t ON t.id = d.tipo_documento_id
       LEFT JOIN documento_versoes v ON v.documento_id = d.id AND v.atual = 1
      WHERE d.organization_id = ? AND d.excluido_em IS NULL
      ORDER BY t.ordem, t.nome, d.criado_em`,
    [organizacaoId],
  );

  return {
    disponivel: true,
    itens: linhas.map((d) => {
      const sensivel = d.sensivel === 1;
      // Mesma regra de D-139: o nome do arquivo conta história que o metadado
      // não conta ("procuracao-revogada.pdf"), então ele é parte do conteúdo
      // sensível, não do envelope.
      const mostrarTexto = !sensivel || podeSensivel;
      return {
        id: d.id,
        tipoChave: d.tipo_chave,
        tipoNome: d.tipo_nome,
        sensivel,
        // `versao_id` nulo é dossiê sem versão atual (AUSENTE); versão atual
        // com `decisao` nula é PENDENTE. Distinguir os dois é o que separa
        // "nunca enviou nada" de "enviou e ninguém analisou" — e foi assim que
        // o primeiro rascunho desta consulta errou, lendo só `decisao`.
        status: statusDoDocumento(
          d.versao_id === null ? null : { decisao: decisaoDoBanco(d.decisao) },
        ),
        titulo: mostrarTexto ? d.titulo : null,
        nomeArquivo: mostrarTexto ? d.nome_original : null,
        versoes: Number(d.versoes ?? 0),
        enviadoEm: d.enviado_em,
        decididoEm: d.decidido_em,
        cadastroId: d.lead_id,
      };
    }),
  };
}

function historicoDeStatusDaFicha(db: Banco, organizacaoId: string): TransicaoDeStatus[] {
  const linhas = db.query<{
    id: string;
    de: string;
    para: string;
    motivo: string | null;
    nota_interna: string | null;
    ator_nome: string | null;
    origem_area: string;
    ocorrido_em: string;
  }>(
    `SELECT id, de, para, motivo, nota_interna, ator_nome, origem_area, ocorrido_em
       FROM organization_status_transicoes
      WHERE organization_id = ?
      ORDER BY ocorrido_em DESC, id DESC`,
    [organizacaoId],
  );
  return linhas
    .filter((l) => eStatusCliente(l.de) && eStatusCliente(l.para))
    .map((l) => ({
      id: l.id,
      de: l.de as StatusCliente,
      para: l.para as StatusCliente,
      rotuloDe: rotuloInternoCliente(l.de as StatusCliente),
      rotuloPara: rotuloInternoCliente(l.para as StatusCliente),
      motivo: l.motivo,
      notaInterna: l.nota_interna,
      autor: l.ator_nome ?? 'Sistema',
      origemArea: l.origem_area,
      ocorridoEm: l.ocorrido_em,
    }));
}

/**
 * Histórico de atividades e alterações da empresa (seção 6.3, último item).
 *
 * É a trilha de `audit_log` recortada por `organization_id` — nunca por
 * entidade, porque a pergunta da ficha é "o que aconteceu com esta empresa", e
 * a resposta inclui documento enviado, etapa movida, estado alterado e login
 * da conta dela.
 *
 * **O que esta lista não pode conter é dado sensível**, porque `cliente.ler`
 * é de todos os cinco papéis da Flex e `auditoria.ler` só do administrador
 * master. Hoje o único valor sensível que poderia aparecer num par
 * anterior/novo é o CPF, e `dados-empresa.ts` já grava `'informado'` em vez do
 * número. O teste `cpf nunca aparece na lista de atividades` guarda essa
 * invariante: se um dia alguém auditar o CPF por valor, o teste falha aqui, no
 * lugar em que o vazamento apareceria.
 */
function atividadesDaFicha(
  db: Banco,
  organizacaoId: string,
  limite: number,
): { atividades: AtividadeDaFicha[]; atividadesCortadas: boolean } {
  const teto = Math.min(Math.max(Math.trunc(limite), 1), 200);
  // Um a mais que o pedido: é como se sabe que há mais sem contar a tabela
  // inteira. Mesmo truque do histórico de interações (D-113).
  const linhas = db.query<{
    id: string;
    ocorrido_em: string;
    acao: string;
    entidade: string;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    ator_nome: string | null;
    ator_email: string | null;
    ator_tipo: string;
    origem_area: string;
  }>(
    `SELECT id, ocorrido_em, acao, entidade, campo, valor_anterior, valor_novo,
            ator_nome, ator_email, ator_tipo, origem_area
       FROM audit_log
      WHERE organization_id = ?
      ORDER BY ocorrido_em DESC, id DESC
      LIMIT ?`,
    [organizacaoId, teto + 1],
  );

  const cortadas = linhas.length > teto;
  return {
    atividades: linhas.slice(0, teto).map((l) => ({
      id: l.id,
      ocorridoEm: l.ocorrido_em,
      acao: l.acao,
      rotulo: rotuloDaAcao(l.acao),
      entidade: l.entidade,
      campo: l.campo,
      valorAnterior: l.valor_anterior,
      valorNovo: l.valor_novo,
      autor: l.ator_nome ?? l.ator_email ?? (l.ator_tipo === 'SISTEMA' ? 'Sistema' : 'Anônimo'),
      autorTipo: l.ator_tipo,
      origemArea: l.origem_area,
    })),
    atividadesCortadas: cortadas,
  };
}
