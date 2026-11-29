/**
 * A cobrança do contrato, montada para a tela do Painel (tarefa 5.3).
 *
 * Só formatação e tradução de motivo em frase: a guarda, o filtro por empresa e
 * a derivação são de `cobrancaDoContrato`, e os rótulos são os do domínio. A
 * montagem mora aqui, e não na página, porque o teste a alcança sem o
 * framework — e porque é ela que decide o que **não** atravessa para o
 * componente de cliente (nenhum id de gateway, nenhum dado de meio de
 * pagamento).
 */
import { pode } from '../auth/rbac.ts';
import type { Banco } from '../db/driver.ts';
import { formatarReais } from '../dominio/dinheiro.ts';
import {
  eStatusAssinatura,
  eStatusFatura,
  formatarCompetencia,
  ROTULO_STATUS_ASSINATURA,
  ROTULO_STATUS_FATURA,
  TRANSICOES_ASSINATURA,
  TRANSICOES_FATURA,
} from '../dominio/financeiro.ts';
import { dataBR } from '../dominio/formato.ts';
import { ePeriodicidadePagamento, ROTULO_PERIODICIDADE } from '../dominio/proposta.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { cobrancaDoContrato } from './assinaturas.ts';
import type { AssinaturaNaTela, FaturaNaTela, VisaoDaCobranca } from './cobranca-tipos.ts';
import { ensaioDeEmissao, historicoDeFaturas, type FaturaComItens } from './faturas.ts';
import { mensagemRecusaCobranca } from './mensagens-cobranca.ts';
import { mensagemRecusaFatura } from './mensagens-fatura.ts';

/**
 * Uma fatura do histórico, formatada para a tela do Painel.
 *
 * `PAGA` sai da lista de destinos: o serviço a recusa, e seletor que oferece o
 * que o servidor nega ensina errado o que o sistema faz.
 */
function faturaParaTela({ fatura, itens }: FaturaComItens): FaturaNaTela {
  if (!eStatusFatura(fatura.status)) {
    throw new Error(`status de fatura fora do catálogo: ${fatura.status}`);
  }
  return {
    id: fatura.id,
    numero: fatura.numero,
    competencia: formatarCompetencia(fatura.competencia),
    status: fatura.status,
    statusRotulo: ROTULO_STATUS_FATURA[fatura.status],
    vencimentoEm: dataBR(fatura.vencimento_em),
    valor: formatarReais(fatura.valor_total_centavos),
    valorPago:
      fatura.valor_pago_centavos > 0 && fatura.status !== 'PAGA'
        ? formatarReais(fatura.valor_pago_centavos)
        : null,
    observacao: fatura.estorno_motivo ?? fatura.cancelamento_motivo ?? null,
    itens: itens.map((item) => {
      const total = item.quantidade * item.valor_unitario_centavos;
      return {
        descricao: item.descricao,
        quantidade: item.quantidade,
        valor: formatarReais(Math.abs(total)),
        abate: total < 0,
      };
    }),
    destinos: TRANSICOES_FATURA[fatura.status]
      .filter((destino) => destino !== 'PAGA')
      .map((valor) => ({ valor, rotulo: ROTULO_STATUS_FATURA[valor] })),
  };
}

export function visaoDaCobrancaDoContrato(
  db: Banco,
  ctx: Contexto,
  contratoId: string,
  organizacao?: string | null,
): VisaoDaCobranca {
  const leitura = cobrancaDoContrato(db, ctx, contratoId, organizacao);

  let assinatura: AssinaturaNaTela | null = null;
  if (leitura.assinatura) {
    const linha = leitura.assinatura;
    if (!eStatusAssinatura(linha.status)) {
      throw new Error(`status de assinatura fora do catálogo: ${linha.status}`);
    }
    if (!ePeriodicidadePagamento(linha.periodicidade)) {
      throw new Error(`periodicidade fora do catálogo: ${linha.periodicidade}`);
    }
    assinatura = {
      id: linha.id,
      codigo: linha.codigo,
      status: linha.status,
      statusRotulo: ROTULO_STATUS_ASSINATURA[linha.status],
      mensalidade: formatarReais(linha.valor_mensal_centavos),
      periodicidadeRotulo: ROTULO_PERIODICIDADE[linha.periodicidade],
      diaVencimento: linha.dia_vencimento,
      inicioEm: dataBR(linha.inicio_em),
      fimEm: linha.fim_em ? dataBR(linha.fim_em) : null,
      proximaCompetencia: linha.proxima_competencia
        ? formatarCompetencia(linha.proxima_competencia)
        : null,
    };
  }

  const condicoes = leitura.condicoes;

  // O histórico e o ensaio da emissão só existem quando há cobrança: sem
  // assinatura não há competência nem fatura, e consultar seria inventar alvo.
  // O ensaio pede a permissão de escrita, então quem só lê o financeiro recebe
  // `null` — e o cartão mostra o histórico sem oferecer o botão.
  const faturas = leitura.assinatura
    ? historicoDeFaturas(db, ctx, leitura.assinatura.id, organizacao).map(faturaParaTela)
    : [];
  const ensaio =
    leitura.assinatura && pode(ctx, 'financeiro.editar')
      ? ensaioDeEmissao(db, ctx, leitura.assinatura.id, organizacao)
      : null;

  return {
    faturas,
    impedimentoDaEmissao: ensaio && !ensaio.ok ? mensagemRecusaFatura(ensaio.motivo) : null,
    competenciaAFaturar: ensaio?.ok ? formatarCompetencia(ensaio.competencia) : null,
    contratoId,
    assinatura,
    condicoes: condicoes
      ? {
          mensalidade: formatarReais(condicoes.valorMensalCentavos),
          periodicidadeRotulo: ROTULO_PERIODICIDADE[condicoes.periodicidade],
          diaVencimento: condicoes.diaVencimento,
          quantidadeItensMensais: condicoes.itensMensais.length,
          quantidadeItensUnicos: condicoes.itensUnicos.length,
          totalUnico:
            condicoes.itensUnicos.length === 0
              ? null
              : formatarReais(condicoes.totalUnicoCentavos),
        }
      : null,
    impedimento: leitura.impedimento ? mensagemRecusaCobranca(leitura.impedimento) : null,
    // Os destinos são os do mapa da seção 7, traduzidos: o seletor da tela não
    // pode oferecer transição que o serviço recusaria.
    destinos: assinatura
      ? TRANSICOES_ASSINATURA[assinatura.status].map((valor) => ({
          valor,
          rotulo: ROTULO_STATUS_ASSINATURA[valor],
        }))
      : [],
  };
}
