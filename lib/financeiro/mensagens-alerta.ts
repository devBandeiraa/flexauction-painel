/**
 * O texto de cada aviso de cobrança (tarefa 5.8, seção 5.5).
 *
 * Separado do serviço pelo mesmo motivo de `mensagens-cobranca.ts`: quem
 * escreve a frase não precisa do banco nem da porta de e-mail, e o teste cobra
 * o texto sem subir nada. Uma função pura por tipo de aviso.
 *
 * Três regras que valem para todo texto daqui:
 *
 *   1. **nada do fornecedor atravessa** (D-345). A frase do gateway explica a
 *      falha a quem opera, não ao cliente: "transaction declined by issuer
 *      risk engine" num e-mail de cobrança assusta sem instruir. O aviso diz o
 *      que aconteceu e o que fazer, e o detalhe técnico fica na tentativa, no
 *      Painel;
 *   2. **nenhuma ameaça que a política não autoriza.** Suspensão, juros e
 *      cancelamento são decisão humana ainda pendente (seção 15, tarefa 5.14):
 *      o texto do atraso cobra o pagamento sem prometer consequência que
 *      ninguém definiu;
 *   3. **o valor é o saldo, não o total.** Fatura paga pela metade avisada com
 *      o valor cheio faria o cliente pagar duas vezes.
 */
import { config } from '../config/ambiente.ts';
import { formatarReais } from '../dominio/dinheiro.ts';
import { dataBR } from '../dominio/formato.ts';
import type { TipoAlertaCobranca } from './alertas-tipos.ts';

export type FaturaDoAviso = {
  numero: string;
  competencia: string;
  /** Data civil AAAA-MM-DD. */
  vencimentoEm: string;
  saldoCentavos: number;
};

export type TextoDoAviso = { assunto: string; texto: string };

function enderecoDasFaturas(): string {
  return `${config.appUrl.replace(/\/+$/, '')}/central/financeiro`;
}

function rodape(): string {
  return [
    '',
    `Para ver a fatura e o comprovante, entre na Central do Cliente: ${enderecoDasFaturas()}`,
    '',
    'Se o pagamento já foi feito, nada mais é preciso: este aviso é automático e',
    'pode ter saído antes da confirmação chegar.',
    '',
    'Equipe FlexAuction',
  ].join('\n');
}

function corpo(linhas: string[]): string {
  return [...linhas, rodape()].join('\n');
}

/**
 * O aviso devido, por tipo. `dias` é a distância em dias do vencimento, sempre
 * positiva: o sinal já está no tipo.
 */
export function textoDoAviso(
  tipo: TipoAlertaCobranca,
  fatura: FaturaDoAviso,
  dias = 0,
): TextoDoAviso {
  const valor = formatarReais(fatura.saldoCentavos);
  const vencimento = dataBR(fatura.vencimentoEm);
  const plural = dias === 1 ? 'dia' : 'dias';

  switch (tipo) {
    case 'ANTES_VENCIMENTO':
      return {
        assunto: `Fatura ${fatura.numero} vence em ${dias} ${plural}`,
        texto: corpo([
          `A fatura ${fatura.numero}, da competência ${fatura.competencia}, vence em`,
          `${vencimento} — ${dias} ${plural} a partir de hoje.`,
          '',
          `Valor em aberto: ${valor}.`,
        ]),
      };
    case 'NO_VENCIMENTO':
      return {
        assunto: `Fatura ${fatura.numero} vence hoje`,
        texto: corpo([
          `A fatura ${fatura.numero}, da competência ${fatura.competencia}, vence hoje,`,
          `${vencimento}.`,
          '',
          `Valor em aberto: ${valor}.`,
        ]),
      };
    case 'APOS_VENCIMENTO':
      return {
        assunto: `Fatura ${fatura.numero} está em atraso`,
        texto: corpo([
          `A fatura ${fatura.numero}, da competência ${fatura.competencia}, venceu em`,
          `${vencimento} e segue em aberto há ${dias} ${plural}.`,
          '',
          `Valor em aberto: ${valor}.`,
          '',
          'Se houver algo a acertar sobre esta cobrança, responda este e-mail ou abra',
          'um chamado pela Central: resolver antes é mais simples para os dois lados.',
        ]),
      };
    case 'FALHA_COBRANCA':
      return {
        assunto: `Não conseguimos cobrar a fatura ${fatura.numero}`,
        texto: corpo([
          `A cobrança da fatura ${fatura.numero}, da competência ${fatura.competencia},`,
          'não foi concluída. Nada foi debitado.',
          '',
          `Valor em aberto: ${valor}. Vencimento: ${vencimento}.`,
          '',
          'O motivo mais comum é o cartão: limite, validade vencida ou bloqueio do',
          'banco emissor. Confira o cartão cadastrado na Central e tente o pagamento',
          'de novo, ou cadastre outro cartão.',
        ]),
      };
  }
}
