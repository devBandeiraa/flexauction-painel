/**
 * A trilha dos passos do cadastro (seções 4.3 a 4.6).
 *
 * O que estes testes protegem:
 *   1. a porta `/central/cadastro` nunca manda a pessoa para um passo que
 *      ainda não tem tela;
 *   2. com tudo o que tem tela concluído, a porta para no último passo, e não
 *      de volta no primeiro;
 *   3. passo futuro sem tela aparece na trilha sem link — nome visível, sem
 *      promessa falsa;
 *   4. a conclusão vem do dado: o passo do envio só fica concluído quando o
 *      cadastro saiu do rascunho.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSOS,
  ROTA_QUESTIONARIO,
  conclusoesDoLead,
  passoAtual,
  proximoPassoComTela,
  trilha,
} from '../../lib/cadastro/passos.ts';
import type { LeadDoCadastro } from '../../lib/cadastro/dados-empresa.ts';

/** Lead com os campos obrigatórios da seção 4.3 preenchidos. */
function leadCompleto(extra: Partial<LeadDoCadastro> = {}): LeadDoCadastro {
  return {
    razao_social: 'Alfa Leilões Ltda',
    cnpj: '11222333000181',
    cep: '80010-000',
    logradouro: 'Rua XV de Novembro',
    numero: '100',
    bairro: 'Centro',
    cidade: 'Curitiba',
    uf: 'PR',
    email_geral: 'contato@alfa.test',
    telefone_geral: '(41) 3333-4444',
    representante_nome: 'Ana Pereira',
    representante_cpf: '39053344705',
    representante_cargo: 'REPRESENTANTE_LEGAL',
    status: 'RASCUNHO',
    ...extra,
  } as LeadDoCadastro;
}

describe('trilha de passos do cadastro', () => {
  test('todo passo com rota aponta para um endereço do cadastro', () => {
    for (const passo of PASSOS) {
      if (passo.rota) assert.ok(passo.rota.startsWith('/central/cadastro'), passo.rota);
    }
  });

  test('sem nada preenchido, a porta leva ao primeiro passo', () => {
    assert.equal(passoAtual(conclusoesDoLead(null)), 'empresa');
  });

  test('com empresa e documentos prontos, a porta leva ao questionário', () => {
    const conclusoes = conclusoesDoLead(leadCompleto(), { documentos: true });
    assert.equal(passoAtual(conclusoes), 'questionario');
  });

  test('com tudo o que tem tela concluído, a porta para no último passo com tela', () => {
    const conclusoes = conclusoesDoLead(leadCompleto(), {
      documentos: true,
      questionario: true,
    });
    // "Revisão e envio" ainda não tem tela (tarefa 2.14b): a porta não pode
    // mandar ninguém para lá, nem recomeçar o cadastro na primeira tela.
    assert.equal(passoAtual(conclusoes), 'questionario');
  });

  test('o passo do envio só é concluído quando o cadastro saiu do rascunho', () => {
    assert.equal(conclusoesDoLead(leadCompleto()).envio, false);
    assert.equal(conclusoesDoLead(leadCompleto({ status: 'ENVIADO' })).envio, true);
  });

  test('o passo atual é marcado e o futuro sem tela não vira link', () => {
    const passos = trilha('questionario', conclusoesDoLead(leadCompleto(), { documentos: true }));
    const atual = passos.find((passo) => passo.estado === 'atual');
    assert.equal(atual?.chave, 'questionario');
    assert.equal(atual?.rota, ROTA_QUESTIONARIO);
    const envio = passos.find((passo) => passo.chave === 'envio');
    assert.equal(envio?.estado, 'futuro');
    assert.equal(envio?.rota, undefined);
  });

  test('depois dos documentos vem o questionário; depois dele, nada ainda', () => {
    assert.equal(proximoPassoComTela('documentos')?.chave, 'questionario');
    assert.equal(proximoPassoComTela('questionario'), null);
  });
});
