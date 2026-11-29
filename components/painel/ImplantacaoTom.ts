import type { TomEtiqueta } from '@/components/ui/Etiqueta';
import type { EstadoImplantacao } from '@/lib/implantacao/estados';

/**
 * Cor das etiquetas da implantação — um mapa só, para a fila e a ficha não
 * divergirem.
 *
 * Nasce unificado de propósito, como `InfraTom.ts` e `SuporteTom.ts`:
 * `tom-cliente.ts` virou mapa único depois de duas cópias divergirem sem
 * nenhum teste acusar.
 *
 * Módulo de mapas, sem import de servidor (defeito D-111).
 */

/**
 * Por que estas cores: `CONCLUIDA` é o único verde, porque é o único estado em
 * que a entrada em produção está aprovada — e é esse o estado que a pessoa
 * procura na fila. `BLOQUEADA` é o único vermelho: é onde a Flex parou e
 * alguém precisa agir. `AGUARDANDO_CLIENTE` é alerta porque a bola está fora
 * da Flex e o tempo corre sem ninguém trabalhando.
 *
 * `NAO_INICIADA` é informação, e não alerta: o projeto acabou de nascer e
 * ninguém está atrasado por isso. `EM_ANDAMENTO` e `HOMOLOGACAO` são neutros —
 * trabalho em curso não é notícia, e pintar dez linhas em curso apaga a única
 * que está bloqueada.
 *
 * `null` é a empresa que virou cliente e não tem implantação nenhuma: alerta,
 * porque é o caso que se perde de vista — ninguém abriu o projeto, e sem
 * projeto o acesso ao produto nunca é liberado.
 */
export function tomDoEstadoImplantacao(estado: EstadoImplantacao | null): TomEtiqueta {
  if (estado === null) return 'alerta';
  if (estado === 'CONCLUIDA') return 'sucesso';
  if (estado === 'BLOQUEADA') return 'erro';
  if (estado === 'AGUARDANDO_CLIENTE') return 'alerta';
  if (estado === 'NAO_INICIADA') return 'informacao';
  return 'neutro';
}

/**
 * Tom do checklist de uma linha da fila.
 *
 * Só o que ainda falta é colorido, e só quando é obrigatório: item opcional
 * pendente não impede a entrada em produção, então pintá-lo mandaria a equipe
 * atrás do que não trava nada. Checklist inteiro fechado fica neutro, porque a
 * notícia da linha pronta é a etiqueta de estado, não a contagem.
 */
export function tomDoChecklist(obrigatoriosPendentes: number): TomEtiqueta {
  return obrigatoriosPendentes > 0 ? 'alerta' : 'neutro';
}
