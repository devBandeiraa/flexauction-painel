/**
 * Identificadores opacos. Id sequencial em URL convida a troca de id — o
 * ataque que a seção 8 manda testar. Todo id é aleatório e carrega um prefixo
 * curto que diz de que entidade ele é, o que ajuda a ler log e auditoria.
 */
import { randomUUID } from 'node:crypto';

export type PrefixoId =
  | 'org'
  | 'usr'
  | 'mem'
  | 'ses'
  | 'prt'
  | 'mfa'
  | 'rec'
  | 'tnt'
  | 'aud'
  | 'lim'
  | 'led'
  | 'doc'
  | 'eml'
  // Cadastro público (006_cadastro.sql).
  | 'ctt'
  | 'qst'
  | 'rsc'
  | 'pnd'
  | 'cns';

export function novoId(prefixo: PrefixoId): string {
  return `${prefixo}_${randomUUID().replaceAll('-', '')}`;
}
