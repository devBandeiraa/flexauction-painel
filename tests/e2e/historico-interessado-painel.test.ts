/**
 * Ponta a ponta do histórico de interações da ficha (tarefa 3.4b, seções 6.2 e 8).
 *
 * Por que existe, se `tests/crm/interacoes.test.ts` já cobre regra, trilha e
 * isolamento: ali as funções são chamadas direto, com contexto montado à mão.
 * Aqui o que se exercita é a **costura** — o par cookie/campo de CSRF numa
 * Server Action de verdade, a sessão lida dos cookies, os ids vindos do corpo e
 * a recusa que volta para a tela. É nesse tipo de emenda que defeito real passa
 * por mil testes verdes (foi o que a tarefa 1.31 mostrou).
 *
 * Os dois casos que mais importam:
 *
 *  - **a organização não vem do formulário** (D-100). O corpo é do navegador, e
 *    um campo escondido de organização seria a primeira coisa que alguém
 *    trocaria. O teste planta três nomes plausíveis e cobra que nada mude;
 *  - **o par lead/interação é conferido.** Mandar o id de uma interação de
 *    outra empresa junto com o lead da própria não alcança nada.
 *
 * O que é real: as ações de `app/admin/interessados/acoes.ts`, o CSRF, a
 * sessão, as regras, a auditoria e o banco. Simulados, só `next/headers` e
 * `next/navigation`.
 */
import { test, describe, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// O banco precisa ser escolhido antes de qualquer import que leia a
// configuração. `NODE_ENV=test` junto: fora de `test`, `config.arquivoBanco`
// devolve o banco de **desenvolvimento**.
Object.assign(process.env, { NODE_ENV: 'test' });
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-historico-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e-historico.sqlite');

import '../ajuda/next-falso.ts';
import { cookieGravado, prepararRequisicao } from '../ajuda/contexto-next.ts';

const { banco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { rotacionarCsrfParaSessao } = await import('../../lib/auth/servidor.ts');
const { CAMPO_INTERACAO } = await import('../../lib/crm/estados.ts');
const { ACAO_INTERACAO } = await import('../../lib/crm/interacoes.ts');
const { LIMITE_ASSUNTO } = await import('../../lib/dominio/crm.ts');
const acoes = await import('../../app/admin/interessados/acoes.ts');

definirEscritor(() => {});

const COFRE = 'flex_csrf_painel';
const AGORA = new Date('2026-11-26T10:00:00.000Z').toISOString();

type Operador = { cookies: Record<string, string>; userId: string; sessaoId: string };

before(() => {
  aplicarMigracoes(banco(), 'migrations');
});

beforeEach(() => {
  const db = banco();
  // Ordem importa: filha antes de mãe, por causa das chaves estrangeiras.
  for (const tabela of [
    'audit_log',
    'lead_interacoes',
    'lead_origens',
    'lead_atribuicoes',
    'lead_pendencias',
    'leads',
    'sessions',
    'memberships',
    'users',
    'organizations',
  ]) {
    db.run(`DELETE FROM ${tabela}`);
  }
});

/** CNPJ distinto por empresa: `organizations.cnpj` é único. */
let sequencia = 0;
function cnpjDeTeste(): string {
  sequencia += 1;
  return String(11222333000180 + sequencia);
}

/** Uma empresa com cadastro enviado, pronta para a ficha abrir. */
function empresaComLead(sufixo: string): { orgId: string; leadId: string } {
  const db = banco();
  const orgId = `org_${sufixo}`;
  const leadId = `lead_${sufixo}`;
  const cnpj = cnpjDeTeste();
  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?)`,
    [orgId, `${sufixo} Leilões Ltda`, cnpj, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em,
        razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'EM_ANALISE', ?, ?, ?, ?, ?, ?)`,
    [
      leadId,
      orgId,
      `FX-${sufixo.toUpperCase()}`,
      AGORA,
      AGORA,
      `${sufixo} Leilões Ltda`,
      cnpj,
      AGORA,
      AGORA,
    ],
  );
  return { orgId, leadId };
}

/** Operador do Painel com sessão e cofre de CSRF emitidos. */
function operador(sufixo: string, papel = 'rol_comercial'): Operador {
  const db = banco();
  const userId = `usr_${sufixo}`;
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'FLEX', ?, ?, 'h', ?, ?)`,
    [userId, `Operador ${sufixo}`, `${sufixo}@flex.test`, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES (?, ?, NULL, ?, 1, ?, ?)`,
    [`mem_${sufixo}`, userId, papel, AGORA, AGORA],
  );

  // A sessão nasce **agora**, não numa data fixa: a ação lê a sessão com a hora
  // real do processo, e uma sessão datada no passado cairia na janela de
  // inatividade.
  const { token, sessao } = criarSessao(db, { userId, escopo: 'FLEX', organizationId: null });

  prepararRequisicao({ cookies: { [NOME_COOKIE.FLEX]: token } });
  rotacionarCsrfParaSessao('PAINEL', sessao.id);
  const cofre = cookieGravado(COFRE);
  assert.ok(cofre?.value, 'o cofre de CSRF da sessão não foi emitido');

  return {
    cookies: { [NOME_COOKIE.FLEX]: token, [COFRE]: cofre.value },
    userId,
    sessaoId: sessao.id,
  };
}

function comoOperador(op: Operador): void {
  prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
}

function formulario(campos: Record<string, string>): FormData {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
}

type Estado = Record<string, unknown>;

/** Uma das três ações, com CSRF do próprio operador, salvo quando dito. */
async function acionar(
  acao: (anterior: Estado, dados: FormData) => Promise<unknown>,
  op: Operador,
  campos: Record<string, string>,
  opcoes: { csrf?: string | null } = {},
): Promise<Estado> {
  comoOperador(op);
  const csrf = opcoes.csrf === null ? undefined : (opcoes.csrf ?? op.cookies[COFRE]);
  return (await acao({}, formulario({ ...(csrf ? { _csrf: csrf } : {}), ...campos }))) as Estado;
}

type LinhaGravada = {
  id: string;
  organization_id: string;
  lead_id: string;
  tipo: string;
  canal: string | null;
  assunto: string;
  ocorrida_em: string | null;
  agendada_em: string | null;
  tarefa_status: string | null;
  tarefa_responsavel_user_id: string | null;
  registrada_por_nome: string;
  excluido_em: string | null;
};

function interacoes(): LinhaGravada[] {
  return banco().query<LinhaGravada>('SELECT * FROM lead_interacoes ORDER BY rowid ASC', []);
}

function unica(): LinhaGravada {
  const todas = interacoes();
  assert.equal(todas.length, 1, `Esperava uma interação gravada, veio ${todas.length}`);
  return todas[0]!;
}

function trilha(acao: string) {
  return banco().query<{
    entidade_id: string;
    organization_id: string | null;
    ator_user_id: string | null;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    detalhe: string | null;
  }>('SELECT * FROM audit_log WHERE acao = ? ORDER BY rowid ASC', [acao]);
}

/** Campos mínimos de uma nota, que é o tipo com menos exigência. */
function nota(leadId: string, assunto = 'Nota da equipe'): Record<string, string> {
  return {
    [CAMPO_INTERACAO.lead]: leadId,
    [CAMPO_INTERACAO.tipo]: 'NOTA',
    [CAMPO_INTERACAO.assunto]: assunto,
  };
}

// ---------------------------------------------------------------------------
// 1. Proteção da mutação
// ---------------------------------------------------------------------------

describe('proteção das ações do histórico', () => {
  test('sem o campo de CSRF, nada é gravado', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(acoes.registrarInteracaoDoInteressado, op, nota(leadId), {
      csrf: null,
    });

    assert.match(String(estado.erro), /\S/);
    assert.equal(estado.salvo, undefined);
    assert.equal(interacoes().length, 0);
  });

  test('com o CSRF de outra sessão, nada é gravado', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');
    const outro = operador('bento');

    const estado = await acionar(acoes.registrarInteracaoDoInteressado, op, nota(leadId), {
      csrf: outro.cookies[COFRE],
    });

    assert.equal(estado.salvo, undefined);
    assert.equal(interacoes().length, 0);
  });

  test('sem sessão de Painel, nada é gravado', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');
    prepararRequisicao({ cookies: {} });

    const estado = (await acoes.registrarInteracaoDoInteressado(
      {},
      formulario({ _csrf: op.cookies[COFRE]!, ...nota(leadId) }),
    )) as Estado;

    assert.match(String(estado.erro), /\S/);
    assert.equal(interacoes().length, 0);
  });

  test('papel sem lead.editar é recusado com motivo, e nada é gravado', async () => {
    const { leadId } = empresaComLead('alfa');
    // Suporte tem acesso de backoffice e **não** tem `lead.editar`.
    const suporte = operador('sofia', 'rol_suporte');

    const estado = await acionar(acoes.registrarInteracaoDoInteressado, suporte, nota(leadId));

    assert.match(String(estado.erro), /permissão/i);
    assert.equal(interacoes().length, 0);
  });
});

// ---------------------------------------------------------------------------
// 2. Isolamento: a organização não vem do corpo
// ---------------------------------------------------------------------------

describe('isolamento das ações do histórico', () => {
  test('campo escondido de organização no corpo não muda o dono do registro', async () => {
    const { leadId, orgId } = empresaComLead('alfa');
    const { orgId: orgBeta } = empresaComLead('beta');
    const op = operador('ana');

    const estado = await acionar(acoes.registrarInteracaoDoInteressado, op, {
      ...nota(leadId),
      // Três nomes plausíveis de campo escondido. Nenhum pode ser lido.
      organizacao: orgBeta,
      organizationId: orgBeta,
      orgId: orgBeta,
    });

    assert.equal(estado.salvo, true);
    assert.equal(unica().organization_id, orgId);
    assert.equal(trilha(ACAO_INTERACAO.registrada)[0]?.organization_id, orgId);
  });

  test('lead de outra empresa não é alcançado nem com sessão da Flex', async () => {
    const { leadId: leadBeta } = empresaComLead('beta');
    const op = operador('ana');

    // A sessão é da Flex e atravessa organizações, então o lead **é** alcançável
    // — o que o teste prova aqui é que o registro cai na empresa do lead, e não
    // numa inventada pelo corpo. O caso de lead inexistente vem abaixo.
    const estado = await acionar(acoes.registrarInteracaoDoInteressado, op, nota(leadBeta));
    assert.equal(estado.salvo, true);
    assert.equal(unica().organization_id, 'org_beta');
  });

  test('lead inexistente devolve recusa, não 500', async () => {
    empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(
      acoes.registrarInteracaoDoInteressado,
      op,
      nota('lead_que_nao_existe'),
    );

    assert.match(String(estado.erro), /\S/);
    assert.equal(interacoes().length, 0);
  });

  test('interação de uma empresa com o lead de outra não é alcançada', async () => {
    const { leadId: leadAlfa } = empresaComLead('alfa');
    const { leadId: leadBeta } = empresaComLead('beta');
    const op = operador('ana');

    // Grava uma tarefa na Beta...
    await acionar(acoes.registrarInteracaoDoInteressado, op, {
      [CAMPO_INTERACAO.lead]: leadBeta,
      [CAMPO_INTERACAO.tipo]: 'TAREFA',
      [CAMPO_INTERACAO.assunto]: 'Tarefa da Beta',
    });
    const daBeta = unica();

    // ...e tenta concluí-la dizendo que o lead é o da Alfa. A organização sai
    // do lead informado (Alfa), e a interação é da Beta: não há linha.
    const estado = await acionar(acoes.mudarStatusDaTarefa, op, {
      [CAMPO_INTERACAO.lead]: leadAlfa,
      [CAMPO_INTERACAO.interacao]: daBeta.id,
      [CAMPO_INTERACAO.status]: 'CONCLUIDA',
    });

    assert.equal(estado.salvo, undefined);
    assert.match(String(estado.erro), /\S/);
    assert.equal(unica().tarefa_status, 'ABERTA');

    // A exclusão responde igual.
    const excluir = await acionar(acoes.excluirInteracaoDoInteressado, op, {
      [CAMPO_INTERACAO.lead]: leadAlfa,
      [CAMPO_INTERACAO.interacao]: daBeta.id,
      [CAMPO_INTERACAO.motivo]: 'tentativa',
    });
    assert.equal(excluir.salvo, undefined);
    assert.equal(unica().excluido_em, null);
  });

  test('interação do cadastro fechado não é alcançada pela ficha do cadastro novo', async () => {
    // O par que a organização permite (`idx_leads_org_aberto`, migração 006):
    // o cadastro arquivado guarda o histórico e a empresa voltou e abriu
    // outro. A organização é a mesma nos dois, então só o recorte por cadastro
    // separa um do outro — D-269, e o furo que a 3.28 fechou.
    const { orgId, leadId: leadArquivado } = empresaComLead('alfa');
    const db = banco();
    db.run(`UPDATE leads SET status = 'ARQUIVADO' WHERE id = ?`, [leadArquivado]);
    const leadNovo = 'lead_alfa_novo';
    db.run(
      `INSERT INTO leads
         (id, organization_id, protocolo, status, status_em, enviado_em,
          razao_social, cnpj, criado_em, atualizado_em)
       VALUES (?, ?, 'FX-ALFA-2', 'EM_ANALISE', ?, ?, 'alfa Leilões Ltda', ?, ?, ?)`,
      [leadNovo, orgId, AGORA, AGORA, cnpjDeTeste(), AGORA, AGORA],
    );
    const op = operador('ana');

    // A tarefa fica no cadastro arquivado...
    await acionar(acoes.registrarInteracaoDoInteressado, op, {
      [CAMPO_INTERACAO.lead]: leadArquivado,
      [CAMPO_INTERACAO.tipo]: 'TAREFA',
      [CAMPO_INTERACAO.assunto]: 'Tarefa do cadastro arquivado',
    });
    const doArquivado = unica();

    // ...e a ficha do cadastro novo tenta concluí-la e excluí-la.
    const concluir = await acionar(acoes.mudarStatusDaTarefa, op, {
      [CAMPO_INTERACAO.lead]: leadNovo,
      [CAMPO_INTERACAO.interacao]: doArquivado.id,
      [CAMPO_INTERACAO.status]: 'CONCLUIDA',
    });
    assert.equal(concluir.salvo, undefined);
    assert.match(String(concluir.erro), /\S/);
    assert.equal(unica().tarefa_status, 'ABERTA');

    const excluir = await acionar(acoes.excluirInteracaoDoInteressado, op, {
      [CAMPO_INTERACAO.lead]: leadNovo,
      [CAMPO_INTERACAO.interacao]: doArquivado.id,
      [CAMPO_INTERACAO.motivo]: 'tentativa',
    });
    assert.equal(excluir.salvo, undefined);
    assert.equal(unica().excluido_em, null);

    // Nenhuma das duas recusas deixou trilha: não houve escrita.
    assert.equal(trilha('lead.tarefa.status.alterado').length, 0);
    assert.equal(trilha('lead.interacao.excluida').length, 0);

    // Pela ficha certa, as duas ações funcionam.
    const certa = await acionar(acoes.mudarStatusDaTarefa, op, {
      [CAMPO_INTERACAO.lead]: leadArquivado,
      [CAMPO_INTERACAO.interacao]: doArquivado.id,
      [CAMPO_INTERACAO.status]: 'CONCLUIDA',
    });
    assert.equal(certa.salvo, true);
    assert.equal(unica().tarefa_status, 'CONCLUIDA');
  });
});

// ---------------------------------------------------------------------------
// 3. Registro pela ação de verdade
// ---------------------------------------------------------------------------

describe('registro pela Server Action', () => {
  test('os quatro tipos gravam, com autoria e trilha', async () => {
    const { leadId, orgId } = empresaComLead('alfa');
    const op = operador('ana');
    const ontem = new Date(Date.now() - 86_400_000).toISOString();
    const amanha = new Date(Date.now() + 86_400_000).toISOString();

    const pedidos: Array<Record<string, string>> = [
      {
        [CAMPO_INTERACAO.tipo]: 'CONTATO',
        [CAMPO_INTERACAO.canal]: 'TELEFONE',
        [CAMPO_INTERACAO.assunto]: 'Liguei para o comprador',
        [CAMPO_INTERACAO.ocorridaEm]: ontem,
      },
      {
        [CAMPO_INTERACAO.tipo]: 'REUNIAO',
        [CAMPO_INTERACAO.canal]: 'VIDEO',
        [CAMPO_INTERACAO.assunto]: 'Apresentação da plataforma',
        [CAMPO_INTERACAO.agendadaEm]: amanha,
      },
      { [CAMPO_INTERACAO.tipo]: 'NOTA', [CAMPO_INTERACAO.assunto]: 'Comprador indeciso' },
      {
        [CAMPO_INTERACAO.tipo]: 'TAREFA',
        [CAMPO_INTERACAO.assunto]: 'Montar proposta',
        [CAMPO_INTERACAO.agendadaEm]: amanha,
        [CAMPO_INTERACAO.tarefaResponsavel]: op.userId,
      },
    ];

    for (const pedido of pedidos) {
      const estado = await acionar(acoes.registrarInteracaoDoInteressado, op, {
        [CAMPO_INTERACAO.lead]: leadId,
        ...pedido,
      });
      assert.equal(estado.salvo, true, `${pedido[CAMPO_INTERACAO.tipo]} não gravou`);
    }

    const gravadas = interacoes();
    assert.deepEqual(
      gravadas.map((l) => l.tipo),
      ['CONTATO', 'REUNIAO', 'NOTA', 'TAREFA'],
    );
    assert.ok(gravadas.every((l) => l.organization_id === orgId));
    // A autoria vem da sessão, não do corpo: não há campo de autor no
    // formulário, e não pode haver.
    assert.ok(gravadas.every((l) => l.registrada_por_nome === 'Operador ana'));

    const tarefa = gravadas[3]!;
    assert.equal(tarefa.tarefa_status, 'ABERTA');
    assert.equal(tarefa.tarefa_responsavel_user_id, op.userId);

    const eventos = trilha(ACAO_INTERACAO.registrada);
    assert.equal(eventos.length, 4);
    assert.ok(eventos.every((e) => e.ator_user_id === op.userId));
    // O evento aponta para a linha criada, e não para o lead.
    assert.deepEqual(
      eventos.map((e) => e.entidade_id),
      gravadas.map((l) => l.id),
    );
  });

  test('cada recusa volta no campo que a tela mostra', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');
    const amanha = new Date(Date.now() + 86_400_000).toISOString();

    const casos: Array<{ campos: Record<string, string>; campo: string; conteudo: RegExp }> = [
      {
        campos: { [CAMPO_INTERACAO.tipo]: 'CONTATO', [CAMPO_INTERACAO.assunto]: 'Liguei' },
        campo: CAMPO_INTERACAO.canal,
        conteudo: /como o contato foi feito/i,
      },
      {
        campos: { [CAMPO_INTERACAO.tipo]: 'NOTA', [CAMPO_INTERACAO.assunto]: '   ' },
        campo: CAMPO_INTERACAO.assunto,
        conteudo: /uma linha/i,
      },
      {
        campos: {
          [CAMPO_INTERACAO.tipo]: 'NOTA',
          [CAMPO_INTERACAO.assunto]: 'a'.repeat(LIMITE_ASSUNTO + 1),
        },
        campo: CAMPO_INTERACAO.assunto,
        conteudo: new RegExp(String(LIMITE_ASSUNTO)),
      },
      {
        campos: { [CAMPO_INTERACAO.tipo]: 'REUNIAO', [CAMPO_INTERACAO.assunto]: 'Reunião' },
        campo: CAMPO_INTERACAO.agendadaEm,
        conteudo: /quando a reunião é/i,
      },
      {
        campos: {
          [CAMPO_INTERACAO.tipo]: 'CONTATO',
          [CAMPO_INTERACAO.canal]: 'TELEFONE',
          [CAMPO_INTERACAO.assunto]: 'Liguei amanhã',
          [CAMPO_INTERACAO.ocorridaEm]: amanha,
        },
        campo: CAMPO_INTERACAO.ocorridaEm,
        conteudo: /futuro/i,
      },
      {
        campos: {
          [CAMPO_INTERACAO.tipo]: 'CONTATO',
          [CAMPO_INTERACAO.canal]: 'POMBO',
          [CAMPO_INTERACAO.assunto]: 'Liguei',
        },
        campo: CAMPO_INTERACAO.canal,
        conteudo: /canais da lista/i,
      },
      {
        campos: {
          [CAMPO_INTERACAO.tipo]: 'NOTA',
          [CAMPO_INTERACAO.canal]: 'TELEFONE',
          [CAMPO_INTERACAO.assunto]: 'Nota com canal',
        },
        campo: CAMPO_INTERACAO.canal,
        conteudo: /não têm canal/i,
      },
      {
        campos: {
          [CAMPO_INTERACAO.tipo]: 'TAREFA',
          [CAMPO_INTERACAO.assunto]: 'Para quem não pode',
          [CAMPO_INTERACAO.tarefaResponsavel]: 'usr_fantasma',
        },
        campo: CAMPO_INTERACAO.tarefaResponsavel,
        conteudo: /não pode receber tarefa/i,
      },
    ];

    for (const caso of casos) {
      const estado = await acionar(acoes.registrarInteracaoDoInteressado, op, {
        [CAMPO_INTERACAO.lead]: leadId,
        ...caso.campos,
      });
      const campos = (estado.campos ?? {}) as Record<string, string>;
      assert.match(
        campos[caso.campo] ?? '',
        caso.conteudo,
        `A recusa de ${JSON.stringify(caso.campos)} não caiu em ${caso.campo}: ${JSON.stringify(estado)}`,
      );
    }

    // Nenhuma das oito recusas gravou nada.
    assert.equal(interacoes().length, 0);
  });

  test('tipo fora dos quatro é recusado no campo do tipo', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(acoes.registrarInteracaoDoInteressado, op, {
      [CAMPO_INTERACAO.lead]: leadId,
      [CAMPO_INTERACAO.tipo]: 'LIGACAO',
      [CAMPO_INTERACAO.assunto]: 'x',
    });

    const campos = (estado.campos ?? {}) as Record<string, string>;
    assert.match(campos[CAMPO_INTERACAO.tipo] ?? '', /quatro tipos/i);
    assert.equal(interacoes().length, 0);
  });
});

// ---------------------------------------------------------------------------
// 4. Tarefa e exclusão pela ação de verdade
// ---------------------------------------------------------------------------

describe('tarefa e exclusão pela Server Action', () => {
  async function comTarefa() {
    const empresa = empresaComLead('alfa');
    const op = operador('ana');
    await acionar(acoes.registrarInteracaoDoInteressado, op, {
      [CAMPO_INTERACAO.lead]: empresa.leadId,
      [CAMPO_INTERACAO.tipo]: 'TAREFA',
      [CAMPO_INTERACAO.assunto]: 'Enviar material',
    });
    return { ...empresa, op, interacaoId: unica().id };
  }

  test('concluir, reabrir e cancelar passam, com trilha por campo', async () => {
    const { leadId, op, interacaoId } = await comTarefa();
    const mudar = (status: string) =>
      acionar(acoes.mudarStatusDaTarefa, op, {
        [CAMPO_INTERACAO.lead]: leadId,
        [CAMPO_INTERACAO.interacao]: interacaoId,
        [CAMPO_INTERACAO.status]: status,
      });

    assert.equal((await mudar('CONCLUIDA')).salvo, true);
    assert.equal(unica().tarefa_status, 'CONCLUIDA');
    assert.equal((await mudar('ABERTA')).salvo, true);
    assert.equal(unica().tarefa_status, 'ABERTA');
    assert.equal((await mudar('CANCELADA')).salvo, true);
    assert.equal(unica().tarefa_status, 'CANCELADA');

    // Reenviar o mesmo valor passa e não grava: estado próprio, para a tela
    // não dizer "salvo" sobre uma trilha que não existe.
    const repetido = await mudar('CANCELADA');
    assert.equal(repetido.semMudanca, true);
    assert.equal(repetido.salvo, undefined);

    const eventos = trilha(ACAO_INTERACAO.tarefaAlterada);
    assert.equal(eventos.length, 3);
    assert.deepEqual(
      eventos.map((e) => [e.valor_anterior, e.valor_novo]),
      [
        ['ABERTA', 'CONCLUIDA'],
        ['CONCLUIDA', 'ABERTA'],
        ['ABERTA', 'CANCELADA'],
      ],
    );
    assert.ok(eventos.every((e) => e.campo === 'tarefa_status'));
  });

  test('status fora do catálogo é recusado', async () => {
    const { leadId, op, interacaoId } = await comTarefa();

    const estado = await acionar(acoes.mudarStatusDaTarefa, op, {
      [CAMPO_INTERACAO.lead]: leadId,
      [CAMPO_INTERACAO.interacao]: interacaoId,
      [CAMPO_INTERACAO.status]: 'QUASE',
    });

    assert.match(String(estado.erro), /estados da tarefa/i);
    assert.equal(unica().tarefa_status, 'ABERTA');
  });

  test('exclusão sem motivo é recusada no campo do motivo', async () => {
    const { leadId, op, interacaoId } = await comTarefa();

    const estado = await acionar(acoes.excluirInteracaoDoInteressado, op, {
      [CAMPO_INTERACAO.lead]: leadId,
      [CAMPO_INTERACAO.interacao]: interacaoId,
      [CAMPO_INTERACAO.motivo]: '   ',
    });

    const campos = (estado.campos ?? {}) as Record<string, string>;
    assert.match(campos[CAMPO_INTERACAO.motivo] ?? '', /por que/i);
    assert.equal(unica().excluido_em, null);
    assert.equal(trilha(ACAO_INTERACAO.excluida).length, 0);
  });

  test('exclusão com motivo sai do histórico e deixa o motivo na trilha', async () => {
    const { leadId, op, interacaoId } = await comTarefa();

    const estado = await acionar(acoes.excluirInteracaoDoInteressado, op, {
      [CAMPO_INTERACAO.lead]: leadId,
      [CAMPO_INTERACAO.interacao]: interacaoId,
      [CAMPO_INTERACAO.motivo]: 'registrada no cadastro errado',
    });

    assert.equal(estado.salvo, true);
    assert.notEqual(unica().excluido_em, null);

    const evento = trilha(ACAO_INTERACAO.excluida)[0];
    assert.ok(evento);
    assert.equal(evento.ator_user_id, op.userId);
    assert.equal(
      JSON.parse(evento.detalhe ?? '{}').motivo,
      'registrada no cadastro errado',
    );
  });
});
