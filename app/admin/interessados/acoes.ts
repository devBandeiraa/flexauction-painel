'use server';

import {
  processarCriacaoDeProposta,
  type EstadoProposta,
} from '@/lib/propostas/fluxo-proposta';

import {
  processarAtribuicao,
  processarClassificacao,
  processarOrigem,
  type EstadoControleLead,
} from '@/lib/crm/fluxo-ficha-lead';
import {
  processarExclusaoDeInteracao,
  processarRegistroDeInteracao,
  processarStatusDeTarefa,
} from '@/lib/crm/fluxo-interacoes';
import {
  processarMovimentoDeEtapa,
  processarPrevisaoDeFechamento,
} from '@/lib/crm/fluxo-funil';
import { processarDecisaoDocumental } from '@/lib/documentos/fluxo-analise';
import {
  processarPromocaoDeCliente,
  type EstadoMutacaoCliente,
} from '@/lib/clientes/fluxo-cliente';

/**
 * Os dois controles do funil (tarefa 3.5b, seção 6.2, itens 7 e 8).
 *
 * Duas ações e não uma porque são dois gestos: mover de etapa reordena a fila e
 * muda o que a empresa vê na Central; revisar a previsão é correção de
 * estimativa, que a trilha grava com outro verbo.
 */
export async function moverEtapaDoInteressado(
  _anterior: EstadoControleLead,
  dados: FormData,
): Promise<EstadoControleLead> {
  return processarMovimentoDeEtapa(dados);
}

export async function definirPrevisaoDoInteressado(
  _anterior: EstadoControleLead,
  dados: FormData,
): Promise<EstadoControleLead> {
  return processarPrevisaoDeFechamento(dados);
}

/**
 * Os três controles da ficha do interessado (seção 6.2, item 3).
 *
 * Cada ação só repassa para o fluxo, como as ações do cadastro: a regra, a
 * sessão, o CSRF e a trilha moram em `lib/crm/`, que o teste alcança sem
 * simular o framework.
 *
 * Sem `revalidatePath`: a ficha é `force-dynamic` e o componente pede
 * `router.refresh()` quando a gravação passa, então a tela volta com o estado
 * novo — e a trilha de auditoria também.
 */
export async function classificarInteressado(
  _anterior: EstadoControleLead,
  dados: FormData,
): Promise<EstadoControleLead> {
  return processarClassificacao(dados);
}

export async function atribuirInteressado(
  _anterior: EstadoControleLead,
  dados: FormData,
): Promise<EstadoControleLead> {
  return processarAtribuicao(dados);
}

export async function registrarOrigemDoInteressado(
  _anterior: EstadoControleLead,
  dados: FormData,
): Promise<EstadoControleLead> {
  return processarOrigem(dados);
}

/**
 * As três ações do histórico de interações (tarefa 3.4b, seção 6.2, item 4).
 *
 * Mesmo padrão das de cima: só repassam para o fluxo, que é onde moram a
 * sessão, o CSRF, a permissão, a regra e a trilha. Sem `revalidatePath` pelo
 * mesmo motivo — a ficha é `force-dynamic` e o componente pede
 * `router.refresh()` quando a gravação passa.
 */
export async function registrarInteracaoDoInteressado(
  _anterior: EstadoControleLead,
  dados: FormData,
): Promise<EstadoControleLead> {
  return processarRegistroDeInteracao(dados);
}

export async function mudarStatusDaTarefa(
  _anterior: EstadoControleLead,
  dados: FormData,
): Promise<EstadoControleLead> {
  return processarStatusDeTarefa(dados);
}

export async function excluirInteracaoDoInteressado(
  _anterior: EstadoControleLead,
  dados: FormData,
): Promise<EstadoControleLead> {
  return processarExclusaoDeInteracao(dados);
}

/**
 * A decisão documental (tarefa 3.6b, seções 4.4 e 6.2).
 *
 * Mesmo padrão das anteriores: só repassa para o fluxo, que é onde moram a
 * sessão, o CSRF, a permissão, a regra e a trilha. `async` de verdade aqui —
 * `analisarDocumento` é assíncrona porque a pendência que a recusa abre avisa
 * o representante por e-mail.
 */
export async function decidirDocumentoDoInteressado(
  _anterior: EstadoControleLead,
  dados: FormData,
): Promise<EstadoControleLead> {
  return processarDecisaoDocumental(dados);
}

/**
 * Promover o interessado ganho a cliente (tarefa 3.9c, seções 6.3 e 7).
 *
 * Mora nas ações do interessado porque é na ficha dele que o gesto acontece,
 * ainda que o que ele escreva seja a ficha de cliente. A permissão é
 * `cliente.editar`, conferida pela borda.
 *
 * Mesmo padrão das outras: só repassa para o fluxo. Sem `revalidatePath` —
 * a ficha é `force-dynamic` e o componente pede `router.refresh()` quando a
 * gravação passa, que é o que troca o botão pelo link para a ficha de cliente.
 */
export async function promoverInteressadoACliente(
  _anterior: EstadoMutacaoCliente,
  dados: FormData,
): Promise<EstadoMutacaoCliente> {
  return processarPromocaoDeCliente(dados);
}

/**
 * Criar a proposta a partir do cadastro (tarefa 3.11b, seção 6.4).
 *
 * Mora nas ações do interessado porque é na ficha dele que o gesto acontece,
 * como a promoção a cliente. A empresa dona é lida do próprio lead, nunca do
 * formulário (D-100); a permissão é `proposta.editar`, conferida pela borda, e
 * `preco.ler`, conferida pelo fluxo logo depois.
 *
 * Devolve `EstadoProposta`, e não `EstadoControleLead`: é a única ação desta
 * ficha que devolve um id — o da proposta criada, com que o componente leva a
 * pessoa ao construtor. Sem `revalidatePath`, porque o trabalho continua na
 * outra tela e a navegação já a carrega inteira.
 */
export async function criarPropostaDoInteressado(
  _anterior: EstadoProposta,
  dados: FormData,
): Promise<EstadoProposta> {
  return processarCriacaoDeProposta(dados);
}
