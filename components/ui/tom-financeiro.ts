import type { SituacaoCobranca } from '@/lib/financeiro/interno/contas-tipos';
import type { TomEtiqueta } from './Etiqueta';

/**
 * Tom da etiqueta de situação de cobrança — um mapa só, para as telas do
 * financeiro interno (lista, conciliação e relatórios).
 *
 * Por que estas cores: verde é só para `RECEBIDO`, o único caso em que ninguém
 * precisa fazer nada. `VENCIDO` é o único vermelho, porque é o único que
 * significa que o combinado já foi rompido — e um financeiro em que metade da
 * tela é vermelha não distingue o que cobrar hoje. `PARCIAL` é alerta: entrou
 * algo, falta o resto. `PENDENTE` é neutro, porque fatura a vencer é o estado
 * normal de uma conta a receber, e não um aviso. `ESTORNADO` é informação: é
 * fato encerrado, nem bom nem ruim.
 *
 * Módulo de tipos e de um mapa, sem nenhum import de servidor: componente
 * `'use client'` o alcança (defeito D-111).
 */
export const TOM_SITUACAO_COBRANCA: Record<SituacaoCobranca, TomEtiqueta> = {
  RECEBIDO: 'sucesso',
  PARCIAL: 'alerta',
  VENCIDO: 'erro',
  PENDENTE: 'neutro',
  ESTORNADO: 'informacao',
};
