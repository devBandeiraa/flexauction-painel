/**
 * Middleware de borda. Faz três coisas, todas puramente textuais:
 *
 *  1. **cabeçalhos de segurança** em toda resposta (seção 8), com nonce de CSP
 *     por requisição;
 *  2. **semeia o cookie de CSRF** quando ele falta, para o primeiro envio de
 *     formulário já ter par cookie/campo. No Next.js 14 um Server Component não
 *     pode gravar cookie, e o middleware é o único ponto que roda antes da
 *     renderização — por isso a semeadura vive aqui;
 *  3. **barra rota de área sem cookie de sessão**, preservando o destino.
 *
 * Roda no runtime de borda, onde não existe `node:*` nem acesso ao banco. Então
 * o item 3 é só um atalho: **a decisão de verdade é no servidor**, em
 * `lib/auth/servidor.ts`, que confere a sessão contra o banco (validade,
 * revogação, escopo e MFA). Cookie presente aqui não significa sessão válida;
 * significa apenas "vale a pena renderizar e deixar o servidor decidir".
 */
import { NextResponse, type NextRequest } from 'next/server';
import { cabecalhosSeguranca, CABECALHOS_SEM_CACHE } from './lib/seguranca/cabecalhos.ts';
import {
  areaDaRota,
  NOME_COOKIE_CSRF_ANONIMO,
  opcoesCookieCsrf,
  vinculoDe,
} from './lib/seguranca/csrf-comum.ts';
import { RAIZ_DA_AREA, rotaExigeSessao, type Area } from './lib/auth/rotas.ts';
import { gerarTokenCsrfNaBorda } from './lib/seguranca/csrf-borda.ts';
import { NOME_COOKIE } from './lib/auth/cookie.ts';

const COOKIE_SESSAO: Record<Area, string> = {
  PAINEL: NOME_COOKIE.FLEX,
  CENTRAL: NOME_COOKIE.CLIENTE,
};

export async function middleware(requisicao: NextRequest): Promise<NextResponse> {
  // `crypto` global: Web Crypto, disponível na borda — ao contrário de
  // `node:crypto`.
  const nonce = crypto.randomUUID().replaceAll('-', '');
  const producao = process.env.NODE_ENV === 'production';
  const caminho = requisicao.nextUrl.pathname;
  const area = areaDaRota(caminho);

  // --- 3. porta da área ----------------------------------------------------
  const areaProtegida = rotaExigeSessao(caminho);
  if (areaProtegida && !requisicao.cookies.get(COOKIE_SESSAO[areaProtegida])) {
    const raiz = RAIZ_DA_AREA[areaProtegida];
    const destino = requisicao.nextUrl.pathname + requisicao.nextUrl.search;
    const login = requisicao.nextUrl.clone();
    login.pathname = `${raiz}/login`;
    login.search = '';
    // A raiz da área não vira parâmetro: ela já é o destino padrão do login.
    if (destino !== raiz) login.searchParams.set('destino', destino);
    const redirecionamento = NextResponse.redirect(login);
    for (const [nome, valor] of Object.entries(cabecalhosSeguranca({ nonce, producao }))) {
      redirecionamento.headers.set(nome, valor);
    }
    return redirecionamento;
  }

  // --- 2. cookie de CSRF ---------------------------------------------------
  // Só o cofre **anônimo**, e só quando ele falta. O cofre da sessão é escrito
  // pela ação de login, que conhece o id da sessão, e apagado no logout.
  // Como são cookies diferentes, sobra de sessão morta nunca ocupa o lugar do
  // token que a tela de login precisa.
  const nomeCookieAnonimo = NOME_COOKIE_CSRF_ANONIMO[area];
  const vinculoAnonimo = vinculoDe(area);
  let tokenNovo: string | null = null;
  if (!requisicao.cookies.get(nomeCookieAnonimo)) {
    tokenNovo = await gerarTokenCsrfNaBorda(vinculoAnonimo);
    requisicao.cookies.set(nomeCookieAnonimo, tokenNovo);
  }

  // --- 1. cabeçalhos -------------------------------------------------------
  // O nonce segue adiante num cabeçalho de requisição: é de lá que o Next.js o
  // lê para assinar as tags `<script>` que ele mesmo injeta. Sem isto, a CSP
  // com `strict-dynamic` bloquearia o próprio bundle da aplicação — é por isso
  // que o teste de borda confere que o nonce da resposta é o mesmo repassado.
  const cabecalhosDaRequisicao = new Headers(requisicao.headers);
  cabecalhosDaRequisicao.set('x-nonce', nonce);

  const resposta = NextResponse.next({ request: { headers: cabecalhosDaRequisicao } });
  for (const [nome, valor] of Object.entries(cabecalhosSeguranca({ nonce, producao }))) {
    resposta.headers.set(nome, valor);
  }
  // Rota de área é tela com dado de uma organização só: nunca em cache
  // compartilhado, nem no histórico do navegador depois do logout.
  if (areaProtegida) {
    for (const [nome, valor] of Object.entries(CABECALHOS_SEM_CACHE)) {
      resposta.headers.set(nome, valor);
    }
  }
  if (tokenNovo) {
    const { name, ...opcoes } = opcoesCookieCsrf(area);
    resposta.cookies.set({ name, value: tokenNovo, ...opcoes });
  }
  return resposta;
}

export const config = {
  // Fora: artefatos estáticos do próprio Next.js e os ícones. A CSP de um
  // arquivo de bundle não protege nada e só encarece cada requisição.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|favicon.svg|favicon.png).*)'],
};
