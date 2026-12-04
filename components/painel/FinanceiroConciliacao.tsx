import * as React from 'react';
import Link from 'next/link';
import { PlugZap, ScanSearch, TriangleAlert } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { TOM_SITUACAO_COBRANCA } from '@/components/ui/tom-financeiro';
import { cn } from '@/lib/utils';
import {
  CARTAO,
  CARTAO_CABECALHO,
  CARTAO_META,
  CARTAO_RODAPE,
  CARTAO_SUBTITULO,
  CARTAO_TABELA,
  CARTAO_TITULO,
  CONTROLE,
  LINK_BOTAO_SM,
  NOTA,
  ROTULO,
  TABELA,
  TD,
  TD_NUM,
  TD_NUM_PERIGO,
  TD_SECUNDARIO,
  TEXTO,
  TEXTO_APOIO,
  TH,
  TH_NUM,
  THEAD,
  TIPO,
  TR,
  VAZIO,
  VAZIO_TITULO,
} from './estilo';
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

/** O `select` nativo no controle de 38 px, como nas contas a receber. */
const classeCampo = cn(CONTROLE, 'px-2.5');

/** Cabeçalho de cartão com ícone à esquerda do título (`.card-h` do canvas). */
const CABECALHO_COM_ICONE = cn(CARTAO_CABECALHO, 'flex-nowrap items-start justify-start gap-3');
const ICONE_DO_CABECALHO = 'mt-[3px] h-4 w-4 shrink-0 text-fx-text-2';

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
    // Barra de filtros num cartão próprio, como no canvas: dois seletores de
    // largura fixa e o botão na mesma linha a partir de 1024 px.
    <form method="get" action={caminho} className={cn(CARTAO, 'px-4 py-3.5')}>
      {/* A fatura escolhida viaja escondida: trocar o recorte não deve fechar o
          formulário de lançamento que a pessoa já abriu. */}
      {filtro.fatura ? <input type="hidden" name="fatura" value={filtro.fatura} /> : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,240px)_minmax(0,240px)_auto]">
        <div className="space-y-1.5">
          <label htmlFor="conc-cliente" className={ROTULO}>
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

        <div className="space-y-1.5">
          <label htmlFor="conc-competencia" className={ROTULO}>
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
          <Botao type="submit" tamanho="md" variante="neutro" className="shrink-0">
            Aplicar
          </Botao>
          {temRecorte ? (
            <Link
              href={urlDeConciliacao({ fatura: filtro.fatura }, caminho)}
              className="inline-flex h-[38px] shrink-0 items-center rounded-fx-md px-2.5 text-[13px] font-medium text-fx-text-2 underline-offset-2 transition-colors duration-150 hover:text-fx-text-1 hover:underline"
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
    <li className="px-5 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-[13px] font-semibold leading-[18px] text-fx-text-1">
          {ROTULO_DIVERGENCIA[divergencia.tipo]}
        </h3>
        <p className={TIPO.legenda}>
          {divergencia.cliente} · {divergencia.competenciaRotulo}
        </p>
      </div>

      <p className={cn('mt-1', TEXTO)}>{divergencia.detalhe}</p>

      <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-[12px] leading-4">
        <div className="flex items-baseline gap-1.5">
          <dt className="text-fx-text-2">Registrado aqui</dt>
          <dd className="font-semibold tabular-nums text-fx-text-1">
            {formatarReais(registradoCentavos)}
          </dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt className="text-fx-text-2">Do outro lado</dt>
          <dd className="font-semibold tabular-nums text-fx-text-1">
            {/* Nulo é "o outro lado não tem número", e não zero: escrever
                R$ 0,00 aqui seria afirmar que o gateway disse zero. */}
            {esperadoCentavos === null ? 'não informado' : formatarReais(esperadoCentavos)}
          </dd>
        </div>
      </dl>

      <p className={cn('mt-2', NOTA)}>{EXPLICACAO_DIVERGENCIA[divergencia.tipo]}</p>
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
    <section aria-labelledby="conc-gateway" className={CARTAO_TABELA}>
      <div className={CABECALHO_COM_ICONE}>
        <PlugZap className={ICONE_DO_CABECALHO} aria-hidden="true" />
        <div className="min-w-0">
          <h2 id="conc-gateway" className={CARTAO_TITULO}>
            Confronto com o gateway
          </h2>
          <p className={CARTAO_SUBTITULO}>
            Consulta, nunca cobrança: esta seção só lê o que o fornecedor diz e compara com o que a
            fatura registra.
          </p>
        </div>
      </div>

      <div className="px-5 py-4">
        {!confronto.consultado || confronto.motivo ? (
          <Aviso
            tom="informacao"
            titulo={
              confronto.consultado ? 'Nada a confrontar no recorte' : 'Nenhuma conferência foi feita'
            }
          >
            {EXPLICACAO_SEM_CONFRONTO[confronto.motivo ?? 'SEM_ADAPTADOR_REAL']}
            <span className="mt-2 block text-[12px] leading-4">
              Adaptador em uso: <span className="font-semibold">{confronto.adaptador}</span>
              {confronto.realizaOperacaoReal ? null : ' (não realiza operação real)'}.
            </span>
          </Aviso>
        ) : confronto.divergencias.length === 0 ? (
          <p className={TEXTO_APOIO}>
            {confronto.conferidos}{' '}
            {confronto.conferidos === 1 ? 'pagamento conferido' : 'pagamentos conferidos'} no
            fornecedor, nenhuma divergência.
          </p>
        ) : (
          <div className="-mx-5 -my-4">
            <p className={cn('px-5 pt-4', TEXTO_APOIO)}>
              {confronto.conferidos}{' '}
              {confronto.conferidos === 1 ? 'pagamento conferido' : 'pagamentos conferidos'};{' '}
              {confronto.divergencias.length}{' '}
              {confronto.divergencias.length === 1 ? 'divergência' : 'divergências'}.
            </p>
            <ul className="mt-2 divide-y divide-fx-border border-t border-fx-border">
              {confronto.divergencias.map((d) => (
                <LinhaDivergencia key={`${d.tipo}-${d.pagamentoId ?? d.faturaId}`} divergencia={d} />
              ))}
            </ul>
          </div>
        )}

        {confronto.truncado ? (
          <p className={cn('mt-3', NOTA)}>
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
    <section aria-labelledby="conc-internas" className={CARTAO_TABELA}>
      <div className={CABECALHO_COM_ICONE}>
        <ScanSearch className={ICONE_DO_CABECALHO} aria-hidden="true" />
        <div className="min-w-0">
          <h2 id="conc-internas" className={CARTAO_TITULO}>
            Divergências nos nossos registros
          </h2>
          <p className={CARTAO_SUBTITULO}>
            Conferência que não depende de fornecedor nenhum: a fatura contra os pagamentos dela.
          </p>
        </div>
      </div>

      {divergencias.length === 0 ? (
        <p className={cn('px-5 py-4', TEXTO_APOIO)}>
          Nenhuma divergência no recorte: cada fatura registra exatamente a soma dos pagamentos que
          abatem nela.
        </p>
      ) : (
        <ul className="divide-y divide-fx-border">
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
    <dl className="grid grid-cols-3 gap-x-3 text-[12px] leading-4">
      <div>
        <dt className="text-fx-text-2">Cobrado</dt>
        <dd className="mt-0.5 tabular-nums text-fx-text-1">{formatarReais(linha.totalCentavos)}</dd>
      </div>
      <div>
        <dt className="text-fx-text-2">Recebido</dt>
        <dd className="mt-0.5 tabular-nums text-fx-text-1">
          {formatarReais(linha.recebidoCentavos)}
        </dd>
      </div>
      <div>
        <dt className="text-fx-text-2">Falta</dt>
        <dd className="mt-0.5 font-semibold tabular-nums text-fx-danger-strong">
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
      // Botão secundário pequeno do canvas (32 px, 36 de alvo). A escolhida
      // fica no magenta suave, o mesmo da linha marcada.
      className={cn(
        LINK_BOTAO_SM,
        escolhida &&
          'border-fx-brand-magenta bg-fx-brand-magenta-soft text-fx-brand-magenta-strong hover:bg-fx-brand-magenta-soft',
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
      <section aria-labelledby="conc-fila" className={cn(CARTAO, VAZIO)}>
        <h2 id="conc-fila" className={VAZIO_TITULO}>
          Fila de conciliação
        </h2>
        <p className="mx-auto max-w-prose">
          {fila.carteiraVazia
            ? 'Nenhuma fatura foi emitida ainda. A primeira cobrança aparece aqui enquanto houver saldo a receber.'
            : 'Nada a conciliar neste recorte: todas as faturas que ele alcança já receberam o valor inteiro.'}
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="conc-fila" className={CARTAO_TABELA}>
      <div className={CARTAO_CABECALHO}>
        <h2 id="conc-fila" className={CARTAO_TITULO}>
          Fila de conciliação
        </h2>
        <p className={CARTAO_META}>
          {fila.linhas.length} {fila.linhas.length === 1 ? 'fatura' : 'faturas'} com{' '}
          <span className="font-semibold tabular-nums text-fx-text-1">
            {formatarReais(fila.saldoCentavos)}
          </span>{' '}
          a receber
        </p>
      </div>

      {/* `overflow-x-auto` no contêiner da tabela, nunca no corpo da página. */}
      {/* Tabela só a partir de 1440: a 1280 sobram 974 px, e oito colunas
          não cabem sem esmagar a primeira. Abaixo disso, a lista. */}
      <div className="hidden overflow-x-auto min-[1440px]:block">
        <table className={cn(TABELA, 'min-w-[56rem]')}>
          <caption className="sr-only">
            Faturas com saldo a receber, da mais antiga para a mais recente
          </caption>
          <thead className={THEAD}>
            <tr>
              <th scope="col" className={TH}>
                Cliente
              </th>
              <th scope="col" className={TH}>
                Fatura
              </th>
              <th scope="col" className={TH}>
                Vencimento
              </th>
              <th scope="col" className={TH_NUM}>
                Cobrado
              </th>
              <th scope="col" className={TH_NUM}>
                Recebido
              </th>
              <th scope="col" className={TH_NUM}>
                Falta
              </th>
              <th scope="col" className={TH}>
                Situação
              </th>
              <th scope="col" className={TH_NUM}>
                <span className={podeEditar ? undefined : 'sr-only'}>Ação</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {fila.linhas.map((linha) => (
              <tr
                key={linha.faturaId}
                className={cn(
                  TR,
                  filtro.fatura === linha.faturaId &&
                    'bg-fx-brand-magenta-soft hover:bg-fx-brand-magenta-soft',
                )}
              >
                <td
                  className={cn(TD, 'w-[20%] max-w-0 truncate font-semibold')}
                  title={linha.cliente}
                >
                  {linha.cliente}
                </td>
                <td className={cn(TD, 'whitespace-nowrap py-2.5')}>
                  {linha.numero}
                  <span className={TD_SECUNDARIO}>{linha.competenciaRotulo}</span>
                </td>
                <td className={cn(TD, 'whitespace-nowrap tabular-nums text-fx-text-2')}>
                  {dataBR(linha.vencimento)}
                </td>
                <td className={cn(TD_NUM, 'text-fx-text-1')}>
                  {formatarReais(linha.totalCentavos)}
                </td>
                <td className={cn(TD_NUM, 'text-fx-text-1')}>
                  {formatarReais(linha.recebidoCentavos)}
                </td>
                <td className={TD_NUM_PERIGO}>{formatarReais(linha.saldoCentavos)}</td>
                <td className={cn(TD, 'whitespace-nowrap')}>
                  <Etiqueta tom={TOM_SITUACAO_COBRANCA[linha.situacao]}>
                    {ROTULO_SITUACAO_COBRANCA[linha.situacao]}
                  </Etiqueta>
                </td>
                <td className={cn(TD, 'whitespace-nowrap text-right')}>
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

      <ul className="divide-y divide-fx-border min-[1440px]:hidden">
        {fila.linhas.map((linha) => (
          <li
            key={linha.faturaId}
            className={cn(
              'space-y-2.5 px-4 py-3.5',
              filtro.fatura === linha.faturaId && 'bg-fx-brand-magenta-soft',
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-[14px] font-semibold leading-5 text-fx-text-1">
                  {linha.cliente}
                </p>
                <p className={cn('mt-0.5', TIPO.legenda)}>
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
        <p className={CARTAO_RODAPE}>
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
    <div className="flex flex-col gap-4">
      <Filtros {...props} />

      {temDivergencia ? (
        <Aviso tom="alerta" titulo="Há divergência no recorte">
          Nenhum lançamento corrige divergência por conta própria. Confira o extrato antes de
          registrar qualquer valor.
        </Aviso>
      ) : null}

      {/* As duas conferências lado a lado a partir de 1280 px, como os
          blocos do canvas; a fila vem depois, em largura inteira. */}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Confronto confronto={props.confronto} />
        <Internas divergencias={props.divergenciasInternas} />
      </div>
      <Fila {...props} />

      <p className={cn('flex items-start gap-2', NOTA)}>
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
