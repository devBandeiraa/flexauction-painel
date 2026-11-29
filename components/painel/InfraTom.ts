import type { TomEtiqueta } from '@/components/ui/Etiqueta';
import type { StatusAmbiente, StatusServico } from '@/lib/infraestrutura/inventario-tipos';
import type {
  SeveridadeIncidente,
  StatusIncidente,
  StatusManutencao,
} from '@/lib/infraestrutura/historico-tipos';

/**
 * Tom da etiqueta de estado do ambiente — um mapa só, para as telas que vierem.
 *
 * Nasce unificado de propósito: `tom-cliente.ts` virou mapa único depois de
 * duas cópias divergirem sem nenhum teste acusar, e o inventário já sabe que
 * terá uma segunda leitura (a infraestrutura contratada na Central, tarefa 6.4).
 *
 * Por que estas cores: verde é só para `ATIVO`, o único estado em que o
 * ambiente está servindo. `INDISPONIVEL` é erro porque é o estado que pede ação
 * agora; `EM_MANUTENCAO` é alerta porque é combinado e passa. Provisionando é
 * trabalho em curso, não problema, e desativado é histórico.
 *
 * Aqui ficou só a cor, que é decisão de interface. A regra de **o que dizer**
 * dos quatro serviços mora em `lib/infraestrutura/inventario-tipos.ts`
 * (`resumoDeServicos`): ela é afirmação sobre o estado do ambiente, precisa de
 * teste próprio, e o runner de testes não resolve o alias `@/` de um módulo de
 * `components/`.
 *
 * Módulo de tipos e mapas, sem nenhum import de servidor (defeito D-111).
 */
export function tomDoEstadoAmbiente(estado: StatusAmbiente): TomEtiqueta {
  if (estado === 'ATIVO') return 'sucesso';
  if (estado === 'INDISPONIVEL') return 'erro';
  if (estado === 'EM_MANUTENCAO') return 'alerta';
  if (estado === 'PROVISIONANDO') return 'informacao';
  return 'neutro';
}

/** `SEM_DADO` é neutro, e não verde: ausência de telemetria não é notícia boa. */
export function tomDoServico(status: StatusServico): TomEtiqueta {
  if (status === 'OK') return 'sucesso';
  if (status === 'ALERTA') return 'alerta';
  if (status === 'FALHA') return 'erro';
  return 'neutro';
}

/**
 * Tom do estado de uma janela de manutenção (tarefa 6.10).
 *
 * `CONCLUIDA` é verde porque é o fim bom: a janela aconteceu e passou.
 * `EM_ANDAMENTO` é alerta — é o único estado em que alguém pode estar sem o
 * ambiente agora. Planejada é informação, cancelada é histórico.
 */
export function tomDaManutencao(estado: StatusManutencao): TomEtiqueta {
  if (estado === 'CONCLUIDA') return 'sucesso';
  if (estado === 'EM_ANDAMENTO') return 'alerta';
  if (estado === 'PLANEJADA') return 'informacao';
  return 'neutro';
}

/**
 * Tom do estado de um incidente.
 *
 * Aberto é erro porque é o estado que pede ação agora; em análise e mitigado
 * seguem alerta, porque o cliente ainda sente alguma coisa; resolvido é verde,
 * e é o único que a seção 6.8 deixa fechar com a história escrita.
 */
export function tomDoIncidente(estado: StatusIncidente): TomEtiqueta {
  if (estado === 'RESOLVIDO') return 'sucesso';
  if (estado === 'ABERTO') return 'erro';
  return 'alerta';
}

/** Severidade: só `CRITICA` e `ALTA` ganham cor de urgência. */
export function tomDaSeveridade(severidade: SeveridadeIncidente): TomEtiqueta {
  if (severidade === 'CRITICA') return 'erro';
  if (severidade === 'ALTA') return 'alerta';
  if (severidade === 'MEDIA') return 'informacao';
  return 'neutro';
}
