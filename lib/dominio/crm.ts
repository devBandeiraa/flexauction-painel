/**
 * CRM comercial: classificação, atribuição, interações, origem e motivo de
 * perda (seção 6.2).
 *
 * O que este módulo é: a lista canônica de cada conjunto fechado que a migração
 * `009_crm.sql` grava num `CHECK`. O teste de schema compara as duas, para que
 * código e banco não discordem em silêncio — mesma disciplina de
 * `lib/dominio/documentos.ts`.
 *
 * O que este módulo NÃO é: estado do lead. A etapa do funil continua derivada
 * de `leads.status` em `lib/dominio/lead-status.ts` (D-006). Classificação é
 * outro eixo: diz quanto o negócio promete, não em que ponto ele está.
 */

/**
 * Classificação comercial do lead (coluna `leads.classificacao`).
 *
 * A especificação pede "classificar lead" sem dizer a escala. Escolhida a
 * temperatura, que é a leitura que a equipe comercial já faz: quanto o
 * interessado está perto de decidir. `NULL` na coluna é "ainda não
 * classificado" — ausência de leitura, que é diferente de leitura fria.
 */
export const CLASSIFICACOES_LEAD = ['QUENTE', 'MORNO', 'FRIO'] as const;
export type ClassificacaoLead = (typeof CLASSIFICACOES_LEAD)[number];

export function eClassificacaoLead(valor: unknown): valor is ClassificacaoLead {
  return typeof valor === 'string' && (CLASSIFICACOES_LEAD as readonly string[]).includes(valor);
}

const ROTULO_CLASSIFICACAO: Record<ClassificacaoLead, string> = {
  QUENTE: 'Quente',
  MORNO: 'Morno',
  FRIO: 'Frio',
};

/** Rótulo de tela. `null` vira "Sem classificação", e não um valor inventado. */
export function classificacaoRotulo(valor: string | null | undefined): string {
  return eClassificacaoLead(valor) ? ROTULO_CLASSIFICACAO[valor] : 'Sem classificação';
}

/** Tipos de interação da seção 6.2 (coluna `lead_interacoes.tipo`). */
export const TIPOS_INTERACAO = ['CONTATO', 'REUNIAO', 'NOTA', 'TAREFA'] as const;
export type TipoInteracao = (typeof TIPOS_INTERACAO)[number];

export function eTipoInteracao(valor: unknown): valor is TipoInteracao {
  return typeof valor === 'string' && (TIPOS_INTERACAO as readonly string[]).includes(valor);
}

const ROTULO_TIPO_INTERACAO: Record<TipoInteracao, string> = {
  CONTATO: 'Contato',
  REUNIAO: 'Reunião',
  NOTA: 'Nota',
  TAREFA: 'Tarefa',
};

export function tipoInteracaoRotulo(tipo: TipoInteracao): string {
  return ROTULO_TIPO_INTERACAO[tipo];
}

/** Como o contato aconteceu (coluna `lead_interacoes.canal`). */
export const CANAIS_INTERACAO = [
  'TELEFONE',
  'EMAIL',
  'WHATSAPP',
  'PRESENCIAL',
  'VIDEO',
  'OUTRO',
] as const;
export type CanalInteracao = (typeof CANAIS_INTERACAO)[number];

export function eCanalInteracao(valor: unknown): valor is CanalInteracao {
  return typeof valor === 'string' && (CANAIS_INTERACAO as readonly string[]).includes(valor);
}

const ROTULO_CANAL: Record<CanalInteracao, string> = {
  TELEFONE: 'Telefone',
  EMAIL: 'E-mail',
  WHATSAPP: 'WhatsApp',
  PRESENCIAL: 'Presencial',
  VIDEO: 'Videochamada',
  OUTRO: 'Outro',
};

export function canalRotulo(valor: string | null | undefined): string {
  return eCanalInteracao(valor) ? ROTULO_CANAL[valor] : 'Não informado';
}

/** Estado da tarefa (coluna `lead_interacoes.tarefa_status`). */
export const STATUS_TAREFA = ['ABERTA', 'CONCLUIDA', 'CANCELADA'] as const;
export type StatusTarefa = (typeof STATUS_TAREFA)[number];

export function eStatusTarefa(valor: unknown): valor is StatusTarefa {
  return typeof valor === 'string' && (STATUS_TAREFA as readonly string[]).includes(valor);
}

/**
 * Canal de aquisição (coluna `lead_origens.canal`).
 *
 * Diferente de `leads.origem`, que diz por qual porta o registro entrou
 * (cadastro público, Painel, importação). Aqui é atribuição comercial: de onde
 * veio o interesse.
 */
export const CANAIS_ORIGEM = [
  'BUSCA_ORGANICA',
  'ANUNCIO',
  'REDE_SOCIAL',
  'INDICACAO',
  'EVENTO',
  'PROSPECCAO_ATIVA',
  'PARCEIRO',
  'OUTRO',
  'NAO_INFORMADO',
] as const;
export type CanalOrigem = (typeof CANAIS_ORIGEM)[number];

export function eCanalOrigem(valor: unknown): valor is CanalOrigem {
  return typeof valor === 'string' && (CANAIS_ORIGEM as readonly string[]).includes(valor);
}

const ROTULO_CANAL_ORIGEM: Record<CanalOrigem, string> = {
  BUSCA_ORGANICA: 'Busca orgânica',
  ANUNCIO: 'Anúncio',
  REDE_SOCIAL: 'Rede social',
  INDICACAO: 'Indicação',
  EVENTO: 'Evento',
  PROSPECCAO_ATIVA: 'Prospecção ativa',
  PARCEIRO: 'Parceiro',
  OUTRO: 'Outro',
  NAO_INFORMADO: 'Não informado',
};

export function canalOrigemRotulo(valor: string | null | undefined): string {
  return eCanalOrigem(valor) ? ROTULO_CANAL_ORIGEM[valor] : 'Não informado';
}

/**
 * Limites de tamanho dos campos de texto do CRM.
 *
 * Moram no domínio, e não em `lib/crm/gestao-lead.ts`, porque a tela também
 * precisa deles — e a tela é `'use client'`, que não pode importar o módulo de
 * regras (ele puxa o banco). O servidor continua sendo quem recusa: `maxLength`
 * no campo é conveniência, não validação.
 */
export const LIMITE_MOTIVO = 500;

/**
 * Até quantos anos à frente uma previsão de fechamento pode apontar.
 *
 * Três anos é folgado para o ciclo comercial mais lento e pega o erro de
 * digitação que importa: o ano trocado (2206 em vez de 2026), que sem teto
 * entraria no banco e sumiria do relatório de previsão para sempre.
 *
 * Mora aqui, e não em `lib/crm/funil.ts`, pelo motivo medido em D-111: o
 * controle da ficha é `'use client'`, e importar **o valor** de um módulo de
 * regras arrasta `lib/db/driver.ts` e `node:crypto` para o pacote do navegador.
 */
export const LIMITE_ANOS_PREVISAO = 3;

export const LIMITE_CAMPANHA = 160;
export const LIMITE_INDICADO_POR = 160;
export const LIMITE_OBSERVACAO = 1000;
export const LIMITE_UTM = 200;

/**
 * Chaves do catálogo de motivos de perda semeado por `009_crm.sql`.
 *
 * O catálogo é editável no Painel, então o código não depende de um motivo
 * existir. A constante serve ao teste de schema, que compara o que a migração
 * semeia com o que o código espera.
 */
export const MOTIVOS_PERDA_INICIAIS = [
  'PRECO',
  'SEM_ORCAMENTO',
  'CONCORRENTE',
  'SEM_PERFIL',
  'SEM_RESPOSTA',
  'PROJETO_ADIADO',
  'DOCUMENTACAO_INCOMPLETA',
  'OUTRO',
] as const;

/**
 * Limites dos campos de texto da interação (`lead_interacoes`, tarefa 3.4).
 *
 * O assunto é a linha que a tela do histórico mostra inteira; passar de 200
 * caracteres não é assunto, é descrição. A descrição aceita o registro longo
 * de uma reunião, e 4000 caracteres é folgado para isso sem permitir colar um
 * contrato dentro da linha do tempo.
 */
export const LIMITE_ASSUNTO = 200;
export const LIMITE_DESCRICAO = 4000;

/**
 * Teto de linhas que uma leitura de histórico devolve.
 *
 * Mora aqui, e não em `lib/crm/interacoes.ts`, pelo mesmo motivo dos limites
 * acima (D-105) — e, neste caso, por um motivo medido: a tela do histórico é
 * `'use client'`, e importar **o valor** do módulo de regras arrastou
 * `lib/db/driver.ts` e `node:crypto` para o pacote do navegador. O servidor
 * respondeu 500 com `UnhandledSchemeError`. Tipo pode vir de lá (ele some na
 * compilação); valor, não.
 */
export const LIMITE_HISTORICO = 200;
