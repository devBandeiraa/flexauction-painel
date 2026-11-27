/**
 * O que a análise documental mostra na ficha do interessado (seção 4.4, último
 * parágrafo; seção 6.2, item 2; tarefa 3.6b).
 *
 * É o espelho interno de `lib/cadastro/visao-documentos.ts`, e não uma segunda
 * verdade: os mesmos leitores (`tiposDeDocumento`, `documentosDaOrganizacao`,
 * `versoesDoDocumento`) e o mesmo derivador de estado (`statusDoDocumento`).
 * Módulo separado porque o que a equipe precisa ler é outro:
 *
 *  * **rótulo interno, não público.** O interessado lê "Em análise"; quem
 *    analisa precisa ler "Aguardando análise", que diz de quem é a vez;
 *  * **a decisão de cada versão, com autor e data.** Na Central isso seria
 *    ruído; aqui é o histórico que a seção 7 manda manter;
 *  * **a nota interna.** Recado entre colegas da Flex, que nunca sai do
 *    Painel — por isso ela não existe no tipo da Central (mesma razão de
 *    `ComplementacaoVisivel` não ser um `Omit` de `PendenciaInterna`);
 *  * **a sensibilidade do tipo.** Cinco dos seis tipos do catálogo inicial são
 *    `sensivel = 1`, e a seção 6.6 reserva a leitura deles a quem tem
 *    `documento.sensivel.ler`.
 *
 * ---------------------------------------------------------------------------
 * O que "restrito" esconde, e por quê
 * ---------------------------------------------------------------------------
 * Sem `documento.sensivel.ler`, o dossiê de tipo sensível aparece com o tipo e
 * o estado — e nada mais: nem nome de arquivo, nem quem enviou, nem histórico,
 * nem controle de decidir. O estado fica porque é informação de processo, não
 * conteúdo do documento: quem cuida do atendimento precisa saber que a
 * documentação está pendente sem precisar abrir o contrato social. O nome do
 * arquivo sai porque ele costuma ser o conteúdo em miniatura —
 * "contrato-social-familia-silva-2019.pdf" diz muito do que a restrição
 * existe para não contar.
 *
 * `emitirLinkDeDocumento` recusa de novo, do lado do servidor, com
 * `sem_permissao_sensivel` e registro na trilha. A tela escondendo é
 * conveniência; a garantia é lá.
 *
 * ---------------------------------------------------------------------------
 * A organização é obrigatória
 * ---------------------------------------------------------------------------
 * Quem lê aqui é a equipe da Flex, que não tem organização na sessão. A
 * organização vem de quem chama — e quem chama a lê do lead (`fichaDoInteressado`),
 * nunca do formulário nem da URL.
 */
import type { Banco } from '../db/driver.ts';
import { type Contexto } from '../tenant/contexto.ts';
import { exigirEscopo, exigirPermissao, pode } from '../auth/rbac.ts';
import { dataHoraBR, tamanhoLegivel } from '../dominio/formato.ts';
import {
  arquivoLiberavel,
  decisaoDoBanco,
  obrigatoriedadeConhecida,
  rotuloInternoDocumento,
  satisfazExigencia,
  statusDoDocumento,
  varreduraInconclusiva,
  type DecisaoDocumento,
  type Obrigatoriedade,
  type StatusAntivirus,
  type StatusDocumento,
} from '../dominio/documentos.ts';
import { nomeExibivel } from './arquivo.ts';
import {
  documentosDaOrganizacao,
  tiposDeDocumento,
  versoesDoDocumento,
  type TipoDocumento,
  type VersaoDocumento,
} from './upload.ts';
import { pendenciasVivas } from '../cadastro/complementacao.ts';
import { PERMISSAO_ANALISE } from './analise.ts';

/** Permissão que libera abrir documento de tipo sensível (seção 6.6). */
export const PERMISSAO_SENSIVEL = 'documento.sensivel.ler';

/** Permissão mínima para ver a lista e os metadados (seção 6.6). */
export const PERMISSAO_LEITURA = 'documento.ler';

/** O que a equipe lê sobre a varredura. `PENDENTE` e `INFECTADO` barram o arquivo. */
const ROTULO_ANTIVIRUS: Record<StatusAntivirus, string> = {
  PENDENTE: 'Varredura em andamento',
  LIMPO: 'Varredura sem ameaça',
  INFECTADO: 'Barrado pela varredura',
  ERRO: 'Varredura falhou',
  NAO_VERIFICADO: 'Sem varredura disponível',
};

export function rotuloAntivirus(status: StatusAntivirus): string {
  return ROTULO_ANTIVIRUS[status] ?? 'Varredura em estado desconhecido';
}

/** Uma versão do arquivo, já em texto de tela interno. */
export type VersaoNaAnalise = {
  id: string;
  numero: number;
  atual: boolean;
  nome: string;
  tipoMime: string;
  tamanho: string;
  enviadoEm: string;
  enviadoPor: string;
  /** `Central do Cliente` ou `Painel`: de onde o arquivo entrou. */
  enviadoDe: string;
  status: StatusDocumento;
  rotuloStatus: string;
  decisao: DecisaoDocumento | null;
  decididoEm: string | null;
  /** Nome de quem decidiu, ou o id quando o usuário já não existe. */
  decididoPor: string | null;
  motivo: string | null;
  notaInterna: string | null;
  antivirus: StatusAntivirus;
  rotuloAntivirus: string;
  /** O arquivo pode ser aberto e aprovado agora? */
  abrivel: boolean;
  /** Varredura sem resultado confiável: a tela avisa em vez de omitir. */
  varreduraIncerta: boolean;
};

/** Pedido de complementação vivo que aponta para este tipo de documento. */
export type PendenciaNaAnalise = {
  id: string;
  /**
   * Nulo quando o tipo é restrito a esta sessão: o texto do pedido cita o
   * conteúdo do documento sensível, e vale a mesma regra do nome do arquivo.
   */
  descricao: string | null;
  rotulo: string;
  prazoEm: string | null;
  respondidaEm: string | null;
};

/** Um dossiê: a sequência de versões de um documento daquele tipo. */
export type DossieNaAnalise = {
  id: string;
  /** Só em tipo que aceita vários arquivos (procuração, outros). */
  titulo: string | null;
  status: StatusDocumento;
  rotuloStatus: string;
  /** Tipo marcado como sensível no catálogo. */
  sensivel: boolean;
  /** Sensível e esta sessão não tem `documento.sensivel.ler`. */
  restrito: boolean;
  atual: VersaoNaAnalise | null;
  /** Da versão mais recente para a mais antiga, incluindo a atual. Vazia se restrito. */
  versoes: VersaoNaAnalise[];
  totalVersoes: number;
  /** Há versão atual e esta sessão pode decidir sobre ela. */
  decidivel: boolean;
  /**
   * `false` quando a varredura barra o arquivo: aprovar diria que a exigência
   * está cumprida por um arquivo que nunca vai sair do armazenamento. Recusar e
   * pedir reenvio continuam liberados (ver `analise.ts`).
   */
  aprovavel: boolean;
};

/** Um tipo do catálogo com o que a empresa já enviou nele. */
export type GrupoNaAnalise = {
  chave: string;
  nome: string;
  descricao: string | null;
  obrigatoriedade: Obrigatoriedade;
  /** Quando o documento é exigido, em tipo condicional. */
  condicao: string | null;
  multiplos: boolean;
  sensivel: boolean;
  dossies: DossieNaAnalise[];
  /** Estado do tipo como um todo: vale o dossiê que está pior. */
  status: StatusDocumento;
  rotuloStatus: string;
  /** Obrigatório e sem nenhum arquivo entregue. */
  pendente: boolean;
  /** Pedidos de complementação vivos que apontam para este tipo. */
  pendencias: PendenciaNaAnalise[];
};

export type VisaoAnalise = {
  grupos: GrupoNaAnalise[];
  /** Quantos tipos obrigatórios ainda não têm arquivo. */
  obrigatoriosFaltando: number;
  /** Dossiês com versão enviada e ainda não analisada: a fila da equipe. */
  aguardandoAnalise: number;
  /** Dossiês recusados ou com reenvio pedido: a bola está com o interessado. */
  esperandoCliente: number;
  aprovados: number;
  totalDossies: number;
  /** Dossiês que esta sessão não pode abrir por serem de tipo sensível. */
  restritos: number;
  podeAnalisar: boolean;
  podeVerSensivel: boolean;
};

/**
 * Nome de quem decidiu, com memória por chamada.
 *
 * O mesmo analista decide várias versões do mesmo dossiê — num dossiê de 12
 * versões a leitura sem memória faz 12 consultas iguais. O mapa vive só
 * enquanto a montagem da visão dura, então não há cache a invalidar.
 */
function criarBuscaDeNome(db: Banco) {
  const memoria = new Map<string, string>();
  return (userId: string | null): string | null => {
    if (!userId) return null;
    const lembrado = memoria.get(userId);
    if (lembrado !== undefined) return lembrado;
    const linha = db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [userId]);
    // Usuário desligado não apaga a autoria: fica o id, que a trilha resolve.
    const nome = linha?.nome ?? userId;
    memoria.set(userId, nome);
    return nome;
  };
}

function areaLegivel(area: string): string {
  return area === 'PAINEL' ? 'Painel' : 'Central do Cliente';
}

function versaoNaAnalise(
  versao: VersaoDocumento,
  nomeDeQuemDecidiu: (userId: string | null) => string | null,
): VersaoNaAnalise {
  const decisao = decisaoDoBanco(versao.decisao);
  const status = statusDoDocumento({ decisao });
  const antivirus = versao.antivirus_status as StatusAntivirus;
  return {
    id: versao.id,
    numero: versao.numero,
    atual: versao.atual === 1,
    nome: nomeExibivel(versao.nome_original),
    tipoMime: versao.tipo_mime,
    tamanho: tamanhoLegivel(versao.tamanho_bytes),
    enviadoEm: dataHoraBR(versao.enviado_em),
    enviadoPor: versao.enviado_por_email,
    enviadoDe: areaLegivel(versao.enviado_por_area),
    status,
    rotuloStatus: rotuloInternoDocumento(status),
    decisao,
    decididoEm: versao.decidido_em ? dataHoraBR(versao.decidido_em) : null,
    decididoPor: nomeDeQuemDecidiu(versao.decidido_por_user_id),
    motivo: versao.motivo,
    notaInterna: versao.nota_interna,
    antivirus,
    rotuloAntivirus: rotuloAntivirus(antivirus),
    abrivel: arquivoLiberavel(antivirus),
    varreduraIncerta: varreduraInconclusiva(antivirus),
  };
}

/**
 * Estado do tipo a partir dos dossiês dele. Vale o **pior**, igual à Central:
 * um tipo com uma procuração aprovada e outra recusada precisa aparecer como
 * recusado, senão a pendência desaparece da tela de quem analisa.
 */
function statusDoGrupo(dossies: readonly DossieNaAnalise[]): StatusDocumento {
  if (dossies.length === 0) return 'AUSENTE';
  const prioridade: StatusDocumento[] = ['RECUSADO', 'REENVIAR', 'AUSENTE', 'PENDENTE', 'APROVADO'];
  for (const status of prioridade) {
    if (dossies.some((d) => d.status === status)) return status;
  }
  return 'APROVADO';
}

function sensibilidadeDe(tipo: TipoDocumento): boolean {
  return tipo.sensivel === 1;
}

/**
 * Monta a análise documental de um interessado.
 *
 * `organizacao` e `leadId` vêm da ficha já conferida — a travessia de
 * organização é explícita, como `escopoDeDados` exige, e os leitores recusam
 * sozinhos se ela faltar.
 */
export function visaoDaAnalise(
  db: Banco,
  ctx: Contexto,
  leadId: string,
  organizacao: string,
): VisaoAnalise {
  // Esta é a tela de análise do **Painel**: ela mostra a decisão de cada
  // versão, quem decidiu e os pedidos de complementação em aberto — trabalho
  // interno da Flex sobre o cadastro de um terceiro. `documento.ler` é de área
  // `AMBAS`, então a permissão sozinha não separa as duas portas: sem esta
  // linha, uma sessão de Central com `documento.ler` alcançaria a leitura do
  // backoffice sobre a própria empresa. O escopo é declarado aqui, e não
  // herdado da página que desenha (a mesma regra de D-242).
  exigirEscopo(ctx, 'FLEX');
  // Conferida aqui, e não só na página: `emitirLinkDeDocumento` também confere
  // por dentro, e a assimetria deixaria o segundo chamador desta leitura
  // herdando uma guarda que mora longe dela.
  exigirPermissao(ctx, PERMISSAO_LEITURA);
  const nomeDeQuemDecidiu = criarBuscaDeNome(db);
  const podeAnalisar = pode(ctx, PERMISSAO_ANALISE);
  const podeVerSensivel = pode(ctx, PERMISSAO_SENSIVEL);
  const dossiesDaOrg = documentosDaOrganizacao(db, ctx, { organizacao, lead: leadId });
  const vivas = pendenciasVivas(db, ctx, leadId, { organizacao }).filter(
    (p) => p.tipo === 'DOCUMENTO',
  );

  const grupos: GrupoNaAnalise[] = tiposDeDocumento(db).map((tipo) => {
    const sensivel = sensibilidadeDe(tipo);
    const restrito = sensivel && !podeVerSensivel;

    const dossies: DossieNaAnalise[] = dossiesDaOrg
      .filter((item) => item.documento.tipo_documento_id === tipo.id)
      .map((item) => {
        // Nem leitura de versão quando é restrito: o nome do arquivo e quem o
        // enviou já são conteúdo do documento, e não precisam sair do banco
        // para a tela dizer que existe e está pendente.
        const versoes = restrito
          ? []
          : versoesDoDocumento(db, ctx, item.documento.id, { organizacao }).map((v) =>
              versaoNaAnalise(v, nomeDeQuemDecidiu),
            );
        const atual = versoes.find((v) => v.atual) ?? null;
        return {
          id: item.documento.id,
          // O título é escrito por quem enviou e é **obrigatório** em tipo que
          // aceita vários arquivos — e `PROCURACAO`, o caso desse tipo no
          // catálogo, é sensível. "Procuração de Maria Silva, CPF tal" é
          // conteúdo do documento com outro nome, então ele não sai daqui
          // quando o dossiê é restrito. Achado na revisão independente.
          titulo: restrito ? null : item.documento.titulo,
          status: item.status,
          rotuloStatus: rotuloInternoDocumento(item.status),
          sensivel,
          restrito,
          atual,
          versoes,
          totalVersoes: versoes.length,
          decidivel: podeAnalisar && !restrito && atual !== null,
          aprovavel: atual?.abrivel ?? false,
        };
      });

    return {
      chave: tipo.chave,
      nome: tipo.nome,
      descricao: tipo.descricao,
      obrigatoriedade: obrigatoriedadeConhecida(tipo.obrigatoriedade),
      condicao: tipo.condicao,
      multiplos: tipo.multiplos === 1,
      sensivel,
      dossies,
      status: statusDoGrupo(dossies),
      rotuloStatus: rotuloInternoDocumento(statusDoGrupo(dossies)),
      // Mesmo corte da Central: o que trava é obrigatório sem nada entregue.
      // Arquivo em análise já conta como entregue — aprovar é passo da equipe.
      pendente:
        obrigatoriedadeConhecida(tipo.obrigatoriedade) === 'OBRIGATORIO' &&
        !dossies.some((d) => satisfazExigencia(d.status) || d.status === 'PENDENTE'),
      // A pendência referencia a **chave do tipo**, não o dossiê: é o que o
      // schema de hoje guarda (a coluna `documento_id` é a tarefa 3.22). Por
      // isso o pedido aparece no grupo, e não dentro de um dossiê — num tipo
      // com dois dossiês, pendurá-lo em um deles seria escolher ao acaso.
      //
      // `descricao` é o texto que o analista escreveu ao pedir a
      // complementação, e num tipo sensível ele cita o conteúdo do arquivo
      // ("falta a página das assinaturas", "a sócia não consta"). Então ele sai
      // nulo quando o tipo é restrito, pela mesma regra que zera o nome do
      // arquivo duas linhas acima: o pedido continua visível, o texto dele não.
      pendencias: vivas
        .filter((p) => p.referencia === tipo.chave)
        .map((p) => ({
          id: p.id,
          descricao: restrito ? null : p.descricao,
          rotulo: p.rotulo,
          prazoEm: p.prazoEm,
          respondidaEm: p.respondidaEm,
        })),
    };
  });

  const todos = grupos.flatMap((g) => g.dossies);
  return {
    grupos,
    obrigatoriosFaltando: grupos.filter((g) => g.pendente).length,
    aguardandoAnalise: todos.filter((d) => d.status === 'PENDENTE').length,
    esperandoCliente: todos.filter((d) => d.status === 'RECUSADO' || d.status === 'REENVIAR').length,
    aprovados: todos.filter((d) => d.status === 'APROVADO').length,
    totalDossies: todos.length,
    restritos: todos.filter((d) => d.restrito).length,
    podeAnalisar,
    podeVerSensivel,
  };
}
