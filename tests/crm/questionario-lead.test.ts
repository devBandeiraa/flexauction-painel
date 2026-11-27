/**
 * As respostas do questionário na ficha do Painel (tarefa 3.20, seção 6.2,
 * item 2).
 *
 * O que estes testes cobram, por ordem de custo se estiver errado:
 *
 *  1. **isolamento.** A leitura atravessa organizações de propósito, e a
 *     guarda é o que a separa do vazamento: sessão de Central é recusada
 *     mesmo pedindo o lead da própria empresa, e papel da Flex sem `lead.ler`
 *     também. Mais: o par (lead, organização) cruzado não devolve resposta
 *     nenhuma, que é o que o `organization_id` no `WHERE` garante — foi
 *     exatamente a guarda que faltava nas três leituras de D-250 e D-252;
 *  2. **"não sei informar" não é falta de resposta.** A seção 4.5 a trata como
 *     resposta, com coluna própria. Ela aparece na lista, marcada, e **não**
 *     entra em `faltandoObrigatorias`;
 *  3. **o texto é o mesmo da revisão.** `resumoDaResposta` é a única fonte, e
 *     o teste confere formato por formato: número com unidade, faixa pelo
 *     rótulo, seleção múltipla com o texto complementar, sim/não;
 *  4. **falta é nomeada, não desenhada como valor vazio.** Pergunta sem linha
 *     nenhuma não vira linha com travessão: vira item de `faltandoObrigatorias`
 *     com o rótulo, e as opcionais não entram nessa conta;
 *  5. **a ordem é a do catálogo.** A equipe lê na sequência em que a empresa
 *     respondeu, e não na que o banco devolveu.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0 } from '../ajuda/cenario.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { PermissaoNegadaError, EscopoIncorretoError } from '../../lib/auth/rbac.ts';
import { visaoDoQuestionario } from '../../lib/crm/questionario-lead.ts';
import { PERGUNTAS, PERGUNTAS_OBRIGATORIAS } from '../../lib/dominio/questionario.ts';

const AGORA = T0.toISOString();

function inserirLead(db: Banco, id: string, org: string): void {
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em,
        razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'EM_ANALISE', ?, ?, ?, '11222333000181', ?, ?)`,
    [id, org, `FX-${id}`, AGORA, AGORA, `Empresa ${id} Leilões Ltda`, AGORA, AGORA],
  );
}

type Valor = {
  nao_sei?: 0 | 1;
  valor_numero?: number | null;
  valor_faixa?: string | null;
  valor_booleano?: 0 | 1 | null;
  valor_opcoes?: string | null;
  valor_texto?: string | null;
};

let contador = 0;

/** Uma resposta crua, como o passo do questionário a grava. */
function responder(
  db: Banco,
  lead: string,
  org: string,
  pergunta: string,
  valor: Valor,
  quando = AGORA,
): void {
  contador += 1;
  db.run(
    `INSERT INTO lead_respostas_questionario
       (id, organization_id, lead_id, pergunta, nao_sei, valor_numero, valor_faixa,
        valor_booleano, valor_opcoes, valor_texto, respondido_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      `rq_${contador}`,
      org,
      lead,
      pergunta,
      valor.nao_sei ?? 0,
      valor.valor_numero ?? null,
      valor.valor_faixa ?? null,
      valor.valor_booleano ?? null,
      valor.valor_opcoes ?? null,
      valor.valor_texto ?? null,
      AGORA,
      quando,
    ],
  );
}

/** A resposta de uma pergunta, pela chave, na visão montada. */
function resposta(visao: ReturnType<typeof visaoDoQuestionario>, chave: string) {
  return visao.respostas.find((r) => r.chave === chave) ?? null;
}

// ---------------------------------------------------------------------------
// 1. Isolamento
// ---------------------------------------------------------------------------

describe('guarda da leitura do questionário', () => {
  test('a equipe da Flex com lead.ler lê o questionário de qualquer empresa', () => {
    const { db, ctxFlex, orgA, orgB } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    inserirLead(db, 'lead_b', orgB);
    responder(db, 'lead_a', orgA, 'usuarios_sistema', { valor_numero: 12 });
    responder(db, 'lead_b', orgB, 'usuarios_sistema', { valor_numero: 90 });

    assert.equal(resposta(visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA), 'usuarios_sistema')?.resumo, '12');
    assert.equal(resposta(visaoDoQuestionario(db, ctxFlex, 'lead_b', orgB), 'usuarios_sistema')?.resumo, '90');
  });

  test('sessão de cliente é recusada, inclusive para o lead da própria empresa', () => {
    const { db, ctxClienteA, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    responder(db, 'lead_a', orgA, 'usuarios_sistema', { valor_numero: 12 });

    assert.throws(
      () => visaoDoQuestionario(db, ctxClienteA, 'lead_a', orgA),
      EscopoIncorretoError,
    );
  });

  test('papel da Flex sem lead.ler é recusado', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    // Suporte não tem `lead.ler` (seção 6.6, semeado em 001_base.sql).
    const ctxSuporte = ctxComPapel(db, 'SUPORTE');

    assert.throws(() => visaoDoQuestionario(db, ctxSuporte, 'lead_a', orgA), PermissaoNegadaError);
  });

  test('id inventado recebe a mesma recusa de escopo que o id real', () => {
    const { db, ctxClienteB, orgB } = cenarioDuasEmpresas();
    assert.throws(
      () => visaoDoQuestionario(db, ctxClienteB, 'lead_inexistente', orgB),
      EscopoIncorretoError,
    );
  });

  test('par (lead, organização) cruzado não devolve resposta nenhuma', () => {
    const { db, ctxFlex, orgA, orgB } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    responder(db, 'lead_a', orgA, 'usuarios_sistema', { valor_numero: 12 });

    // O lead é da Alfa; pedindo com a organização da Beta a leitura sai vazia.
    // Sem `organization_id` no `WHERE` este caso passaria devolvendo o dado da
    // Alfa — é a mesma classe de defeito de D-250 e D-252.
    const cruzada = visaoDoQuestionario(db, ctxFlex, 'lead_a', orgB);
    assert.deepEqual(cruzada.respostas, []);
    assert.equal(cruzada.ultimaAlteracaoEm, null);
    // E a leitura segue dizendo o que falta, porque falta tudo.
    assert.equal(cruzada.faltandoObrigatorias.length, PERGUNTAS_OBRIGATORIAS.length);
  });

  test('id ou organização em branco levanta, em vez de devolver lista vazia', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    responder(db, 'lead_a', orgA, 'usuarios_sistema', { valor_numero: 12 });

    // Lista vazia faria a tela afirmar "a empresa não respondeu nada" para um
    // erro de chamada. Mentira plausível é pior que erro visível (achado 4 da
    // revisão da 3.20).
    assert.throws(() => visaoDoQuestionario(db, ctxFlex, '', orgA), TypeError);
    assert.throws(() => visaoDoQuestionario(db, ctxFlex, 'lead_a', ''), TypeError);
    assert.throws(
      () => visaoDoQuestionario(db, ctxFlex, 'lead_a', undefined as unknown as string),
      TypeError,
    );
  });
});

// ---------------------------------------------------------------------------
// 2. "Não sei informar" é resposta
// ---------------------------------------------------------------------------

describe('não sei informar', () => {
  test('aparece na lista, marcada, e não conta como pergunta em aberto', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    responder(db, 'lead_a', orgA, 'picos_simultaneos', { nao_sei: 1 });

    const visao = visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA);
    const item = resposta(visao, 'picos_simultaneos');
    assert.equal(item?.naoSei, true);
    assert.equal(item?.resumo, 'Não sei informar');
    assert.equal(
      visao.faltandoObrigatorias.includes('Picos de acessos simultâneos'),
      false,
      '"não sei informar" foi contada como falta de resposta',
    );
  });

  test('resposta com valor não é marcada como não sei', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    responder(db, 'lead_a', orgA, 'usuarios_sistema', { valor_numero: 12 });

    assert.equal(resposta(visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA), 'usuarios_sistema')?.naoSei, false);
  });
});

// ---------------------------------------------------------------------------
// 3. O texto de cada formato
// ---------------------------------------------------------------------------

describe('texto da resposta, formato por formato', () => {
  test('número com unidade, faixa pelo rótulo, múltipla com complemento e sim/não', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);

    // NUMERO_OU_FAIXA com unidade: o número sai formatado em pt-BR e com a
    // unidade do catálogo.
    responder(db, 'lead_a', orgA, 'volume_arquivos', { valor_numero: 1500 });
    // NUMERO_OU_FAIXA por faixa: sai o **rótulo** da opção, não a chave.
    responder(db, 'lead_a', orgA, 'processos_mes', { valor_faixa: 'DE_21_A_50' });
    // SELECAO_MULTIPLA com "Outra": rótulos na ordem gravada, mais o texto.
    responder(db, 'lead_a', orgA, 'integracoes', {
      valor_opcoes: JSON.stringify(['ERP', 'OUTRA']),
      valor_texto: 'Sistema próprio em Delphi',
    });
    // SIM_NAO com texto exigido.
    responder(db, 'lead_a', orgA, 'migracao_dados', {
      valor_booleano: 1,
      valor_texto: '40 GB de editais em PDF',
    });
    // SELECAO simples.
    responder(db, 'lead_a', orgA, 'modelo_operacao', { valor_faixa: 'AMBOS' });

    const visao = visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA);
    assert.equal(resposta(visao, 'volume_arquivos')?.resumo, '1.500 GB');
    assert.equal(resposta(visao, 'processos_mes')?.resumo, '21 a 50');
    assert.equal(resposta(visao, 'integracoes')?.resumo, 'ERP, Outra. Sistema próprio em Delphi');
    assert.equal(resposta(visao, 'migracao_dados')?.resumo, 'Sim. 40 GB de editais em PDF');
    assert.equal(resposta(visao, 'modelo_operacao')?.resumo, 'Judicial e extrajudicial');
  });

  test('texto livre longo sai inteiro, com as quebras de linha que a empresa escreveu', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    const texto = `Primeira linha.\n\nSegunda linha, ${'muito longa '.repeat(60)}fim.`;
    responder(db, 'lead_a', orgA, 'necessidades_especiais', { valor_texto: texto });

    assert.equal(resposta(visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA), 'necessidades_especiais')?.resumo, texto);
  });

  test('rótulo da pergunta vem do catálogo, não da chave gravada', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    responder(db, 'lead_a', orgA, 'usuarios_simultaneos', { valor_faixa: 'ATE_10' });

    assert.equal(
      resposta(visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA), 'usuarios_simultaneos')?.rotulo,
      'Usuários simultâneos',
    );
  });

  test('resposta de pergunta fora do catálogo continua visível, marcada', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    responder(db, 'lead_a', orgA, 'pergunta_aposentada', { valor_texto: 'resposta antiga' });

    const item = resposta(visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA), 'pergunta_aposentada');
    assert.equal(item?.foraDoCatalogo, true);
    assert.equal(item?.rotulo, 'pergunta_aposentada');
    assert.equal(item?.resumo, 'resposta antiga');
  });

  test('resposta fora do catálogo não infla o "X de 14"', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    for (const chave of PERGUNTAS.map((p) => p.chave)) {
      responder(db, 'lead_a', orgA, chave, { nao_sei: 1 });
    }
    responder(db, 'lead_a', orgA, 'pergunta_aposentada', { valor_texto: 'antiga' });
    responder(db, 'lead_a', orgA, 'outra_aposentada', { valor_texto: 'antiga' });

    const visao = visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA);
    // 16 linhas na lista, mas o numerador do catálogo continua 14: com
    // `respostas.length` a tela dizia "16 de 14" (achado 1 da revisão).
    assert.equal(visao.respostas.length, PERGUNTAS.length + 2);
    assert.equal(visao.respondidasDoCatalogo, PERGUNTAS.length);
    assert.equal(visao.totalDePerguntas, PERGUNTAS.length);
  });

  test('só respostas aposentadas: o catálogo conta zero, não duas', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    responder(db, 'lead_a', orgA, 'pergunta_aposentada', { valor_texto: 'antiga' });
    responder(db, 'lead_a', orgA, 'outra_aposentada', { valor_texto: 'antiga' });

    const visao = visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA);
    assert.equal(visao.respondidasDoCatalogo, 0);
    assert.equal(visao.faltandoObrigatorias.length, PERGUNTAS_OBRIGATORIAS.length);
    assert.equal(visao.completo, false);
  });

  test('linha sem valor legível conta como não respondida, não como "Sem resposta"', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    // `valor_opcoes = '[]'` satisfaz o CHECK da migração 006 sem dizer nada.
    // `validarResposta` não deixa passar uma dessas, então isto é defesa em
    // profundidade (achado 3 da revisão da 3.20).
    responder(db, 'lead_a', orgA, 'integracoes', { valor_opcoes: '[]' });

    const visao = visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA);
    assert.equal(resposta(visao, 'integracoes'), null);
    assert.equal(visao.respondidasDoCatalogo, 0);
    assert.equal(visao.faltandoObrigatorias.includes('Integrações desejadas'), true);
  });

  test('a pergunta fora do catálogo vem depois das do catálogo', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    responder(db, 'lead_a', orgA, 'pergunta_aposentada', { valor_texto: 'resposta antiga' });
    responder(db, 'lead_a', orgA, 'modelo_operacao', { valor_faixa: 'JUDICIAL' });

    const visao = visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA);
    assert.deepEqual(
      visao.respostas.map((r) => r.chave),
      ['modelo_operacao', 'pergunta_aposentada'],
    );
  });
});

// ---------------------------------------------------------------------------
// 4. O que falta
// ---------------------------------------------------------------------------

describe('perguntas em aberto', () => {
  test('sem resposta nenhuma, falta toda obrigatória e nada mais', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);

    const visao = visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA);
    assert.deepEqual(visao.respostas, []);
    assert.equal(visao.completo, false);
    assert.equal(visao.totalDePerguntas, PERGUNTAS.length);
    assert.deepEqual(
      visao.faltandoObrigatorias,
      PERGUNTAS.filter((p) => p.obrigatoria).map((p) => p.rotulo),
    );
  });

  test('pergunta opcional sem resposta não entra no que falta', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    // Todas as obrigatórias respondidas; "lances por mês" e "unidades" são
    // opcionais (seção 4.5: "se disponível", "se aplicável") e ficam de fora.
    for (const chave of PERGUNTAS_OBRIGATORIAS) {
      responder(db, 'lead_a', orgA, chave, { nao_sei: 1 });
    }

    const visao = visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA);
    assert.deepEqual(visao.faltandoObrigatorias, []);
    assert.equal(visao.completo, true);
    assert.equal(visao.respostas.length, PERGUNTAS_OBRIGATORIAS.length);
  });

  test('o que falta vem em rótulo, na ordem do catálogo', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    // Responde tudo menos "funcionários" (a 1ª obrigatória) e "lotes por mês".
    for (const chave of PERGUNTAS_OBRIGATORIAS) {
      if (chave === 'funcionarios' || chave === 'lotes_mes') continue;
      responder(db, 'lead_a', orgA, chave, { nao_sei: 1 });
    }

    const visao = visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA);
    assert.deepEqual(visao.faltandoObrigatorias, [
      'Funcionários e colaboradores',
      'Lotes por mês',
    ]);
    assert.equal(visao.completo, false);
  });
});

// ---------------------------------------------------------------------------
// 5. Ordem e última alteração
// ---------------------------------------------------------------------------

describe('ordem e data', () => {
  test('a ordem é a do catálogo, não a da gravação', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    // Gravadas de trás para frente, de propósito.
    responder(db, 'lead_a', orgA, 'modelo_operacao', { valor_faixa: 'JUDICIAL' });
    responder(db, 'lead_a', orgA, 'processos_mes', { valor_faixa: 'ATE_5' });
    responder(db, 'lead_a', orgA, 'funcionarios', { valor_faixa: 'ATE_5' });

    const visao = visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA);
    assert.deepEqual(
      visao.respostas.map((r) => r.chave),
      ['funcionarios', 'processos_mes', 'modelo_operacao'],
    );
  });

  test('resposta corrigida é marcada; resposta intacta não', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    const depois = new Date(T0.getTime() + 86_400_000).toISOString();
    responder(db, 'lead_a', orgA, 'funcionarios', { valor_faixa: 'ATE_5' }, depois);
    responder(db, 'lead_a', orgA, 'modelo_operacao', { valor_faixa: 'JUDICIAL' });

    const visao = visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA);
    const corrigida = resposta(visao, 'funcionarios');
    assert.equal(corrigida?.corrigida, true);
    assert.equal(corrigida?.respondidoEm, AGORA);
    assert.equal(corrigida?.atualizadoEm, depois);
    assert.equal(resposta(visao, 'modelo_operacao')?.corrigida, false);
  });

  test('a última alteração é a maior das respostas, não a primeira lida', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    const depois = new Date(T0.getTime() + 86_400_000).toISOString();
    responder(db, 'lead_a', orgA, 'modelo_operacao', { valor_faixa: 'JUDICIAL' }, depois);
    responder(db, 'lead_a', orgA, 'funcionarios', { valor_faixa: 'ATE_5' });

    assert.equal(visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA).ultimaAlteracaoEm, depois);
  });

  test('tudo sai em objeto plano, que é o que o React aceita na fronteira servidor/cliente', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    responder(db, 'lead_a', orgA, 'funcionarios', { valor_faixa: 'ATE_5' });

    const visao = visaoDoQuestionario(db, ctxFlex, 'lead_a', orgA);
    for (const item of visao.respostas) {
      assert.equal(
        Object.getPrototypeOf(item),
        Object.prototype,
        'linha do driver saiu sem ser copiada para objeto novo',
      );
    }
  });
});
