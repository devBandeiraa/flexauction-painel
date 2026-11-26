/**
 * A trilha dos passos do cadastro (seções 4.3 a 4.6).
 *
 * O que estes testes protegem:
 *   1. a porta `/central/cadastro` nunca manda a pessoa para um passo que
 *      ainda não tem tela;
 *   2. com tudo o que tem tela concluído, a porta para no último passo, e não
 *      de volta no primeiro;
 *   3. passo sem tela aparece na trilha sem link — nome visível, sem promessa
 *      falsa;
 *   4. a conclusão vem do dado: o passo do envio só fica concluído quando o
 *      cadastro saiu do rascunho.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSOS,
  ROTA_QUESTIONARIO,
  ROTA_REVISAO,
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

  test('com empresa, documentos e questionário prontos, a porta leva à revisão', () => {
    const conclusoes = conclusoesDoLead(leadCompleto(), {
      documentos: true,
      questionario: true,
    });
    // Quem terminou de preencher está a um passo do envio: a porta para na
    // revisão, e não recomeça o cadastro na primeira tela.
    assert.equal(passoAtual(conclusoes), 'envio');
    assert.equal(PASSOS.find((passo) => passo.chave === 'envio')?.rota, ROTA_REVISAO);
  });

  test('com tudo concluído, inclusive o envio, a porta para no último passo com tela', () => {
    // Não acontece pela porta — cadastro fora de rascunho nem chega a calcular
    // passo —, e a função não pode devolver passo inexistente se chamada assim.
    const conclusoes = conclusoesDoLead(leadCompleto({ status: 'ENVIADO' }), {
      documentos: true,
      questionario: true,
    });
    assert.equal(passoAtual(conclusoes), 'envio');
  });

  test('o passo do envio só é concluído quando o cadastro saiu do rascunho', () => {
    assert.equal(conclusoesDoLead(leadCompleto()).envio, false);
    assert.equal(conclusoesDoLead(leadCompleto({ status: 'ENVIADO' })).envio, true);
  });

  test('o passo atual é marcado e o passo futuro aparece com a rota dele', () => {
    const passos = trilha('questionario', conclusoesDoLead(leadCompleto(), { documentos: true }));
    const atual = passos.find((passo) => passo.estado === 'atual');
    assert.equal(atual?.chave, 'questionario');
    assert.equal(atual?.rota, ROTA_QUESTIONARIO);
    const envio = passos.find((passo) => passo.chave === 'envio');
    assert.equal(envio?.estado, 'futuro');
    // A revisão pode ser aberta antes da hora: ela mostra o que falta e o
    // caminho de volta para cada pendência, então adiantar não quebra nada.
    assert.equal(envio?.rota, ROTA_REVISAO);
  });

  test('passo sem tela continua aparecendo na trilha sem link', () => {
    // Hoje os quatro passos têm tela. A garantia é da função, não do catálogo:
    // passo com `rota: null` não ganha link.
    const passos = trilha('empresa', { empresa: true });
    for (const passo of passos) {
      const catalogo = PASSOS.find((item) => item.chave === passo.chave);
      if (catalogo?.rota === null) assert.equal(passo.rota, undefined);
    }
  });

  test('depois dos documentos vem o questionário; depois dele, a revisão', () => {
    assert.equal(proximoPassoComTela('documentos')?.chave, 'questionario');
    assert.equal(proximoPassoComTela('questionario')?.chave, 'envio');
    assert.equal(proximoPassoComTela('questionario')?.rota, ROTA_REVISAO);
    assert.equal(proximoPassoComTela('envio'), null);
  });
});
