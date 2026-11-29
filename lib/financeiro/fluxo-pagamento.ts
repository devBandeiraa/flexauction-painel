/**
 * Borda de servidor do pagamento de fatura, na Central (seção 5.5; tarefa 5.7).
 *
 * É a costura entre o botão e `pagamento-fatura.ts`: confere a sessão e o
 * porteiro de mutação, lê o id da fatura do `FormData` e devolve o estado que a
 * tela desenha. Nenhuma regra mora aqui — permissão, gateway ligado, situação
 * da fatura, saldo, cartão, idempotência, trilha e isolamento são do serviço.
 *
 * A sessão é a única fonte da empresa. O formulário carrega o id da fatura, e
 * isso é seguro porque o serviço o procura **dentro** da empresa da sessão: id
 * de fatura de outra empresa não é encontrado.
 */
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { banco } from '../db/driver.ts';
import { formatarReais } from '../dominio/dinheiro.ts';
import { mensagemRecusa, protegerMutacao } from '../seguranca/requisicao.ts';
import {
  MENSAGEM_RECUSA_PAGAMENTO,
  pagarFaturaDaCentral,
} from './pagamento-fatura.ts';
import { CAMPO_PAGAMENTO, type EstadoPagamento } from './pagamento-tipos.ts';

export type { EstadoPagamento } from './pagamento-tipos.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e tente outra vez.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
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

export async function processarPagamentoDeFatura(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoPagamento> {
  const faturaId = texto(dados, CAMPO_PAGAMENTO.fatura);
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, faturaId, tentativa };

  const resultado = await pagarFaturaDaCentral(
    borda.db,
    borda.ctx,
    { faturaId },
    borda.escrita,
  );

  if (!resultado.ok) {
    return {
      erro: MENSAGEM_RECUSA_PAGAMENTO[resultado.motivo],
      // O que o fornecedor disse entra como segunda frase, não substitui a
      // primeira: "cartão sem saldo" só faz sentido depois de "o cartão
      // recusou a cobrança".
      // Só a recusa do **cartão** leva segunda frase: ela vem do emissor e é o
      // que a pessoa precisa para resolver ("sem limite", "cartão bloqueado").
      // Qualquer outro detalhe seria mensagem interna de fornecedor, e isso não
      // atravessa para o cliente (achado da revisão desta tarefa).
      ...(resultado.motivo === 'recusada' && resultado.detalhe
        ? { detalhe: resultado.detalhe }
        : {}),
      faturaId,
      tentativa,
    };
  }

  if (resultado.situacao === 'em_processamento') {
    return { emProcessamento: true, faturaId, tentativa };
  }

  return {
    pago: formatarReais(resultado.valorCentavos),
    quitada: resultado.quitada,
    faturaId,
    tentativa,
  };
}
