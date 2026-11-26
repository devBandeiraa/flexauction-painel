/**
 * Questionário de dimensionamento: validação e gravação (seção 4.5, tarefa 2.13).
 *
 * O que estes testes protegem:
 *   1. a validação é do servidor e cobre cada formato da seção 4.5;
 *   2. "Não sei informar" é resposta, e é exclusiva;
 *   3. o tenant vem da sessão: usuário da org B não escreve no cadastro da A;
 *   4. cadastro enviado não é alterado por este caminho;
 *   5. gravação parcial não apaga o que já estava respondido;
 *   6. a trilha guarda valor anterior e novo de cada pergunta que mudou;
 *   7. pergunta fora do catálogo não cria linha no banco.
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
import { perguntaPor, LIMITE_NUMERO } from '../../lib/dominio/questionario.ts';
import {
  ACAO_QUESTIONARIO,
  lerOpcoes,
  obrigatoriasFaltando,
  questionarioCompleto,
  respostasDoCadastro,
  resumoDaResposta,
  salvarQuestionario,
  validarQuestionario,
  validarResposta,
  type EntradaQuestionario,
} from '../../lib/cadastro/questionario.ts';

definirEscritor(() => {});

const T0 = new Date('2026-11-25T12:00:00.000Z');
const T1 = new Date('2026-11-25T13:00:00.000Z');
const T2 = new Date('2026-11-25T14:00:00.000Z');
const ORIGEM = { area: 'CENTRAL' as const, ip: '203.0.113.7', userAgent: 'Mozilla/5.0' };

function pergunta(chave: string) {
  const p = perguntaPor(chave);
  if (!p) throw new Error(`pergunta inexistente no catálogo: ${chave}`);
  return p;
}

/** Respostas completas e válidas, base dos testes de gravação. */
function entradaCompleta(extra: EntradaQuestionario = {}): EntradaQuestionario {
  return {
    funcionarios: { numero: '42' },
    usuarios_sistema: { numero: '18' },
    usuarios_simultaneos: { opcao: 'DE_11_A_50' },
    acessos_mensais: { opcao: 'DE_10_A_50_MIL' },
    picos_simultaneos: { naoSei: true },
    processos_mes: { numero: '12' },
    lotes_mes: { opcao: 'DE_101_A_500' },
    volume_arquivos: { numero: '250' },
    integracoes: { opcoes: ['ERP', 'WHATSAPP'] },
    migracao_dados: { simNao: 'SIM', texto: 'Planilhas e PDFs de 2019 em diante, cerca de 4 GB.' },
    modelo_operacao: { opcao: 'AMBOS' },
    ...extra,
  };
}

/** Cadastro aberto de verdade: conta do passo 1 e sessão de cliente. */
function cenario(sufixo = 'alfa'): {
  db: Banco;
  ctx: Contexto;
  leadId: string;
  orgId: string;
  ATOR: { tipo: 'USUARIO'; userId: string; email: string };
} {
  const db = bancoMigrado();
  return { ...abrirCadastro(db, sufixo), db };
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
    ctx: contextoDaSessao(db, sessao.sessao),
    leadId: criacao.leadId,
    orgId: criacao.organizationId,
    ATOR: { tipo: 'USUARIO' as const, userId: criacao.userId, email: `ana@${sufixo}leiloes.test` },
  };
}

describe('validação de resposta por formato', () => {
  test('número aceita separador de milhar e recusa texto', () => {
    const p = pergunta('usuarios_sistema');
    assert.equal(validarResposta(p, { numero: '1.200' }).valor?.valor_numero, 1200);
    assert.equal(validarResposta(p, { numero: ' 18 ' }).valor?.valor_numero, 18);
    assert.match(validarResposta(p, { numero: 'uns vinte' }).erros.usuarios_sistema ?? '', /números/);
    assert.ok(validarResposta(p, { numero: '-5' }).erros.usuarios_sistema);
    assert.ok(validarResposta(p, { numero: '12,5' }).erros.usuarios_sistema);
  });

  test('número grande demais é recusado como dígito a mais', () => {
    const p = pergunta('usuarios_sistema');
    const { erros, valor } = validarResposta(p, { numero: String(LIMITE_NUMERO + 1) });
    assert.equal(valor, null);
    assert.match(erros.usuarios_sistema ?? '', /dígito/);
    // No teto ainda passa: o limite é inclusivo.
    assert.equal(validarResposta(p, { numero: String(LIMITE_NUMERO) }).valor?.valor_numero, LIMITE_NUMERO);
  });

  test('número zero é resposta, não ausência de resposta', () => {
    // Leiloeira que ainda não tem acesso nenhum ao site responde 0, e isso é
    // diferente de não responder.
    const { erros, valor } = validarResposta(pergunta('acessos_mensais'), { numero: '0' });
    assert.deepEqual(erros, {});
    assert.equal(valor?.valor_numero, 0);
  });

  test('número ou faixa aceita um dos dois, e recusa os dois juntos', () => {
    const p = pergunta('funcionarios');
    assert.equal(validarResposta(p, { numero: '42' }).valor?.valor_numero, 42);
    assert.equal(validarResposta(p, { opcao: 'DE_21_A_50' }).valor?.valor_faixa, 'DE_21_A_50');
    const ambos = validarResposta(p, { numero: '42', opcao: 'DE_21_A_50' });
    assert.equal(ambos.valor, null);
    assert.match(ambos.erros.funcionarios ?? '', /não os dois/);
  });

  test('faixa de outra pergunta não passa', () => {
    const { erros, valor } = validarResposta(pergunta('funcionarios'), { opcao: 'ATE_100' });
    assert.equal(valor, null);
    assert.ok(erros.funcionarios);
  });

  test('seleção única exige opção da lista', () => {
    const p = pergunta('modelo_operacao');
    assert.equal(validarResposta(p, { opcao: 'JUDICIAL' }).valor?.valor_faixa, 'JUDICIAL');
    assert.ok(validarResposta(p, { opcao: 'ARBITRAL' }).erros.modelo_operacao);
  });

  test('seleção múltipla grava na ordem do catálogo, sem repetição', () => {
    const { erros, valor } = validarResposta(pergunta('integracoes'), {
      opcoes: ['WHATSAPP', 'ERP', 'WHATSAPP'],
    });
    assert.deepEqual(erros, {});
    // Ordem do catálogo: ERP vem antes de WhatsApp, e a pessoa clicou ao contrário.
    assert.deepEqual(lerOpcoes(valor?.valor_opcoes ?? null), ['ERP', 'WHATSAPP']);
  });

  test('seleção múltipla recusa opção inventada e lista vazia', () => {
    const p = pergunta('integracoes');
    assert.ok(validarResposta(p, { opcoes: ['ERP', 'BLOCKCHAIN'] }).erros.integracoes);
    // Lista vazia com texto preenchido é entrada preenchida sem resposta.
    assert.ok(validarResposta(p, { opcoes: [], texto: 'Protheus' }).erros.integracoes);
  });

  test('"nenhuma integração" junto com outra opção é contradição', () => {
    const { erros, valor } = validarResposta(pergunta('integracoes'), {
      opcoes: ['NENHUMA', 'ERP'],
    });
    assert.equal(valor, null);
    assert.match(erros.integracoes ?? '', /nenhuma integração/);
    // Sozinha, passa.
    assert.ok(validarResposta(pergunta('integracoes'), { opcoes: ['NENHUMA'] }).valor);
  });

  test('"outra" integração exige dizer qual', () => {
    const p = pergunta('integracoes');
    const sem = validarResposta(p, { opcoes: ['OUTRA'] });
    assert.equal(sem.valor, null);
    assert.ok(sem.erros.integracoes_texto, 'o erro precisa cair no campo de texto');
    const com = validarResposta(p, { opcoes: ['OUTRA'], texto: 'Sistema próprio em Delphi' });
    assert.deepEqual(com.erros, {});
    assert.equal(com.valor?.valor_texto, 'Sistema próprio em Delphi');
  });

  test('sim ou não aceita as duas respostas, e sim exige a descrição', () => {
    const p = pergunta('migracao_dados');
    assert.equal(validarResposta(p, { simNao: 'NAO' }).valor?.valor_booleano, 0);
    const simSemTexto = validarResposta(p, { simNao: 'SIM' });
    assert.equal(simSemTexto.valor, null);
    assert.ok(simSemTexto.erros.migracao_dados_texto);
    const completo = validarResposta(p, { simNao: 'sim', texto: 'Base MySQL de 2015 a 2026.' });
    assert.deepEqual(completo.erros, {});
    assert.equal(completo.valor?.valor_booleano, 1);
    assert.equal(completo.valor?.valor_texto, 'Base MySQL de 2015 a 2026.');
  });

  test('sim ou não recusa valor que não é sim nem não', () => {
    assert.ok(validarResposta(pergunta('migracao_dados'), { simNao: 'TALVEZ' }).erros.migracao_dados);
  });

  test('texto livre respeita o limite e normaliza espaço', () => {
    const p = pergunta('necessidades_especiais');
    const ok = validarResposta(p, { texto: '  Picos em  dezembro.\n\n\n\nRelatório mensal.  ' });
    assert.equal(ok.valor?.valor_texto, 'Picos em dezembro.\n\nRelatório mensal.');
    const limite = p.texto?.limite ?? 0;
    const longo = validarResposta(p, { texto: 'a'.repeat(limite + 1) });
    assert.equal(longo.valor, null);
    assert.match(longo.erros.necessidades_especiais ?? '', /até/);
  });

  test('pergunta em branco não é resposta nem erro', () => {
    const { erros, valor } = validarResposta(pergunta('lances_mes'), {
      numero: '',
      opcao: '',
      texto: '   ',
    });
    assert.deepEqual(erros, {});
    assert.equal(valor, null);
  });
});

describe('não sei informar', () => {
  test('vale para qualquer formato e grava só a marca', () => {
    for (const chave of ['funcionarios', 'integracoes', 'migracao_dados', 'modelo_operacao']) {
      const { erros, valor } = validarResposta(pergunta(chave), { naoSei: true });
      assert.deepEqual(erros, {}, `${chave} deveria aceitar "não sei informar"`);
      assert.deepEqual(valor, {
        nao_sei: 1,
        valor_numero: null,
        valor_faixa: null,
        valor_booleano: null,
        valor_opcoes: null,
        valor_texto: null,
      });
    }
  });

  test('não convive com valor na mesma pergunta', () => {
    // O CHECK do banco também recusaria; aqui a pessoa recebe o aviso e não
    // perde o que digitou.
    const { erros, valor } = validarResposta(pergunta('funcionarios'), {
      naoSei: true,
      numero: '42',
    });
    assert.equal(valor, null);
    assert.match(erros.funcionarios ?? '', /uma coisa só/);
  });
});

describe('validação da entrada inteira', () => {
  test('erros de perguntas diferentes vêm juntos', () => {
    const { erros, valores } = validarQuestionario({
      usuarios_sistema: { numero: 'muitos' },
      modelo_operacao: { opcao: 'ARBITRAL' },
      funcionarios: { numero: '42' },
    });
    assert.ok(erros.usuarios_sistema);
    assert.ok(erros.modelo_operacao);
    assert.equal(erros.funcionarios, undefined);
    assert.equal(valores.funcionarios?.valor_numero, 42);
  });

  test('pergunta fora do catálogo é separada, não validada', () => {
    const { erros, valores, desconhecidas } = validarQuestionario({
      faturamento_anual: { numero: '1000000' },
      funcionarios: { numero: '7' },
    });
    assert.deepEqual(erros, {});
    assert.deepEqual(Object.keys(valores), ['funcionarios']);
    assert.deepEqual(desconhecidas, ['faturamento_anual']);
  });
});

describe('gravação do questionário', () => {
  test('grava as respostas do cadastro aberto e diz o que mudou', () => {
    const { db, ctx, leadId, ATOR } = cenario();
    const r = salvarQuestionario(db, ctx, entradaCompleta(), {
      ator: ATOR,
      origem: ORIGEM,
      agora: T1,
    });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.leadId, leadId);
    assert.equal(r.perguntasAlteradas.length, 11);
    assert.equal(r.completo, true);

    const respostas = respostasDoCadastro(db, ctx, leadId);
    assert.equal(respostas.funcionarios?.valor_numero, 42);
    assert.equal(respostas.usuarios_simultaneos?.valor_faixa, 'DE_11_A_50');
    assert.equal(respostas.picos_simultaneos?.nao_sei, 1);
    assert.equal(respostas.migracao_dados?.valor_booleano, 1);
    assert.deepEqual(lerOpcoes(respostas.integracoes?.valor_opcoes ?? null), ['ERP', 'WHATSAPP']);
    assert.equal(respostas.funcionarios?.respondido_em, T1.toISOString());
  });

  test('a ordem das perguntas alteradas é a do catálogo', () => {
    const { db, ctx, ATOR } = cenario();
    const r = salvarQuestionario(
      db,
      ctx,
      { modelo_operacao: { opcao: 'JUDICIAL' }, funcionarios: { numero: '9' } },
      { ator: ATOR, origem: ORIGEM, agora: T1 },
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.deepEqual(r.perguntasAlteradas, ['funcionarios', 'modelo_operacao']);
  });

  test('gravação parcial não apaga resposta anterior', () => {
    const { db, ctx, leadId, ATOR } = cenario();
    const contexto = { ator: ATOR, origem: ORIGEM, agora: T1 };
    salvarQuestionario(db, ctx, { funcionarios: { numero: '42' } }, contexto);
    // Segundo envio traz a pergunta anterior em branco, como um formulário
    // ainda pela metade faria.
    const r = salvarQuestionario(
      db,
      ctx,
      { funcionarios: {}, usuarios_sistema: { numero: '18' } },
      contexto,
    );
    assert.equal(r.ok, true);

    const respostas = respostasDoCadastro(db, ctx, leadId);
    assert.equal(respostas.funcionarios?.valor_numero, 42);
    assert.equal(respostas.usuarios_sistema?.valor_numero, 18);
  });

  test('responder de outra forma troca a resposta e limpa a coluna antiga', () => {
    const { db, ctx, leadId, ATOR } = cenario();
    const contexto = { ator: ATOR, origem: ORIGEM, agora: T1 };
    salvarQuestionario(db, ctx, { funcionarios: { numero: '42' } }, contexto);
    salvarQuestionario(db, ctx, { funcionarios: { opcao: 'DE_21_A_50' } }, contexto);

    const resposta = respostasDoCadastro(db, ctx, leadId).funcionarios;
    assert.equal(resposta?.valor_faixa, 'DE_21_A_50');
    assert.equal(resposta?.valor_numero, null, 'o número antigo tem de sair junto');
  });

  test('uma linha por pergunta, mesmo depois de vários envios', () => {
    const { db, ctx, leadId, ATOR } = cenario();
    const contexto = { ator: ATOR, origem: ORIGEM, agora: T1 };
    salvarQuestionario(db, ctx, { funcionarios: { numero: '42' } }, contexto);
    salvarQuestionario(db, ctx, { funcionarios: { numero: '43' } }, contexto);
    salvarQuestionario(db, ctx, { funcionarios: { naoSei: true } }, contexto);

    const total = db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM lead_respostas_questionario WHERE lead_id = ?',
      [leadId],
    );
    assert.equal(total?.total, 1);
    assert.equal(respostasDoCadastro(db, ctx, leadId).funcionarios?.nao_sei, 1);
  });

  test('resposta repetida não entra na lista de alteradas', () => {
    const { db, ctx, ATOR } = cenario();
    const contexto = { ator: ATOR, origem: ORIGEM, agora: T1 };
    salvarQuestionario(db, ctx, { funcionarios: { numero: '42' } }, contexto);
    const r = salvarQuestionario(db, ctx, { funcionarios: { numero: '42' } }, contexto);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.deepEqual(r.perguntasAlteradas, []);
  });

  test('entrada inválida não grava nada', () => {
    const { db, ctx, leadId, ATOR } = cenario();
    const r = salvarQuestionario(
      db,
      ctx,
      { funcionarios: { numero: '42' }, modelo_operacao: { opcao: 'ARBITRAL' } },
      { ator: ATOR, origem: ORIGEM, agora: T1 },
    );
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'dados_invalidos');
    assert.ok(r.erros?.modelo_operacao);
    // Nem a pergunta válida do mesmo envio entra: o passo volta inteiro.
    assert.deepEqual(respostasDoCadastro(db, ctx, leadId), {});
  });

  test('pergunta fora do catálogo não cria linha e fica registrada', () => {
    const { db, ctx, leadId, orgId, ATOR } = cenario();
    const r = salvarQuestionario(
      db,
      ctx,
      { faturamento_anual: { numero: '1000000' }, funcionarios: { numero: '7' } },
      { ator: ATOR, origem: ORIGEM, agora: T1 },
    );
    assert.equal(r.ok, true);

    const perguntas = db
      .query<{ pergunta: string }>(
        'SELECT pergunta FROM lead_respostas_questionario WHERE lead_id = ?',
        [leadId],
      )
      .map((l) => l.pergunta);
    assert.deepEqual(perguntas, ['funcionarios']);

    const recusa = db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM audit_log WHERE organization_id = ? AND acao = ?',
      [orgId, ACAO_QUESTIONARIO.recusado],
    );
    assert.equal(recusa?.total, 1);
  });

  test('sem cadastro aberto, nada é gravado', () => {
    // Organização sem lead: a sessão existe, o cadastro não.
    const db = bancoMigrado();
    const agora = T0.toISOString();
    db.run(
      `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
       VALUES ('org_z', 'Zeta Leilões', '33333333000133', ?, ?)`,
      [agora, agora],
    );
    db.run(
      `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
       VALUES ('usr_z', 'CLIENTE', 'Zilda', 'zilda@zeta.test', 'h', ?, ?)`,
      [agora, agora],
    );
    db.run(
      `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
       VALUES ('mem_z', 'usr_z', 'org_z', 'rol_cli_admin', 1, ?, ?)`,
      [agora, agora],
    );
    const { sessao } = criarSessao(
      db,
      { userId: 'usr_z', escopo: 'CLIENTE', organizationId: 'org_z' },
      T0,
    );
    const ctx = contextoDaSessao(db, sessao);

    const r = salvarQuestionario(
      db,
      ctx,
      { funcionarios: { numero: '42' } },
      { ator: { tipo: 'USUARIO', userId: 'usr_z', email: 'zilda@zeta.test' }, origem: ORIGEM, agora: T1 },
    );
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'sem_cadastro');
    assert.equal(
      db.one<{ total: number }>('SELECT COUNT(*) AS total FROM lead_respostas_questionario')?.total,
      0,
    );
  });

  test('cadastro enviado não é alterado por este caminho', () => {
    const { db, ctx, leadId, orgId, ATOR } = cenario();
    const contexto = { ator: ATOR, origem: ORIGEM, agora: T1 };
    salvarQuestionario(db, ctx, { funcionarios: { numero: '42' } }, contexto);

    db.run('UPDATE leads SET status = ?, status_em = ?, enviado_em = ?, protocolo = ? WHERE id = ?', [
      'ENVIADO',
      T1.toISOString(),
      T1.toISOString(),
      'FX-2026-000001',
      leadId,
    ]);

    const r = salvarQuestionario(db, ctx, { funcionarios: { numero: '99' } }, contexto);
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.motivo, 'cadastro_enviado');
    assert.equal(respostasDoCadastro(db, ctx, leadId).funcionarios?.valor_numero, 42);

    const recusa = db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM audit_log WHERE organization_id = ? AND acao = ?',
      [orgId, ACAO_QUESTIONARIO.recusado],
    );
    assert.equal(recusa?.total, 1);
  });
});

describe('isolamento entre empresas no questionário', () => {
  test('cada sessão grava e lê só o cadastro da própria organização', () => {
    const db = bancoMigrado();
    const alfa = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    const beta = abrirCadastro(db, 'beta', '19.131.243/0001-97');

    salvarQuestionario(
      db,
      alfa.ctx,
      { funcionarios: { numero: '42' } },
      { ator: alfa.ATOR, origem: ORIGEM, agora: T1 },
    );
    salvarQuestionario(
      db,
      beta.ctx,
      { funcionarios: { numero: '7' } },
      { ator: beta.ATOR, origem: ORIGEM, agora: T1 },
    );

    assert.equal(respostasDoCadastro(db, alfa.ctx, alfa.leadId).funcionarios?.valor_numero, 42);
    assert.equal(respostasDoCadastro(db, beta.ctx, beta.leadId).funcionarios?.valor_numero, 7);

    // Mesmo com o id do lead da outra empresa em mãos, a leitura não devolve
    // nada: o filtro é da organização da sessão.
    assert.deepEqual(respostasDoCadastro(db, beta.ctx, alfa.leadId), {});
    assert.deepEqual(respostasDoCadastro(db, alfa.ctx, beta.leadId), {});
  });

  test('gravar com sessão da outra empresa não toca o cadastro alheio', () => {
    const db = bancoMigrado();
    const alfa = abrirCadastro(db, 'alfa', '11.222.333/0001-81');
    const beta = abrirCadastro(db, 'beta', '19.131.243/0001-97');

    salvarQuestionario(
      db,
      alfa.ctx,
      { funcionarios: { numero: '42' } },
      { ator: alfa.ATOR, origem: ORIGEM, agora: T1 },
    );
    // A sessão da Beta salva o que quiser: o alvo é sempre o cadastro da Beta.
    const r = salvarQuestionario(
      db,
      beta.ctx,
      { funcionarios: { numero: '999' } },
      { ator: beta.ATOR, origem: ORIGEM, agora: T1 },
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.leadId, beta.leadId);
    assert.equal(respostasDoCadastro(db, alfa.ctx, alfa.leadId).funcionarios?.valor_numero, 42);

    // Mapeado para objeto comum: a linha vem do driver sem protótipo.
    const linhas = db
      .query<{ organization_id: string; valor_numero: number }>(
        'SELECT organization_id, valor_numero FROM lead_respostas_questionario ORDER BY valor_numero',
      )
      .map((l) => ({ organization_id: l.organization_id, valor_numero: l.valor_numero }));
    assert.deepEqual(linhas, [
      { organization_id: alfa.orgId, valor_numero: 42 },
      { organization_id: beta.orgId, valor_numero: 999 },
    ]);
  });
});

describe('trilha de auditoria do questionário', () => {
  test('uma linha por pergunta que mudou, com valor anterior e novo', () => {
    const { db, ctx, orgId, ATOR } = cenario();
    // Horas distintas de propósito: o id da trilha é opaco e aleatório, então
    // é a hora que ordena os dois eventos.
    salvarQuestionario(
      db,
      ctx,
      { funcionarios: { numero: '42' } },
      { ator: ATOR, origem: ORIGEM, agora: T1 },
    );
    salvarQuestionario(
      db,
      ctx,
      { funcionarios: { opcao: 'DE_51_A_200' } },
      { ator: ATOR, origem: ORIGEM, agora: T2 },
    );

    const linhas = db.query<{
      campo: string;
      valor_anterior: string | null;
      valor_novo: string | null;
      origem_ip: string | null;
      ator_user_id: string | null;
    }>(
      `SELECT campo, valor_anterior, valor_novo, origem_ip, ator_user_id
         FROM audit_log
        WHERE organization_id = ? AND acao = ?
        ORDER BY ocorrido_em`,
      [orgId, ACAO_QUESTIONARIO.salvo],
    );
    assert.equal(linhas.length, 2);
    assert.equal(linhas[0]?.campo, 'funcionarios');
    assert.equal(linhas[0]?.valor_anterior, null);
    assert.match(linhas[0]?.valor_novo ?? '', /42/);
    assert.match(linhas[1]?.valor_anterior ?? '', /42/);
    assert.match(linhas[1]?.valor_novo ?? '', /51 a 200/);
    assert.equal(linhas[1]?.origem_ip, ORIGEM.ip);
    assert.equal(linhas[1]?.ator_user_id, ATOR.userId);
  });

  test('a primeira resposta de cada pergunta aponta para a linha que criou', () => {
    const { db, ctx, orgId, ATOR } = cenario();
    salvarQuestionario(
      db,
      ctx,
      { funcionarios: { numero: '42' }, lotes_mes: { numero: '7' } },
      { ator: ATOR, origem: ORIGEM, agora: T1 },
    );

    const linhas = db.query<{ campo: string; entidade_id: string | null }>(
      `SELECT campo, entidade_id FROM audit_log
        WHERE organization_id = ? AND acao = ? ORDER BY campo`,
      [orgId, ACAO_QUESTIONARIO.salvo],
    );
    assert.equal(linhas.length, 2);
    for (const linha of linhas) {
      assert.ok(linha.entidade_id, `${linha.campo} sem entidade_id`);
      const resposta = db.one<{ pergunta: string }>(
        'SELECT pergunta FROM lead_respostas_questionario WHERE id = ?',
        [linha.entidade_id!],
      );
      assert.equal(
        resposta?.pergunta,
        linha.campo,
        'o evento aponta para a resposta daquela pergunta, e não para outra linha',
      );
    }
  });
});

describe('estado do passo', () => {
  test('completo quando toda pergunta obrigatória tem resposta', () => {
    const { db, ctx, leadId, ATOR } = cenario();
    const contexto = { ator: ATOR, origem: ORIGEM, agora: T1 };

    salvarQuestionario(db, ctx, { funcionarios: { numero: '42' } }, contexto);
    let respostas = respostasDoCadastro(db, ctx, leadId);
    assert.equal(questionarioCompleto(respostas), false);
    assert.equal(obrigatoriasFaltando(respostas).includes('modelo_operacao'), true);

    salvarQuestionario(db, ctx, entradaCompleta(), contexto);
    respostas = respostasDoCadastro(db, ctx, leadId);
    assert.equal(questionarioCompleto(respostas), true);
    assert.deepEqual(obrigatoriasFaltando(respostas), []);
  });

  test('"não sei informar" conta como respondida', () => {
    const { db, ctx, leadId, ATOR } = cenario();
    const naoSeiEmTudo: EntradaQuestionario = {};
    for (const chave of Object.keys(entradaCompleta())) naoSeiEmTudo[chave] = { naoSei: true };
    const r = salvarQuestionario(db, ctx, naoSeiEmTudo, {
      ator: ATOR,
      origem: ORIGEM,
      agora: T1,
    });
    assert.equal(r.ok, true);
    assert.equal(questionarioCompleto(respostasDoCadastro(db, ctx, leadId)), true);
  });

  test('pergunta opcional não trava o passo', () => {
    const { db, ctx, leadId, ATOR } = cenario();
    salvarQuestionario(db, ctx, entradaCompleta(), { ator: ATOR, origem: ORIGEM, agora: T1 });
    const respostas = respostasDoCadastro(db, ctx, leadId);
    assert.equal(respostas.lances_mes, undefined);
    assert.equal(respostas.unidades, undefined);
    assert.equal(questionarioCompleto(respostas), true);
  });
});

describe('resumo da resposta', () => {
  test('diz "não sei informar" quando é o caso', () => {
    const valor = validarResposta(pergunta('funcionarios'), { naoSei: true }).valor;
    assert.ok(valor);
    assert.equal(resumoDaResposta(pergunta('funcionarios'), valor), 'Não sei informar');
  });

  test('número sai formatado, com unidade quando a pergunta tem', () => {
    const p = pergunta('volume_arquivos');
    const valor = validarResposta(p, { numero: '1250' }).valor;
    assert.ok(valor);
    assert.equal(resumoDaResposta(p, valor), '1.250 GB');
  });

  test('faixa e seleção saem com o rótulo, não com a chave', () => {
    const p = pergunta('modelo_operacao');
    const valor = validarResposta(p, { opcao: 'AMBOS' }).valor;
    assert.ok(valor);
    assert.equal(resumoDaResposta(p, valor), 'Judicial e extrajudicial');
  });

  test('seleção múltipla e texto saem juntos', () => {
    const p = pergunta('integracoes');
    const valor = validarResposta(p, { opcoes: ['ERP', 'OUTRA'], texto: 'Sistema em Delphi' }).valor;
    assert.ok(valor);
    assert.equal(resumoDaResposta(p, valor), 'ERP, Outra. Sistema em Delphi');
  });

  test('sim ou não sai legível', () => {
    const p = pergunta('migracao_dados');
    const nao = validarResposta(p, { simNao: 'NAO' }).valor;
    assert.ok(nao);
    assert.equal(resumoDaResposta(p, nao), 'Não');
  });

  test('opção que saiu do catálogo não derruba o resumo', () => {
    // Pergunta reescrita no código com a resposta antiga ainda no banco: a
    // chave crua é melhor que uma tela quebrada na ficha do cliente.
    const p = pergunta('modelo_operacao');
    const resumo = resumoDaResposta(p, {
      nao_sei: 0,
      valor_numero: null,
      valor_faixa: 'ARBITRAL',
      valor_booleano: null,
      valor_opcoes: null,
      valor_texto: null,
    });
    assert.equal(resumo, 'ARBITRAL');
  });

  test('JSON torto em valor_opcoes não derruba o resumo', () => {
    assert.deepEqual(lerOpcoes('não é json'), []);
    assert.deepEqual(lerOpcoes('{"a":1}'), []);
    assert.deepEqual(lerOpcoes('["ERP", 7, null]'), ['ERP']);
    assert.deepEqual(lerOpcoes(null), []);
  });
});
