/**
 * Adaptador de desenvolvimento da porta de assinatura eletrônica.
 *
 * Não assina nada e não fala com provedor nenhum. Guarda os envelopes numa
 * caixa em memória, que o teste inspeciona, e recusa iniciar com
 * `NODE_ENV=production`: deploy que esquecer de trocar
 * `ASSINATURA_ELETRONICA_ADAPTADOR` falha ao subir, em vez de prometer
 * formalização que nunca acontece.
 *
 * ---------------------------------------------------------------------------
 * O documento final é o documento que entrou
 * ---------------------------------------------------------------------------
 * Nenhum byte de "assinatura" é acrescentado, e o `sha256` do documento final é
 * o mesmo do original. Fabricar um arquivo com aparência de assinado seria
 * simular integração real com dado fictício — o item 17 da seção 14 proíbe — e
 * pior: alguém poderia arquivá-lo como prova. Cada evento da trilha diz, por
 * escrito, que o ato foi simulado.
 *
 * ---------------------------------------------------------------------------
 * Assinar é ato de quem está fora
 * ---------------------------------------------------------------------------
 * O provedor real avança o envelope por webhook, a partir do que o signatário
 * fez. Aqui esse avanço é `simularAssinatura`, `simularRecusa` e
 * `simularExpiracao`, que **não** existem na interface `PortaAssinaturaEletronica`:
 * quem chama a porta nunca move o envelope por conta própria, nem por engano.
 */
import { createHash } from 'node:crypto';
import { log } from '../../log.ts';
import { novoId } from '../../dominio/id.ts';
import { recusarEmProducao } from '../porta.ts';
import {
  AssinaturaEletronicaDesligadaError,
  DocumentoFinalIndisponivelError,
  EnvelopeDesconhecidoError,
  EnvelopeEncerradoError,
  LIMITE_ASSINATURA,
  SolicitacaoDeAssinaturaInvalidaError,
  envelopeEncerrado,
  validarSolicitacaoDeAssinatura,
  type DocumentoFinalAssinado,
  type DocumentoParaAssinatura,
  type EnvelopeDeAssinatura,
  type EventoDaTrilha,
  type NivelFormalizacao,
  type PortaAssinaturaEletronica,
  type SignatarioDoEnvelope,
  type SolicitacaoDeAssinatura,
  type StatusEnvelope,
} from './porta.ts';

export const VARIAVEL_ADAPTADOR = 'ASSINATURA_ELETRONICA_ADAPTADOR';
export const INTEGRACAO = 'Assinatura eletrônica';

const AVISO_SIMULADO = 'adaptador de desenvolvimento: nada foi assinado de verdade';

type EnvelopeGuardado = {
  envelope: EnvelopeDeAssinatura;
  documento: DocumentoParaAssinatura;
};

export type PortaAssinaturaEletronicaDev = PortaAssinaturaEletronica & {
  /** Todos os envelopes criados, na ordem. Só o teste lê. */
  envelopes(): readonly EnvelopeDeAssinatura[];
  /** Avança um signatário para ASSINADO. Conclui o envelope no último. */
  simularAssinatura(envelopeId: string, email: string): EnvelopeDeAssinatura;
  simularRecusa(envelopeId: string, email: string, motivo: string): EnvelopeDeAssinatura;
  simularExpiracao(envelopeId: string): EnvelopeDeAssinatura;
  limpar(): void;
};

export function criarPortaAssinaturaEletronicaDev(opcoes?: {
  ativa?: boolean;
  nivel?: NivelFormalizacao;
}): PortaAssinaturaEletronicaDev {
  recusarEmProducao(INTEGRACAO, VARIAVEL_ADAPTADOR);

  const guardados = new Map<string, EnvelopeGuardado>();
  const ordem: string[] = [];
  const porChave = new Map<string, string>();
  const ativa = opcoes?.ativa ?? false;
  const nivel = opcoes?.nivel ?? 'ACEITE_ELETRONICO';

  const agora = (): string => new Date().toISOString();

  function exigirLigada(): void {
    if (!ativa) throw new AssinaturaEletronicaDesligadaError();
  }

  function buscar(envelopeId: string): EnvelopeGuardado {
    const guardado = guardados.get(envelopeId);
    if (!guardado) throw new EnvelopeDesconhecidoError(envelopeId);
    return guardado;
  }

  function exigirAberto(guardado: EnvelopeGuardado): void {
    if (envelopeEncerrado(guardado.envelope.status)) {
      throw new EnvelopeEncerradoError(guardado.envelope.id, guardado.envelope.status);
    }
  }

  /** Acrescenta um passo à trilha e, se houver, muda status e signatários. */
  function registrar(
    guardado: EnvelopeGuardado,
    evento: EventoDaTrilha,
    mudanca: { status?: StatusEnvelope; signatarios?: readonly SignatarioDoEnvelope[] } = {},
  ): EnvelopeDeAssinatura {
    const atualizado: EnvelopeDeAssinatura = {
      ...guardado.envelope,
      ...mudanca,
      atualizadoEm: evento.em,
      trilha: [...guardado.envelope.trilha, evento],
      repetido: false,
    };
    guardado.envelope = atualizado;
    return atualizado;
  }

  function decidir(
    envelopeId: string,
    email: string,
    decisao: 'ASSINADO' | 'RECUSADO',
    detalhe: string,
  ): EnvelopeDeAssinatura {
    const guardado = buscar(envelopeId);
    exigirAberto(guardado);

    const alvo = email.trim().toLowerCase();
    const atual = guardado.envelope.signatarios;
    const indice = atual.findIndex((s) => s.email === alvo);
    const atingido = atual[indice];
    if (indice < 0 || !atingido) {
      throw new SolicitacaoDeAssinaturaInvalidaError(
        'signatarios',
        `"${alvo}" não é signatário do envelope ${envelopeId}`,
      );
    }
    if (atingido.status !== 'PENDENTE') {
      throw new SolicitacaoDeAssinaturaInvalidaError(
        'signatarios',
        `"${alvo}" já está ${atingido.status} neste envelope`,
      );
    }

    const em = agora();
    const signatarios = atual.map((s, i) =>
      i === indice ? { ...s, status: decisao, decididoEm: em } : s,
    );
    // Uma recusa fecha o envelope: documento com signatário que disse não não
    // vira instrumento assinado. Concluir exige **todos** assinados.
    const status: StatusEnvelope =
      decisao === 'RECUSADO'
        ? 'RECUSADO'
        : signatarios.every((s) => s.status === 'ASSINADO')
          ? 'CONCLUIDO'
          : 'AGUARDANDO_ASSINATURAS';

    return registrar(
      guardado,
      {
        em,
        evento: decisao === 'ASSINADO' ? 'signatario.assinou' : 'signatario.recusou',
        ator: alvo,
        detalhe: `${detalhe} (${AVISO_SIMULADO})`,
      },
      { status, signatarios },
    );
  }

  return {
    adaptador: 'dev',
    realizaOperacaoReal: false,
    ativa,
    nivel,

    async solicitar(solicitacao: SolicitacaoDeAssinatura): Promise<EnvelopeDeAssinatura> {
      // A trava da porta desligada vem antes da validação: com a porta
      // desligada ninguém deveria estar montando solicitação, e um erro de
      // campo aqui esconderia o problema de verdade.
      exigirLigada();
      validarSolicitacaoDeAssinatura(solicitacao);

      const { documento } = solicitacao;
      // A impressão digital é conferida, não aceita: o documento final do
      // contrato é identificado por ela, e um sha-256 que não corresponde ao
      // conteúdo tornaria a trilha inútil como prova.
      const calculado = createHash('sha256').update(documento.conteudo).digest('hex');
      if (calculado !== documento.sha256) {
        throw new SolicitacaoDeAssinaturaInvalidaError(
          'documento.sha256',
          'não corresponde ao conteúdo enviado',
        );
      }

      const chave = solicitacao.chaveIdempotencia;
      if (chave) {
        const anterior = porChave.get(chave);
        if (anterior) return { ...buscar(anterior).envelope, repetido: true };
      }

      const em = agora();
      const envelope: EnvelopeDeAssinatura = {
        id: novoId('asn'),
        adaptador: 'dev',
        referencia: solicitacao.referencia,
        nivel: solicitacao.nivel,
        status: 'AGUARDANDO_ASSINATURAS',
        criadoEm: em,
        atualizadoEm: em,
        expiraEm:
          solicitacao.prazoDias === undefined
            ? null
            : new Date(Date.parse(em) + solicitacao.prazoDias * 86_400_000).toISOString(),
        documentoSha256: documento.sha256,
        signatarios: solicitacao.signatarios.map((s) => ({
          ...s,
          email: s.email.trim().toLowerCase(),
          status: 'PENDENTE' as const,
          decididoEm: null,
        })),
        trilha: [
          {
            em,
            evento: 'envelope.criado',
            ator: 'sistema',
            detalhe: `${solicitacao.etiqueta} (${AVISO_SIMULADO})`,
          },
        ],
        repetido: false,
      };

      guardados.set(envelope.id, { envelope, documento: { ...documento } });
      ordem.push(envelope.id);
      if (chave) porChave.set(chave, envelope.id);

      // O log leva referência, etiqueta e impressão digital, e não leva nome
      // nem e-mail de signatário: log não é lugar de dado pessoal que não
      // precisa estar lá.
      log.info('assinatura.envelope.simulado', {
        envelopeId: envelope.id,
        contratoId: solicitacao.referencia.contratoId,
        versaoId: solicitacao.referencia.versaoId,
        etiqueta: solicitacao.etiqueta,
        nivel: solicitacao.nivel,
        documentoSha256: documento.sha256,
        signatarios: envelope.signatarios.length,
        aviso: AVISO_SIMULADO,
      });

      return envelope;
    },

    async consultar(envelopeId: string): Promise<EnvelopeDeAssinatura> {
      exigirLigada();
      return buscar(envelopeId).envelope;
    },

    async cancelar(envelopeId: string, motivo: string): Promise<EnvelopeDeAssinatura> {
      exigirLigada();
      const texto = (motivo ?? '').trim();
      if (texto === '') throw new SolicitacaoDeAssinaturaInvalidaError('motivo', 'vazio');
      if (texto.length > LIMITE_ASSINATURA.motivo) {
        throw new SolicitacaoDeAssinaturaInvalidaError('motivo', 'longo demais');
      }
      const guardado = buscar(envelopeId);
      exigirAberto(guardado);
      const envelope = registrar(
        guardado,
        { em: agora(), evento: 'envelope.cancelado', ator: 'sistema', detalhe: texto },
        { status: 'CANCELADO' },
      );
      log.info('assinatura.envelope.cancelado', { envelopeId, aviso: AVISO_SIMULADO });
      return envelope;
    },

    async documentoFinal(envelopeId: string): Promise<DocumentoFinalAssinado> {
      exigirLigada();
      const { envelope, documento } = buscar(envelopeId);
      if (envelope.status !== 'CONCLUIDO') {
        throw new DocumentoFinalIndisponivelError(envelopeId, envelope.status);
      }
      return {
        envelopeId,
        nome: documento.nome,
        tipoMime: documento.tipoMime,
        conteudo: documento.conteudo,
        // O mesmo arquivo, a mesma impressão digital: ver o cabeçalho.
        sha256: documento.sha256,
        documentoOriginalSha256: documento.sha256,
        trilha: envelope.trilha,
      };
    },

    envelopes: () => ordem.map((id) => buscar(id).envelope),

    simularAssinatura: (envelopeId, email) =>
      decidir(envelopeId, email, 'ASSINADO', 'assinatura simulada'),

    simularRecusa: (envelopeId, email, motivo) =>
      decidir(envelopeId, email, 'RECUSADO', motivo.trim() || 'recusa simulada'),

    simularExpiracao: (envelopeId) => {
      const guardado = buscar(envelopeId);
      exigirAberto(guardado);
      return registrar(
        guardado,
        {
          em: agora(),
          evento: 'envelope.expirado',
          ator: 'sistema',
          detalhe: `prazo encerrado (${AVISO_SIMULADO})`,
        },
        { status: 'EXPIRADO' },
      );
    },

    limpar: () => {
      guardados.clear();
      porChave.clear();
      ordem.length = 0;
    },
  };
}
