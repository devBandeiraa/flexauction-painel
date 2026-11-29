import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  criarPortaEmailDev,
  definirPortaEmail,
  enviarEmail,
  portaEmail,
  remetente,
  validarMensagem,
  eEnderecoPlausivel,
  MensagemInvalidaError,
  type Mensagem,
  type PortaEmail,
} from '../../lib/integracoes/email/index.ts';
import {
  AdaptadorDesconhecidoError,
  AdaptadorDeDesenvolvimentoEmProducaoError,
  recusarEmProducao,
} from '../../lib/integracoes/porta.ts';
import { definirEscritor } from '../../lib/log.ts';

definirEscritor(() => {});

function definirEnv(nome: string, valor: string | undefined): void {
  if (valor === undefined) Reflect.deleteProperty(process.env, nome);
  else Reflect.set(process.env, nome, valor);
}

const mensagemBase: Mensagem = {
  para: { email: 'ana@alfa.test', nome: 'Ana' },
  assunto: 'Confirme seu e-mail',
  texto: 'Acesse o link para confirmar.',
  etiqueta: 'cadastro.confirmacao',
};

beforeEach(() => definirPortaEmail(null));
afterEach(() => {
  definirPortaEmail(null);
  definirEnv('EMAIL_ADAPTADOR', 'dev');
  definirEnv('NODE_ENV', 'test');
});

describe('porta de e-mail: a interface', () => {
  test('a mensagem válida é aceita e devolve id, adaptador e data', async () => {
    const porta = criarPortaEmailDev();
    const r = await porta.enviar(mensagemBase);

    assert.match(r.id, /^eml_/);
    assert.equal(r.adaptador, 'dev');
    assert.equal(r.repetido, false);
    assert.match(r.enviadoEm, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(porta.realizaOperacaoReal, false, 'o adaptador dev não envia de verdade');
  });

  test('destinatário ausente, implausível ou em excesso é recusado', () => {
    assert.throws(() => validarMensagem({ ...mensagemBase, para: [] }), MensagemInvalidaError);
    assert.throws(
      () => validarMensagem({ ...mensagemBase, para: { email: 'sem-arroba' } }),
      MensagemInvalidaError,
    );
    assert.throws(
      () => validarMensagem({ ...mensagemBase, para: { email: 'com espaço@alfa.test' } }),
      MensagemInvalidaError,
    );
    assert.throws(
      () =>
        validarMensagem({
          ...mensagemBase,
          para: Array.from({ length: 51 }, (_, i) => ({ email: `p${i}@alfa.test` })),
        }),
      MensagemInvalidaError,
    );
  });

  test('assunto vazio, gigante ou com quebra de linha é recusado', () => {
    assert.throws(() => validarMensagem({ ...mensagemBase, assunto: '   ' }), MensagemInvalidaError);
    assert.throws(
      () => validarMensagem({ ...mensagemBase, assunto: 'a'.repeat(201) }),
      MensagemInvalidaError,
    );
    // Quebra de linha no assunto é injeção de cabeçalho.
    assert.throws(
      () =>
        validarMensagem({
          ...mensagemBase,
          assunto: 'Oi\r\nBcc: vitima@outra.test',
        }),
      (erro: unknown) => {
        assert.ok(erro instanceof MensagemInvalidaError);
        assert.equal(erro.campo, 'assunto');
        return true;
      },
    );
  });

  test('corpo vazio e etiqueta vazia são recusados', () => {
    assert.throws(() => validarMensagem({ ...mensagemBase, texto: '' }), MensagemInvalidaError);
    assert.throws(() => validarMensagem({ ...mensagemBase, etiqueta: ' ' }), MensagemInvalidaError);
  });

  test('a validação roda no envio, não só quando chamada à mão', async () => {
    const porta = criarPortaEmailDev();
    await assert.rejects(
      () => porta.enviar({ ...mensagemBase, para: { email: 'invalido' } }),
      MensagemInvalidaError,
    );
    assert.equal(porta.caixaDeSaida().length, 0, 'mensagem inválida não entra na caixa');
  });

  test('endereço plausível: o que passa e o que não passa', () => {
    assert.ok(eEnderecoPlausivel('ana@alfa.test'));
    assert.ok(eEnderecoPlausivel('ana.maria+leilao@sub.alfa.com.br'));
    assert.equal(eEnderecoPlausivel('ana@alfa'), false);
    assert.equal(eEnderecoPlausivel('@alfa.test'), false);
    assert.equal(eEnderecoPlausivel(''), false);
    assert.equal(eEnderecoPlausivel(`${'a'.repeat(250)}@alfa.test`), false);
  });

  test('a mesma chave de idempotência não envia duas vezes', async () => {
    const porta = criarPortaEmailDev();
    const primeiro = await porta.enviar({ ...mensagemBase, chaveIdempotencia: 'reset:usr_a:1' });
    const segundo = await porta.enviar({ ...mensagemBase, chaveIdempotencia: 'reset:usr_a:1' });

    assert.equal(segundo.id, primeiro.id);
    assert.equal(segundo.repetido, true);
    assert.equal(porta.caixaDeSaida().length, 1);
  });

  test('chaves diferentes enviam separado', async () => {
    const porta = criarPortaEmailDev();
    await porta.enviar({ ...mensagemBase, chaveIdempotencia: 'a' });
    await porta.enviar({ ...mensagemBase, chaveIdempotencia: 'b' });
    assert.equal(porta.caixaDeSaida().length, 2);
  });
});

describe('adaptador de desenvolvimento', () => {
  test('a caixa de saída guarda o que seria enviado, com busca por etiqueta e por endereço', async () => {
    const porta = criarPortaEmailDev();
    await porta.enviar(mensagemBase);
    await porta.enviar({
      ...mensagemBase,
      para: { email: 'bia@beta.test' },
      etiqueta: 'senha.reset',
      assunto: 'Redefinição de senha',
    });

    assert.equal(porta.caixaDeSaida().length, 2);
    assert.equal(porta.porEtiqueta('senha.reset').length, 1);
    assert.equal(porta.ultimoPara('bia@beta.test')?.mensagem.etiqueta, 'senha.reset');
    assert.equal(porta.ultimoPara('ninguem@lugar.test'), undefined);

    porta.limpar();
    assert.equal(porta.caixaDeSaida().length, 0);
  });

  test('o adaptador de desenvolvimento se recusa a iniciar em produção', () => {
    definirEnv('NODE_ENV', 'production');
    try {
      assert.throws(() => criarPortaEmailDev(), AdaptadorDeDesenvolvimentoEmProducaoError);
      assert.throws(
        () => recusarEmProducao('qualquer integração', 'QUALQUER_ADAPTADOR'),
        AdaptadorDeDesenvolvimentoEmProducaoError,
      );
    } finally {
      definirEnv('NODE_ENV', 'test');
    }
  });

  test('fora de produção o adaptador inicia normalmente', () => {
    definirEnv('NODE_ENV', 'development');
    try {
      assert.doesNotThrow(() => criarPortaEmailDev());
    } finally {
      definirEnv('NODE_ENV', 'test');
    }
  });

  test('sem NODE_ENV, servir fora de localhost já é produção para a trava', () => {
    // O buraco que a revisão do portão da fase 5 achou: `ambiente()` devolve
    // `development` para variável ausente, e o agendador da rodada de cobrança
    // roda `node` puro, sem ela. Quem decide é o mesmo critério do segredo.
    definirEnv('NODE_ENV', undefined);
    definirEnv('APP_URL', 'https://gestao.flexauction.com.br');
    try {
      assert.throws(() => criarPortaEmailDev(), AdaptadorDeDesenvolvimentoEmProducaoError);
      assert.throws(
        () => recusarEmProducao('qualquer integração', 'QUALQUER_ADAPTADOR'),
        AdaptadorDeDesenvolvimentoEmProducaoError,
      );
    } finally {
      definirEnv('APP_URL', undefined);
      definirEnv('NODE_ENV', 'test');
    }
  });

  test('sem NODE_ENV, mas em localhost, o adaptador ainda inicia', () => {
    definirEnv('NODE_ENV', undefined);
    definirEnv('APP_URL', 'http://localhost:3001');
    try {
      assert.doesNotThrow(() => criarPortaEmailDev());
    } finally {
      definirEnv('APP_URL', undefined);
      definirEnv('NODE_ENV', 'test');
    }
  });
});

describe('escolha do adaptador', () => {
  test('EMAIL_ADAPTADOR=dev entrega o adaptador de desenvolvimento, criado uma vez', () => {
    definirEnv('EMAIL_ADAPTADOR', 'dev');
    const a = portaEmail();
    const b = portaEmail();
    assert.equal(a.adaptador, 'dev');
    assert.equal(a, b, 'a porta é criada uma vez por processo');
  });

  test('adaptador inexistente falha dizendo que a escolha do fornecedor é humana', () => {
    definirEnv('EMAIL_ADAPTADOR', 'fornecedor-que-ninguem-contratou');
    assert.throws(() => portaEmail(), (erro: unknown) => {
      assert.ok(erro instanceof AdaptadorDesconhecidoError);
      assert.match(erro.message, /decisão humana/);
      return true;
    });
  });

  test('o remetente vem da configuração', () => {
    const r = remetente();
    assert.ok(r.email.includes('@'));
    assert.ok(r.nome.length > 0);
  });

  test('enviarEmail usa a porta do processo e pode ser substituída no teste', async () => {
    const enviadas: Mensagem[] = [];
    const falsa: PortaEmail = {
      adaptador: 'teste',
      realizaOperacaoReal: false,
      async enviar(mensagem) {
        enviadas.push(mensagem);
        return { id: 'eml_teste', adaptador: 'teste', enviadoEm: '2026-11-25T12:00:00.000Z', repetido: false };
      },
    };
    definirPortaEmail(falsa);

    const r = await enviarEmail(mensagemBase);
    assert.equal(r.id, 'eml_teste');
    assert.equal(enviadas.length, 1);
    assert.equal(enviadas[0]?.etiqueta, 'cadastro.confirmacao');
  });
});
