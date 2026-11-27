import type { StatusCliente } from '@/lib/dominio/cliente-status';
import type { TomEtiqueta } from './Etiqueta';

/**
 * Tom da etiqueta de estado do cliente — um mapa só, para as três telas.
 *
 * Nasceu copiado em `ListaClientes` e `FichaCliente` ("uma linha não muda de
 * cor ao ser aberta"), e a tarefa 4.2 juntou as duas cópias ao descobrir que a
 * Central precisaria de uma terceira. A tela da Central acabou sem etiqueta —
 * lá o estado é a manchete (D-283) —, mas a unificação fica: duas cópias da
 * mesma regra de cor divergem sem nenhum teste acusar.
 *
 * Por que estas cores: verde é só para `ATIVO`, o único estado em que o
 * produto está no ar e ninguém precisa fazer nada. Suspenso e encerrado são os
 * dois que barram o acesso ao sistema de leilões (seção 7) e ganham os dois
 * tons de alarme — suspenso é alerta porque volta, encerrado é erro porque não
 * volta. Prospect e em implantação são trabalho em curso, não problema.
 *
 * Módulo de tipos e de um mapa, sem nenhum import de servidor: componente
 * `'use client'` o alcança (defeito D-111).
 */
export function tomDoEstadoCliente(estado: StatusCliente): TomEtiqueta {
  if (estado === 'ATIVO') return 'sucesso';
  if (estado === 'SUSPENSO') return 'alerta';
  if (estado === 'ENCERRADO') return 'erro';
  if (estado === 'EM_IMPLANTACAO') return 'informacao';
  return 'neutro';
}
