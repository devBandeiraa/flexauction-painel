/**
 * A visão da tela do questionário (tarefa 2.20, seção 4.5).
 *
 * O que estes testes protegem:
 *   1. os quatro blocos cobrem as 14 perguntas do catálogo, sem sobra e sem
 *      repetição — bloco esquecido tira a pergunta da tela em silêncio;
 *   2. o bloco pedido pela URL é conferido contra a lista fechada, e o padrão
 *      é onde a pessoa parou;
 *   3. a resposta gravada volta para o campo certo, inclusive "não sei
 *      informar" e seleção múltipla;
 *   4. o que falta é contado só entre as obrigatórias;
 *   5. cadastro enviado chega à tela como leitura;
 *   6. isolamento entre empresas: a visão de uma organização não traz resposta
 *      da outra.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bancoMigrado } from '../ajuda/banco.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { criarSessao } from '../../lib/auth/sessao.ts';
import { contextoDaSessao, type Contexto } from '../../lib/tenant/contexto.ts';
import { criarContaRepresentante } from '../../lib/cadastro/conta-representante.ts';
import { documentoLegal } from '../../lib/dominio/legal.ts';
import { definirEscritor } from '../../lib/log.ts';
import { CHAVES_PERGUNTA, PERGUNTAS } from '../../lib/dominio/questionario.ts';
import {
  SUFIXO_ERRO_TEXTO,
  respostasDoCadastro,
  salvarQuestionario,
  type EntradaQuestionario,
  type LinhaResposta,
} from '../../lib/cadastro/questionario.ts';
import { SUFIXO_ERRO_TEXTO_TELA, campoDaPergunta } from '../../lib/cadastro/campos-questionario.ts';
import {
  BLOCOS,
  blocoEscolhido,
  blocoPor,
  perguntasDoBloco,
  questionarioDoCadastroCompleto,
  valoresDaResposta,
  visaoDasRespostas,
  visaoDoQuestionario,
} from '../../lib/cadastro/visao-questionario.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const ORIGEM = { area: 'CENTRAL' as const, ip: '203.0.113.7', userAgent: 'Mozilla/5.0' };

/** Linha de resposta montada à mão, para os testes puros. */
function linha(valores: Partial<LinhaResposta> & { pergunta: string }): LinhaResposta {
  return {
    id: `qst_${valores.pergunta}`,
    respondido_em: T0.toISOString(),
    atualizado_em: T0.toISOString(),
    nao_sei: 0,
    valor_numero: null,
    valor_faixa: null,
    valor_booleano: null,
    valor_opcoes: null,
    valor_texto: null,
    ...valores,
  };
}

function respostas(...linhas: LinhaResposta[]): Record<string, LinhaResposta> {
  const mapa: Record<string, LinhaResposta> = {};
  for (const item of linhas) mapa[item.pergunta] = item;
  return mapa;
}

function abrirCadastro(db: Banco, sufixo: string, cnpj = '11.222.333/0001-81') {
  const criacao = criarContaRepresentante(
    db,
    {
      nome: 'Ana Pereira',
      email: `ana@${sufixo}leiloes.test`,
      telefone: '(41) 99999-8888',
      cargo: 'REPRESENTANTE_LEGAL',
      senha: 'SenhaBoaDeTeste!2026',
      razaoSocial: `${sufixo} Leilões Ltda`,
      cnpj,
      aceitouAviso: true,
      versaoAviso: documentoLegal('AVISO_CADASTRO').versao,
    },
    { origem: { area: 'PUBLICO' }, agora: T0 },
  );
  assert.equal(criacao.ok, true);
  if (!criacao.ok) throw new Error('cenário inválido');

  const sessao = criarSessao(
    db,
    { userId: criacao.userId, escopo: 'CLIENTE', organizationId: criacao.organizationId },
    T0,
  );
  return {
    ctx: contextoDaSessao(db, sessao.sessao) as Contexto,
    leadId: criacao.leadId,
    orgId: criacao.organizationId,
    ator: { tipo: 'USUARIO' as const, userId: criacao.userId, email: `ana@${sufixo}leiloes.test` },
  };
}

function gravar(db: Banco, cadastro: ReturnType<typeof abrirCadastro>, entrada: EntradaQuestionario) {
  const resultado = salvarQuestionario(db, cadastro.ctx, entrada, {
    ator: cadastro.ator,
    origem: ORIGEM,
    agora: T0,
  });
  assert.equal(resultado.ok, true, JSON.stringify(resultado));
  return resultado;
}

// ---------------------------------------------------------------------------
// 1. Os blocos cobrem o catálogo
// ---------------------------------------------------------------------------

describe('blocos do questionário', () => {
  test('cobrem as 14 perguntas, sem sobra e sem repetição', () => {
    const chaves = BLOCOS.flatMap((bloco) => bloco.perguntas);
    assert.equal(chaves.length, PERGUNTAS.length);
    assert.equal(new Set(chaves).size, chaves.length, 'pergunta repetida em mais de um bloco');
    for (const chave of CHAVES_PERGUNTA) {
      assert.ok(chaves.includes(chave), `pergunta fora de todos os blocos: ${chave}`);
    }
  });

  test('nenhuma chave de bloco aponta para pergunta inexistente', () => {
    for (const bloco of BLOCOS) {
      assert.equal(
        perguntasDoBloco(bloco).length,
        bloco.perguntas.length,
        `bloco ${bloco.chave} cita pergunta que não está no catálogo`,
      );
    }
  });

  test('cada bloco é curto: no máximo quatro perguntas', () => {
    for (const bloco of BLOCOS) {
      assert.ok(bloco.perguntas.length <= 4, `bloco ${bloco.chave} tem ${bloco.perguntas.length}`);
    }
  });

  test('bloco desconhecido não existe no catálogo de blocos', () => {
    assert.equal(blocoPor('inventado'), null);
    assert.equal(blocoPor('equipe')?.rotulo, 'Equipe e usuários');
  });
});

// ---------------------------------------------------------------------------
// 2. Qual bloco abrir
// ---------------------------------------------------------------------------

describe('escolha do bloco', () => {
  test('sem nada respondido, abre o primeiro', () => {
    assert.equal(blocoEscolhido(undefined, {}).chave, 'equipe');
  });

  test('abre o primeiro bloco com obrigatória em aberto', () => {
    // Equipe inteira respondida (a obrigatória `unidades` não existe: ela é
    // opcional), então a vez é do bloco do público do site.
    const gravadas = respostas(
      linha({ pergunta: 'funcionarios', valor_numero: 40 }),
      linha({ pergunta: 'usuarios_sistema', valor_numero: 12 }),
      linha({ pergunta: 'usuarios_simultaneos', nao_sei: 1 }),
    );
    assert.equal(blocoEscolhido(undefined, gravadas).chave, 'audiencia');
  });

  test('bloco pedido pela URL vale quando está na lista', () => {
    assert.equal(blocoEscolhido('operacao', {}).chave, 'operacao');
  });

  test('bloco inventado na URL cai no bloco que falta responder', () => {
    assert.equal(blocoEscolhido('../../admin', {}).chave, 'equipe');
    assert.equal(blocoEscolhido('', {}).chave, 'equipe');
  });

  test('com tudo respondido, abre o primeiro bloco', () => {
    const gravadas = respostas(
      ...PERGUNTAS.filter((p) => p.obrigatoria).map((p) =>
        linha({ pergunta: p.chave, nao_sei: 1 }),
      ),
    );
    assert.equal(blocoEscolhido(undefined, gravadas).chave, 'equipe');
  });
});

// ---------------------------------------------------------------------------
// 3. A resposta gravada volta para o campo
// ---------------------------------------------------------------------------

describe('valores de volta para o formulário', () => {
  test('sem resposta, todos os campos vazios', () => {
    const valores = valoresDaResposta(undefined);
    assert.deepEqual(valores, {
      naoSei: false,
      numero: '',
      opcao: '',
      opcoes: [],
      simNao: '',
      texto: '',
    });
  });

  test('número volta sem separador de milhar, para poder ser editado', () => {
    const valores = valoresDaResposta(linha({ pergunta: 'lotes_mes', valor_numero: 12_500 }));
    assert.equal(valores.numero, '12500');
  });

  test('faixa, seleção múltipla, sim/não e texto voltam cada um no seu campo', () => {
    assert.equal(
      valoresDaResposta(linha({ pergunta: 'modelo_operacao', valor_faixa: 'AMBOS' })).opcao,
      'AMBOS',
    );
    assert.deepEqual(
      valoresDaResposta(
        linha({ pergunta: 'integracoes', valor_opcoes: JSON.stringify(['ERP', 'CRM']) }),
      ).opcoes,
      ['ERP', 'CRM'],
    );
    assert.equal(
      valoresDaResposta(linha({ pergunta: 'migracao_dados', valor_booleano: 1, valor_texto: 'ERP antigo' }))
        .simNao,
      'SIM',
    );
    assert.equal(
      valoresDaResposta(linha({ pergunta: 'migracao_dados', valor_booleano: 0 })).simNao,
      'NAO',
    );
    assert.equal(
      valoresDaResposta(linha({ pergunta: 'necessidades_especiais', valor_texto: 'Pico em janeiro' }))
        .texto,
      'Pico em janeiro',
    );
  });

  test('"não sei informar" volta marcada, e os outros campos vazios', () => {
    const valores = valoresDaResposta(linha({ pergunta: 'picos_simultaneos', nao_sei: 1 }));
    assert.equal(valores.naoSei, true);
    assert.equal(valores.numero, '');
    assert.equal(valores.opcao, '');
  });

  test('JSON torto em seleção múltipla não derruba a tela', () => {
    assert.deepEqual(
      valoresDaResposta(linha({ pergunta: 'integracoes', valor_opcoes: '{isso não é lista' })).opcoes,
      [],
    );
  });
});

// ---------------------------------------------------------------------------
// 4. O que falta, e em que estado o bloco está
// ---------------------------------------------------------------------------

describe('o que ainda falta', () => {
  test('conta só as obrigatórias e diz em que bloco cada uma está', () => {
    const visao = visaoDasRespostas({}, { cadastroEnviado: false });
    assert.equal(visao.completo, false);
    assert.equal(visao.respondidas, 0);
    assert.equal(visao.total, 14);
    assert.equal(visao.faltando.length, PERGUNTAS.filter((p) => p.obrigatoria).length);
    const lances = visao.faltando.find((p) => p.chave === 'lances_mes');
    assert.equal(lances, undefined, '"lances por mês" é "se disponível", não pode travar o envio');
    const funcionarios = visao.faltando.find((p) => p.chave === 'funcionarios');
    assert.equal(funcionarios?.bloco, 'equipe');
  });

  test('resposta opcional conta como respondida, sem mexer no que falta', () => {
    const visao = visaoDasRespostas(
      respostas(linha({ pergunta: 'unidades', valor_numero: 3 })),
      { cadastroEnviado: false },
    );
    assert.equal(visao.respondidas, 1);
    assert.equal(visao.faltando.some((p) => p.chave === 'unidades'), false);
  });

  test('a trilha dos blocos diz quantas respondidas e quantas obrigatórias faltam', () => {
    const visao = visaoDasRespostas(
      respostas(
        linha({ pergunta: 'funcionarios', valor_numero: 40 }),
        linha({ pergunta: 'unidades', valor_numero: 2 }),
      ),
      { cadastroEnviado: false },
      'equipe',
    );
    const equipe = visao.blocos.find((bloco) => bloco.chave === 'equipe');
    assert.equal(equipe?.respondidas, 2);
    assert.equal(equipe?.total, 4);
    // Sobram `usuarios_sistema` e `usuarios_simultaneos`, as duas obrigatórias.
    assert.equal(equipe?.faltando, 2);
  });

  test('cada bloco da trilha carrega as próprias perguntas, para a leitura do cadastro enviado', () => {
    const visao = visaoDasRespostas(
      respostas(linha({ pergunta: 'modelo_operacao', valor_faixa: 'JUDICIAL' })),
      { cadastroEnviado: true },
      'equipe',
    );
    // A tela de leitura mostra as 14 de uma vez: sem formulário não há botão
    // para trocar de parte.
    const todas = visao.blocos.flatMap((bloco) => bloco.perguntas);
    assert.equal(todas.length, PERGUNTAS.length);
    const modelo = todas.find((item) => item.pergunta.chave === 'modelo_operacao');
    assert.equal(modelo?.resumo, 'Judicial');
    const lances = todas.find((item) => item.pergunta.chave === 'lances_mes');
    assert.equal(lances?.resumo, null);
  });

  test('a visão do bloco traz enunciado, valores e resumo de cada pergunta', () => {
    const visao = visaoDasRespostas(
      respostas(linha({ pergunta: 'acessos_mensais', valor_faixa: 'DE_10_A_50_MIL' })),
      { cadastroEnviado: false },
      'audiencia',
    );
    assert.equal(visao.bloco.indice, 2);
    assert.equal(visao.totalBlocos, 4);
    assert.equal(visao.anterior?.chave, 'equipe');
    assert.equal(visao.proximo?.chave, 'operacao');

    const acessos = visao.bloco.perguntas.find((item) => item.pergunta.chave === 'acessos_mensais');
    assert.equal(acessos?.respondida, true);
    assert.equal(acessos?.valores.opcao, 'DE_10_A_50_MIL');
    assert.equal(acessos?.resumo, '10 mil a 50 mil');

    const picos = visao.bloco.perguntas.find((item) => item.pergunta.chave === 'picos_simultaneos');
    assert.equal(picos?.respondida, false);
    assert.equal(picos?.resumo, null);
  });

  test('primeiro bloco não tem anterior e último não tem próximo', () => {
    assert.equal(visaoDasRespostas({}, { cadastroEnviado: false }, 'equipe').anterior, null);
    assert.equal(visaoDasRespostas({}, { cadastroEnviado: false }, 'sistemas').proximo, null);
  });

  test('todas as obrigatórias respondidas deixa o questionário completo', () => {
    const gravadas = respostas(
      ...PERGUNTAS.filter((p) => p.obrigatoria).map((p) => linha({ pergunta: p.chave, nao_sei: 1 })),
    );
    const visao = visaoDasRespostas(gravadas, { cadastroEnviado: false });
    assert.equal(visao.completo, true);
    assert.equal(visao.faltando.length, 0);
  });

  test('cadastro enviado chega à tela como leitura', () => {
    assert.equal(visaoDasRespostas({}, { cadastroEnviado: true }).cadastroEnviado, true);
  });
});

// ---------------------------------------------------------------------------
// 5. A visão do banco, e o isolamento entre empresas
// ---------------------------------------------------------------------------

describe('visão do cadastro aberto', () => {
  test('traz as respostas gravadas pela organização da sessão', () => {
    const db = bancoMigrado();
    const cadastro = abrirCadastro(db, 'alfa');
    gravar(db, cadastro, {
      funcionarios: { numero: '42' },
      usuarios_sistema: { numero: '18' },
      usuarios_simultaneos: { naoSei: true },
      unidades: { numero: '3' },
    });

    const visao = visaoDoQuestionario(db, cadastro.ctx, 'equipe');
    assert.ok(visao);
    assert.equal(visao.respondidas, 4);
    assert.equal(visao.cadastroEnviado, false);
    const funcionarios = visao.bloco.perguntas.find(
      (item) => item.pergunta.chave === 'funcionarios',
    );
    assert.equal(funcionarios?.valores.numero, '42');
    assert.equal(questionarioDoCadastroCompleto(db, cadastro.ctx), false);
  });

  test('a visão de uma empresa não traz nada da outra', () => {
    const db = bancoMigrado();
    const alfa = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    const beta = abrirCadastro(db, 'beta', '45.997.418/0001-53');

    gravar(db, alfa, { funcionarios: { numero: '900' }, usuarios_sistema: { numero: '120' } });

    const visaoBeta = visaoDoQuestionario(db, beta.ctx, 'equipe');
    assert.ok(visaoBeta);
    assert.equal(visaoBeta.respondidas, 0);
    const funcionarios = visaoBeta.bloco.perguntas.find(
      (item) => item.pergunta.chave === 'funcionarios',
    );
    assert.equal(funcionarios?.valores.numero, '');
    assert.equal(funcionarios?.respondida, false);

    // E o contrário: o que a alfa gravou continua só com ela.
    assert.equal(Object.keys(respostasDoCadastro(db, alfa.ctx, alfa.leadId)).length, 2);
    assert.equal(Object.keys(respostasDoCadastro(db, beta.ctx, beta.leadId)).length, 0);
  });
});

// ---------------------------------------------------------------------------
// 6. Nomes dos campos do formulário
// ---------------------------------------------------------------------------

describe('nomes dos campos do formulário', () => {
  test('o sufixo de erro da tela é o mesmo que a validação produz', () => {
    // A tela não pode importar o serviço (ele puxa banco e `next/headers`), e
    // duas constantes com o mesmo papel só ficam iguais se alguém conferir.
    assert.equal(SUFIXO_ERRO_TEXTO_TELA, SUFIXO_ERRO_TEXTO);
  });

  test('cada campo leva a chave da pergunta no nome, e nenhum nome colide', () => {
    const nomes = new Set<string>();
    for (const chave of CHAVES_PERGUNTA) {
      for (const parte of ['naoSei', 'numero', 'opcao', 'opcoes', 'simNao', 'texto'] as const) {
        const nome = campoDaPergunta(parte, chave);
        assert.ok(nome.endsWith(`:${chave}`), `${nome} não traz a chave da pergunta`);
        assert.equal(nomes.has(nome), false, `nome de campo repetido: ${nome}`);
        nomes.add(nome);
      }
    }
    assert.equal(nomes.size, CHAVES_PERGUNTA.length * 6);
  });

  test('nenhuma chave de pergunta contém o separador do nome de campo', () => {
    for (const chave of CHAVES_PERGUNTA) assert.equal(chave.includes(':'), false);
  });
});
