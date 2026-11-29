/**
 * A frase de cada recusa da cobrança (tarefa 5.3).
 *
 * Mora separada da borda de servidor porque a tela do contrato também a usa,
 * para dizer **por que** não é possível gerar a cobrança antes de alguém
 * tentar: o impedimento é a mesma lista de motivos, e duplicar as frases faria
 * as duas superfícies divergirem na primeira correção de texto.
 *
 * Uma frase por motivo, e nenhuma genérica: mensagem única manda a pessoa
 * arrumar a coisa errada. O `default` existe para motivo novo que alguém
 * acrescente ao serviço sem passar por aqui, e ele não finge saber o que houve.
 */
import type { MotivoFalhaAssinatura } from './assinaturas-tipos.ts';

export const MENSAGEM_CONTRATO_FORA_DE_ALCANCE_NA_COBRANCA =
  'Este contrato não está no alcance do seu acesso. Recarregue a página e tente de novo.';

export function mensagemRecusaCobranca(motivo: MotivoFalhaAssinatura): string {
  switch (motivo) {
    case 'contrato_inexistente':
      return MENSAGEM_CONTRATO_FORA_DE_ALCANCE_NA_COBRANCA;
    case 'contrato_nao_ativo':
      return 'A cobrança só nasce de contrato ativo. Formalize o contrato antes de gerar a assinatura — cadastro e proposta aceita não geram cobrança.';
    case 'versao_inexistente':
      return 'Este contrato não tem versão congelada, e é dela que saem as condições de cobrança. Apresente o contrato à empresa primeiro.';
    case 'versao_nao_aceita':
      return 'A versão vigente deste contrato ainda espera o aceite da empresa. A cobrança nasce da condição aceita: registre o aceite antes de gerar ou de alterar a assinatura.';
    case 'sem_inicio_de_vigencia':
      return 'Este contrato está sem início de vigência, e a cobrança precisa saber de quando ela vale. Confira a vigência antes de gerar a assinatura.';
    case 'sem_dia_vencimento':
      return 'A versão deste contrato não diz o dia de vencimento, e nós não escolhemos um: abra um aditivo com a condição de pagamento completa.';
    case 'periodicidade_desconhecida':
      return 'A periodicidade registrada neste contrato não é uma das que a cobrança conhece. Fale com quem mantém o sistema antes de seguir.';
    case 'sem_item_recorrente':
      return 'A proposta de origem não tem item de cobrança mensal, então não há mensalidade a assinar. Contrato só de implantação é cobrança avulsa, no financeiro interno.';
    case 'mensalidade_negativa':
      return 'Os descontos da proposta somam mais que os itens mensais, e mensalidade negativa seria reembolso recorrente. Revise os itens por aditivo.';
    case 'assinatura_existente':
      return 'Este contrato já tem uma cobrança viva. Recarregue a página para vê-la.';
    case 'assinatura_inexistente':
      return 'Esta cobrança não está no alcance do seu acesso. Recarregue a página e tente de novo.';
    case 'transicao_invalida':
      return 'Esta mudança de estado não é permitida a partir do estado atual da cobrança. Recarregue a página para ver em que pé ela está.';
    case 'motivo_obrigatorio':
      return 'Cancelar uma cobrança exige o motivo: ele fica na trilha e é o que explica a decisão depois.';
    default:
      return 'Não foi possível gravar. Recarregue a página e tente de novo.';
  }
}
