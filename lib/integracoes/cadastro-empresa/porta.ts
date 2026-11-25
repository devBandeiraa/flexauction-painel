/**
 * Porta de consulta de situação cadastral de CNPJ (seções 4.3 e 9).
 *
 * A especificação pede "validar dígitos e, **se possível**, situação cadastral
 * via serviço confiável". O dígito verificador é local
 * (`lib/dominio/documentos-br.ts`); a situação cadastral depende de fornecedor,
 * que é decisão humana. Por isso aqui só existe a interface neutra e um
 * adaptador de desenvolvimento que não consulta nada.
 *
 * Regra de produto embutida: **a consulta nunca é barreira de cadastro.** Se o
 * serviço estiver fora, ou não houver fornecedor, o cadastro segue com
 * `INDISPONIVEL` ou `NAO_CONSULTADA` e a análise humana decide (seção 4.6:
 * quem aprova é a equipe). Travar o interessado por indisponibilidade de
 * terceiro seria perder o lead por motivo que não é dele.
 */
import type { Porta } from '../porta.ts';

/** Valores da coluna `leads.situacao_cadastral` (006_cadastro.sql). */
export const SITUACOES_CADASTRAIS = [
  'NAO_CONSULTADA',
  'ATIVA',
  'INAPTA',
  'SUSPENSA',
  'BAIXADA',
  'NAO_ENCONTRADA',
  'INDISPONIVEL',
] as const;

export type SituacaoCadastral = (typeof SITUACOES_CADASTRAIS)[number];

export type ConsultaCnpj = {
  situacao: SituacaoCadastral;
  /** Quando o serviço devolve os dados oficiais, eles vêm aqui para conferência. */
  razaoSocial?: string;
  nomeFantasia?: string;
  /** CNAE principal, quando disponível. */
  atividadePrincipal?: string;
  consultadoEm: string;
  adaptador: string;
  /** `false` quando ninguém consultou nada de verdade. */
  consultaReal: boolean;
  /** Motivo legível quando a situação é `INDISPONIVEL`. Nunca traz segredo. */
  observacao?: string;
};

export type PortaCadastroEmpresa = Porta & {
  /** Consulta por CNPJ já normalizado (14 dígitos). */
  consultar(cnpj: string): Promise<ConsultaCnpj>;
};

/** A situação impede seguir com a análise comercial sem intervenção humana? */
export function exigeAtencaoHumana(situacao: SituacaoCadastral): boolean {
  return situacao === 'INAPTA' || situacao === 'SUSPENSA' || situacao === 'BAIXADA';
}

/** A consulta foi conclusiva? `NAO_CONSULTADA` e `INDISPONIVEL` não são. */
export function consultaConclusiva(situacao: SituacaoCadastral): boolean {
  return situacao !== 'NAO_CONSULTADA' && situacao !== 'INDISPONIVEL';
}

export function eSituacaoCadastral(valor: unknown): valor is SituacaoCadastral {
  return typeof valor === 'string' && (SITUACOES_CADASTRAIS as readonly string[]).includes(valor);
}
