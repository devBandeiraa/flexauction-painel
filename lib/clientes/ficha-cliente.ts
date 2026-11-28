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
import { ACAO_CLIENTE } from './gestao-cliente.ts';
import { ACAO_CPF_REPRESENTANTE } from './cpf-representante.ts';
import { ACAO_CADASTRO } from '../cadastro/conta-representante.ts';
import { ACAO_CONFIRMACAO } from '../cadastro/confirmacao-email.ts';
import { ACAO_EMPRESA } from '../cadastro/dados-empresa.ts';
import { ACAO_QUESTIONARIO } from '../cadastro/questionario.ts';
import { ACAO_ENVIO } from '../cadastro/envio.ts';
import { ACAO_COMPLEMENTACAO } from '../cadastro/complementacao.ts';
import { ACAO_SITUACAO } from '../cadastro/situacao-cnpj.ts';
import { ACAO_SOLICITACAO } from '../cadastro/solicitacoes-cadastrais.ts';
import { ACAO_CRM } from '../crm/gestao-lead.ts';
import { ACAO_FUNIL } from '../crm/funil.ts';
import { ACAO_INTERACAO } from '../crm/interacoes.ts';
import { ACAO_DOCUMENTO } from '../documentos/upload.ts';
import { ACAO_ANALISE } from '../documentos/analise.ts';
import { ACAO_ACESSO_AUDITORIA } from '../documentos/acesso.ts';
import { ACAO as ACAO_AUTENTICACAO } from '../auditoria.ts';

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
  entidadeId: string | null;
  /**
   * O que mudou, e de que para quê. Nulos quando o perfil não pode ver o
   * valor daquela entidade — e aí `valoresRestritos` é `true`, para a tela
   * dizer "alteração registrada, detalhe restrito ao seu perfil" em vez de
   * mostrar um vazio que parece defeito.
   */
  campo: string | null;
  valorAnterior: string | null;
  valorNovo: string | null;
  valoresRestritos: boolean;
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
  /**
   * A empresa nasceu de um cadastro público e **este** perfil não abre
   * cadastro (`lead.ler`).
   *
   * Existe porque nulo em `cadastroDeOrigem` e em `representante.cpfMascarado`
   * significa duas coisas diferentes — "não há cadastro por trás desta empresa"
   * e "há, e o seu perfil não o abre" — e a tela que trata as duas igual mente
   * por omissão: ela anunciaria "o cadastro não informou o CPF" a quem só não
   * tem permissão de ver o cadastro. O que isto conta é um metadado de uma
   * empresa cuja ficha a pessoa já abriu, e custa menos que a frase errada.
   */
  cadastroRestrito: boolean;
  /**
   * O cadastro ganho desta empresa que **ainda** pode promovê-la (tarefa 3.9c).
   *
   * `cadastroDeOrigem` responde "de onde esta ficha de cliente veio", e só
   * existe depois da promoção — `lead_origem_id` é escrito nela. Antes dela
   * esse campo é nulo em toda empresa, inclusive nas que têm cadastro ganho
   * esperando. O controle de estado leu esse nulo e afirmou "não há cadastro
   * de origem ligado a esta empresa" na única tela em que a pessoa precisava
   * do caminho contrário — a frase era falsa e o caminho sumia.
   *
   * Então são duas perguntas e dois campos. Este responde "por onde se
   * promove", é nulo quando a empresa já foi promovida (não há o que
   * promover), e segue a mesma regra de permissão do outro: sem `lead.ler`
   * vem nulo, e `cadastroRestrito` é quem distingue restrição de ausência.
   */
  cadastroPromovivel: CadastroDeOrigem | null;
  /**
   * Há cadastro ganho por onde promover, e **este** perfil não o abre.
   *
   * O par de `cadastroPromovivel` que `cadastroRestrito` é de
   * `cadastroDeOrigem`: dois nulos diferentes, duas frases diferentes.
   *
   * Nasceu separado depois de uma revisão independente: a primeira versão
   * desta tarefa alargou `cadastroRestrito` para cobrir os dois casos, e as
   * quatro telas que já o liam com o sentido antigo passaram a dizer coisas
   * falsas — a pior delas, "Registrado no cadastro de origem, que o seu perfil
   * não abre", afirmava existir um CPF que podia não existir, numa empresa sem
   * cadastro de origem nenhum. Campo novo não se cria alargando campo velho.
   */
  promocaoRestrita: boolean;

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
  // Mantido pela própria empresa, na Central (seção 5.2, tarefa 4.6).
  ADMINISTRATIVO: 'Administrativo',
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
 * **As chaves vêm das constantes de cada módulo, nunca digitadas aqui.** A
 * primeira versão deste mapa tinha vinte chaves escritas à mão e **dez não
 * existiam** — `lead.status.mudou` em vez de `lead.etapa.alterada`,
 * `documento.analisado` em vez de `documento.analise.decidida`,
 * `pendencia.aberta` em vez de `cadastro.complementacao.solicitada`. O efeito
 * era pior que a falta do rótulo: a ficha prometia texto legível e entregava
 * chave de banco justamente nas atividades mais frequentes. Achado na revisão
 * independente. Com a constante importada, o renome da ação quebra a
 * compilação em vez de apagar o rótulo em silêncio.
 *
 * Ação fora do mapa aparece com a própria chave, e isso continua certo: a
 * trilha é append-only e cresce com cada fase, então uma ficha que só
 * mostrasse o que este mapa conhece esconderia atividade real. A chave crua é
 * feia e verdadeira.
 */
const ROTULO_ACAO: Record<string, string> = {
  [ACAO_CLIENTE.promovido]: 'Empresa promovida a cliente',
  [ACAO_CLIENTE.statusAlterado]: 'Estado do cliente alterado',
  [ACAO_CLIENTE.fichaAtualizada]: 'Ficha cadastral atualizada',
  [ACAO_CPF_REPRESENTANTE]: 'CPF do representante consultado',

  [ACAO_CADASTRO.contaCriada]: 'Conta do representante criada',
  [ACAO_CADASTRO.leadAberto]: 'Cadastro iniciado',
  [ACAO_CADASTRO.consentimento]: 'Consentimento do aviso de privacidade registrado',
  [ACAO_CONFIRMACAO.confirmado]: 'E-mail do representante confirmado',
  [ACAO_EMPRESA.salvo]: 'Dados da empresa salvos',
  [ACAO_EMPRESA.contatoSalvo]: 'Contato do cadastro salvo',
  [ACAO_EMPRESA.contatoRemovido]: 'Contato do cadastro removido',
  [ACAO_QUESTIONARIO.salvo]: 'Questionário de dimensionamento salvo',
  [ACAO_SITUACAO]: 'Situação cadastral do CNPJ consultada',
  [ACAO_ENVIO.enviado]: 'Cadastro enviado para análise',

  [ACAO_CRM.classificado]: 'Interessado classificado',
  [ACAO_CRM.atribuido]: 'Responsável comercial definido',
  [ACAO_CRM.liberado]: 'Responsável comercial liberado',
  [ACAO_CRM.origemRegistrada]: 'Origem e campanha registradas',
  [ACAO_FUNIL.etapaAlterada]: 'Etapa do funil alterada',
  [ACAO_FUNIL.previsaoAlterada]: 'Previsão de fechamento alterada',
  [ACAO_INTERACAO.registrada]: 'Interação registrada',
  [ACAO_INTERACAO.tarefaAlterada]: 'Tarefa alterada',
  [ACAO_INTERACAO.excluida]: 'Interação excluída',

  [ACAO_DOCUMENTO.enviado]: 'Documento enviado',
  [ACAO_ANALISE.decidida]: 'Documento analisado',
  [ACAO_ANALISE.pendenciaDispensada]: 'Pendência de documento dispensada',
  [ACAO_ACESSO_AUDITORIA.visualizado]: 'Documento visualizado',
  [ACAO_ACESSO_AUDITORIA.baixado]: 'Documento baixado',
  [ACAO_COMPLEMENTACAO.solicitada]: 'Complementação solicitada',
  [ACAO_COMPLEMENTACAO.respondida]: 'Complementação respondida',
  [ACAO_COMPLEMENTACAO.resolvida]: 'Complementação resolvida',
  [ACAO_COMPLEMENTACAO.cancelada]: 'Complementação cancelada',
  [ACAO_COMPLEMENTACAO.statusLead]: 'Etapa do cadastro ajustada pela complementação',

  [ACAO_SOLICITACAO.pedida]: 'Alteração de dado sensível solicitada',
  [ACAO_SOLICITACAO.cancelada]: 'Pedido de alteração cancelado pela empresa',
  [ACAO_SOLICITACAO.aprovada]: 'Pedido de alteração aprovado',
  [ACAO_SOLICITACAO.recusada]: 'Pedido de alteração recusado',
  [ACAO_SOLICITACAO.aplicada]: 'Dado sensível alterado após aprovação',

  [ACAO_AUTENTICACAO.loginSucesso]: 'Entrada na plataforma',
  [ACAO_AUTENTICACAO.senhaAlterada]: 'Senha alterada',
  [ACAO_AUTENTICACAO.senhaResetConcluido]: 'Senha redefinida',
  [ACAO_AUTENTICACAO.permissaoAlterada]: 'Permissão alterada',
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
    // Os links de front-end, back-end e homologação saíram desta lista na
    // tarefa 4.13: eles têm cartão próprio nesta ficha. O que falta aqui é o
    // inventário do ambiente, que é da fase 6.
    conteudo:
      'Provedor, região, ambientes, domínios, versão instalada e janelas de manutenção.',
    tarefa: 'tarefas 6.3 e 6.4 (inventário e infraestrutura contratada)',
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
    cadastroDeOrigem: cadastroDeOrigem(db, ctx, org.lead_origem_id, org.id),
    cadastroPromovivel: org.cliente_desde ? null : cadastroPromovivel(db, ctx, org.id),
    // `cadastroRestrito` fala do cadastro **de origem**, e continua falando só
    // dele: quatro telas o leem com esse sentido desde a 3.9b.
    cadastroRestrito: org.lead_origem_id !== null && !podeVerCadastro(ctx),
    promocaoRestrita:
      !org.cliente_desde && !podeVerCadastro(ctx) && temCadastroGanho(db, org.id),

    contatos: contatosDoCliente(db, org.id),
    usuarios: usuariosVinculados(db, ctx, org.id),
    documentos: documentosDaFicha(db, ctx, org.id),

    historicoStatus: historicoDeStatusDaFicha(db, org.id),
    ...atividadesDaFicha(db, ctx, org.id, opcoes?.limiteAtividades ?? LIMITE_ATIVIDADES),

    secoesFuturas: SECOES_FUTURAS.map((s) => ({ ...s })),
  };
}

/**
 * O que a ficha pode contar sobre o **cadastro** que originou a empresa.
 *
 * `cliente.ler` abre a ficha do cliente; o dado do cadastro é guardado por
 * `lead.ler` em todo o resto do projeto (`exigirAcessoDeBackoffice`). E os
 * papéis semeados separam as duas: Suporte, Técnico e Financeiro têm
 * `cliente.ler` e **não** têm `lead.ler`.
 *
 * Sem esta conferência, `/admin/clientes/<id>` era a porta lateral para a
 * ficha do interessado: protocolo, etapa do cadastro, CPF mascarado e a
 * trilha inteira do lead chegavam a quem `fichaDoInteressado` recusa. Achado
 * na revisão independente, com a empresa nunca promovida como cenário — ali a
 * ficha do cliente é, na prática, a ficha de um interessado.
 */
function podeVerCadastro(ctx: Contexto): boolean {
  return pode(ctx, 'lead.ler');
}

/**
 * O representante, com o CPF lido do cadastro de origem e **sempre** mascarado.
 *
 * O número mora em `leads.representante_cpf` e não foi copiado para a ficha
 * (decisão 2 de `011_clientes.sql`): duplicar dado pessoal dobra a superfície
 * de exposição. Nome, cargo e poderes vêm da ficha, que é o que a equipe
 * corrige; o CPF vem do cadastro, que é o que a empresa declarou.
 *
 * ---------------------------------------------------------------------------
 * Duas permissões diferentes, para dois dados diferentes
 * ---------------------------------------------------------------------------
 * **O CPF é governado por quem pode revelá-lo**, e a máscara acompanha o
 * número: `cpfRevelavelPor(ctx, 'FICHA_CLIENTE')`, que soma `cliente.ler` e
 * `documento.sensivel.ler` (D-175). **A conta da Central continua atrás de
 * `lead.ler`**, como todo o resto do cadastro (D-173).
 *
 * Antes as duas dependiam de `lead.ler`, e isso produzia um defeito real:
 * FINANCEIRO tem `cliente.ler` e `documento.sensivel.ler` e **não** tem
 * `lead.ler`, então a ficha escrevia "registrado no cadastro de origem, que o
 * seu perfil não abre" e escondia o botão — enquanto
 * `revelarCpfDoRepresentante` entregava o número para ele, como a tarefa 3.9
 * fixou em dois testes. A tela negava o que o servidor concedia, e a leitura
 * auditável acontecia por um caminho que a interface dizia não existir: ninguém
 * procuraria na trilha uma revelação que a tela chama de impossível. Achado na
 * revisão independente, com o cenário executado.
 */
function representanteDaFicha(
  db: Banco,
  ctx: Contexto,
  org: OrganizacaoBruta,
): RepresentanteDaFicha {
  const verCadastro = podeVerCadastro(ctx);
  const verCpf = cpfRevelavelPor(ctx, 'FICHA_CLIENTE');

  const lead =
    org.lead_origem_id && (verCadastro || verCpf)
      ? db.one<{
          representante_cpf: string | null;
          representante_user_id: string | null;
        }>(
          // `excluido_em IS NULL` junto da organização: sem ele a ficha
          // anunciava CPF registrado num cadastro que ela mesma dizia não
          // existir, e o botão de revelar caía em laço. Achado na revisão.
          `SELECT representante_cpf, representante_user_id
           FROM leads WHERE id = ? AND organization_id = ? AND excluido_em IS NULL`,
          [org.lead_origem_id, org.id],
        )
      : null;

  // A conta é dado do cadastro, e não do CPF: quem entrou aqui só por
  // `verCpf` não a recebe. Sem este `verCadastro`, abrir a leitura do lead
  // para o Financeiro entregaria de carona o nome e o e-mail de quem abriu o
  // cadastro na Central.
  const contaBruta =
    verCadastro && lead?.representante_user_id
      ? db.one<{ nome: string; email: string }>(
          'SELECT nome, email FROM users WHERE id = ? AND excluido_em IS NULL',
          [lead.representante_user_id],
        )
      : null;

  const temCpf = Boolean(lead?.representante_cpf);
  return {
    nome: org.representante_nome,
    cargo: org.representante_cargo,
    poderes: org.representante_poderes,
    cpfMascarado: lead?.representante_cpf ? cpfMascarado(lead.representante_cpf) : null,
    // Permissão **e** existência: botão de revelar onde não há número é
    // promessa que a ação não cumpre, e a mensagem que ela devolve ("o
    // cadastro não informou o CPF") seria lida como defeito da tela.
    cpfRevelavel: temCpf && cpfRevelavelPor(ctx, 'FICHA_CLIENTE'),
    // Cópia campo a campo: linha de `node:sqlite` tem protótipo `null` e o
    // React a recusa na fronteira servidor/cliente.
    conta: contaBruta ? { nome: contaBruta.nome, email: contaBruta.email } : null,
  };
}

function cadastroDeOrigem(
  db: Banco,
  ctx: Contexto,
  leadId: string | null,
  organizacaoId: string,
): CadastroDeOrigem | null {
  if (!leadId || !podeVerCadastro(ctx)) return null;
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

/**
 * O cadastro ganho mais recente da empresa, que é por onde a promoção passa.
 *
 * Só `GANHO`, e não "o último cadastro": a regra de `promoverLeadACliente`
 * recusa qualquer outro status, e apontar um cadastro em negociação daria à
 * pessoa um link que leva a um cartão sem botão.
 *
 * O mais recente entre vários, porque a organização é única por CNPJ e a
 * empresa pode ter se cadastrado mais de uma vez. Desempate por id, como todas
 * as outras leituras do projeto: dois cadastros no mesmo instante voltariam em
 * ordem indefinida.
 */
function cadastroPromovivel(
  db: Banco,
  ctx: Contexto,
  organizacaoId: string,
): CadastroDeOrigem | null {
  if (!podeVerCadastro(ctx)) return null;
  const lead = db.one<{
    id: string;
    protocolo: string | null;
    status: string;
    enviado_em: string | null;
    criado_em: string;
  }>(
    `SELECT id, protocolo, status, enviado_em, criado_em
       FROM leads
      WHERE organization_id = ? AND status = 'GANHO' AND excluido_em IS NULL
      ORDER BY status_em DESC, id DESC
      LIMIT 1`,
    [organizacaoId],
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

/** Há cadastro ganho nesta empresa? Pergunta de existência, sem ler o dado. */
function temCadastroGanho(db: Banco, organizacaoId: string): boolean {
  return (
    db.one<{ id: string }>(
      `SELECT id FROM leads
        WHERE organization_id = ? AND status = 'GANHO' AND excluido_em IS NULL
        LIMIT 1`,
      [organizacaoId],
    ) !== null
  );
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
                 WHEN 'ADMINISTRATIVO' THEN 3
                 WHEN 'FINANCEIRO' THEN 4
                 WHEN 'TECNICO' THEN 5
                 ELSE 6
               END,
               nome COLLATE NOCASE ASC,
               id ASC`,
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
            (SELECT COUNT(*) FROM documento_versoes
              WHERE documento_id = d.id AND organization_id = d.organization_id) AS versoes
       FROM documentos d
       JOIN tipos_documento t ON t.id = d.tipo_documento_id
       LEFT JOIN documento_versoes v
              ON v.documento_id = d.id
             AND v.organization_id = d.organization_id
             AND v.atual = 1
      WHERE d.organization_id = ? AND d.excluido_em IS NULL
      ORDER BY t.ordem, t.nome, d.criado_em, d.id`,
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
  // Levanta, e não filtra. A primeira versão descartava a transição ilegível
  // em silêncio, enquanto `fichaDoCliente` levanta no mesmo caso — dois
  // critérios para o mesmo dado torto (observação da revisão). Histórico com
  // uma linha a menos mente por omissão sobre a cronologia, que é exatamente
  // o que este bloco existe para contar.
  return linhas.map((l) => {
    if (!eStatusCliente(l.de) || !eStatusCliente(l.para)) {
      throw new Error(
        `Transição de estado desconhecida no banco: ${String(l.de)} → ${String(l.para)}`,
      );
    }
    return {
      id: l.id,
      de: l.de,
      para: l.para,
      rotuloDe: rotuloInternoCliente(l.de),
      rotuloPara: rotuloInternoCliente(l.para),
      motivo: l.motivo,
      notaInterna: l.nota_interna,
      autor: l.ator_nome ?? 'Sistema',
      origemArea: l.origem_area,
      ocorridoEm: l.ocorrido_em,
    };
  });
}

/**
 * Entidades da trilha que são dado do **cadastro**, e não da empresa.
 *
 * Linha com uma destas entidades só traz valor para quem tem `lead.ler`, pelo
 * mesmo motivo de `podeVerCadastro`. A linha continua aparecendo — "cadastro
 * enviado para análise" é atividade legítima da empresa —, o que sai é o par
 * de valores.
 */
const ENTIDADES_DO_CADASTRO = new Set([
  'leads',
  'lead_contatos',
  'lead_origens',
  'lead_atribuicoes',
  'lead_interacoes',
  'lead_pendencias',
  'lead_respostas_questionario',
  'cadastro_rascunhos',
  'consentimentos',
]);

/** Entidades da trilha que são dado de documento. */
const ENTIDADES_DE_DOCUMENTO = new Set(['documentos', 'documento_versoes']);

/**
 * Entidades da trilha que são dado **comercial**: valor, desconto, condição de
 * pagamento, reajuste, fidelidade, prazo e escopo.
 *
 * Linha com uma destas só traz valor para quem tem `preco.ler`, e é a mesma
 * lição de `ENTIDADES_DE_DOCUMENTO` aplicada ao que as tarefas 3.11 a 3.14
 * passaram a gravar: `registrarAlteracao` escreve uma linha por campo, com o
 * valor cru, e `valor_unitario_centavos: 50000 → 30000` ou
 * `pagamento_condicoes: "10% à vista"` é exatamente o preço que a seção 6.6
 * nega a suporte e técnico. A lista de quem escreve na trilha cresceu depois do
 * recorte original, e o recorte não cresceu com ela — a tarefa 3.15 fechou isso.
 */
const ENTIDADES_COMERCIAIS = new Set([
  'propostas',
  'proposta_versoes',
  'proposta_itens',
  'contratos',
  'contrato_versoes',
  'aceites',
]);

/**
 * Histórico de atividades e alterações da empresa (seção 6.3, último item).
 *
 * É a trilha de `audit_log` recortada por `organization_id` — nunca por
 * entidade, porque a pergunta da ficha é "o que aconteceu com esta empresa", e
 * a resposta inclui documento enviado, etapa movida, estado alterado e login
 * da conta dela.
 *
 * ---------------------------------------------------------------------------
 * O par de valores é recortado por permissão, a linha não
 * ---------------------------------------------------------------------------
 * `cliente.ler` é dos cinco papéis da Flex; `lead.ler`, `documento.ler`,
 * `documento.sensivel.ler` e `preco.ler` não são. E a trilha guarda texto de
 * verdade e valor em reais no par
 * antes/depois: `analise.ts` grava `motivo` e `nota_interna` da decisão sobre
 * um documento, e `complementacao.ts` grava a `descricao` do pedido.
 *
 * A primeira versão desta função não tinha recorte nenhum, com a justificativa
 * escrita de que "o único valor sensível possível é o CPF, e `dados-empresa`
 * já grava 'informado'". **A justificativa era falsa**, e a revisão
 * independente provou com o fluxo real: um Suporte lia, na lista de
 * atividades, a nota interna da recusa de uma procuração — enquanto o bloco de
 * documentos, duas linhas acima, cumpria D-139 e escondia até o nome do
 * arquivo. A lição é a de sempre neste projeto: afirmação sobre o que o
 * sistema inteiro grava precisa de varredura, não de memória.
 *
 * Então: quem não tem a permissão vê **que** algo mudou, quando e por quem, e
 * não vê o quê. Esconder a linha seria pior — a atividade existiu.
 */
function atividadesDaFicha(
  db: Banco,
  ctx: Contexto,
  organizacaoId: string,
  limite: number,
): { atividades: AtividadeDaFicha[]; atividadesCortadas: boolean } {
  const teto = Math.min(Math.max(Math.trunc(limite), 1), 200);
  const verCadastro = podeVerCadastro(ctx);
  const verDocumento = pode(ctx, 'documento.ler');
  const verSensivel = pode(ctx, 'documento.sensivel.ler');
  const verPreco = pode(ctx, 'preco.ler');

  // Um a mais que o pedido: é como se sabe que há mais sem contar a tabela
  // inteira. Mesmo truque do histórico de interações (D-113).
  const linhas = db.query<{
    id: string;
    ocorrido_em: string;
    acao: string;
    entidade: string;
    entidade_id: string | null;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    ator_nome: string | null;
    ator_email: string | null;
    ator_tipo: string;
    origem_area: string;
  }>(
    `SELECT id, ocorrido_em, acao, entidade, entidade_id, campo,
            valor_anterior, valor_novo,
            ator_nome, ator_email, ator_tipo, origem_area
       FROM audit_log
      WHERE organization_id = ?
      ORDER BY ocorrido_em DESC, id DESC
      LIMIT ?`,
    [organizacaoId, teto + 1],
  );

  const cortadas = linhas.length > teto;
  return {
    atividades: linhas.slice(0, teto).map((l) => {
      const deDocumento = ENTIDADES_DE_DOCUMENTO.has(l.entidade);
      const deComercial = ENTIDADES_COMERCIAIS.has(l.entidade) && !eCampoSemValor(l.campo);
      const mostrarValores =
        (!ENTIDADES_DO_CADASTRO.has(l.entidade) || verCadastro) &&
        (!deComercial || verPreco) &&
        (!deDocumento || verDocumento) &&
        // `motivo` e `nota_interna` de documento são o texto que a equipe
        // escreveu sobre o conteúdo do arquivo: mesma sensibilidade do nome do
        // arquivo em D-139, mesma permissão.
        (!deDocumento || !ehCampoSensivelDeDocumento(l.campo) || verSensivel);
      return {
        id: l.id,
        ocorridoEm: l.ocorrido_em,
        acao: l.acao,
        rotulo: rotuloDaAcao(l.acao),
        entidade: l.entidade,
        entidadeId: l.entidade_id,
        campo: mostrarValores ? l.campo : null,
        valorAnterior: mostrarValores ? l.valor_anterior : null,
        valorNovo: mostrarValores ? l.valor_novo : null,
        /** O par de valores existe e foi omitido por permissão. */
        valoresRestritos: !mostrarValores && l.campo !== null,
        autor: l.ator_nome ?? l.ator_email ?? (l.ator_tipo === 'SISTEMA' ? 'Sistema' : 'Anônimo'),
        autorTipo: l.ator_tipo,
        origemArea: l.origem_area,
      };
    }),
    atividadesCortadas: cortadas,
  };
}

/**
 * Campos de documento cujo valor conta o conteúdo do arquivo.
 *
 * Lista curta e explícita: `motivo` é o que a equipe respondeu ao interessado,
 * `nota_interna` é o que ela escreveu para si. Os dois citam o que está no
 * documento — foi assim que a revisão achou "o CPF do outorgante está
 * ilegível" e "a sócia saiu da empresa" chegando a quem não abre o arquivo.
 */
function ehCampoSensivelDeDocumento(campo: string | null): boolean {
  return campo === 'motivo' || campo === 'nota_interna' || campo === 'titulo';
}

/**
 * Campos de proposta e contrato que **não** carregam valor nem condição.
 *
 * O recorte comercial é por entidade, porque errar para o lado seguro vale mais
 * que uma lista de campos de dinheiro que esquece um. Mas "proposta enviada" e
 * "título alterado" não são preço, e esconder o par de valores ali faria a tela
 * avisar de uma omissão que não houve. Lista curta e explícita, como a de
 * documento: campo que não estiver aqui é tratado como valor.
 */
function eCampoSemValor(campo: string | null): boolean {
  return (
    campo === 'status' ||
    campo === 'titulo' ||
    campo === 'responsavel_user_id' ||
    campo === 'atual'
  );
}
