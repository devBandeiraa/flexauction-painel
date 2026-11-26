/**
 * Leitura da ficha do interessado no Painel (tarefa 3.3b, seção 6.2, item 2).
 *
 * O que estes testes cobram, por ordem de custo se estiver errado:
 *
 *  1. **isolamento.** A ficha atravessa organizações de propósito, então o
 *     porteiro é a única coisa entre ela e o vazamento: sessão de cliente é
 *     recusada mesmo pedindo o lead da própria empresa, e papel da Flex sem
 *     `lead.ler` também;
 *  2. **CPF.** Em nenhum campo da ficha aparece o número inteiro do
 *     representante. A migração `006` afirma essa restrição, e enquanto a
 *     permissão de dado sensível não estiver aplicada (tarefa 3.9) o jeito de
 *     não mentir é a ficha não devolver o valor;
 *  3. **a organização sai do lead.** `organizacaoDoLead` é o que as ações de
 *     escrita usam para saber de quem é o cadastro. Se ela devolvesse algo que
 *     não fosse a dona, o resto da defesa não valeria nada;
 *  4. **id que não existe não conta história.** Inexistente, excluído e lixo
 *     recebem a mesma resposta;
 *  5. **tudo sai em objeto plano.** `node:sqlite` devolve linha com protótipo
 *     `null`, e o React recusa esse objeto ao passá-lo de componente de
 *     servidor para componente de cliente. A ficha alimenta os três controles,
 *     que são de cliente. Este caso entrou **depois** de o defeito aparecer no
 *     navegador, com 16 erros de console que a suíte inteira não pegou.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0 } from '../ajuda/cenario.ts';
import type { Banco } from '../../lib/db/driver.ts';
import { PermissaoNegadaError, EscopoIncorretoError } from '../../lib/auth/rbac.ts';
import { ATOR_SISTEMA, ORIGEM_SISTEMA } from '../../lib/auditoria.ts';
import {
  enderecoEmLinha,
  fichaDoInteressado,
  organizacaoDoLead,
  portaDeEntradaRotulo,
  situacaoCadastralRotulo,
  tipoContatoRotulo,
} from '../../lib/crm/ficha-interessado.ts';
import { responsaveisPossiveis } from '../../lib/crm/interessados.ts';
import { atribuirResponsavel, registrarOrigem } from '../../lib/crm/gestao-lead.ts';

const AGORA = T0.toISOString();
const CTX_TRILHA = { ator: ATOR_SISTEMA, origem: ORIGEM_SISTEMA, agora: T0 };
const CPF = '52998224725';

/**
 * Lead do cenário.
 *
 * `representante_user_id` entra sempre, porque o cadastro público grava essa
 * coluna em **todo** lead que ele cria (`lib/cadastro/conta-representante.ts`).
 * Sem ela, a massa exercitava um caminho que não existe na prática — e foi
 * assim que `representanteConta` escapou da cópia para objeto plano e só
 * apareceu na revisão.
 */
function inserirLead(db: Banco, id: string, org: string): string {
  // Usuário cliente dono do cadastro. `cenarioDuasEmpresas` já cria `usr_a`
  // (Alfa) e `usr_b` (Beta); o lead aponta para o da sua organização.
  const representante = org === 'org_b' ? 'usr_b' : 'usr_a';
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em,
        representante_user_id,
        razao_social, nome_fantasia, cnpj, inscricao_estadual,
        cep, logradouro, numero, complemento, bairro, cidade, uf,
        site, email_geral, telefone_geral,
        representante_nome, representante_cpf, representante_cargo,
        criado_em, atualizado_em)
     VALUES (?, ?, ?, 'EM_ANALISE', ?, ?, ?, ?, ?, ?, ?,
             '80010000', 'Rua das Flores', '120', 'Sala 4', 'Centro', 'Curitiba', 'PR',
             'https://exemplo.test', 'contato@exemplo.test', '41999998888',
             'Marina Duarte', ?, 'Sócia-administradora', ?, ?)`,
    [
      id,
      org,
      `FX-${id}`,
      AGORA,
      AGORA,
      representante,
      `Empresa ${id} Leilões Ltda`,
      `Fantasia ${id}`,
      '11222333000181',
      '1234567890',
      CPF,
      AGORA,
      AGORA,
    ],
  );
  return id;
}

function comercialDaFlex(db: Banco, sufixo: string): string {
  const userId = `usr_com_${sufixo}`;
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'FLEX', ?, ?, 'h', ?, ?)`,
    [userId, `Comercial ${sufixo}`, `com.${sufixo}@flex.test`, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES (?, ?, NULL, 'rol_comercial', 1, ?, ?)`,
    [`mem_com_${sufixo}`, userId, AGORA, AGORA],
  );
  return userId;
}

// ---------------------------------------------------------------------------
// 1. Isolamento: quem pode abrir a ficha
// ---------------------------------------------------------------------------

describe('porteiro da ficha', () => {
  test('a equipe da Flex com lead.ler abre a ficha de qualquer empresa', () => {
    const { db, ctxFlex, orgA, orgB } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    inserirLead(db, 'lead_b', orgB);

    assert.equal(fichaDoInteressado(db, ctxFlex, 'lead_a')?.organizationId, orgA);
    assert.equal(fichaDoInteressado(db, ctxFlex, 'lead_b')?.organizationId, orgB);
  });

  test('sessão de cliente é recusada, inclusive para o lead da própria empresa', () => {
    const { db, ctxClienteA, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);

    assert.throws(() => fichaDoInteressado(db, ctxClienteA, 'lead_a'), EscopoIncorretoError);
    assert.throws(() => organizacaoDoLead(db, ctxClienteA, 'lead_a'), EscopoIncorretoError);
  });

  test('papel da Flex sem lead.ler é recusado', () => {
    const { db, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    // Suporte não tem `lead.ler` (seção 6.6, semeado em 001_base.sql).
    const ctxSuporte = ctxComPapel(db, 'SUPORTE');

    assert.throws(() => fichaDoInteressado(db, ctxSuporte, 'lead_a'), PermissaoNegadaError);
  });

  test('o porteiro corre antes de a consulta ser montada: id inventado também é recusado', () => {
    const { db, ctxClienteB } = cenarioDuasEmpresas();
    assert.throws(() => fichaDoInteressado(db, ctxClienteB, 'lead_inexistente'), EscopoIncorretoError);
  });
});

// ---------------------------------------------------------------------------
// 2. O CPF do representante
// ---------------------------------------------------------------------------

describe('CPF do representante', () => {
  test('sai mascarado', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);

    const ficha = fichaDoInteressado(db, ctxFlex, 'lead_a');
    assert.equal(ficha?.representanteCpfMascarado, '***.982.247-**');
  });

  test('o número inteiro não aparece em nenhum campo da ficha', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);

    const ficha = fichaDoInteressado(db, ctxFlex, 'lead_a');
    // Serializar a ficha inteira e procurar o CPF é o que pega o campo novo
    // que alguém acrescente sem pensar nisso.
    const serializada = JSON.stringify(ficha);
    assert.equal(serializada.includes(CPF), false, 'o CPF cheio vazou na ficha');
    assert.equal(serializada.includes('529.982.247-25'), false, 'o CPF formatado vazou na ficha');
  });

  test('lead sem CPF devolve nulo, e não máscara de número vazio', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    db.run('UPDATE leads SET representante_cpf = NULL WHERE id = ?', ['lead_a']);

    assert.equal(fichaDoInteressado(db, ctxFlex, 'lead_a')?.representanteCpfMascarado, null);
  });
});

// ---------------------------------------------------------------------------
// 3. A organização vem do lead
// ---------------------------------------------------------------------------

describe('organizacaoDoLead', () => {
  test('devolve a organização dona do cadastro', () => {
    const { db, ctxFlex, orgB } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_b', orgB);

    assert.deepEqual(organizacaoDoLead(db, ctxFlex, 'lead_b'), {
      id: 'lead_b',
      organizationId: orgB,
    });
  });

  test('id inexistente, vazio ou excluído devolve nada', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    db.run('UPDATE leads SET excluido_em = ? WHERE id = ?', [AGORA, 'lead_a']);

    assert.equal(organizacaoDoLead(db, ctxFlex, 'lead_a'), null);
    assert.equal(organizacaoDoLead(db, ctxFlex, 'nao_existe'), null);
    assert.equal(organizacaoDoLead(db, ctxFlex, ''), null);
    // Valor que não é texto não chega ao driver como parâmetro de tipo estranho.
    assert.equal(organizacaoDoLead(db, ctxFlex, 42 as unknown as string), null);
  });
});

// ---------------------------------------------------------------------------
// 4. O que a ficha devolve
// ---------------------------------------------------------------------------

describe('conteúdo da ficha', () => {
  test('identidade, endereço e contato da empresa', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);

    const ficha = fichaDoInteressado(db, ctxFlex, 'lead_a');
    assert.ok(ficha);
    assert.equal(ficha.razaoSocial, 'Empresa lead_a Leilões Ltda');
    assert.equal(ficha.nomeFantasia, 'Fantasia lead_a');
    assert.equal(ficha.cnpj, '11222333000181');
    assert.equal(ficha.protocolo, 'FX-lead_a');
    assert.equal(ficha.status, 'EM_ANALISE');
    assert.equal(ficha.situacaoCadastral, 'NAO_CONSULTADA');
    assert.equal(ficha.portaDeEntrada, 'CADASTRO_PUBLICO');
    assert.equal(
      enderecoEmLinha(ficha),
      'Rua das Flores, 120 — Sala 4 · Centro · Curitiba/PR',
    );
  });

  test('sem perda registrada, o motivo é nulo e não um objeto vazio', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);

    assert.equal(fichaDoInteressado(db, ctxFlex, 'lead_a')?.motivoPerda, null);
  });

  test('lead perdido traz o motivo, o detalhe e se ele ainda está em uso', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    db.run(
      `UPDATE leads
          SET status = 'PERDIDO', motivo_perda_id = 'mpd_concorrente',
              motivo_perda_detalhe = 'Fechou com a plataforma do grupo.'
        WHERE id = ?`,
      ['lead_a'],
    );

    const ficha = fichaDoInteressado(db, ctxFlex, 'lead_a');
    assert.deepEqual(ficha?.motivoPerda, {
      id: 'mpd_concorrente',
      nome: 'Escolheu outro fornecedor',
      detalhe: 'Fechou com a plataforma do grupo.',
      ativo: true,
    });
  });

  test('motivo desativado continua legível, marcado como fora do catálogo', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    db.run(
      "UPDATE leads SET status = 'PERDIDO', motivo_perda_id = 'mpd_preco' WHERE id = ?",
      ['lead_a'],
    );
    // Motivo tirado de uso: o lead perdido precisa continuar sabendo por quê,
    // e a tela precisa saber que ele não pode ser reescolhido.
    db.run("UPDATE motivos_perda SET ativo = 0 WHERE id = 'mpd_preco'");

    const motivo = fichaDoInteressado(db, ctxFlex, 'lead_a')?.motivoPerda;
    assert.equal(motivo?.id, 'mpd_preco');
    assert.equal(motivo?.ativo, false);
  });

  test('cadastro excluído não abre', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    db.run('UPDATE leads SET excluido_em = ? WHERE id = ?', [AGORA, 'lead_a']);

    assert.equal(fichaDoInteressado(db, ctxFlex, 'lead_a'), null);
  });

  test('status desconhecido no banco levanta, em vez de virar outro status', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    // O CHECK da migração impede o valor inválido; o teste exercita a guarda
    // do código, que é a que sobra se um dia a migração afrouxar.
    db.run('PRAGMA ignore_check_constraints = ON');
    db.run("UPDATE leads SET status = 'INVENTADO' WHERE id = ?", ['lead_a']);
    db.run('PRAGMA ignore_check_constraints = OFF');

    assert.throws(() => fichaDoInteressado(db, ctxFlex, 'lead_a'), /Status de lead desconhecido/);
  });

  test('contatos por função vêm na ordem em que a equipe lê', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    db.run(
      `INSERT INTO lead_contatos (id, organization_id, lead_id, tipo, nome, email, criado_em, atualizado_em) VALUES
         ('ct_t', ?, 'lead_a', 'TECNICO',   'Tina Técnica', 't@exemplo.test', ?, ?),
         ('ct_f', ?, 'lead_a', 'FINANCEIRO','Fábio Fin',    'f@exemplo.test', ?, ?)`,
      [orgA, AGORA, AGORA, orgA, AGORA, AGORA],
    );

    const ficha = fichaDoInteressado(db, ctxFlex, 'lead_a');
    assert.deepEqual(
      ficha?.contatos.map((c) => c.tipo),
      ['FINANCEIRO', 'TECNICO'],
    );
    assert.equal(tipoContatoRotulo('FINANCEIRO'), 'Financeiro');
  });

  test('responsável atual e histórico vêm juntos, do mais recente para o mais antigo', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    const rita = comercialDaFlex(db, 'rita');
    const paulo = comercialDaFlex(db, 'paulo');

    const entrada = { leadId: 'lead_a', organizacao: orgA };
    assert.equal(
      atribuirResponsavel(db, ctxFlex, { ...entrada, responsavelUserId: rita }, CTX_TRILHA).ok,
      true,
    );
    assert.equal(
      atribuirResponsavel(
        db,
        ctxFlex,
        { ...entrada, responsavelUserId: paulo, motivo: 'Rita saiu de férias.' },
        { ...CTX_TRILHA, agora: new Date(T0.getTime() + 60_000) },
      ).ok,
      true,
    );

    const ficha = fichaDoInteressado(db, ctxFlex, 'lead_a');
    assert.equal(ficha?.responsavel?.responsavelUserId, paulo);
    assert.deepEqual(
      ficha?.historicoResponsaveis.map((l) => [l.responsavelUserId, l.encerradaEm === null]),
      [
        [paulo, true],
        [rita, false],
      ],
    );
  });

  test('origem registrada aparece na ficha; sem registro, vem nula', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);

    assert.equal(fichaDoInteressado(db, ctxFlex, 'lead_a')?.origem, null);

    assert.equal(
      registrarOrigem(
        db,
        ctxFlex,
        {
          leadId: 'lead_a',
          organizacao: orgA,
          canal: 'INDICACAO',
          campanha: 'Parceria 2026',
          indicadoPor: 'Leiloeira Souza',
          utm: { source: 'parceiro' },
        },
        CTX_TRILHA,
      ).ok,
      true,
    );

    const origem = fichaDoInteressado(db, ctxFlex, 'lead_a')?.origem;
    assert.equal(origem?.canal, 'INDICACAO');
    assert.equal(origem?.campanha, 'Parceria 2026');
    assert.equal(origem?.indicadoPor, 'Leiloeira Souza');
    assert.equal(origem?.utmSource, 'parceiro');
    assert.equal(origem?.utmMedium, null);
  });

  test('os agregados contam só o que é deste cadastro', () => {
    const { db, ctxFlex, orgA, orgB } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    inserirLead(db, 'lead_b', orgB);

    db.run(
      `INSERT INTO lead_pendencias
         (id, organization_id, lead_id, tipo, descricao, status, resolvida_em, criado_em, atualizado_em) VALUES
         ('pd_1', ?, 'lead_a', 'DADO', 'Falta a inscrição municipal.', 'ABERTA',    NULL, ?, ?),
         ('pd_2', ?, 'lead_a', 'DADO', 'Confirme o telefone.',         'RESOLVIDA', ?,    ?, ?),
         ('pd_3', ?, 'lead_b', 'DADO', 'Pendência da outra empresa.',  'ABERTA',    NULL, ?, ?)`,
      [orgA, AGORA, AGORA, orgA, AGORA, AGORA, AGORA, orgB, AGORA, AGORA],
    );
    db.run(
      `INSERT INTO lead_respostas_questionario
         (id, organization_id, lead_id, pergunta, valor_numero, respondido_em, atualizado_em)
       VALUES ('rq_1', ?, 'lead_a', 'leiloes_por_mes', 30, ?, ?)`,
      [orgA, AGORA, AGORA],
    );

    const ficha = fichaDoInteressado(db, ctxFlex, 'lead_a');
    assert.equal(ficha?.pendenciasAbertas, 1);
    assert.equal(ficha?.pendenciasTotal, 2);
    assert.equal(ficha?.respostasQuestionario, 1);
    assert.equal(ficha?.documentos, 0);
  });
});

// ---------------------------------------------------------------------------
// 5. A ficha atravessa a fronteira servidor/cliente
// ---------------------------------------------------------------------------

/**
 * Percorre o valor e junta o caminho de todo objeto com protótipo que não seja
 * `Object.prototype`.
 *
 * É esse o critério do React: objeto plano e os poucos embutidos que ele sabe
 * serializar. Linha de `node:sqlite` tem protótipo `null`, passa em
 * `typeof === 'object'`, serializa bem em JSON — e quebra na fronteira.
 */
function naoPlanos(valor: unknown, caminho = 'ficha', achados: string[] = []): string[] {
  if (valor === null || typeof valor !== 'object') return achados;
  if (Array.isArray(valor)) {
    valor.forEach((item, i) => naoPlanos(item, `${caminho}[${i}]`, achados));
    return achados;
  }
  const proto = Object.getPrototypeOf(valor);
  if (proto !== Object.prototype) {
    achados.push(`${caminho} (protótipo ${proto === null ? 'null' : String(proto?.constructor?.name)})`);
    return achados;
  }
  for (const [chave, item] of Object.entries(valor)) {
    naoPlanos(item, `${caminho}.${chave}`, achados);
  }
  return achados;
}

describe('a ficha sai em objeto plano', () => {
  test('nenhum campo é linha crua do driver, nem no caminho mais cheio', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    const rita = comercialDaFlex(db, 'rita');

    db.run(
      `INSERT INTO lead_contatos (id, organization_id, lead_id, tipo, nome, criado_em, atualizado_em)
       VALUES ('ct_x', ?, 'lead_a', 'FINANCEIRO', 'Fábio Fin', ?, ?)`,
      [orgA, AGORA, AGORA],
    );
    atribuirResponsavel(
      db,
      ctxFlex,
      { leadId: 'lead_a', organizacao: orgA, responsavelUserId: rita },
      CTX_TRILHA,
    );
    registrarOrigem(
      db,
      ctxFlex,
      { leadId: 'lead_a', organizacao: orgA, canal: 'EVENTO', campanha: 'Expo' },
      CTX_TRILHA,
    );

    const ficha = fichaDoInteressado(db, ctxFlex, 'lead_a');
    assert.ok(ficha);
    assert.deepEqual(naoPlanos(ficha), [], 'há objeto não plano na ficha');
    // E os pedaços que a primeira versão devolvia crus, um por um, para a
    // mensagem dizer qual quebrou.
    assert.deepEqual(naoPlanos(ficha.contatos, 'contatos'), []);
    assert.deepEqual(naoPlanos(ficha.responsavel, 'responsavel'), []);
    assert.deepEqual(naoPlanos(ficha.historicoResponsaveis, 'historico'), []);
    assert.deepEqual(naoPlanos(ficha.origem, 'origem'), []);
    // A conta do representante existe neste cenário: é o campo que escapou da
    // cópia na primeira versão, e sem esta asserção o caso passaria com ele
    // nulo.
    assert.ok(ficha.representanteConta, 'o cenário precisa de conta de representante');
    assert.deepEqual(naoPlanos(ficha.representanteConta, 'representanteConta'), []);
  });

  test('a lista de responsáveis possíveis também, porque alimenta o seletor', () => {
    const { db, ctxFlex } = cenarioDuasEmpresas();
    comercialDaFlex(db, 'rita');

    const lista = responsaveisPossiveis(db, ctxFlex);
    assert.ok(lista.length > 0, 'o cenário precisa de ao menos um responsável possível');
    assert.deepEqual(naoPlanos(lista, 'responsaveis'), []);
  });
});

// ---------------------------------------------------------------------------
// 6. Rótulos de tela
// ---------------------------------------------------------------------------

describe('rótulos', () => {
  test('situação cadastral desconhecida não inventa estado', () => {
    assert.equal(situacaoCadastralRotulo('ATIVA'), 'Ativa');
    assert.equal(situacaoCadastralRotulo(null), 'Não consultada');
    assert.equal(situacaoCadastralRotulo('QUALQUER_COISA'), 'Não consultada');
  });

  test('porta de entrada tem rótulo para os três valores do CHECK', () => {
    assert.equal(portaDeEntradaRotulo('CADASTRO_PUBLICO'), 'Cadastro público');
    assert.equal(portaDeEntradaRotulo('PAINEL'), 'Lançado no Painel');
    assert.equal(portaDeEntradaRotulo('IMPORTACAO'), 'Importação');
  });

  test('endereço em branco não devolve pontuação solta', () => {
    const { db, ctxFlex, orgA } = cenarioDuasEmpresas();
    inserirLead(db, 'lead_a', orgA);
    db.run(
      `UPDATE leads SET logradouro = NULL, numero = NULL, complemento = NULL,
              bairro = NULL, cidade = NULL, uf = NULL WHERE id = ?`,
      ['lead_a'],
    );

    const ficha = fichaDoInteressado(db, ctxFlex, 'lead_a');
    assert.ok(ficha);
    assert.equal(enderecoEmLinha(ficha), null);
  });
});
