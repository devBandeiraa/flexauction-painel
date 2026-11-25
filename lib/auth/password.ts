/**
 * Hash de senha (ver D-004).
 *
 * Formato armazenado: `scrypt$<N>$<r>$<p>$<sal em base64url>$<hash em base64url>`
 *
 * O prefixo com algoritmo e parâmetros permite endurecer os parâmetros depois
 * sem invalidar senha existente: `verificarSenha` devolve `precisaRehash` e o
 * login reescreve o hash com os parâmetros atuais.
 *
 * Senha nunca é registrada em log nem devolvida em resposta. Este módulo não
 * importa nada de `lib/db`: é função pura sobre texto.
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const ALGORITMO = 'scrypt';

/** Parâmetros atuais. Aumentar o custo aqui dispara rehash no login seguinte. */
export const PARAMETROS_ATUAIS = {
  N: 2 ** 16,
  r: 8,
  p: 1,
  tamanhoSal: 16,
  tamanhoHash: 64,
} as const;

// 128 * N * r = 64 MiB com os parâmetros atuais; o padrão do Node (32 MiB) não basta.
const MAXMEM = 192 * 1024 * 1024;

export const SENHA_TAMANHO_MINIMO = 10;
export const SENHA_TAMANHO_MAXIMO = 200;

function derivar(senha: string, sal: Buffer, N: number, r: number, p: number, tamanho: number) {
  return scryptSync(senha.normalize('NFKC'), sal, tamanho, { N, r, p, maxmem: MAXMEM });
}

export function gerarHashSenha(senha: string): string {
  const { N, r, p, tamanhoSal, tamanhoHash } = PARAMETROS_ATUAIS;
  const sal = randomBytes(tamanhoSal);
  const hash = derivar(senha, sal, N, r, p, tamanhoHash);
  return [ALGORITMO, N, r, p, sal.toString('base64url'), hash.toString('base64url')].join('$');
}

export type ResultadoVerificacao = {
  /** A senha corresponde ao hash armazenado. */
  ok: boolean;
  /** O hash foi gerado com parâmetros antigos e deve ser reescrito. */
  precisaRehash: boolean;
};

export function verificarSenha(senha: string, hashArmazenado: string): ResultadoVerificacao {
  const partes = hashArmazenado.split('$');
  if (partes.length !== 6 || partes[0] !== ALGORITMO) {
    // Hash malformado ou de algoritmo desconhecido não é "senha errada": é
    // dado corrompido, e falhar em silêncio esconderia o problema.
    throw new Error('Hash de senha em formato desconhecido.');
  }

  const N = Number(partes[1]);
  const r = Number(partes[2]);
  const p = Number(partes[3]);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) {
    throw new Error('Hash de senha com parâmetros inválidos.');
  }

  let sal: Buffer;
  let esperado: Buffer;
  try {
    sal = Buffer.from(partes[4] ?? '', 'base64url');
    esperado = Buffer.from(partes[5] ?? '', 'base64url');
  } catch {
    throw new Error('Hash de senha com codificação inválida.');
  }
  if (sal.length === 0 || esperado.length === 0) {
    throw new Error('Hash de senha incompleto.');
  }

  const calculado = derivar(senha, sal, N, r, p, esperado.length);
  const ok = calculado.length === esperado.length && timingSafeEqual(calculado, esperado);

  const desatualizado =
    N !== PARAMETROS_ATUAIS.N ||
    r !== PARAMETROS_ATUAIS.r ||
    p !== PARAMETROS_ATUAIS.p ||
    esperado.length !== PARAMETROS_ATUAIS.tamanhoHash;

  return { ok, precisaRehash: ok && desatualizado };
}

/**
 * Política mínima de senha. Não é validação de interface: o servidor é quem
 * decide (seção 11, "validação de dados no servidor").
 */
export function validarForcaSenha(senha: string): string[] {
  const erros: string[] = [];
  if (senha.length < SENHA_TAMANHO_MINIMO) {
    erros.push(`A senha precisa de pelo menos ${SENHA_TAMANHO_MINIMO} caracteres.`);
  }
  if (senha.length > SENHA_TAMANHO_MAXIMO) {
    erros.push(`A senha pode ter no máximo ${SENHA_TAMANHO_MAXIMO} caracteres.`);
  }
  if (/^\d+$/.test(senha)) {
    erros.push('A senha não pode ser só números.');
  }
  if (/^(.)\1*$/.test(senha)) {
    erros.push('A senha não pode ser um único caractere repetido.');
  }
  return erros;
}
