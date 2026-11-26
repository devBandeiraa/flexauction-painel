/**
 * Domínio da pendência de complementação (seção 4.6, último item).
 *
 * Testes de módulo puro: catálogo, rótulos dos dois lados, de quem é a bola e
 * transições. O que o serviço faz com isso está em
 * `tests/cadastro/complementacao.test.ts`.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITE_DESCRICAO,
  STATUS_PENDENCIA,
  TIPOS_PENDENCIA,
  TransicaoPendenciaInvalidaError,
  aguardaEquipe,
  aguardaInteressado,
  descricaoPublicaPendencia,
  eStatusPendencia,
  eTipoPendencia,
  exigirTransicaoPendenciaValida,
  pendenciaEncerrada,
  pendenciaViva,
  rotuloEquipePendencia,
  rotuloPublicoPendencia,
  rotuloTipoPendencia,
  transicaoPendenciaPermitida,
  transicoesValidasPendencia,
  type StatusPendencia,
} from '../../lib/dominio/pendencias.ts';

const MIGRACAO = 'migrations/006_cadastro.sql';

describe('catálogo', () => {
  test('os tipos são os dois da especificação', () => {
    assert.deepEqual([...TIPOS_PENDENCIA], ['DADO', 'DOCUMENTO']);
  });

  test('todo status tem rótulo dos dois lados e descrição pública', () => {
    for (const status of STATUS_PENDENCIA) {
      assert.ok(rotuloEquipePendencia(status).length > 0, status);
      assert.ok(rotuloPublicoPendencia(status).length > 0, status);
      assert.ok(descricaoPublicaPendencia(status).length > 0, status);
    }
  });

  test('o rótulo público de cancelada não diz "cancelada"', () => {
    // O interessado não cancelou nada: para ele o fato é que não precisa mais
    // fazer o que foi pedido. "Cancelada" lido do lado de fora soa a erro dele.
    assert.equal(rotuloPublicoPendencia('CANCELADA'), 'Não é mais necessário');
    assert.equal(rotuloEquipePendencia('CANCELADA'), 'Cancelada');
  });

  test('tipo e status desconhecidos são recusados', () => {
    assert.equal(eTipoPendencia('DADO'), true);
    assert.equal(eTipoPendencia('dado'), false);
    assert.equal(eTipoPendencia(null), false);
    assert.equal(eStatusPendencia('ABERTA'), true);
    assert.equal(eStatusPendencia('PENDENTE'), false);
    assert.throws(() => rotuloPublicoPendencia('PENDENTE' as StatusPendencia), /desconhecido/);
  });

  test('o rótulo do tipo é o que a tela mostra', () => {
    assert.equal(rotuloTipoPendencia('DADO'), 'Informação');
    assert.equal(rotuloTipoPendencia('DOCUMENTO'), 'Documento');
  });
});

describe('de quem é a bola', () => {
  test('só a aberta espera o interessado', () => {
    assert.equal(aguardaInteressado('ABERTA'), true);
    // Cobrar de novo quem já respondeu é defeito de produto: a pendência
    // respondida espera a equipe, e sai do destaque da Central.
    assert.equal(aguardaInteressado('RESPONDIDA'), false);
    assert.equal(aguardaInteressado('RESOLVIDA'), false);
    assert.equal(aguardaInteressado('CANCELADA'), false);
  });

  test('só a respondida espera a equipe', () => {
    assert.equal(aguardaEquipe('RESPONDIDA'), true);
    assert.equal(aguardaEquipe('ABERTA'), false);
  });

  test('viva e encerrada são complementares, sem estado solto', () => {
    for (const status of STATUS_PENDENCIA) {
      assert.equal(pendenciaViva(status), !pendenciaEncerrada(status), status);
    }
    assert.deepEqual(STATUS_PENDENCIA.filter(pendenciaViva), ['ABERTA', 'RESPONDIDA']);
  });
});

describe('transições', () => {
  test('o ciclo normal é aberta, respondida, resolvida', () => {
    assert.equal(transicaoPendenciaPermitida('ABERTA', 'RESPONDIDA'), true);
    assert.equal(transicaoPendenciaPermitida('RESPONDIDA', 'RESOLVIDA'), true);
  });

  test('a equipe pode resolver ou cancelar sem passar por resposta', () => {
    assert.equal(transicaoPendenciaPermitida('ABERTA', 'RESOLVIDA'), true);
    assert.equal(transicaoPendenciaPermitida('ABERTA', 'CANCELADA'), true);
  });

  test('respondida pode ser reaberta quando a resposta não resolve', () => {
    assert.equal(transicaoPendenciaPermitida('RESPONDIDA', 'ABERTA'), true);
  });

  test('resolvida e cancelada são finais', () => {
    assert.deepEqual([...transicoesValidasPendencia('RESOLVIDA')], []);
    assert.deepEqual([...transicoesValidasPendencia('CANCELADA')], []);
    assert.equal(transicaoPendenciaPermitida('RESOLVIDA', 'ABERTA'), false);
    assert.equal(transicaoPendenciaPermitida('CANCELADA', 'RESPONDIDA'), false);
  });

  test('o mesmo status para o mesmo status é idempotente, não erro', () => {
    for (const status of STATUS_PENDENCIA) {
      assert.equal(transicaoPendenciaPermitida(status, status), true, status);
      assert.doesNotThrow(() => exigirTransicaoPendenciaValida(status, status));
    }
  });

  test('a guarda lança com o nome dos dois estados e o que era possível', () => {
    const capturar = (de: StatusPendencia, para: StatusPendencia) => {
      try {
        exigirTransicaoPendenciaValida(de, para);
      } catch (erro) {
        assert.ok(erro instanceof TransicaoPendenciaInvalidaError);
        return erro;
      }
      throw new Error(`esperava recusa de ${de} -> ${para}`);
    };

    const erro = capturar('RESOLVIDA', 'ABERTA');
    assert.equal(erro.de, 'RESOLVIDA');
    assert.equal(erro.para, 'ABERTA');
    assert.match(erro.message, /estado final/);

    const outro = capturar('ABERTA', 'INVENTADA' as StatusPendencia);
    assert.match(outro.message, /RESPONDIDA, RESOLVIDA, CANCELADA/);
  });
});

describe('acordo com a migração', () => {
  test('os status do domínio são exatamente os do CHECK de lead_pendencias', async () => {
    const { readFileSync } = await import('node:fs');
    const sql = readFileSync(MIGRACAO, 'utf8');

    // O bloco da tabela é isolado antes de procurar os CHECK: `tipo` e
    // `status` são nomes de coluna repetidos na migração, e um regex solto
    // pegaria o da tabela errada — foi o que aconteceu na primeira versão
    // deste teste, que leu os cargos de `lead_contatos`.
    const bloco = /CREATE TABLE lead_pendencias \(([\s\S]*?)\n\);/.exec(sql);
    assert.ok(bloco, 'tabela lead_pendencias não encontrada na migração');
    const corpo = bloco[1]!;

    // O CHECK da coluna `status` e este catálogo precisam andar juntos: status
    // novo só no domínio quebra a gravação; só no banco passa a chegar texto
    // que nenhum rótulo cobre.
    const status = /CHECK \(status IN \(([^)]+)\)\)/.exec(corpo);
    assert.ok(status, 'CHECK de status não encontrado na tabela');
    const doBanco = status[1]!.split(',').map((t) => t.trim().replaceAll("'", ''));
    assert.deepEqual(doBanco.sort(), [...STATUS_PENDENCIA].sort());

    const tipo = /CHECK \(tipo IN \(([^)]+)\)\)/.exec(corpo);
    assert.ok(tipo, 'CHECK de tipo não encontrado na tabela');
    const tiposDoBanco = tipo[1]!.split(',').map((t) => t.trim().replaceAll("'", ''));
    assert.deepEqual(tiposDoBanco.sort(), [...TIPOS_PENDENCIA].sort());
  });
});

describe('limites de texto', () => {
  test('o mínimo da descrição exige mais que "manda o doc"', () => {
    // O texto do pedido é lido no e-mail e fica semanas na Central. Pedido que
    // não diz o que fazer custa uma ligação à equipe, então o piso é aqui.
    assert.ok('manda o doc'.length < LIMITE_DESCRICAO.minimo);
    assert.ok(LIMITE_DESCRICAO.maximo > LIMITE_DESCRICAO.minimo);
  });
});
