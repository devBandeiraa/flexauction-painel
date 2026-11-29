import { FileText } from 'lucide-react';
import { Etiqueta } from '@/components/ui/Etiqueta';
import type { TomEtiqueta } from '@/components/ui/Etiqueta';
import type { FaturaNaCentral } from '@/lib/central/faturas';
import type { StatusFatura } from '@/lib/dominio/financeiro';

/**
 * As faturas da empresa, na Central (seção 5.5; tarefa 5.4).
 *
 * Componente de servidor: é leitura, sem formulário e sem estado. Pagar a
 * fatura e baixar o comprovante são a tarefa 5.7, e é ali que esta lista ganha
 * ação — nenhum botão desligado aparece aqui antes disso, porque botão que não
 * faz nada ensina a pessoa a desconfiar da tela.
 *
 * ---------------------------------------------------------------------------
 * A ordem da leitura, e por que a competência manda
 * ---------------------------------------------------------------------------
 * Cada linha começa pela **competência** — o mês a que a cobrança se refere —,
 * porque é por mês que uma fatura é procurada ("a de janeiro"), não pelo número
 * dela. O estado vem ao lado, o valor fica alinhado à direita em `tabular-nums`
 * para a coluna de números não dançar, e o número da fatura entra em corpo
 * pequeno: ele importa na hora de falar com o financeiro, não na hora de
 * encontrar a linha.
 *
 * As linhas da fatura ficam dentro da própria fatura, em texto, e não em
 * cartão: cartão dentro de cartão é o desenho que transforma uma lista de seis
 * meses em seis caixas empilhadas sem hierarquia.
 *
 * **Estado vazio honesto**: sem fatura, a tela diz que não há fatura emitida e
 * por que isso é normal, sem prometer data.
 */
const TOM_DO_STATUS: Record<StatusFatura, TomEtiqueta> = {
  RASCUNHO: 'neutro',
  ABERTA: 'informacao',
  EM_PROCESSAMENTO: 'informacao',
  PAGA: 'sucesso',
  VENCIDA: 'erro',
  ESTORNADA: 'alerta',
  CANCELADA: 'neutro',
};

export function FaturasDaConta({
  faturas,
  /** `true` quando a empresa tem contratação, para o vazio dizer a coisa certa. */
  temContratacao,
}: {
  faturas: FaturaNaCentral[];
  temContratacao: boolean;
}) {
  return (
    <section className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="border-b border-line px-4 py-3">
        <h2 className="text-[0.9375rem] font-semibold text-ink">Faturas</h2>
        <p className="mt-0.5 max-w-[62ch] text-xs leading-relaxed text-muted">
          {faturas.length === 0
            ? 'As faturas emitidas para a sua empresa aparecem aqui, com o que cada uma cobra.'
            : 'Da mais recente para a mais antiga, com o que cada uma cobra.'}
        </p>
      </div>

      {faturas.length === 0 ? (
        <p className="max-w-[62ch] px-4 py-4 text-[0.8125rem] leading-relaxed text-muted">
          {temContratacao
            ? 'Nenhuma fatura emitida até agora. A primeira aparece quando o ciclo da sua contratação for faturado.'
            : 'Nenhuma fatura emitida. Sem contrato aceito não há cobrança, e o cadastro na plataforma não gera fatura.'}
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {faturas.map((fatura) => (
            <li key={fatura.id} className="px-4 py-4">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
                <h3 className="text-sm font-semibold text-ink tabular-nums">
                  {fatura.competencia}
                </h3>
                <Etiqueta
                  tom={TOM_DO_STATUS[fatura.status]}
                  descricao="Situação desta fatura"
                >
                  {fatura.statusRotulo}
                </Etiqueta>
                <span className="ml-auto shrink-0 text-sm font-semibold text-ink tabular-nums">
                  {fatura.valor}
                </span>
              </div>

              <p className="mt-1 text-xs leading-relaxed text-muted">
                {fatura.status === 'PAGA' && fatura.pagoEm
                  ? `Paga em ${fatura.pagoEm}`
                  : `Vencimento em ${fatura.vencimentoEm}`}
                {fatura.valorPago ? ` · ${fatura.valorPago} já recebidos` : ''}
                {' · '}
                <span className="break-all">{fatura.numero}</span>
              </p>

              {fatura.observacao ? (
                <p className="mt-1.5 max-w-[62ch] break-words text-xs leading-relaxed text-muted">
                  {fatura.status === 'ESTORNADA' ? 'Motivo do estorno: ' : 'Motivo: '}
                  {fatura.observacao}
                </p>
              ) : null}

              {fatura.itens.length > 0 ? (
                <ul className="mt-2.5 space-y-1 border-t border-line pt-2.5">
                  {fatura.itens.map((item, indice) => (
                    <li
                      key={`${fatura.id}-${indice}`}
                      className="flex items-baseline justify-between gap-3 text-xs leading-relaxed"
                    >
                      <span className="min-w-0 flex-1 break-words text-muted">
                        {item.descricao}
                        {item.quantidade > 1 ? ` · ${item.quantidade}×` : ''}
                        {item.abate ? ' · abate' : ''}
                      </span>
                      <span className="shrink-0 text-ink tabular-nums">
                        {item.abate ? `− ${item.valor}` : item.valor}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <p className="flex items-start gap-2 border-t border-line px-4 py-3 text-xs leading-relaxed text-muted">
        <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="max-w-[62ch]">
          Dúvida sobre uma cobrança? Fale com a equipe da Flex Auction citando o número da fatura.
        </span>
      </p>
    </section>
  );
}
