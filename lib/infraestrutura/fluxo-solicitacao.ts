/**
 * Borda de servidor da solicitação de mudança (seções 5.6, 6.7 e 7; tarefa 6.8).
 *
 * Costura entre os formulários e `solicitacoes.ts`: confere a sessão da área
 * certa e o porteiro de mutação, traduz o `FormData` e devolve o estado que a
 * tela desenha. Nenhuma regra mora aqui — permissão, recorte por empresa,
 * requisitos de execução, ordem das escritas e trilha são do serviço.
 *
 * Três bordas e não uma, porque são três áreas e dois porteiros: pedir e
 * aceitar são atos do cliente, em sessão `CENTRAL`; decidir é ato da Flex, em
 * sessão `PAINEL`. Juntar as três num `switch` deixaria a área virar parâmetro
 * de formulário, que é o caminho mais curto para um cliente executar a própria
 * mudança.
 */
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { banco } from '../db/driver.ts';
import { mensagemRecusa, protegerMutacao } from '../seguranca/requisicao.ts';
import { ordenarProvisionamento } from './provisionamento.ts';
import {
  aceitarValor,
  decidirMudanca,
  entradaDaDecisao,
  entradaDoPedido,
  registrarPedido,
  type ResultadoMudanca,
} from './solicitacoes.ts';
import {
  DEFINICAO_ACAO,
  eAcaoMudanca,
  type EstadoMutacaoMudanca,
} from './solicitacoes-tipos.ts';

export type { EstadoMutacaoMudanca } from './solicitacoes-tipos.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e envie outra vez.';

const FRASE_MOTIVO: Record<string, string> = {
  sem_configuracao:
    'A sua empresa ainda não tem infraestrutura registrada, então não há o que expandir. Fale com a equipe da Flex Auction.',
  inexistente: 'Este pedido não existe mais.',
  opcao: 'Escolha uma opção do catálogo.',
  unidades: 'Revise a quantidade pedida.',
  tipo: 'Escolha aumentar ou reduzir a capacidade.',
};

/** Sessão da área mais a proteção de mutação, na ordem das outras bordas. */
function abrirBorda(area: 'CENTRAL' | 'PAINEL', dados: FormData) {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();

  const leitura = sessaoDaArea(area);
  if (!leitura.ok) return { ok: false as const, erro: MENSAGEM_SESSAO };

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area,
      acao: 'api.mutacao',
      identidade: leitura.ctx.userId,
      sessaoId: leitura.sessao.id,
      enderecoDireto: ip,
    },
    dados,
  );
  if (!protecao.ok) return { ok: false as const, erro: mensagemRecusa(protecao) };

  return {
    ok: true as const,
    db,
    ctx: leitura.ctx,
    escrita: {
      ator: atorDoContexto(db, leitura.ctx),
      origem: origemDoContexto(leitura.ctx, { ip: protecao.ip, userAgent }),
    },
  };
}

/** O resultado do serviço traduzido no estado que o formulário desenha. */
type AcaoGravada = NonNullable<EstadoMutacaoMudanca['gravado']>['acao'];

function responder(
  resultado: ResultadoMudanca,
  rotulo: string,
  acao: AcaoGravada,
  tentativa: number,
): EstadoMutacaoMudanca {
  if (resultado.ok) {
    return {
      gravado: { id: resultado.id, status: resultado.status, acao, rotulo },
      tentativa,
    };
  }
  if (resultado.motivo === 'campos' && resultado.campos) {
    return { campos: resultado.campos, tentativa };
  }
  // Recusa de campo que o serviço classificou por motivo específico vai nos
  // dois lugares: o campo mostra a frase curta, e o aviso geral explica.
  const erro = resultado.frase ?? FRASE_MOTIVO[resultado.motivo] ?? 'Não deu para gravar.';
  return resultado.campos ? { erro, campos: resultado.campos, tentativa } : { erro, tentativa };
}

/** O cliente pede a expansão ou a redução. */
export async function processarPedido(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoMutacaoMudanca> {
  const borda = abrirBorda('CENTRAL', dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = registrarPedido(
    borda.db,
    borda.ctx,
    entradaDoPedido(dados),
    borda.escrita,
  );
  return responder(resultado, 'Pedido registrado', 'solicitar', tentativa);
}

/** O cliente aceita o valor do pedido. */
export async function processarAceite(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoMutacaoMudanca> {
  const borda = abrirBorda('CENTRAL', dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const id = dados.get('solicitacao');
  const resultado = aceitarValor(
    borda.db,
    borda.ctx,
    typeof id === 'string' ? id.trim() : '',
    borda.escrita,
  );
  return responder(resultado, 'Valor aceito', 'aceitar', tentativa);
}

/** A Flex analisa, valida, aprova, cobra, agenda, executa, conclui ou recusa. */
export async function processarDecisao(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoMutacaoMudanca> {
  const borda = abrirBorda('PAINEL', dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const entrada = entradaDaDecisao(dados);
  // A ação é conferida **antes** da chamada: o serviço também recusa, mas uma
  // borda que chama primeiro e pergunta depois lê como se pudesse ter gravado.
  if (!eAcaoMudanca(entrada.acao)) {
    return { erro: 'Ação desconhecida.', tentativa };
  }
  const resultado = decidirMudanca(borda.db, borda.ctx, entrada, borda.escrita);
  const estado = responder(resultado, DEFINICAO_ACAO[entrada.acao].rotulo, entrada.acao, tentativa);

  // Entrou em execução: é aqui que a ordem vai ao provedor cloud, e **só** aqui.
  // Depois da transição, porque é o estado gravado que prova a autorização
  // (lista de requisitos vazia); e sem derrubar a resposta da tela se a porta
  // falhar: a decisão já está gravada, e a falha da ordem é registrada em
  // `provisionamentos` com status FALHOU pelo próprio serviço. Com o adaptador
  // `dev`, nada é provisionado e a linha nasce SIMULADO (tarefa 6.9).
  if (resultado.ok && resultado.status === 'EXECUTANDO') {
    const ordem = await ordenarProvisionamento(
      borda.db,
      borda.ctx,
      resultado.id,
      entrada.organizacao || undefined,
      borda.escrita,
    );
    if (!ordem.ok) {
      return { ...estado, erro: ordem.frase };
    }
  }

  return estado;
}
