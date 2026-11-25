/**
 * Geração do token de CSRF no runtime de borda (`middleware.ts`).
 *
 * Por que existe: o token precisa estar no cookie **antes** da primeira
 * renderização do formulário, senão o primeiro envio falha sempre. No Next.js
 * 14, um Server Component não pode gravar cookie — só o middleware, uma Server
 * Action ou um Route Handler podem. O middleware é o único que roda antes da
 * renderização, e ele roda na borda, onde `node:crypto` não existe.
 *
 * Então aqui o HMAC-SHA256 sai da Web Crypto (`crypto.subtle`), com a **mesma**
 * derivação de chave e o **mesmo** formato de `lib/seguranca/csrf.ts`:
 *
 *     chave      = HMAC-SHA256(APP_SECRET, "csrf-v1")
 *     assinatura = HMAC-SHA256(chave, "<nonce>|<vínculo>")  em base64url
 *     token      = "<nonce>.<assinatura>"
 *
 * Token gerado aqui é validado lá sem nenhuma conversão. O teste
 * `tests/seguranca/csrf-borda.test.ts` prova essa igualdade — é ela que mantém
 * os dois lados honestos.
 */
import { config } from '../config/ambiente.ts';

const codificador = new TextEncoder();

/** base64url sem preenchimento, igual ao `digest('base64url')` do Node. */
function base64url(bytes: ArrayBuffer | Uint8Array): string {
  const vista = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bruto = '';
  for (const b of vista) bruto += String.fromCharCode(b);
  return btoa(bruto).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

async function chaveDerivada(): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    codificador.encode(config.appSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  // O rótulo "csrf-v1" separa este uso de qualquer outro que derive do mesmo
  // APP_SECRET: uma assinatura de CSRF não vale como assinatura de outra coisa.
  const derivada = await crypto.subtle.sign('HMAC', material, codificador.encode('csrf-v1'));
  return crypto.subtle.importKey('raw', derivada, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
}

export async function assinarNaBorda(nonce: string, vinculo: string): Promise<string> {
  const chave = await chaveDerivada();
  const assinatura = await crypto.subtle.sign(
    'HMAC',
    chave,
    codificador.encode(`${nonce}|${vinculo}`),
  );
  return base64url(assinatura);
}

/** Token novo para o vínculo dado. Mesmo formato do `gerarTokenCsrf` do Node. */
export async function gerarTokenCsrfNaBorda(vinculo: string): Promise<string> {
  const nonce = base64url(crypto.getRandomValues(new Uint8Array(18)));
  return `${nonce}.${await assinarNaBorda(nonce, vinculo)}`;
}
