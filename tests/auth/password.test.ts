import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import {
  gerarHashSenha,
  verificarSenha,
  validarForcaSenha,
  PARAMETROS_ATUAIS,
} from '../../lib/auth/password.ts';

const SENHA = 'senha-de-teste-2026';

describe('hash de senha', () => {
  test('o hash não contém a senha em texto puro', () => {
    const hash = gerarHashSenha(SENHA);
    assert.ok(!hash.includes(SENHA));
    assert.ok(hash.startsWith(`scrypt$${PARAMETROS_ATUAIS.N}$`));
  });

  test('a mesma senha gera hashes diferentes (sal por senha)', () => {
    assert.notEqual(gerarHashSenha(SENHA), gerarHashSenha(SENHA));
  });

  test('verifica a senha correta e recusa a errada', () => {
    const hash = gerarHashSenha(SENHA);
    assert.equal(verificarSenha(SENHA, hash).ok, true);
    assert.equal(verificarSenha(`${SENHA}x`, hash).ok, false);
    assert.equal(verificarSenha('', hash).ok, false);
  });

  test('senha correta com parâmetros atuais não pede rehash', () => {
    const hash = gerarHashSenha(SENHA);
    assert.equal(verificarSenha(SENHA, hash).precisaRehash, false);
  });

  test('senha correta com parâmetros antigos pede rehash', () => {
    // Hash forjado com custo menor, como se viesse de uma versão anterior.
    const N = 2 ** 14;
    const sal = randomBytes(16);
    const antigo = [
      'scrypt',
      N,
      8,
      1,
      sal.toString('base64url'),
      scryptSync(SENHA, sal, 64, { N, r: 8, p: 1 }).toString('base64url'),
    ].join('$');

    const r = verificarSenha(SENHA, antigo);
    assert.equal(r.ok, true);
    assert.equal(r.precisaRehash, true, 'parâmetro antigo precisa ser reescrito');
    assert.equal(verificarSenha('outra', antigo).precisaRehash, false, 'senha errada não rehasha');
  });

  test('normaliza Unicode: a mesma senha digitada em outra forma confere', () => {
    const composta = 'senhação-2026'.normalize('NFC');
    const decomposta = 'senhação-2026'.normalize('NFD');
    assert.notEqual(composta, decomposta);
    assert.equal(verificarSenha(decomposta, gerarHashSenha(composta)).ok, true);
  });

  test('hash malformado é erro, não "senha errada"', () => {
    for (const ruim of [
      '',
      'texto-solto',
      'scrypt$abc$8$1$c2Fs$aGFzaA',
      'bcrypt$2$8$1$c2Fs$aGFzaA',
      'scrypt$65536$8$1$$aGFzaA',
      'scrypt$65536$8$1$c2Fs$',
    ]) {
      assert.throws(() => verificarSenha(SENHA, ruim), /Hash de senha/, `deveria falhar: ${ruim}`);
    }
  });

  test('senha longa é aceita sem truncar (limite do bcrypt não se aplica)', () => {
    const longa = 'a'.repeat(100) + 'final';
    const hash = gerarHashSenha(longa);
    assert.equal(verificarSenha(longa, hash).ok, true);
    assert.equal(verificarSenha('a'.repeat(100), hash).ok, false);
  });
});

describe('política de senha', () => {
  test('aceita senha razoável', () => {
    assert.deepEqual(validarForcaSenha('leilao-flex-2026'), []);
  });

  test('recusa curta, só numérica e caractere repetido', () => {
    assert.ok(validarForcaSenha('curta').length > 0);
    assert.ok(validarForcaSenha('12345678901').some((e) => /só números/.test(e)));
    assert.ok(validarForcaSenha('aaaaaaaaaaaa').some((e) => /repetido/.test(e)));
    assert.ok(validarForcaSenha('x'.repeat(300)).some((e) => /no máximo/.test(e)));
  });
});
