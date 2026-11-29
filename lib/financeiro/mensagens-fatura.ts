/**
 * A frase de cada recusa do faturamento (tarefa 5.4).
 *
 * Mora fora do serviço porque as duas telas a usam — a do Painel, que emite, e
 * a frase que explica por que o botão não está disponível. Uma frase por
 * motivo, nenhuma genérica: mensagem única manda a pessoa arrumar a coisa
 * errada. Os motivos herdados da derivação caem em `mensagemRecusaCobranca`,
 * que já os traduz, para as duas superfícies não divergirem no mesmo texto.
 */
import type { MotivoFalhaFatura } from './faturas-tipos.ts';
import { mensagemRecusaCobranca } from './mensagens-cobranca.ts';
import type { MotivoFalhaAssinatura } from './assinaturas-tipos.ts';

export function mensagemRecusaFatura(motivo: MotivoFalhaFatura): string {
  switch (motivo) {
    case 'assinatura_nao_cobra':
      return 'Esta cobrança não está ativa, e cobrança que não está ativa não emite fatura. Ative a cobrança antes de faturar o ciclo.';
    case 'sem_competencia':
      return 'Esta cobrança não tem ciclo em aberto: não há competência a faturar. Cobrança cancelada ou encerrada não gera fatura nova.';
    case 'fim_de_vigencia':
      return 'O ciclo a faturar já passou do fim da vigência do contrato. Renove o contrato por aditivo antes de cobrar outro mês.';
    case 'fatura_existente':
      return 'Esta competência já tem fatura emitida. Recarregue a página para vê-la — faturar de novo cobraria o mesmo mês duas vezes.';
    case 'condicoes_divergentes':
      return 'A mensalidade registrada na cobrança não é mais a da versão aceita do contrato. Atualize a cobrança antes de faturar, para a fatura não cobrar um valor que ninguém aceitou.';
    case 'total_invalido':
      return 'As linhas deste ciclo não somam valor a cobrar. Revise os itens do contrato: fatura de zero não se emite.';
    case 'fatura_inexistente':
      return 'Esta fatura não está no alcance do seu acesso. Recarregue a página e tente de novo.';
    case 'pagamento_exige_registro':
      return 'Fatura paga não se declara: ela fica paga quando o pagamento é registrado e confere com o valor cobrado.';
    default:
      return mensagemRecusaCobranca(motivo as MotivoFalhaAssinatura);
  }
}
