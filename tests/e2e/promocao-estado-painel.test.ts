/**
 * Ponta a ponta da promoção a cliente e da mudança de estado (tarefa 3.9c;
 * seções 2, 6.3, 6.6, 7 e 8).
 *
 * `tests/clientes/gestao-cliente.ts` já cobre a regra desde a tarefa 3.8: as
 * transições do mapa único, o motivo obrigatório, a recusa da segunda promoção
 * e a exigência de ficha promovida para sair de PROSPECT. O que se exercita
 * aqui é a **costura das duas telas** — o par cookie/campo de CSRF numa Server
 * Action de verdade, a sessão lida dos cookies, a permissão certa cobrada com
 * a frase certa, e a tradução do resultado em estado de tela.
 *
 * Cinco casos valem mais que os outros:
 *
 *  - **promover não libera nada** (seção 2, D-166): depois da promoção, a
 *    empresa continua em PROSPECT e `organization_status_transicoes` continua
 *    vazia. É a regra que não se negocia, e é um teste e não um comentário;
 *  - **a permissão de promover é de cliente, não de lead**: quem tem
 *    `lead.editar` e perdeu `cliente.editar` é recusado, e a frase manda pedir
 *    a permissão certa;
 *  - **o Suporte abre a carteira e não muda estado**: `cliente.ler` é de cinco
 *    papéis, `cliente.editar` é de dois. A recusa é testada com papel semeado;
 *  - **suspender sem motivo é recusado no campo do motivo**, porque é o texto
 *    que a empresa lê na Central — e a Central não lê a trilha de auditoria;
 *  - **a sessão da Central não chega a nenhuma das duas**: cookie de cliente
 *    não é cookie de Painel, e nenhum cliente promove nem se ativa.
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
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-promocao-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e-promocao.sqlite');

import '../ajuda/next-falso.ts';
import { cookieGravado, prepararRequisicao } from '../ajuda/contexto-next.ts';

const { banco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { rotacionarCsrfParaSessao } = await import('../../lib/auth/servidor.ts');
const { contextoDaSessao } = await import('../../lib/tenant/contexto.ts');
const { CAMPO } = await import('../../lib/crm/estados.ts');
const {
  CAMPO_ESTADO_CLIENTE,
  LIMITE_MOTIVO_STATUS,
  LIMITE_NOTA_INTERNA,
} = await import('../../lib/clientes/estados-cliente.ts');
const { ACAO_CLIENTE } = await import('../../lib/clientes/gestao-cliente.ts');
const {
  MENSAGEM_SEM_ACESSO_A_CLIENTES,
  MENSAGEM_SEM_PERMISSAO_EDITAR_CLIENTE,
  MENSAGEM_EMPRESA_SEM_IDENTIFICACAO,
  mensagemRecusaCliente,
} = await import('../../lib/clientes/fluxo-cliente.ts');
const { MENSAGEM_SEM_LEITURA } = await import('../../lib/crm/borda-painel.ts');
const { fichaDoInteressado } = await import('../../lib/crm/ficha-interessado.ts');
const { fichaDoCliente } = await import('../../lib/clientes/ficha-cliente.ts');
const acoesLead = await import('../../app/admin/interessados/acoes.ts');
const acoesCliente = await import('../../app/admin/clientes/acoes.ts');

definirEscritor(() => {});

const COFRE = 'flex_csrf_painel';
const AGORA = '2026-11-26T10:00:00.000Z';

type Operador = { cookies: Record<string, string>; userId: string; sessaoId: string };

before(() => {
  aplicarMigracoes(banco(), 'migrations');
});

beforeEach(() => {
  const db = banco();
  // Ordem importa: filha antes de mãe, por causa das chaves estrangeiras.
  for (const tabela of [
    'audit_log',
    'organization_status_transicoes',
    'organization_contatos',
    'lead_contatos',
    'leads',
    'sessions',
    'memberships',
    'users',
    'organizations',
  ]) {
    db.run(`DELETE FROM ${tabela}`);
  }
  // Os papéis voltam ao que a migração semeou: dois testes revogam uma
  // permissão para alcançar a frase de recusa que nenhum papel semeado produz.
  db.run(`INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
          VALUES ('rol_comercial', 'per_cliente_editar'), ('rol_comercial', 'per_cliente_ler'),
                 ('rol_suporte', 'per_cliente_ler')`);
});

let sequencia = 0;

/** Operador do Painel com sessão e cofre de CSRF emitidos. */
function operador(sufixo: string, papel = 'rol_admin_master'): Operador {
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

/** Sessão da Central, para provar que ela não alcança o Painel. */
function cliente(organizacao: string): Operador {
  const db = banco();
  const userId = 'usr_da_empresa';
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'CLIENTE', 'Pessoa da empresa', 'pessoa@empresa.test', 'h', ?, ?)`,
    [userId, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES ('mem_da_empresa', ?, ?, 'rol_cli_admin', 1, ?, ?)`,
    [userId, organizacao, AGORA, AGORA],
  );
  const { token, sessao } = criarSessao(db, {
    userId,
    escopo: 'CLIENTE',
    organizationId: organizacao,
  });
  prepararRequisicao({ cookies: { [NOME_COOKIE.CLIENTE]: token } });
  rotacionarCsrfParaSessao('CENTRAL', sessao.id);
  const cofre = cookieGravado('flex_csrf_central');
  assert.ok(cofre?.value, 'o cofre de CSRF da Central não foi emitido');
  return {
    cookies: { [NOME_COOKIE.CLIENTE]: token, [COFRE]: cofre.value },
    userId,
    sessaoId: sessao.id,
  };
}

type Cadastro = { organizacao: string; leadId: string };

/**
 * Empresa com cadastro, no estado em que a promoção acontece.
 *
 * A organização nasce `PROSPECT` porque a migração `012` recusa organização que
 * nasça em outro estado. O lead nasce `GANHO` com protocolo e `enviado_em`, que
 * a restrição da tabela cobra em todo status que não seja rascunho.
 */
function cadastro(opcoes: { status?: string; contatos?: number } = {}): Cadastro {
  const { status = 'GANHO', contatos = 2 } = opcoes;
  const db = banco();
  sequencia += 1;
  const organizacao = `org_${sequencia}`;
  const leadId = `led_${sequencia}`;
  const cnpj = `2222222200019${sequencia}`;

  db.run(
    `INSERT INTO organizations (id, razao_social, cnpj, status, status_em, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'PROSPECT', ?, ?, ?)`,
    [organizacao, `Beta Leilões ${sequencia} Ltda`, cnpj, AGORA, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO leads (id, organization_id, status, status_em, protocolo, enviado_em,
                        razao_social, nome_fantasia, cnpj, cep, logradouro, numero, bairro,
                        cidade, uf, email_geral, telefone_geral,
                        representante_nome, representante_cargo, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Beta', ?, '80010000', 'Rua das Flores', '120', 'Centro',
             'Curitiba', 'PR', 'contato@beta.test', '4133221100',
             'Ana Pereira', 'Sócia', ?, ?)`,
    [
      leadId,
      organizacao,
      status,
      AGORA,
      `FX-2026-${String(1000 + sequencia)}`,
      AGORA,
      `Beta Leilões ${sequencia} Ltda`,
      cnpj,
      AGORA,
      AGORA,
    ],
  );

  const tipos = ['COMERCIAL', 'FINANCEIRO', 'TECNICO'];
  for (let i = 0; i < contatos; i += 1) {
    db.run(
      `INSERT INTO lead_contatos (id, organization_id, lead_id, tipo, nome, email,
                                  criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `lct_${sequencia}_${i}`,
        organizacao,
        leadId,
        tipos[i] ?? 'OUTRO',
        `Contato ${i} da ${sequencia}`,
        `c${i}@beta.test`,
        AGORA,
        AGORA,
      ],
    );
  }

  return { organizacao, leadId };
}

/**
 * Empresa já promovida, pelo caminho de verdade.
 *
 * Escrever `cliente_desde` à mão seria mais curto e produziria um estado que a
 * produção nunca produz — foi o defeito do apoio da tarefa 3.9b, achado na
 * revisão independente. Aqui a massa passa pela Server Action, como a tela.
 */
async function promovida(opcoes: { contatos?: number } = {}): Promise<Cadastro> {
  const alvo = cadastro(opcoes);
  const op = operador(`promotor_${sequencia}`);
  const estado = await promover({ op, leadId: alvo.leadId });
  assert.equal(estado.salvo, true, `a massa não promoveu: ${String(estado.erro)}`);
  return alvo;
}

function formulario(campos: Record<string, string>): FormData {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
}

type Estado = {
  salvo?: boolean;
  semMudanca?: boolean;
  erro?: string;
  campos?: Record<string, string>;
  observacao?: string;
};

async function promover({
  op,
  leadId,
  csrf,
}: {
  op: Operador;
  leadId: string;
  csrf?: string | null;
}): Promise<Estado> {
  prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
  const token = csrf === null ? undefined : (csrf ?? op.cookies[COFRE]);
  return (await acoesLead.promoverInteressadoACliente(
    {},
    formulario({ ...(token ? { _csrf: token } : {}), [CAMPO.lead]: leadId }),
  )) as Estado;
}

async function mudarEstado({
  op,
  organizacao,
  destino,
  motivo,
  nota,
  csrf,
}: {
  op: Operador;
  organizacao: string;
  destino: string;
  motivo?: string;
  nota?: string;
  csrf?: string | null;
}): Promise<Estado> {
  prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
  const token = csrf === null ? undefined : (csrf ?? op.cookies[COFRE]);
  return (await acoesCliente.mudarEstadoDoCliente(
    {},
    formulario({
      ...(token ? { _csrf: token } : {}),
      [CAMPO_ESTADO_CLIENTE.organizacao]: organizacao,
      [CAMPO_ESTADO_CLIENTE.destino]: destino,
      ...(motivo === undefined ? {} : { [CAMPO_ESTADO_CLIENTE.motivo]: motivo }),
      ...(nota === undefined ? {} : { [CAMPO_ESTADO_CLIENTE.notaInterna]: nota }),
    }),
  )) as Estado;
}

function empresa(organizacao: string) {
  return banco().one<{
    status: string;
    cliente_desde: string | null;
    lead_origem_id: string | null;
    razao_social: string;
    cidade: string | null;
  }>(
    `SELECT status, cliente_desde, lead_origem_id, razao_social, cidade
       FROM organizations WHERE id = ?`,
    [organizacao],
  );
}

function transicoes(organizacao: string) {
  return banco().query<{ de: string; para: string; motivo: string | null; nota_interna: string | null; ator_user_id: string | null }>(
    `SELECT de, para, motivo, nota_interna, ator_user_id
       FROM organization_status_transicoes WHERE organization_id = ?
      ORDER BY ocorrido_em, id`,
    [organizacao],
  );
}

function trilha(organizacao: string, acao: string) {
  return banco().query<{
    acao: string;
    campo: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    detalhe: string | null;
    ator_user_id: string | null;
  }>(
    `SELECT acao, campo, valor_anterior, valor_novo, detalhe, ator_user_id
       FROM audit_log WHERE organization_id = ? AND acao = ? ORDER BY ocorrido_em, id`,
    [organizacao, acao],
  );
}

/** Contexto de leitura do operador, para chamar a leitura como a página faz. */
function contextoDe(op: Operador) {
  const sessao = banco().one<Record<string, unknown>>('SELECT * FROM sessions WHERE id = ?', [
    op.sessaoId,
  ]);
  assert.ok(sessao, 'a sessão do operador desapareceu');
  return contextoDaSessao(banco(), sessao as never);
}

// ---------------------------------------------------------------------------
// Promoção
// ---------------------------------------------------------------------------

describe('promover o interessado ganho a cliente', () => {
  test('a ficha de cliente passa a existir, com os dados e os contatos do cadastro', async () => {
    const alvo = cadastro({ contatos: 2 });
    const op = operador('master');

    const estado = await promover({ op, leadId: alvo.leadId });

    assert.equal(estado.erro, undefined, estado.erro);
    assert.equal(estado.salvo, true);

    const org = empresa(alvo.organizacao);
    assert.ok(org?.cliente_desde, 'a empresa não ficou marcada como cliente');
    assert.equal(org?.lead_origem_id, alvo.leadId);
    // O endereço do cadastro foi copiado: é o que a promoção serve para fazer.
    assert.equal(org?.cidade, 'Curitiba');

    const contatos = banco().query<{ tipo: string }>(
      'SELECT tipo FROM organization_contatos WHERE organization_id = ? ORDER BY tipo',
      [alvo.organizacao],
    );
    assert.deepEqual(
      contatos.map((c) => c.tipo),
      ['COMERCIAL', 'FINANCEIRO'],
    );

    assert.equal(trilha(alvo.organizacao, ACAO_CLIENTE.promovido).length, 1);

    // `registrarAlteracao` grava **uma linha por campo** que a ficha ganhou, e
    // é isso que responde depois "de onde veio este endereço". O par que
    // interessa aqui é o de `cliente_desde`: a seção 2 pede valor anterior e
    // valor novo de toda alteração relevante, e "quando esta empresa virou
    // cliente" é das mais relevantes que existem na ficha.
    const alteracoes = trilha(alvo.organizacao, ACAO_CLIENTE.fichaAtualizada);
    const marca = alteracoes.find((l) => l.campo === 'cliente_desde');
    assert.ok(marca, 'a trilha não registrou quando a empresa virou cliente');
    assert.equal(marca?.valor_anterior, null);
    assert.equal(marca?.valor_novo, org?.cliente_desde);
    assert.ok(
      alteracoes.some((l) => l.campo === 'cidade' && l.valor_novo === 'Curitiba'),
      'a trilha não registrou de onde veio o endereço',
    );
  });

  test('promover NÃO muda o estado e NÃO libera acesso nenhum', async () => {
    const alvo = cadastro();
    const op = operador('master');

    const estado = await promover({ op, leadId: alvo.leadId });

    assert.equal(estado.salvo, true);
    // As duas afirmações da seção 2, em asserção e não em comentário.
    assert.equal(empresa(alvo.organizacao)?.status, 'PROSPECT');
    assert.equal(transicoes(alvo.organizacao).length, 0);
    // E a tela diz isso depois do clique, no mesmo aviso do sucesso.
    assert.match(String(estado.observacao), /Prospect/);
    assert.match(String(estado.observacao), /provisionamento/);
  });

  test('a segunda promoção é recusada e não regrava a ficha', async () => {
    const alvo = cadastro();
    const op = operador('master');

    await promover({ op, leadId: alvo.leadId });
    // A equipe corrige a ficha depois de promover: é exatamente o que a
    // segunda promoção apagaria se sobrescrevesse.
    banco().run('UPDATE organizations SET cidade = ? WHERE id = ?', [
      'Londrina',
      alvo.organizacao,
    ]);

    const segunda = await promover({ op, leadId: alvo.leadId });

    assert.equal(segunda.salvo, undefined);
    assert.equal(segunda.erro, mensagemRecusaCliente('ja_promovido'));
    assert.equal(empresa(alvo.organizacao)?.cidade, 'Londrina');
    assert.equal(trilha(alvo.organizacao, ACAO_CLIENTE.promovido).length, 1);
  });

  test('cadastro que não está em Ganho não vira cliente', async () => {
    const alvo = cadastro({ status: 'NEGOCIACAO' });
    const op = operador('master');

    const estado = await promover({ op, leadId: alvo.leadId });

    assert.equal(estado.erro, mensagemRecusaCliente('lead_nao_ganho'));
    assert.equal(empresa(alvo.organizacao)?.cliente_desde, null);
    assert.equal(trilha(alvo.organizacao, ACAO_CLIENTE.promovido).length, 0);
  });

  test('sem o campo de CSRF a promoção é recusada e nada é gravado', async () => {
    const alvo = cadastro();
    const op = operador('semcsrf');

    const estado = await promover({ op, leadId: alvo.leadId, csrf: null });

    assert.ok(estado.erro, 'a recusa não trouxe mensagem');
    assert.equal(empresa(alvo.organizacao)?.cliente_desde, null);
  });

  test('o token de CSRF de outra sessão não vale', async () => {
    const alvo = cadastro();
    const op = operador('dono');
    const outro = operador('intruso');

    const estado = await promover({ op, leadId: alvo.leadId, csrf: outro.cookies[COFRE] });

    assert.ok(estado.erro);
    assert.equal(empresa(alvo.organizacao)?.cliente_desde, null);
  });

  test('o Comercial promove: é o papel que cuida do ciclo comercial', async () => {
    const alvo = cadastro();
    const op = operador('comercial', 'rol_comercial');

    const estado = await promover({ op, leadId: alvo.leadId });

    assert.equal(estado.salvo, true, estado.erro);
    assert.ok(empresa(alvo.organizacao)?.cliente_desde);
  });

  test('quem tem lead.editar e não tem cliente.editar é recusado, e a frase manda pedir a permissão de cliente', async () => {
    const alvo = cadastro();
    // Nenhum papel semeado tem `lead.editar` sem `cliente.editar`, então a
    // permissão é revogada do Comercial: é a única forma de alcançar esta
    // recusa sem inventar um papel de laboratório.
    banco().run(
      `DELETE FROM role_permissions
        WHERE role_id = 'rol_comercial' AND permission_id = 'per_cliente_editar'`,
    );
    const op = operador('comercial_sem_cliente', 'rol_comercial');

    const estado = await promover({ op, leadId: alvo.leadId });

    assert.match(String(estado.erro), /editar clientes/);
    assert.equal(empresa(alvo.organizacao)?.cliente_desde, null);
  });

  /**
   * Nenhum papel semeado tem `cliente.editar` sem `cliente.ler`, e por isso
   * esta combinação passou despercebida: a regra lê a ficha antes de
   * escrevê-la, e essa leitura **levanta** sem `cliente.ler`. Sem a guarda, a
   * Server Action rejeitava, o componente caía no `catch` de rede e mostrava
   * "a requisição não chegou ao servidor" — frase falsa, porque chegou.
   * Achado na revisão independente; vira alcançável quando houver tela de
   * permissão.
   */
  test('promover sem cliente.ler devolve frase, e não exceção', async () => {
    const alvo = cadastro();
    banco().run(
      `DELETE FROM role_permissions
        WHERE role_id = 'rol_comercial' AND permission_id = 'per_cliente_ler'`,
    );
    const op = operador('comercial_sem_leitura', 'rol_comercial');

    const estado = await promover({ op, leadId: alvo.leadId });

    assert.equal(estado.erro, MENSAGEM_SEM_ACESSO_A_CLIENTES);
    assert.equal(empresa(alvo.organizacao)?.cliente_desde, null);
  });

  test('o Suporte não promove, e ouve que falta a permissão de ver interessados', async () => {
    const alvo = cadastro();
    const op = operador('suporte', 'rol_suporte');

    const estado = await promover({ op, leadId: alvo.leadId });

    // `lead.ler` falta antes de `cliente.editar`, e é essa que a frase aponta:
    // mandar pedir a permissão errada é defeito já corrigido duas vezes.
    assert.equal(estado.erro, MENSAGEM_SEM_LEITURA);
    assert.equal(empresa(alvo.organizacao)?.cliente_desde, null);
  });

  test('a sessão da Central não promove a própria empresa', async () => {
    const alvo = cadastro();
    const pessoa = cliente(alvo.organizacao);

    const estado = await promover({ op: pessoa, leadId: alvo.leadId });

    assert.ok(estado.erro, 'a sessão de cliente não foi recusada');
    assert.equal(empresa(alvo.organizacao)?.cliente_desde, null);
  });

  test('lead inexistente recebe a frase de fora de alcance, sem dizer se o id existe', async () => {
    const op = operador('master');

    const estado = await promover({ op, leadId: 'led_inventado' });

    assert.equal(estado.erro, mensagemRecusaCliente('lead_inexistente'));
  });

  test('a ficha do interessado passa a dizer que a empresa é cliente', async () => {
    const alvo = cadastro();
    const op = operador('master');

    const antes = fichaDoInteressado(banco(), contextoDe(op), alvo.leadId);
    assert.equal(antes?.empresaPromovidaEm, null);
    assert.equal(antes?.empresaPromovidaDeOutroCadastro, false);

    await promover({ op, leadId: alvo.leadId });

    const depois = fichaDoInteressado(banco(), contextoDe(op), alvo.leadId);
    assert.ok(depois?.empresaPromovidaEm, 'a ficha não soube da promoção');
    assert.equal(depois?.empresaPromovidaDeOutroCadastro, false);
  });

  test('promoção vinda de outro cadastro da mesma empresa é dita como tal', async () => {
    const alvo = cadastro();
    const op = operador('master');
    await promover({ op, leadId: alvo.leadId });

    // Segundo cadastro da mesma empresa: acontece quando a empresa volta a se
    // cadastrar. A ficha de cliente existe, mas não veio deste cadastro.
    const db = banco();
    db.run(
      `INSERT INTO leads (id, organization_id, status, status_em, protocolo, enviado_em,
                          razao_social, cnpj, criado_em, atualizado_em)
       VALUES ('led_segundo', ?, 'GANHO', ?, 'FX-2026-9999', ?, 'Beta Leilões Ltda',
               (SELECT cnpj FROM organizations WHERE id = ?), ?, ?)`,
      [alvo.organizacao, AGORA, AGORA, alvo.organizacao, AGORA, AGORA],
    );

    const ficha = fichaDoInteressado(db, contextoDe(op), 'led_segundo');
    assert.ok(ficha?.empresaPromovidaEm);
    assert.equal(ficha?.empresaPromovidaDeOutroCadastro, true);
  });
});

// ---------------------------------------------------------------------------
// Estado do cliente
// ---------------------------------------------------------------------------

describe('mudar o estado do cliente', () => {
  test('a implantação começa, com histórico e trilha', async () => {
    const alvo = await promovida();
    const op = operador('master');

    const estado = await mudarEstado({
      op,
      organizacao: alvo.organizacao,
      destino: 'EM_IMPLANTACAO',
      nota: 'Ambiente pedido ao time técnico.',
    });

    assert.equal(estado.erro, undefined, estado.erro);
    assert.equal(estado.salvo, true);
    assert.equal(empresa(alvo.organizacao)?.status, 'EM_IMPLANTACAO');

    const historico = transicoes(alvo.organizacao);
    assert.equal(historico.length, 1);
    assert.equal(historico[0]?.de, 'PROSPECT');
    assert.equal(historico[0]?.para, 'EM_IMPLANTACAO');
    assert.equal(historico[0]?.nota_interna, 'Ambiente pedido ao time técnico.');
    assert.equal(historico[0]?.ator_user_id, op.userId);

    const linhas = trilha(alvo.organizacao, ACAO_CLIENTE.statusAlterado);
    assert.equal(linhas.length, 1);
    assert.equal(linhas[0]?.valor_anterior, 'PROSPECT');
    assert.equal(linhas[0]?.valor_novo, 'EM_IMPLANTACAO');
  });

  test('empresa que nunca foi promovida não sai de Prospect', async () => {
    const alvo = cadastro();
    const op = operador('master');

    const estado = await mudarEstado({
      op,
      organizacao: alvo.organizacao,
      destino: 'EM_IMPLANTACAO',
    });

    assert.equal(estado.erro, mensagemRecusaCliente('cliente_nao_promovido'));
    assert.equal(empresa(alvo.organizacao)?.status, 'PROSPECT');
    assert.equal(transicoes(alvo.organizacao).length, 0);
  });

  test('transição que o mapa não permite é recusada no campo do destino', async () => {
    const alvo = await promovida();
    const op = operador('master');

    // PROSPECT vai para EM_IMPLANTACAO ou ENCERRADO. Nunca direto para ATIVO:
    // quem não tem ambiente de pé não está ativo.
    const estado = await mudarEstado({ op, organizacao: alvo.organizacao, destino: 'ATIVO' });

    assert.equal(
      estado.campos?.[CAMPO_ESTADO_CLIENTE.destino],
      mensagemRecusaCliente('transicao_invalida'),
    );
    assert.equal(empresa(alvo.organizacao)?.status, 'PROSPECT');
  });

  /**
   * A conferência de catálogo existe nos dois lados: na borda, para que o
   * texto cru do formulário não entre num campo tipado como `StatusCliente`; e
   * na regra, que é onde a garantia mora. Então este teste **não** prova qual
   * dos dois recusou — tirar a da borda deixa a suíte verde, e está certo que
   * deixe. O que ele prova é o que a tela recebe: a recusa pendurada no campo
   * do destino, e não como aviso geral solto.
   */
  test('destino fora do catálogo é recusado no campo do destino', async () => {
    const alvo = await promovida();
    const op = operador('master');

    const estado = await mudarEstado({
      op,
      organizacao: alvo.organizacao,
      destino: 'LIBERADO_NO_LEILAO',
    });

    assert.equal(
      estado.campos?.[CAMPO_ESTADO_CLIENTE.destino],
      mensagemRecusaCliente('status_invalido'),
    );
    assert.equal(transicoes(alvo.organizacao).length, 0);
  });

  test('pedir o estado que já vale não grava nada e não diz "gravado"', async () => {
    const alvo = await promovida();
    const op = operador('master');

    const estado = await mudarEstado({ op, organizacao: alvo.organizacao, destino: 'PROSPECT' });

    assert.equal(estado.semMudanca, true);
    assert.equal(estado.salvo, undefined);
    assert.equal(transicoes(alvo.organizacao).length, 0);
    assert.equal(trilha(alvo.organizacao, ACAO_CLIENTE.statusAlterado).length, 0);
  });

  test('suspender sem motivo é recusado no campo do motivo', async () => {
    const alvo = await promovida();
    const op = operador('master');
    await mudarEstado({ op, organizacao: alvo.organizacao, destino: 'EM_IMPLANTACAO' });
    await mudarEstado({ op, organizacao: alvo.organizacao, destino: 'ATIVO' });

    const semMotivo = await mudarEstado({
      op,
      organizacao: alvo.organizacao,
      destino: 'SUSPENSO',
    });

    assert.equal(
      semMotivo.campos?.[CAMPO_ESTADO_CLIENTE.motivo],
      mensagemRecusaCliente('motivo_obrigatorio'),
    );
    assert.equal(empresa(alvo.organizacao)?.status, 'ATIVO');

    const comMotivo = await mudarEstado({
      op,
      organizacao: alvo.organizacao,
      destino: 'SUSPENSO',
      motivo: 'Três mensalidades em aberto.',
      nota: 'Financeiro já tentou contato duas vezes.',
    });

    assert.equal(comMotivo.salvo, true, comMotivo.erro);
    assert.equal(empresa(alvo.organizacao)?.status, 'SUSPENSO');

    const ultima = transicoes(alvo.organizacao).at(-1);
    assert.equal(ultima?.para, 'SUSPENSO');
    // O motivo é o texto que a empresa lê na Central; a nota é da equipe.
    assert.equal(ultima?.motivo, 'Três mensalidades em aberto.');
    assert.equal(ultima?.nota_interna, 'Financeiro já tentou contato duas vezes.');
  });

  test('motivo acima do limite é recusado no campo, e nada é gravado', async () => {
    const alvo = await promovida();
    const op = operador('master');
    await mudarEstado({ op, organizacao: alvo.organizacao, destino: 'EM_IMPLANTACAO' });

    const estado = await mudarEstado({
      op,
      organizacao: alvo.organizacao,
      destino: 'SUSPENSO',
      motivo: 'x'.repeat(LIMITE_MOTIVO_STATUS + 1),
    });

    assert.equal(
      estado.campos?.[CAMPO_ESTADO_CLIENTE.motivo],
      mensagemRecusaCliente('motivo_longo'),
    );
    assert.equal(empresa(alvo.organizacao)?.status, 'EM_IMPLANTACAO');
  });

  test('nota interna acima do limite é recusada no campo dela', async () => {
    const alvo = await promovida();
    const op = operador('master');

    const estado = await mudarEstado({
      op,
      organizacao: alvo.organizacao,
      destino: 'EM_IMPLANTACAO',
      nota: 'y'.repeat(LIMITE_NOTA_INTERNA + 1),
    });

    assert.equal(
      estado.campos?.[CAMPO_ESTADO_CLIENTE.notaInterna],
      mensagemRecusaCliente('nota_longa'),
    );
    assert.equal(empresa(alvo.organizacao)?.status, 'PROSPECT');
  });

  test('sem o campo de CSRF o estado não muda', async () => {
    const alvo = await promovida();
    const op = operador('semcsrf');

    const estado = await mudarEstado({
      op,
      organizacao: alvo.organizacao,
      destino: 'EM_IMPLANTACAO',
      csrf: null,
    });

    assert.ok(estado.erro, 'a recusa não trouxe mensagem');
    assert.equal(empresa(alvo.organizacao)?.status, 'PROSPECT');
  });

  test('o Suporte abre a carteira e não muda o estado', async () => {
    const alvo = await promovida();
    const op = operador('suporte', 'rol_suporte');

    const estado = await mudarEstado({
      op,
      organizacao: alvo.organizacao,
      destino: 'EM_IMPLANTACAO',
    });

    assert.equal(estado.erro, MENSAGEM_SEM_PERMISSAO_EDITAR_CLIENTE);
    assert.equal(empresa(alvo.organizacao)?.status, 'PROSPECT');
  });

  test('quem não abre a carteira ouve a frase da carteira, não a de editar', async () => {
    const alvo = await promovida();
    banco().run(
      `DELETE FROM role_permissions
        WHERE role_id = 'rol_suporte' AND permission_id = 'per_cliente_ler'`,
    );
    const op = operador('suporte_sem_carteira', 'rol_suporte');

    const estado = await mudarEstado({
      op,
      organizacao: alvo.organizacao,
      destino: 'EM_IMPLANTACAO',
    });

    assert.equal(estado.erro, MENSAGEM_SEM_ACESSO_A_CLIENTES);
  });

  test('a sessão da Central não muda o estado da própria empresa', async () => {
    const alvo = await promovida();
    const pessoa = cliente(alvo.organizacao);

    const estado = await mudarEstado({
      op: pessoa,
      organizacao: alvo.organizacao,
      destino: 'ATIVO',
    });

    assert.ok(estado.erro, 'a sessão de cliente não foi recusada');
    assert.equal(empresa(alvo.organizacao)?.status, 'PROSPECT');
    assert.equal(transicoes(alvo.organizacao).length, 0);
  });

  test('pedido sem empresa é recusado antes de qualquer leitura', async () => {
    const op = operador('master');

    const estado = await mudarEstado({ op, organizacao: '', destino: 'EM_IMPLANTACAO' });

    assert.equal(estado.erro, MENSAGEM_EMPRESA_SEM_IDENTIFICACAO);
  });

  test('empresa inexistente recebe a frase de fora de alcance', async () => {
    const op = operador('master');

    const estado = await mudarEstado({
      op,
      organizacao: 'org_inventada',
      destino: 'EM_IMPLANTACAO',
    });

    assert.equal(estado.erro, mensagemRecusaCliente('cliente_inexistente'));
  });

  test('a ficha do cliente devolve os destinos de agora depois da mudança', async () => {
    const alvo = await promovida();
    const op = operador('master');

    const antes = fichaDoCliente(banco(), contextoDe(op), alvo.organizacao);
    assert.deepEqual(antes?.transicoesValidas, ['EM_IMPLANTACAO', 'ENCERRADO']);
    assert.equal(antes?.acessoAoProdutoBloqueado, true);

    await mudarEstado({ op, organizacao: alvo.organizacao, destino: 'EM_IMPLANTACAO' });
    await mudarEstado({ op, organizacao: alvo.organizacao, destino: 'ATIVO' });

    const depois = fichaDoCliente(banco(), contextoDe(op), alvo.organizacao);
    assert.equal(depois?.status, 'ATIVO');
    assert.deepEqual(depois?.transicoesValidas, ['SUSPENSO', 'ENCERRADO']);
    // ATIVO não bloqueia por estado — e continua não liberando nada por si.
    assert.equal(depois?.acessoAoProdutoBloqueado, false);
    assert.equal(depois?.historicoStatus.length, 2);
  });
});
