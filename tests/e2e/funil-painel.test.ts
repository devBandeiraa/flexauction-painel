/**
 * Ponta a ponta dos dois controles do funil (tarefa 3.5b, seções 6.2 e 8).
 *
 * Por que existe, se `tests/crm/funil.test.ts` já cobre transição, motivo de
 * perda, previsão e trilha: ali as funções são chamadas direto, com contexto
 * montado à mão. Aqui o que se exercita é a **costura** — o par cookie/campo de
 * CSRF numa Server Action de verdade, a sessão lida dos cookies, o id do lead
 * vindo do corpo e a recusa que volta para a tela. É nesse tipo de emenda que
 * defeito real passa por centenas de testes verdes (lição da tarefa 1.31).
 *
 * Dois casos importam mais que os outros:
 *
 *  - **a organização não vem do formulário.** O corpo é do navegador, e um
 *    campo escondido de organização seria a primeira coisa que alguém trocaria.
 *    O teste planta esse campo e cobra que ele não mude nada (D-100).
 *  - **os dois gestos são distintos.** Mover de etapa e revisar a previsão
 *    gravam verbos diferentes na trilha, e a previsão não reordena a fila.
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
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-funil-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e-funil.sqlite');

import '../ajuda/next-falso.ts';
import { cookieGravado, prepararRequisicao } from '../ajuda/contexto-next.ts';

const { banco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { rotacionarCsrfParaSessao } = await import('../../lib/auth/servidor.ts');
const { CAMPO_FUNIL } = await import('../../lib/crm/estados.ts');
const { ACAO_FUNIL } = await import('../../lib/crm/funil.ts');
const { dataDoDia } = await import('../../lib/dominio/formato.ts');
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
    'lead_origens',
    'lead_atribuicoes',
    'lead_interacoes',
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

/**
 * CNPJ distinto por empresa do cenário.
 *
 * `organizations.cnpj` é único, e derivar o número do comprimento do sufixo
 * fazia dois cenários colidirem — o teste falhava por causa da massa, não da
 * regra.
 */
let sequencia = 0;
function cnpjDeTeste(): string {
  sequencia += 1;
  return String(11222333000180 + sequencia);
}

/** Uma empresa com cadastro no status pedido. */
function empresaComLead(
  sufixo: string,
  status = 'EM_ANALISE',
): { orgId: string; leadId: string } {
  const db = banco();
  const orgId = `org_${sufixo}`;
  const leadId = `lead_${sufixo}`;
  const cnpj = cnpjDeTeste();
  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?)`,
    [orgId, `${sufixo} Leilões Ltda`, cnpj, AGORA, AGORA],
  );
  // `RASCUNHO` não tem protocolo nem data de envio: o `CHECK` de
  // `006_cadastro.sql` exige o par só no cadastro enviado.
  const rascunho = status === 'RASCUNHO';
  db.run(
    `INSERT INTO leads
       (id, organization_id, protocolo, status, status_em, enviado_em,
        razao_social, cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      leadId,
      orgId,
      rascunho ? null : `FX-${sufixo.toUpperCase()}`,
      status,
      AGORA,
      rascunho ? null : AGORA,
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

function formulario(campos: Record<string, string>): FormData {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
}

type Estado = Record<string, unknown>;

async function acionar(
  acao: (anterior: Estado, dados: FormData) => Promise<unknown>,
  op: Operador,
  campos: Record<string, string>,
  opcoes: { csrf?: string | null } = {},
): Promise<Estado> {
  prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.7' });
  const csrf = opcoes.csrf === null ? undefined : (opcoes.csrf ?? op.cookies[COFRE]);
  return (await acao({}, formulario({ ...(csrf ? { _csrf: csrf } : {}), ...campos }))) as Estado;
}

type LeadNoBanco = {
  status: string;
  status_em: string;
  previsao_fechamento_em: string | null;
  motivo_perda_id: string | null;
  motivo_perda_detalhe: string | null;
};

function leadNoBanco(leadId: string): LeadNoBanco {
  const linha = banco().one<LeadNoBanco>(
    `SELECT status, status_em, previsao_fechamento_em, motivo_perda_id, motivo_perda_detalhe
       FROM leads WHERE id = ?`,
    [leadId],
  );
  assert.ok(linha, 'o lead do cenário desapareceu');
  return linha;
}

function trilha(acao: string) {
  return banco().query<{
    acao: string;
    entidade_id: string;
    organization_id: string | null;
    ator_user_id: string | null;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    detalhe: string | null;
  }>('SELECT * FROM audit_log WHERE acao = ? ORDER BY ocorrido_em ASC, id ASC', [acao]);
}

/** Uma data daqui a `dias` dias, no fuso da operação. */
function emDias(dias: number): string {
  const d = new Date(Date.now() + dias * 86400000);
  return dataDoDia(d);
}

// ---------------------------------------------------------------------------
// 1. Proteção da mutação
// ---------------------------------------------------------------------------

describe('proteção das ações do funil', () => {
  test('sem o campo de CSRF, a etapa não muda', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(
      acoes.moverEtapaDoInteressado,
      op,
      { [CAMPO_FUNIL.lead]: leadId, [CAMPO_FUNIL.destino]: 'QUALIFICADO' },
      { csrf: null },
    );

    assert.match(String(estado.erro), /\S/);
    assert.equal(estado.salvo, undefined);
    assert.equal(leadNoBanco(leadId).status, 'EM_ANALISE');
  });

  test('com o CSRF de outra sessão, a previsão não é gravada', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');
    const outro = operador('bento');

    const estado = await acionar(
      acoes.definirPrevisaoDoInteressado,
      op,
      { [CAMPO_FUNIL.lead]: leadId, [CAMPO_FUNIL.previsao]: emDias(30) },
      { csrf: outro.cookies[COFRE] },
    );

    assert.equal(estado.salvo, undefined);
    assert.equal(leadNoBanco(leadId).previsao_fechamento_em, null);
  });

  test('sem sessão do Painel, a ação recusa e fala de sessão', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    // Só o cofre de CSRF, sem o cookie de sessão: é o que sobra quando a
    // sessão expira com a aba aberta.
    prepararRequisicao({ cookies: { [COFRE]: op.cookies[COFRE] as string } });
    const estado = (await acoes.moverEtapaDoInteressado(
      {},
      formulario({
        _csrf: op.cookies[COFRE] as string,
        [CAMPO_FUNIL.lead]: leadId,
        [CAMPO_FUNIL.destino]: 'QUALIFICADO',
      }),
    )) as Estado;

    assert.match(String(estado.erro), /sess[ãa]o/i);
    assert.equal(leadNoBanco(leadId).status, 'EM_ANALISE');
  });

  test('papel sem permissão de CRM recusa com mensagem, e não move', async () => {
    const { leadId } = empresaComLead('alfa');
    // Suporte não tem `lead.ler` nem `lead.editar` (seção 6.6).
    const suporte = operador('sueli', 'rol_suporte');

    const estado = await acionar(acoes.moverEtapaDoInteressado, suporte, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.destino]: 'QUALIFICADO',
    });

    assert.match(String(estado.erro), /permiss[ãa]o/i);
    assert.equal(leadNoBanco(leadId).status, 'EM_ANALISE');
  });

  test('papel que lê o CRM mas não edita não move etapa nem grava previsão', async () => {
    const { leadId } = empresaComLead('alfa');
    const db = banco();
    // Papel com `lead.ler` e **sem** `lead.editar`. O teste acima, com
    // Suporte, não tem nenhuma das duas: ele passaria mesmo que a borda
    // conferisse só `lead.ler` — conferido apagando a segunda metade da
    // condição em `borda-painel.ts`, e os 22 testes seguiam verdes.
    db.run(
      `INSERT INTO roles (id, chave, nome, escopo, descricao)
       VALUES ('rol_leitura', 'LEITURA_CRM', 'Leitura do CRM', 'FLEX', 'Lê a fila, não decide.')`,
    );
    db.run(
      `INSERT INTO role_permissions (role_id, permission_id)
       VALUES ('rol_leitura', 'per_lead_ler')`,
    );
    const leitor = operador('lara', 'rol_leitura');

    const moveu = await acionar(acoes.moverEtapaDoInteressado, leitor, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.destino]: 'QUALIFICADO',
    });
    assert.match(String(moveu.erro), /permiss[ãa]o/i);
    assert.equal(leadNoBanco(leadId).status, 'EM_ANALISE');

    const previu = await acionar(acoes.definirPrevisaoDoInteressado, leitor, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.previsao]: emDias(30),
    });
    assert.match(String(previu.erro), /permiss[ãa]o/i);
    assert.equal(leadNoBanco(leadId).previsao_fechamento_em, null);
  });

  test('id de lead inventado no corpo não vira cadastro novo nem erro cru', async () => {
    const op = operador('ana');

    const estado = await acionar(acoes.moverEtapaDoInteressado, op, {
      [CAMPO_FUNIL.lead]: 'lead_inventado',
      [CAMPO_FUNIL.destino]: 'QUALIFICADO',
    });

    assert.match(String(estado.erro), /alcance/i);
    assert.equal(banco().query('SELECT id FROM leads').length, 0);
  });
});

// ---------------------------------------------------------------------------
// 2. A organização não vem do formulário
// ---------------------------------------------------------------------------

describe('organização do alvo', () => {
  test('campo escondido de organização no corpo é ignorado', async () => {
    const alfa = empresaComLead('alfa');
    const beta = empresaComLead('beta');
    const op = operador('ana');

    const estado = await acionar(acoes.moverEtapaDoInteressado, op, {
      [CAMPO_FUNIL.lead]: alfa.leadId,
      [CAMPO_FUNIL.destino]: 'QUALIFICADO',
      // A tentativa óbvia de quem mexe no formulário.
      organizacao: beta.orgId,
      organizationId: beta.orgId,
      orgId: beta.orgId,
    });

    assert.equal(estado.salvo, true);
    assert.equal(leadNoBanco(alfa.leadId).status, 'QUALIFICADO');
    // O lead da outra empresa não foi tocado.
    assert.equal(leadNoBanco(beta.leadId).status, 'EM_ANALISE');

    const linhas = trilha(ACAO_FUNIL.etapaAlterada);
    assert.equal(linhas.length, 1);
    assert.equal(linhas[0]?.organization_id, alfa.orgId);
    assert.equal(linhas[0]?.entidade_id, alfa.leadId);
    assert.equal(linhas[0]?.ator_user_id, op.userId);
  });
});

// ---------------------------------------------------------------------------
// 3. Mover de etapa
// ---------------------------------------------------------------------------

describe('mover de etapa', () => {
  test('a etapa válida é gravada e a trilha diz o que a empresa passa a ver', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(acoes.moverEtapaDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.destino]: 'QUALIFICADO',
    });

    assert.equal(estado.salvo, true);
    assert.equal(leadNoBanco(leadId).status, 'QUALIFICADO');

    const detalhe = JSON.parse(String(trilha(ACAO_FUNIL.etapaAlterada)[0]?.detalhe));
    assert.equal(detalhe.etapaAnterior, 'EM_ANALISE');
    assert.equal(detalhe.etapaDestino, 'QUALIFICACAO');
    // O rótulo público é o que a empresa lê na Central. Se ele sair "[redigido]"
    // de novo, é a guarda de campo sensível mordendo o nome do campo (D-119).
    assert.equal(detalhe.statusPublico, 'Em análise');
  });

  test('reenviar a mesma etapa responde "nada mudou" e não grava trilha', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(acoes.moverEtapaDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.destino]: 'EM_ANALISE',
    });

    assert.equal(estado.semMudanca, true);
    assert.equal(estado.salvo, undefined);
    assert.equal(trilha(ACAO_FUNIL.etapaAlterada).length, 0);
  });

  test('transição impossível volta dizendo onde o cadastro está e para onde dá', async () => {
    // De `ENVIADO` não se vai direto para `PROPOSTA`.
    const { leadId } = empresaComLead('alfa', 'ENVIADO');
    const op = operador('ana');

    const estado = await acionar(acoes.moverEtapaDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.destino]: 'PROPOSTA',
    });

    assert.equal(estado.salvo, undefined);
    assert.match(String(estado.erro), /Novo/);
    assert.match(String(estado.erro), /Em análise/);
    assert.equal(leadNoBanco(leadId).status, 'ENVIADO');
  });

  test('destino inventado cai como erro do campo de etapa', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(acoes.moverEtapaDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.destino]: 'FECHADO_COM_CHAVE',
    });

    assert.ok((estado.campos as Record<string, string>)[CAMPO_FUNIL.destino]);
    assert.equal(leadNoBanco(leadId).status, 'EM_ANALISE');
  });

  test('rascunho não entra no funil, e a recusa diz por quê', async () => {
    const { leadId } = empresaComLead('alfa', 'RASCUNHO');
    const op = operador('ana');

    const estado = await acionar(acoes.moverEtapaDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.destino]: 'EM_ANALISE',
    });

    assert.match(String(estado.erro), /rascunho/i);
    assert.equal(leadNoBanco(leadId).status, 'RASCUNHO');
  });

  test('mover de etapa não mexe na previsão já registrada', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');
    const prevista = emDias(45);

    await acionar(acoes.definirPrevisaoDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.previsao]: prevista,
    });
    await acionar(acoes.moverEtapaDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.destino]: 'QUALIFICADO',
    });

    const lead = leadNoBanco(leadId);
    assert.equal(lead.status, 'QUALIFICADO');
    assert.equal(lead.previsao_fechamento_em, prevista);
  });
});

// ---------------------------------------------------------------------------
// 4. Motivo de perda
// ---------------------------------------------------------------------------

describe('motivo de perda', () => {
  test('perder sem motivo é recusado no campo do motivo', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(acoes.moverEtapaDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.destino]: 'PERDIDO',
    });

    assert.ok((estado.campos as Record<string, string>)[CAMPO_FUNIL.motivoPerda]);
    assert.equal(leadNoBanco(leadId).status, 'EM_ANALISE');
  });

  test('motivo que pede detalhe é recusado sem o detalhe', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(acoes.moverEtapaDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.destino]: 'PERDIDO',
      // `CONCORRENTE` tem `exige_detalhe = 1` em `009_crm.sql`.
      [CAMPO_FUNIL.motivoPerda]: 'mpd_concorrente',
    });

    assert.ok((estado.campos as Record<string, string>)[CAMPO_FUNIL.motivoPerdaDetalhe]);
    assert.equal(leadNoBanco(leadId).status, 'EM_ANALISE');
  });

  test('motivo com detalhe grava os dois, e sair de perdido apaga os dois', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const perdeu = await acionar(acoes.moverEtapaDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.destino]: 'PERDIDO',
      [CAMPO_FUNIL.motivoPerda]: 'mpd_concorrente',
      [CAMPO_FUNIL.motivoPerdaDetalhe]: 'Fechou com a plataforma do grupo.',
    });
    assert.equal(perdeu.salvo, true);

    const perdido = leadNoBanco(leadId);
    assert.equal(perdido.status, 'PERDIDO');
    assert.equal(perdido.motivo_perda_id, 'mpd_concorrente');
    assert.equal(perdido.motivo_perda_detalhe, 'Fechou com a plataforma do grupo.');

    // Reabrir apaga o motivo: lead em análise com "perdido por concorrente"
    // pendurado é campo que mente, e o relatório da fase 7 o contaria como
    // perda (D-117). O que ele teve fica na trilha.
    const voltou = await acionar(acoes.moverEtapaDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.destino]: 'EM_ANALISE',
    });
    assert.equal(voltou.salvo, true);

    const reaberto = leadNoBanco(leadId);
    assert.equal(reaberto.status, 'EM_ANALISE');
    assert.equal(reaberto.motivo_perda_id, null);
    assert.equal(reaberto.motivo_perda_detalhe, null);

    // A trilha é uma linha **por campo alterado** (lib/auditoria.ts), então os
    // dois movimentos deixam três linhas cada: status, motivo e detalhe.
    const linhas = trilha(ACAO_FUNIL.etapaAlterada);
    const porCampo = (campo: string) => linhas.filter((l) => l.campo === campo);
    assert.deepEqual(
      porCampo('status').map((l) => [l.valor_anterior, l.valor_novo]),
      [
        ['EM_ANALISE', 'PERDIDO'],
        ['PERDIDO', 'EM_ANALISE'],
      ],
    );
    assert.deepEqual(
      porCampo('motivo_perda_id').map((l) => [l.valor_anterior, l.valor_novo]),
      [
        [null, 'mpd_concorrente'],
        ['mpd_concorrente', null],
      ],
    );
    assert.deepEqual(
      porCampo('motivo_perda_detalhe').map((l) => l.valor_novo),
      ['Fechou com a plataforma do grupo.', null],
    );
  });

  test('motivo fora do catálogo é recusado', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(acoes.moverEtapaDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.destino]: 'PERDIDO',
      [CAMPO_FUNIL.motivoPerda]: 'mpd_que_nao_existe',
    });

    assert.ok((estado.campos as Record<string, string>)[CAMPO_FUNIL.motivoPerda]);
    assert.equal(leadNoBanco(leadId).status, 'EM_ANALISE');
  });
});

// ---------------------------------------------------------------------------
// 5. Previsão de fechamento
// ---------------------------------------------------------------------------

describe('previsão de fechamento', () => {
  test('data daqui para frente é gravada com o verbo próprio na trilha', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');
    const prevista = emDias(30);

    const estado = await acionar(acoes.definirPrevisaoDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.previsao]: prevista,
    });

    assert.equal(estado.salvo, true);
    assert.equal(leadNoBanco(leadId).previsao_fechamento_em, prevista);
    assert.equal(trilha(ACAO_FUNIL.previsaoAlterada).length, 1);
    // Revisar previsão não é movimento de funil.
    assert.equal(trilha(ACAO_FUNIL.etapaAlterada).length, 0);
  });

  test('revisar a previsão não reordena a fila', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const antes = leadNoBanco(leadId).status_em;
    await acionar(acoes.definirPrevisaoDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.previsao]: emDias(10),
    });

    // `status_em` é o que a fila ordena por "Última mudança". Tocá-lo aqui
    // faria uma correção de data saltar na frente de quem de fato andou.
    assert.equal(leadNoBanco(leadId).status_em, antes);
  });

  test('campo vazio apaga a previsão', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    await acionar(acoes.definirPrevisaoDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.previsao]: emDias(20),
    });
    const estado = await acionar(acoes.definirPrevisaoDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.previsao]: '',
    });

    assert.equal(estado.salvo, true);
    assert.equal(leadNoBanco(leadId).previsao_fechamento_em, null);
  });

  test('data no passado é recusada no campo, com motivo próprio', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(acoes.definirPrevisaoDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.previsao]: emDias(-1),
    });

    const campos = estado.campos as Record<string, string>;
    assert.match(campos[CAMPO_FUNIL.previsao] ?? '', /ainda vai acontecer/i);
    assert.equal(leadNoBanco(leadId).previsao_fechamento_em, null);
  });

  test('data que não existe no calendário é recusada', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(acoes.definirPrevisaoDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.previsao]: '2027-02-31',
    });

    assert.ok((estado.campos as Record<string, string>)[CAMPO_FUNIL.previsao]);
    assert.equal(leadNoBanco(leadId).previsao_fechamento_em, null);
  });

  test('ano digitado errado é recusado com o limite na mensagem', async () => {
    const { leadId } = empresaComLead('alfa');
    const op = operador('ana');

    const estado = await acionar(acoes.definirPrevisaoDoInteressado, op, {
      [CAMPO_FUNIL.lead]: leadId,
      [CAMPO_FUNIL.previsao]: '2206-01-15',
    });

    assert.match((estado.campos as Record<string, string>)[CAMPO_FUNIL.previsao] ?? '', /3 anos/);
    assert.equal(leadNoBanco(leadId).previsao_fechamento_em, null);
  });
});
