/**
 * Opções do cookie de sessão.
 *
 * Cookie por área: a sessão da Central e a do Painel moram em nomes
 * diferentes, com `path` diferente. Entrar no Painel não encosta na sessão da
 * Central, e um cookie vazado de uma área não serve à outra (seção 2).
 *
 * Este módulo não importa `next/headers`: ele só descreve o cookie, para poder
 * ser testado sem contexto de requisição.
 */
import { emProducao } from '../config/ambiente.ts';
import type { EscopoSessao } from './sessao.ts';

export const NOME_COOKIE: Record<EscopoSessao, string> = {
  CLIENTE: 'flex_sessao_central',
  FLEX: 'flex_sessao_painel',
};

export const CAMINHO_COOKIE: Record<EscopoSessao, string> = {
  CLIENTE: '/central',
  FLEX: '/admin',
};

export type OpcoesCookie = {
  name: string;
  path: string;
  httpOnly: true;
  sameSite: 'lax' | 'strict';
  secure: boolean;
  maxAge?: number;
};

/**
 * `sameSite: 'strict'` porque nenhuma navegação legítima chega a estas áreas
 * por link de terceiro: a landing manda para a tela de login, que é pública.
 * `secure` fica ligado em produção; em desenvolvimento o host é http://localhost.
 */
export function opcoesCookieSessao(
  escopo: EscopoSessao,
  validadeSegundos: number,
): OpcoesCookie {
  return {
    name: NOME_COOKIE[escopo],
    path: CAMINHO_COOKIE[escopo],
    httpOnly: true,
    sameSite: 'strict',
    secure: emProducao(),
    maxAge: validadeSegundos,
  };
}

/** Opções para apagar o cookie no logout. */
export function opcoesCookieExpirado(escopo: EscopoSessao): OpcoesCookie {
  return { ...opcoesCookieSessao(escopo, 0), maxAge: 0 };
}
