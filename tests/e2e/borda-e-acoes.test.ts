/**
 * Ponta a ponta do caminho que nenhum teste de função pura alcança (tarefa
 * 1.31): o middleware de borda, as Server Actions e o par cookie/campo de CSRF
 * que liga um ao outro.
 *
 * Por que este arquivo existe. Até a iteração anterior, a superfície de rota,
 * login, logout e segundo fator era coberta só por função pura e por conferência
 * manual no navegador — e **dois defeitos reais passaram por 343 testes
 * verdes**, os dois na costura: o cofre de CSRF que uma área gravava e a outra
 * lia, e a tela de segundo fator que não existia na Central. Função pura não
 * pega isso. O que pega é exercitar o código das ações com os cookies e os
 * cabeçalhos de uma requisição de verdade, que é o que se faz aqui.
 *
 * O que é real e o que é simulado: o middleware é o de produção, as ações são as
 * de `app/*​/acoes.ts`, a autenticação, o CSRF, os limites e o banco são os de
 * verdade. Simulados, só `next/headers` e `next/navigation` — as duas portas que
 * dependem do runtime de requisição do Next (ver `tests/ajuda/next-falso.ts`).
 */
import { test, describe, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// O banco precisa ser escolhido antes de qualquer import que leia a
// configuração: `banco()` abre uma conexão por processo.
//
// `NODE_ENV` entra junto, e não por descuido: `config.arquivoBanco` só olha
// para `DATABASE_FILE_TEST` quando o ambiente é `test` — fora disso ele
// devolve o banco de **desenvolvimento**. Sem esta linha, este arquivo
// escrevia massa de teste no banco de dev e só quebrava na segunda execução,
// com violação de chave única. Um teste que suja o banco da pessoa e falha
// conforme o dia é pior que teste nenhum.
// `process.env.NODE_ENV` é somente-leitura nos tipos do Next; a atribuição
// é legítima aqui e `Object.assign` a expressa sem silenciar o compilador.
Object.assign(process.env, { NODE_ENV: 'test' });
const PASTA = mkdtempSync(join(tmpdir(), 'flex-e2e-'));
process.env.DATABASE_FILE_TEST = join(PASTA, 'e2e.sqlite');

import '../ajuda/next-falso.ts';
import {
  cookieGravado,
  cookiesParaProximaRequisicao,
  destinoDe,
  estado,
  prepararRequisicao,
} from '../ajuda/contexto-next.ts';

const { NextRequest } = await import('next/server.js');
const { middleware } = await import('../../middleware.ts');
const { banco, fecharBanco } = await import('../../lib/db/driver.ts');
const { aplicarMigracoes } = await import('../../lib/db/migrador.ts');
const { gerarHashSenha } = await import('../../lib/auth/password.ts');
const { definirEscritor } = await import('../../lib/log.ts');
const { NOME_COOKIE } = await import('../../lib/auth/cookie.ts');
const { codigoAtual } = await import('../../lib/auth/totp.ts');
const { confirmarInscricaoMfa, iniciarInscricaoMfa } = await import('../../lib/auth/mfa.ts');
const central = await import('../../app/central/acoes.ts');
const painel = await import('../../app/admin/acoes.ts');

definirEscritor(() => {});

const SENHA = 'SenhaForte!2026';
const EMAIL_CLIENTE = 'ana@alfa.test';
const EMAIL_FLEX = 'caio@flex.test';

before(() => {
  const db = banco();
  aplicarMigracoes(db, 'migrations');
  const agora = new Date().toISOString();
  db.run(
    `INSERT INTO organizations (id, razao_social, criado_em, atualizado_em)
     VALUES ('org_a', 'Alfa Leilões', ?, ?)`,
    [agora, agora],
  );
  db.run(
    `INSERT INTO users (id, escopo, nome, email, senha_hash, criado_em, atualizado_em)
     VALUES ('usr_cli', 'CLIENTE', 'Ana', ?, ?, ?, ?),
            ('usr_flex', 'FLEX', 'Caio', ?, ?, ?, ?)`,
    [EMAIL_CLIENTE, gerarHashSenha(SENHA), agora, agora, EMAIL_FLEX, gerarHashSenha(SENHA), agora, agora],
  );
  db.run(
    `INSERT INTO memberships (id, user_id, organization_id, role_id, principal, criado_em, atualizado_em)
     VALUES ('mem_cli', 'usr_cli', 'org_a', 'rol_cli_admin', 1, ?, ?),
            ('mem_flex', 'usr_flex', NULL, 'rol_admin_master', 1, ?, ?)`,
    [agora, agora, agora, agora],
  );
});

beforeEach(() => {
  // Sessões e limites de taxa não atravessam testes: cada um começa do zero.
  const db = banco();
  db.run('DELETE FROM sessions');
  db.run('DELETE FROM rate_limit_eventos');
  db.run('DELETE FROM login_attempts');
});

after(() => {
  fecharBanco();
  rmSync(PASTA, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

function requisicao(caminho: string, cookies: Record<string, string> = {}) {
  const url = `http://localhost:3001${caminho}`;
  const cabecalho = Object.entries(cookies)
    .map(([nome, valor]) => `${nome}=${encodeURIComponent(valor)}`)
    .join('; ');
  return new NextRequest(
    new Request(url, { headers: cabecalho ? { cookie: cabecalho } : undefined }),
  );
}

/** Cookies que o middleware mandou gravar, como o navegador os guardaria. */
function cookiesDaResposta(resposta: Response): Record<string, string> {
  const guardados: Record<string, string> = {};
  for (const bruto of resposta.headers.getSetCookie()) {
    const [par] = bruto.split(';');
    const corte = par?.indexOf('=') ?? -1;
    if (!par || corte < 0) continue;
    guardados[par.slice(0, corte).trim()] = decodeURIComponent(par.slice(corte + 1).trim());
  }
  return guardados;
}

/**
 * Abre a tela pública da área e devolve o cofre de CSRF que a borda semeou —
 * exatamente o que o navegador teria na hora de enviar o formulário.
 */
async function cofreAnonimo(caminho: string): Promise<Record<string, string>> {
  const resposta = await middleware(requisicao(caminho));
  return cookiesDaResposta(resposta);
}

function formulario(campos: Record<string, string>): FormData {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
}

// ---------------------------------------------------------------------------
// 1. Middleware de borda
// ---------------------------------------------------------------------------

describe('middleware', () => {
  test('rota de área sem cookie de sessão vai para o login preservando o destino', async () => {
    const resposta = await middleware(requisicao('/central/documentos?pagina=2'));

    assert.equal(resposta.status, 307);
    const destino = new URL(resposta.headers.get('location') ?? '');
    assert.equal(destino.pathname, '/central/login');
    assert.equal(destino.searchParams.get('destino'), '/central/documentos?pagina=2');
  });

  test('a raiz da área não vira parâmetro de destino', async () => {
    const resposta = await middleware(requisicao('/central'));
    const destino = new URL(resposta.headers.get('location') ?? '');

    assert.equal(destino.pathname, '/central/login');
    assert.equal(destino.searchParams.get('destino'), null);
  });

  test('cookie de sessão da Central não abre a porta do Painel', async () => {
    const resposta = await middleware(
      requisicao('/admin/leads', { [NOME_COOKIE.CLIENTE]: 'sessao-de-cliente' }),
    );

    assert.equal(resposta.status, 307);
    assert.match(resposta.headers.get('location') ?? '', /\/admin\/login/);
  });

  test('rota pública passa, semeia o cofre anônimo da área e manda os cabeçalhos de segurança', async () => {
    const resposta = await middleware(requisicao('/central/login'));

    assert.equal(resposta.status, 200);
    const cookies = cookiesDaResposta(resposta);
    assert.ok(cookies['flex_csrf_anon_central'], 'o cofre anônimo da Central não foi semeado');
    assert.equal(cookies['flex_csrf_anon_painel'], undefined);

    for (const cabecalho of [
      'content-security-policy',
      'x-content-type-options',
      'x-frame-options',
      'referrer-policy',
    ]) {
      assert.ok(resposta.headers.get(cabecalho), `faltou o cabeçalho ${cabecalho}`);
    }
  });

  test('cofre já semeado não é trocado a cada navegação', async () => {
    const primeira = cookiesDaResposta(await middleware(requisicao('/central/login')));
    const token = primeira['flex_csrf_anon_central'] as string;

    const segunda = await middleware(
      requisicao('/central/recuperar-senha', { flex_csrf_anon_central: token }),
    );

    assert.equal(cookiesDaResposta(segunda)['flex_csrf_anon_central'], undefined);
  });

  test('o nonce da CSP é o mesmo repassado ao render, senão o bundle seria bloqueado', async () => {
    const pedido = requisicao('/central/login');
    const resposta = await middleware(pedido);

    const politica = resposta.headers.get('content-security-policy') ?? '';
    const naPolitica = /'nonce-([a-f0-9]+)'/.exec(politica)?.[1];
    assert.ok(naPolitica, 'a CSP saiu sem nonce');

    // `NextResponse.next({ request })` devolve os cabeçalhos repassados neste
    // cabeçalho interno. É de lá que o Next lê o nonce para assinar as tags
    // `<script>` que injeta; com `strict-dynamic`, script sem nonce não roda.
    const repassados = resposta.headers.get('x-middleware-override-headers') ?? '';
    assert.match(repassados, /x-nonce/);
    assert.equal(resposta.headers.get('x-middleware-request-x-nonce'), naPolitica);
  });

  test('rota de área sai com no-store; rota pública, não', async () => {
    const comSessao = await middleware(
      requisicao('/central/documentos', { [NOME_COOKIE.CLIENTE]: 'qualquer' }),
    );
    assert.match(comSessao.headers.get('cache-control') ?? '', /no-store/);

    const publica = await middleware(requisicao('/central/login'));
    assert.doesNotMatch(publica.headers.get('cache-control') ?? '', /no-store/);
  });
});

// ---------------------------------------------------------------------------
// 2. Login: o par cookie/campo numa requisição de verdade
// ---------------------------------------------------------------------------

describe('login pela Server Action', () => {
  test('sem o campo de CSRF, o login é recusado e nenhuma sessão nasce', async () => {
    const cofre = await cofreAnonimo('/central/login');
    prepararRequisicao({ cookies: cofre });

    const estadoFinal = await central.entrarNaCentral(
      {},
      formulario({ email: EMAIL_CLIENTE, senha: SENHA }),
    );

    assert.ok(estadoFinal.erro, 'a recusa não apareceu na tela');
    assert.equal(banco().one<{ total: number }>('SELECT COUNT(*) AS total FROM sessions')?.total, 0);
  });

  test('com o cofre semeado pela borda e o campo correspondente, entra e recebe cookie de sessão', async () => {
    const cofre = await cofreAnonimo('/central/login');
    prepararRequisicao({ cookies: cofre });

    const destino = await destinoDe(() =>
      central.entrarNaCentral(
        {},
        formulario({
          email: EMAIL_CLIENTE,
          senha: SENHA,
          _csrf: cofre['flex_csrf_anon_central'] as string,
        }),
      ),
    );

    assert.equal(destino, '/central');
    const sessao = cookieGravado(NOME_COOKIE.CLIENTE);
    assert.ok(sessao?.value, 'o cookie de sessão não foi gravado');
    assert.equal(sessao?.httpOnly, true);
    assert.equal(sessao?.sameSite, 'strict');
    // E o cofre da sessão foi emitido: a partir daqui o token anônimo não serve.
    assert.ok(cookieGravado('flex_csrf_central')?.value);
  });

  test('o token do cofre anônimo não serve para mutação já autenticada', async () => {
    const cofre = await cofreAnonimo('/central/login');
    prepararRequisicao({ cookies: cofre });
    const tokenAnonimo = cofre['flex_csrf_anon_central'] as string;

    await destinoDe(() =>
      central.entrarNaCentral(
        {},
        formulario({ email: EMAIL_CLIENTE, senha: SENHA, _csrf: tokenAnonimo }),
      ),
    );

    // Segunda requisição: já com sessão, apresentando o token anônimo de antes.
    prepararRequisicao({ cookies: cookiesParaProximaRequisicao() });
    const destino = await destinoDe(() => central.sairDaCentral(formulario({ _csrf: tokenAnonimo })));

    // Recusa não derruba a sessão: manda de volta para dentro da Central.
    assert.equal(destino, '/central');
    assert.equal(
      banco().one<{ total: number }>(
        'SELECT COUNT(*) AS total FROM sessions WHERE revogada_em IS NULL',
      )?.total,
      1,
    );
  });

  test('o token da Central não vale no Painel, nem o do Painel na Central', async () => {
    const cofreCentral = await cofreAnonimo('/central/login');
    const cofrePainel = await cofreAnonimo('/admin/login');

    // Cookie do Painel, campo do Painel, mas a ação é da Central: o cofre lido
    // é o da Central, que está vazio.
    prepararRequisicao({ cookies: cofrePainel });
    const naCentral = await central.entrarNaCentral(
      {},
      formulario({
        email: EMAIL_CLIENTE,
        senha: SENHA,
        _csrf: cofrePainel['flex_csrf_anon_painel'] as string,
      }),
    );
    assert.ok(naCentral.erro, 'a Central aceitou um token do Painel');

    prepararRequisicao({ cookies: cofreCentral });
    const noPainel = await painel.entrarNoPainel(
      {},
      formulario({
        email: EMAIL_FLEX,
        senha: SENHA,
        _csrf: cofreCentral['flex_csrf_anon_central'] as string,
      }),
    );
    assert.ok(noPainel.erro, 'o Painel aceitou um token da Central');
    assert.equal(banco().one<{ total: number }>('SELECT COUNT(*) AS total FROM sessions')?.total, 0);
  });

  test('requisição de outra origem é recusada mesmo com o par de CSRF correto', async () => {
    const cofre = await cofreAnonimo('/central/login');
    prepararRequisicao({ cookies: cofre, origem: 'https://site-de-terceiro.test' });

    const estadoFinal = await central.entrarNaCentral(
      {},
      formulario({
        email: EMAIL_CLIENTE,
        senha: SENHA,
        _csrf: cofre['flex_csrf_anon_central'] as string,
      }),
    );

    assert.ok(estadoFinal.erro);
    assert.equal(banco().one<{ total: number }>('SELECT COUNT(*) AS total FROM sessions')?.total, 0);
  });

  test('usuário da equipe Flex não entra pela Central', async () => {
    const cofre = await cofreAnonimo('/central/login');
    prepararRequisicao({ cookies: cofre });

    const estadoFinal = await central.entrarNaCentral(
      {},
      formulario({
        email: EMAIL_FLEX,
        senha: SENHA,
        _csrf: cofre['flex_csrf_anon_central'] as string,
      }),
    );

    assert.ok(estadoFinal.erro);
    assert.equal(banco().one<{ total: number }>('SELECT COUNT(*) AS total FROM sessions')?.total, 0);
  });
});

// ---------------------------------------------------------------------------
// 3. Segundo fator: a barreira que separa "autenticado" de "dentro"
// ---------------------------------------------------------------------------

describe('barreira do segundo fator no Painel', () => {
  async function entrarNoPainelComSenha(): Promise<Record<string, string>> {
    const cofre = await cofreAnonimo('/admin/login');
    prepararRequisicao({ cookies: cofre });
    const destino = await destinoDe(() =>
      painel.entrarNoPainel(
        {},
        formulario({
          email: EMAIL_FLEX,
          senha: SENHA,
          _csrf: cofre['flex_csrf_anon_painel'] as string,
        }),
      ),
    );
    assert.equal(destino, '/admin/mfa', 'o admin master entrou sem passar pelo segundo fator');
    return cookiesParaProximaRequisicao();
  }

  test('o admin master para na tela de segundo fator, e a sessão nasce pendente', async () => {
    await entrarNoPainelComSenha();

    const sessao = banco().one<{ mfa_exigido: number; mfa_verificado_em: string | null }>(
      'SELECT mfa_exigido, mfa_verificado_em FROM sessions',
    );
    assert.equal(sessao?.mfa_exigido, 1);
    assert.equal(sessao?.mfa_verificado_em, null);
  });

  test('a sessão pendente não abre página da área', async () => {
    const cookies = await entrarNoPainelComSenha();
    prepararRequisicao({ cookies });

    const { sessaoDaArea } = await import('../../lib/auth/servidor.ts');
    const leitura = sessaoDaArea('PAINEL');

    assert.equal(leitura.ok, false);
    assert.equal(leitura.ok === false && leitura.motivo, 'mfa_pendente');
  });

  test('código errado não libera; o código certo libera e leva para o Painel', async () => {
    const db = banco();
    const inscricao = iniciarInscricaoMfa(db, 'usr_flex');
    // A inscrição é confirmada com o código de um passo **anterior**: o código
    // já usado não serve de novo, nem dentro dos 30 segundos de validade. Usar
    // o passo atual aqui faria a verificação seguinte ser recusada por reuso —
    // que é a regra funcionando, não um defeito.
    const antes = new Date(Date.now() - 90_000);
    confirmarInscricaoMfa(db, 'usr_flex', codigoAtual(inscricao.segredoBase32, antes), antes);

    const cookies = await entrarNoPainelComSenha();
    const tokenCsrf = cookieGravado('flex_csrf_painel')?.value as string;
    assert.ok(tokenCsrf, 'o cofre da sessão não foi emitido no login');

    prepararRequisicao({ cookies });
    const recusado = await painel.verificarMfaDaSessao(
      {},
      formulario({ codigo: '000000', _csrf: tokenCsrf }),
    );
    assert.ok(recusado.erro, 'o código errado passou');
    assert.equal(
      db.one<{ mfa_verificado_em: string | null }>('SELECT mfa_verificado_em FROM sessions')
        ?.mfa_verificado_em,
      null,
    );

    prepararRequisicao({ cookies });
    const destino = await destinoDe(() =>
      painel.verificarMfaDaSessao(
        {},
        formulario({
          codigo: codigoAtual(inscricao.segredoBase32, new Date()),
          _csrf: tokenCsrf,
        }),
      ),
    );

    assert.equal(destino, '/admin');
    assert.ok(
      db.one<{ mfa_verificado_em: string | null }>('SELECT mfa_verificado_em FROM sessions')
        ?.mfa_verificado_em,
    );
  });

  test('o segundo fator também exige o par de CSRF', async () => {
    const cookies = await entrarNoPainelComSenha();
    prepararRequisicao({ cookies });

    const estadoFinal = await painel.verificarMfaDaSessao({}, formulario({ codigo: '123456' }));

    assert.ok(estadoFinal.erro, 'o segundo fator aceitou requisição sem token de CSRF');
  });
});

// ---------------------------------------------------------------------------
// 4. Redefinição de senha: do link do e-mail até a senha trocada
// ---------------------------------------------------------------------------

describe('redefinição de senha pela Server Action', () => {
  const SENHA_NOVA = 'OutraSenhaBoa!2026';

  async function pedirLink(): Promise<string> {
    const { solicitarRedefinicao } = await import('../../lib/auth/recuperacao-senha.ts');
    const { criarPortaEmailDev, definirPortaEmail } = await import(
      '../../lib/integracoes/email/index.ts'
    );
    const caixa = criarPortaEmailDev();
    definirPortaEmail(caixa);
    await solicitarRedefinicao(banco(), { email: EMAIL_CLIENTE, escopo: 'CLIENTE' });
    definirPortaEmail(null);

    const texto = caixa.porEtiqueta('senha.reset').at(-1)?.mensagem.texto ?? '';
    const achado = /token=([A-Za-z0-9_%-]+)/.exec(texto);
    assert.ok(achado, 'o e-mail não trouxe o link com token');
    return decodeURIComponent(achado[1] as string);
  }

  test('sem o par de CSRF, o token não é gasto e a senha não muda', async () => {
    const token = await pedirLink();
    const cofre = await cofreAnonimo('/central/redefinir-senha');
    prepararRequisicao({ cookies: cofre });

    const estadoFinal = await central.redefinirSenhaDaCentral(
      {},
      formulario({ token, senha: SENHA_NOVA, confirmacao: SENHA_NOVA }),
    );

    assert.ok(estadoFinal.erro);
    assert.equal(estadoFinal.concluido, undefined);
    const { validarTokenReset } = await import('../../lib/auth/recuperacao-senha.ts');
    assert.equal(validarTokenReset(banco(), token).ok, true, 'o token foi gasto por uma recusa');
  });

  test('com o par de CSRF, troca a senha e derruba as sessões abertas', async () => {
    const token = await pedirLink();
    const cofre = await cofreAnonimo('/central/redefinir-senha');

    // Uma sessão aberta antes da troca, para provar que ela cai.
    const { criarSessao } = await import('../../lib/auth/sessao.ts');
    criarSessao(banco(), { userId: 'usr_cli', escopo: 'CLIENTE', organizationId: 'org_a' });

    prepararRequisicao({ cookies: cofre });
    const estadoFinal = await central.redefinirSenhaDaCentral(
      {},
      formulario({
        token,
        senha: SENHA_NOVA,
        confirmacao: SENHA_NOVA,
        _csrf: cofre['flex_csrf_anon_central'] as string,
      }),
    );

    assert.equal(estadoFinal.concluido, true);
    assert.equal(
      banco().one<{ total: number }>(
        'SELECT COUNT(*) AS total FROM sessions WHERE revogada_em IS NULL',
      )?.total,
      0,
    );

    // E a senha nova entra de verdade, pelo mesmo caminho de sempre.
    const cofreLogin = await cofreAnonimo('/central/login');
    prepararRequisicao({ cookies: cofreLogin });
    const destino = await destinoDe(() =>
      central.entrarNaCentral(
        {},
        formulario({
          email: EMAIL_CLIENTE,
          senha: SENHA_NOVA,
          _csrf: cofreLogin['flex_csrf_anon_central'] as string,
        }),
      ),
    );
    assert.equal(destino, '/central');

    // Devolve a senha original para os próximos testes do arquivo.
    banco().run('UPDATE users SET senha_hash = ? WHERE id = ?', [
      gerarHashSenha(SENHA),
      'usr_cli',
    ]);
  });
});

// ---------------------------------------------------------------------------
// 5. Isolamento entre empresas na camada de requisição
// ---------------------------------------------------------------------------

describe('isolamento', () => {
  test('a organização da sessão vem da sessão, não do que a requisição pedir', async () => {
    const db = banco();
    const agora = new Date().toISOString();
    db.run(
      `INSERT OR IGNORE INTO organizations (id, razao_social, criado_em, atualizado_em)
       VALUES ('org_b', 'Beta Leilões', ?, ?)`,
      [agora, agora],
    );

    const cofre = await cofreAnonimo('/central/login');
    prepararRequisicao({ cookies: cofre });
    await destinoDe(() =>
      central.entrarNaCentral(
        {},
        formulario({
          email: EMAIL_CLIENTE,
          senha: SENHA,
          _csrf: cofre['flex_csrf_anon_central'] as string,
        }),
      ),
    );

    // A requisição seguinte tenta apontar para a outra empresa por todos os
    // caminhos que um navegador controla.
    prepararRequisicao({
      cookies: { ...cookiesParaProximaRequisicao(), organization_id: 'org_b' },
    });
    estado.cabecalhos.set('x-organization-id', 'org_b');

    const { sessaoDaArea } = await import('../../lib/auth/servidor.ts');
    const leitura = sessaoDaArea('CENTRAL');

    assert.equal(leitura.ok, true);
    assert.equal(leitura.ok && leitura.ctx.organizationId, 'org_a');
  });
});
