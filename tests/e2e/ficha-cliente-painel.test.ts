/**
 * Ponta a ponta das telas de cliente (tarefa 3.9b; seções 6.3, 6.6 e 8).
 *
 * `tests/clientes/ficha-cliente.test.ts` e `tests/clientes/cpf-representante.test.ts`
 * já cobrem a regra: recorte por organização, bloco restrito com motivo, a
 * trilha da revelação e as duas permissões que ela cobra. O que se exercita aqui
 * é a **costura** da tela — o par cookie/campo de CSRF numa Server Action de
 * verdade, a sessão lida dos cookies, e a leitura que a página desenha.
 *
 * Quatro casos valem mais que os outros:
 *
 *  - **o CPF não está na página**: o que a ficha monta traz máscara, e o número
 *    inteiro só aparece na resposta da ação (D-169). O teste serializa a ficha
 *    inteira e procura os onze dígitos ali dentro;
 *  - **Suporte abre a ficha e não abre o número**: `cliente.ler` é dos cinco
 *    papéis da Flex e `documento.sensivel.ler` não é. A recusa é testada com
 *    papel semeado, não com permissão de laboratório;
 *  - **restrição não é ausência**: sem `lead.ler`, a ficha diz que há cadastro de
 *    origem e que o perfil não o abre (`cadastroRestrito`), em vez de deixar a
 *    tela afirmar que a empresa não veio da landing;
 *  - **a sessão da Central não chega aqui**: cookie de cliente não é cookie de
 *    Painel, e nenhum cliente revela CPF de ninguém.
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
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-cliente-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e-cliente.sqlite');

import '../ajuda/next-falso.ts';
import { cookieGravado, prepararRequisicao } from '../ajuda/contexto-next.ts';

const { banco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { criarSessao } = await import('../../lib/auth/sessao.ts');
const { rotacionarCsrfParaSessao } = await import('../../lib/auth/servidor.ts');
const { contextoDaSessao } = await import('../../lib/tenant/contexto.ts');
const { CAMPO_CPF } = await import('../../lib/clientes/estados-cpf.ts');
const { ACAO_CPF_REPRESENTANTE } = await import('../../lib/clientes/cpf-representante.ts');
const {
  MENSAGEM_SEM_ACESSO_A_CLIENTES,
  MENSAGEM_SEM_PERMISSAO_CPF,
} = await import('../../lib/clientes/fluxo-cpf.ts');
const { MENSAGEM_SESSAO_PAINEL } = await import('../../lib/painel/porteiro.ts');
const { fichaDoCliente } = await import('../../lib/clientes/ficha-cliente.ts');
const { carteiraDeClientes, filtroDaCarteira } = await import('../../lib/clientes/carteira.ts');
const { navegacaoDoPainel } = await import('../../components/painel/navegacao.ts');
const acoes = await import('../../app/admin/clientes/acoes.ts');

definirEscritor(() => {});

const COFRE = 'flex_csrf_painel';
const AGORA = '2026-11-26T10:00:00.000Z';
/** CPF válido pelo dígito verificador: a gravação o exige. */
const CPF = '52998224725';
const CPF_MASCARA = '***.982.247-**';

type Operador = {
  cookies: Record<string, string>;
  userId: string;
  sessaoId: string;
};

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
    'leads',
    'sessions',
    'memberships',
    'users',
    'organizations',
  ]) {
    db.run(`DELETE FROM ${tabela}`);
  }
  // O papel volta ao que a migração semeou: um dos testes revoga `cliente.ler`
  // do Suporte para alcançar a outra mensagem de recusa.
  db.run(`INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
          VALUES ('rol_suporte', 'per_cliente_ler')`);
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
  const userId = 'usr_cliente';
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'CLIENTE', 'Cliente', 'cliente@empresa.test', 'h', ?, ?)`,
    [userId, AGORA, AGORA],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES ('mem_cliente', ?, ?, 'rol_cli_admin', 1, ?, ?)`,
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

type Empresa = { id: string; leadId: string | null };

/**
 * Empresa cliente, com ou sem cadastro de origem.
 *
 * Nasce `PROSPECT` porque a migração `012` recusa organização que nasce em
 * outro estado, e é promovida por `cliente_desde` — que é o que a carteira
 * exige. O estado em si não entra em nenhum destes testes.
 */
function empresa(opcoes: { comCadastro?: boolean; comCpf?: boolean; promovida?: boolean } = {}): Empresa {
  const { comCadastro = true, comCpf = true, promovida = true } = opcoes;
  const db = banco();
  sequencia += 1;
  const id = `org_${sequencia}`;
  db.run(
    `INSERT INTO organizations (id, razao_social, nome_fantasia, cnpj, status, status_em,
                                cidade, uf, representante_nome, criado_em, atualizado_em)
     VALUES (?, ?, 'Alfa Leilões', ?, 'PROSPECT', ?, 'Curitiba', 'PR', 'Ana Pereira', ?, ?)`,
    [id, `Alfa Leilões ${sequencia} Ltda`, `1111111100019${sequencia}`, AGORA, AGORA, AGORA],
  );

  let leadId: string | null = null;
  if (comCadastro) {
    leadId = `led_${sequencia}`;
    db.run(
      // `enviado_em` e `protocolo` juntos: a restrição da tabela cobra os dois
      // em qualquer status que não seja rascunho.
      `INSERT INTO leads (id, organization_id, status, status_em, protocolo, enviado_em,
                          razao_social, cnpj,
                          representante_nome, representante_cpf, criado_em, atualizado_em)
       VALUES (?, ?, 'GANHO', ?, ?, ?, ?, ?, 'Ana Pereira', ?, ?, ?)`,
      [
        leadId,
        id,
        AGORA,
        `FX-2026-${String(sequencia).padStart(4, '0')}`,
        AGORA,
        `Alfa Leilões ${sequencia} Ltda`,
        `1111111100019${sequencia}`,
        comCpf ? CPF : null,
        AGORA,
        AGORA,
      ],
    );
  }

  // `lead_origem_id` e `cliente_desde` são escritos **juntos**, e só na
  // promoção (`promoverLeadACliente`). Escrever o vínculo sem a promoção, como
  // a primeira versão deste apoio fazia, é um estado que a produção nunca
  // produz — e foi por isso que passou despercebido que empresa não promovida
  // chega à ficha sem cadastro de origem. Achado na revisão independente.
  if (promovida) {
    db.run('UPDATE organizations SET cliente_desde = ?, lead_origem_id = ? WHERE id = ?', [
      AGORA,
      leadId,
      id,
    ]);
  }

  return { id, leadId };
}

/** Contexto de leitura do operador, para chamar a leitura como a página faz. */
function contextoDe(op: Operador) {
  const sessao = banco().one<Record<string, unknown>>('SELECT * FROM sessions WHERE id = ?', [
    op.sessaoId,
  ]);
  assert.ok(sessao, 'a sessão do operador desapareceu');
  return contextoDaSessao(banco(), sessao as never);
}

function formulario(campos: Record<string, string>): FormData {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
}

type Estado = { cpf?: string; erro?: string; tentativa?: number };

async function revelar({
  op,
  organizacao,
  csrf,
}: {
  op: Operador;
  organizacao: string;
  csrf?: string | null;
}): Promise<Estado> {
  prepararRequisicao({ cookies: op.cookies, ip: '203.0.113.9' });
  const token = csrf === null ? undefined : (csrf ?? op.cookies[COFRE]);
  return (await acoes.revelarCpfDoCliente(
    {},
    formulario({
      ...(token ? { _csrf: token } : {}),
      [CAMPO_CPF.organizacao]: organizacao,
    }),
  )) as Estado;
}

function trilhaDaRevelacao(organizacao: string) {
  return banco().query<{ acao: string; valor_anterior: string | null; valor_novo: string | null; detalhe: string | null; ator_user_id: string | null }>(
    `SELECT acao, valor_anterior, valor_novo, detalhe, ator_user_id
       FROM audit_log WHERE acao = ? AND organization_id = ? ORDER BY ocorrido_em`,
    [ACAO_CPF_REPRESENTANTE, organizacao],
  );
}

// ---------------------------------------------------------------------------

describe('revelação do CPF pela ficha do cliente', () => {
  test('o administrador master recebe o número inteiro e a leitura fica na trilha', async () => {
    const alvo = empresa();
    const op = operador('master');

    const estado = await revelar({ op, organizacao: alvo.id });

    assert.equal(estado.erro, undefined, estado.erro);
    assert.equal(estado.cpf, '529.982.247-25');

    const trilha = trilhaDaRevelacao(alvo.id);
    assert.equal(trilha.length, 1);
    assert.equal(trilha[0]?.ator_user_id, op.userId);
    // O número **não** entra na trilha: o que ela guarda é o fato da leitura.
    assert.equal(trilha[0]?.valor_anterior, null);
    assert.equal(trilha[0]?.valor_novo, null);
    assert.ok(!(trilha[0]?.detalhe ?? '').includes(CPF), 'o CPF inteiro vazou para o detalhe');
    assert.ok((trilha[0]?.detalhe ?? '').includes('FICHA_CLIENTE'), 'a origem não foi registrada');
  });

  test('revelar duas vezes grava duas linhas de trilha', async () => {
    const alvo = empresa();
    const op = operador('duas');

    await revelar({ op, organizacao: alvo.id });
    const segunda = await revelar({ op, organizacao: alvo.id });

    assert.equal(segunda.cpf, '529.982.247-25');
    // "Quantas vezes este CPF foi aberto" é a pergunta que a auditoria faz: a
    // tela chama a ação de novo em vez de reexibir o número guardado.
    assert.equal(trilhaDaRevelacao(alvo.id).length, 2);
  });

  test('sem o campo de CSRF a ação recusa e nada vai para a trilha', async () => {
    const alvo = empresa();
    const op = operador('semcsrf');

    const estado = await revelar({ op, organizacao: alvo.id, csrf: null });

    assert.equal(estado.cpf, undefined);
    assert.ok(estado.erro, 'a recusa não trouxe mensagem');
    assert.equal(trilhaDaRevelacao(alvo.id).length, 0);
  });

  test('o token de outra sessão não vale', async () => {
    const alvo = empresa();
    const op = operador('dono');
    const outro = operador('intruso');

    const estado = await revelar({ op, organizacao: alvo.id, csrf: outro.cookies[COFRE] });

    assert.equal(estado.cpf, undefined);
    assert.ok(estado.erro);
    assert.equal(trilhaDaRevelacao(alvo.id).length, 0);
  });

  test('Suporte abre a ficha e não abre o número, com a mensagem da permissão que falta', async () => {
    const alvo = empresa();
    const op = operador('suporte', 'rol_suporte');

    const estado = await revelar({ op, organizacao: alvo.id });

    assert.equal(estado.cpf, undefined);
    // A frase aponta `documento.sensivel.ler`, e não "sem permissão": mensagem
    // genérica manda a pessoa pedir a permissão errada.
    assert.equal(estado.erro, MENSAGEM_SEM_PERMISSAO_CPF);
    assert.equal(trilhaDaRevelacao(alvo.id).length, 0);
  });

  test('quem não vê a tela não pede o que a tela mostra', async () => {
    const alvo = empresa();
    const op = operador('sem_cliente', 'rol_suporte');
    // A seção 6.6 deixa a Flex editar papéis: sem `cliente.ler`, o Suporte não
    // abre ficha nenhuma — e não pode extrair CPF com o id na mão.
    banco().run(
      `DELETE FROM role_permissions WHERE role_id = 'rol_suporte' AND permission_id = 'per_cliente_ler'`,
    );

    const estado = await revelar({ op, organizacao: alvo.id });

    assert.equal(estado.cpf, undefined);
    assert.equal(estado.erro, MENSAGEM_SEM_ACESSO_A_CLIENTES);
    assert.equal(trilhaDaRevelacao(alvo.id).length, 0);
  });

  test('Financeiro revela o número, e a ficha dele mostra a máscara e o botão', () => {
    // **O papel que faltava.** FINANCEIRO tem `cliente.ler` e
    // `documento.sensivel.ler` e **não** tem `lead.ler` — é a única combinação
    // em que a permissão do CPF e a do cadastro divergem, e a ficha dizia
    // "registrado no cadastro de origem, que o seu perfil não abre" enquanto a
    // ação entregava o número. Achado na revisão independente.
    const alvo = empresa();
    const op = operador('financeiro', 'rol_financeiro');
    const ctx = contextoDe(op);

    const ficha = fichaDoCliente(banco(), ctx, alvo.id);
    assert.ok(ficha, 'a ficha não abriu para o Financeiro');
    assert.equal(ficha.representante.cpfMascarado, CPF_MASCARA);
    assert.equal(ficha.representante.cpfRevelavel, true);
    // O resto do cadastro continua fechado: o CPF é governado pela permissão
    // de documento sensível, o cadastro por `lead.ler` (D-173 e D-175).
    assert.equal(ficha.cadastroDeOrigem, null);
    assert.equal(ficha.cadastroRestrito, true);
    // E a conta da Central é dado do cadastro, não do CPF: abrir a leitura do
    // lead para o CPF não pode entregá-la de carona.
    assert.equal(ficha.representante.conta, null);
  });

  test('o que a ficha do Financeiro promete, a ação cumpre', async () => {
    const alvo = empresa();
    const op = operador('financeiro_acao', 'rol_financeiro');

    const estado = await revelar({ op, organizacao: alvo.id });

    assert.equal(estado.erro, undefined, estado.erro);
    assert.equal(estado.cpf, '529.982.247-25');
    assert.equal(trilhaDaRevelacao(alvo.id).length, 1);
  });

  test('a sessão da Central não revela CPF nenhum', async () => {
    const alvo = empresa();
    const op = cliente(alvo.id);

    const estado = await revelar({ op, organizacao: alvo.id });

    assert.equal(estado.cpf, undefined);
    // A frase exata, e não só "alguma recusa": o auxiliar `cliente()` grava o
    // segredo da Central no cofre de nome do Painel, então uma assertiva frouxa
    // continuaria verde se a conferência de **sessão** sumisse — a de CSRF
    // recusaria no lugar dela. Achado na revisão independente.
    assert.equal(estado.erro, MENSAGEM_SESSAO_PAINEL);
    assert.equal(trilhaDaRevelacao(alvo.id).length, 0);
  });

  test('empresa inexistente, sem cadastro e sem CPF têm três respostas diferentes', async () => {
    const op = operador('motivos');

    const inexistente = await revelar({ op, organizacao: 'org_que_nao_existe' });
    assert.ok(inexistente.erro?.includes('não está mais no seu alcance'), inexistente.erro);

    const semCadastro = empresa({ comCadastro: false });
    const sem = await revelar({ op, organizacao: semCadastro.id });
    assert.ok(sem.erro?.includes('não veio de um cadastro público'), sem.erro);

    const semCpf = empresa({ comCpf: false });
    const vazio = await revelar({ op, organizacao: semCpf.id });
    assert.ok(vazio.erro?.includes('não informou o CPF'), vazio.erro);

    // Nenhuma das três gera trilha: leitura que não aconteceu é ruído que
    // atrapalha quem for auditar as que aconteceram.
    assert.equal(trilhaDaRevelacao(semCadastro.id).length, 0);
    assert.equal(trilhaDaRevelacao(semCpf.id).length, 0);
  });

  test('sem a empresa no formulário a ação diz o que recarregar', async () => {
    empresa();
    const op = operador('sem_org');

    const estado = await revelar({ op, organizacao: '' });

    assert.equal(estado.cpf, undefined);
    assert.ok(estado.erro?.includes('Recarregue a ficha'), estado.erro);
  });
});

describe('o que a página desenha', () => {
  test('o CPF inteiro não entra no payload da ficha, em papel nenhum', () => {
    const alvo = empresa();
    const master = operador('payload');

    const ficha = fichaDoCliente(banco(), contextoDe(master), alvo.id);
    assert.ok(ficha, 'a ficha não abriu');
    assert.equal(ficha.representante.cpfMascarado, CPF_MASCARA);
    assert.equal(ficha.representante.cpfRevelavel, true);

    const serializada = JSON.stringify(ficha);
    assert.ok(!serializada.includes(CPF), 'o CPF inteiro está no payload da página');
    assert.ok(
      !serializada.includes('529.982.247-25'),
      'o CPF formatado está no payload da página',
    );
  });

  test('Suporte vê a ficha, não vê a máscara e sabe que o cadastro existe', () => {
    const alvo = empresa();
    const op = operador('suporte_ficha', 'rol_suporte');

    const ficha = fichaDoCliente(banco(), contextoDe(op), alvo.id);
    assert.ok(ficha, 'a ficha não abriu para o Suporte');
    // Sem `lead.ler`, o dado do cadastro não chega — nem a máscara.
    assert.equal(ficha.representante.cpfMascarado, null);
    assert.equal(ficha.representante.cpfRevelavel, false);
    assert.equal(ficha.cadastroDeOrigem, null);
    // E a tela precisa saber que o nulo acima é restrição, não ausência.
    assert.equal(ficha.cadastroRestrito, true);
  });

  test('empresa sem cadastro de origem não é empresa restrita', () => {
    const alvo = empresa({ comCadastro: false });
    const master = operador('sem_origem');
    const suporte = operador('suporte_sem_origem', 'rol_suporte');

    const paraMaster = fichaDoCliente(banco(), contextoDe(master), alvo.id);
    assert.equal(paraMaster?.cadastroRestrito, false);

    // Nem para quem não tem `lead.ler`: não há cadastro a esconder, e dizer
    // "restrito" aqui afirmaria um cadastro que não existe.
    const paraSuporte = fichaDoCliente(banco(), contextoDe(suporte), alvo.id);
    assert.equal(paraSuporte?.cadastroRestrito, false);
    assert.equal(paraSuporte?.cadastroDeOrigem, null);
  });

  test('a carteira lista a empresa promovida e ignora a que não foi', () => {
    const promovida = empresa();
    const nao = empresa({ promovida: false });
    const op = operador('carteira');

    const pagina = carteiraDeClientes(banco(), contextoDe(op), filtroDaCarteira({}));
    const ids = pagina.linhas.map((l) => l.id);
    assert.ok(ids.includes(promovida.id), 'a empresa promovida não está na carteira');
    assert.ok(!ids.includes(nao.id), 'empresa não promovida apareceu na carteira');

    // A ficha dela abre do mesmo jeito, e diz que ela ainda não é cliente: o
    // dado é verdadeiro, só não é carteira.
    const ficha = fichaDoCliente(banco(), contextoDe(op), nao.id);
    assert.equal(ficha?.promovido, false);
    // **E ela não tem cadastro de origem vinculado**, porque `lead_origem_id`
    // só é escrito na promoção — mesmo tendo nascido de um cadastro público.
    // É o que obriga a tela a não dizer "foi lançada direto no Painel" aqui.
    assert.equal(ficha?.cadastroDeOrigem, null);
    assert.equal(ficha?.cadastroRestrito, false);
    assert.ok(nao.leadId, 'o apoio deveria ter criado o cadastro');
    const lead = banco().one<{ organization_id: string }>(
      'SELECT organization_id FROM leads WHERE id = ?',
      [nao.leadId],
    );
    assert.equal(lead?.organization_id, nao.id, 'o cadastro existe e aponta para a empresa');
  });

  test('o item "Clientes" da navegação depende de `cliente.ler`', () => {
    const comAcesso = operador('nav_com', 'rol_suporte');
    const navComAcesso = navegacaoDoPainel(contextoDe(comAcesso), '/admin/clientes');
    const item = navComAcesso.find((i) => i.href === '/admin/clientes');
    assert.ok(item, 'o item Clientes não apareceu para quem tem `cliente.ler`');
    assert.equal(item.atual, true, 'o item da página aberta não está marcado');

    banco().run(
      `DELETE FROM role_permissions WHERE role_id = 'rol_suporte' AND permission_id = 'per_cliente_ler'`,
    );
    const semAcesso = operador('nav_sem', 'rol_suporte');
    const navSemAcesso = navegacaoDoPainel(contextoDe(semAcesso), '/admin/interessados');
    assert.ok(
      !navSemAcesso.some((i) => i.href === '/admin/clientes'),
      'o menu ofereceu uma tela que a pessoa não abre',
    );
  });

  test('a ficha declara os cinco blocos de fase seguinte, e nenhum com dado', () => {
    const alvo = empresa();
    const op = operador('futuras');

    const ficha = fichaDoCliente(banco(), contextoDe(op), alvo.id);
    assert.equal(ficha?.secoesFuturas.length, 5);
    for (const secao of ficha?.secoesFuturas ?? []) {
      assert.ok(secao.titulo.length > 0);
      assert.ok(secao.conteudo.length > 0);
      // A tarefa que preenche o bloco é o que impede a tela de prometer prazo.
      assert.ok(secao.tarefa.includes('tarefa'), secao.tarefa);
    }
  });
});
