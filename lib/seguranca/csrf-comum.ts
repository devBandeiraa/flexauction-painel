/**
 * Parte **pura** da proteção contra CSRF: nomes, áreas, vínculo e opções do
 * cookie.
 *
 * Existe separada de `csrf.ts` por um motivo concreto: `csrf.ts` importa
 * `node:crypto`, e o `middleware.ts` roda no runtime de borda, onde módulo
 * nativo do Node não existe. O middleware precisa saber o nome do cookie e o
 * vínculo — e nada mais. Então o que é texto mora aqui, e o que é criptografia
 * mora lá.
 *
 * `csrf.ts` reexporta tudo deste arquivo: quem consome a proteção continua
 * importando de um só lugar.
 */
import { emProducao } from '../config/ambiente.ts';

export type AreaProtegida = 'PAINEL' | 'CENTRAL' | 'PUBLICO';

/**
 * Dois cofres por área, e não um.
 *
 * O token anônimo (formulário de login, de recuperação, de cadastro) e o token
 * amarrado à sessão vivem em **cookies de nomes diferentes**. Num cofre só, o
 * token da sessão sobreviveria à própria sessão — ele vale 12 horas, a janela
 * de inatividade é de 1 hora — e ficaria ocupando o lugar do token anônimo na
 * tela de login. Resultado: quem voltasse depois de uma hora parado veria o
 * login recusar, com mensagem genérica, até recarregar a página.
 *
 * Separados, um não alcança o outro: o formulário de login lê sempre o cofre
 * anônimo, que o middleware mantém semeado, e sobra de sessão morta não atrapalha.
 */
export const NOME_COOKIE_CSRF_ANONIMO: Record<AreaProtegida, string> = {
  PAINEL: 'flex_csrf_anon_painel',
  CENTRAL: 'flex_csrf_anon_central',
  PUBLICO: 'flex_csrf_anon_publico',
};

export const NOME_COOKIE_CSRF: Record<AreaProtegida, string> = {
  PAINEL: 'flex_csrf_painel',
  CENTRAL: 'flex_csrf_central',
  PUBLICO: 'flex_csrf_publico',
};

/**
 * Nome do cookie para o vínculo em questão. A regra é a mesma de `vinculoDe`:
 * sem sessão, cofre anônimo; com sessão, cofre da sessão.
 */
export function nomeCookieCsrf(area: AreaProtegida, sessaoId?: string | null): string {
  return sessaoId ? NOME_COOKIE_CSRF[area] : NOME_COOKIE_CSRF_ANONIMO[area];
}

export const CAMPO_CSRF = '_csrf';
export const CABECALHO_CSRF = 'x-csrf-token';

const METODOS_SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function metodoMuta(metodo: string): boolean {
  return !METODOS_SEGUROS.has(metodo.toUpperCase());
}

/**
 * Vínculo do token: sempre a área, e o id da sessão quando há uma. Assim o
 * token da tela de login não serve a uma mutação autenticada, e o token de uma
 * área não serve à outra nem por coincidência de id.
 */
export function vinculoDe(area: AreaProtegida, sessaoId?: string | null): string {
  return sessaoId ? `${area}|ses:${sessaoId}` : `${area}|anonimo`;
}

/** Área de uma rota. É o que o middleware usa para escolher o cookie. */
export function areaDaRota(caminho: string): AreaProtegida {
  if (caminho === '/admin' || caminho.startsWith('/admin/')) return 'PAINEL';
  if (caminho === '/central' || caminho.startsWith('/central/')) return 'CENTRAL';
  return 'PUBLICO';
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
export function opcoesCookieCsrf(
  area: AreaProtegida,
  sessaoId?: string | null,
): OpcoesCookieCsrf {
  return {
    name: nomeCookieCsrf(area, sessaoId),
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: emProducao(),
    maxAge: VALIDADE_COOKIE_CSRF_SEGUNDOS,
  };
}
