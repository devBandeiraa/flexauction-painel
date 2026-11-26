/**
 * Fluxo da resposta a um pedido de complementação (seção 4.6), no servidor.
 *
 * É a borda entre o botão da Central e `responderComplementacao`: confere o
 * porteiro de mutação, traduz o `FormData` e devolve o estado que a tela
 * desenha. Nenhuma regra mora aqui — transição, permissão, isolamento e trilha
 * são do serviço.
 *
 * O id do pedido vem do corpo da requisição, e **isso não é furo de
 * isolamento**: o serviço busca a pendência pelo repositório, que filtra pela
 * organização da sessão. Id de outra empresa simplesmente não é encontrado, e
 * a resposta é a mesma de id inexistente — sem revelar que o registro existe.
 */
import { banco } from '../db/driver.ts';
import { protegerMutacao, mensagemRecusa } from '../seguranca/requisicao.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { PermissaoNegadaError } from '../auth/rbac.ts';
import {
  MENSAGEM_RECUSA_COMPLEMENTACAO,
  responderComplementacao,
} from './complementacao.ts';
import type { EstadoResposta } from './estados.ts';

export type { EstadoResposta } from './estados.ts';

export const CAMPO_PENDENCIA = 'pendencia';
export const CAMPO_MENSAGEM = 'mensagem';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

export async function processarResposta(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoResposta> {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();
  const pendenciaId = texto(dados, CAMPO_PENDENCIA);

  const leitura = sessaoDaArea('CENTRAL');
  if (!leitura.ok) {
    return {
      pendenciaId,
      erro: 'Sua sessão expirou. Entre de novo e responda outra vez.',
      tentativa,
    };
  }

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
  if (!protecao.ok) return { pendenciaId, erro: mensagemRecusa(protecao), tentativa };

  if (pendenciaId === '') {
    return {
      pendenciaId,
      erro: 'Não identificamos a qual pedido esta resposta se refere. Recarregue a página.',
      tentativa,
    };
  }

  try {
    const resultado = responderComplementacao(
      db,
      leitura.ctx,
      { pendenciaId, mensagem: texto(dados, CAMPO_MENSAGEM) },
      {
        ator: atorDoContexto(db, leitura.ctx),
        origem: origemDoContexto(leitura.ctx, { ip: protecao.ip, userAgent }),
      },
    );

    if (!resultado.ok) {
      return {
        pendenciaId,
        erro: MENSAGEM_RECUSA_COMPLEMENTACAO[resultado.motivo],
        tentativa,
      };
    }

    return { pendenciaId, respondido: true, tentativa };
  } catch (erro) {
    // Papel da empresa sem `cadastro.editar` (técnico, financeiro, consulta)
    // pode ver o pedido e não pode responder. A mensagem diz o que fazer, e
    // não qual permissão falta.
    if (erro instanceof PermissaoNegadaError) {
      return {
        pendenciaId,
        erro:
          'Seu perfil não responde a pedidos da análise. Fale com quem administra a conta da ' +
          'sua empresa na Central.',
        tentativa,
      };
    }
    throw erro;
  }
}
