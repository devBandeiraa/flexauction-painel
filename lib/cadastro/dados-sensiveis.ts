/**
 * Os dados que a empresa não muda sozinha (seção 5.2, segundo item).
 *
 * Razão social, CNPJ e os dados do representante legal constam do contrato.
 * Alterá-los é pedido, não edição: a empresa diz o que quer e por quê, a Flex
 * confere, e só a aprovação move o valor da ficha.
 *
 * Este módulo é a definição única do conjunto: o `<select>` do formulário, a
 * validação do pedido, o `CHECK` da migração 017, o rótulo da tela do cliente
 * e o da tela da equipe saem desta lista. Campo novo entra aqui e no `CHECK`,
 * e não em seis lugares esperando divergir.
 *
 * Sem import de banco e sem `next/headers`, de propósito: o componente de
 * formulário é `'use client'` e precisa dos rótulos e dos limites.
 */
import {
  apenasDigitos,
  analisarCnpj,
  formatarCnpj,
  type MotivoDocumentoInvalido,
} from '../dominio/documentos-br.ts';
import { LIMITE_EMPRESA } from './limites.ts';

/** Quanto texto cabe em cada parte do pedido. */
export const LIMITE_SOLICITACAO = {
  justificativa: 600,
  motivoDecisao: 600,
} as const;

/**
 * Campo sensível: coluna de `organizations`, rótulo e como o valor se escreve.
 *
 * `tipo` decide a validação e a aparência: `TEXTO` é uma linha, `PARAGRAFO`
 * é a descrição dos poderes, `CNPJ` é documento com dígito verificador.
 */
export const CAMPOS_SENSIVEIS = [
  {
    coluna: 'razao_social',
    rotulo: 'Razão social',
    tipo: 'TEXTO',
    limite: LIMITE_EMPRESA.razaoSocial,
    ajuda: 'O nome registrado da empresa, como consta no cartão CNPJ.',
  },
  {
    coluna: 'cnpj',
    rotulo: 'CNPJ',
    tipo: 'CNPJ',
    limite: 18,
    ajuda: 'Só com decisão da nossa equipe: o CNPJ identifica a sua conta na plataforma.',
  },
  {
    coluna: 'representante_nome',
    rotulo: 'Representante legal',
    tipo: 'TEXTO',
    limite: LIMITE_EMPRESA.nome,
    ajuda: 'Quem assina pela empresa.',
  },
  {
    coluna: 'representante_cargo',
    rotulo: 'Cargo do representante',
    tipo: 'TEXTO',
    limite: LIMITE_EMPRESA.cargo,
    ajuda: 'Por exemplo: sócio-administrador, diretor, procurador.',
  },
  {
    coluna: 'representante_poderes',
    rotulo: 'Poderes do representante',
    tipo: 'PARAGRAFO',
    limite: LIMITE_EMPRESA.poderes,
    ajuda: 'De onde vêm os poderes de assinar: contrato social, procuração, ata.',
  },
] as const;

export type CampoSensivel = (typeof CAMPOS_SENSIVEIS)[number]['coluna'];

const POR_COLUNA = new Map(CAMPOS_SENSIVEIS.map((c) => [c.coluna as string, c]));

/** O campo é um dos sensíveis? Porta de entrada do que vem da requisição. */
export function eCampoSensivel(valor: unknown): valor is CampoSensivel {
  return typeof valor === 'string' && POR_COLUNA.has(valor);
}

/** Rótulo do campo. Coluna desconhecida volta como ela mesma. */
export function rotuloSensivel(coluna: string): string {
  return POR_COLUNA.get(coluna)?.rotulo ?? coluna;
}

/** Como o valor aparece na tela: CNPJ com máscara, o resto como está. */
export function valorSensivelLegivel(coluna: string, valor: string | null): string | null {
  if (valor === null || valor === '') return null;
  return coluna === 'cnpj' ? formatarCnpj(valor) : valor;
}

/**
 * Texto de uma linha: colapsa **todo** espaço em branco, inclusive quebra de
 * linha. Mesma regra de `dados-empresa.ts` — razão social é uma linha, e um
 * POST montado à mão não pode gravar na ficha um nome partido em duas.
 */
function limpar(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ') : '';
}

/** Parágrafo: preserva a quebra de linha, corta o espaço de sobra. */
function limparParagrafo(valor: unknown): string {
  if (typeof valor !== 'string') return '';
  return valor
    .split('\n')
    .map((linha) => linha.trim().replace(/[ \t]+/g, ' '))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const MENSAGEM_CNPJ: Record<MotivoDocumentoInvalido, string> = {
  vazio: 'Informe o CNPJ.',
  tamanho: 'O CNPJ tem 14 dígitos.',
  repetido: 'Esse CNPJ não existe: todos os dígitos são iguais.',
  digito_verificador: 'Confira o CNPJ: os dígitos verificadores não fecham.',
};

export type ValorPedido = { ok: true; valor: string } | { ok: false; erro: string };

/**
 * Valida o valor pedido para um campo sensível e devolve o que seria gravado.
 *
 * As mesmas regras do cadastro (seção 4.3), e de propósito: é o mesmo dado na
 * mesma coluna, e divergir faria a aprovação gravar na ficha um CNPJ que o
 * cadastro recusaria. O CNPJ é guardado em dígitos, como em todo o resto do
 * sistema; a máscara é da tela.
 */
export function validarValorSensivel(coluna: CampoSensivel, bruto: unknown): ValorPedido {
  const campo = POR_COLUNA.get(coluna);
  if (!campo) return { ok: false, erro: 'Escolha um dos dados que a nossa equipe confere.' };

  if (campo.tipo === 'CNPJ') {
    const analise = analisarCnpj(typeof bruto === 'string' ? bruto : '');
    if (!analise.ok) return { ok: false, erro: MENSAGEM_CNPJ[analise.motivo] };
    return { ok: true, valor: apenasDigitos(bruto as string) };
  }

  const valor = campo.tipo === 'PARAGRAFO' ? limparParagrafo(bruto) : limpar(bruto);
  if (valor === '') return { ok: false, erro: `Informe o novo valor de ${campo.rotulo}.` };
  if (valor.length > campo.limite) {
    return { ok: false, erro: `Use até ${campo.limite} caracteres.` };
  }
  return { ok: true, valor };
}

/**
 * Valida a justificativa do pedido.
 *
 * Obrigatória: quem aprova decide a partir dela. Um pedido sem motivo chega à
 * equipe como "mude para X" sem nada que sustente a mudança, e a conferência
 * passa a ser adivinhação — ou aprovação automática, que é o que esta tela
 * existe para não ser (D-287).
 */
export function validarJustificativa(bruto: unknown): ValorPedido {
  const valor = limparParagrafo(bruto);
  if (valor === '') {
    return { ok: false, erro: 'Diga por que o dado mudou. É o que a nossa equipe confere.' };
  }
  if (valor.length > LIMITE_SOLICITACAO.justificativa) {
    return { ok: false, erro: `Use até ${LIMITE_SOLICITACAO.justificativa} caracteres.` };
  }
  return { ok: true, valor };
}

/** Valida o motivo que a equipe escreve ao decidir. Obrigatório na recusa. */
export function validarMotivoDecisao(bruto: unknown, obrigatorio: boolean): ValorPedido {
  const valor = limparParagrafo(bruto);
  if (valor === '') {
    if (!obrigatorio) return { ok: true, valor: '' };
    return { ok: false, erro: 'Escreva o motivo da recusa: o cliente lê esse texto.' };
  }
  if (valor.length > LIMITE_SOLICITACAO.motivoDecisao) {
    return { ok: false, erro: `Use até ${LIMITE_SOLICITACAO.motivoDecisao} caracteres.` };
  }
  return { ok: true, valor };
}
