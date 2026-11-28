/**
 * O que a tela de documentos do cadastro mostra (seção 4.4, tarefa 2.19).
 *
 * A tela não consulta o banco nem decide regra: ela desenha o que este módulo
 * monta. O motivo é o de sempre nesta base — regra em módulo sem `next/*` é
 * regra testável sem subir servidor, e aqui a regra é densa: cinco estados de
 * documento, catálogo configurável pelo Painel, tipo que aceita vários
 * arquivos, histórico de versões e dois avisos de varredura.
 *
 * Três escolhas que vale explicar:
 *
 *  * **a lista é o catálogo, não os arquivos enviados.** Tipo exigido e ainda
 *    sem arquivo aparece como `AUSENTE`, porque é justamente o que falta que a
 *    pessoa precisa ver. Listar só o que já foi enviado faria a tela vazia
 *    parecer completa;
 *  * **o status do grupo é o do dossiê que está pior.** Um tipo com um arquivo
 *    aprovado e outro recusado precisa aparecer como recusado, senão a
 *    pendência desaparece da tela;
 *  * **nada de id de dossiê vindo da URL.** A organização vem da sessão e os
 *    dossiês vêm do repositório com filtro de organização. Os ids aparecem nos
 *    links de abertura, e lá o bilhete assinado confere a organização de novo.
 */
import type { Banco } from '../db/driver.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { exigirEscopo, exigirPermissao } from '../auth/rbac.ts';
import type { ChavePermissao } from '../auth/permissoes.ts';
import { dataHoraBR, tamanhoLegivel } from '../dominio/formato.ts';
import {
  arquivoLiberavel,
  descricaoPublicaDocumento,
  exigeAcaoDoCliente,
  obrigatoriedadeConhecida,
  rotuloPublicoDocumento,
  satisfazExigencia,
  decisaoDoBanco,
  statusDoDocumento,
  varreduraInconclusiva,
  EXTENSOES_POR_MIME,
  formatosDeJson,
  type Obrigatoriedade,
  type StatusAntivirus,
  type StatusDocumento,
} from '../dominio/documentos.ts';
import { nomeExibivel, tetoDeTamanho } from '../documentos/arquivo.ts';
import {
  documentosDaOrganizacao,
  tiposDeDocumento,
  versoesDoDocumento,
  type TipoDocumento,
  type VersaoDocumento,
} from '../documentos/upload.ts';
import { cadastroAberto } from './dados-empresa.ts';

/**
 * A mesma chave da gêmea do Painel, repetida aqui em vez de importada: o módulo
 * de análise é do backoffice e não entra na árvore da Central por uma constante.
 */
const PERMISSAO_LEITURA_DOCUMENTO: ChavePermissao = 'documento.ler';

/** Uma versão do arquivo, já em texto de tela. */
export type VersaoNaTela = {
  id: string;
  numero: number;
  atual: boolean;
  nome: string;
  tamanho: string;
  enviadoEm: string;
  enviadoPor: string;
  status: StatusDocumento;
  rotuloStatus: string;
  /** Motivo da recusa ou do pedido de reenvio, quando houver. */
  motivo: string | null;
  /** O arquivo pode ser aberto agora? Varredura pendente ou infectado não abre. */
  abrivel: boolean;
  /** Varredura sem resultado confiável: a tela avisa, em vez de omitir. */
  varreduraIncerta: boolean;
};

/** Um dossiê: a sequência de versões de um documento daquele tipo. */
export type DossieNaTela = {
  id: string;
  /** Só em tipo que aceita vários arquivos (procuração, outros). */
  titulo: string | null;
  status: StatusDocumento;
  rotuloStatus: string;
  descricaoStatus: string;
  exigeAcao: boolean;
  atual: VersaoNaTela | null;
  /** Da versão mais recente para a mais antiga, incluindo a atual. */
  versoes: VersaoNaTela[];
};

/** Um tipo do catálogo com o que a empresa já enviou nele. */
export type GrupoDocumento = {
  chave: string;
  nome: string;
  descricao: string | null;
  obrigatoriedade: Obrigatoriedade;
  /** Quando o documento é exigido, em tipo condicional. */
  condicao: string | null;
  /** Tipo que aceita mais de um arquivo, cada um com um título. */
  multiplos: boolean;
  /** Para o `accept` do campo de arquivo: `.pdf,.jpg,.jpeg,.png`. */
  extensoes: string;
  /** Lista legível dos formatos: `PDF, JPG ou PNG`. */
  formatos: string;
  tetoBytes: number;
  tetoLegivel: string;
  dossies: DossieNaTela[];
  /** Estado do tipo como um todo, para o resumo e para a ordem da lista. */
  status: StatusDocumento;
  /** Falta arquivo neste tipo e ele é obrigatório. */
  pendente: boolean;
};

export type VisaoDocumentos = {
  grupos: GrupoDocumento[];
  /** Quantos tipos obrigatórios ainda não têm arquivo. */
  obrigatoriosFaltando: number;
  /** Quantos dossiês existem, somando todos os tipos. */
  enviados: number;
  /** Quantos dossiês esperam ação da empresa (recusado ou reenvio pedido). */
  exigindoAcao: number;
  /** `true` quando o cadastro já foi enviado: a tela muda de tom, não de função. */
  cadastroEnviado: boolean;
  protocolo: string | null;
};

function obrigatoriedadeDe(tipo: TipoDocumento): Obrigatoriedade {
  return obrigatoriedadeConhecida(tipo.obrigatoriedade);
}

function formatosDoTipo(tipo: TipoDocumento): string[] {
  return formatosDeJson(tipo.formatos_mime);
}

function extensoesDe(mimes: readonly string[]): string[] {
  const saida: string[] = [];
  for (const mime of mimes) {
    for (const extensao of EXTENSOES_POR_MIME[mime] ?? []) {
      if (!saida.includes(extensao)) saida.push(extensao);
    }
  }
  return saida;
}

/** `PDF, JPG ou PNG` — o que a pessoa lê, não o tipo MIME. */
export function formatosLegiveis(mimes: readonly string[]): string {
  const nomes = extensoesDe(mimes)
    // `jpeg` e `jpg` são o mesmo formato para quem escolhe o arquivo; listar os
    // dois só faria a frase mais longa.
    .filter((extensao) => extensao !== 'jpeg')
    .map((extensao) => extensao.toUpperCase());
  if (nomes.length === 0) return 'nenhum formato configurado';
  if (nomes.length === 1) return nomes[0] as string;
  return `${nomes.slice(0, -1).join(', ')} ou ${nomes[nomes.length - 1]}`;
}

function versaoNaTela(versao: VersaoDocumento): VersaoNaTela {
  const status = statusDoDocumento({ decisao: decisaoDoBanco(versao.decisao) });
  const antivirus = versao.antivirus_status as StatusAntivirus;
  return {
    id: versao.id,
    numero: versao.numero,
    atual: versao.atual === 1,
    nome: nomeExibivel(versao.nome_original),
    tamanho: tamanhoLegivel(versao.tamanho_bytes),
    enviadoEm: dataHoraBR(versao.enviado_em),
    enviadoPor: versao.enviado_por_email,
    status,
    rotuloStatus: rotuloPublicoDocumento(status),
    motivo: versao.motivo,
    abrivel: arquivoLiberavel(antivirus),
    varreduraIncerta: varreduraInconclusiva(antivirus),
  };
}

/**
 * Estado do tipo a partir dos dossiês dele.
 *
 * Vale o **pior** estado, não o melhor. `exigenciasDeDocumento`, no envio, faz
 * o contrário de propósito: lá a pergunta é "a exigência está atendida por
 * algum arquivo"; aqui é "o que esta empresa ainda precisa resolver".
 */
function statusDoGrupo(dossies: DossieNaTela[]): StatusDocumento {
  if (dossies.length === 0) return 'AUSENTE';
  const prioridade: StatusDocumento[] = [
    'RECUSADO',
    'REENVIAR',
    'AUSENTE',
    'PENDENTE',
    'APROVADO',
  ];
  for (const status of prioridade) {
    if (dossies.some((d) => d.status === status)) return status;
  }
  return 'APROVADO';
}

/**
 * Os tipos do catálogo com os dossiês que a empresa da sessão tem em cada um.
 *
 * Separado de `visaoDosDocumentos` porque a Central tem duas telas com esta
 * mesma lista e recortes diferentes: o passo do cadastro fala do cadastro
 * aberto, e `/central/documentos` fala da empresa inteira (tarefa 4.7, seção
 * 5.2). Uma montagem só, porque duas seriam duas noções de "qual é o estado
 * deste tipo" — e é esse estado que diz à pessoa se ainda falta algo.
 *
 * `lead` ausente ou nulo responde pela organização toda; com um id, recorta
 * pelo cadastro (ver `documentosDaOrganizacao` e D-261). O id nunca vem da URL:
 * quem chama o descobre pela sessão.
 */
export function gruposDeDocumentos(
  db: Banco,
  ctx: Contexto,
  opcoes?: { lead?: string | null },
): GrupoDocumento[] {
  // Guarda própria, não emprestada da página. Esta leitura devolve o nome de
  // arquivo de toda versão de todo dossiê da empresa, e tem vários chamadores
  // na Central; se a permissão morasse só neles, bastaria um esquecê-la.
  // `documento.ler` é de área AMBAS, então o escopo precisa ser declarado
  // junto — a mesma regra da gêmea do Painel (`visao-analise.ts`, D-242).
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_LEITURA_DOCUMENTO);

  const dossiesDaOrg = documentosDaOrganizacao(db, ctx, { lead: opcoes?.lead ?? null });

  return tiposDeDocumento(db).map((tipo) => {
    const mimes = formatosDoTipo(tipo);
    const dossies: DossieNaTela[] = dossiesDaOrg
      .filter((item) => item.documento.tipo_documento_id === tipo.id)
      .map((item) => {
        const versoes = versoesDoDocumento(db, ctx, item.documento.id).map(versaoNaTela);
        return {
          id: item.documento.id,
          titulo: item.documento.titulo,
          status: item.status,
          rotuloStatus: rotuloPublicoDocumento(item.status),
          descricaoStatus: descricaoPublicaDocumento(item.status),
          exigeAcao: exigeAcaoDoCliente(item.status),
          atual: versoes.find((v) => v.atual) ?? null,
          versoes,
        };
      });

    const obrigatoriedade = obrigatoriedadeDe(tipo);
    const teto = tetoDeTamanho(tipo.tamanho_maximo_bytes);
    // "Pendente" é o que trava o envio (ver `pendenciasDoEnvio`): obrigatório
    // sem nenhum arquivo entregue. Arquivo em análise já basta — a aprovação é
    // da equipe e acontece depois.
    const entregue = dossies.some((d) => satisfazExigencia(d.status) || d.status === 'PENDENTE');

    return {
      chave: tipo.chave,
      nome: tipo.nome,
      descricao: tipo.descricao,
      obrigatoriedade,
      condicao: tipo.condicao,
      multiplos: tipo.multiplos === 1,
      extensoes: extensoesDe(mimes)
        .map((extensao) => `.${extensao}`)
        .join(','),
      formatos: formatosLegiveis(mimes),
      tetoBytes: teto,
      tetoLegivel: tamanhoLegivel(teto),
      dossies,
      status: statusDoGrupo(dossies),
      pendente: obrigatoriedade === 'OBRIGATORIO' && !entregue,
    };
  });
}

/** As três contagens que os dois cabeçalhos de documentos leem dos grupos. */
export function contagensDosGrupos(grupos: readonly GrupoDocumento[]): {
  obrigatoriosFaltando: number;
  enviados: number;
  exigindoAcao: number;
} {
  return {
    obrigatoriosFaltando: grupos.filter((g) => g.pendente).length,
    enviados: grupos.reduce((total, g) => total + g.dossies.length, 0),
    exigindoAcao: grupos.reduce(
      (total, g) => total + g.dossies.filter((d) => d.exigeAcao).length,
      0,
    ),
  };
}

/** Monta o passo de documentos do cadastro da organização da sessão. */
export function visaoDosDocumentos(db: Banco, ctx: Contexto): VisaoDocumentos {
  // Guarda repetida aqui, e não só em `gruposDeDocumentos`: esta função também
  // lê o cadastro da empresa (protocolo e status), e guarda que vale por
  // chamada de apoio é guarda emprestada (D-250).
  exigirEscopo(ctx, 'CLIENTE');
  exigirPermissao(ctx, PERMISSAO_LEITURA_DOCUMENTO);
  const lead = cadastroAberto(db, ctx);
  // Recorte por cadastro: com um cadastro fechado e outro em preenchimento, sem
  // o `lead` esta tela mostraria o dossiê do cadastro antigo como se fosse
  // deste, e o passo de documentos apareceria cumprido (D-261). Sem cadastro
  // aberto, responde pela organização inteira — é o dado da própria empresa.
  const grupos = gruposDeDocumentos(db, ctx, { lead: lead?.id ?? null });

  return {
    grupos,
    ...contagensDosGrupos(grupos),
    cadastroEnviado: lead !== null && lead.status !== 'RASCUNHO',
    protocolo: lead?.protocolo ?? null,
  };
}
