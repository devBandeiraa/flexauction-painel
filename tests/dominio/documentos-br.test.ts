/**
 * CNPJ, CPF, CEP, UF e telefone (seção 4.3).
 *
 * Os números usados aqui são sintéticos: construídos pelo próprio algoritmo de
 * dígito verificador, para não plantar no repositório o CPF nem o CNPJ de
 * ninguém.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  analisarCnpj,
  analisarCpf,
  apenasDigitos,
  cepValido,
  cnpjValido,
  cpfMascarado,
  cpfValido,
  formatarCep,
  formatarTelefone,
  formatarCnpj,
  formatarCpf,
  normalizarTelefone,
  telefoneValido,
  ufValida,
} from '../../lib/dominio/documentos-br.ts';

// CNPJs sintéticos com dígito verificador correto.
const CNPJ_OK = '11222333000181';
const CNPJ_OK_2 = '11444777000161';
const CPF_OK = '52998224725';
const CPF_OK_2 = '11144477735';

describe('CNPJ', () => {
  test('aceita número bem formado, com e sem máscara', () => {
    assert.ok(cnpjValido(CNPJ_OK));
    assert.ok(cnpjValido('11.222.333/0001-81'));
    assert.ok(cnpjValido(' 11 222 333 0001 81 '));
    assert.ok(cnpjValido(CNPJ_OK_2));
  });

  test('recusa dígito verificador errado', () => {
    // Troca só o último dígito.
    assert.equal(cnpjValido('11222333000182'), false);
    // Troca só o penúltimo.
    assert.equal(cnpjValido('11222333000191'), false);
    // Dois dígitos trocados de posição na base.
    assert.equal(cnpjValido('11223233000181'), false);
  });

  test('recusa tamanho errado, vazio e nulo', () => {
    assert.equal(cnpjValido('1122233300018'), false);
    assert.equal(cnpjValido('112223330001810'), false);
    assert.equal(cnpjValido(''), false);
    assert.equal(cnpjValido(null), false);
    assert.equal(cnpjValido(undefined), false);
    assert.equal(cnpjValido('abcdefghijklmn'), false);
  });

  test('recusa dígito repetido, que passa no módulo 11 e não é CNPJ de ninguém', () => {
    for (let d = 0; d <= 9; d += 1) {
      const repetido = String(d).repeat(14);
      assert.equal(cnpjValido(repetido), false, repetido);
    }
  });

  test('a análise devolve o valor normalizado e o motivo da recusa', () => {
    const ok = analisarCnpj('11.222.333/0001-81');
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.valor, CNPJ_OK, 'guarda só dígitos');
      assert.equal(ok.formatado, '11.222.333/0001-81');
    }

    const motivo = (valor: string) => {
      const r = analisarCnpj(valor);
      return r.ok ? 'aceito' : r.motivo;
    };
    assert.equal(motivo(''), 'vazio');
    assert.equal(motivo('112'), 'tamanho');
    assert.equal(motivo('00000000000000'), 'repetido');
    assert.equal(motivo('11222333000182'), 'digito_verificador');
  });

  test('a mensagem de recusa diz o que fazer, sem jargão', () => {
    const r = analisarCnpj('112');
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.match(r.mensagem, /14 dígitos/);
      assert.doesNotMatch(r.mensagem, /módulo 11|checksum/i);
    }
  });

  test('formata e tolera entrada que não dá para formatar', () => {
    assert.equal(formatarCnpj(CNPJ_OK), '11.222.333/0001-81');
    assert.equal(formatarCnpj('112'), '112', 'devolve como veio, não inventa máscara');
    assert.equal(formatarCnpj(null), '');
  });
});

describe('CPF', () => {
  test('aceita número bem formado, com e sem máscara', () => {
    assert.ok(cpfValido(CPF_OK));
    assert.ok(cpfValido('529.982.247-25'));
    assert.ok(cpfValido(CPF_OK_2));
  });

  test('recusa dígito verificador errado, tamanho errado e repetição', () => {
    assert.equal(cpfValido('52998224726'), false);
    assert.equal(cpfValido('5299822472'), false);
    assert.equal(cpfValido('529982247250'), false);
    assert.equal(cpfValido(''), false);
    assert.equal(cpfValido(null), false);
    for (let d = 0; d <= 9; d += 1) {
      assert.equal(cpfValido(String(d).repeat(11)), false, String(d).repeat(11));
    }
  });

  test('a análise devolve motivo estável, não frase', () => {
    const vazio = analisarCpf('   ');
    assert.equal(vazio.ok, false);
    if (!vazio.ok) assert.equal(vazio.motivo, 'vazio');

    const errado = analisarCpf('52998224726');
    assert.equal(errado.ok, false);
    if (!errado.ok) assert.equal(errado.motivo, 'digito_verificador');

    const ok = analisarCpf('529.982.247-25');
    assert.equal(ok.ok, true);
    if (ok.ok) assert.equal(ok.valor, CPF_OK);
  });

  test('o CPF mascarado esconde início e fim, e não vaza em entrada inválida', () => {
    assert.equal(cpfMascarado(CPF_OK), '***.982.247-**');
    assert.equal(formatarCpf(CPF_OK), '529.982.247-25');
    assert.equal(cpfMascarado('529'), '', 'sem número completo, não mostra nada');
    assert.equal(cpfMascarado(null), '');
  });
});

describe('normalização', () => {
  test('apenasDigitos tira máscara, espaço e letra', () => {
    assert.equal(apenasDigitos('11.222.333/0001-81'), CNPJ_OK);
    assert.equal(apenasDigitos(' 529 982 247 25 '), CPF_OK);
    assert.equal(apenasDigitos('abc'), '');
    assert.equal(apenasDigitos(null), '');
    assert.equal(apenasDigitos(undefined), '');
  });
});

describe('CEP, UF e telefone', () => {
  test('CEP tem oito dígitos e não é sequência repetida', () => {
    assert.ok(cepValido('01310-100'));
    assert.ok(cepValido('01310100'));
    assert.equal(cepValido('0131010'), false);
    assert.equal(cepValido('00000000'), false);
    assert.equal(cepValido(null), false);
    assert.equal(formatarCep('01310100'), '01310-100');
    assert.equal(formatarCep('123'), '123');
  });

  test('UF é uma das 27, em qualquer caixa', () => {
    assert.ok(ufValida('sp'));
    assert.ok(ufValida('PR'));
    assert.ok(ufValida(' df '));
    assert.equal(ufValida('XX'), false);
    assert.equal(ufValida('Paraná'), false);
    assert.equal(ufValida(null), false);
  });

  test('telefone aceita fixo e celular, com DDD e com prefixo 55', () => {
    assert.ok(telefoneValido('(41) 99999-8888'));
    assert.ok(telefoneValido('4133334444'));
    assert.ok(telefoneValido('+55 41 99999-8888'));
    assert.equal(normalizarTelefone('+55 (41) 99999-8888'), '41999998888');
  });

  test('telefone volta formatado para leitura, e número estranho fica como está', () => {
    assert.equal(formatarTelefone('41999998888'), '(41) 99999-8888');
    assert.equal(formatarTelefone('4133334444'), '(41) 3333-4444');
    assert.equal(formatarTelefone('+5541999998888'), '(41) 99999-8888');
    assert.equal(formatarTelefone('123'), '123');
    assert.equal(formatarTelefone(null), '');
  });

  test('telefone recusa DDD impossível, celular sem 9 e tamanho errado', () => {
    assert.equal(telefoneValido('(01) 99999-8888'), false, 'DDD 01 não existe');
    assert.equal(telefoneValido('41 89999-8888'), false, 'celular começa por 9');
    assert.equal(telefoneValido('4103334444'), false, 'fixo não começa por 0');
    assert.equal(telefoneValido('419999888'), false);
    assert.equal(telefoneValido(''), false);
    assert.equal(telefoneValido(null), false);
  });
});
