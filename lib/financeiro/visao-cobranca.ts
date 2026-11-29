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
import type { Banco } from '../db/driver.ts';
import { formatarReais } from '../dominio/dinheiro.ts';
import {
  eStatusAssinatura,
  formatarCompetencia,
  ROTULO_STATUS_ASSINATURA,
  TRANSICOES_ASSINATURA,
} from '../dominio/financeiro.ts';
import { dataBR } from '../dominio/formato.ts';
import { ePeriodicidadePagamento, ROTULO_PERIODICIDADE } from '../dominio/proposta.ts';
import type { Contexto } from '../tenant/contexto.ts';
import { cobrancaDoContrato } from './assinaturas.ts';
import type { AssinaturaNaTela, VisaoDaCobranca } from './cobranca-tipos.ts';
import { mensagemRecusaCobranca } from './mensagens-cobranca.ts';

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

  return {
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
