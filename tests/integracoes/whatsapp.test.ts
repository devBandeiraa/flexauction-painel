/**
 * Porta de WhatsApp (seções 4.6 e 9, tarefa 2.14).
 *
 * O que estes testes protegem:
 *   1. a validação é da porta, não do adaptador: o fornecedor futuro não
 *      decide o que é mensagem válida;
 *   2. o canal nasce desligado, e desligado recusa enviar em voz alta;
 *   3. o adaptador de desenvolvimento não envia nada e recusa iniciar em
 *      produção;
 *   4. idempotência: dois envios com a mesma chave contam como um.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { definirEscritor } from '../../lib/log.ts';
import { AdaptadorDeDesenvolvimentoEmProducaoError } from '../../lib/integracoes/porta.ts';
import {
  CanalWhatsAppDesligadoError,
  MODELOS_WHATSAPP,
  MensagemWhatsAppInvalidaError,
  criarPortaWhatsAppDev,
  eTelefoneWhatsAppPlausivel,
  normalizarTelefoneWhatsApp,
  validarMensagemWhatsApp,
  type MensagemWhatsApp,
} from '../../lib/integracoes/whatsapp/index.ts';

definirEscritor(() => {});

function definirEnv(nome: string, valor: string | undefined): void {
  if (valor === undefined) Reflect.deleteProperty(process.env, nome);
  else Reflect.set(process.env, nome, valor);
}

function mensagem(extra: Partial<MensagemWhatsApp> = {}): MensagemWhatsApp {
  return {
    telefone: '5541999998888',
    modelo: MODELOS_WHATSAPP.cadastroEnviado,
    parametros: ['Ana', 'FX-2026-7F3K9Q'],
    etiqueta: 'cadastro.enviado',
    ...extra,
  };
}

describe('validação da mensagem de WhatsApp', () => {
  test('mensagem boa passa', () => {
    assert.doesNotThrow(() => validarMensagemWhatsApp(mensagem()));
  });

  test('telefone é normalizado para dígitos e aceito com ou sem DDI', () => {
    assert.equal(normalizarTelefoneWhatsApp('+55 (41) 99999-8888'), '5541999998888');
    // O cadastro grava telefone brasileiro sem DDI: a porta não pode recusar
    // o número que o banco tem.
    assert.ok(eTelefoneWhatsAppPlausivel('4199998888'));
    assert.ok(eTelefoneWhatsAppPlausivel('+55 41 99999-8888'));
    assert.equal(eTelefoneWhatsAppPlausivel('99998888'), false);
    assert.equal(eTelefoneWhatsAppPlausivel('1234567890123456'), false);
    assert.equal(eTelefoneWhatsAppPlausivel('telefone'), false);
  });

  test('telefone implausível é recusado pelo campo', () => {
    assert.throws(
      () => validarMensagemWhatsApp(mensagem({ telefone: '123' })),
      (erro: unknown) => {
        assert.ok(erro instanceof MensagemWhatsAppInvalidaError);
        assert.equal(erro.campo, 'telefone');
        return true;
      },
    );
  });

  test('modelo é identificador, não frase', () => {
    assert.throws(() => validarMensagemWhatsApp(mensagem({ modelo: '' })), MensagemWhatsAppInvalidaError);
    assert.throws(
      () => validarMensagemWhatsApp(mensagem({ modelo: 'Olá, seu cadastro chegou!' })),
      MensagemWhatsAppInvalidaError,
    );
  });

  test('parâmetro vazio, com quebra de linha ou longo demais não passa', () => {
    assert.throws(
      () => validarMensagemWhatsApp(mensagem({ parametros: ['Ana', '  '] })),
      MensagemWhatsAppInvalidaError,
    );
    assert.throws(
      () => validarMensagemWhatsApp(mensagem({ parametros: ['Ana\nBia'] })),
      MensagemWhatsAppInvalidaError,
    );
    assert.throws(
      () => validarMensagemWhatsApp(mensagem({ parametros: ['a'.repeat(201)] })),
      MensagemWhatsAppInvalidaError,
    );
    assert.throws(
      () => validarMensagemWhatsApp(mensagem({ parametros: Array(11).fill('x') })),
      MensagemWhatsAppInvalidaError,
    );
  });

  test('etiqueta vazia não passa', () => {
    assert.throws(
      () => validarMensagemWhatsApp(mensagem({ etiqueta: '  ' })),
      MensagemWhatsAppInvalidaError,
    );
  });

  test('sem parâmetro nenhum é mensagem válida', () => {
    // Modelo sem variável existe, e a porta não tem por que exigir parâmetro.
    assert.doesNotThrow(() => validarMensagemWhatsApp(mensagem({ parametros: [] })));
  });
});

describe('adaptador de desenvolvimento', () => {
  test('nasce desligado e recusa enviar', async () => {
    const porta = criarPortaWhatsAppDev();
    assert.equal(porta.ativo, false);
    assert.equal(porta.realizaOperacaoReal, false);
    await assert.rejects(() => porta.enviar(mensagem()), CanalWhatsAppDesligadoError);
    assert.equal(porta.caixaDeSaida().length, 0);
  });

  test('canal desligado recusa antes de olhar a mensagem', async () => {
    // Mensagem inválida com canal desligado erra por canal desligado: é o que
    // quem chama precisa corrigir primeiro.
    const porta = criarPortaWhatsAppDev();
    await assert.rejects(
      () => porta.enviar(mensagem({ telefone: '1' })),
      CanalWhatsAppDesligadoError,
    );
  });

  test('ligado, registra o envio sem enviar nada', async () => {
    const porta = criarPortaWhatsAppDev({ ativo: true });
    const resultado = await porta.enviar(mensagem());
    assert.equal(resultado.adaptador, 'dev');
    assert.equal(resultado.repetido, false);
    assert.match(resultado.id, /^wpp_/);
    assert.equal(porta.caixaDeSaida().length, 1);
    assert.equal(porta.porEtiqueta('cadastro.enviado').length, 1);
    assert.equal(porta.porEtiqueta('outra.coisa').length, 0);
  });

  test('ligado, continua validando a mensagem', async () => {
    const porta = criarPortaWhatsAppDev({ ativo: true });
    await assert.rejects(
      () => porta.enviar(mensagem({ modelo: 'não é identificador' })),
      MensagemWhatsAppInvalidaError,
    );
    assert.equal(porta.caixaDeSaida().length, 0);
  });

  test('mesma chave de idempotência conta como um envio', async () => {
    const porta = criarPortaWhatsAppDev({ ativo: true });
    const primeiro = await porta.enviar(mensagem({ chaveIdempotencia: 'led_1:enviado' }));
    const segundo = await porta.enviar(mensagem({ chaveIdempotencia: 'led_1:enviado' }));
    assert.equal(segundo.id, primeiro.id);
    assert.equal(segundo.repetido, true);
    assert.equal(porta.caixaDeSaida().length, 1);
  });

  test('limpar esvazia a caixa e as chaves', async () => {
    const porta = criarPortaWhatsAppDev({ ativo: true });
    await porta.enviar(mensagem({ chaveIdempotencia: 'k' }));
    porta.limpar();
    assert.equal(porta.caixaDeSaida().length, 0);
    const depois = await porta.enviar(mensagem({ chaveIdempotencia: 'k' }));
    assert.equal(depois.repetido, false);
  });

  test('recusa iniciar em produção', () => {
    definirEnv('NODE_ENV', 'production');
    try {
      assert.throws(() => criarPortaWhatsAppDev(), AdaptadorDeDesenvolvimentoEmProducaoError);
    } finally {
      definirEnv('NODE_ENV', 'test');
    }
  });
});
