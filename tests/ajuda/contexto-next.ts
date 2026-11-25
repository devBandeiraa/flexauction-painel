/**
 * Estado de uma requisição falsa, compartilhado com os módulos `next/headers` e
 * `next/navigation` que `next-falso.ts` injeta no lugar dos verdadeiros.
 *
 * Existe por um motivo concreto: até aqui, Server Action e middleware eram
 * testados só por função pura, e dois defeitos reais passaram por centenas de
 * testes verdes justamente na costura — cookie gravado de um lado, lido do
 * outro. Com este contexto, o teste exercita o código **das ações**, com os
 * cookies e os cabeçalhos que uma requisição de verdade traria.
 */

export type CookieDefinido = {
  name: string;
  value: string;
  maxAge?: number;
  path?: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
  [chave: string]: unknown;
};

export type EstadoRequisicao = {
  /** Cookies que o navegador mandaria. */
  cookies: Map<string, string>;
  /** Cabeçalhos da requisição. */
  cabecalhos: Headers;
  /** Cookies que o servidor gravou nesta requisição, na ordem. */
  definidos: CookieDefinido[];
  /** Destino do último `redirect()`. */
  redirecionado: string | null;
};

export const estado: EstadoRequisicao = {
  cookies: new Map(),
  cabecalhos: new Headers(),
  definidos: [],
  redirecionado: null,
};

/** `redirect()` do Next interrompe a execução lançando; aqui também. */
export class RedirecionamentoDeTeste extends Error {
  readonly destino: string;
  constructor(destino: string) {
    super(`redirect(${destino})`);
    this.name = 'RedirecionamentoDeTeste';
    this.destino = destino;
  }
}

export type OpcoesRequisicao = {
  /** Método HTTP. Mutação é POST. */
  metodo?: string;
  /** Cookies que o navegador manda. */
  cookies?: Record<string, string>;
  /** Origem da requisição. Ausente, usa a própria aplicação. */
  origem?: string | null;
  ip?: string | null;
  userAgent?: string | null;
};

/** Prepara o contexto de uma requisição nova e limpa o que sobrou da anterior. */
export function prepararRequisicao(opcoes: OpcoesRequisicao = {}): void {
  estado.cookies = new Map(Object.entries(opcoes.cookies ?? {}));
  estado.definidos = [];
  estado.redirecionado = null;

  const cabecalhos = new Headers();
  // O cabeçalho `Cookie` acompanha o mapa: o porteiro de mutação lê os cookies
  // do cabeçalho (como fora do Next), enquanto a sessão os lê por `cookies()`.
  // Alimentar só um dos dois esconderia metade do caminho.
  if (estado.cookies.size > 0) {
    cabecalhos.set(
      'cookie',
      [...estado.cookies].map(([nome, valor]) => `${nome}=${encodeURIComponent(valor)}`).join('; '),
    );
  }
  if (opcoes.origem !== null) {
    cabecalhos.set('origin', opcoes.origem ?? 'http://localhost:3001');
  }
  cabecalhos.set('user-agent', opcoes.userAgent ?? 'teste/1.0');
  if (opcoes.ip) cabecalhos.set('x-real-ip', opcoes.ip);
  estado.cabecalhos = cabecalhos;
}

/** Último valor gravado para um cookie nesta requisição. */
export function cookieGravado(nome: string): CookieDefinido | undefined {
  return [...estado.definidos].reverse().find((c) => c.name === nome);
}

/**
 * Entrega ao "navegador" os cookies que o servidor acabou de gravar, para a
 * requisição seguinte continuar a sessão. Cookie apagado (`maxAge: 0` ou valor
 * vazio) some, como no navegador.
 */
export function cookiesParaProximaRequisicao(): Record<string, string> {
  const atuais = new Map(estado.cookies);
  for (const cookie of estado.definidos) {
    if (cookie.value === '' || cookie.maxAge === 0) atuais.delete(cookie.name);
    else atuais.set(cookie.name, cookie.value);
  }
  return Object.fromEntries(atuais);
}

/** Captura o `redirect()` de uma ação e devolve o destino. */
export async function destinoDe(acao: () => unknown | Promise<unknown>): Promise<string> {
  try {
    await acao();
  } catch (erro) {
    if (erro instanceof RedirecionamentoDeTeste) return erro.destino;
    throw erro;
  }
  throw new Error('a ação terminou sem redirecionar');
}
