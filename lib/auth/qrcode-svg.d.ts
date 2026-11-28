/**
 * Tipos de `qrcode-svg`, que não os traz nem tem pacote `@types`.
 *
 * Declaramos só o que `qr.ts` usa, e não a biblioteca inteira: declaração de
 * conveniência que mentisse sobre o resto seria pior que nenhuma.
 */
declare module 'qrcode-svg' {
  type OpcoesQr = {
    content: string;
    padding?: number;
    width?: number;
    height?: number;
    color?: string;
    background?: string;
    /** Nível de correção de erro. */
    ecl?: 'L' | 'M' | 'Q' | 'H';
    /** `true` junta todos os módulos num único `path`. */
    join?: boolean;
    container?: 'svg' | 'svg-viewbox' | 'g' | 'none';
  };

  export default class QRCode {
    constructor(opcoes: OpcoesQr | string);
    svg(): string;
  }
}
