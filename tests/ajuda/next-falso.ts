/**
 * Faz o código de produção do Next.js rodar dentro do `node --test`.
 *
 * Três resoluções são ajustadas, e nenhuma delas muda uma linha do código sob
 * teste — que é o ponto: o teste exercita `middleware.ts` e as Server Actions
 * como estão, não uma cópia adaptada.
 *
 *  * `next/server` → `next/server.js`. O pacote não declara `exports`, então o
 *    especificador sem extensão só resolve pelo empacotador do Next;
 *  * `@/...` → caminho do projeto. É o alias do `tsconfig`, que o Node não lê;
 *  * `next/headers` e `next/navigation` → módulos falsos ligados ao contexto de
 *    `contexto-next.ts`. São as duas únicas portas do Next que dependem do
 *    runtime de requisição; o resto do caminho é código nosso de verdade.
 *
 * **Importe este módulo antes** de qualquer `await import()` do código sob
 * teste: os ganchos precisam estar registrados na hora da resolução.
 */
import { registerHooks } from 'node:module';
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RAIZ = new URL('../../', import.meta.url);
const CONTEXTO = new URL('./contexto-next.ts', import.meta.url).href;

const FALSOS: Record<string, string> = {
  'next/headers': `
    import { estado } from ${JSON.stringify(CONTEXTO)};
    export function cookies() {
      return {
        get(nome) {
          const valor = estado.cookies.get(nome);
          return valor === undefined ? undefined : { name: nome, value: valor };
        },
        getAll() {
          return [...estado.cookies].map(([name, value]) => ({ name, value }));
        },
        has(nome) {
          return estado.cookies.has(nome);
        },
        set(primeiro, valor, opcoes) {
          const cookie =
            typeof primeiro === 'object'
              ? { ...primeiro }
              : { name: primeiro, value: valor, ...(opcoes ?? {}) };
          estado.definidos.push(cookie);
        },
        delete(nome) {
          estado.definidos.push({ name: nome, value: '', maxAge: 0 });
        },
      };
    }
    export function headers() {
      return estado.cabecalhos;
    }
  `,
  'next/navigation': `
    import { RedirecionamentoDeTeste } from ${JSON.stringify(CONTEXTO)};
    export function redirect(destino) {
      throw new RedirecionamentoDeTeste(destino);
    }
    export function permanentRedirect(destino) {
      throw new RedirecionamentoDeTeste(destino);
    }
    export function notFound() {
      throw new Error('notFound()');
    }
  `,
};

/**
 * `@/lib/x` para um arquivo de verdade.
 *
 * A extensão vem **antes** do caminho cru, e o candidato precisa ser arquivo, e
 * não diretório. Os dois detalhes vieram de um defeito real: a tarefa 7.5 criou
 * `lib/auditoria/` ao lado de `lib/auditoria.ts`, e a ordem antiga resolvia
 * `@/lib/auditoria` para a **pasta** — `existsSync` diz sim para diretório, e o
 * carregamento morria com `EISDIR` em um teste que não tinha relação nenhuma
 * com auditoria. O Node resolve `./x.ts` antes de `./x/`, e aqui é o mesmo.
 */
function resolverAlias(especificador: string): string | null {
  const relativo = especificador.slice(2);
  for (const tentativa of [`${relativo}.ts`, `${relativo}.tsx`, relativo, `${relativo}/index.ts`]) {
    const url = new URL(tentativa, RAIZ);
    const caminho = fileURLToPath(url);
    if (existsSync(caminho) && statSync(caminho).isFile()) return url.href;
  }
  return null;
}

registerHooks({
  resolve(especificador, contexto, proximo) {
    if (especificador in FALSOS) {
      return { url: `flex-falso:${especificador}`, shortCircuit: true, format: 'module' };
    }
    if (especificador === 'next/server') return proximo('next/server.js', contexto);
    if (especificador.startsWith('@/')) {
      const url = resolverAlias(especificador);
      if (url) return { url, shortCircuit: true };
    }
    return proximo(especificador, contexto);
  },
  load(url, contexto, proximo) {
    if (url.startsWith('flex-falso:')) {
      const chave = url.slice('flex-falso:'.length);
      return { format: 'module', shortCircuit: true, source: FALSOS[chave] ?? '' };
    }
    return proximo(url, contexto);
  },
});
