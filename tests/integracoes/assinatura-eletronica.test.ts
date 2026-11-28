/**
 * Porta de assinatura eletrônica (seções 5.4 e 9, tarefa 4.12).
 *
 * O que estes testes protegem:
 *   1. a validação é da porta, não do adaptador: o provedor futuro não decide
 *      o que é solicitação válida, nem o que é documento íntegro;
 *   2. a porta nasce desligada, e desligada recusa em voz alta — o caminho de
 *      formalização continua sendo o aceite em tela;
 *   3. o adaptador de desenvolvimento não assina nada: o documento final é
 *      byte a byte o que entrou, e a trilha diz que o ato foi simulado;
 *   4. documento final só existe com o envelope CONCLUIDO, e concluir exige
 *      **todos** os signatários;
 *   5. idempotência: dois pedidos com a mesma chave contam como um;
 *   6. o aviso de formalização nunca afirma assinatura que não houve.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { definirEscritor } from '../../lib/log.ts';
import { AdaptadorDeDesenvolvimentoEmProducaoError } from '../../lib/integracoes/porta.ts';
import {
  AssinaturaEletronicaDesligadaError,
  DocumentoFinalIndisponivelError,
  EnvelopeDesconhecidoError,
  EnvelopeEncerradoError,
  NIVEIS_FORMALIZACAO,
  NivelFormalizacaoDesconhecidoError,
  ROTULO_NIVEL_FORMALIZACAO,
  SolicitacaoDeAssinaturaInvalidaError,
  avisoDeFormalizacao,
  criarPortaAssinaturaEletronicaDev,
  eNivelFormalizacao,
  envelopeEncerrado,
  exigeProvedorExterno,
  validarSolicitacaoDeAssinatura,
  type PortaAssinaturaEletronicaDev,
  type SolicitacaoDeAssinatura,
} from '../../lib/integracoes/assinatura-eletronica/index.ts';

definirEscritor(() => {});

function definirEnv(nome: string, valor: string | undefined): void {
  if (valor === undefined) Reflect.deleteProperty(process.env, nome);
  else Reflect.set(process.env, nome, valor);
}

const CONTEUDO = new TextEncoder().encode('<html>Contrato FlexAuction, versão 1</html>');
const SHA = createHash('sha256').update(CONTEUDO).digest('hex');

function solicitacao(extra: Partial<SolicitacaoDeAssinatura> = {}): SolicitacaoDeAssinatura {
  return {
    referencia: { organizacaoId: 'org_1', contratoId: 'ctr_1', versaoId: 'cvs_1' },
    documento: {
      nome: 'contrato-flexauction-v1.html',
      tipoMime: 'text/html',
      conteudo: CONTEUDO,
      sha256: SHA,
    },
    signatarios: [
      { nome: 'Ana Prado', email: 'ana@empresa.exemplo', papel: 'CONTRATANTE' },
      { nome: 'Flex Auction', email: 'juridico@flex.exemplo', papel: 'CONTRATADA' },
    ],
    nivel: 'ASSINATURA_AVANCADA',
    etiqueta: 'contrato.original',
    ...extra,
  };
}

function portaLigada(): PortaAssinaturaEletronicaDev {
  return criarPortaAssinaturaEletronicaDev({ ativa: true, nivel: 'ASSINATURA_AVANCADA' });
}

describe('níveis de formalização', () => {
  test('só os níveis de assinatura dependem de provedor', () => {
    assert.equal(exigeProvedorExterno('ACEITE_ELETRONICO'), false);
    assert.equal(exigeProvedorExterno('ASSINATURA_AVANCADA'), true);
    assert.equal(exigeProvedorExterno('ASSINATURA_QUALIFICADA'), true);
  });

  test('valor fora da lista não é nível', () => {
    assert.ok(eNivelFormalizacao('ACEITE_ELETRONICO'));
    assert.equal(eNivelFormalizacao('qualificada'), false);
    assert.equal(eNivelFormalizacao(undefined), false);
    assert.match(new NivelFormalizacaoDesconhecidoError('qualificada').message, /não é um nível/);
  });

  test('todo nível tem rótulo e aviso, e o aviso de hoje nega a assinatura', () => {
    for (const nivel of NIVEIS_FORMALIZACAO) {
      assert.ok(ROTULO_NIVEL_FORMALIZACAO[nivel].length > 0);
      assert.ok(avisoDeFormalizacao(nivel).length > 0);
    }
    // A recomendação final da seção 5.4: o aceite em tela não pode ser
    // apresentado como equivalente a assinatura qualificada ou avançada.
    const aviso = avisoDeFormalizacao('ACEITE_ELETRONICO');
    assert.match(aviso, /não é assinatura eletrônica qualificada nem avançada/i);
    assert.match(avisoDeFormalizacao('ASSINATURA_QUALIFICADA'), /provedor de assinatura/i);
  });
});

describe('validação da solicitação de assinatura', () => {
  test('solicitação boa passa', () => {
    assert.doesNotThrow(() => validarSolicitacaoDeAssinatura(solicitacao()));
  });

  test('nível de aceite em tela não vai a provedor', () => {
    assert.throws(
      () => validarSolicitacaoDeAssinatura(solicitacao({ nivel: 'ACEITE_ELETRONICO' })),
      (erro: unknown) =>
        erro instanceof SolicitacaoDeAssinaturaInvalidaError && erro.campo === 'nivel',
    );
  });

  test('referência incompleta é recusada campo a campo', () => {
    for (const campo of ['organizacaoId', 'contratoId', 'versaoId'] as const) {
      const base = solicitacao();
      const referencia = { ...base.referencia, [campo]: '  ' };
      assert.throws(
        () => validarSolicitacaoDeAssinatura({ ...base, referencia }),
        (erro: unknown) =>
          erro instanceof SolicitacaoDeAssinaturaInvalidaError &&
          erro.campo === `referencia.${campo}`,
      );
    }
  });

  test('documento sem conteúdo, sem tipo ou com impressão digital torta é recusado', () => {
    const base = solicitacao();
    const casos: ReadonlyArray<[string, SolicitacaoDeAssinatura]> = [
      ['documento.nome', { ...base, documento: { ...base.documento, nome: ' ' } }],
      ['documento.tipoMime', { ...base, documento: { ...base.documento, tipoMime: 'html' } }],
      [
        'documento.conteudo',
        { ...base, documento: { ...base.documento, conteudo: new Uint8Array(0) } },
      ],
      ['documento.sha256', { ...base, documento: { ...base.documento, sha256: 'ABC' } }],
    ];
    for (const [campo, caso] of casos) {
      assert.throws(
        () => validarSolicitacaoDeAssinatura(caso),
        (erro: unknown) =>
          erro instanceof SolicitacaoDeAssinaturaInvalidaError && erro.campo === campo,
        campo,
      );
    }
  });

  test('signatário sem endereço válido, repetido ou com papel inventado é recusado', () => {
    const casos: ReadonlyArray<[string, SolicitacaoDeAssinatura]> = [
      ['signatarios', solicitacao({ signatarios: [] })],
      [
        'signatarios[0].email',
        solicitacao({
          signatarios: [{ nome: 'Ana', email: 'ana(arroba)empresa', papel: 'CONTRATANTE' }],
        }),
      ],
      [
        'signatarios[1].email',
        solicitacao({
          signatarios: [
            { nome: 'Ana', email: 'ana@empresa.exemplo', papel: 'CONTRATANTE' },
            { nome: 'Ana de novo', email: 'ANA@empresa.exemplo', papel: 'TESTEMUNHA' },
          ],
        }),
      ],
      [
        'signatarios[0].papel',
        solicitacao({
          signatarios: [
            {
              nome: 'Ana',
              email: 'ana@empresa.exemplo',
              papel: 'DONO' as unknown as 'CONTRATANTE',
            },
          ],
        }),
      ],
      [
        'signatarios[0].nome',
        solicitacao({
          signatarios: [{ nome: '  ', email: 'ana@empresa.exemplo', papel: 'CONTRATANTE' }],
        }),
      ],
    ];
    for (const [campo, caso] of casos) {
      assert.throws(
        () => validarSolicitacaoDeAssinatura(caso),
        (erro: unknown) =>
          erro instanceof SolicitacaoDeAssinaturaInvalidaError && erro.campo === campo,
        campo,
      );
    }
  });

  test('prazo fora da faixa é recusado', () => {
    for (const prazoDias of [0, -3, 1.5, 400]) {
      assert.throws(
        () => validarSolicitacaoDeAssinatura(solicitacao({ prazoDias })),
        (erro: unknown) =>
          erro instanceof SolicitacaoDeAssinaturaInvalidaError && erro.campo === 'prazoDias',
        String(prazoDias),
      );
    }
    assert.doesNotThrow(() => validarSolicitacaoDeAssinatura(solicitacao({ prazoDias: 15 })));
  });
});

describe('a porta nasce desligada', () => {
  test('desligada, toda operação recusa dizendo qual é o caminho', async () => {
    const porta = criarPortaAssinaturaEletronicaDev();
    assert.equal(porta.ativa, false);
    assert.equal(porta.nivel, 'ACEITE_ELETRONICO');
    assert.equal(porta.realizaOperacaoReal, false);

    await assert.rejects(porta.solicitar(solicitacao()), AssinaturaEletronicaDesligadaError);
    await assert.rejects(porta.consultar('asn_1'), AssinaturaEletronicaDesligadaError);
    await assert.rejects(porta.cancelar('asn_1', 'qualquer'), AssinaturaEletronicaDesligadaError);
    await assert.rejects(porta.documentoFinal('asn_1'), AssinaturaEletronicaDesligadaError);
  });

  test('o adaptador de desenvolvimento recusa iniciar em produção', () => {
    const anterior = process.env.NODE_ENV;
    definirEnv('NODE_ENV', 'production');
    try {
      assert.throws(
        () => criarPortaAssinaturaEletronicaDev({ ativa: true }),
        AdaptadorDeDesenvolvimentoEmProducaoError,
      );
    } finally {
      definirEnv('NODE_ENV', anterior);
    }
  });
});

describe('ciclo do envelope no adaptador de desenvolvimento', () => {
  test('solicitar cria envelope pendente, com trilha que se diz simulada', async () => {
    const porta = portaLigada();
    const envelope = await porta.solicitar(solicitacao({ prazoDias: 10 }));

    assert.equal(envelope.status, 'AGUARDANDO_ASSINATURAS');
    assert.equal(envelope.adaptador, 'dev');
    assert.equal(envelope.documentoSha256, SHA);
    assert.equal(envelope.repetido, false);
    assert.equal(envelope.signatarios.length, 2);
    assert.ok(envelope.signatarios.every((s) => s.status === 'PENDENTE' && s.decididoEm === null));
    assert.ok(envelope.expiraEm !== null);
    assert.equal(envelope.trilha.length, 1);
    assert.match(envelope.trilha[0]?.detalhe ?? '', /nada foi assinado de verdade/);
    assert.equal(porta.envelopes().length, 1);
  });

  test('a impressão digital é conferida contra o conteúdo, não aceita de quem chama', async () => {
    const porta = portaLigada();
    const outro = createHash('sha256').update('outra coisa').digest('hex');
    await assert.rejects(
      porta.solicitar(
        solicitacao({
          documento: {
            nome: 'contrato.html',
            tipoMime: 'text/html',
            conteudo: CONTEUDO,
            sha256: outro,
          },
        }),
      ),
      (erro: unknown) =>
        erro instanceof SolicitacaoDeAssinaturaInvalidaError &&
        erro.campo === 'documento.sha256',
    );
  });

  test('dois pedidos com a mesma chave contam como um', async () => {
    const porta = portaLigada();
    const primeiro = await porta.solicitar(solicitacao({ chaveIdempotencia: 'ctr_1:cvs_1' }));
    const segundo = await porta.solicitar(solicitacao({ chaveIdempotencia: 'ctr_1:cvs_1' }));

    assert.equal(segundo.id, primeiro.id);
    assert.equal(segundo.repetido, true);
    assert.equal(primeiro.repetido, false);
    assert.equal(porta.envelopes().length, 1);
  });

  test('concluir exige todos os signatários, e só então há documento final', async () => {
    const porta = portaLigada();
    const envelope = await porta.solicitar(solicitacao());

    // Documento final antes da hora: recusa com o status no erro, para quem
    // ler o log saber o que faltava.
    await assert.rejects(
      porta.documentoFinal(envelope.id),
      (erro: unknown) =>
        erro instanceof DocumentoFinalIndisponivelError &&
        erro.status === 'AGUARDANDO_ASSINATURAS',
    );

    const meio = porta.simularAssinatura(envelope.id, 'ana@empresa.exemplo');
    assert.equal(meio.status, 'AGUARDANDO_ASSINATURAS');
    await assert.rejects(porta.documentoFinal(envelope.id), DocumentoFinalIndisponivelError);

    const fim = porta.simularAssinatura(envelope.id, 'JURIDICO@flex.exemplo');
    assert.equal(fim.status, 'CONCLUIDO');

    const final = await porta.documentoFinal(envelope.id);
    // Nada foi acrescentado ao arquivo: byte a byte, e a mesma impressão
    // digital. O adaptador não fabrica aparência de documento assinado.
    assert.deepEqual(final.conteudo, CONTEUDO);
    assert.equal(final.sha256, SHA);
    assert.equal(final.documentoOriginalSha256, SHA);
    assert.equal(final.trilha.length, 3);
    assert.deepEqual(
      final.trilha.map((e) => e.evento),
      ['envelope.criado', 'signatario.assinou', 'signatario.assinou'],
    );
    assert.ok(final.trilha.every((e) => /adaptador de desenvolvimento/.test(e.detalhe)));
  });

  test('uma recusa fecha o envelope, e ele não volta a andar', async () => {
    const porta = portaLigada();
    const envelope = await porta.solicitar(solicitacao());

    const recusado = porta.simularRecusa(envelope.id, 'ana@empresa.exemplo', 'valor divergente');
    assert.equal(recusado.status, 'RECUSADO');
    assert.ok(envelopeEncerrado(recusado.status));

    assert.throws(
      () => porta.simularAssinatura(envelope.id, 'juridico@flex.exemplo'),
      (erro: unknown) => erro instanceof EnvelopeEncerradoError && erro.status === 'RECUSADO',
    );
    await assert.rejects(porta.cancelar(envelope.id, 'tarde'), EnvelopeEncerradoError);
    await assert.rejects(porta.documentoFinal(envelope.id), DocumentoFinalIndisponivelError);
  });

  test('cancelar exige motivo e registra na trilha', async () => {
    const porta = portaLigada();
    const envelope = await porta.solicitar(solicitacao());

    await assert.rejects(
      porta.cancelar(envelope.id, '   '),
      (erro: unknown) =>
        erro instanceof SolicitacaoDeAssinaturaInvalidaError && erro.campo === 'motivo',
    );

    const cancelado = await porta.cancelar(envelope.id, 'contrato renegociado');
    assert.equal(cancelado.status, 'CANCELADO');
    assert.equal(cancelado.trilha.at(-1)?.evento, 'envelope.cancelado');
    assert.equal(cancelado.trilha.at(-1)?.detalhe, 'contrato renegociado');
  });

  test('expirar fecha o envelope sem documento final', async () => {
    const porta = portaLigada();
    const envelope = await porta.solicitar(solicitacao({ prazoDias: 1 }));
    const expirado = porta.simularExpiracao(envelope.id);
    assert.equal(expirado.status, 'EXPIRADO');
    await assert.rejects(
      porta.documentoFinal(envelope.id),
      (erro: unknown) =>
        erro instanceof DocumentoFinalIndisponivelError && erro.status === 'EXPIRADO',
    );
  });

  test('quem não é signatário não decide, e ninguém decide duas vezes', async () => {
    const porta = portaLigada();
    const envelope = await porta.solicitar(solicitacao());

    assert.throws(
      () => porta.simularAssinatura(envelope.id, 'estranho@outra.exemplo'),
      (erro: unknown) =>
        erro instanceof SolicitacaoDeAssinaturaInvalidaError && erro.campo === 'signatarios',
    );
    porta.simularAssinatura(envelope.id, 'ana@empresa.exemplo');
    assert.throws(
      () => porta.simularAssinatura(envelope.id, 'ana@empresa.exemplo'),
      (erro: unknown) =>
        erro instanceof SolicitacaoDeAssinaturaInvalidaError && erro.campo === 'signatarios',
    );
  });

  test('envelope que não existe é dito pelo nome', async () => {
    const porta = portaLigada();
    await assert.rejects(porta.consultar('asn_nao_existe'), EnvelopeDesconhecidoError);
    assert.throws(() => porta.simularExpiracao('asn_nao_existe'), EnvelopeDesconhecidoError);
  });

  test('consultar devolve o estado corrente, e limpar esvazia a caixa', async () => {
    const porta = portaLigada();
    const envelope = await porta.solicitar(solicitacao());
    porta.simularAssinatura(envelope.id, 'ana@empresa.exemplo');

    const lido = await porta.consultar(envelope.id);
    assert.equal(lido.signatarios.find((s) => s.email === 'ana@empresa.exemplo')?.status, 'ASSINADO');
    assert.ok(lido.atualizadoEm >= lido.criadoEm);

    porta.limpar();
    assert.equal(porta.envelopes().length, 0);
    await assert.rejects(porta.consultar(envelope.id), EnvelopeDesconhecidoError);
  });
});
