/**
 * Adaptador de desenvolvimento da porta fiscal.
 *
 * **Não emite nada.** Nenhuma nota é pedida a ninguém: o adaptador guarda os
 * pedidos numa caixa em memória, que o teste inspeciona, e recusa iniciar com
 * `NODE_ENV=production` — deploy que esquecer de trocar `FISCAL_ADAPTADOR`
 * falha ao subir, em vez de dizer ao financeiro que a nota de janeiro saiu.
 *
 * A nota nasce `PENDENTE` e **ninguém a autoriza sozinho**, pelo mesmo motivo
 * do adaptador de pagamento: no mundo, quem autoriza é a prefeitura, e a
 * notícia chega depois. O avanço aqui é `simularAutorizacao`,
 * `simularRejeicao` — que **não** existem na interface `PortaFiscal`, para que
 * nenhum caminho de produção consiga autorizar uma nota por conta própria.
 *
 * O log leva empresa, fatura, competência e total. Não leva o tomador: razão
 * social e CNPJ não precisam estar no log para diagnosticar uma emissão.
 */
import { createHash } from 'node:crypto';
import { log } from '../../log.ts';
import { novoId } from '../../dominio/id.ts';
import { recusarEmProducao } from '../porta.ts';
import {
  EmissaoFiscalDesligadaError,
  EmissaoInvalidaError,
  validarPedidoDeCancelamento,
  validarPedidoDeEmissao,
  type DocumentoFiscal,
  type PedidoDeCancelamento,
  type PedidoDeEmissao,
  type PortaFiscal,
} from './porta.ts';

export const VARIAVEL_ADAPTADOR = 'FISCAL_ADAPTADOR';
export const INTEGRACAO = 'Emissão fiscal';

const AVISO_SIMULADO = 'adaptador de desenvolvimento: nenhuma nota fiscal foi emitida';

export type EmissaoRegistrada = {
  documento: DocumentoFiscal;
  pedido: PedidoDeEmissao;
};

export type PortaFiscalDev = PortaFiscal & {
  emissoes(): readonly EmissaoRegistrada[];
  /** Autoriza a nota, como a prefeitura faria. Fora da interface, de propósito. */
  simularAutorizacao(documentoId: string, agora?: Date): DocumentoFiscal;
  /** Rejeita a nota, com código e motivo. Fora da interface, de propósito. */
  simularRejeicao(documentoId: string, codigo: string, motivo: string): DocumentoFiscal;
  limpar(): void;
};

/** Série e número plausíveis, derivados do id: estáveis entre chamadas. */
function numeroSimulado(documentoId: string): string {
  const digest = createHash('sha256').update(documentoId).digest('hex').slice(0, 6);
  return String(parseInt(digest, 16) % 1_000_000).padStart(6, '0');
}

export function criarPortaFiscalDev(opcoes?: { ativa?: boolean }): PortaFiscalDev {
  recusarEmProducao(INTEGRACAO, VARIAVEL_ADAPTADOR);

  const caixa: EmissaoRegistrada[] = [];
  const porId = new Map<string, EmissaoRegistrada>();
  const porChave = new Map<string, string>();
  const ativa = opcoes?.ativa ?? false;

  const exigirDocumento = (documentoId: string): EmissaoRegistrada => {
    const registro = porId.get(documentoId);
    if (!registro) throw new EmissaoInvalidaError(`documento "${documentoId}" não existe aqui`);
    return registro;
  };

  return {
    adaptador: 'dev',
    realizaOperacaoReal: false,
    ativa,

    async emitir(pedido: PedidoDeEmissao): Promise<DocumentoFiscal> {
      // A trava vem antes da validação, como no WhatsApp: integração desligada
      // não deve nem olhar o pedido.
      if (!ativa) throw new EmissaoFiscalDesligadaError();
      validarPedidoDeEmissao(pedido);

      const existente = porChave.get(pedido.chaveIdempotencia);
      if (existente) {
        const registro = exigirDocumento(existente);
        return { ...registro.documento, repetida: true };
      }

      const documento: DocumentoFiscal = {
        documentoId: novoId('nf'),
        status: 'PENDENTE',
        valorTotalCentavos: pedido.valorTotalCentavos,
        repetida: false,
      };
      const registro: EmissaoRegistrada = { documento, pedido };
      caixa.push(registro);
      porId.set(documento.documentoId, registro);
      porChave.set(pedido.chaveIdempotencia, documento.documentoId);

      log.info('fiscal.simulado', {
        documentoId: documento.documentoId,
        organizationId: pedido.referencia.organizacaoId,
        faturaId: pedido.referencia.faturaId,
        competencia: pedido.referencia.competencia,
        valorTotalCentavos: pedido.valorTotalCentavos,
        aviso: AVISO_SIMULADO,
      });

      return documento;
    },

    async consultar(documentoId: string): Promise<DocumentoFiscal | null> {
      const registro = porId.get(documentoId);
      return registro ? { ...registro.documento } : null;
    },

    async cancelar(pedido: PedidoDeCancelamento): Promise<DocumentoFiscal> {
      if (!ativa) throw new EmissaoFiscalDesligadaError();
      validarPedidoDeCancelamento(pedido);

      const registro = exigirDocumento(pedido.documentoId);
      if (registro.documento.status === 'CANCELADA') {
        return { ...registro.documento, repetida: true };
      }
      if (registro.documento.status === 'REJEITADA') {
        throw new EmissaoInvalidaError(
          'nota rejeitada não se cancela: ela nunca existiu para a prefeitura',
        );
      }

      registro.documento = {
        ...registro.documento,
        status: 'CANCELADA',
        canceladaEm: new Date().toISOString(),
        repetida: false,
      };
      log.info('fiscal.cancelamento.simulado', {
        documentoId: pedido.documentoId,
        aviso: AVISO_SIMULADO,
      });
      return { ...registro.documento };
    },

    emissoes: () => caixa,

    simularAutorizacao(documentoId: string, agora = new Date()): DocumentoFiscal {
      const registro = exigirDocumento(documentoId);
      if (registro.documento.status !== 'PENDENTE') {
        throw new EmissaoInvalidaError('só nota pendente é autorizada');
      }
      const numero = numeroSimulado(documentoId);
      registro.documento = {
        ...registro.documento,
        status: 'AUTORIZADA',
        numero,
        serie: 'DEV',
        autorizadaEm: agora.toISOString(),
        referenciaPdf: `dev://nota/${documentoId}.pdf`,
        referenciaXml: `dev://nota/${documentoId}.xml`,
      };
      return { ...registro.documento };
    },

    simularRejeicao(documentoId: string, codigo: string, motivo: string): DocumentoFiscal {
      const registro = exigirDocumento(documentoId);
      if (registro.documento.status !== 'PENDENTE') {
        throw new EmissaoInvalidaError('só nota pendente é rejeitada');
      }
      registro.documento = {
        ...registro.documento,
        status: 'REJEITADA',
        rejeicaoCodigo: codigo,
        rejeicaoMotivo: motivo,
      };
      return { ...registro.documento };
    },

    limpar: () => {
      caixa.length = 0;
      porId.clear();
      porChave.clear();
    },
  };
}
