/**
 * Os motivos de recusa da cobrança (tarefa 5.3).
 *
 * Separados de `assinaturas.ts` para que `mensagens-cobranca.ts` — lido também
 * pela montagem da tela — não arraste o driver do banco consigo (D-111).
 */
import type { MotivoFalhaDerivacao } from './derivacao.ts';

export type MotivoFalhaAssinatura =
  | MotivoFalhaDerivacao
  | 'contrato_inexistente'
  | 'contrato_nao_ativo'
  | 'versao_inexistente'
  | 'versao_nao_aceita'
  | 'sem_inicio_de_vigencia'
  | 'assinatura_existente'
  | 'assinatura_inexistente'
  | 'transicao_invalida'
  | 'motivo_obrigatorio';
