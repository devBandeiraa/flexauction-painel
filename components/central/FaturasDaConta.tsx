'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { CheckCircle2, FileText, Mail, Receipt, XCircle } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Etiqueta } from '@/components/ui/Etiqueta';
import type { TomEtiqueta } from '@/components/ui/Etiqueta';
import type { CobrancasDaFatura, CobrancasNaCentral } from '@/lib/central/cobrancas';
import type { FaturaNaCentral } from '@/lib/central/faturas';
import { STATUS_FATURA_PAGAVEIS, type StatusFatura } from '@/lib/dominio/financeiro';
import {
  CAMPO_PAGAMENTO,
  ESTADO_PAGAMENTO_INICIAL,
  type EstadoPagamento,
} from '@/lib/financeiro/pagamento-tipos';

/**
 * As faturas da empresa, na Central (seção 5.5; tarefas 5.4 e 5.7).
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
 * ---------------------------------------------------------------------------
 * O que a tarefa 5.7 acrescentou, e onde
 * ---------------------------------------------------------------------------
 * **Pagar** é um botão só na fatura que aceita pagamento, e só para quem
 * administra o pagamento da empresa — perfil que lê valores sem administrá-los
 * não vê botão desligado, vê uma frase. Sem gateway contratado (seção 9) o
 * botão também não existe: a tela diz que o pagamento pela Central ainda não
 * está disponível, em vez de prometer uma cobrança que não sai.
 *
 * **Comprovante** é referência do fornecedor, não arquivo da Flex. Quando ele é
 * um endereço, vira link; quando é um código, vira código copiável em
 * `tabular-nums`. A tela não chama de "baixar comprovante" o que é "consultar
 * no gateway": o rótulo diz o que o clique faz.
 *
 * **Tentativas e falhas** ficam dentro de um `<details>` por fatura, fechado
 * por padrão. A exceção é a falha **mais recente**: ela aparece fora, acima do
 * recolhível, porque é o motivo da recusa que a pessoa veio ler — esconder isso
 * atrás de um clique faria a tela parecer calada sobre a cobrança que não
 * passou. O resto do histórico continua recolhido.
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

// Os estados pagáveis vêm do domínio, não de uma cópia local: lista repetida à
// mão diverge em silêncio e passa a oferecer um botão que o serviço recusa.

export type FaturasDaContaProps = {
  faturas: FaturaNaCentral[];
  /** `true` quando a empresa tem contratação, para o vazio dizer a coisa certa. */
  temContratacao: boolean;
  cobrancas: CobrancasNaCentral;
  /** Há gateway contratado e ligado? Sem ele não há botão de pagar. */
  gatewayAtivo: boolean;
  /**
   * O cartão que vai cobrar (`Visa ···· 4242`), ou `null` quando não há
   * nenhum. A frase do botão nomeia o cartão: com dois cadastrados, "no cartão
   * que cobra esta conta" não diz qual dos dois sai da conta.
   */
  cartaoQueCobra: string | null;
  tokenCsrf: string;
  acaoPagar: (anterior: EstadoPagamento, dados: FormData) => Promise<EstadoPagamento>;
};

function BotaoPagar({ competencia }: { competencia: string }) {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      variante="primario"
      carregando={pending}
      rotuloCarregando={`Pagando a fatura de ${competencia}`}
      className="h-9 px-3 text-[0.8125rem]"
    >
      Pagar agora
    </Botao>
  );
}

/** O comprovante do fornecedor: link quando é endereço, código quando não é. */
function Comprovante({ referencia }: { referencia: string }) {
  const eEndereco = /^https?:\/\//i.test(referencia);
  if (eEndereco) {
    return (
      <a
        href={referencia}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 rounded text-xs font-medium text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2"
      >
        <Receipt className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Consultar comprovante no gateway
      </a>
    );
  }
  return (
    <span className="text-xs leading-relaxed text-muted">
      Comprovante no gateway:{' '}
      <span className="break-all font-medium tabular-nums text-ink">{referencia}</span>
    </span>
  );
}

/** Tentativas e pagamentos de uma fatura, recolhidos por padrão. */
function HistoricoDaFatura({
  cobrancas,
  competencia,
}: {
  cobrancas: CobrancasDaFatura;
  competencia: string;
}) {
  const quantas = cobrancas.tentativas.length;
  // A lista vem da mais recente para a mais antiga: a primeira é a última que
  // aconteceu. Só a falha dela sai do recolhível.
  const ultima = cobrancas.tentativas[0];
  const falhaRecente = ultima?.resultado === 'FALHA' ? ultima.falha : null;

  // O resumo conta **tudo** o que a fatura tem, na ordem em que o recolhível
  // mostra. Fatura paga por conciliação manual não tem tentativa, e fatura só
  // avisada não tem nenhuma das duas: anunciar só a primeira contagem não-vazia
  // esconderia as outras listas que vão abrir ali embaixo.
  const contagem = (quantidade: number, singular: string, plural: string) =>
    quantidade > 0 ? `${quantidade} ${quantidade === 1 ? singular : plural}` : null;
  const resumo = [
    contagem(quantas, 'tentativa', 'tentativas'),
    contagem(cobrancas.pagamentos.length, 'pagamento', 'pagamentos'),
    contagem(cobrancas.avisos.length, 'aviso', 'avisos'),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      {falhaRecente ? (
        <p className="mt-2.5 flex items-start gap-2 border-t border-line pt-2.5 text-xs leading-relaxed">
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" aria-hidden="true" />
          <span className="max-w-[62ch] break-words text-muted">
            <span className="font-medium text-ink">Última cobrança recusada.</span> {falhaRecente}
          </span>
        </p>
      ) : null}
      <details className="group mt-2.5 border-t border-line pt-2.5">
        <summary className="cursor-pointer list-none rounded text-xs font-medium text-accent underline decoration-accent/30 underline-offset-2 hover:decoration-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2">
          <span className="group-open:hidden">
            Ver cobranças desta fatura
            {/* Fatura paga por conciliação manual não tem tentativa nenhuma, e
                "(0 tentativas)" diria que nada aconteceu numa fatura que tem
                pagamento. Nesse caso o resumo conta os pagamentos. */}
            {resumo ? ` (${resumo})` : ''}
          </span>
          <span className="hidden group-open:inline">Esconder as cobranças desta fatura</span>
          <span className="sr-only"> — fatura de {competencia}</span>
        </summary>

        <ul className="mt-2 space-y-2 empty:hidden">
          {cobrancas.tentativas.map((tentativa) => (
            <li key={tentativa.id} className="flex items-start gap-2 text-xs leading-relaxed">
              {tentativa.resultado === 'SUCESSO' ? (
                <CheckCircle2
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success"
                  aria-hidden="true"
                />
              ) : tentativa.resultado === 'FALHA' ? (
                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" aria-hidden="true" />
              ) : (
                <span
                  className="mt-[0.3125rem] h-2.5 w-2.5 shrink-0 rounded-full border border-line bg-surface-sunken"
                  aria-hidden="true"
                />
              )}
              <span className="min-w-0 flex-1 break-words text-muted">
                <span className="font-medium text-ink">
                  {tentativa.numero}ª tentativa · {tentativa.resultadoRotulo}
                </span>
                {' · '}
                {tentativa.meioRotulo} · {tentativa.tentadoEm}
                {tentativa.falha ? (
                  <span className="mt-0.5 block max-w-[62ch] text-muted">{tentativa.falha}</span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>

        {cobrancas.pagamentos.length > 0 ? (
          <ul className="mt-2.5 space-y-1.5 border-t border-line pt-2.5">
            {cobrancas.pagamentos.map((pagamento) => (
              <li key={pagamento.id} className="text-xs leading-relaxed text-muted">
                <span className="font-medium tabular-nums text-ink">{pagamento.valor}</span>{' '}
                {pagamento.statusRotulo.toLowerCase()} · {pagamento.meioRotulo}
                {pagamento.recebidoEm ? ` · ${pagamento.recebidoEm}` : ''}
                {pagamento.estornadoEm ? ` · estornado em ${pagamento.estornadoEm}` : ''}
                {pagamento.comprovanteReferencia ? (
                  <span className="mt-1 block">
                    <Comprovante referencia={pagamento.comprovanteReferencia} />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}

        {cobrancas.avisos.length > 0 ? (
          <div className="mt-2.5 border-t border-line pt-2.5">
            <p className="text-xs font-medium text-ink">Avisos enviados</p>
            <ul className="mt-1.5 space-y-1.5">
              {cobrancas.avisos.map((aviso) => (
                <li key={aviso.id} className="flex items-start gap-2 text-xs leading-relaxed">
                  <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                  <span className="min-w-0 flex-1 break-words text-muted">
                    <span className="font-medium text-ink">{aviso.rotulo}</span>
                    {' · '}
                    {aviso.enviadoEm}
                    {/* `anywhere` e não `break-all`: endereço de e-mail longo
                        quebra nos pontos e arrobas que ele já tem, e só parte
                        uma palavra quando não houver outro jeito — em 320 px
                        ele não cabe inteiro de nenhuma forma. */}
                    <span className="mt-0.5 block max-w-[62ch] break-words [overflow-wrap:anywhere]">
                      Para {aviso.destinatario}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </details>
    </>
  );
}

/** O aviso da ação de pagar. `key` pelo instante: duas respostas iguais reaparecem. */
function AvisoDoPagamento({ estado }: { estado: EstadoPagamento }) {
  if (estado.erro) {
    return (
      <Aviso key={estado.tentativa} tom="erro" urgente>
        {estado.erro}
        {estado.detalhe ? ` ${estado.detalhe}` : ''}
      </Aviso>
    );
  }
  if (estado.emProcessamento) {
    return (
      <Aviso key={estado.tentativa} tom="informacao" urgente>
        Cobrança enviada ao banco do cartão. A fatura fica em processamento até a confirmação
        chegar, e a situação dela se atualiza aqui.
      </Aviso>
    );
  }
  if (estado.pago) {
    return (
      <Aviso key={estado.tentativa} tom="sucesso" urgente>
        {estado.quitada
          ? `Pagamento de ${estado.pago} confirmado. A fatura está quitada.`
          : `Pagamento de ${estado.pago} confirmado. Ainda resta saldo nesta fatura.`}
      </Aviso>
    );
  }
  return null;
}

export function FaturasDaConta({
  faturas,
  temContratacao,
  cobrancas,
  gatewayAtivo,
  cartaoQueCobra,
  tokenCsrf,
  acaoPagar,
}: FaturasDaContaProps) {
  const [pagamento, enviarPagamento] = useFormState(acaoPagar, ESTADO_PAGAMENTO_INICIAL);
  const { podePagar, porFatura } = cobrancas;
  const podeCobrar = podePagar && gatewayAtivo && cartaoQueCobra !== null;

  return (
    <section className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="border-b border-line px-4 py-3">
        <h2 className="text-[0.9375rem] font-semibold text-ink">Faturas</h2>
        <p className="mt-0.5 max-w-[62ch] text-xs leading-relaxed text-muted">
          {faturas.length === 0
            ? 'As faturas emitidas para a sua empresa aparecem aqui, com o que cada uma cobra.'
            : 'Da mais recente para a mais antiga, com o que cada uma cobra e as cobranças dela.'}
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
          {faturas.map((fatura) => {
            const historico = porFatura[fatura.id];
            const aceitaPagamento = STATUS_FATURA_PAGAVEIS.includes(fatura.status);
            const respostaDesta = pagamento.faturaId === fatura.id ? pagamento : null;

            return (
              <li key={fatura.id} className="px-4 py-4">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
                  <h3 className="text-sm font-semibold text-ink tabular-nums">
                    {fatura.competencia}
                  </h3>
                  <Etiqueta tom={TOM_DO_STATUS[fatura.status]} descricao="Situação desta fatura">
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

                {historico ? (
                  <HistoricoDaFatura cobrancas={historico} competencia={fatura.competencia} />
                ) : null}

                {aceitaPagamento ? (
                  <div className="mt-3 border-t border-line pt-3">
                    {podeCobrar ? (
                      <form action={enviarPagamento} className="flex flex-wrap items-center gap-3">
                        <input type="hidden" name="_csrf" value={tokenCsrf} />
                        <input
                          type="hidden"
                          name={CAMPO_PAGAMENTO.fatura}
                          value={fatura.id}
                          readOnly
                        />
                        <BotaoPagar competencia={fatura.competencia} />
                        <span className="max-w-[46ch] text-xs leading-relaxed text-muted">
                          No cartão {cartaoQueCobra}.
                        </span>
                      </form>
                    ) : (
                      <p className="max-w-[62ch] text-xs leading-relaxed text-muted">
                        {!podePagar
                          ? 'O seu perfil não administra o pagamento da empresa. Quem cuida do financeiro na Central pode pagar esta fatura.'
                          : !gatewayAtivo
                            ? 'O pagamento pela Central ainda não está disponível: nenhum gateway de pagamento foi contratado. Pague pelos dados da fatura e fale com a equipe da Flex Auction.'
                            : 'Cadastre um cartão em "Meio de pagamento", acima, para pagar esta fatura por aqui.'}
                      </p>
                    )}

                    {respostaDesta ? (
                      <div className="mt-3">
                        <AvisoDoPagamento estado={respostaDesta} />
                      </div>
                    ) : null}
                  </div>
                ) : respostaDesta ? (
                  <div className="mt-3">
                    <AvisoDoPagamento estado={respostaDesta} />
                  </div>
                ) : null}
              </li>
            );
          })}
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
