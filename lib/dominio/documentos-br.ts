/**
 * CNPJ e CPF: normalização, dígitos verificadores e formatação (seção 4.3).
 *
 * Módulo puro, sem banco e sem rede. Validar o dígito verificador não diz que a
 * empresa existe — diz que o número é bem formado. A existência e a situação
 * cadastral vêm da consulta externa (`lib/integracoes/cadastro-empresa/`), cujo
 * fornecedor é decisão humana.
 *
 * O que fica guardado no banco é sempre a forma **normalizada** (só dígitos):
 * máscara é assunto de apresentação, e índice único sobre texto mascarado deixa
 * passar o mesmo CNPJ duas vezes com pontuação diferente.
 */

const SO_DIGITOS = /\D+/g;

/** Tira máscara e espaço. `null` e `undefined` viram string vazia. */
export function apenasDigitos(valor: string | null | undefined): string {
  return (valor ?? '').replace(SO_DIGITOS, '');
}

function todosIguais(digitos: string): boolean {
  return digitos.length > 0 && /^(\d)\1*$/.test(digitos);
}

/**
 * Dígito verificador por módulo 11 com pesos cíclicos, que é o algoritmo do
 * CPF e do CNPJ. `pesos` é lido da direita para a esquerda sobre `base`.
 */
function digitoModulo11(base: string, pesos: readonly number[]): number {
  let soma = 0;
  for (let i = 0; i < base.length; i += 1) {
    soma += Number(base[i]) * (pesos[i] as number);
  }
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

const PESOS_CNPJ_1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const;
const PESOS_CNPJ_2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const;
const PESOS_CPF_1 = [10, 9, 8, 7, 6, 5, 4, 3, 2] as const;
const PESOS_CPF_2 = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2] as const;

/**
 * CNPJ válido? Confere o tamanho e os dois dígitos verificadores.
 *
 * Sequência repetida (`00000000000000`) é recusada: todas passam no módulo 11,
 * e nenhuma é CNPJ de empresa nenhuma. É o caso que mais aparece em formulário
 * preenchido às pressas.
 */
export function cnpjValido(valor: string | null | undefined): boolean {
  const d = apenasDigitos(valor);
  if (d.length !== 14) return false;
  if (todosIguais(d)) return false;
  const base = d.slice(0, 12);
  const dv1 = digitoModulo11(base, PESOS_CNPJ_1);
  const dv2 = digitoModulo11(base + String(dv1), PESOS_CNPJ_2);
  return d === `${base}${dv1}${dv2}`;
}

/** CPF válido? Mesmas regras, onze dígitos. */
export function cpfValido(valor: string | null | undefined): boolean {
  const d = apenasDigitos(valor);
  if (d.length !== 11) return false;
  if (todosIguais(d)) return false;
  const base = d.slice(0, 9);
  const dv1 = digitoModulo11(base, PESOS_CPF_1);
  const dv2 = digitoModulo11(base + String(dv1), PESOS_CPF_2);
  return d === `${base}${dv1}${dv2}`;
}

/** `12.345.678/0001-95`. Entrada inválida volta como veio, sem máscara errada. */
export function formatarCnpj(valor: string | null | undefined): string {
  const d = apenasDigitos(valor);
  if (d.length !== 14) return (valor ?? '').trim();
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

/** `123.456.789-09`. */
export function formatarCpf(valor: string | null | undefined): string {
  const d = apenasDigitos(valor);
  if (d.length !== 11) return (valor ?? '').trim();
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

/**
 * CPF mascarado para tela e log: `***.456.789-**`.
 *
 * O CPF é dado pessoal de acesso restrito (seção 4.3). Onde a pessoa só precisa
 * reconhecer o número, é esta forma que aparece; o valor inteiro exige
 * permissão e fica registrado na auditoria.
 */
export function cpfMascarado(valor: string | null | undefined): string {
  const d = apenasDigitos(valor);
  if (d.length !== 11) return '';
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}

export type MotivoDocumentoInvalido = 'vazio' | 'tamanho' | 'repetido' | 'digito_verificador';

export type ResultadoDocumento =
  | { ok: true; valor: string; formatado: string }
  | { ok: false; motivo: MotivoDocumentoInvalido; mensagem: string };

const MENSAGEM: Record<MotivoDocumentoInvalido, (rotulo: string, digitos: number) => string> = {
  vazio: (rotulo) => `Informe o ${rotulo}.`,
  tamanho: (rotulo, digitos) => `O ${rotulo} tem ${digitos} dígitos.`,
  repetido: (rotulo) => `Esse ${rotulo} não é válido: todos os dígitos são iguais.`,
  digito_verificador: (rotulo) => `O ${rotulo} informado não passa na verificação. Confira os números.`,
};

function analisar(
  valor: string | null | undefined,
  rotulo: string,
  digitos: number,
  valido: (v: string) => boolean,
  formatar: (v: string) => string,
): ResultadoDocumento {
  const d = apenasDigitos(valor);
  const recusar = (motivo: MotivoDocumentoInvalido): ResultadoDocumento => ({
    ok: false,
    motivo,
    mensagem: MENSAGEM[motivo](rotulo, digitos),
  });

  if (d === '') return recusar('vazio');
  if (d.length !== digitos) return recusar('tamanho');
  if (todosIguais(d)) return recusar('repetido');
  if (!valido(d)) return recusar('digito_verificador');
  return { ok: true, valor: d, formatado: formatar(d) };
}

/**
 * Analisa o CNPJ e devolve o valor normalizado ou o motivo da recusa.
 *
 * É o que a validação do servidor usa: além do booleano, a tela precisa dizer
 * **o que** está errado, e o motivo é um código estável (não a frase), para o
 * teste não depender de texto.
 */
export function analisarCnpj(valor: string | null | undefined): ResultadoDocumento {
  return analisar(valor, 'CNPJ', 14, cnpjValido, formatarCnpj);
}

export function analisarCpf(valor: string | null | undefined): ResultadoDocumento {
  return analisar(valor, 'CPF', 11, cpfValido, formatarCpf);
}

/** UFs do Brasil, para validar o endereço do cadastro (seção 4.3). */
export const UFS = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT',
  'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
] as const;

export type Uf = (typeof UFS)[number];

export function ufValida(valor: string | null | undefined): valor is Uf {
  return (UFS as readonly string[]).includes((valor ?? '').trim().toUpperCase());
}

/** CEP só tem forma: a existência depende de consulta, que não é deste módulo. */
export function cepValido(valor: string | null | undefined): boolean {
  const d = apenasDigitos(valor);
  return d.length === 8 && !todosIguais(d);
}

export function formatarCep(valor: string | null | undefined): string {
  const d = apenasDigitos(valor);
  if (d.length !== 8) return (valor ?? '').trim();
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

/**
 * Telefone brasileiro: 10 dígitos (fixo) ou 11 (celular), com DDD de 11 a 99.
 * Aceita o prefixo 55 e o descarta, porque é o que vem de campo com máscara
 * internacional.
 */
export function telefoneValido(valor: string | null | undefined): boolean {
  let d = apenasDigitos(valor);
  if (d.length === 13 && d.startsWith('55')) d = d.slice(2);
  if (d.length === 12 && d.startsWith('55')) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return false;
  const ddd = Number(d.slice(0, 2));
  if (ddd < 11 || ddd > 99) return false;
  // Celular brasileiro começa por 9 depois do DDD; fixo nunca começa por 0 ou 1.
  if (d.length === 11 && d[2] !== '9') return false;
  if (d.length === 10 && (d[2] === '0' || d[2] === '1')) return false;
  return true;
}

export function normalizarTelefone(valor: string | null | undefined): string {
  let d = apenasDigitos(valor);
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  return d;
}

/**
 * Telefone para leitura humana: `(41) 99999-8888` ou `(41) 3333-4444`.
 *
 * O banco guarda só dígitos, que é o que serve a busca e a comparação. Mas
 * campo de formulário preenchido com `4133334444` obriga a pessoa a contar
 * dígitos para conferir o próprio telefone — então a formatação acontece na
 * borda, ao exibir. Fora dos dois tamanhos conhecidos, devolve o que recebeu:
 * inventar máscara em número estrangeiro ou incompleto é pior que não formatar.
 */
export function formatarTelefone(valor: string | null | undefined): string {
  const d = normalizarTelefone(valor);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return (valor ?? '').trim();
}
