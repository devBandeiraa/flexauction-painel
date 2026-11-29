import Link from 'next/link';
import { ArrowRight, TriangleAlert } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { formatarReais } from '@/lib/dominio/dinheiro';
import { dataBR } from '@/lib/dominio/formato';
import type { LinhaEstadoCarteira, VisaoCarteira } from '@/lib/metricas/carteira';

/**
 * Visão executiva — carteira (seção 6.1; tarefa 7.1).
 *
 * Componente de **servidor**, como o resto dos relatórios do Painel: não há
 * nada a interagir aqui, e o dado é sensível o bastante para não atravessar a
 * fronteira sem motivo.
 *
 * ---------------------------------------------------------------------------
 * Por que não é uma grade de cartões de métrica
 * ---------------------------------------------------------------------------
 * Carteira é composição e movimento, e as duas perguntas da equipe são "como
 * ela está dividida" e "para onde ela andou". Cartão isolado por número
 * responde nenhuma das duas: ele mostra cinco contagens sem a relação entre
 * elas. Então a tela é uma faixa única com os quatro números que se leem de
 * relance, seguida de duas tabelas — composição por estado e os doze meses —
 * no mesmo vocabulário dos relatórios financeiros, que a equipe já lê.
 *
 * A barra de participação é medida no próprio número (`clientes / total`), e
 * não um gráfico decorativo: ela e a coluna de porcentagem dizem a mesma
 * coisa, uma para o olho e outra para o leitor de tela — que lê a célula, e
 * não a barra (`aria-hidden`).
 *
 * ---------------------------------------------------------------------------
 * Carteira vazia é um estado verdadeiro
 * ---------------------------------------------------------------------------
 * Enquanto nenhum interessado tiver sido promovido, todos os números valem
 * zero — e a tela diz isso com palavras e aponta a fila, em vez de desenhar
 * tabela de zeros. Nenhum valor desta tela é de exemplo.
 */

const CARTAO = 'rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]';
const CARTAO_TABELA = `min-w-0 overflow-hidden ${CARTAO}`;
const CABECALHO_CARTAO =
  'flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-3';
const TITULO_SECAO = 'text-sm font-medium text-navy';
const NOTA = 'mt-0.5 text-xs text-muted';
const TH = 'px-3 py-2 text-left font-medium text-muted';
const TH_NUM = 'px-3 py-2 text-right font-medium text-muted';
const TD = 'px-3 py-2.5 text-ink-soft';
const TD_NUM = 'whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-ink-soft';
const TD_NUM_FORTE = 'whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-navy';

/** Porcentagem com uma decimal. `null` vira travessão: base zero não é 0 %. */
function porcentagem(fracao: number | null): string {
  if (fracao === null) return '—';
  return `${(fracao * 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`;
}

/** AAAA-MM vira "nov. 2026", que é como a equipe fala de competência. */
function mesBR(competencia: string): string {
  const [ano, mes] = competencia.split('-');
  const nomes = [
    'jan.',
    'fev.',
    'mar.',
    'abr.',
    'mai.',
    'jun.',
    'jul.',
    'ago.',
    'set.',
    'out.',
    'nov.',
    'dez.',
  ];
  const indice = Number(mes) - 1;
  if (!ano || Number.isNaN(indice) || indice < 0 || indice > 11) return competencia;
  return `${nomes[indice]} ${ano}`;
}

function sinal(valor: number): string {
  if (valor > 0) return `+${valor}`;
  return String(valor);
}

export type DashboardCarteiraProps = {
  visao: VisaoCarteira;
};

export function DashboardCarteira({ visao }: DashboardCarteiraProps) {
  return (
    <div className="space-y-5">
      <Totais visao={visao} />

      {visao.clientes === 0 ? (
        <CarteiraVazia />
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[27rem_minmax(0,1fr)]">
          <Composicao visao={visao} />
          <Evolucao visao={visao} />
        </div>
      )}

      <p className="flex items-start gap-2 text-xs text-muted">
        <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          Os números são contagem do que a plataforma registrou, lidos no momento em que esta
          página abriu. Não há meta, projeção nem valor de exemplo nesta tela. O dia de referência
          é {dataBR(visao.referencia)}.
        </span>
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Totais
// ---------------------------------------------------------------------------

/**
 * Faixa única dividida, e não quatro cartões: os quatro números são leituras
 * da mesma carteira, e separá-los em caixas sugeriria quatro assuntos. Mesma
 * decisão da faixa dos relatórios financeiros.
 */
function Totais({ visao }: { visao: VisaoCarteira }) {
  const ativos = visao.estados.find((e) => e.estado === 'ATIVO')?.clientes ?? 0;

  const itens: Array<{
    rotulo: string;
    valor: string;
    detalhe: string;
    destaque?: boolean;
    alarme?: boolean;
  }> = [
    {
      rotulo: 'Clientes ativos',
      valor: String(ativos),
      detalhe:
        visao.vivos === 0
          ? visao.clientes === 0
            ? 'Nenhum cliente na carteira'
            : `Nenhum cliente ativo; ${visao.clientes} na carteira, todos encerrados`
          : visao.vivos === ativos
            ? 'Toda a carteira viva está ativa'
            : `${visao.vivos} na carteira viva`,
      destaque: true,
    },
    {
      rotulo: 'Novos no mês',
      valor: String(visao.novosNoMes),
      detalhe: `${visao.novosNoPeriodo} em doze meses`,
    },
    {
      rotulo: 'Churn no mês',
      valor: porcentagem(visao.churnNoMes),
      detalhe:
        visao.churnNoMes === null
          ? 'Sem base de clientes no início do mês'
          : `${visao.saidasNoMes} ${visao.saidasNoMes === 1 ? 'saída' : 'saídas'} sobre a base do mês`,
      alarme: (visao.churnNoMes ?? 0) > 0,
    },
    visao.ticket.disponivel
      ? {
          rotulo: 'Ticket médio',
          valor:
            visao.ticket.valor.medioCentavos === null
              ? '—'
              : formatarReais(visao.ticket.valor.medioCentavos),
          detalhe:
            visao.ticket.valor.medioCentavos === null
              ? 'Nenhuma assinatura cobrando hoje'
              : `Média de ${visao.ticket.valor.assinaturas} ${
                  visao.ticket.valor.assinaturas === 1 ? 'assinatura' : 'assinaturas'
                } que cobram`,
        }
      : {
          rotulo: 'Ticket médio',
          valor: 'Sem acesso',
          detalhe: visao.ticket.motivo,
        },
  ];

  return (
    <div className={CARTAO}>
      <dl className="grid grid-cols-1 divide-y divide-line sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4">
        {itens.map((item, indice) => (
          <div
            key={item.rotulo}
            className={[
              'min-w-0 px-4 py-3.5',
              indice % 2 === 1 ? 'sm:border-l sm:border-line' : '',
              indice >= 2 ? 'sm:border-t sm:border-line lg:border-t-0' : '',
              indice > 0 ? 'lg:border-l lg:border-line' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <dt className="text-xs font-medium uppercase tracking-wide text-muted">
              {item.rotulo}
            </dt>
            <dd
              className={[
                'mt-1 break-words font-display tabular-nums tracking-[-0.02em]',
                item.destaque ? 'text-2xl font-semibold' : 'text-xl font-medium',
                item.alarme ? 'text-danger' : 'text-navy',
              ].join(' ')}
            >
              {item.valor}
            </dd>
            <p className={NOTA}>{item.detalhe}</p>
          </div>
        ))}
      </dl>
      <p className="border-t border-line px-4 py-2 text-xs text-muted">
        A carteira conta só empresa já promovida a cliente. Quem está na fila de análise comercial
        é interessado e aparece em{' '}
        <Link
          href="/admin/interessados"
          className="font-medium text-ink-soft underline decoration-line-strong decoration-1 underline-offset-2 transition-colors duration-150 hover:text-navy hover:decoration-coral"
        >
          Interessados
        </Link>
        .
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Composição por estado
// ---------------------------------------------------------------------------

function Composicao({ visao }: { visao: VisaoCarteira }) {
  return (
    <section className={CARTAO_TABELA} aria-labelledby="exec-composicao">
      <div className={CABECALHO_CARTAO}>
        <div className="min-w-0">
          <h2 id="exec-composicao" className={TITULO_SECAO}>
            Composição da carteira
          </h2>
          <p className={NOTA}>Os cinco estados, inclusive os que não têm ninguém hoje.</p>
        </div>
        <p className="shrink-0 text-xs tabular-nums text-muted">
          {visao.clientes} {visao.clientes === 1 ? 'cliente' : 'clientes'}
        </p>
      </div>

      <div className="min-w-0 overflow-x-auto">
        <table className="w-full min-w-[22rem] border-collapse text-sm">
          <caption className="sr-only">
            Clientes por estado, com a participação de cada estado na carteira.
          </caption>
          <thead className="border-b border-line bg-surface-sunken text-xs">
            <tr>
              <th scope="col" className={TH}>
                Estado
              </th>
              <th scope="col" className={TH_NUM}>
                Clientes
              </th>
              <th scope="col" className={TH_NUM}>
                Participação
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {visao.estados.map((linha) => (
              <LinhaDoEstado key={linha.estado} linha={linha} />
            ))}
          </tbody>
          <tfoot className="border-t border-line bg-surface-sunken">
            <tr>
              <th scope="row" className={`${TH} text-ink`}>
                Total
              </th>
              <td className={TD_NUM_FORTE}>{visao.clientes}</td>
              <td className={TD_NUM}>{visao.clientes === 0 ? '—' : '100,0%'}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function LinhaDoEstado({ linha }: { linha: LinhaEstadoCarteira }) {
  const vazia = linha.clientes === 0;

  return (
    <tr>
      <td className={TD}>
        <span className={vazia ? 'text-muted' : 'font-medium text-ink'}>
          {linha.rotuloExecutivo}
        </span>
        {linha.rotuloExecutivo === linha.rotulo ? null : (
          <span className="ml-1.5 text-xs text-muted">({linha.rotulo})</span>
        )}
      </td>
      <td className={vazia ? TD_NUM : TD_NUM_FORTE}>{linha.clientes}</td>
      <td className={TD_NUM}>
        <div className="flex items-center justify-end gap-2">
          <span
            className="h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-line"
            aria-hidden="true"
          >
            <span
              className="block h-full rounded-full bg-navy/70"
              style={{ width: `${Math.round(linha.participacao * 100)}%` }}
            />
          </span>
          <span className="w-12 text-right">
            {vazia ? '—' : porcentagem(linha.participacao)}
          </span>
        </div>
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Evolução mensal
// ---------------------------------------------------------------------------

function Evolucao({ visao }: { visao: VisaoCarteira }) {
  return (
    <section className={CARTAO_TABELA} aria-labelledby="exec-evolucao">
      <div className={CABECALHO_CARTAO}>
        <div className="min-w-0">
          <h2 id="exec-evolucao" className={TITULO_SECAO}>
            Evolução mensal
          </h2>
          <p className={NOTA}>
            Entrada é promoção a cliente; saída é encerramento registrado. O churn do mês é a saída
            sobre a base do primeiro dia dele.
          </p>
        </div>
        <p className="shrink-0 text-xs tabular-nums text-muted">
          {visao.novosNoPeriodo} entradas · {visao.saidasNoPeriodo} saídas
        </p>
      </div>

      <div className="min-w-0 overflow-x-auto">
        <table className="w-full min-w-[32rem] border-collapse text-sm">
          <caption className="sr-only">
            Entradas, saídas, saldo, base inicial e churn de cada um dos últimos doze meses.
          </caption>
          <thead className="border-b border-line bg-surface-sunken text-xs">
            <tr>
              <th scope="col" className={TH}>
                Mês
              </th>
              <th scope="col" className={TH_NUM}>
                Entradas
              </th>
              <th scope="col" className={TH_NUM}>
                Saídas
              </th>
              <th scope="col" className={TH_NUM}>
                Saldo
              </th>
              <th scope="col" className={TH_NUM}>
                Base inicial
              </th>
              <th scope="col" className={TH_NUM}>
                Churn
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {visao.evolucao.map((linha, indice) => {
              const ultimo = indice === visao.evolucao.length - 1;
              const semMovimento = linha.entradas === 0 && linha.saidas === 0;
              return (
                <tr key={linha.mes} className={ultimo ? 'bg-surface-sunken/60' : undefined}>
                  <th
                    scope="row"
                    className={`whitespace-nowrap px-3 py-2.5 text-left font-normal ${
                      ultimo ? 'font-medium text-navy' : 'text-ink-soft'
                    }`}
                  >
                    {mesBR(linha.mes)}
                    {ultimo ? <span className="ml-1.5 text-xs text-muted">mês atual</span> : null}
                  </th>
                  <td className={semMovimento ? TD_NUM : TD_NUM_FORTE}>{linha.entradas}</td>
                  <td
                    className={
                      linha.saidas > 0
                        ? 'whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-danger'
                        : TD_NUM
                    }
                  >
                    {linha.saidas}
                  </td>
                  <td className={TD_NUM}>{semMovimento ? '—' : sinal(linha.saldo)}</td>
                  <td className={TD_NUM}>{linha.baseInicial}</td>
                  <td className={TD_NUM}>{porcentagem(linha.churn)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Carteira vazia
// ---------------------------------------------------------------------------

function CarteiraVazia() {
  return (
    <Aviso tom="informacao" titulo="Nenhuma empresa foi promovida a cliente ainda">
      <p>
        Por isso todos os números acima valem zero: eles contam a carteira, e a carteira está
        vazia. Nada aqui é dado de exemplo. A composição por estado e a evolução mensal aparecem
        quando o primeiro interessado ganho for promovido na ficha dele.
      </p>
      <p className="mt-2">
        <Link
          href="/admin/interessados"
          className="group inline-flex items-center gap-1.5 font-medium text-navy underline decoration-line-strong decoration-1 underline-offset-2 transition-colors duration-150 hover:decoration-coral"
        >
          Ver a fila de interessados
          <ArrowRight
            className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Link>
      </p>
    </Aviso>
  );
}
