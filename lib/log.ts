/**
 * Log estruturado em JSON, com redação de segredo.
 *
 * A seção 8 proíbe segredo, senha e token em log. Proibir por disciplina não
 * funciona: basta alguém passar o objeto inteiro da requisição uma vez. Então a
 * redação é do emissor — qualquer campo cujo nome soe a credencial sai como
 * `[redigido]`, em qualquer profundidade, e valores com cara de token também.
 *
 * Uma linha JSON por evento, para a ferramenta de log agregar sem regex. O
 * destino é injetável para que o teste leia o que seria escrito.
 */
import { config } from './config/ambiente.ts';

export type NivelLog = 'debug' | 'info' | 'warn' | 'error';

const ORDEM: Record<NivelLog, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Nomes de campo que nunca saem em log, em qualquer caixa ou separador. */
const CAMPOS_PROIBIDOS = [
  'senha',
  'senha_nova',
  'senha_atual',
  'password',
  'passwd',
  'token',
  'token_hash',
  'refresh',
  'secret',
  'segredo',
  'authorization',
  'cookie',
  'set-cookie',
  'csrf',
  'apikey',
  'api_key',
  'chave',
  'chaveprivada',
  'private_key',
  'cvv',
  'cvc',
  'cartao',
  'card',
  'pan',
  'numero_cartao',
  'codigo',
  'mfa',
  'otp',
  'totp',
  'recovery',
  'assinatura',
  'signature',
];

export const MARCA_REDIGIDO = '[redigido]';

function normalizar(nome: string): string {
  return nome.toLowerCase().replaceAll(/[^a-z]/g, '');
}

const PROIBIDOS = new Set(CAMPOS_PROIBIDOS.map(normalizar));

/**
 * O nome do campo soa a credencial? Usado pelo log e pela auditoria: trilha de
 * auditoria registra *que* a senha mudou, nunca de qual valor para qual.
 */
export function campoSensivel(nome: string): boolean {
  const n = normalizar(nome);
  if (PROIBIDOS.has(n)) return true;
  // `senha_hash`, `tokenDeSessao`, `x-api-key-interna`: conter já basta.
  return [...PROIBIDOS].some((p) => p.length >= 3 && n.includes(p));
}

/** Valores que carregam credencial mesmo em campo de nome inocente. */
const VALOR_SUSPEITO = [
  /^Bearer\s+\S+/i,
  /^Basic\s+\S+/i,
  // JWT.
  /^[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/,
  // Hex longo: token de sessão, hash, chave.
  /^[0-9a-f]{40,}$/i,
];

function valorSuspeito(valor: string): boolean {
  return VALOR_SUSPEITO.some((r) => r.test(valor));
}

/**
 * Copia o dado trocando o que não pode sair por `[redigido]`.
 * Objeto cíclico, função e `undefined` saem como marcador, para que o
 * `JSON.stringify` nunca falhe no meio de um log.
 */
export function redigir(valor: unknown, profundidade = 0, vistos = new WeakSet<object>()): unknown {
  if (valor === null) return null;
  if (typeof valor === 'string') return valorSuspeito(valor) ? MARCA_REDIGIDO : valor;
  if (typeof valor === 'number' || typeof valor === 'boolean') return valor;
  if (typeof valor === 'bigint') return valor.toString();
  if (typeof valor === 'function' || typeof valor === 'symbol') return '[não serializável]';
  if (typeof valor === 'undefined') return undefined;
  if (valor instanceof Date) return valor.toISOString();
  if (valor instanceof Error) {
    return {
      nome: valor.name,
      mensagem: valor.message,
      // Pilha é útil e não guarda segredo; a mensagem já passou pela redação.
      pilha: valor.stack?.split('\n').slice(0, 6).join('\n'),
    };
  }

  if (profundidade >= 6) return '[profundo]';
  if (typeof valor === 'object') {
    if (vistos.has(valor)) return '[cíclico]';
    vistos.add(valor);

    if (Array.isArray(valor)) {
      return valor.slice(0, 50).map((v) => redigir(v, profundidade + 1, vistos));
    }
    if (valor instanceof Map) {
      return redigir(Object.fromEntries(valor), profundidade + 1, vistos);
    }
    if (valor instanceof Set) {
      return redigir([...valor], profundidade + 1, vistos);
    }

    const saida: Record<string, unknown> = {};
    for (const [chave, v] of Object.entries(valor)) {
      saida[chave] = campoSensivel(chave) ? MARCA_REDIGIDO : redigir(v, profundidade + 1, vistos);
    }
    return saida;
  }
  return '[não serializável]';
}

export type Escritor = (linha: string) => void;

let escritor: Escritor = (linha) => process.stdout.write(`${linha}\n`);

/** Troca o destino do log. Serve ao teste; em produção o padrão é a saída. */
export function definirEscritor(novo: Escritor | null): void {
  escritor = novo ?? ((linha) => process.stdout.write(`${linha}\n`));
}

function nivelMinimo(): number {
  const configurado = config.logNivel.toLowerCase();
  return ORDEM[configurado as NivelLog] ?? ORDEM.info;
}

export type DadosLog = Record<string, unknown>;

function emitir(nivel: NivelLog, evento: string, dados?: DadosLog): void {
  if (ORDEM[nivel] < nivelMinimo()) return;

  const registro = {
    ts: new Date().toISOString(),
    nivel,
    evento,
    ...(redigir(dados ?? {}) as DadosLog),
  };

  let linha: string;
  try {
    linha = JSON.stringify(registro);
  } catch {
    linha = JSON.stringify({ ts: registro.ts, nivel, evento, erro: 'log não serializável' });
  }
  escritor(linha);
}

export const log = {
  debug: (evento: string, dados?: DadosLog) => emitir('debug', evento, dados),
  info: (evento: string, dados?: DadosLog) => emitir('info', evento, dados),
  warn: (evento: string, dados?: DadosLog) => emitir('warn', evento, dados),
  error: (evento: string, dados?: DadosLog) => emitir('error', evento, dados),
};
