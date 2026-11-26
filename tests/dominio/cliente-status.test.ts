/**
 * Mapa dos estados do cliente (seção 7).
 *
 * O que estes testes cobram: os cinco estados da especificação e nada mais, o
 * grafo de transições sem beco sem saída nem atalho que pule a implantação,
 * motivo obrigatório exatamente onde a empresa perde serviço, e a regra que
 * nenhum estado sozinho libera acesso ao produto.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS_CLIENTE,
  eStatusCliente,
  rotuloInternoCliente,
  rotuloPublicoCliente,
  descricaoPublicaCliente,
  transicoesValidasCliente,
  transicaoClientePermitida,
  exigeMotivoDeStatus,
  bloqueiaAcessoAoProduto,
  eCliente,
  TransicaoClienteInvalidaError,
  type StatusCliente,
} from '../../lib/dominio/cliente-status.ts';
import { STATUS_ORGANIZACAO_AO_GANHAR } from '../../lib/dominio/lead-status.ts';

describe('cliente-status — catálogo', () => {
  test('são os cinco estados da seção 7, nessa ordem de ciclo', () => {
    assert.deepEqual(
      [...STATUS_CLIENTE],
      ['PROSPECT', 'EM_IMPLANTACAO', 'ATIVO', 'SUSPENSO', 'ENCERRADO'],
    );
  });

  test('eStatusCliente aceita só o catálogo', () => {
    for (const s of STATUS_CLIENTE) assert.ok(eStatusCliente(s));
    for (const lixo of ['prospect', 'CANCELADO', '', null, undefined, 7, {}]) {
      assert.equal(eStatusCliente(lixo), false, `aceitou ${String(lixo)}`);
    }
  });

  test('o estado do lead ganho é um estado de cliente conhecido', () => {
    // Se alguém mudar STATUS_ORGANIZACAO_AO_GANHAR em lead-status.ts para um
    // valor que este mapa não conhece, o ganho passaria a gravar estado órfão.
    assert.ok(eStatusCliente(STATUS_ORGANIZACAO_AO_GANHAR));
    assert.equal(STATUS_ORGANIZACAO_AO_GANHAR, 'PROSPECT');
  });

  test('todo estado tem rótulo interno, rótulo público e descrição', () => {
    for (const s of STATUS_CLIENTE) {
      assert.ok(rotuloInternoCliente(s).length > 0, s);
      assert.ok(rotuloPublicoCliente(s).length > 0, s);
      assert.ok(descricaoPublicaCliente(s).length > 0, s);
    }
  });

  test('rótulo de estado desconhecido levanta em vez de devolver vazio', () => {
    assert.throws(() => rotuloInternoCliente('CANCELADO' as StatusCliente));
  });
});

describe('cliente-status — grafo de transições', () => {
  test('toda transição aponta para estado do catálogo', () => {
    for (const s of STATUS_CLIENTE) {
      for (const proximo of transicoesValidasCliente(s)) {
        assert.ok(eStatusCliente(proximo), `${s} aponta para ${proximo}`);
      }
    }
  });

  test('nenhum estado aponta para si mesmo', () => {
    for (const s of STATUS_CLIENTE) {
      assert.ok(!transicoesValidasCliente(s).includes(s), `${s} aponta para si mesmo`);
      assert.equal(transicaoClientePermitida(s, s), false, `${s} -> ${s} deveria ser recusado`);
    }
  });

  test('nenhum estado é beco sem saída', () => {
    for (const s of STATUS_CLIENTE) {
      assert.ok(transicoesValidasCliente(s).length > 0, `${s} não tem saída`);
    }
  });

  test('todo estado é alcançável a partir de PROSPECT', () => {
    const vistos = new Set<StatusCliente>(['PROSPECT']);
    const fila: StatusCliente[] = ['PROSPECT'];
    while (fila.length > 0) {
      for (const proximo of transicoesValidasCliente(fila.shift()!)) {
        if (!vistos.has(proximo)) {
          vistos.add(proximo);
          fila.push(proximo);
        }
      }
    }
    assert.deepEqual([...vistos].sort(), [...STATUS_CLIENTE].sort());
  });

  test('o caminho normal do ciclo é permitido', () => {
    assert.ok(transicaoClientePermitida('PROSPECT', 'EM_IMPLANTACAO'));
    assert.ok(transicaoClientePermitida('EM_IMPLANTACAO', 'ATIVO'));
    assert.ok(transicaoClientePermitida('ATIVO', 'SUSPENSO'));
    assert.ok(transicaoClientePermitida('SUSPENSO', 'ATIVO'));
    assert.ok(transicaoClientePermitida('ATIVO', 'ENCERRADO'));
  });

  test('prospect não vira ativo sem passar pela implantação', () => {
    assert.equal(transicaoClientePermitida('PROSPECT', 'ATIVO'), false);
    assert.equal(transicaoClientePermitida('PROSPECT', 'SUSPENSO'), false);
  });

  test('cliente encerrado volta por implantação, nunca direto para ativo', () => {
    assert.ok(transicaoClientePermitida('ENCERRADO', 'EM_IMPLANTACAO'));
    assert.equal(transicaoClientePermitida('ENCERRADO', 'ATIVO'), false);
    assert.equal(transicaoClientePermitida('ENCERRADO', 'PROSPECT'), false);
  });

  test('ninguém volta a ser prospect', () => {
    for (const s of STATUS_CLIENTE) {
      assert.equal(
        transicaoClientePermitida(s, 'PROSPECT'),
        false,
        `${s} -> PROSPECT não deveria existir`,
      );
    }
  });

  test('o erro de transição diz de onde, para onde e o que era possível', () => {
    const erro = new TransicaoClienteInvalidaError('PROSPECT', 'ATIVO');
    assert.equal(erro.name, 'TransicaoClienteInvalidaError');
    assert.equal(erro.de, 'PROSPECT');
    assert.equal(erro.para, 'ATIVO');
    assert.match(erro.message, /PROSPECT -> ATIVO/);
    assert.match(erro.message, /EM_IMPLANTACAO/);
  });
});

describe('cliente-status — motivo e acesso', () => {
  test('motivo é obrigatório exatamente onde a empresa perde serviço', () => {
    assert.ok(exigeMotivoDeStatus('SUSPENSO'));
    assert.ok(exigeMotivoDeStatus('ENCERRADO'));
    assert.equal(exigeMotivoDeStatus('ATIVO'), false);
    assert.equal(exigeMotivoDeStatus('EM_IMPLANTACAO'), false);
    assert.equal(exigeMotivoDeStatus('PROSPECT'), false);
  });

  test('só ATIVO não bloqueia o acesso ao produto, e não bloquear não é liberar', () => {
    assert.equal(bloqueiaAcessoAoProduto('ATIVO'), false);
    for (const s of STATUS_CLIENTE.filter((x) => x !== 'ATIVO')) {
      assert.ok(bloqueiaAcessoAoProduto(s), `${s} deveria bloquear o acesso`);
    }
  });

  test('prospect não é cliente', () => {
    assert.equal(eCliente('PROSPECT'), false);
    for (const s of STATUS_CLIENTE.filter((x) => x !== 'PROSPECT')) {
      assert.ok(eCliente(s), s);
    }
  });
});
