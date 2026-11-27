/**
 * Vocabulário único do contrato (seções 5.4, 6.4 e 7).
 *
 * Este módulo é a **única** lista dos conjuntos fechados que
 * `014_contratos.sql` declara em `CHECK` e que não existiam antes: os seis
 * estados do contrato, a espécie da versão e a origem do aceite. O teste de
 * schema compara as duas listas, pelo mesmo motivo de D-006 — duas definições
 * da mesma verdade esperam para divergir.
 *
 * O que **não** está aqui, de propósito: periodicidade de pagamento, índice de
 * reajuste, dia de vencimento máximo. São as mesmas listas da proposta, e
 * `contrato_versoes` as declara com os mesmos valores porque são o mesmo
 * vocabulário comercial — então elas continuam morando em
 * `lib/dominio/proposta.ts`, e o teste de schema de 014 as lê de lá. Copiá-las
 * para cá criaria a segunda definição que este módulo existe para evitar.
 *
 * Também não está aqui o mapa de transições permitidas: ele é da tarefa 3.14
 * (conversão) e da 4.11 (aditivo e novo aceite), e entra quando houver código
 * que o cumpra. O banco já recusa estado sem a evidência que o justifica.
 *
 * Nenhum import de servidor aqui, como em `proposta.ts` e `cliente-status.ts`:
 * componente de cliente precisa destes rótulos e não pode alcançar
 * `next/headers`, o banco nem `node:crypto` (defeito D-111).
 */

/**
 * Estados do contrato, com os nomes da seção 7 ("Rascunho; enviado; aguardando
 * aceite; ativo; expirado; rescindido").
 *
 * `ATIVO` é o único que a fase 5 lê para cobrar e que a tarefa 4.14 lê como
 * "status contratual válido" — e é por isso que o banco exige, para chegar
 * nele, aceite registrado e início de vigência. Contrato ativo, por si, **não**
 * libera acesso ao produto: isso depende também de implantação liberada e
 * permissão individual.
 */
export const STATUS_CONTRATO = [
  'RASCUNHO',
  'ENVIADO',
  'AGUARDANDO_ACEITE',
  'ATIVO',
  'EXPIRADO',
  'RESCINDIDO',
] as const;

export type StatusContrato = (typeof STATUS_CONTRATO)[number];

export function eStatusContrato(valor: unknown): valor is StatusContrato {
  return typeof valor === 'string' && (STATUS_CONTRATO as readonly string[]).includes(valor);
}

/** Estados em que o contrato vigora ou já vigorou — leitura usada na 3.14. */
export const STATUS_CONTRATO_COM_VIGENCIA: readonly StatusContrato[] = [
  'ATIVO',
  'EXPIRADO',
  'RESCINDIDO',
] as const;

/**
 * Espécie da versão (seção 5.4: "permitir aditivos e novas versões").
 *
 * `ORIGINAL` é a versão 1 e só ela — o banco amarra o par. `ADITIVO` altera
 * escopo ou condição de contrato vigente; `RENOVACAO` prorroga. A distinção
 * não é decorativa: as duas últimas exigem dizer o que mudou, e é por elas que
 * passa o novo aceite da tarefa 4.11.
 */
export const TIPOS_VERSAO_CONTRATO = ['ORIGINAL', 'ADITIVO', 'RENOVACAO'] as const;

export type TipoVersaoContrato = (typeof TIPOS_VERSAO_CONTRATO)[number];

export function eTipoVersaoContrato(valor: unknown): valor is TipoVersaoContrato {
  return typeof valor === 'string' && (TIPOS_VERSAO_CONTRATO as readonly string[]).includes(valor);
}

/**
 * Onde o aceite foi dado. `CENTRAL` é o caminho normal: a pessoa da empresa
 * leu e confirmou na própria conta. `PAINEL` existe porque aceite registrado
 * pela equipe da Flex (contrato assinado em papel, por exemplo) é fato que
 * acontece — e, se acontecer, tem de ficar visível como tal em vez de passar
 * por aceite em tela.
 */
export const ORIGENS_ACEITE = ['CENTRAL', 'PAINEL'] as const;

export type OrigemAceite = (typeof ORIGENS_ACEITE)[number];

export function eOrigemAceite(valor: unknown): valor is OrigemAceite {
  return typeof valor === 'string' && (ORIGENS_ACEITE as readonly string[]).includes(valor);
}

/**
 * O aviso que acompanha toda tela de aceite (seção 5.4, recomendação final):
 * caixa de confirmação não é assinatura eletrônica qualificada nem avançada. A
 * porta de assinatura é a tarefa 4.12; até ela existir, este é o texto que
 * impede a tela de prometer o que não entrega.
 */
export const AVISO_ACEITE_NAO_E_ASSINATURA =
  'O aceite nesta tela registra sua confirmação, com data, hora e IP. ' +
  'Ele não é assinatura eletrônica qualificada nem avançada.';

/**
 * Como cada estado se chama na tela, com as palavras da seção 7.
 *
 * Mora aqui, junto da lista, pelo mesmo motivo de `ROTULO_STATUS_PROPOSTA`:
 * rótulo em componente é rótulo que divergirá do próximo lugar que o mostrar.
 * `AGUARDANDO_ACEITE` não vira "pendente": pendente não diz de quem é a vez.
 */
export const ROTULO_STATUS_CONTRATO: Record<StatusContrato, string> = {
  RASCUNHO: 'Rascunho',
  ENVIADO: 'Enviado',
  AGUARDANDO_ACEITE: 'Aguardando aceite',
  ATIVO: 'Ativo',
  EXPIRADO: 'Expirado',
  RESCINDIDO: 'Rescindido',
};

/** Espécie da versão, como a tela a nomeia. */
export const ROTULO_TIPO_VERSAO_CONTRATO: Record<TipoVersaoContrato, string> = {
  ORIGINAL: 'Original',
  ADITIVO: 'Aditivo',
  RENOVACAO: 'Renovação',
};

/** Onde o aceite foi dado, como a evidência o descreve na tela. */
export const ROTULO_ORIGEM_ACEITE: Record<OrigemAceite, string> = {
  CENTRAL: 'Aceite na Central do Cliente',
  PAINEL: 'Aceite transcrito pela equipe',
};

/**
 * Teto do texto da declaração do aceite.
 *
 * Mora no domínio, e não em `formalizacao.ts`, porque o formulário que o mostra
 * é `'use client'`: importar a regra levaria o banco e `node:crypto` para o
 * navegador, que é exatamente o defeito D-111. `formalizacao.ts` reexporta o
 * mesmo valor, para que a regra e a tela nunca cobrem limites diferentes.
 */
export const LIMITE_DECLARACAO_ACEITE = 2000;
