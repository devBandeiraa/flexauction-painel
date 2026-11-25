/**
 * Porta de varredura antivírus (seção 4.4: "varredura antivírus").
 *
 * Nenhum fornecedor foi contratado. O adaptador `dev` **não varre nada** e diz
 * isso em voz alta, devolvendo `NAO_VERIFICADO`: responder `LIMPO` sem varrer
 * seria mentir para a equipe que analisa o documento, e é o tipo de mentira que
 * ninguém descobre até o dia em que importa.
 *
 * O que a porta devolve alimenta `documento_versoes.antivirus_status`, e
 * `arquivoLiberavel()` em `lib/dominio/documentos.ts` decide se o arquivo pode
 * sair. Arquivo `PENDENTE` ou `INFECTADO` não sai.
 */
import type { Porta } from '../porta.ts';
import type { StatusAntivirus } from '../../dominio/documentos.ts';

export type ArquivoParaVarrer = {
  /** Conteúdo em memória. O teto de tamanho do upload já foi aplicado antes. */
  conteudo: Uint8Array;
  nomeOriginal: string;
  tipoMime: string;
  /** sha256 em hexadecimal, para o fornecedor que faz consulta por hash. */
  sha256: string;
};

export type ResultadoVarredura = {
  status: StatusAntivirus;
  /** Nome da ameaça, quando houver. Nunca o conteúdo do arquivo. */
  detalhe: string | null;
  adaptador: string;
  verificadoEm: string;
};

export type PortaAntivirus = Porta & {
  varrer(arquivo: ArquivoParaVarrer): Promise<ResultadoVarredura>;
};

/**
 * Assinatura de teste padrão da indústria (EICAR). Qualquer antivírus de
 * verdade a reconhece, e é com ela que o adaptador `dev` consegue exercitar o
 * caminho de arquivo infectado sem precisar de vírus nenhum.
 *
 * A cadeia é montada por partes de propósito: escrita inteira num arquivo do
 * repositório, ela faria o antivírus da máquina de quem desenvolve colocar o
 * próprio código-fonte em quarentena.
 */
export const ASSINATURA_TESTE_EICAR = [
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}',
  '$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!',
  '$H+H*',
].join('');

export function pareceAssinaturaDeTeste(conteudo: Uint8Array): boolean {
  if (conteudo.byteLength > 4096) return false;
  return new TextDecoder('latin1').decode(conteudo).includes(ASSINATURA_TESTE_EICAR);
}
