/**
 * Link assinado de curta validade para abrir ou baixar um documento
 * (seção 8: "URLs assinadas com expiração").
 *
 * O que o link é e o que ele **não** é:
 *
 *   * ele é um bilhete assinado que diz "esta organização pode ler esta versão
 *     deste documento até esta hora, para esta ação". Ele não é credencial: não
 *     substitui a sessão. Quem apresenta o bilhete também precisa estar
 *     autenticado na organização dona do documento, e a verificação cobra isso;
 *   * ele não aponta para o armazenamento. O arquivo sai sempre pela rota da
 *     aplicação, que lê pelo adaptador. Um adaptador de nuvem que emitisse URL
 *     pré-assinada direta tiraria essa conferência do caminho.
 *
 * Por que amarrar a organização dentro do bilhete, se a sessão já diz qual é:
 * defesa em profundidade. Um defeito futuro que montasse a consulta com o id do
 * documento vindo da URL — o engano mais comum deste tipo de tela — ainda
 * falharia aqui, porque o bilhete não bate com a organização da sessão.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config/ambiente.ts';

/** Ações que um bilhete pode autorizar. Separadas de propósito. */
export const ACOES_LINK = ['VISUALIZACAO', 'DOWNLOAD'] as const;
export type AcaoLink = (typeof ACOES_LINK)[number];

export type ConteudoLink = {
  organizationId: string;
  documentoId: string;
  versaoId: string;
  acao: AcaoLink;
  /** Instante de expiração, em segundos do epoch. */
  expiraEmSegundos: number;
};

export type MotivoRecusa =
  | 'FORMATO'
  | 'ASSINATURA'
  | 'EXPIRADO'
  | 'ORGANIZACAO'
  | 'DOCUMENTO'
  | 'ACAO';

export class LinkInvalidoError extends Error {
  readonly motivo: MotivoRecusa;
  constructor(motivo: MotivoRecusa) {
    // A mensagem é a mesma para quem vê a tela; o motivo fica no registro de
    // acesso e no log. Dizer "assinatura inválida" a quem está sondando é
    // ensinar o que ajustar na próxima tentativa.
    super('Link de documento inválido ou expirado.');
    this.name = 'LinkInvalidoError';
    this.motivo = motivo;
  }
}

const VERSAO = 'v1';
const SEPARADOR = '.';

/** Chave derivada do segredo da aplicação, separada por domínio de uso. */
function chave(): Buffer {
  return createHmac('sha256', config.appSecret).update('documento-link-v1').digest();
}

function assinar(corpo: string): string {
  return createHmac('sha256', chave()).update(corpo).digest('base64url');
}

function iguais(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}

/**
 * Validade padrão do bilhete, em segundos. Curta de propósito: o link existe
 * para a aba que está abrindo o documento agora, não para ser guardado.
 */
export function validadeSegundos(): number {
  return config.documentoLinkValidadeSegundos;
}

/** Os ids não podem carregar o separador, senão o corpo assinado fica ambíguo. */
function idSeguro(valor: string, campo: string): string {
  if (valor.length === 0 || valor.length > 80 || !/^[A-Za-z0-9_-]+$/.test(valor)) {
    throw new Error(`Id inválido para link de documento em "${campo}": ${valor}`);
  }
  return valor;
}

function corpoDe(conteudo: ConteudoLink): string {
  return [
    VERSAO,
    idSeguro(conteudo.organizationId, 'organizationId'),
    idSeguro(conteudo.documentoId, 'documentoId'),
    idSeguro(conteudo.versaoId, 'versaoId'),
    conteudo.acao,
    String(conteudo.expiraEmSegundos),
  ].join(SEPARADOR);
}

/**
 * Emite o bilhete. `agoraSegundos` é injetável para o teste poder olhar o
 * passado e o futuro sem esperar.
 */
export function emitirLink(
  entrada: Omit<ConteudoLink, 'expiraEmSegundos'> & { validadeSegundos?: number },
  agoraSegundos: number = Math.floor(Date.now() / 1000),
): { token: string; expiraEmSegundos: number; expiraEm: string } {
  const validade = entrada.validadeSegundos ?? validadeSegundos();
  if (!Number.isInteger(validade) || validade < 1 || validade > 3600) {
    // Teto de uma hora: bilhete de documento com validade longa é o mesmo que
    // URL pública com passo extra.
    throw new Error(`Validade de link fora do intervalo aceito (1 a 3600s): ${validade}`);
  }
  const expiraEmSegundos = agoraSegundos + validade;
  const conteudo: ConteudoLink = { ...entrada, expiraEmSegundos };
  const corpo = corpoDe(conteudo);
  return {
    token: `${corpo}${SEPARADOR}${assinar(corpo)}`,
    expiraEmSegundos,
    expiraEm: new Date(expiraEmSegundos * 1000).toISOString(),
  };
}

/**
 * Confere o bilhete contra quem o apresenta.
 *
 * A ordem das conferências importa: assinatura antes de qualquer coisa, porque
 * ler campo de bilhete não assinado é ler o que o atacante escreveu. Depois
 * expiração, depois a amarração com a organização da sessão, o documento pedido
 * e a ação pretendida.
 */
export function verificarLink(
  token: string,
  esperado: {
    organizationId: string;
    documentoId?: string;
    acao?: AcaoLink;
  },
  agoraSegundos: number = Math.floor(Date.now() / 1000),
): ConteudoLink {
  const partes = token.split(SEPARADOR);
  if (partes.length !== 7) throw new LinkInvalidoError('FORMATO');
  const [versao, organizationId, documentoId, versaoId, acao, expira, assinatura] = partes as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  if (versao !== VERSAO) throw new LinkInvalidoError('FORMATO');
  if (!ACOES_LINK.includes(acao as AcaoLink)) throw new LinkInvalidoError('FORMATO');
  if (!/^[0-9]{1,15}$/.test(expira)) throw new LinkInvalidoError('FORMATO');

  const corpo = partes.slice(0, 6).join(SEPARADOR);
  if (!iguais(assinatura, assinar(corpo))) throw new LinkInvalidoError('ASSINATURA');

  const expiraEmSegundos = Number(expira);
  if (expiraEmSegundos <= agoraSegundos) throw new LinkInvalidoError('EXPIRADO');

  if (organizationId !== esperado.organizationId) throw new LinkInvalidoError('ORGANIZACAO');
  if (esperado.documentoId && documentoId !== esperado.documentoId) {
    throw new LinkInvalidoError('DOCUMENTO');
  }
  if (esperado.acao && acao !== esperado.acao) throw new LinkInvalidoError('ACAO');

  return {
    organizationId,
    documentoId,
    versaoId,
    acao: acao as AcaoLink,
    expiraEmSegundos,
  };
}

/** Texto do motivo, para gravar em `documento_acessos.motivo`. */
export function descricaoDoMotivo(motivo: MotivoRecusa): string {
  switch (motivo) {
    case 'FORMATO':
      return 'link malformado';
    case 'ASSINATURA':
      return 'assinatura do link não confere';
    case 'EXPIRADO':
      return 'link expirado';
    case 'ORGANIZACAO':
      return 'link emitido para outra organização';
    case 'DOCUMENTO':
      return 'link emitido para outro documento';
    case 'ACAO':
      return 'link emitido para outra ação';
  }
}
