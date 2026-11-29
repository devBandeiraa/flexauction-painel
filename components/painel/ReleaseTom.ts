import type { TomEtiqueta } from '@/components/ui/Etiqueta';
import type { EstadoDeploy, TipoNota, TipoRelease } from '@/lib/releases/estados';

/**
 * Cor das etiquetas das versões — um mapa só, para a lista e a ficha não
 * divergirem.
 *
 * Nasce unificado de propósito, como `ImplantacaoTom.ts`, `InfraTom.ts` e
 * `SuporteTom.ts`: `tom-cliente.ts` virou mapa único depois de duas cópias
 * divergirem sem nenhum teste acusar.
 *
 * Módulo de mapas, sem import de servidor (defeito D-111).
 */

/**
 * Estado da atualização de um ambiente.
 *
 * `FALHOU` é o único vermelho: é onde a atualização parou e alguém precisa
 * agir. `CONCLUIDO` é o único verde, porque é o único estado em que o ambiente
 * está de fato na versão — e é isso que a pessoa procura na cobertura.
 * `REVERTIDO` é alerta e não erro: o rollback funcionou, mas aquele ambiente
 * ficou fora da versão, e é fato que se perde de vista. `AGENDADO` é informação
 * (vai acontecer, ninguém está atrasado) e `EXECUTANDO` é neutro — trabalho em
 * curso não é notícia, e pintar dez linhas em curso apaga a única que falhou.
 */
export function tomDoEstadoDeploy(estado: EstadoDeploy): TomEtiqueta {
  if (estado === 'FALHOU') return 'erro';
  if (estado === 'CONCLUIDO') return 'sucesso';
  if (estado === 'REVERTIDO') return 'alerta';
  if (estado === 'AGENDADO') return 'informacao';
  return 'neutro';
}

/**
 * Tamanho da mudança da versão.
 *
 * Só `MAIOR` é colorido, e em alerta: é a versão que pede janela combinada com
 * o cliente, e pintar as três faria o aviso virar enfeite.
 */
export function tomDoTipoRelease(tipo: TipoRelease): TomEtiqueta {
  return tipo === 'MAIOR' ? 'alerta' : 'neutro';
}

/**
 * Tipo da nota de versão.
 *
 * Aqui a cor é categoria, não gravidade: as três são notícia boa, e o leitor
 * usa o tom para varrer "o que é novo" sem ler os títulos. Nenhuma recebe
 * vermelho — correção consertada é alívio, não problema.
 */
export function tomDoTipoNota(tipo: TipoNota): TomEtiqueta {
  if (tipo === 'FUNCIONALIDADE') return 'sucesso';
  if (tipo === 'MELHORIA') return 'informacao';
  return 'neutro';
}
