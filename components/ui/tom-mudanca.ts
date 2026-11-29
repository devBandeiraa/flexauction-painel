import type { TomEtiqueta } from '@/components/ui/Etiqueta';
import type { StatusMudanca } from '@/lib/infraestrutura/solicitacoes-tipos';

/**
 * Tom da etiqueta de estado de uma solicitação de mudança — um mapa só, lido
 * pela Central e pela fila do Painel (tarefa 6.8).
 *
 * Por que estas cores: **verde é só `CONCLUIDA`**, o único estado em que a
 * mudança existe no ambiente. `APROVADA` e `AGENDADA` são promessa, e pintá-las
 * de verde diria ao cliente que acabou quando nada mudou ainda.
 * `AGUARDANDO_PAGAMENTO` é alerta porque é o único estado em que a vez é do
 * cliente — a cor serve para ele achar a linha que depende dele. `EXECUTANDO` é
 * alerta pelo motivo oposto: é o momento em que o ambiente pode oscilar.
 *
 * Mapa de interface, sem nenhum import de servidor (D-111).
 */
export function tomDoEstadoMudanca(status: StatusMudanca): TomEtiqueta {
  if (status === 'CONCLUIDA') return 'sucesso';
  if (status === 'RECUSADA') return 'erro';
  if (status === 'AGUARDANDO_PAGAMENTO' || status === 'EXECUTANDO') return 'alerta';
  return 'informacao';
}
