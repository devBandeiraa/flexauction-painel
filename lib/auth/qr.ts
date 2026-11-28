/**
 * QR de texto curto, como desenho vetorial (tarefa 4.14).
 *
 * Existe para a tela da Central poder mostrar o `otpauth://` apontado pela
 * câmera, que é como a pessoa configura o autenticador quando está no
 * computador e o aplicativo está no celular. Digitar a chave de 32 caracteres
 * à mão continua disponível ao lado: o QR é o caminho rápido, não o único.
 *
 * Por que não desenhar o QR aqui dentro: codificador de QR é máquina de
 * estados com correção de erro Reed-Solomon, e a versão escrita às pressas
 * gera código que *parece* certo e não lê. Entrou `qrcode-svg` (uma dependência,
 * zero dependências transitivas, ver D-B04).
 *
 * O que sai daqui é **só o atributo `d`** de um `path`, e não SVG montado em
 * texto: a tela desenha o seu próprio `<svg>` em JSX. Assim nenhuma marcação
 * vinda de biblioteca entra na página por `dangerouslySetInnerHTML` — o
 * conteúdo é confiável (base32 e o nosso próprio emissor), mas o caminho que
 * não existe não precisa ser auditado.
 */
import QRCode from 'qrcode-svg';

/** Lado do desenho em unidades do `viewBox`. Valor sem unidade: a tela escala. */
export const LADO_QR = 100;

export type DesenhoQr = {
  /** Atributo `d` de um único `<path>`. */
  caminho: string;
  lado: number;
};

export function qrDeTexto(texto: string): DesenhoQr {
  const svg = new QRCode({
    content: texto,
    // Quatro módulos de zona de silêncio, como a norma do QR pede. Ficava em
    // zero, e a borda era a moldura da tela — que dava 3,7 módulos e deixava a
    // leitura na margem do que a câmera aceita.
    padding: 4,
    width: LADO_QR,
    height: LADO_QR,
    ecl: 'M',
    // Um `path` só, em vez de um `<rect>` por módulo: são centenas de nós, e o
    // HTML da página triplicava de tamanho sem nenhum ganho.
    join: true,
    container: 'none',
  }).svg();

  const caminho = /\sd="([^"]+)"/.exec(svg)?.[1];
  if (!caminho) {
    // Só acontece se a biblioteca mudar o formato de saída numa atualização.
    // Falhar alto aqui é melhor que a tela mostrar um quadrado vazio que a
    // câmera nunca lê e ninguém sabe por quê.
    throw new Error('QR sem caminho: formato de saída inesperado em qrcode-svg.');
  }
  return { caminho, lado: LADO_QR };
}
