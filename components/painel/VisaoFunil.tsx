import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { dataBR } from '@/lib/dominio/formato';
import { STATUS_LEAD, eFechado, etapaCrm, type EtapaCrm } from '@/lib/dominio/lead-status';
import type { ColunaDoFunil, FunilDoCrm } from '@/lib/crm/funil';
import {
  CARTAO,
  LINK,
  PROGRESSO,
  PROGRESSO_BARRA,
  SECAO,
  SECAO_APOIO,
  SECAO_CABECALHO,
  SECAO_TITULO,
  TIPO,
} from './estilo';

/**
 * O funil comercial, um cartão por etapa (tarefa 3.5b, seção 6.2).
 *
 * ---------------------------------------------------------------------------
 * Por que cartão em grade, e não coluna de quadro
 * ---------------------------------------------------------------------------
 * O quadro de colunas é o desenho esperado de um CRM, e aqui ele não cabe: são
 * nove etapas, e nove colunas legíveis pedem mais de 120rem de largura — em
 * qualquer tela real isso vira rolagem horizontal, que esconde justamente as
 * etapas do fim, onde o dinheiro está. Em celular não cabe nenhuma.
 *
 * O funil também **se lê em ordem**: o que importa é quanto entra, quanto
 * sobrevive a cada etapa e onde a passagem trava. O cartão de etapa do canvas
 * (rótulo, número, barra de volume) na ordem do mapa mostra isso de relance, e
 * a grade quebra em três, duas e uma coluna sem rolagem — cabe em 320 px. O
 * canvas põe cinco etapas numa fileira só; com nove, em dois grupos, a fileira
 * deixaria cada cartão estreito demais para o detalhe por status.
 *
 * ---------------------------------------------------------------------------
 * A barra é cue secundário; o número é o dado
 * ---------------------------------------------------------------------------
 * Toda contagem aparece escrita, em algarismo tabular. A barra existe para dar
 * a forma do funil num relance e nunca é a única fonte do valor — e nenhum
 * aviso (fila sem dono, previsão vencida) depende de cor: cada um vem escrito,
 * e o de previsão vencida com ícone.
 */
export type VisaoFunilProps = {
  funil: FunilDoCrm;
  /** Caminho da fila, para cada etapa levar ao recorte correspondente. */
  fila: string;
};

/** A fila já filtrada pela etapa da linha. */
function urlDaEtapa(fila: string, etapa: EtapaCrm): string {
  // `recorte=todos` de propósito: o recorte padrão da fila esconde fechados, e
  // clicar em "Ganho" para cair numa lista vazia seria um caminho que mente.
  return `${fila}?recorte=todos&etapa=${etapa}`;
}

/**
 * Etapas de desfecho: o negócio não está mais andando.
 *
 * Derivada do mapa, inclusive na etapa vazia — e etapa vazia é o caso comum
 * numa base nova. A lista escrita à mão que estava aqui poria um status de
 * desfecho novo, enquanto sem nenhum cadastro, no grupo "Em aberto", e o
 * contaria no resumo de fila sem dono. É a divergência que D-006 evita.
 */
function etapaFechada(coluna: ColunaDoFunil): boolean {
  const statusDaEtapa =
    coluna.status.length > 0
      ? coluna.status.map((s) => s.status)
      : STATUS_LEAD.filter((s) => etapaCrm(s) === coluna.etapa);
  return statusDaEtapa.length > 0 && statusDaEtapa.every((s) => eFechado(s));
}

function LinhaDaEtapa({
  coluna,
  fila,
  teto,
  fechada,
}: {
  coluna: ColunaDoFunil;
  fila: string;
  /** Maior contagem do grupo: a barra é proporcional a ela, não ao total. */
  teto: number;
  fechada: boolean;
}) {
  const largura = teto > 0 ? Math.round((coluna.total / teto) * 100) : 0;
  const vazia = coluna.total === 0;

  return (
    <li className="flex min-w-0">
      {/* Cartão de etapa do canvas: borda de cima de 3 px no tom da borda,
          rótulo 12/600 em caixa alta e o número em 18/700. O cartão inteiro é
          o link — não há texto selecionável aqui que ele engula. */}
      <Link
        href={urlDaEtapa(fila, coluna.etapa)}
        className={cn(
          CARTAO,
          'group flex w-full min-w-0 flex-col gap-2.5 border-t-[3px] px-4 py-3.5 transition-colors duration-150 hover:border-fx-border-strong hover:bg-fx-surface-hover',
        )}
      >
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0 text-[12px] font-semibold uppercase leading-4 text-fx-text-2">
            {coluna.rotulo}
          </span>
          <ArrowRight
            className="h-4 w-4 shrink-0 text-fx-text-2 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-fx-text-1"
            aria-hidden="true"
          />
        </div>

        <div className="flex items-baseline gap-1.5">
          <span
            className={cn(
              'text-[18px] font-bold leading-6 tabular-nums',
              vazia ? 'text-fx-text-2' : 'text-fx-text-1',
            )}
          >
            {coluna.total}
          </span>
          <span className={TIPO.legenda}>{coluna.total === 1 ? 'cadastro' : 'cadastros'}</span>
        </div>

        {/* Trilho sempre presente, inclusive na etapa vazia: sem ele a grade
            perde o alinhamento e a forma do funil some. */}
        <div className={PROGRESSO} aria-hidden="true">
          {largura > 0 ? (
            <span
              className={fechada ? 'block h-full bg-fx-text-3' : PROGRESSO_BARRA}
              style={{ width: `${Math.max(largura, 3)}%` }}
            />
          ) : null}
        </div>

        {vazia ? (
          <p className={TIPO.legenda}>Nenhum cadastro nesta etapa agora.</p>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-4 text-fx-text-2">
            {/* O detalhe por status existe porque "Em análise" é duas coisas
                diferentes para quem trabalha a fila: o que está com a Flex e
                o que está parado esperando a empresa. */}
            {coluna.status.length > 1
              ? coluna.status.map((s) => (
                  <span key={s.status}>
                    {s.rotulo}{' '}
                    <span className="font-medium tabular-nums text-fx-text-1">{s.total}</span>
                  </span>
                ))
              : null}

            {coluna.semResponsavel > 0 ? (
              <span>
                <span className="font-medium tabular-nums text-fx-text-1">
                  {coluna.semResponsavel}
                </span>{' '}
                sem responsável
              </span>
            ) : null}

            {coluna.previsaoVencida > 0 ? (
              <span className="inline-flex items-center gap-1 font-semibold text-fx-warn-strong">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="tabular-nums">{coluna.previsaoVencida}</span>
                {coluna.previsaoVencida === 1 ? ' previsão vencida' : ' previsões vencidas'}
              </span>
            ) : null}

            {coluna.proximaPrevisao ? (
              <span>
                Próxima previsão{' '}
                <span className="font-medium tabular-nums text-fx-text-1">
                  {dataBR(coluna.proximaPrevisao)}
                </span>
              </span>
            ) : null}
          </div>
        )}
      </Link>
    </li>
  );
}

function Grupo({
  titulo,
  descricao,
  colunas,
  fila,
  fechadas,
}: {
  titulo: string;
  descricao: string;
  colunas: readonly ColunaDoFunil[];
  fila: string;
  fechadas: boolean;
}) {
  // Teto por grupo, e não geral: ganho e perdido acumulam para sempre, e em
  // seis meses eles achatariam todas as etapas abertas contra o chão.
  const teto = colunas.reduce((maior, c) => Math.max(maior, c.total), 0);

  return (
    <section className={SECAO}>
      {/* `.sec-h` do canvas: barra de seção e, ao lado, título sobre o apoio. */}
      <div className={SECAO_CABECALHO}>
        <div className="min-w-0 flex-1">
          <h2 className={SECAO_TITULO}>{titulo}</h2>
          <p className={SECAO_APOIO}>{descricao}</p>
        </div>
      </div>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {colunas.map((coluna) => (
          <LinhaDaEtapa
            key={coluna.etapa}
            coluna={coluna}
            fila={fila}
            teto={teto}
            fechada={fechadas}
          />
        ))}
      </ul>
    </section>
  );
}

export function VisaoFunil({ funil, fila }: VisaoFunilProps) {
  const abertas = funil.colunas.filter((c) => !etapaFechada(c));
  const fechadas = funil.colunas.filter((c) => etapaFechada(c));

  return (
    <div className="flex flex-col gap-7">
      <Grupo
        titulo="Em aberto"
        descricao="Etapas em que a decisão comercial ainda depende de alguém da Flex ou da empresa."
        colunas={abertas}
        fila={fila}
        fechadas={false}
      />

      <Grupo
        titulo="Desfecho"
        descricao="Onde a negociação parou. Ganho não libera acesso: contrato e implantação vêm depois."
        colunas={fechadas}
        fila={fila}
        fechadas
      />

      {/* Rascunho fora do funil, e dito fora dele: contá-lo junto inflaria o
          topo com cadastro que a empresa nem enviou. */}
      <p className="text-[12px] leading-[18px] text-fx-text-2">
        {funil.foraDoFunil === 0
          ? 'Nenhum cadastro em rascunho. Rascunho é o que a empresa começou e ainda não enviou, e não entra no funil.'
          : null}
        {funil.foraDoFunil > 0 ? (
          <>
            {/* O `after` leva o alvo a 36 px sem abrir a linha do texto. */}
            <Link
              href={`${fila}?recorte=rascunhos`}
              className={cn(LINK, 'relative after:absolute after:inset-x-0 after:-inset-y-[11px]')}
            >
              {funil.foraDoFunil}{' '}
              {funil.foraDoFunil === 1 ? 'cadastro em rascunho' : 'cadastros em rascunho'}
            </Link>{' '}
            fora do funil: a empresa começou e ainda não enviou.
          </>
        ) : null}
      </p>
    </div>
  );
}

/** Resumo do alto da tela: o número que a pessoa veio ver. */
export function ResumoDoFunil({ funil }: { funil: FunilDoCrm }) {
  const vencidas = funil.colunas.reduce((soma, c) => soma + c.previsaoVencida, 0);
  const semDono = funil.colunas
    .filter((c) => !etapaFechada(c))
    .reduce((soma, c) => soma + c.semResponsavel, 0);

  return (
    <dl className="flex flex-wrap items-baseline gap-x-6 gap-y-2 text-[13px] leading-[18px]">
      <div className="flex items-baseline gap-2">
        <dt className="text-fx-text-2">Em aberto</dt>
        <dd className="text-[18px] font-bold leading-6 tabular-nums text-fx-text-1">
          {funil.emAberto}
        </dd>
      </div>
      <div className="flex items-baseline gap-2">
        <dt className="text-fx-text-2">Sem responsável</dt>
        <dd
          className={cn(
            'tabular-nums',
            semDono > 0 ? 'font-semibold text-fx-text-1' : 'font-medium text-fx-text-2',
          )}
        >
          {semDono}
        </dd>
      </div>
      <div className="flex items-baseline gap-2">
        <dt className="text-fx-text-2">Previsão vencida</dt>
        <dd
          className={cn(
            'tabular-nums',
            vencidas > 0 ? 'font-semibold text-fx-warn-strong' : 'font-medium text-fx-text-2',
          )}
        >
          {vencidas}
        </dd>
      </div>
      <div className="flex items-baseline gap-2">
        <dt className="text-fx-text-2">Referência</dt>
        <dd className="font-medium tabular-nums text-fx-text-1">{dataBR(funil.hoje)}</dd>
      </div>
    </dl>
  );
}
