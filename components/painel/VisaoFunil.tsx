import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { dataBR } from '@/lib/dominio/formato';
import { STATUS_LEAD, eFechado, etapaCrm, type EtapaCrm } from '@/lib/dominio/lead-status';
import type { ColunaDoFunil, FunilDoCrm } from '@/lib/crm/funil';

/**
 * O funil comercial, uma linha por etapa (tarefa 3.5b, seção 6.2).
 *
 * ---------------------------------------------------------------------------
 * Por que linha, e não coluna de quadro
 * ---------------------------------------------------------------------------
 * O quadro de colunas é o desenho esperado de um CRM, e aqui ele não cabe: são
 * nove etapas, e nove colunas legíveis pedem mais de 120rem de largura — em
 * qualquer tela real isso vira rolagem horizontal, que esconde justamente as
 * etapas do fim, onde o dinheiro está. Em celular não cabe nenhuma.
 *
 * O funil também **se lê em ordem**: o que importa é quanto entra, quanto
 * sobrevive a cada etapa e onde a passagem trava. Uma lista na ordem do mapa,
 * com a barra de volume do lado, mostra isso de relance e cabe em 320 px.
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
    <li>
      <Link
        href={urlDaEtapa(fila, coluna.etapa)}
        className="group flex items-start gap-4 px-4 py-3.5 transition-colors duration-150 hover:bg-surface-sunken/70 sm:px-5"
      >
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-baseline gap-2.5">
            <span className="text-[0.9375rem] font-medium text-ink">{coluna.rotulo}</span>
            <span
              className={cn(
                'font-display text-lg tabular-nums',
                vazia ? 'text-muted' : 'text-navy',
              )}
            >
              {coluna.total}
            </span>
            <span className="text-xs text-muted">
              {coluna.total === 1 ? 'cadastro' : 'cadastros'}
            </span>
          </div>

          {/* Trilho sempre presente, inclusive na etapa vazia: sem ele a lista
              perde o alinhamento e a forma do funil some. A ponta arredondada
              só aparece quando há barra. */}
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-line/70" aria-hidden="true">
            {largura > 0 ? (
              <div
                className={cn('h-full rounded-full', fechada ? 'bg-line-strong' : 'bg-navy/80')}
                style={{ width: `${Math.max(largura, 3)}%` }}
              />
            ) : null}
          </div>

          {vazia ? (
            <p className="text-xs text-muted">Nenhum cadastro nesta etapa agora.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {/* O detalhe por status existe porque "Em análise" é duas coisas
                  diferentes para quem trabalha a fila: o que está com a Flex e
                  o que está parado esperando a empresa. */}
              {coluna.status.length > 1
                ? coluna.status.map((s) => (
                    <span key={s.status} className="text-muted">
                      {s.rotulo} <span className="tabular-nums text-ink-soft">{s.total}</span>
                    </span>
                  ))
                : null}

              {coluna.semResponsavel > 0 ? (
                <span className="text-muted">
                  <span className="tabular-nums text-ink-soft">{coluna.semResponsavel}</span> sem
                  responsável
                </span>
              ) : null}

              {coluna.previsaoVencida > 0 ? (
                <span className="inline-flex items-center gap-1 font-medium text-warning">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="tabular-nums">{coluna.previsaoVencida}</span>
                  {coluna.previsaoVencida === 1 ? ' previsão vencida' : ' previsões vencidas'}
                </span>
              ) : null}

              {coluna.proximaPrevisao ? (
                <span className="text-muted">
                  Próxima previsão{' '}
                  <span className="tabular-nums text-ink-soft">
                    {dataBR(coluna.proximaPrevisao)}
                  </span>
                </span>
              ) : null}
            </div>
          )}
        </div>

        <ArrowRight
          className="mt-1 h-4 w-4 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-ink"
          aria-hidden="true"
        />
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
    <section className="space-y-3">
      <div>
        <h2 className="text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">
          {titulo}
        </h2>
        <p className="mt-1 text-xs text-muted">{descricao}</p>
      </div>
      <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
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
    <div className="space-y-7">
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
      <p className="text-xs leading-relaxed text-muted">
        {funil.foraDoFunil === 0
          ? 'Nenhum cadastro em rascunho. Rascunho é o que a empresa começou e ainda não enviou, e não entra no funil.'
          : null}
        {funil.foraDoFunil > 0 ? (
          <>
            <Link
              href={`${fila}?recorte=rascunhos`}
              className="font-medium text-ink-soft underline-offset-4 hover:text-ink hover:underline"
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
    <dl className="flex flex-wrap items-baseline gap-x-6 gap-y-2 text-sm">
      <div className="flex items-baseline gap-2">
        <dt className="text-muted">Em aberto</dt>
        <dd className="font-display text-xl tabular-nums text-navy">{funil.emAberto}</dd>
      </div>
      <div className="flex items-baseline gap-2">
        <dt className="text-muted">Sem responsável</dt>
        <dd
          className={cn(
            'tabular-nums',
            semDono > 0 ? 'font-medium text-ink' : 'text-ink-soft',
          )}
        >
          {semDono}
        </dd>
      </div>
      <div className="flex items-baseline gap-2">
        <dt className="text-muted">Previsão vencida</dt>
        <dd
          className={cn(
            'tabular-nums',
            vencidas > 0 ? 'font-medium text-warning' : 'text-ink-soft',
          )}
        >
          {vencidas}
        </dd>
      </div>
      <div className="flex items-baseline gap-2">
        <dt className="text-muted">Referência</dt>
        <dd className="tabular-nums text-ink-soft">{dataBR(funil.hoje)}</dd>
      </div>
    </dl>
  );
}
