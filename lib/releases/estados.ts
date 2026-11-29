/**
 * Vocabulário das versões: tipo de versão, tipo de nota e estado da
 * atualização de um ambiente (seção 6.9).
 *
 * Este módulo não lê banco e não confere permissão: é tabela de verdade do
 * domínio, importada pelo Painel, pelo serviço e pelos testes. Quem escreve
 * estado é `lib/releases/releases.ts`, e é lá que a transição é cobrada.
 */

// ---------------------------------------------------------------------------
// Tipo da versão
// ---------------------------------------------------------------------------

export const TIPOS_RELEASE = ['MAIOR', 'MENOR', 'CORRECAO'] as const;
export type TipoRelease = (typeof TIPOS_RELEASE)[number];

export const ROTULO_TIPO_RELEASE: Record<TipoRelease, string> = {
  MAIOR: 'Maior',
  MENOR: 'Menor',
  CORRECAO: 'Correção',
};

/**
 * O que cada tipo quer dizer para quem agenda a atualização.
 *
 * A frase existe porque o tipo decide o cuidado: versão maior pede janela
 * combinada com o cliente, correção vai no mesmo dia. Sem a explicação, "maior"
 * e "menor" viram rótulo decorativo.
 */
export const APOIO_TIPO_RELEASE: Record<TipoRelease, string> = {
  MAIOR: 'Muda fluxo ou quebra compatibilidade. Janela combinada com o cliente.',
  MENOR: 'Acrescenta funcionalidade sem quebrar o que já existe.',
  CORRECAO: 'Só conserta defeito. Vai sem janela combinada.',
};

export function eTipoRelease(valor: string): valor is TipoRelease {
  return (TIPOS_RELEASE as readonly string[]).includes(valor);
}

// ---------------------------------------------------------------------------
// Tipo da nota de versão
// ---------------------------------------------------------------------------

/**
 * Os três tipos que a seção 6.9 nomeia — "registro de correções, melhorias e
 * funcionalidades" —, na ordem em que a nota de versão se lê: o que é novo
 * primeiro, o que melhorou depois, o que foi consertado por último.
 */
export const TIPOS_NOTA = ['FUNCIONALIDADE', 'MELHORIA', 'CORRECAO'] as const;
export type TipoNota = (typeof TIPOS_NOTA)[number];

export const ROTULO_TIPO_NOTA: Record<TipoNota, string> = {
  FUNCIONALIDADE: 'Funcionalidade',
  MELHORIA: 'Melhoria',
  CORRECAO: 'Correção',
};

export function eTipoNota(valor: string): valor is TipoNota {
  return (TIPOS_NOTA as readonly string[]).includes(valor);
}

// ---------------------------------------------------------------------------
// Estado da atualização de um ambiente
// ---------------------------------------------------------------------------

export const ESTADOS_DEPLOY = [
  'AGENDADO',
  'EXECUTANDO',
  'CONCLUIDO',
  'FALHOU',
  'REVERTIDO',
] as const;

export type EstadoDeploy = (typeof ESTADOS_DEPLOY)[number];

export const ROTULO_ESTADO_DEPLOY: Record<EstadoDeploy, string> = {
  AGENDADO: 'Agendado',
  EXECUTANDO: 'Executando',
  CONCLUIDO: 'Concluído',
  FALHOU: 'Falhou',
  REVERTIDO: 'Revertido',
};

export const APOIO_ESTADO_DEPLOY: Record<EstadoDeploy, string> = {
  AGENDADO: 'Marcado para uma data e ainda não começou.',
  EXECUTANDO: 'A equipe está atualizando o ambiente agora.',
  CONCLUIDO: 'O ambiente está na versão.',
  FALHOU: 'A atualização parou no meio. A causa está registrada.',
  REVERTIDO: 'O ambiente voltou à versão anterior pela estratégia de rollback.',
};

export function eEstadoDeploy(valor: string): valor is EstadoDeploy {
  return (ESTADOS_DEPLOY as readonly string[]).includes(valor);
}

/**
 * Transições permitidas.
 *
 * Quatro decisões:
 *
 *  1. **`AGENDADO` só vai para `EXECUTANDO`.** Pular direto para "concluído"
 *     apagaria a hora de início, que é o que explica a duração da janela;
 *  2. **`FALHOU` volta para `EXECUTANDO`.** Falha com retomada no mesmo dia é o
 *     caso normal, e a causa registrada continua lá — o histórico é a trilha,
 *     não a coluna;
 *  3. **`REVERTIDO` sai de `CONCLUIDO` e de `FALHOU`, e só desses dois.** É a
 *     regra da tarefa 6.16: não se reverte o que nunca entrou. `AGENDADO` que
 *     não vai acontecer é agendamento retirado, não rollback;
 *  4. **`REVERTIDO` é terminal.** Subir a mesma versão depois de um rollback é
 *     uma atualização nova, com agendamento e janela próprios — e é por isso
 *     que o índice único da `105` só vale entre as linhas vivas.
 */
export const TRANSICOES_DEPLOY: Record<EstadoDeploy, readonly EstadoDeploy[]> = {
  AGENDADO: ['EXECUTANDO'],
  EXECUTANDO: ['CONCLUIDO', 'FALHOU'],
  CONCLUIDO: ['REVERTIDO'],
  FALHOU: ['EXECUTANDO', 'REVERTIDO'],
  REVERTIDO: [],
};

export function transicaoDeployPermitida(de: EstadoDeploy, para: EstadoDeploy): boolean {
  return TRANSICOES_DEPLOY[de].includes(para);
}

/** Os dois estados a partir dos quais o rollback existe (tarefa 6.16). */
export const ESTADOS_QUE_PERMITEM_ROLLBACK: readonly EstadoDeploy[] = ['CONCLUIDO', 'FALHOU'];

/** O estado em que a atualização exige causa escrita. */
export const ESTADO_QUE_EXIGE_CAUSA: EstadoDeploy = 'FALHOU';

/** O único estado em que o ambiente está de fato na versão. */
export const ESTADO_QUE_CONFIRMA_VERSAO: EstadoDeploy = 'CONCLUIDO';

/**
 * O que ainda vai acontecer ou está acontecendo.
 *
 * Uma constante, e não a lista repetida em cada consulta: ela aparece no SQL da
 * lista, no recorte da ficha e no texto do cabeçalho, e três cópias de "em
 * aberto" é onde uma delas diverge sem ninguém notar.
 */
export const ESTADOS_DEPLOY_ABERTOS: readonly EstadoDeploy[] = ['AGENDADO', 'EXECUTANDO'];

/** O mesmo recorte, pronto para um `IN (...)` de SQL. */
export const SQL_ESTADOS_DEPLOY_ABERTOS = ESTADOS_DEPLOY_ABERTOS.map((e) => `'${e}'`).join(', ');

export function deployEmAberto(estado: EstadoDeploy): boolean {
  return ESTADOS_DEPLOY_ABERTOS.includes(estado);
}

// ---------------------------------------------------------------------------
// Limites de texto, iguais aos CHECK da migração 105
// ---------------------------------------------------------------------------

export const LIMITES_RELEASE = {
  versaoMin: 1,
  versaoMax: 40,
  resumoMax: 400,
  rollbackMax: 2000,
  tituloNotaMin: 3,
  tituloNotaMax: 200,
  detalheNotaMax: 2000,
  causaMin: 3,
  causaMax: 2000,
  observacaoMax: 2000,
} as const;
