/**
 * Proteção contra CSRF (seção 8).
 *
 * Três barreiras independentes, todas exigidas em toda mutação:
 *
 *  1. **método.** `GET`, `HEAD` e `OPTIONS` nunca alteram estado. Mutação só
 *     por `POST`, `PUT`, `PATCH` ou `DELETE`;
 *  2. **origem.** `Origin` (ou `Referer`, quando o navegador só manda esse)
 *     precisa bater com a origem da aplicação. `Sec-Fetch-Site: same-origin`
 *     conta como confirmação adicional, nunca como substituta;
 *  3. **token assinado em cookie duplo.** O cookie `flex_csrf_*` carrega
 *     `nonce.assinatura`; o formulário repete o mesmo valor no campo `_csrf`
 *     (ou no cabeçalho `x-csrf-token`). Site de terceiro consegue fazer o
 *     navegador enviar o cookie, mas não consegue ler para repetir o valor.
 *
 * A assinatura é HMAC-SHA256 sobre `nonce|vínculo` com chave derivada de
 * `APP_SECRET`. O **vínculo** amarra o token a um contexto: o id da sessão
 * quando há sessão, ou a área quando o visitante ainda é anônimo (tela de login,
 * cadastro público). Sem vínculo, um token legítimo obtido na área pública
 * valeria para uma mutação dentro da Central de outra pessoa.
 *
 * O cookie é `httpOnly`: todos os formulários da plataforma são renderizados no
 * servidor, então nenhum script precisa ler o token.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { config, emProducao } from '../config/ambiente.ts';

export type AreaProtegida = 'PAINEL' | 'CENTRAL' | 'PUBLICO';

export const NOME_COOKIE_CSRF: Record<AreaProtegida, string> = {
  PAINEL: 'flex_csrf_painel',
  CENTRAL: 'flex_csrf_central',
  PUBLICO: 'flex_csrf_publico',
};

export const CAMPO_CSRF = '_csrf';
export const CABECALHO_CSRF = 'x-csrf-token';

const METODOS_SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function metodoMuta(metodo: string): boolean {
  return !METODOS_SEGUROS.has(metodo.toUpperCase());
}

function chave(): Buffer {
  // Chave derivada por rótulo: o mesmo APP_SECRET assina coisas diferentes, e
  // um token de CSRF não pode valer como assinatura de outro propósito.
  return createHmac('sha256', config.appSecret).update('csrf-v1').digest();
}

function assinar(nonce: string, vinculo: string): string {
  return createHmac('sha256', chave()).update(`${nonce}|${vinculo}`).digest('base64url');
}

function iguais(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}

/**
 * Vínculo do token: sempre a área, e o id da sessão quando há uma. Assim o
 * token da tela de login não serve a uma mutação autenticada, e o token de uma
 * área não serve à outra nem por coincidência de id.
 */
export function vinculoDe(area: AreaProtegida, sessaoId?: string | null): string {
  return sessaoId ? `${area}|ses:${sessaoId}` : `${area}|anonimo`;
}

export function gerarTokenCsrf(vinculo: string): string {
  const nonce = randomBytes(18).toString('base64url');
  return `${nonce}.${assinar(nonce, vinculo)}`;
}

export type MotivoCsrf =
  | 'cookie_ausente'
  | 'token_ausente'
  | 'token_divergente'
  | 'token_malformado'
  | 'assinatura_invalida';

export type ResultadoCsrf = { ok: true } | { ok: false; motivo: MotivoCsrf };

/** Confere o par cookie/formulário e a assinatura. Não olha método nem origem. */
export function validarTokenCsrf(
  tokenCookie: string | null | undefined,
  tokenEnviado: string | null | undefined,
  vinculo: string,
): ResultadoCsrf {
  if (!tokenCookie) return { ok: false, motivo: 'cookie_ausente' };
  if (!tokenEnviado) return { ok: false, motivo: 'token_ausente' };
  if (!iguais(tokenCookie, tokenEnviado)) return { ok: false, motivo: 'token_divergente' };

  const partes = tokenCookie.split('.');
  if (partes.length !== 2) return { ok: false, motivo: 'token_malformado' };
  const [nonce, assinatura] = partes as [string, string];
  if (!nonce || !assinatura) return { ok: false, motivo: 'token_malformado' };
  if (!iguais(assinatura, assinar(nonce, vinculo))) {
    // Assinatura errada ou vínculo errado: do ponto de vista do atacante é a
    // mesma coisa, e distinguir só entregaria informação.
    return { ok: false, motivo: 'assinatura_invalida' };
  }
  return { ok: true };
}

export type MotivoOrigem = 'origem_ausente' | 'origem_externa' | 'origem_malformada';

export type ResultadoOrigem = { ok: true } | { ok: false; motivo: MotivoOrigem };

function origemDe(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** Origem que a aplicação reconhece como própria. */
export function origemPropria(): string {
  return origemDe(config.appUrl) ?? 'http://localhost:3001';
}

/**
 * Valida a origem da requisição que muta estado.
 *
 * `Origin` é o sinal preferido. Quando ele vem ausente — alguns navegadores
 * omitem em `POST` de formulário no mesmo site — cai para `Referer`. Se os dois
 * faltarem, só `Sec-Fetch-Site: same-origin` salva; sem nenhum dos três, a
 * requisição é recusada em vez de passar por omissão.
 */
export function verificarOrigem(
  cabecalhos: Headers,
  propria: string = origemPropria(),
): ResultadoOrigem {
  const site = cabecalhos.get('sec-fetch-site');
  const origem = cabecalhos.get('origin');
  const referer = cabecalhos.get('referer');

  if (origem && origem !== 'null') {
    const normalizada = origemDe(origem);
    if (!normalizada) return { ok: false, motivo: 'origem_malformada' };
    return normalizada === propria ? { ok: true } : { ok: false, motivo: 'origem_externa' };
  }

  if (referer) {
    const normalizada = origemDe(referer);
    if (!normalizada) return { ok: false, motivo: 'origem_malformada' };
    return normalizada === propria ? { ok: true } : { ok: false, motivo: 'origem_externa' };
  }

  if (site === 'same-origin' || site === 'none') return { ok: true };
  return { ok: false, motivo: 'origem_ausente' };
}

export type OpcoesCookieCsrf = {
  name: string;
  path: string;
  httpOnly: true;
  sameSite: 'lax';
  secure: boolean;
  maxAge: number;
};

export const VALIDADE_COOKIE_CSRF_SEGUNDOS = 12 * 60 * 60;

/**
 * `sameSite: 'lax'` aqui, e não `strict` como no cookie de sessão: o token
 * precisa existir já na primeira navegação vinda da landing para a tela de
 * login, senão o primeiro envio do formulário falharia sempre.
 * `path: '/'` porque a área pública (cadastro) e as duas áreas autenticadas
 * usam nomes de cookie diferentes, e cada nome já é exclusivo da sua área.
 */
export function opcoesCookieCsrf(area: AreaProtegida): OpcoesCookieCsrf {
  return {
    name: NOME_COOKIE_CSRF[area],
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: emProducao(),
    maxAge: VALIDADE_COOKIE_CSRF_SEGUNDOS,
  };
}
