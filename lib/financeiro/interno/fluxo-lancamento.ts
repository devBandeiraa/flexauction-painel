/**
 * Borda de servidor do lançamento manual (seção 6.5; tarefa 5.11).
 *
 * É a costura entre o formulário da conciliação e `conciliacao.ts`: confere a
 * sessão e o porteiro de mutação, traduz o `FormData` e devolve o estado que a
 * tela desenha. Nenhuma regra mora aqui — permissão, validação, o teto do
 * saldo, o recorte por empresa e a trilha são do serviço.
 *
 * A fatura **vem do formulário**, e a empresa **não**: o serviço lê a
 * organização da própria fatura e a resolve por `escopoDeDados`. Formulário que
 * pudesse escolher a empresa do pagamento seria porta de fuga do isolamento.
 */
import { atorDoContexto, origemDoContexto } from '../../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../../auth/servidor.ts';
import { banco } from '../../db/driver.ts';
import { formatarReais, reaisParaCentavos } from '../../dominio/dinheiro.ts';
import { mensagemRecusa, protegerMutacao } from '../../seguranca/requisicao.ts';
import {
  MENSAGEM_RECUSA_LANCAMENTO,
  lancarPagamentoManual,
  type EntradaLancamento,
} from './conciliacao.ts';
import { CAMPO_LANCAMENTO, type EstadoLancamento } from './conciliacao-tipos.ts';

export type { EstadoLancamento } from './conciliacao-tipos.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e envie outra vez.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

export function entradaDoLancamento(dados: FormData): EntradaLancamento {
  return {
    fatura: texto(dados, CAMPO_LANCAMENTO.fatura).trim(),
    valorCentavos: reaisParaCentavos(texto(dados, CAMPO_LANCAMENTO.valor)),
    meio: texto(dados, CAMPO_LANCAMENTO.meio).trim(),
    recebidoEm: texto(dados, CAMPO_LANCAMENTO.recebidoEm).trim(),
    justificativa: texto(dados, CAMPO_LANCAMENTO.justificativa),
  };
}

/** Sessão do Painel mais a proteção de mutação, na ordem das outras bordas. */
function abrirBorda(dados: FormData) {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();

  const leitura = sessaoDaArea('PAINEL');
  if (!leitura.ok) return { ok: false as const, erro: MENSAGEM_SESSAO };

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: 'PAINEL',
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

export async function processarLancamentoManual(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoLancamento> {
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = lancarPagamentoManual(
    borda.db,
    borda.ctx,
    entradaDoLancamento(dados),
    borda.escrita,
  );

  if (!resultado.ok) {
    if (resultado.motivo === 'campos') {
      // Com erro de campo, a mensagem geral sairia repetindo o óbvio acima do
      // campo que já diz o que está errado.
      return { campos: resultado.campos, tentativa };
    }
    if (resultado.motivo === 'acima_do_saldo') {
      // O saldo entra na frase, e no campo do valor: a recusa que diz "passa
      // do saldo" sem dizer qual é o saldo obriga a pessoa a adivinhar.
      const saldo = formatarReais(resultado.saldoCentavos ?? 0);
      return {
        campos: {
          [CAMPO_LANCAMENTO.valor]:
            `${MENSAGEM_RECUSA_LANCAMENTO.acima_do_saldo} Falta ${saldo} nesta fatura.`,
        },
        tentativa,
      };
    }
    return { erro: MENSAGEM_RECUSA_LANCAMENTO[resultado.motivo], tentativa };
  }

  return {
    lancado: {
      numeroFatura: resultado.numeroFatura,
      valorCentavos: resultado.valorCentavos,
      saldoRestanteCentavos: resultado.saldoRestanteCentavos,
      faturaQuitada: resultado.faturaQuitada,
    },
    tentativa,
  };
}
