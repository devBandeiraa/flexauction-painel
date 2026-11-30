/**
 * Catálogo dos relatórios de gestão da seção 6.10 (tarefa 7.8).
 *
 * ---------------------------------------------------------------------------
 * O que este arquivo é
 * ---------------------------------------------------------------------------
 * A seção 6.10 pede oito relatórios — "receita recorrente, implantação,
 * inadimplência, churn, carteira, chamados, infraestrutura e rentabilidade por
 * cliente" — com "filtros por período, cliente, status e responsável". Este
 * módulo declara os oito num só lugar: o que cada um responde, o que a coluna
 * de data do período recorta, qual vocabulário de status ele aceita e quais
 * permissões ele exige. A consulta vive em `gestao.ts`; a tela lê daqui.
 *
 * Declarar em tabela, e não espalhar por oito telas, é o que permite a
 * exportação (tarefa 7.9) tratar qualquer relatório pelo mesmo contrato e o
 * teste percorrer os oito sem conhecer nenhum deles em particular.
 *
 * ---------------------------------------------------------------------------
 * Permissão por relatório, nunca só `relatorio.ler`
 * ---------------------------------------------------------------------------
 * Um relatório mostra o dado da área de onde ele vem, e por isso exige a
 * permissão dessa área **junto** com `relatorio.ler` — o mesmo critério do
 * dashboard executivo (D-398). Quem tem `relatorio.ler` sem `financeiro.ler` é
 * o comercial: ele vê carteira e chamados, não vê MRR nem inadimplência. A
 * exigência está declarada aqui e cobrada em `gestao.ts`, dentro de cada
 * leitura, nunca emprestada da tela (D-250).
 *
 * ---------------------------------------------------------------------------
 * Nada de número fabricado
 * ---------------------------------------------------------------------------
 * Toda coluna é leitura, contagem ou soma de linha existente. Onde não há
 * dado, a célula sai vazia e o rodapé diz por quê; não há média de exemplo nem
 * meta inventada (seção 14 e tarefa 7.2).
 */
import type { ChavePermissao } from '../auth/permissoes.ts';
import { STATUS_CLIENTE, rotuloInternoCliente } from '../dominio/cliente-status.ts';
import {
  STATUS_ASSINATURA,
  STATUS_FATURA,
  type StatusAssinatura,
  type StatusFatura,
} from '../dominio/financeiro.ts';

/** As oito chaves da seção 6.10, na ordem em que a tela as lista. */
export const CHAVES_RELATORIO = [
  'carteira',
  'receita-recorrente',
  'implantacao',
  'inadimplencia',
  'churn',
  'chamados',
  'infraestrutura',
  'rentabilidade',
] as const;

export type ChaveRelatorio = (typeof CHAVES_RELATORIO)[number];

export function eChaveRelatorio(valor: unknown): valor is ChaveRelatorio {
  return typeof valor === 'string' && (CHAVES_RELATORIO as readonly string[]).includes(valor);
}

/** O relatório que abre quando a URL não pede nenhum. */
export const RELATORIO_PADRAO: ChaveRelatorio = 'carteira';

/** Rota da central de relatórios. */
export const ROTA_RELATORIOS_GESTAO = '/admin/relatorios';

/** Leitura de qualquer relatório; nunca sozinha. */
export const PERMISSAO_LEITURA_RELATORIO: ChavePermissao = 'relatorio.ler';

/** Um status que o filtro oferece. */
export type OpcaoStatus = { valor: string; rotulo: string };

export type DefinicaoRelatorio = {
  chave: ChaveRelatorio;
  titulo: string;
  /** Uma frase: o que a tabela responde. */
  resposta: string;
  /** O que a coluna de período recorta, em palavras ("data da promoção"). */
  periodo: string;
  /** O que o filtro de status seleciona, em palavras. Vazio = sem status. */
  status: string;
  /** O que "responsável" quer dizer neste relatório. */
  responsavel: string;
  /** Permissões exigidas, todas. `relatorio.ler` está sempre inclusa. */
  permissoes: readonly ChavePermissao[];
  /** Vocabulário aceito pelo filtro de status. Vazio = relatório sem status. */
  statusDisponiveis: readonly OpcaoStatus[];
};

const opcoesDeCliente: readonly OpcaoStatus[] = STATUS_CLIENTE.map((s) => ({
  valor: s,
  rotulo: rotuloInternoCliente(s),
}));

const ROTULO_ASSINATURA: Record<StatusAssinatura, string> = {
  PENDENTE: 'Pendente',
  ATIVA: 'Ativa',
  EM_ATRASO: 'Em atraso',
  SUSPENSA: 'Suspensa',
  CANCELADA: 'Cancelada',
  ENCERRADA: 'Encerrada',
};

const ROTULO_FATURA: Record<StatusFatura, string> = {
  RASCUNHO: 'Rascunho',
  ABERTA: 'Aberta',
  EM_PROCESSAMENTO: 'Em processamento',
  PAGA: 'Paga',
  VENCIDA: 'Vencida',
  ESTORNADA: 'Estornada',
  CANCELADA: 'Cancelada',
};

const ROTULO_IMPLANTACAO: Record<string, string> = {
  NAO_INICIADA: 'Não iniciada',
  EM_ANDAMENTO: 'Em andamento',
  AGUARDANDO_CLIENTE: 'Aguardando cliente',
  HOMOLOGACAO: 'Homologação',
  CONCLUIDA: 'Concluída',
  BLOQUEADA: 'Bloqueada',
};

const ROTULO_TICKET: Record<string, string> = {
  ABERTO: 'Aberto',
  EM_ATENDIMENTO: 'Em atendimento',
  AGUARDANDO_CLIENTE: 'Aguardando cliente',
  RESOLVIDO: 'Resolvido',
  FECHADO: 'Fechado',
};

const ROTULO_AMBIENTE: Record<string, string> = {
  PROVISIONANDO: 'Provisionando',
  ATIVO: 'Ativo',
  EM_MANUTENCAO: 'Em manutenção',
  INDISPONIVEL: 'Indisponível',
  DESATIVADO: 'Desativado',
};

const opcoes = (mapa: Record<string, string>): readonly OpcaoStatus[] =>
  Object.entries(mapa).map(([valor, rotulo]) => ({ valor, rotulo }));

/**
 * Os oito relatórios. O texto de `periodo`, `status` e `responsavel` vai para a
 * tela e para as notas da exportação: um relatório que circula por e-mail sem
 * dizer de que recorte é vale menos do que relatório nenhum.
 */
export const RELATORIOS: Record<ChaveRelatorio, DefinicaoRelatorio> = {
  carteira: {
    chave: 'carteira',
    titulo: 'Carteira de clientes',
    resposta: 'Cada cliente da carteira, com o estado de hoje e desde quando é cliente.',
    periodo: 'a data em que a empresa foi promovida a cliente',
    status: 'o estado do cliente',
    responsavel: 'o responsável comercial vigente da empresa',
    permissoes: ['relatorio.ler', 'cliente.ler'],
    statusDisponiveis: opcoesDeCliente,
  },
  'receita-recorrente': {
    chave: 'receita-recorrente',
    titulo: 'Receita recorrente',
    resposta: 'Cada assinatura e o que ela soma de mensalidade por mês.',
    periodo: 'a data de início da assinatura',
    status: 'o estado da assinatura',
    responsavel: 'o responsável comercial vigente da empresa',
    permissoes: ['relatorio.ler', 'financeiro.ler'],
    statusDisponiveis: STATUS_ASSINATURA.map((s) => ({ valor: s, rotulo: ROTULO_ASSINATURA[s] })),
  },
  implantacao: {
    chave: 'implantacao',
    titulo: 'Implantação',
    resposta: 'Cada implantação, em que pé está e quanto tempo levou ou já leva.',
    periodo: 'a data de início da implantação (ou de criação, quando não iniciada)',
    status: 'o estado da implantação',
    responsavel: 'quem responde pela implantação na Flex',
    permissoes: ['relatorio.ler', 'cliente.ler'],
    statusDisponiveis: opcoes(ROTULO_IMPLANTACAO),
  },
  inadimplencia: {
    chave: 'inadimplencia',
    titulo: 'Inadimplência',
    resposta: 'Cada fatura em aberto já vencida, com o atraso em dias e o saldo devedor.',
    periodo: 'a data de vencimento da fatura',
    status: 'o estado da fatura',
    responsavel: 'o responsável comercial vigente da empresa',
    permissoes: ['relatorio.ler', 'financeiro.ler'],
    statusDisponiveis: STATUS_FATURA.map((s) => ({ valor: s, rotulo: ROTULO_FATURA[s] })),
  },
  churn: {
    chave: 'churn',
    titulo: 'Churn',
    resposta:
      'Cada cliente encerrado: quando, por quê e quanta mensalidade saiu da carteira com ele.',
    periodo: 'a data do encerramento',
    status: '',
    responsavel: 'o responsável comercial vigente da empresa',
    permissoes: ['relatorio.ler', 'cliente.ler'],
    statusDisponiveis: [],
  },
  chamados: {
    chave: 'chamados',
    titulo: 'Chamados',
    resposta: 'Cada chamado, com a espera pela primeira resposta e o tempo até fechar.',
    periodo: 'a data de abertura do chamado',
    status: 'o estado do chamado',
    responsavel: 'quem atende o chamado na Flex',
    permissoes: ['relatorio.ler', 'suporte.ler'],
    statusDisponiveis: opcoes(ROTULO_TICKET),
  },
  infraestrutura: {
    chave: 'infraestrutura',
    titulo: 'Infraestrutura',
    resposta:
      'Cada ambiente provisionado: onde está, em que estado e o custo mensal somado dos recursos.',
    periodo: 'a data de criação do ambiente',
    status: 'o estado do ambiente',
    responsavel: 'quem responde pelo ambiente na Flex',
    permissoes: ['relatorio.ler', 'infra.ler'],
    statusDisponiveis: opcoes(ROTULO_AMBIENTE),
  },
  rentabilidade: {
    chave: 'rentabilidade',
    titulo: 'Rentabilidade por cliente',
    resposta:
      'Por cliente: receita faturada no período, custo mensal de infraestrutura e a margem entre as duas.',
    periodo: 'a competência das faturas somadas',
    status: 'o estado do cliente',
    responsavel: 'o responsável comercial vigente da empresa',
    permissoes: ['relatorio.ler', 'financeiro.ler', 'infra.ler'],
    statusDisponiveis: opcoesDeCliente,
  },
};

/** A definição, ou a do padrão quando a chave não é conhecida. */
export function definicaoDoRelatorio(chave: unknown): DefinicaoRelatorio {
  return RELATORIOS[eChaveRelatorio(chave) ? chave : RELATORIO_PADRAO];
}
