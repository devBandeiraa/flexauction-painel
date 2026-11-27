/**
 * Porta de consulta de situação cadastral (seções 4.3 e 9).
 *
 * Os testes são contra a **interface**, não contra o adaptador: é o que
 * garante que o fornecedor futuro entre sem reescrever o fluxo de cadastro.
 */
import { test, describe, afterEach } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  consultaConclusiva,
  consultarSituacaoCadastral,
  criarPortaCadastroEmpresaDev,
  definirPortaCadastroEmpresa,
  eSituacaoCadastral,
  exigeAtencaoHumana,
  INTEGRACAO,
  portaCadastroEmpresa,
  SITUACOES_CADASTRAIS,
  VARIAVEL_ADAPTADOR,
  type PortaCadastroEmpresa,
} from '../../lib/integracoes/cadastro-empresa/index.ts';
import {
  AdaptadorDeDesenvolvimentoEmProducaoError,
  AdaptadorDesconhecidoError,
} from '../../lib/integracoes/porta.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

/** Mesma abordagem do teste de e-mail: NODE_ENV é somente-leitura no tipo. */
function definirEnv(nome: string, valor: string | undefined): void {
  if (valor === undefined) Reflect.deleteProperty(process.env, nome);
  else Reflect.set(process.env, nome, valor);
}

const CNPJ = '11222333000181';

afterEach(() => {
  definirPortaCadastroEmpresa(null);
  definirEnv('CADASTRO_EMPRESA_ADAPTADOR', undefined);
  definirEnv('NODE_ENV', 'test');
});

describe('porta de situação cadastral', () => {
  test('o adaptador de desenvolvimento diz NAO_CONSULTADA, e não finge ATIVA', async () => {
    const porta = criarPortaCadastroEmpresaDev();
    const r = await porta.consultar(CNPJ);
    assert.equal(r.situacao, 'NAO_CONSULTADA');
    assert.equal(r.consultaReal, false);
    assert.equal(porta.realizaOperacaoReal, false);
    assert.match(r.observacao ?? '', /desenvolvimento/i);
  });

  test('a consulta normaliza o CNPJ antes de usar', async () => {
    const porta = criarPortaCadastroEmpresaDev();
    await porta.consultar('11.222.333/0001-81');
    assert.deepEqual(porta.consultados(), [CNPJ]);
  });

  test('resposta fixa permite exercitar cada situação sem fornecedor', async () => {
    const porta = criarPortaCadastroEmpresaDev({
      respostasFixas: { '11.222.333/0001-81': { situacao: 'ATIVA', razaoSocial: 'Alfa Leilões Ltda' } },
    });
    const r = await porta.consultar(CNPJ);
    assert.equal(r.situacao, 'ATIVA');
    assert.equal(r.razaoSocial, 'Alfa Leilões Ltda');
    // Mesmo com resposta fixa, a consulta não foi real: o dado é de teste.
    assert.equal(r.consultaReal, false);

    porta.responder(CNPJ, { situacao: 'BAIXADA' });
    assert.equal((await porta.consultar(CNPJ)).situacao, 'BAIXADA');
  });

  test('o adaptador de desenvolvimento recusa iniciar em produção', () => {
    definirEnv('NODE_ENV', 'production');
    try {
      assert.throws(
        () => criarPortaCadastroEmpresaDev(),
        (erro: unknown) => {
          assert.ok(erro instanceof AdaptadorDeDesenvolvimentoEmProducaoError);
          assert.match(erro.message, new RegExp(VARIAVEL_ADAPTADOR));
          assert.match(erro.message, new RegExp(INTEGRACAO.split(' ')[0] as string));
          return true;
        },
      );
    } finally {
      definirEnv('NODE_ENV', 'test');
    }
  });

  test('adaptador inexistente falha dizendo que a escolha é humana', () => {
    definirEnv('CADASTRO_EMPRESA_ADAPTADOR', 'fornecedor-fantasma');
    assert.throws(() => portaCadastroEmpresa(), AdaptadorDesconhecidoError);
  });

  test('a porta do processo é criada uma vez e pode ser trocada', () => {
    const a = portaCadastroEmpresa();
    assert.equal(portaCadastroEmpresa(), a);
    const falsa = criarPortaCadastroEmpresaDev();
    definirPortaCadastroEmpresa(falsa);
    assert.equal(portaCadastroEmpresa(), falsa);
  });
});

describe('a consulta nunca barra o cadastro', () => {
  test('falha do fornecedor vira INDISPONIVEL em vez de exceção', async () => {
    const quebrada: PortaCadastroEmpresa = {
      adaptador: 'quebrada',
      realizaOperacaoReal: true,
      consultar: async () => {
        throw new Error('timeout de rede');
      },
    };
    definirPortaCadastroEmpresa(quebrada);

    const r = await consultarSituacaoCadastral(CNPJ);
    assert.equal(r.situacao, 'INDISPONIVEL');
    assert.equal(r.consultaReal, false);
    assert.doesNotMatch(r.observacao ?? '', /timeout/, 'o erro interno não vaza para o cadastro');
  });

  test('o caminho normal devolve o que a porta disse', async () => {
    definirPortaCadastroEmpresa(
      criarPortaCadastroEmpresaDev({ respostasFixas: { [CNPJ]: { situacao: 'ATIVA' } } }),
    );
    assert.equal((await consultarSituacaoCadastral(CNPJ)).situacao, 'ATIVA');
  });
});

describe('classificação da situação', () => {
  test('inapta, suspensa e baixada pedem olho humano; ativa não', () => {
    assert.ok(exigeAtencaoHumana('INAPTA'));
    assert.ok(exigeAtencaoHumana('SUSPENSA'));
    assert.ok(exigeAtencaoHumana('BAIXADA'));
    assert.equal(exigeAtencaoHumana('ATIVA'), false);
    assert.equal(exigeAtencaoHumana('NAO_CONSULTADA'), false);
  });

  test('não consultada e indisponível não são conclusão', () => {
    assert.equal(consultaConclusiva('NAO_CONSULTADA'), false);
    assert.equal(consultaConclusiva('INDISPONIVEL'), false);
    assert.ok(consultaConclusiva('ATIVA'));
    assert.ok(consultaConclusiva('NAO_ENCONTRADA'));
  });

  test('a lista de situações é a mesma do CHECK da migração 006', () => {
    for (const s of SITUACOES_CADASTRAIS) assert.ok(eSituacaoCadastral(s));
    assert.equal(eSituacaoCadastral('TALVEZ'), false);
    assert.equal(eSituacaoCadastral(null), false);

    // O banco e a porta não podem divergir: valor que a porta devolve e o
    // CHECK recusa viraria erro de gravação só em produção.
    const sql = readFileSync('migrations/006_cadastro.sql', 'utf8');
    const bloco = /CHECK \(situacao_cadastral IN \(([^)]*)\)\)/s.exec(sql);
    assert.ok(bloco, 'não achei o CHECK de situacao_cadastral na migração');
    const noSql = [...(bloco[1] ?? '').matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]).sort();
    assert.deepEqual(noSql, [...SITUACOES_CADASTRAIS].sort());
  });
});

/**
 * Erro de configuração não é indisponibilidade do fornecedor
 * (achado do portão da fase 3).
 *
 * `consultarSituacaoCadastral` tolera falha do fornecedor de propósito — o
 * cadastro não pode parar por causa disso. Mas engolir o erro de **arranque**
 * fazia o adaptador `dev` subir em produção, carimbar `INDISPONIVEL` em todo
 * lead novo e esconder o deploy errado, contra o que a porta promete.
 */
describe('o erro de configuração sobe, e deixa log', () => {
  test('adaptador dev em produção derruba a consulta em vez de virar INDISPONIVEL', async () => {
    const linhas: string[] = [];
    definirEscritor((linha) => linhas.push(linha));
    definirEnv('NODE_ENV', 'production');
    definirEnv('CADASTRO_EMPRESA_ADAPTADOR', 'dev');
    try {
      await assert.rejects(
        () => consultarSituacaoCadastral(CNPJ),
        (erro: unknown) => erro instanceof AdaptadorDeDesenvolvimentoEmProducaoError,
      );
      assert.ok(
        linhas.some((l) => l.includes('integracao.cadastro_empresa.configuracao_invalida')),
        'o deploy errado precisa aparecer no log',
      );
    } finally {
      definirEscritor(() => {});
      definirEnv('NODE_ENV', 'test');
    }
  });

  test('adaptador inexistente também sobe, em vez de virar INDISPONIVEL', async () => {
    definirEnv('CADASTRO_EMPRESA_ADAPTADOR', 'fornecedor-fantasma');
    await assert.rejects(
      () => consultarSituacaoCadastral(CNPJ),
      (erro: unknown) => erro instanceof AdaptadorDesconhecidoError,
    );
  });

  test('falha do fornecedor continua tolerada, mas deixa aviso no log', async () => {
    const linhas: string[] = [];
    definirEscritor((linha) => linhas.push(linha));
    definirPortaCadastroEmpresa({
      adaptador: 'quebrada',
      realizaOperacaoReal: true,
      consultar: async () => {
        throw new Error('timeout de rede');
      },
    });
    try {
      assert.equal((await consultarSituacaoCadastral(CNPJ)).situacao, 'INDISPONIVEL');
      assert.ok(linhas.some((l) => l.includes('integracao.cadastro_empresa.indisponivel')));
    } finally {
      definirEscritor(() => {});
    }
  });
});
