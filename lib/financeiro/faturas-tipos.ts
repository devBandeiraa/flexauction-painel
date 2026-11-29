/**
 * Os motivos de recusa do faturamento (tarefa 5.4).
 *
 * Em módulo próprio, sem nenhuma dependência de servidor, pela mesma regra de
 * `assinaturas-tipos.ts` (D-111): a frase de cada motivo é lida pela tela, que
 * é `'use client'`, e importar o serviço arrastaria o driver do banco para o
 * pacote do navegador.
 */
import type { MotivoFalhaAssinatura } from './assinaturas-tipos.ts';

export type MotivoFalhaFatura =
  /** Os motivos herdados da derivação: contrato, versão e condição. */
  | MotivoFalhaAssinatura
  /** A assinatura existe, mas o estado dela não gera fatura. */
  | 'assinatura_nao_cobra'
  /** Não há ciclo em aberto: `proxima_competencia` nula. */
  | 'sem_competencia'
  /** A competência a faturar já passou do fim da vigência. */
  | 'fim_de_vigencia'
  /** Já existe fatura viva desta assinatura nesta competência. */
  | 'fatura_existente'
  /** A condição congelada na assinatura não é mais a da versão aceita. */
  | 'condicoes_divergentes'
  /** A soma das linhas não dá fatura emitível (zero ou negativa). */
  | 'total_invalido'
  | 'fatura_inexistente'
  /** `PAGA` não se declara: ela é consequência do pagamento registrado. */
  | 'pagamento_exige_registro';
