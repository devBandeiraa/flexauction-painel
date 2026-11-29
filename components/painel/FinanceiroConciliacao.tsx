import * as React from 'react';
import Link from 'next/link';
import { PlugZap, ScanSearch, TriangleAlert } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { TOM_SITUACAO_COBRANCA } from '@/components/ui/tom-financeiro';
import { cn } from '@/lib/utils';
import { dataBR } from '@/lib/dominio/formato';
import { formatarReais } from '@/lib/dominio/dinheiro';
import { ROTULO_SITUACAO_COBRANCA } from '@/lib/financeiro/interno/contas-tipos';
import {
  EXPLICACAO_DIVERGENCIA,
  EXPLICACAO_SEM_CONFRONTO,
  ROTULO_DIVERGENCIA,
} from '@/lib/financeiro/interno/conciliacao-tipos';
import {
  urlDeConciliacao,
  type Divergencia,
  type FilaDeConciliacao,
  type FiltroConciliacao,
  type LinhaConciliavel,
  type ResultadoConfronto,
} from '@/lib/financeiro/interno/conciliacao';
import type { OpcoesDeFiltro } from '@/lib/financeiro/interno/contas-a-receber';

export type ConciliacaoProps = {
  fila: FilaDeConciliacao;
  divergenciasInternas: readonly Divergencia[];
  confronto: ResultadoConfronto;
  filtro: FiltroConciliacao;
  opcoes: OpcoesDeFiltro;
  caminho: string;
  podeEditar: boolean;
};

const classeCampo =
  'h-10 w-full appearance-none rounded-md border border-line-strong bg-surface px-3 text-[0.9375rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15';

/**
 * Recorte da conciliação: cliente e competência, e nada mais.
 *
 * Dois seletores e não cinco: a conciliação trabalha no que está em aberto, e
 * recortar por situação aqui seria recortar uma lista que já é "o que falta
 * entrar". Quem precisa da lista inteira vai às contas a receber.
 */
function Filtros({ filtro, opcoes, caminho }: ConciliacaoProps) {
  const temRecorte = Boolean(filtro.cliente || filtro.competencia);

  return (
    <form method="get" action={caminho} className="space-y-3">
      {/* A fatura escolhida viaja escondida: trocar o recorte não deve fechar o
          formulário de lançamento que a pessoa já abriu. */}
      {filtro.fatura ? <input type="hidden" name="fatura" value={filtro.fatura} /> : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto]">
        <div className="space-y-1">
          <label htmlFor="conc-cliente" className="block text-xs font-medium text-muted">
            Cliente
          </label>
          <select
            id="conc-cliente"
            name="cliente"
            defaultValue={filtro.cliente}
            className={classeCampo}
          >
            <option value="">Todos os clientes</option>
            {opcoes.clientes.map((cliente) => (
              <option key={cliente.id} value={cliente.id}>
                {cliente.rotulo}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="conc-competencia" className="block text-xs font-medium text-muted">
            Competência
          </label>
          <select
            id="conc-competencia"
            name="competencia"
            defaultValue={filtro.competencia}
            className={classeCampo}
          >
            <option value="">Todas as competências</option>
            {opcoes.competencias.map((c) => (
              <option key={c.valor} value={c.valor}>
                {c.rotulo}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-end gap-2">
          <button
            type="submit"
            className="h-10 shrink-0 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors duration-150 hover:border-ink/25 hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/25"
          >
            Aplicar
          </button>
          {temRecorte ? (
            <Link
              href={urlDeConciliacao({ fatura: filtro.fatura }, caminho)}
              className="inline-flex h-10 shrink-0 items-center rounded-md px-3 text-sm font-medium text-ink-soft underline-offset-4 transition-colors duration-150 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/25"
            >
              Limpar
            </Link>
          ) : null}
        </div>
      </div>
    </form>
  );
}

/** Uma divergência, com o par de valores e o próximo passo. */
function LinhaDivergencia({ divergencia }: { divergencia: Divergencia }) {
  const { esperadoCentavos, registradoCentavos } = divergencia;

  return (
    <li className="px-4 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-[0.8125rem] font-medium text-ink">
          {ROTULO_DIVERGENCIA[divergencia.tipo]}
        </h3>
        <p className="text-xs text-muted">
          {divergencia.cliente} · {divergencia.competenciaRotulo}
        </p>
      </div>

      <p className="mt-1 text-[0.8125rem] text-ink-soft">{divergencia.detalhe}</p>

      <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-xs">
        <div className="flex items-baseline gap-1.5">
          <dt className="text-muted">Registrado aqui</dt>
          <dd className="font-medium tabular-nums text-ink">
            {formatarReais(registradoCentavos)}
          </dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt className="text-muted">Do outro lado</dt>
          <dd className="font-medium tabular-nums text-ink">
            {/* Nulo é "o outro lado não tem número", e não zero: escrever
                R$ 0,00 aqui seria afirmar que o gateway disse zero. */}
            {esperadoCentavos === null ? 'não informado' : formatarReais(esperadoCentavos)}
          </dd>
        </div>
      </dl>

      <p className="mt-2 text-xs text-muted">{EXPLICACAO_DIVERGENCIA[divergencia.tipo]}</p>
    </li>
  );
}

/**
 * O confronto com o gateway.
 *
 * Com adaptador que não realiza operação real, a seção diz **que não houve
 * conferência** e por quê. Nenhum "0 divergências", nenhuma barra verde: a
 * diferença entre "conferi e está certo" e "não há como conferir" é a diferença
 * entre esta tela e uma tela que mente devagar.
 */
function Confronto({ confronto }: { confronto: ResultadoConfronto }) {
  return (
    <section
      aria-labelledby="conc-gateway"
      className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
    >
      <div className="flex items-start gap-3 border-b border-line px-4 py-3">
        <PlugZap className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
        <div className="min-w-0">
          <h2 id="conc-gateway" className="text-sm font-medium text-navy">
            Confronto com o gateway
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            Consulta, nunca cobrança: esta seção só lê o que o fornecedor diz e compara com o que a
            fatura registra.
          </p>
        </div>
      </div>

      <div className="px-4 py-4">
        {!confronto.consultado || confronto.motivo ? (
          <Aviso
            tom="informacao"
            titulo={
              confronto.consultado ? 'Nada a confrontar no recorte' : 'Nenhuma conferência foi feita'
            }
          >
            {EXPLICACAO_SEM_CONFRONTO[confronto.motivo ?? 'SEM_ADAPTADOR_REAL']}
            <span className="mt-2 block text-xs">
              Adaptador em uso: <span className="font-medium">{confronto.adaptador}</span>
              {confronto.realizaOperacaoReal ? null : ' (não realiza operação real)'}.
            </span>
          </Aviso>
        ) : confronto.divergencias.length === 0 ? (
          <p className="text-[0.8125rem] text-ink-soft">
            {confronto.conferidos}{' '}
            {confronto.conferidos === 1 ? 'pagamento conferido' : 'pagamentos conferidos'} no
            fornecedor, nenhuma divergência.
          </p>
        ) : (
          <div className="-mx-4 -my-4">
            <p className="px-4 pt-4 text-[0.8125rem] text-ink-soft">
              {confronto.conferidos}{' '}
              {confronto.conferidos === 1 ? 'pagamento conferido' : 'pagamentos conferidos'};{' '}
              {confronto.divergencias.length}{' '}
              {confronto.divergencias.length === 1 ? 'divergência' : 'divergências'}.
            </p>
            <ul className="mt-2 divide-y divide-line border-t border-line">
              {confronto.divergencias.map((d) => (
                <LinhaDivergencia key={`${d.tipo}-${d.pagamentoId ?? d.faturaId}`} divergencia={d} />
              ))}
            </ul>
          </div>
        )}

        {confronto.truncado ? (
          <p className="mt-3 text-xs text-muted">
            A conferência parou no teto de pagamentos por rodada. Recorte por cliente ou por
            competência para alcançar o resto.
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** Divergências que saem dos nossos próprios registros. */
function Internas({ divergencias }: { divergencias: readonly Divergencia[] }) {
  return (
    <section
      aria-labelledby="conc-internas"
      className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
    >
      <div className="flex items-start gap-3 border-b border-line px-4 py-3">
        <ScanSearch className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
        <div className="min-w-0">
          <h2 id="conc-internas" className="text-sm font-medium text-navy">
            Divergências nos nossos registros
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            Conferência que não depende de fornecedor nenhum: a fatura contra os pagamentos dela.
          </p>
        </div>
      </div>

      {divergencias.length === 0 ? (
        <p className="px-4 py-4 text-[0.8125rem] text-ink-soft">
          Nenhuma divergência no recorte: cada fatura registra exatamente a soma dos pagamentos que
          abatem nela.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {divergencias.map((d) => (
            <LinhaDivergencia key={`${d.tipo}-${d.faturaId}`} divergencia={d} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Os números de uma linha da fila, em uma grade que não reflui no celular. */
function ValoresDaLinha({ linha }: { linha: LinhaConciliavel }) {
  return (
    <dl className="grid grid-cols-3 gap-x-3 text-xs">
      <div>
        <dt className="text-muted">Cobrado</dt>
        <dd className="mt-0.5 tabular-nums text-ink">{formatarReais(linha.totalCentavos)}</dd>
      </div>
      <div>
        <dt className="text-muted">Recebido</dt>
        <dd className="mt-0.5 tabular-nums text-ink">{formatarReais(linha.recebidoCentavos)}</dd>
      </div>
      <div>
        <dt className="text-muted">Falta</dt>
        <dd className="mt-0.5 font-medium tabular-nums text-navy">
          {formatarReais(linha.saldoCentavos)}
        </dd>
      </div>
    </dl>
  );
}

function AcaoDaLinha({
  linha,
  filtro,
  caminho,
  podeEditar,
}: {
  linha: LinhaConciliavel;
  filtro: FiltroConciliacao;
  caminho: string;
  podeEditar: boolean;
}) {
  if (!podeEditar) return null;
  const escolhida = filtro.fatura === linha.faturaId;

  return (
    <Link
      href={`${urlDeConciliacao({ ...filtro, fatura: linha.faturaId }, caminho)}#lancamento`}
      aria-current={escolhida ? 'true' : undefined}
      className={cn(
        'inline-flex h-9 shrink-0 items-center rounded-md border px-3 text-[0.8125rem] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/25',
        escolhida
          ? 'border-coral/40 bg-coral/10 text-coral-text'
          : 'border-line-strong bg-surface text-ink hover:border-ink/25 hover:bg-surface-sunken',
      )}
    >
      {escolhida ? 'Escolhida' : 'Lançar pagamento'}
    </Link>
  );
}

/**
 * A fila: fatura cobrável com saldo, mais velha primeiro.
 *
 * Tabela no desktop e lista no celular, como nas contas a receber: a mesma
 * linha com sete colunas cabe em 1440 px e não cabe em 320 px, e encolher a
 * fonte até caber é o jeito de não ler nenhuma delas.
 */
function Fila({ fila, filtro, caminho, podeEditar }: ConciliacaoProps) {
  if (fila.linhas.length === 0) {
    return (
      <section
        aria-labelledby="conc-fila"
        className="rounded-lg border border-line bg-surface p-6 text-center shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
      >
        <h2 id="conc-fila" className="text-sm font-medium text-navy">
          Fila de conciliação
        </h2>
        <p className="mx-auto mt-1 max-w-prose text-[0.8125rem] text-muted">
          {fila.carteiraVazia
            ? 'Nenhuma fatura foi emitida ainda. A primeira cobrança aparece aqui enquanto houver saldo a receber.'
            : 'Nada a conciliar neste recorte: todas as faturas que ele alcança já receberam o valor inteiro.'}
        </p>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="conc-fila"
      className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-3">
        <h2 id="conc-fila" className="text-sm font-medium text-navy">
          Fila de conciliação
        </h2>
        <p className="text-xs text-muted">
          {fila.linhas.length} {fila.linhas.length === 1 ? 'fatura' : 'faturas'} com{' '}
          <span className="font-medium tabular-nums text-ink">
            {formatarReais(fila.saldoCentavos)}
          </span>{' '}
          a receber
        </p>
      </div>

      {/* `overflow-x-auto` no contêiner da tabela, nunca no corpo da página. */}
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full min-w-[56rem] border-collapse text-[0.8125rem]">
          <caption className="sr-only">
            Faturas com saldo a receber, da mais antiga para a mais recente
          </caption>
          <thead>
            <tr className="border-b border-line bg-surface-sunken">
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Cliente
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Fatura
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Vencimento
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium text-muted">
                Cobrado
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium text-muted">
                Recebido
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium text-muted">
                Falta
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Situação
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium text-muted">
                <span className={podeEditar ? undefined : 'sr-only'}>Ação</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {fila.linhas.map((linha) => (
              <tr
                key={linha.faturaId}
                className={cn(
                  'transition-colors duration-150',
                  filtro.fatura === linha.faturaId ? 'bg-coral/5' : 'hover:bg-surface-sunken',
                )}
              >
                <td className="max-w-[16rem] truncate px-3 py-2.5 text-ink" title={linha.cliente}>
                  {linha.cliente}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-ink-soft">
                  {linha.numero}
                  <span className="block text-xs text-muted">{linha.competenciaRotulo}</span>
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-soft">
                  {dataBR(linha.vencimento)}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-ink-soft">
                  {formatarReais(linha.totalCentavos)}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-ink-soft">
                  {formatarReais(linha.recebidoCentavos)}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-navy">
                  {formatarReais(linha.saldoCentavos)}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  <Etiqueta tom={TOM_SITUACAO_COBRANCA[linha.situacao]}>
                    {ROTULO_SITUACAO_COBRANCA[linha.situacao]}
                  </Etiqueta>
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right">
                  <AcaoDaLinha
                    linha={linha}
                    filtro={filtro}
                    caminho={caminho}
                    podeEditar={podeEditar}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="divide-y divide-line lg:hidden">
        {fila.linhas.map((linha) => (
          <li
            key={linha.faturaId}
            className={cn(
              'space-y-2.5 px-4 py-3.5',
              filtro.fatura === linha.faturaId && 'bg-coral/5',
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-[0.8125rem] font-medium text-ink">{linha.cliente}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {linha.numero} · {linha.competenciaRotulo} · vence{' '}
                  <span className="tabular-nums">{dataBR(linha.vencimento)}</span>
                </p>
              </div>
              <Etiqueta tom={TOM_SITUACAO_COBRANCA[linha.situacao]} className="shrink-0">
                {ROTULO_SITUACAO_COBRANCA[linha.situacao]}
              </Etiqueta>
            </div>

            <ValoresDaLinha linha={linha} />

            <AcaoDaLinha
              linha={linha}
              filtro={filtro}
              caminho={caminho}
              podeEditar={podeEditar}
            />
          </li>
        ))}
      </ul>

      {fila.truncado ? (
        <p className="border-t border-line px-4 py-3 text-xs text-muted">
          A fila parou no teto de linhas por página. Recorte por cliente ou por competência para
          alcançar o resto.
        </p>
      ) : null}
    </section>
  );
}

/**
 * Conciliação (tarefa 5.11, seção 6.5).
 *
 * Ordem da página: o que está errado antes do que falta fazer. Divergência é a
 * notícia; a fila é o trabalho. Quem abre esta tela porque o mês não fechou
 * precisa ver a divergência sem rolar.
 */
export function Conciliacao(props: ConciliacaoProps) {
  const temDivergencia =
    props.divergenciasInternas.length > 0 || props.confronto.divergencias.length > 0;

  return (
    <div className="space-y-4">
      <Filtros {...props} />

      {temDivergencia ? (
        <Aviso tom="alerta" titulo="Há divergência no recorte">
          Nenhum lançamento corrige divergência por conta própria. Confira o extrato antes de
          registrar qualquer valor.
        </Aviso>
      ) : null}

      <Confronto confronto={props.confronto} />
      <Internas divergencias={props.divergenciasInternas} />
      <Fila {...props} />

      <p className="flex items-start gap-2 text-xs text-muted">
        <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          Pagamento lançado não se edita nem se apaga. Corrigir um lançamento errado é trabalho de
          estorno, que não mora nesta tela — e tudo o que acontece aqui fica na trilha de
          auditoria.
        </span>
      </p>
    </div>
  );
}
