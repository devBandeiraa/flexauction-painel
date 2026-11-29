import type { TomEtiqueta } from '@/components/ui/Etiqueta';
import type { PrioridadeTicket, StatusTicket } from '@/lib/suporte/estados';
import type { SituacaoSla } from '@/lib/suporte/sla';

/**
 * Cor das etiquetas da fila de chamados — um mapa só, para as telas que vierem
 * (a 6.14 lista comunicados ao lado disto).
 *
 * Nasce unificado de propósito, como `InfraTom.ts`: `tom-cliente.ts` virou mapa
 * único depois de duas cópias divergirem sem nenhum teste acusar.
 *
 * Módulo de mapas, sem import de servidor (defeito D-111).
 */

/**
 * Por que estas cores no prazo: só `ESTOURADO` é vermelho, porque é o único
 * estado em que a Flex já descumpriu o combinado. `PROXIMO` é alerta — ainda dá
 * tempo —, e `DENTRO` e `CUMPRIDO` são neutros: prazo em ordem não é notícia, e
 * pintar de verde quinze linhas em ordem apaga a única que está vermelha.
 */
export function tomDoSla(situacao: SituacaoSla): TomEtiqueta {
  if (situacao === 'ESTOURADO') return 'erro';
  if (situacao === 'PROXIMO') return 'alerta';
  return 'neutro';
}

/**
 * Prioridade: `CRITICA` é erro porque é o degrau que interrompe a operação do
 * cliente, e `ALTA` é alerta. `MEDIA` e `BAIXA` são neutras — a escala só
 * comunica se os degraus de baixo forem discretos.
 */
export function tomDaPrioridade(prioridade: PrioridadeTicket | null): TomEtiqueta {
  if (prioridade === 'CRITICA') return 'erro';
  if (prioridade === 'ALTA') return 'alerta';
  return 'neutro';
}

/**
 * Estado: `RESOLVIDO` é o único verde, porque é o único em que o trabalho
 * terminou com o problema resolvido. `ABERTO` é informação (ninguém pegou),
 * `AGUARDANDO_CLIENTE` é neutro — a bola não está com a Flex — e `FECHADO` é
 * histórico.
 */
export function tomDoStatusTicket(status: StatusTicket): TomEtiqueta {
  if (status === 'RESOLVIDO') return 'sucesso';
  if (status === 'ABERTO') return 'informacao';
  if (status === 'EM_ATENDIMENTO') return 'alerta';
  return 'neutro';
}
