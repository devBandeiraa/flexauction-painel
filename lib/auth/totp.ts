/**
 * TOTP (RFC 6238) e base32 (RFC 4648), implementados aqui.
 *
 * Nada de dependência nova: o algoritmo é HMAC-SHA1 sobre o contador de tempo,
 * e o Node já traz o HMAC. Uma biblioteca a mais para trinta linhas de conta
 * seria superfície de ataque sem ganho (D-011 e o limite "prefira o que o
 * projeto já usa").
 *
 * Parâmetros: SHA-1, 6 dígitos, passo de 30 segundos — o que Google
 * Authenticator, Authy, 1Password e Microsoft Authenticator leem sem
 * configuração.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const DIGITOS = 6;
export const PASSO_SEGUNDOS = 30;
export const ALGORITMO_TOTP = 'TOTP-SHA1-6-30';

const ALFABETO_BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function paraBase32(dados: Uint8Array): string {
  let bits = 0;
  let valor = 0;
  let saida = '';
  for (const byte of dados) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      saida += ALFABETO_BASE32[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) saida += ALFABETO_BASE32[(valor << (5 - bits)) & 31];
  return saida;
}

export function deBase32(texto: string): Buffer {
  const limpo = texto.toUpperCase().replaceAll(/[\s=-]/g, '');
  let bits = 0;
  let valor = 0;
  const bytes: number[] = [];
  for (const caractere of limpo) {
    const indice = ALFABETO_BASE32.indexOf(caractere);
    if (indice === -1) throw new Error(`Caractere inválido em base32: ${caractere}`);
    valor = (valor << 5) | indice;
    bits += 5;
    if (bits >= 8) {
      bytes.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Segredo novo. 20 bytes é o tamanho recomendado para HMAC-SHA1. */
export function gerarSegredoTotp(): string {
  return paraBase32(randomBytes(20));
}

export function passoDe(agora: Date): number {
  return Math.floor(agora.getTime() / 1000 / PASSO_SEGUNDOS);
}

/** Código de um passo específico do contador. */
export function codigoDoPasso(segredoBase32: string, passo: number): string {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(passo));

  const digest = createHmac('sha1', deBase32(segredoBase32)).update(contador).digest();
  // Truncagem dinâmica da RFC 4226.
  const deslocamento = digest[digest.length - 1]! & 0x0f;
  const binario =
    ((digest[deslocamento]! & 0x7f) << 24) |
    ((digest[deslocamento + 1]! & 0xff) << 16) |
    ((digest[deslocamento + 2]! & 0xff) << 8) |
    (digest[deslocamento + 3]! & 0xff);

  return String(binario % 10 ** DIGITOS).padStart(DIGITOS, '0');
}

export function codigoAtual(segredoBase32: string, agora: Date = new Date()): string {
  return codigoDoPasso(segredoBase32, passoDe(agora));
}

export function comparacaoConstante(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export type ConferenciaTotp = { ok: true; passo: number } | { ok: false };

/**
 * Confere o código aceitando uma janela de tolerância em passos, para relógio
 * de celular adiantado ou atrasado. Devolve o passo aceito, que o chamador
 * grava para barrar reuso do mesmo código.
 */
export function conferirCodigo(
  segredoBase32: string,
  codigo: string,
  agora: Date = new Date(),
  tolerancia = 1,
): ConferenciaTotp {
  const limpo = codigo.replaceAll(/\s/g, '');
  if (!new RegExp(`^\\d{${DIGITOS}}$`).test(limpo)) return { ok: false };

  const atual = passoDe(agora);
  for (let delta = -tolerancia; delta <= tolerancia; delta += 1) {
    const passo = atual + delta;
    if (comparacaoConstante(limpo, codigoDoPasso(segredoBase32, passo))) {
      return { ok: true, passo };
    }
  }
  return { ok: false };
}

/**
 * URI `otpauth://` que o aplicativo autenticador lê por QR Code ou à mão.
 * O rótulo leva o emissor e a conta, como manda a convenção do Key Uri Format.
 */
export function uriOtpauth(dados: {
  segredoBase32: string;
  conta: string;
  emissor: string;
}): string {
  const rotulo = encodeURIComponent(`${dados.emissor}:${dados.conta}`);
  const parametros = new URLSearchParams({
    secret: dados.segredoBase32,
    issuer: dados.emissor,
    algorithm: 'SHA1',
    digits: String(DIGITOS),
    period: String(PASSO_SEGUNDOS),
  });
  return `otpauth://totp/${rotulo}?${parametros.toString()}`;
}
