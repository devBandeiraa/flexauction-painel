/**
 * Catálogo das automações de eficiência (seção 6.10; tarefa 7.10).
 *
 * Quatro rotinas de calendário, e nenhuma delas manda e-mail: a saída de toda
 * automação é uma **notificação** pelo módulo da 7.7, que é quem decide canal,
 * preferência e opt-out. Isso não é detalhe de organização — é o que mantém o
 * opt-out de uma pessoa valendo para o aviso automático também. Automação que
 * mandasse e-mail por conta própria passaria por fora da preferência dela.
 *
 * Cada automação declara três coisas:
 *
 *  1. **o tipo de notificação** que ela gera, do catálogo da 7.7. É o tipo que
 *     decide a área (Painel ou Central) e, por consequência, se o aviso carrega
 *     empresa — a Central exige, o Painel proíbe (migração 107);
 *  2. **a permissão** que define quem recebe. Aviso de documento a vencer vai
 *     para quem envia documento, não para todo mundo da empresa: notificação é
 *     tarefa, e tarefa chega em quem pode executá-la;
 *  3. **a janela**, em texto, que entra na chave de idempotência. Ver abaixo.
 *
 * ---------------------------------------------------------------------------
 * A janela é o marco, não o dia
 * ---------------------------------------------------------------------------
 * A chave é `<automacao>:<entidade>:<entidade_id>:<janela>`, e `notificar`
 * prefixa empresa e destinatário. A janela de "contrato vence em 30 dias" é
 * `antes:30`, e não `2026-11-29`: com o dia, o mesmo contrato geraria um aviso
 * **por dia** dentro da faixa, e a caixa da pessoa viraria um relógio. Com o
 * marco, cada condição avisa uma vez por entidade — rodar duas vezes no mesmo
 * dia não duplica, e rodar todo dia durante um mês também não.
 *
 * O preço é conhecido e aceito: rodada que não acontece no dia do marco perde
 * aquele marco (o de 7 dias ainda vem). É o mesmo desenho dos marcos de
 * `cobranca_alertas` na migração 023, e é preferível ao aviso diário.
 */
import type { ChavePermissao } from '../auth/permissoes.ts';
import type { AreaNotificacao, TipoNotificacao } from '../notificacoes/catalogo.ts';
import { descricaoDoTipo } from '../notificacoes/catalogo.ts';

export const AUTOMACOES = [
  'contrato.vencendo',
  'contrato.aceite_pendente',
  'documento.validade',
  'chamado.sem_resposta',
] as const;

export type ChaveAutomacao = (typeof AUTOMACOES)[number];

export type DescricaoAutomacao = {
  rotulo: string;
  /** Uma frase dizendo quando a rotina dispara. Vai para o log e o relatório. */
  quando: string;
  /** Tipos de notificação que ela pode gerar. */
  tipos: readonly TipoNotificacao[];
  /**
   * Quem recebe: a permissão que a pessoa precisa ter para o aviso ser dela.
   * Na Central, entre os vinculados à empresa do dado; no Painel, entre a
   * equipe da Flex.
   */
  permissao: ChavePermissao;
};

export const CATALOGO_AUTOMACOES = {
  'contrato.vencendo': {
    rotulo: 'Lembrete de vencimento de contrato',
    quando:
      'Contrato ativo cujo fim de vigência cai em um dos marcos configurados ' +
      '(AUTOMACAO_CONTRATO_DIAS_ANTES).',
    tipos: ['contrato.vencendo'],
    permissao: 'contrato.ler',
  },
  'contrato.aceite_pendente': {
    rotulo: 'Aceite de contrato ou aditivo parado',
    quando:
      'Versão de contrato entregue e sem aceite há mais dias que o marco ' +
      'configurado (AUTOMACAO_ACEITE_DIAS_PARADO).',
    tipos: ['contrato.aceite_pendente'],
    permissao: 'contrato.editar',
  },
  'documento.validade': {
    rotulo: 'Documento vencido ou a vencer',
    quando:
      'Documento aprovado cujo tipo tem prazo de validade e cuja validade ' +
      'vence em um marco configurado (AUTOMACAO_DOCUMENTO_DIAS_ANTES) ou já venceu.',
    tipos: ['documento.vencendo', 'documento.vencido'],
    permissao: 'documento.enviar',
  },
  'chamado.sem_resposta': {
    rotulo: 'Chamado sem primeira resposta',
    quando:
      'Chamado aberto, sem primeira resposta, cujo prazo de primeira resposta ' +
      'do SLA já estourou.',
    tipos: ['chamado.sem_resposta'],
    permissao: 'suporte.responder',
  },
} as const satisfies Record<ChaveAutomacao, DescricaoAutomacao>;

export function descricaoDaAutomacao(chave: ChaveAutomacao): DescricaoAutomacao {
  return CATALOGO_AUTOMACOES[chave];
}

export function eAutomacaoConhecida(chave: string): chave is ChaveAutomacao {
  return (AUTOMACOES as readonly string[]).includes(chave);
}

/**
 * A área de uma automação, derivada dos tipos que ela gera.
 *
 * Derivada, e não declarada de novo: declarar a área aqui permitiria que ela
 * discordasse do catálogo de notificações, e aí uma automação de área `CENTRAL`
 * geraria aviso de tipo `PAINEL` — que `notificar` recusaria no dia do
 * vencimento, não na compilação. Automação com tipos de áreas diferentes é
 * erro de catálogo, e esta função o denuncia.
 */
export function areaDaAutomacao(chave: ChaveAutomacao): AreaNotificacao {
  const areas = new Set(CATALOGO_AUTOMACOES[chave].tipos.map((t) => descricaoDoTipo(t).area));
  if (areas.size !== 1) {
    throw new Error(`Automação ${chave} mistura áreas de notificação: ${[...areas].join(', ')}`);
  }
  return [...areas][0] as AreaNotificacao;
}

/** A chave de idempotência do aviso, sem o prefixo que `notificar` acrescenta. */
export function chaveDoAviso(
  automacao: ChaveAutomacao,
  entidade: string,
  entidadeId: string,
  janela: string,
): string {
  return `${automacao}:${entidade}:${entidadeId}:${janela}`;
}
