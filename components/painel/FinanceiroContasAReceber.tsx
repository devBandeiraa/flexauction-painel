import * as React from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Receipt,
  Search,
  TriangleAlert,
} from 'lucide-react';
import { Botao } from '@/components/ui/Botao';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { Aviso } from '@/components/ui/Aviso';
import { TOM_SITUACAO_COBRANCA } from '@/components/ui/tom-financeiro';
import { cn } from '@/lib/utils';
import { dataBR } from '@/lib/dominio/formato';
import { formatarReais } from '@/lib/dominio/dinheiro';
import { ROTULO_TIPO_RECEITA, TIPOS_RECEITA } from '@/lib/dominio/financeiro';
import {
  EXPLICACAO_SITUACAO_COBRANCA,
  RECORRENCIAS_COBRANCA,
  ROTULO_RECORRENCIA_COBRANCA,
  ROTULO_SITUACAO_COBRANCA,
  SITUACOES_COBRANCA,
  type SituacaoCobranca,
} from '@/lib/financeiro/interno/contas-tipos';
import {
  CHAVES_ORDENACAO_CONTAS,
  contasSemRecorte,
  rotuloDaOrdenacaoContas,
  urlDeContas,
  type AgrupamentoContas,
  type ChaveOrdenacaoContas,
  type FiltroContas,
  type LinhaContas,
  type OpcoesDeFiltro,
  type PaginaDeContas,
} from '@/lib/financeiro/interno/contas-a-receber';

export type ContasAReceberProps = {
  pagina: PaginaDeContas;
  filtro: FiltroContas;
  opcoes: OpcoesDeFiltro;
  caminho: string;
};

/**
 * A faixa de totais do recorte.
 *
 * Uma banda dividida, e não quatro cartões: os quatro números são leituras da
 * **mesma** soma, e separá-los em caixas iguais sugeriria quatro assuntos. A
 * divisória vertical no desktop e horizontal no celular é o que diz "mesma
 * conta, quatro ângulos".
 *
 * "No recorte" está escrito em cada rótulo de propósito: a página mostra 50
 * linhas e o total é de 213, e número grande que não diz de quem é vira o
 * número que alguém copia para um relatório errado.
 */
function Totais({ pagina }: { pagina: PaginaDeContas }) {
  const figuras = [
    {
      rotulo: 'Cobrado no recorte',
      valor: pagina.totais.cobradoCentavos,
      detalhe: `${pagina.totais.faturas} ${pagina.totais.faturas === 1 ? 'fatura' : 'faturas'}`,
      destaque: true,
    },
    {
      rotulo: 'Recebido',
      valor: pagina.totais.recebidoCentavos,
      detalhe: 'pagamentos que abatem',
      destaque: false,
    },
    {
      rotulo: 'Em aberto',
      valor: pagina.totais.emAbertoCentavos,
      detalhe: 'saldo a receber',
      destaque: false,
    },
    {
      rotulo: 'Vencido',
      valor: pagina.totais.vencidoCentavos,
      detalhe: 'saldo em atraso',
      destaque: false,
      alarme: pagina.totais.vencidoCentavos > 0,
    },
  ];

  return (
    <div className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <dl className="grid grid-cols-1 divide-y divide-line sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4">
        {figuras.map((figura, indice) => (
          <div
            key={figura.rotulo}
            className={cn(
              'px-4 py-3.5',
              // Divisória só onde há vizinho à esquerda, em cada grade. Borda
              // em todos daria uma linha pendurada na primeira coluna.
              indice % 2 === 1 && 'sm:border-l sm:border-line',
              'lg:border-l lg:border-line',
              indice === 0 && 'lg:border-l-0',
              indice % 2 === 1 && 'sm:border-t sm:border-line lg:border-t-0',
              indice >= 2 && 'sm:border-t sm:border-line lg:border-t-0',
            )}
          >
            <dt className="text-xs font-medium uppercase tracking-wide text-muted">
              {figura.rotulo}
            </dt>
            <dd
              className={cn(
                'mt-1 font-display tabular-nums tracking-[-0.02em]',
                figura.destaque ? 'text-2xl font-semibold' : 'text-xl font-medium',
                figura.alarme ? 'text-danger' : 'text-navy',
              )}
            >
              {formatarReais(figura.valor)}
            </dd>
            <p className="mt-0.5 text-xs text-muted">{figura.detalhe}</p>
          </div>
        ))}
      </dl>

      {/* O subtotal da página só aparece quando difere do total do recorte:
          em lista de uma página, repeti-lo seria o mesmo número duas vezes. */}
      {pagina.paginas > 1 ? (
        <p className="border-t border-line px-4 py-2 text-xs text-muted">
          Nesta página:{' '}
          <span className="font-medium tabular-nums text-ink-soft">
            {formatarReais(pagina.totaisDaPagina.cobradoCentavos)}
          </span>{' '}
          cobrados em {pagina.totaisDaPagina.faturas}{' '}
          {pagina.totaisDaPagina.faturas === 1 ? 'fatura' : 'faturas'}.
        </p>
      ) : null}
    </div>
  );
}

/**
 * A composição da receita por tipo.
 *
 * Barras proporcionais e não um gráfico: a pergunta é "quanto de cada tipo",
 * e a resposta é o valor escrito, com a barra só dando a proporção de relance.
 * Tipo sem receita no recorte não aparece (o serviço já o omite).
 */
function ReceitaPorTipo({ pagina }: { pagina: PaginaDeContas }) {
  if (pagina.porTipoReceita.length === 0) return null;
  const maior = Math.max(...pagina.porTipoReceita.map((r) => r.totalCentavos));

  return (
    <section className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <h2 className="text-[0.8125rem] font-medium text-ink">Receita por tipo, no recorte</h2>
      <p className="mt-0.5 text-xs text-muted">
        Soma dos itens das faturas listadas. Fecha com o cobrado acima.
      </p>
      <ul className="mt-3 space-y-2.5">
        {pagina.porTipoReceita.map((receita) => (
          <li key={receita.tipo}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="truncate text-[0.8125rem] text-ink-soft">{receita.rotulo}</span>
              <span className="shrink-0 text-[0.8125rem] font-medium tabular-nums text-ink">
                {formatarReais(receita.totalCentavos)}
              </span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-sunken">
              <div
                className="h-full rounded-full bg-coral/70"
                style={{
                  width: `${maior === 0 ? 0 : Math.max(2, Math.round((receita.totalCentavos / maior) * 100))}%`,
                }}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Uma quebra do recorte: a lista de grupos com o cobrado e o que falta entrar.
 *
 * Por competência e por cliente são a mesma leitura em dois eixos — a seção
 * 6.5 pede os dois no mesmo pé —, então são o mesmo componente, e cada grupo é
 * um link que estreita o recorte em vez de abrir outra tela.
 */
function Quebra({
  titulo,
  nota,
  grupos,
  href,
  rotuloEstreito = false,
}: {
  titulo: string;
  nota: string;
  grupos: AgrupamentoContas[];
  href: (grupo: AgrupamentoContas) => string;
  /** Rótulo que pode ser longo (razão social) encolhe; competência não. */
  rotuloEstreito?: boolean;
}) {
  // Um grupo só não é quebra: seria repetir o total que já está no topo.
  if (grupos.length <= 1) return null;

  return (
    <section className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <h2 className="text-[0.8125rem] font-medium text-ink">{titulo}</h2>
      <p className="mt-0.5 text-xs text-muted">{nota}</p>
      <ul className="mt-3 divide-y divide-line">
        {grupos.map((grupo) => (
          <li key={grupo.chave} className="flex items-baseline justify-between gap-3 py-2">
            <Link
              href={href(grupo)}
              title={rotuloEstreito ? grupo.rotulo : undefined}
              className={`text-[0.8125rem] font-medium tabular-nums text-ink underline-offset-4 hover:text-coral-text hover:underline ${
                rotuloEstreito ? 'min-w-0 truncate' : 'shrink-0'
              }`}
            >
              {grupo.rotulo}
            </Link>
            <span className="shrink-0 text-right text-[0.8125rem] tabular-nums text-ink-soft">
              {formatarReais(grupo.cobradoCentavos)}
              {grupo.emAbertoCentavos > 0 ? (
                <span className="block text-xs text-muted">
                  {formatarReais(grupo.emAbertoCentavos)} em aberto
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** O recorte por competência, com o que cada mês já recebeu. */
function PorCompetencia({ pagina, filtro, caminho }: ContasAReceberProps) {
  return (
    <Quebra
      titulo="Por competência"
      nota="O mês a que a receita pertence, independente do dia do vencimento."
      grupos={pagina.porCompetencia}
      href={(grupo) => urlDeContas({ ...filtro, competencia: grupo.chave, pagina: 1 }, caminho)}
    />
  );
}

/** O recorte por cliente: quanto cada empresa deve, e quanto ainda falta. */
function PorCliente({ pagina, filtro, caminho }: ContasAReceberProps) {
  return (
    <Quebra
      titulo="Por cliente"
      nota="O quanto cada empresa foi cobrada no recorte, e o que falta entrar."
      grupos={pagina.porCliente}
      rotuloEstreito
      href={(grupo) => urlDeContas({ ...filtro, cliente: grupo.chave, pagina: 1 }, caminho)}
    />
  );
}

/** Cabeçalho que ordena. Link, não botão: muda a URL, e a URL é o estado. */
function CabecalhoOrdenavel({
  chave,
  filtro,
  caminho,
  className,
}: {
  chave: ChaveOrdenacaoContas;
  filtro: FiltroContas;
  caminho: string;
  className?: string;
}) {
  const ativo = filtro.ordenarPor === chave;
  const proximaDirecao = ativo && filtro.direcao === 'asc' ? 'desc' : 'asc';
  const href = urlDeContas(
    { ...filtro, ordenarPor: chave, direcao: proximaDirecao, pagina: 1 },
    caminho,
  );
  const Seta = filtro.direcao === 'asc' ? ArrowUp : ArrowDown;

  return (
    <th
      scope="col"
      aria-sort={ativo ? (filtro.direcao === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn('px-3 py-2 text-left font-medium text-muted', className)}
    >
      <Link
        href={href}
        className={cn(
          'inline-flex items-center gap-1 rounded transition-colors duration-150',
          ativo ? 'text-ink' : 'text-muted hover:text-ink',
        )}
      >
        {rotuloDaOrdenacaoContas(chave)}
        {ativo ? (
          <Seta className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <span className="sr-only">, ordenar</span>
        )}
      </Link>
    </th>
  );
}

function SituacaoDaLinha({ linha }: { linha: LinhaContas }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Etiqueta
        tom={TOM_SITUACAO_COBRANCA[linha.situacao]}
        descricao={EXPLICACAO_SITUACAO_COBRANCA[linha.situacao]}
      >
        {ROTULO_SITUACAO_COBRANCA[linha.situacao]}
      </Etiqueta>
      {/* Atraso de fatura parcial não cabe na etiqueta — a situação dela é
          "parcial" — mas é o que decide se alguém liga hoje. Então vem ao
          lado, com o número de dias. */}
      {linha.atrasada && linha.situacao !== 'VENCIDO' ? (
        <span className="whitespace-nowrap text-xs font-medium text-danger">
          {linha.diasDeAtraso} {linha.diasDeAtraso === 1 ? 'dia' : 'dias'} de atraso
        </span>
      ) : null}
      {linha.situacao === 'VENCIDO' ? (
        <span className="whitespace-nowrap text-xs text-muted">
          {linha.diasDeAtraso} {linha.diasDeAtraso === 1 ? 'dia' : 'dias'}
        </span>
      ) : null}
    </span>
  );
}

function Valores({ linha }: { linha: LinhaContas }) {
  return (
    <span className="block whitespace-nowrap text-right">
      <span className="block font-medium tabular-nums text-ink">
        {formatarReais(linha.totalCentavos)}
      </span>
      {linha.recebidoCentavos > 0 && linha.saldoCentavos > 0 ? (
        <span className="block text-xs tabular-nums text-muted">
          {formatarReais(linha.recebidoCentavos)} recebidos
        </span>
      ) : null}
      {linha.divergente ? (
        <span
          className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-danger"
          title="A soma dos pagamentos não bate com o valor pago gravado na fatura. Confira na conciliação."
        >
          <TriangleAlert className="h-3 w-3" aria-hidden="true" />
          divergente
        </span>
      ) : null}
    </span>
  );
}

/**
 * Recorte por situação, cliente, competência, tipo e recorrência.
 *
 * `GET` e não ação de servidor, igual aos filtros da carteira: o estado do
 * filtro é a URL, e isso dá de graça recarregar sem perder o recorte, voltar no
 * histórico e mandar o link para alguém.
 */
export function FiltrosContas({ pagina, filtro, opcoes, caminho }: ContasAReceberProps) {
  const totalGeral = pagina.porSituacao.reduce((soma, s) => soma + s.faturas, 0);
  const abas = [
    { situacao: null as SituacaoCobranca | null, rotulo: 'Todas', total: totalGeral },
    ...SITUACOES_COBRANCA.map((situacao) => ({
      situacao,
      rotulo: ROTULO_SITUACAO_COBRANCA[situacao],
      total: pagina.porSituacao.find((s) => s.situacao === situacao)?.faturas ?? 0,
    })),
  ];

  const classeCampo =
    'h-10 w-full appearance-none rounded-md border border-line-strong bg-surface px-3 text-[0.9375rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15';

  return (
    <div className="space-y-4">
      <nav aria-label="Situação da cobrança" className="-mx-1 overflow-x-auto px-1 pb-1">
        <ul className="flex min-w-max items-center gap-1">
          {abas.map((aba) => {
            const atual = filtro.situacao === aba.situacao;
            const href = urlDeContas({ ...filtro, situacao: aba.situacao, pagina: 1 }, caminho);
            return (
              <li key={aba.situacao ?? 'todas'}>
                <Link
                  href={href}
                  aria-current={atual ? 'page' : undefined}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-[0.8125rem] font-medium transition-colors duration-150',
                    atual
                      ? 'border-ink/15 bg-surface text-ink'
                      : 'border-transparent text-muted hover:bg-surface hover:text-ink',
                  )}
                >
                  {aba.rotulo}
                  <span className={cn('tabular-nums', atual ? 'text-ink-soft' : 'text-muted')}>
                    {aba.total}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <form method="get" action={caminho} className="space-y-3">
        {/* A situação e a ordenação viajam escondidas: filtrar dentro de um
            recorte não deve jogar a pessoa de volta para "Todas". */}
        {filtro.situacao ? <input type="hidden" name="situacao" value={filtro.situacao} /> : null}
        <input type="hidden" name="ordenar" value={filtro.ordenarPor} />
        <input type="hidden" name="direcao" value={filtro.direcao} />
        {/* O tamanho da página viaja junto: quem escolheu 200 por página e
            aplica um filtro continua com 200, e não volta calado para 50. */}
        <input type="hidden" name="porPagina" value={String(filtro.porPagina)} />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="contas-cliente" className="block text-xs font-medium text-muted">
              Cliente
            </label>
            <select
              id="contas-cliente"
              name="cliente"
              defaultValue={filtro.cliente ?? ''}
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
            <label htmlFor="contas-competencia" className="block text-xs font-medium text-muted">
              Competência
            </label>
            <select
              id="contas-competencia"
              name="competencia"
              defaultValue={filtro.competencia ?? ''}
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

          <div className="space-y-1">
            <label htmlFor="contas-tipo" className="block text-xs font-medium text-muted">
              Tipo de receita
            </label>
            <select
              id="contas-tipo"
              name="tipo"
              defaultValue={filtro.tipoReceita ?? ''}
              className={classeCampo}
            >
              <option value="">Todos os tipos</option>
              {TIPOS_RECEITA.map((tipo) => (
                <option key={tipo} value={tipo}>
                  {ROTULO_TIPO_RECEITA[tipo]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="contas-recorrencia" className="block text-xs font-medium text-muted">
              Cobrança
            </label>
            <select
              id="contas-recorrencia"
              name="recorrencia"
              defaultValue={filtro.recorrencia ?? ''}
              className={classeCampo}
            >
              <option value="">Recorrente e avulsa</option>
              {RECORRENCIAS_COBRANCA.map((r) => (
                <option key={r} value={r}>
                  {ROTULO_RECORRENCIA_COBRANCA[r]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 space-y-1 sm:max-w-sm">
            <label htmlFor="contas-busca" className="block text-xs font-medium text-muted">
              Buscar
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute inset-y-0 left-3 my-auto h-4 w-4 text-muted"
                aria-hidden="true"
              />
              <input
                id="contas-busca"
                name="busca"
                type="search"
                defaultValue={filtro.busca}
                maxLength={120}
                placeholder="Cliente, CNPJ ou número da fatura"
                className="h-10 w-full rounded-md border border-line-strong bg-surface pl-9 pr-3 text-[0.9375rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out placeholder:text-muted/90 hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15"
              />
            </div>
          </div>

          <Botao type="submit" tamanho="md">
            Aplicar filtros
          </Botao>

          {contasSemRecorte(filtro) ? null : (
            <Link
              href={caminho}
              className="inline-flex h-10 items-center rounded-md px-3 text-[0.8125rem] font-medium text-muted underline-offset-4 transition-colors hover:text-ink hover:underline"
            >
              Limpar recorte
            </Link>
          )}
        </div>
      </form>
    </div>
  );
}

/**
 * Lista vazia.
 *
 * Diz **qual** vazio é, porque a saída é diferente em cada um: nenhuma fatura
 * apresentada em lugar nenhum (o faturamento ainda não rodou, e a saída é
 * emitir uma avulsa) ou recorte sem resultado.
 */
function Vazio({
  filtro,
  caminho,
  carteiraInteiraVazia,
  podeEditar,
}: {
  filtro: FiltroContas;
  caminho: string;
  carteiraInteiraVazia: boolean;
  podeEditar: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-sunken text-muted">
        <Receipt className="h-5 w-5" aria-hidden="true" />
      </span>

      {carteiraInteiraVazia ? (
        <>
          <p className="text-[0.9375rem] font-medium text-ink">Nenhuma fatura foi emitida ainda</p>
          <p className="max-w-md text-sm leading-relaxed text-muted">
            A fatura recorrente nasce da assinatura, que nasce de um contrato ativo. Até o primeiro
            ciclo abrir, esta tela fica vazia — e esse vazio é verdadeiro, não um defeito.
            {podeEditar
              ? ' Para cobrar algo fora do ciclo, emita uma cobrança avulsa.'
              : ' Quem emite cobrança avulsa é o perfil financeiro.'}
          </p>
          {podeEditar ? (
            <Link
              href={`${caminho}/avulsa`}
              className="text-sm font-medium text-coral-text underline-offset-4 hover:underline"
            >
              Nova cobrança avulsa
            </Link>
          ) : null}
        </>
      ) : (
        <>
          <p className="text-[0.9375rem] font-medium text-ink">Nenhuma fatura neste recorte</p>
          <p className="max-w-md text-sm leading-relaxed text-muted">
            {filtro.busca
              ? 'Tente um termo mais curto, ou confira se o número da fatura foi digitado inteiro. Para ver tudo, use “Limpar recorte” acima.'
              : 'Há faturas emitidas, mas nenhuma atende a esta combinação de filtros. Volte para “Todas” na faixa acima.'}
          </p>
        </>
      )}
    </div>
  );
}

function Paginacao({ pagina, filtro, caminho }: ContasAReceberProps) {
  const anterior = pagina.pagina > 1;
  const proxima = pagina.pagina < pagina.paginas;
  const classe =
    'inline-flex h-9 items-center gap-1 rounded-md border border-line-strong bg-surface px-3 text-[0.8125rem] font-medium text-ink transition-colors duration-150 hover:border-ink/25 hover:bg-surface-sunken';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-3 py-3 sm:px-4">
      <p className="text-[0.8125rem] text-muted">
        {pagina.total === 0 ? (
          'Nenhuma fatura'
        ) : (
          <>
            <span className="font-medium tabular-nums text-ink-soft">
              {pagina.primeiro}–{pagina.ultimo}
            </span>{' '}
            de <span className="tabular-nums">{pagina.total}</span>
          </>
        )}
      </p>

      {pagina.paginas > 1 ? (
        <div className="flex items-center gap-2">
          <span className="text-[0.8125rem] tabular-nums text-muted">
            Página {pagina.pagina} de {pagina.paginas}
          </span>
          {anterior ? (
            <Link
              href={urlDeContas({ ...filtro, pagina: pagina.pagina - 1 }, caminho)}
              className={classe}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              Anterior
            </Link>
          ) : null}
          {proxima ? (
            <Link
              href={urlDeContas({ ...filtro, pagina: pagina.pagina + 1 }, caminho)}
              className={classe}
            >
              Próxima
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * As contas a receber.
 *
 * Tabela no desktop e cartões no celular, igual à carteira — não uma tabela que
 * rola na horizontal. O cartão mostra o que decide o que fazer com a linha
 * (cliente, situação, valor, vencimento) e deixa o resto para a tabela.
 */
export function ContasAReceber({
  pagina,
  filtro,
  opcoes,
  caminho,
  podeEditar,
}: ContasAReceberProps & { podeEditar: boolean }) {
  const props = { pagina, filtro, opcoes, caminho };

  return (
    <div className="space-y-5">
      {pagina.truncada ? (
        <Aviso tom="alerta" titulo="A lista foi cortada e os totais são parciais">
          Este recorte tem mais faturas do que a tela carrega de uma vez. Filtre por cliente ou por
          competência para que os totais voltem a fechar com o que existe.
        </Aviso>
      ) : null}

      <Totais pagina={pagina} />

      <FiltrosContas {...props} />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          {pagina.total === 0 ? (
            <Vazio
              filtro={filtro}
              caminho={caminho}
              carteiraInteiraVazia={pagina.carteiraInteiraVazia}
              podeEditar={podeEditar}
            />
          ) : (
            <>
              {/* `overflow-x-auto` aqui, e não no container externo, para o
                  recorte arredondado continuar no lugar: sete colunas pedem
                  ~60rem e o `overflow-hidden` do pai cortaria em silêncio. */}
              <div className="hidden overflow-x-auto lg:block">
                <table className="w-full min-w-[58rem] border-collapse text-[0.8125rem]">
                  <caption className="sr-only">
                    Contas a receber, {pagina.primeiro} a {pagina.ultimo} de {pagina.total},
                    ordenadas por {rotuloDaOrdenacaoContas(filtro.ordenarPor)}
                  </caption>
                  <thead className="border-b border-line bg-surface-sunken/60 text-xs uppercase tracking-wide">
                    <tr>
                      <CabecalhoOrdenavel chave="cliente" filtro={filtro} caminho={caminho} />
                      <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                        Fatura
                      </th>
                      <CabecalhoOrdenavel chave="competencia" filtro={filtro} caminho={caminho} />
                      <CabecalhoOrdenavel chave="vencimento" filtro={filtro} caminho={caminho} />
                      <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                        Situação
                      </th>
                      <CabecalhoOrdenavel
                        chave="valor"
                        filtro={filtro}
                        caminho={caminho}
                        className="text-right"
                      />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {pagina.linhas.map((linha) => (
                      <tr key={linha.faturaId} className="align-top hover:bg-surface-sunken/40">
                        <td className="max-w-[18rem] px-3 py-2.5">
                          <span className="block truncate font-medium text-ink" title={linha.cliente}>
                            {linha.cliente}
                          </span>
                          <span className="block truncate text-xs tabular-nums text-muted">
                            {linha.clienteCnpjFormatado ?? '—'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="block whitespace-nowrap font-mono text-xs text-ink-soft">
                            {linha.numero}
                          </span>
                          <span className="block text-xs text-muted">
                            {ROTULO_RECORRENCIA_COBRANCA[linha.recorrencia]} ·{' '}
                            {linha.rotuloStatus}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-soft">
                          {linha.competenciaFormatada}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-soft">
                          {dataBR(linha.vencimentoEm)}
                        </td>
                        <td className="px-3 py-2.5">
                          <SituacaoDaLinha linha={linha} />
                        </td>
                        <td className="px-3 py-2.5">
                          <Valores linha={linha} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Celular: cartões. */}
              <ul className="divide-y divide-line lg:hidden">
                {pagina.linhas.map((linha) => (
                  <li key={linha.faturaId} className="space-y-2 px-4 py-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{linha.cliente}</p>
                        <p className="truncate font-mono text-xs text-muted">{linha.numero}</p>
                      </div>
                      <p className="shrink-0 text-right font-medium tabular-nums text-ink">
                        {formatarReais(linha.totalCentavos)}
                      </p>
                    </div>
                    <SituacaoDaLinha linha={linha} />
                    <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                      <div className="flex gap-1">
                        <dt>Competência</dt>
                        <dd className="tabular-nums text-ink-soft">
                          {linha.competenciaFormatada}
                        </dd>
                      </div>
                      <div className="flex gap-1">
                        <dt>Vence</dt>
                        <dd className="tabular-nums text-ink-soft">
                          {dataBR(linha.vencimentoEm)}
                        </dd>
                      </div>
                      <div className="flex gap-1">
                        <dt>Cobrança</dt>
                        <dd className="text-ink-soft">
                          {ROTULO_RECORRENCIA_COBRANCA[linha.recorrencia]}
                        </dd>
                      </div>
                      {linha.recebidoCentavos > 0 && linha.saldoCentavos > 0 ? (
                        <div className="flex gap-1">
                          <dt>Recebido</dt>
                          <dd className="tabular-nums text-ink-soft">
                            {formatarReais(linha.recebidoCentavos)}
                          </dd>
                        </div>
                      ) : null}
                    </dl>
                  </li>
                ))}
              </ul>

              <Paginacao {...props} />
            </>
          )}
        </div>

        {pagina.total === 0 ? null : (
          <div className="space-y-5">
            <ReceitaPorTipo pagina={pagina} />
            <PorCliente {...props} />
            <PorCompetencia {...props} />
          </div>
        )}
      </div>
    </div>
  );
}
