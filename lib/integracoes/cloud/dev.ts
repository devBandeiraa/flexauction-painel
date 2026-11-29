/**
 * Adaptador de desenvolvimento da porta de provedor cloud (tarefa 6.9).
 *
 * **Não provisiona nada.** Registra a ordem no log, devolve
 * `status: 'SIMULADO'` com `realizaOperacaoReal: false` e pronto. É o único
 * comportamento honesto sem provedor contratado: a alternativa — devolver
 * `APLICADO` — faria a tela de infraestrutura afirmar que um ambiente foi
 * redimensionado quando ninguém encostou nele.
 *
 * Recusa iniciar fora do desenvolvimento local, como as outras portas: um
 * deploy que esquecer de trocar `CLOUD_ADAPTADOR` falha ao subir, em vez de
 * aceitar ordens de mudança em produção sem executar nenhuma.
 *
 * A autorização é conferida aqui também, por `exigirAutorizacao`. Conferir no
 * chamador não basta: o adaptador é quem "executaria", e é dele a última
 * chance de recusar uma mudança sem validação.
 */
import { log } from '../../log.ts';
import { recusarEmProducao } from '../porta.ts';
import {
  exigirAutorizacao,
  type OrdemDeProvisionamento,
  type PortaCloud,
  type RespostaDeProvisionamento,
} from './porta.ts';

export const VARIAVEL_ADAPTADOR = 'CLOUD_ADAPTADOR';
export const INTEGRACAO = 'Provedor cloud';

export type PortaCloudDev = PortaCloud & {
  /** As ordens recebidas neste processo, para o teste inspecionar. */
  ordens(): readonly OrdemDeProvisionamento[];
  limpar(): void;
};

export function criarPortaCloudDev(): PortaCloudDev {
  recusarEmProducao(INTEGRACAO, VARIAVEL_ADAPTADOR);

  const recebidas: OrdemDeProvisionamento[] = [];

  return {
    adaptador: 'dev',
    realizaOperacaoReal: false,
    // Nasce desligada e fica: "ativo" aqui significaria provedor contratado.
    ativo: false,

    async aplicar(ordem: OrdemDeProvisionamento): Promise<RespostaDeProvisionamento> {
      exigirAutorizacao(ordem.autorizacao);
      recebidas.push(ordem);

      log.info('cloud.dev.ordem-simulada', {
        operacao: ordem.operacao,
        ambiente: ordem.ambiente.id,
        provedor: ordem.ambiente.provedor,
        solicitacao: ordem.autorizacao.solicitacaoId,
      });

      return {
        adaptador: 'dev',
        realizaOperacaoReal: false,
        status: 'SIMULADO',
        // Sem o nome técnico da operação: ele já vem da linha do pedido, e
        // repeti-lo aqui punha "REDIMENSIONAR" em caixa alta no meio da tela.
        detalhe:
          'Ordem registrada sem provedor contratado. Nenhuma alteração foi aplicada na ' +
          'infraestrutura: o adaptador de desenvolvimento apenas registra o que foi pedido. ' +
          `Escopo combinado: ${ordem.escopo}`,
        mensagemErro: null,
      };
    },

    ordens: () => recebidas,
    limpar: () => {
      recebidas.length = 0;
    },
  };
}
