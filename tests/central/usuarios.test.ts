/**
 * Usuários e permissões da empresa, na Central (tarefa 4.8, seção 5.3).
 *
 * O que este arquivo afirma:
 *
 *  1. **a leitura é da empresa da sessão**: pessoa, convite e histórico de Beta
 *     não aparecem para Alfa, e id de outra empresa trocado na requisição não
 *     alcança nada;
 *  2. **cada função confere a própria permissão e o próprio escopo** (D-250,
 *     D-252): sessão da Flex é recusada por escopo, perfil sem `usuario.ler`
 *     não lê, perfil sem `usuario.gerenciar` não convida, não troca perfil, não
 *     bloqueia e não encerra sessão — teste por papel, os cinco da seção 5.3;
 *  3. **as travas valem para quem tem a permissão**: ninguém se bloqueia, a
 *     empresa nunca fica sem administrador — nem por rebaixamento de outro,
 *     nem do próprio — e papel da Flex vindo da requisição é recusado;
 *  4. **o convite é token com prazo e uso único**: o banco guarda só o hash,
 *     convidar de novo substitui o anterior, convite cancelado e vencido não
 *     aceitam, e dois aceites do mesmo link criam uma conta só;
 *  5. **bloquear derruba as sessões abertas**, na mesma transação;
 *  6. **encerrar as próprias sessões poupa a sessão de onde o pedido saiu**;
 *  7. **toda escrita é auditada** com autor, empresa, valor anterior e novo, na
 *     mesma transação da escrita que ela descreve.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cenarioDuasEmpresas, ctxComPapel, T0, type Cenario } from '../ajuda/cenario.ts';
import {
  ACAO_USUARIO,
  aceitarConvite,
  bloquearMembro,
  cancelarConvite,
  convidarUsuario,
  convitesPendentes,
  definirPerfilDoMembro,
  encerrarSessoesDoMembro,
  historicoDeUsuarios,
  lerConvitePorToken,
  membrosDaEmpresa,
  meusUsuarios,
  reativarMembro,
  validarConvite,
} from '../../lib/central/usuarios.ts';
import { EscopoIncorretoError, PermissaoNegadaError, pode } from '../../lib/auth/rbac.ts';
import { criarSessao, hashToken, lerSessao } from '../../lib/auth/sessao.ts';
import { verificarSenha } from '../../lib/auth/password.ts';
import { criarPortaEmailDev, definirPortaEmail } from '../../lib/integracoes/email/index.ts';
import { definirEscritor } from '../../lib/log.ts';
import { contextoDaSessao, type Contexto } from '../../lib/tenant/contexto.ts';
import type { Banco } from '../../lib/db/driver.ts';

definirEscritor(() => {});

const ESCRITA = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_a', nome: 'Ana (Alfa)', email: 'ana@alfa.test' },
  origem: { area: 'CENTRAL' as const, ip: '198.51.100.9', userAgent: 'teste' },
};

const ESCRITA_B = {
  ator: { tipo: 'USUARIO' as const, userId: 'usr_b', nome: 'Bia (Beta)', email: 'bia@beta.test' },
  origem: { area: 'CENTRAL' as const, ip: '198.51.100.10', userAgent: 'teste' },
};

const SENHA = 'SenhaBoaDoConvite!2026';

let caixa = criarPortaEmailDev();
beforeEach(() => {
  caixa = criarPortaEmailDev();
  definirPortaEmail(caixa);
});
afterEach(() => definirPortaEmail(null));

/** Convida alguém e devolve o token que foi pelo e-mail. */
async function convidar(
  c: Cenario,
  ctx: Contexto,
  escrita: typeof ESCRITA,
  dados: { nome?: string; email?: string; perfil?: string } = {},
): Promise<{ token: string }> {
  const email = dados.email ?? 'novo@alfa.test';
  const resultado = await convidarUsuario(
    c.db,
    ctx,
    {
      nome: dados.nome ?? 'Pedro Nunes',
      email,
      perfil: dados.perfil ?? 'CLIENTE_FINANCEIRO',
    },
    escrita,
  );
  assert.equal(resultado.ok, true, 'o convite deveria ter sido aceito');

  const envio = caixa.ultimoPara(email);
  assert.ok(envio, 'o convite deveria ter saído por e-mail');
  const achado = /token=([A-Za-z0-9_-]+)/.exec(envio.mensagem.texto ?? '');
  assert.ok(achado, 'o e-mail deveria carregar o link com o token');
  return { token: String(achado[1]) };
}

/** Segunda pessoa na empresa de Alfa, com o papel pedido. */
function comMembro(
  db: Banco,
  id: string,
  papel = 'rol_cli_financeiro',
  organizacao = 'org_a',
): string {
  const agora = T0.toISOString();
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES (?, 'CLIENTE', ?, ?, 'h', ?, ?)`,
    [`usr_${id}`, `Pessoa ${id}`, `${id}@alfa.test`, agora, agora],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, 0, ?, ?)`,
    [`mem_${id}`, `usr_${id}`, organizacao, papel, agora, agora],
  );
  return `mem_${id}`;
}

function trilha(c: Cenario, acao: string) {
  return c.db.query<{
    organization_id: string | null;
    ator_user_id: string | null;
    valor_anterior: string | null;
    valor_novo: string | null;
    detalhe: string | null;
    entidade_id: string | null;
  }>(
    `SELECT organization_id, ator_user_id, valor_anterior, valor_novo, detalhe, entidade_id
       FROM audit_log WHERE acao = ? ORDER BY ocorrido_em, id`,
    [acao],
  );
}

/** Primeiro evento de uma ação da trilha. Falha quando não há nenhum. */
function primeiroEvento(c: Cenario, acao: string) {
  const linhas = trilha(c, acao);
  const primeiro = linhas[0];
  assert.ok(primeiro, `a trilha deveria ter um evento `);
  return primeiro;
}

/** Único convite pendente da empresa. Falha quando não há nenhum. */
function unicoConvite(c: Cenario, ctx: Contexto) {
  const abertos = convitesPendentes(c.db, ctx);
  const primeiro = abertos[0];
  assert.ok(primeiro, 'deveria haver um convite pendente');
  return primeiro;
}

// ---------------------------------------------------------------------------

describe('validação do convite', () => {
  test('nome, e-mail e perfil são cobrados', () => {
    const r = validarConvite({ nome: '', email: 'nao-e-email', perfil: 'ADMIN_MASTER' });
    assert.ok(r.erros.nome);
    assert.ok(r.erros.email);
    assert.ok(r.erros.perfil);
    assert.equal(r.perfil, null);
  });

  test('o e-mail é normalizado em minúsculas e o nome perde espaço de sobra', () => {
    const r = validarConvite({
      nome: '  Pedro   Nunes  ',
      email: ' Pedro@Alfa.TEST ',
      perfil: 'CLIENTE_TECNICO',
    });
    assert.deepEqual(r.erros, {});
    assert.equal(r.nome, 'Pedro Nunes');
    assert.equal(r.email, 'pedro@alfa.test');
    assert.equal(r.perfil, 'CLIENTE_TECNICO');
  });

  test('papel da equipe Flex não é perfil de empresa', async () => {
    const c = cenarioDuasEmpresas();
    const r = await convidarUsuario(
      c.db,
      c.ctxClienteA,
      { nome: 'Pedro', email: 'pedro@alfa.test', perfil: 'ADMIN_MASTER' },
      ESCRITA,
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'invalido');
    assert.equal(caixa.caixaDeSaida().length, 0);
  });
});

describe('guarda e escopo', () => {
  test('sessão da Flex não administra o quadro de um cliente', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => membrosDaEmpresa(c.db, c.ctxFlex), EscopoIncorretoError);
    assert.throws(() => convitesPendentes(c.db, c.ctxFlex), EscopoIncorretoError);
    assert.throws(() => historicoDeUsuarios(c.db, c.ctxFlex), EscopoIncorretoError);
    assert.throws(() => meusUsuarios(c.db, c.ctxFlex), EscopoIncorretoError);
  });

  test('cliente sem vínculo ativo não tem permissão nenhuma', () => {
    const c = cenarioDuasEmpresas();
    assert.throws(() => membrosDaEmpresa(c.db, c.ctxSemVinculo), PermissaoNegadaError);
  });

  const SEM_LEITURA = ['CLIENTE_FINANCEIRO', 'CLIENTE_TECNICO', 'CLIENTE_CONSULTA'];
  for (const papel of SEM_LEITURA) {
    test(`${papel} não lê a lista de usuários da empresa`, () => {
      const c = cenarioDuasEmpresas();
      const ctx = ctxComPapel(c.db, papel);
      assert.throws(() => membrosDaEmpresa(c.db, ctx), PermissaoNegadaError);
      assert.throws(() => meusUsuarios(c.db, ctx), PermissaoNegadaError);
    });
  }

  test('CLIENTE_ADMIN lê e administra', () => {
    const c = cenarioDuasEmpresas();
    const visao = meusUsuarios(c.db, c.ctxClienteA);
    assert.equal(visao.podeGerenciar, true);
    assert.equal(visao.membros.length, 1);
    assert.equal(visao.membros[0]?.souEu, true);
    assert.equal(visao.administradoresAtivos, 1);
  });

  test('representante legal vê a lista? não: a chave não é do perfil dele', () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxComPapel(c.db, 'CLIENTE_REPRESENTANTE_LEGAL');
    assert.throws(() => membrosDaEmpresa(c.db, ctx), PermissaoNegadaError);
  });
});

describe('isolamento entre empresas', () => {
  test('convite e pessoa de Beta não aparecem para Alfa', async () => {
    const c = cenarioDuasEmpresas();
    await convidar(c, c.ctxClienteB, ESCRITA_B, { email: 'novo@beta.test' });
    comMembro(c.db, 'beta2', 'rol_cli_tecnico', 'org_b');

    const deAlfa = meusUsuarios(c.db, c.ctxClienteA);
    assert.deepEqual(deAlfa.convites, []);
    assert.deepEqual(
      deAlfa.membros.map((m) => m.email),
      ['ana@alfa.test'],
    );
    assert.deepEqual(deAlfa.historico, []);

    const deBeta = meusUsuarios(c.db, c.ctxClienteB);
    assert.equal(deBeta.convites.length, 1);
    assert.equal(deBeta.membros.length, 2);
    assert.equal(deBeta.historico.length, 1);
  });

  test('id de vínculo de outra empresa não é alcançado', () => {
    const c = cenarioDuasEmpresas();
    const vinculoDeBeta = comMembro(c.db, 'beta3', 'rol_cli_tecnico', 'org_b');

    for (const acao of [bloquearMembro, reativarMembro, encerrarSessoesDoMembro]) {
      const r = acao(c.db, c.ctxClienteA, vinculoDeBeta, ESCRITA);
      assert.equal(r.ok, false);
      if (!r.ok) assert.equal(r.motivo, 'sem_vinculo');
    }

    const perfil = definirPerfilDoMembro(
      c.db,
      c.ctxClienteA,
      vinculoDeBeta,
      'CLIENTE_CONSULTA',
      ESCRITA,
    );
    assert.equal(perfil.ok, false);
    if (!perfil.ok) assert.equal(perfil.motivo, 'sem_vinculo');

    // E a linha de Beta continua intacta.
    const papel = c.db.one<{ role_id: string }>('SELECT role_id FROM memberships WHERE id = ?', [
      vinculoDeBeta,
    ]);
    assert.equal(papel?.role_id, 'rol_cli_tecnico');
  });

  test('id de convite de outra empresa não é cancelado', async () => {
    const c = cenarioDuasEmpresas();
    await convidar(c, c.ctxClienteB, ESCRITA_B, { email: 'novo@beta.test' });
    const conviteDeBeta = unicoConvite(c, c.ctxClienteB);

    const r = cancelarConvite(c.db, c.ctxClienteA, conviteDeBeta.id, ESCRITA);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'sem_convite');
    assert.equal(convitesPendentes(c.db, c.ctxClienteB).length, 1);
  });
});

describe('convite', () => {
  test('o banco guarda só o hash do token, e o convite tem prazo', async () => {
    const c = cenarioDuasEmpresas();
    const { token } = await convidar(c, c.ctxClienteA, ESCRITA);

    const linha = c.db.one<{ token_hash: string; expira_em: string; criado_em: string }>(
      'SELECT token_hash, expira_em, criado_em FROM convites_usuario',
    );
    assert.ok(linha);
    assert.equal(linha.token_hash, hashToken(token));
    assert.notEqual(linha.token_hash, token);
    assert.ok(linha.expira_em > linha.criado_em);
  });

  test('o convite aparece pendente, com perfil e quem convidou', async () => {
    const c = cenarioDuasEmpresas();
    await convidar(c, c.ctxClienteA, ESCRITA, { perfil: 'CLIENTE_TECNICO' });

    const convite = unicoConvite(c, c.ctxClienteA);
    assert.equal(convite.email, 'novo@alfa.test');
    assert.equal(convite.perfil, 'CLIENTE_TECNICO');
    assert.equal(convite.rotuloPerfil, 'Técnico');
    assert.equal(convite.expirado, false);
    assert.equal(convite.convidadoPor, 'Ana (Alfa)');
  });

  test('convidar o mesmo e-mail de novo substitui o convite anterior', async () => {
    const c = cenarioDuasEmpresas();
    const primeiro = await convidar(c, c.ctxClienteA, ESCRITA);
    const segundo = await convidarUsuario(
      c.db,
      c.ctxClienteA,
      { nome: 'Pedro Nunes', email: 'novo@alfa.test', perfil: 'CLIENTE_CONSULTA' },
      ESCRITA,
    );
    assert.equal(segundo.ok, true);
    if (segundo.ok) assert.equal(segundo.substituiu, true);

    assert.equal(convitesPendentes(c.db, c.ctxClienteA).length, 1);
    // O link antigo morreu, e com o motivo registrado.
    const leitura = lerConvitePorToken(c.db, primeiro.token);
    assert.equal(leitura.ok, false);
    if (!leitura.ok) assert.equal(leitura.motivo, 'cancelado');
    assert.equal(trilha(c, ACAO_USUARIO.conviteSubstituido).length, 1);
  });

  test('e-mail que já tem conta não recebe convite', async () => {
    const c = cenarioDuasEmpresas();
    const r = await convidarUsuario(
      c.db,
      c.ctxClienteA,
      { nome: 'Bia', email: 'BIA@beta.test', perfil: 'CLIENTE_CONSULTA' },
      ESCRITA,
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'email_em_uso');
    assert.equal(caixa.caixaDeSaida().length, 0);
  });

  test('perfil sem `usuario.gerenciar` não convida', async () => {
    const c = cenarioDuasEmpresas();
    const ctx = ctxComPapel(c.db, 'CLIENTE_FINANCEIRO');
    // A guarda de leitura vem antes: este perfil nem lê a lista.
    await assert.rejects(
      () =>
        convidarUsuario(
          c.db,
          ctx,
          { nome: 'Pedro', email: 'pedro@alfa.test', perfil: 'CLIENTE_CONSULTA' },
          ESCRITA,
        ),
      PermissaoNegadaError,
    );
    assert.equal(caixa.caixaDeSaida().length, 0);
  });

  test('o convite é auditado com empresa, autor e perfil, e sem o token', async () => {
    const c = cenarioDuasEmpresas();
    await convidar(c, c.ctxClienteA, ESCRITA, { perfil: 'CLIENTE_CONSULTA' });

    const evento = primeiroEvento(c, ACAO_USUARIO.convidado);
    assert.equal(evento.organization_id, 'org_a');
    assert.equal(evento.ator_user_id, 'usr_a');
    assert.equal(evento.valor_novo, 'Consulta');
    assert.match(String(evento.detalhe), /novo@alfa\.test/);
    assert.doesNotMatch(String(evento.detalhe), /token/i);
  });

  test('cancelar o convite mata o link e registra o fato', async () => {
    const c = cenarioDuasEmpresas();
    const { token } = await convidar(c, c.ctxClienteA, ESCRITA);
    const convite = unicoConvite(c, c.ctxClienteA);

    const r = cancelarConvite(c.db, c.ctxClienteA, convite.id, ESCRITA);
    assert.equal(r.ok, true);
    assert.deepEqual(convitesPendentes(c.db, c.ctxClienteA), []);

    const leitura = lerConvitePorToken(c.db, token);
    assert.equal(leitura.ok, false);
    if (!leitura.ok) assert.equal(leitura.motivo, 'cancelado');

    const evento = primeiroEvento(c, ACAO_USUARIO.conviteCancelado);
    assert.equal(evento.organization_id, 'org_a');
    assert.equal(evento.entidade_id, convite.id);

    // Cancelar duas vezes não finge que cancelou de novo.
    const outra = cancelarConvite(c.db, c.ctxClienteA, convite.id, ESCRITA);
    assert.equal(outra.ok, false);
    if (!outra.ok) assert.equal(outra.motivo, 'sem_convite');
  });
});

describe('aceite do convite', () => {
  test('cria a conta, o vínculo no perfil convidado e a trilha', async () => {
    const c = cenarioDuasEmpresas();
    const { token } = await convidar(c, c.ctxClienteA, ESCRITA, { perfil: 'CLIENTE_TECNICO' });

    const r = aceitarConvite(c.db, {
      token,
      nome: 'Pedro Nunes da Silva',
      senha: SENHA,
      confirmacao: SENHA,
      ip: '198.51.100.30',
    });
    assert.equal(r.ok, true);

    const usuario = c.db.one<{
      id: string;
      escopo: string;
      nome: string;
      senha_hash: string;
      email_confirmado_em: string | null;
    }>('SELECT id, escopo, nome, senha_hash, email_confirmado_em FROM users WHERE email = ?', [
      'novo@alfa.test',
    ]);
    assert.ok(usuario);
    assert.equal(usuario.escopo, 'CLIENTE');
    assert.equal(usuario.nome, 'Pedro Nunes da Silva');
    assert.equal(verificarSenha(SENHA, usuario.senha_hash).ok, true);
    assert.ok(usuario.email_confirmado_em, 'o link prova a posse do endereço');

    const vinculo = c.db.one<{ organization_id: string; role_id: string; principal: number }>(
      'SELECT organization_id, role_id, principal FROM memberships WHERE user_id = ?',
      [usuario.id],
    );
    assert.equal(vinculo?.organization_id, 'org_a');
    assert.equal(vinculo?.role_id, 'rol_cli_tecnico');
    assert.equal(vinculo?.principal, 0);

    const evento = primeiroEvento(c, ACAO_USUARIO.conviteAceito);
    assert.equal(evento.organization_id, 'org_a');
    assert.equal(evento.ator_user_id, usuario.id);

    // E a pessoa passa a aparecer na lista da empresa.
    const visao = meusUsuarios(c.db, c.ctxClienteA);
    assert.equal(visao.membros.length, 2);
    assert.deepEqual(visao.convites, []);
  });

  test('uso único: o segundo aceite do mesmo link não cria outra conta', async () => {
    const c = cenarioDuasEmpresas();
    const { token } = await convidar(c, c.ctxClienteA, ESCRITA);

    const primeiro = aceitarConvite(c.db, {
      token,
      nome: 'Pedro',
      senha: SENHA,
      confirmacao: SENHA,
    });
    assert.equal(primeiro.ok, true);

    const segundo = aceitarConvite(c.db, {
      token,
      nome: 'Outro',
      senha: SENHA,
      confirmacao: SENHA,
    });
    assert.equal(segundo.ok, false);
    if (!segundo.ok) assert.equal(segundo.linkInvalido, 'aceito');

    const quantas = c.db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM users WHERE email = ?',
      ['novo@alfa.test'],
    );
    assert.equal(quantas?.total, 1);
  });

  test('token desconhecido, vencido e cancelado não criam conta', async () => {
    const c = cenarioDuasEmpresas();
    const { token } = await convidar(c, c.ctxClienteA, ESCRITA);

    assert.deepEqual(lerConvitePorToken(c.db, 'lixo'), {
      ok: false,
      motivo: 'desconhecido',
    });
    assert.deepEqual(lerConvitePorToken(c.db, ''), { ok: false, motivo: 'desconhecido' });

    // Um ano à frente: o prazo do convite já passou.
    const depois = new Date(T0.getTime() + 365 * 24 * 60 * 60_000);
    const vencido = lerConvitePorToken(c.db, token, depois);
    assert.equal(vencido.ok, false);
    if (!vencido.ok) assert.equal(vencido.motivo, 'expirado');

    const r = aceitarConvite(
      c.db,
      { token, nome: 'Pedro', senha: SENHA, confirmacao: SENHA },
      depois,
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.linkInvalido, 'expirado');
    assert.equal(
      c.db.one<{ total: number }>('SELECT COUNT(*) AS total FROM users')?.total,
      4,
      'nenhuma conta nova',
    );
  });

  test('senha fraca e confirmação diferente são recusadas sem gastar o convite', async () => {
    const c = cenarioDuasEmpresas();
    const { token } = await convidar(c, c.ctxClienteA, ESCRITA);

    const fraca = aceitarConvite(c.db, {
      token,
      nome: 'Pedro',
      senha: '123',
      confirmacao: '123',
    });
    assert.equal(fraca.ok, false);
    if (!fraca.ok) assert.ok(fraca.campos?.senha);

    const diferente = aceitarConvite(c.db, {
      token,
      nome: 'Pedro',
      senha: SENHA,
      confirmacao: `${SENHA}x`,
    });
    assert.equal(diferente.ok, false);
    if (!diferente.ok) assert.ok(diferente.campos?.confirmacao);

    const semNome = aceitarConvite(c.db, {
      token,
      nome: '   ',
      senha: SENHA,
      confirmacao: SENHA,
    });
    assert.equal(semNome.ok, false);
    if (!semNome.ok) assert.ok(semNome.campos?.nome);

    // O convite continua de pé, e o aceite correto ainda funciona.
    assert.equal(convitesPendentes(c.db, c.ctxClienteA).length, 1);
    assert.equal(
      aceitarConvite(c.db, { token, nome: 'Pedro', senha: SENHA, confirmacao: SENHA }).ok,
      true,
    );
  });
});

describe('perfil de quem já tem acesso', () => {
  test('a troca grava o papel novo e audita os dois valores', () => {
    const c = cenarioDuasEmpresas();
    const vinculo = comMembro(c.db, 'dois');

    const r = definirPerfilDoMembro(c.db, c.ctxClienteA, vinculo, 'CLIENTE_TECNICO', ESCRITA);
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.mudou, true);

    const papel = c.db.one<{ role_id: string }>('SELECT role_id FROM memberships WHERE id = ?', [
      vinculo,
    ]);
    assert.equal(papel?.role_id, 'rol_cli_tecnico');

    const evento = primeiroEvento(c, ACAO_USUARIO.perfilAlterado);
    assert.equal(evento.organization_id, 'org_a');
    assert.equal(evento.ator_user_id, 'usr_a');
    assert.equal(evento.valor_anterior, 'Financeiro');
    assert.equal(evento.valor_novo, 'Técnico');
  });

  test('o mesmo perfil de novo não inventa trilha', () => {
    const c = cenarioDuasEmpresas();
    const vinculo = comMembro(c.db, 'dois');

    const r = definirPerfilDoMembro(c.db, c.ctxClienteA, vinculo, 'CLIENTE_FINANCEIRO', ESCRITA);
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.mudou, false);
    assert.equal(trilha(c, ACAO_USUARIO.perfilAlterado).length, 0);
  });

  test('o último administrador ativo não é rebaixado, nem por si mesmo', () => {
    const c = cenarioDuasEmpresas();

    // Ana é a única administradora. Rebaixar-se deixaria a empresa sem ninguém
    // que administre a conta, e é isso que a trava recusa — com nome próprio,
    // para a tela poder dizer o que fazer antes.
    const sozinha = definirPerfilDoMembro(
      c.db,
      c.ctxClienteA,
      'mem_a',
      'CLIENTE_CONSULTA',
      ESCRITA,
    );
    assert.equal(sozinha.ok, false);
    if (!sozinha.ok) assert.equal(sozinha.motivo, 'ultimo_administrador');
    assert.equal(trilha(c, ACAO_USUARIO.perfilAlterado).length, 0);
  });

  test('com dois administradores, um passa o bastão e sai do perfil', () => {
    const c = cenarioDuasEmpresas();
    comMembro(c.db, 'admin2', 'rol_cli_admin');

    // Agora há dois: Ana pode sair do perfil de administradora.
    const r = definirPerfilDoMembro(c.db, c.ctxClienteA, 'mem_a', 'CLIENTE_CONSULTA', ESCRITA);
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.mudou, true);

    const papel = c.db.one<{ role_id: string }>('SELECT role_id FROM memberships WHERE id = ?', [
      'mem_a',
    ]);
    assert.equal(papel?.role_id, 'rol_cli_consulta');

    // E quem sobrou, agora única administradora, não se rebaixa.
    const ctxOutra = sessaoDoUsuario(c.db, 'usr_admin2');
    const ultima = definirPerfilDoMembro(
      c.db,
      ctxOutra,
      'mem_admin2',
      'CLIENTE_TECNICO',
      ESCRITA,
    );
    assert.equal(ultima.ok, false);
    if (!ultima.ok) assert.equal(ultima.motivo, 'ultimo_administrador');
  });

  test('rebaixar outro administrador é permitido quando há mais de um', () => {
    const c = cenarioDuasEmpresas();
    const outro = comMembro(c.db, 'admin3', 'rol_cli_admin');

    const r = definirPerfilDoMembro(c.db, c.ctxClienteA, outro, 'CLIENTE_FINANCEIRO', ESCRITA);
    assert.equal(r.ok, true);
    assert.equal(meusUsuarios(c.db, c.ctxClienteA).administradoresAtivos, 1);
  });
});

describe('bloqueio, reativação e sessões', () => {
  test('bloquear derruba as sessões abertas e audita o par de valores', () => {
    const c = cenarioDuasEmpresas();
    const vinculo = comMembro(c.db, 'dois');
    const { token } = criarSessao(
      c.db,
      { userId: 'usr_dois', escopo: 'CLIENTE', organizationId: 'org_a' },
      T0,
    );
    assert.equal(lerSessao(c.db, token, 'CLIENTE', T0).ok, true);

    const r = bloquearMembro(c.db, c.ctxClienteA, vinculo, ESCRITA);
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.mudou, true);
      assert.equal(r.sessoes, 1);
    }

    const usuario = c.db.one<{ ativo: number; bloqueado_em: string | null }>(
      'SELECT ativo, bloqueado_em FROM users WHERE id = ?',
      ['usr_dois'],
    );
    assert.equal(usuario?.ativo, 0);
    assert.ok(usuario?.bloqueado_em);
    assert.equal(lerSessao(c.db, token, 'CLIENTE', T0).ok, false);

    const evento = primeiroEvento(c, ACAO_USUARIO.bloqueado);
    assert.equal(evento.organization_id, 'org_a');
    assert.equal(evento.valor_anterior, 'ativo');
    assert.equal(evento.valor_novo, 'bloqueado');
  });

  test('bloquear duas vezes não finge que bloqueou de novo', () => {
    const c = cenarioDuasEmpresas();
    const vinculo = comMembro(c.db, 'dois');
    bloquearMembro(c.db, c.ctxClienteA, vinculo, ESCRITA);
    const outra = bloquearMembro(c.db, c.ctxClienteA, vinculo, ESCRITA);
    assert.equal(outra.ok, true);
    if (outra.ok) assert.equal(outra.mudou, false);
    assert.equal(trilha(c, ACAO_USUARIO.bloqueado).length, 1);
  });

  test('reativar devolve o acesso com a senha que já existia', () => {
    const c = cenarioDuasEmpresas();
    const vinculo = comMembro(c.db, 'dois');
    bloquearMembro(c.db, c.ctxClienteA, vinculo, ESCRITA);

    const r = reativarMembro(c.db, c.ctxClienteA, vinculo, ESCRITA);
    assert.equal(r.ok, true);
    const usuario = c.db.one<{ ativo: number; bloqueado_em: string | null; senha_hash: string }>(
      'SELECT ativo, bloqueado_em, senha_hash FROM users WHERE id = ?',
      ['usr_dois'],
    );
    assert.equal(usuario?.ativo, 1);
    assert.equal(usuario?.bloqueado_em, null);
    assert.equal(usuario?.senha_hash, 'h');
    assert.equal(trilha(c, ACAO_USUARIO.reativado).length, 1);
  });

  test('ninguém bloqueia a si mesmo, e o último administrador não é bloqueado', () => {
    const c = cenarioDuasEmpresas();
    const eu = bloquearMembro(c.db, c.ctxClienteA, 'mem_a', ESCRITA);
    assert.equal(eu.ok, false);
    if (!eu.ok) assert.equal(eu.motivo, 'eu_mesmo');

    // Com dois administradores, uma bloqueia a outra.
    const outro = comMembro(c.db, 'admin4', 'rol_cli_admin');
    const ctxOutro = sessaoDoUsuario(c.db, 'usr_admin4');
    assert.equal(bloquearMembro(c.db, ctxOutro, 'mem_a', ESCRITA).ok, true);

    // Agora só sobra quem pediu: a trava de si mesma impede ficar sem ninguém.
    const sozinho = bloquearMembro(c.db, ctxOutro, outro, ESCRITA);
    assert.equal(sozinho.ok, false);
    if (!sozinho.ok) assert.equal(sozinho.motivo, 'eu_mesmo');
  });

  test('encerrar sessões de outra pessoa derruba todas', () => {
    const c = cenarioDuasEmpresas();
    const vinculo = comMembro(c.db, 'dois');
    const primeira = criarSessao(
      c.db,
      { userId: 'usr_dois', escopo: 'CLIENTE', organizationId: 'org_a' },
      T0,
    );
    const segunda = criarSessao(
      c.db,
      { userId: 'usr_dois', escopo: 'CLIENTE', organizationId: 'org_a' },
      T0,
    );

    const r = encerrarSessoesDoMembro(c.db, c.ctxClienteA, vinculo, ESCRITA);
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.sessoes, 2);
    assert.equal(lerSessao(c.db, primeira.token, 'CLIENTE', T0).ok, false);
    assert.equal(lerSessao(c.db, segunda.token, 'CLIENTE', T0).ok, false);
    assert.equal(trilha(c, ACAO_USUARIO.sessoesEncerradas).length, 1);
  });

  test('encerrar as próprias sessões poupa a sessão de onde o pedido saiu', () => {
    const c = cenarioDuasEmpresas();
    const outra = criarSessao(
      c.db,
      { userId: 'usr_a', escopo: 'CLIENTE', organizationId: 'org_a' },
      T0,
    );

    const r = encerrarSessoesDoMembro(c.db, c.ctxClienteA, 'mem_a', ESCRITA);
    assert.equal(r.ok, true);
    assert.equal(lerSessao(c.db, outra.token, 'CLIENTE', T0).ok, false);

    const atual = c.db.one<{ revogada_em: string | null }>(
      'SELECT revogada_em FROM sessions WHERE id = ?',
      [c.ctxClienteA.sessaoId],
    );
    assert.equal(atual?.revogada_em, null, 'a sessão desta requisição continua valendo');
  });

  test('a contagem de sessões abertas é por pessoa, não por empresa alheia', () => {
    const c = cenarioDuasEmpresas();
    comMembro(c.db, 'dois');
    criarSessao(c.db, { userId: 'usr_dois', escopo: 'CLIENTE', organizationId: 'org_a' }, T0);

    const membros = membrosDaEmpresa(c.db, c.ctxClienteA, T0);
    const dois = membros.find((m) => m.email === 'dois@alfa.test');
    assert.equal(dois?.sessoesAbertas, 1);
    assert.equal(dois?.ultimoAcessoEm, null);
    assert.equal(dois?.souEu, false);
  });
});


/** Contexto de uma sessão nova de um usuário já existente, em Alfa. */
function sessaoDoUsuario(db: Banco, userId: string): Contexto {
  const { sessao } = criarSessao(db, { userId, escopo: 'CLIENTE', organizationId: 'org_a' }, T0);
  return contextoDaSessao(db, sessao);
}

describe('as travas resistem a duas requisições ao mesmo tempo', () => {
  /**
   * Intercala duas requisições de verdade: a segunda roda inteira entre a
   * conferência da primeira e o `UPDATE` dela. É o interleaving que a revisão
   * da tarefa 4.8 reproduziu, e o que a releitura dentro da transação fecha.
   */
  function intercalando(db: Banco, outra: () => void): () => void {
    const original = db.transacao.bind(db);
    let injetado = false;
    db.transacao = ((corpo: () => unknown) => {
      if (!injetado) {
        injetado = true;
        outra();
      }
      return original(corpo as () => unknown);
    }) as typeof db.transacao;
    return () => {
      db.transacao = original;
    };
  }

  test('dois administradores rebaixando um ao outro não zeram a empresa', () => {
    const c = cenarioDuasEmpresas();
    comMembro(c.db, 'par1', 'rol_cli_admin');
    const ctxOutra = sessaoDoUsuario(c.db, 'usr_par1');

    const restaurar = intercalando(c.db, () => {
      definirPerfilDoMembro(c.db, ctxOutra, 'mem_par1', 'CLIENTE_CONSULTA', ESCRITA);
    });
    const minha = definirPerfilDoMembro(c.db, c.ctxClienteA, 'mem_a', 'CLIENTE_CONSULTA', ESCRITA);
    restaurar();

    assert.equal(minha.ok, false, 'a segunda troca tinha de ser recusada');
    if (!minha.ok) assert.equal(minha.motivo, 'ultimo_administrador');
    assert.equal(meusUsuarios(c.db, c.ctxClienteA).administradoresAtivos, 1);
  });

  test('dois administradores bloqueando um ao outro não zeram a empresa', () => {
    const c = cenarioDuasEmpresas();
    comMembro(c.db, 'par2', 'rol_cli_admin');
    const ctxOutra = sessaoDoUsuario(c.db, 'usr_par2');

    const restaurar = intercalando(c.db, () => {
      bloquearMembro(c.db, ctxOutra, 'mem_a', ESCRITA);
    });
    const meu = bloquearMembro(c.db, c.ctxClienteA, 'mem_par2', ESCRITA);
    restaurar();

    assert.equal(meu.ok, false, 'o segundo bloqueio tinha de ser recusado');
    if (!meu.ok) assert.equal(meu.motivo, 'ultimo_administrador');
    const ativos = c.db.one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM memberships m
         JOIN users u ON u.id = m.user_id
         JOIN roles r ON r.id = m.role_id
        WHERE m.organization_id = 'org_a' AND m.revogado_em IS NULL
          AND u.ativo = 1 AND u.bloqueado_em IS NULL AND r.chave = 'CLIENTE_ADMIN'`,
    );
    assert.equal(Number(ativos?.n), 1, 'a empresa ficou sem administrador que entre');
  });
});

describe('representante legal não é perfil que a empresa atribui', () => {
  test('o administrador não se põe em representante legal', () => {
    const c = cenarioDuasEmpresas();
    comMembro(c.db, 'admin5', 'rol_cli_admin');

    assert.equal(pode(c.ctxClienteA, 'contrato.aceitar'), false);
    const r = definirPerfilDoMembro(
      c.db,
      c.ctxClienteA,
      'mem_a',
      'CLIENTE_REPRESENTANTE_LEGAL',
      ESCRITA,
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.motivo, 'perfil_desconhecido');
    // E a permissão de aceitar contrato continua fora do alcance dela.
    assert.equal(pode(sessaoDoUsuario(c.db, 'usr_a'), 'contrato.aceitar'), false);
  });

  test('nem põe outra pessoa, nem convida alguém para esse perfil', async () => {
    const c = cenarioDuasEmpresas();
    const outro = comMembro(c.db, 'admin6');

    const troca = definirPerfilDoMembro(
      c.db,
      c.ctxClienteA,
      outro,
      'CLIENTE_REPRESENTANTE_LEGAL',
      ESCRITA,
    );
    assert.equal(troca.ok, false);
    assert.equal(pode(sessaoDoUsuario(c.db, 'usr_admin6'), 'contrato.aceitar'), false);

    const convite = await convidarUsuario(
      c.db,
      c.ctxClienteA,
      { nome: 'Pedro', email: 'pedro@alfa.test', perfil: 'CLIENTE_REPRESENTANTE_LEGAL' },
      ESCRITA,
    );
    assert.equal(convite.ok, false);
    assert.equal(caixa.caixaDeSaida().length, 0);
  });

  test('quem já é representante legal continua aparecendo com o rótulo dele', () => {
    const c = cenarioDuasEmpresas();
    comMembro(c.db, 'legal', 'rol_cli_legal');

    const membros = membrosDaEmpresa(c.db, c.ctxClienteA, T0);
    const legal = membros.find((m) => m.email === 'legal@alfa.test');
    assert.equal(legal?.perfil, 'CLIENTE_REPRESENTANTE_LEGAL');
    assert.equal(legal?.rotuloPerfil, 'Representante legal');
  });
});
