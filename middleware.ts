/**
 * Middleware de borda: cabeçalhos de segurança em toda resposta (seção 8).
 *
 * Roda no runtime de borda do Next.js 14, onde não existe `node:*` nem acesso
 * ao banco. Por isso ele só faz o que é puramente textual: gerar o nonce da
 * requisição e escrever os cabeçalhos. Validação de sessão e de CSRF vive no
 * servidor (Node), onde o banco existe.
 *
 * O nonce vai também num cabeçalho de requisição (`x-nonce`), para o layout
 * poder marcar o `<script>` que ele mesmo injeta.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { cabecalhosSeguranca } from './lib/seguranca/cabecalhos.ts';

export function middleware(requisicao: NextRequest): NextResponse {
  // `crypto` global: Web Crypto, disponível na borda — ao contrário de
  // `node:crypto`.
  const nonce = crypto.randomUUID().replaceAll('-', '');
  const producao = process.env.NODE_ENV === 'production';

  const cabecalhosDaRequisicao = new Headers(requisicao.headers);
  cabecalhosDaRequisicao.set('x-nonce', nonce);

  const resposta = NextResponse.next({ request: { headers: cabecalhosDaRequisicao } });
  for (const [nome, valor] of Object.entries(cabecalhosSeguranca({ nonce, producao }))) {
    resposta.headers.set(nome, valor);
  }
  return resposta;
}

export const config = {
  // Fora: artefatos estáticos do próprio Next.js e o favicon. A CSP de um
  // arquivo de bundle não protege nada e só encarece cada requisição.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
