'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Botao, classesBotao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Selecao } from '@/components/ui/Selecao';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Aviso } from '@/components/ui/Aviso';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { dataBR, dataHoraBR } from '@/lib/dominio/formato';
import { formatarReais } from '@/lib/dominio/dinheiro';
import {
  ROTULO_MEIO_PAGAMENTO,
  ROTULO_ORIGEM_PAGAMENTO,
  ROTULO_STATUS_PAGAMENTO,
  type MeioPagamento,
} from '@/lib/dominio/financeiro';
import {
  CAMPO_LANCAMENTO,
  ESTADO_LANCAMENTO_INICIAL,
  LIMITE_JUSTIFICATIVA_LANCAMENTO,
  MINIMO_JUSTIFICATIVA_LANCAMENTO,
  type EstadoLancamento,
} from '@/lib/financeiro/interno/conciliacao-tipos';
import type { FaturaParaLancamento } from '@/lib/financeiro/interno/conciliacao';
import { cn } from '@/lib/utils';
import {
  CAIXA,
  CARTAO,
  NOTA,
  SECAO_APOIO,
  SECAO_CABECALHO,
  SECAO_TITULO,
  TEXTO,
  TEXTO_APOIO,
  TIPO,
} from './estilo';

export type AcaoLancamento = (
  anterior: EstadoLancamento,
  dados: FormData,
) => Promise<EstadoLancamento>;

function Enviar() {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" carregando={pending} rotuloCarregando="Registrando o pagamento">
      Registrar pagamento
    </Botao>
  );
}

/** O que já entrou nesta fatura. Sem ele, o mesmo valor entra duas vezes. */
function Historico({ fatura }: { fatura: FaturaParaLancamento }) {
  if (fatura.historico.length === 0) {
    return <p className={TEXTO_APOIO}>Nenhum pagamento registrado nesta fatura até agora.</p>;
  }

  return (
    <ul className="divide-y divide-fx-border">
      {fatura.historico.map((p) => (
        <li key={p.id} className="py-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <p className={TEXTO}>
              <span className="font-semibold tabular-nums">{formatarReais(p.valorCentavos)}</span>{' '}
              por {ROTULO_MEIO_PAGAMENTO[p.meio].toLowerCase()}
            </p>
            <Etiqueta tom={p.status === 'ESTORNADO' ? 'informacao' : 'neutro'}>
              {ROTULO_STATUS_PAGAMENTO[p.status]}
            </Etiqueta>
          </div>
          <p className={cn('mt-0.5', TIPO.legenda)}>
            {ROTULO_ORIGEM_PAGAMENTO[p.origem]}
            {p.recebidoEm ? ` · ${dataHoraBR(p.recebidoEm)}` : null}
            {p.autor ? ` · ${p.autor}` : null}
          </p>
          {p.justificativa ? (
            <p className={cn('mt-1 italic', NOTA)}>{p.justificativa}</p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Quadro de valor do canvas: fundo da página, rótulo em overline e valor 16/700. */
const QUADRO = cn(CAIXA, 'px-3 py-2.5');
const QUADRO_VALOR = 'mt-1 text-[16px] font-bold leading-6 tabular-nums';

/**
 * Lançamento manual de pagamento (tarefa 5.11, seção 6.5).
 *
 * ---------------------------------------------------------------------------
 * No meio da página, e não em um modal
 * ---------------------------------------------------------------------------
 * Lançar um pagamento é conferir o saldo e o histórico da fatura e só então
 * digitar o valor. Um modal esconderia a fila e o histórico, que são o contexto
 * da decisão. O painel abre no lugar, com a fatura escolhida no topo.
 *
 * ---------------------------------------------------------------------------
 * A justificativa é campo, não observação
 * ---------------------------------------------------------------------------
 * Ela é obrigatória no banco, no serviço e aqui — e o rótulo diz para que ela
 * serve antes de a pessoa escrever, não depois de o servidor recusar.
 *
 * O saldo aparece ao lado do campo de valor porque o teto é dele: valor acima
 * do saldo é recusado, e a recusa diz quanto falta.
 */
export function LancamentoManual({
  fatura,
  acao,
  tokenCsrf,
  hoje,
  meios,
  caminhoDaFila,
}: {
  fatura: FaturaParaLancamento;
  acao: AcaoLancamento;
  tokenCsrf: string;
  hoje: string;
  meios: readonly MeioPagamento[];
  caminhoDaFila: string;
}) {
  // `useFormState`, e não `useActionState`: o projeto está em React 18, onde o
  // segundo nome ainda não existe (achado da tarefa 5.10).
  const [estado, enviar] = useFormState(acao, ESTADO_LANCAMENTO_INICIAL);
  const router = useRouter();
  const confirmacao = React.useRef<HTMLDivElement>(null);
  const formulario = React.useRef<HTMLFormElement>(null);

  // Lançado: a fila e o saldo precisam recarregar, e o foco vai para a
  // confirmação — quem usa teclado precisa ouvir quanto entrou e quanto sobrou.
  React.useEffect(() => {
    if (!estado.lancado) return;
    formulario.current?.reset();
    router.refresh();
    confirmacao.current?.focus();
  }, [estado.lancado, router]);

  const campos = estado.campos ?? {};
  const quitada = fatura.saldoCentavos <= 0;

  return (
    // O cartão do canvas ("Lançar pagamento recebido fora do gateway"): barra
    // de seção, os três quadros de valor e o formulário embaixo.
    <section
      id="lancamento"
      aria-labelledby="lancamento-titulo"
      className={cn(CARTAO, 'flex scroll-mt-4 flex-col gap-4 p-5 sm:p-6')}
    >
      <div className={SECAO_CABECALHO}>
        <div className="min-w-0 flex-1">
          <h2 id="lancamento-titulo" className={SECAO_TITULO}>
            Lançar pagamento recebido fora do gateway
          </h2>
          <p className={SECAO_APOIO}>
            Fatura {fatura.numero} · {fatura.cliente} · competência {fatura.competenciaRotulo} ·
            vence <span className="tabular-nums">{dataBR(fatura.vencimento)}</span>
          </p>
        </div>
      </div>

      {/* Recebido no tom de sucesso e o que falta no de perigo, como no canvas;
          falta zerada volta ao de sucesso. */}
      <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className={QUADRO}>
          <dt className={TIPO.overline}>Cobrado</dt>
          <dd className={cn(QUADRO_VALOR, 'text-fx-text-1')}>
            {formatarReais(fatura.totalCentavos)}
          </dd>
        </div>
        <div className={QUADRO}>
          <dt className={TIPO.overline}>Já recebido</dt>
          <dd className={cn(QUADRO_VALOR, 'text-fx-ok-strong')}>
            {formatarReais(fatura.recebidoCentavos)}
          </dd>
        </div>
        <div className={QUADRO}>
          <dt className={TIPO.overline}>Falta</dt>
          <dd
            className={cn(
              QUADRO_VALOR,
              fatura.saldoCentavos > 0 ? 'text-fx-danger-strong' : 'text-fx-ok-strong',
            )}
          >
            {formatarReais(Math.max(fatura.saldoCentavos, 0))}
          </dd>
        </div>
      </dl>

      <div className="space-y-4">
        {estado.lancado ? (
          <div ref={confirmacao} tabIndex={-1} className="focus-visible:outline-none">
            <Aviso tom="sucesso" titulo="Pagamento registrado">
              Entraram {formatarReais(estado.lancado.valorCentavos)} na fatura{' '}
              {estado.lancado.numeroFatura}.{' '}
              {estado.lancado.faturaQuitada
                ? 'Com isso ela está quitada.'
                : `Faltam ${formatarReais(estado.lancado.saldoRestanteCentavos)}.`}
            </Aviso>
          </div>
        ) : null}

        {estado.erro ? (
          <Aviso tom="erro" titulo="O lançamento não foi registrado" urgente>
            {estado.erro}
          </Aviso>
        ) : null}

        {quitada ? (
          <Aviso tom="informacao" titulo="Esta fatura já recebeu o valor inteiro">
            Nada mais entra nela. Devolução se trata por estorno, não por lançamento novo.
          </Aviso>
        ) : (
          <form ref={formulario} action={enviar} className="space-y-4" noValidate>
            <input type="hidden" name="_csrf" value={tokenCsrf} />
            <input type="hidden" name={CAMPO_LANCAMENTO.fatura} value={fatura.faturaId} />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Campo
                id="lanc-valor"
                name={CAMPO_LANCAMENTO.valor}
                rotulo="Valor recebido"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0,00"
                ajuda={`No máximo ${formatarReais(fatura.saldoCentavos)}`}
                erro={campos[CAMPO_LANCAMENTO.valor]}
              />
              <Selecao
                id="lanc-meio"
                name={CAMPO_LANCAMENTO.meio}
                rotulo="Meio"
                // `defaultValue` vazio: a opção de `vazio` é desabilitada, e sem isto o
                // navegador escolhe sozinho a primeira da lista (mesmo defeito
                // já corrigido em `CicloContrato`).
                defaultValue=""
                vazio="Como entrou?"
                opcoes={meios.map((meio) => ({
                  valor: meio,
                  rotulo: ROTULO_MEIO_PAGAMENTO[meio],
                }))}
                ajuda="Cartão não entra aqui: cartão passa pelo gateway."
                erro={campos[CAMPO_LANCAMENTO.meio]}
              />
              <Campo
                id="lanc-data"
                name={CAMPO_LANCAMENTO.recebidoEm}
                rotulo="Data do recebimento"
                type="date"
                max={hoje}
                defaultValue={hoje}
                erro={campos[CAMPO_LANCAMENTO.recebidoEm]}
              />
            </div>

            <AreaTexto
              id="lanc-justificativa"
              name={CAMPO_LANCAMENTO.justificativa}
              rotulo="Justificativa"
              rows={3}
              limite={LIMITE_JUSTIFICATIVA_LANCAMENTO}
              maxLength={LIMITE_JUSTIFICATIVA_LANCAMENTO}
              ajuda={`De onde veio o dinheiro e como você conferiu. Ao menos ${MINIMO_JUSTIFICATIVA_LANCAMENTO} caracteres, e fica na trilha de auditoria.`}
              erro={campos[CAMPO_LANCAMENTO.justificativa]}
            />

            <div className="flex flex-wrap items-center gap-2 border-t border-fx-border pt-4">
              <Enviar />
              <a href={caminhoDaFila} className={classesBotao({ variante: 'neutro', tamanho: 'md' })}>
                Fechar sem lançar
              </a>
              <p className={cn('w-full sm:w-auto sm:flex-1 sm:text-right', NOTA)}>
                Registrado não se edita nem se apaga.
              </p>
            </div>
          </form>
        )}

        <div className="border-t border-fx-border pt-3">
          <h3 className="text-[13px] font-semibold leading-[18px] text-fx-text-1">
            Pagamentos desta fatura
          </h3>
          <div className="mt-1.5">
            <Historico fatura={fatura} />
          </div>
        </div>
      </div>
    </section>
  );
}
