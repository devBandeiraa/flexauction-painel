/**
 * Borda de servidor do pedido de alteração de dado sensível, na Central
 * (seção 5.2; tarefa 4.4).
 *
 * É a costura entre o formulário e `solicitacoes-cadastrais.ts`: confere o
 * porteiro de mutação, traduz o `FormData` e devolve o estado que a tela
 * desenha. Nenhuma regra mora aqui — permissão, validação, isolamento, o
 * pendente único e a trilha são do serviço.
 *
 * A sessão é a única fonte da empresa. O formulário não carrega identificador
 * de organização: se carregasse, bastaria trocá-lo no navegador para abrir
 * pedido na ficha de outra empresa.
 */
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { banco } from '../db/driver.ts';
import { mensagemRecusa, protegerMutacao } from '../seguranca/requisicao.ts';
import {
  cancelarSolicitacao,
  solicitarAlteracao,
  MENSAGEM_RECUSA_CANCELAMENTO,
  MENSAGEM_RECUSA_PEDIDO,
} from '../cadastro/solicitacoes-cadastrais.ts';
import { CAMPO_PEDIDO, type EstadoPedidoAlteracao } from './estados.ts';

export type { EstadoPedidoAlteracao } from './estados.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e envie o pedido outra vez.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

/** O que a tela redesenha quando a resposta é recusa. */
function devolver(dados: FormData): Record<string, string> {
  return {
    [CAMPO_PEDIDO.campo]: texto(dados, CAMPO_PEDIDO.campo),
    [CAMPO_PEDIDO.valor]: texto(dados, CAMPO_PEDIDO.valor),
    [CAMPO_PEDIDO.justificativa]: texto(dados, CAMPO_PEDIDO.justificativa),
  };
}

/** Sessão da Central mais a proteção de mutação, na ordem das outras bordas. */
function abrirBorda(dados: FormData) {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();

  const leitura = sessaoDaArea('CENTRAL');
  if (!leitura.ok) return { ok: false as const, erro: MENSAGEM_SESSAO };

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: 'CENTRAL',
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

/**
 * Nome do campo da regra → nome do campo deste formulário.
 *
 * Aviso pendurado em campo que a tela não tem é aviso que ninguém lê: o que
 * não estiver aqui vira mensagem geral.
 */
const CAMPO_DA_REGRA: Record<string, string> = {
  valor: CAMPO_PEDIDO.valor,
  justificativa: CAMPO_PEDIDO.justificativa,
};

export async function processarPedidoDeAlteracao(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoPedidoAlteracao> {
  const valores = devolver(dados);
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, valores, tentativa };

  const resultado = solicitarAlteracao(
    borda.db,
    borda.ctx,
    {
      campo: texto(dados, CAMPO_PEDIDO.campo),
      valor: texto(dados, CAMPO_PEDIDO.valor),
      justificativa: texto(dados, CAMPO_PEDIDO.justificativa),
    },
    borda.escrita,
  );

  if (!resultado.ok) {
    const campos: Record<string, string> = {};
    for (const [nome, mensagem] of Object.entries(resultado.campos ?? {})) {
      const daTela = CAMPO_DA_REGRA[nome];
      if (daTela) campos[daTela] = mensagem;
    }
    const temCampo = Object.keys(campos).length > 0;
    return {
      // Com erro de campo, a mensagem geral sairia repetindo o óbvio ("confira
      // o novo valor") acima do campo que já o diz.
      erro: temCampo ? undefined : MENSAGEM_RECUSA_PEDIDO[resultado.motivo],
      campos: temCampo ? campos : undefined,
      valores,
      tentativa,
    };
  }

  return { pedido: resultado.rotulo, tentativa };
}

export async function processarCancelamentoDePedido(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoPedidoAlteracao> {
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = cancelarSolicitacao(
    borda.db,
    borda.ctx,
    texto(dados, CAMPO_PEDIDO.pedido),
    borda.escrita,
  );

  if (!resultado.ok) {
    return { erro: MENSAGEM_RECUSA_CANCELAMENTO[resultado.motivo], tentativa };
  }

  return { cancelado: resultado.rotulo, tentativa };
}
