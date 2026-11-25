/**
 * Porta de varredura antivírus (tarefa 2.11, seções 4.4 e 9).
 *
 * O adaptador de desenvolvimento tem uma obrigação acima de todas: não dizer
 * que varreu. Estes testes cobram isso, a recusa em produção e o único caminho
 * em que ele acusa infecção.
 */
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  criarAntivirusDev,
  definirPortaAntivirus,
  portaAntivirus,
  varrerArquivo,
  pareceAssinaturaDeTeste,
  ASSINATURA_TESTE_EICAR,
} from '../../lib/integracoes/antivirus/index.ts';
import {
  AdaptadorDesconhecidoError,
  AdaptadorDeDesenvolvimentoEmProducaoError,
} from '../../lib/integracoes/porta.ts';
import {
  arquivoLiberavel,
  varreduraInconclusiva,
  STATUS_ANTIVIRUS,
} from '../../lib/dominio/documentos.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

function definirEnv(nome: string, valor: string | undefined): void {
  if (valor === undefined) Reflect.deleteProperty(process.env, nome);
  else Reflect.set(process.env, nome, valor);
}

function bytes(texto: string): Uint8Array {
  return new TextEncoder().encode(texto);
}

function paraVarrer(conteudo: Uint8Array) {
  return {
    conteudo,
    nomeOriginal: 'cartao.pdf',
    tipoMime: 'application/pdf',
    sha256: 'a'.repeat(64),
  };
}

afterEach(() => {
  definirPortaAntivirus(null);
  definirEnv('ANTIVIRUS_ADAPTADOR', undefined);
  definirEnv('NODE_ENV', 'test');
});

describe('adaptador de desenvolvimento', () => {
  test('arquivo comum volta como NAO_VERIFICADO, nunca como LIMPO', async () => {
    const porta = criarAntivirusDev();
    const r = await porta.varrer(paraVarrer(bytes('%PDF-1.7 conteudo')));
    assert.equal(r.status, 'NAO_VERIFICADO');
    assert.equal(r.detalhe, null);
    assert.equal(porta.realizaOperacaoReal, false);
    assert.ok(r.verificadoEm);
  });

  test('NAO_VERIFICADO libera o arquivo, mas marca a varredura como inconclusiva', async () => {
    const porta = criarAntivirusDev();
    const r = await porta.varrer(paraVarrer(bytes('%PDF-1.7')));
    assert.equal(arquivoLiberavel(r.status), true, 'sem fornecedor, barrar tudo inutilizaria a plataforma');
    assert.equal(varreduraInconclusiva(r.status), true, 'e a tela precisa dizer que ninguem varreu');
  });

  test('a assinatura de teste volta como INFECTADO, com o nome da ameaça', async () => {
    const porta = criarAntivirusDev();
    const r = await porta.varrer(paraVarrer(bytes(`%PDF-1.7 ${ASSINATURA_TESTE_EICAR}`)));
    assert.equal(r.status, 'INFECTADO');
    assert.match(String(r.detalhe), /EICAR/);
    assert.equal(arquivoLiberavel(r.status), false, 'arquivo infectado nunca e entregue');
  });

  test('a deteccao da assinatura de teste nao varre arquivo grande', () => {
    const grande = bytes(ASSINATURA_TESTE_EICAR.padStart(5000, 'x'));
    assert.equal(pareceAssinaturaDeTeste(grande), false, 'o adaptador dev nao e antivirus de verdade');
    assert.equal(pareceAssinaturaDeTeste(bytes(ASSINATURA_TESTE_EICAR)), true);
  });

  test('o histórico guarda o hash e o status, nunca o conteúdo', async () => {
    const porta = criarAntivirusDev();
    await porta.varrer(paraVarrer(bytes('conteudo societario sigiloso')));
    const serializado = JSON.stringify(porta.varridos());
    assert.ok(!serializado.includes('societario'));
    assert.equal(porta.varridos().length, 1);
    porta.limpar();
    assert.equal(porta.varridos().length, 0);
  });

  test('todo status devolvido pela porta existe no domínio', async () => {
    const porta = criarAntivirusDev();
    const comum = await porta.varrer(paraVarrer(bytes('%PDF')));
    const sujo = await porta.varrer(paraVarrer(bytes(ASSINATURA_TESTE_EICAR)));
    for (const r of [comum, sujo]) {
      assert.ok(STATUS_ANTIVIRUS.includes(r.status), r.status);
    }
  });
});

describe('escolha do adaptador', () => {
  test('o padrão é o adaptador dev', () => {
    assert.equal(portaAntivirus().adaptador, 'dev');
  });

  test('adaptador inexistente falha dizendo que a escolha é humana', () => {
    definirEnv('ANTIVIRUS_ADAPTADOR', 'fornecedor-que-ninguem-contratou');
    assert.throws(() => portaAntivirus(), AdaptadorDesconhecidoError);
  });

  test('recusa iniciar em produção', () => {
    definirEnv('NODE_ENV', 'production');
    try {
      assert.throws(() => criarAntivirusDev(), AdaptadorDeDesenvolvimentoEmProducaoError);
    } finally {
      definirEnv('NODE_ENV', 'test');
    }
  });

  test('o atalho de varredura usa a porta do processo', async () => {
    definirPortaAntivirus({
      adaptador: 'duble',
      realizaOperacaoReal: false,
      varrer: async () => ({
        status: 'LIMPO',
        detalhe: null,
        adaptador: 'duble',
        verificadoEm: '2026-11-25T00:00:00.000Z',
      }),
    });
    const r = await varrerArquivo(paraVarrer(bytes('x')));
    assert.equal(r.adaptador, 'duble');
  });
});
