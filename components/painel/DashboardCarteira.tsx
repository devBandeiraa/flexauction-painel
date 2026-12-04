import Link from 'next/link';
import { ArrowRight, TriangleAlert } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { formatarReais } from '@/lib/dominio/dinheiro';
import { dataBR } from '@/lib/dominio/formato';
import { mesBR, porcentagem } from './formato-executivo';
import {
  CARTAO_CABECALHO,
  CARTAO_META,
  CARTAO_SUBTITULO,
  CARTAO_TABELA,
  CARTAO_TITULO,
  LINK,
  TABELA,
  TD,
  TD_NUM,
  TD_NUM_FORTE,
  TD_NUM_PERIGO,
  TFOOT,
  TH,
  TH_NUM,
  THEAD,
  TIPO,
  TR,
  TR_PE,
} from './estilo';
import { GradeDeIndicadores, Indicador } from './Indicador';
import type { LinhaEstadoCarteira, VisaoCarteira } from '@/lib/metricas/carteira';

/**
 * Visão executiva — carteira (seção 6.1; tarefa 7.1).
 *
 * Componente de **servidor**, como o resto dos relatórios do Painel: não há
 * nada a interagir aqui, e o dado é sensível o bastante para não atravessar a
 * fronteira sem motivo.
 *
 * ---------------------------------------------------------------------------
 * Números de relance e duas tabelas
 * ---------------------------------------------------------------------------
 * Carteira é composição e movimento, e as duas perguntas da equipe são "como
 * ela está dividida" e "para onde ela andou". Os quatro números de relance
 * ficam em cartões de KPI (o desenho da identidade nova), e as duas respostas
 * ficam nas tabelas logo abaixo — composição por estado e os doze meses — no
 * mesmo vocabulário dos relatórios financeiros, que a equipe já lê.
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

      <p className={`flex items-start gap-2 ${TIPO.legenda}`}>
        <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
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
 * Os quatro números de relance da carteira, em cartões de KPI, com a nota que
 * diz o que a carteira conta logo abaixo deles.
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
    <div className="space-y-3">
      <GradeDeIndicadores>
        {itens.map((item) => (
          <Indicador
            key={item.rotulo}
            rotulo={item.rotulo}
            valor={item.valor}
            detalhe={item.detalhe}
            alerta={item.alarme}
          />
        ))}
      </GradeDeIndicadores>
      <p className={TIPO.legenda}>
        A carteira conta só empresa já promovida a cliente. Quem está na fila de análise comercial
        é interessado e aparece em{' '}
        <Link href="/admin/interessados" className={LINK}>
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
      <div className={CARTAO_CABECALHO}>
        <div className="min-w-0">
          <h2 id="exec-composicao" className={CARTAO_TITULO}>
            Composição da carteira
          </h2>
          <p className={CARTAO_SUBTITULO}>Os cinco estados, inclusive os que não têm ninguém hoje.</p>
        </div>
        <p className={CARTAO_META}>
          {visao.clientes} {visao.clientes === 1 ? 'cliente' : 'clientes'}
        </p>
      </div>

      <div className="min-w-0 overflow-x-auto">
        <table className={`${TABELA} min-w-[22rem]`}>
          <caption className="sr-only">
            Clientes por estado, com a participação de cada estado na carteira.
          </caption>
          <thead className={THEAD}>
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
          <tbody>
            {visao.estados.map((linha) => (
              <LinhaDoEstado key={linha.estado} linha={linha} />
            ))}
          </tbody>
          <tfoot className={TFOOT}>
            <tr className={TR_PE}>
              <th scope="row" className={`${TH} text-fx-text-1`}>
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
    <tr className={TR}>
      <td className={TD}>
        <span className={vazia ? 'text-fx-text-2' : 'font-medium text-fx-text-1'}>
          {linha.rotuloExecutivo}
        </span>
        {linha.rotuloExecutivo === linha.rotulo ? null : (
          <span className={`ml-1.5 ${TIPO.legenda}`}>({linha.rotulo})</span>
        )}
      </td>
      <td className={vazia ? TD_NUM : TD_NUM_FORTE}>{linha.clientes}</td>
      <td className={TD_NUM}>
        <div className="flex items-center justify-end gap-2">
          <span
            className="h-1.5 w-12 shrink-0 overflow-hidden rounded-fx-pill bg-fx-border"
            aria-hidden="true"
          >
            <span
              className="block h-full rounded-fx-pill bg-fx-brand-blue"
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
      <div className={CARTAO_CABECALHO}>
        <div className="min-w-0">
          <h2 id="exec-evolucao" className={CARTAO_TITULO}>
            Evolução mensal
          </h2>
          <p className={CARTAO_SUBTITULO}>
            Entrada é promoção a cliente; saída é encerramento registrado. O churn do mês é a saída
            sobre a base do primeiro dia dele.
          </p>
        </div>
        <p className={CARTAO_META}>
          {visao.novosNoPeriodo} entradas · {visao.saidasNoPeriodo} saídas
        </p>
      </div>

      <div className="min-w-0 overflow-x-auto">
        <table className={`${TABELA} min-w-[32rem]`}>
          <caption className="sr-only">
            Entradas, saídas, saldo, base inicial e churn de cada um dos últimos doze meses.
          </caption>
          <thead className={THEAD}>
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
          <tbody>
            {visao.evolucao.map((linha, indice) => {
              const ultimo = indice === visao.evolucao.length - 1;
              const semMovimento = linha.entradas === 0 && linha.saidas === 0;
              return (
                <tr key={linha.mes} className={ultimo ? `${TR} bg-fx-bg` : TR}>
                  <th
                    scope="row"
                    className={`px-4 text-left ${
                      ultimo ? 'font-semibold text-fx-text-1' : 'font-normal text-fx-text-1'
                    }`}
                  >
                    {/* O mês não quebra; "mês atual" desce para baixo dele quando
                        a coluna aperta (a 1280, ao lado da composição), em vez
                        de a tabela rolar dentro do cartão. */}
                    <span className="whitespace-nowrap">{mesBR(linha.mes)}</span>
                    {ultimo ? (
                      <>
                        {' '}
                        <span className={`whitespace-nowrap font-normal ${TIPO.legenda}`}>
                          mês atual
                        </span>
                      </>
                    ) : null}
                  </th>
                  <td className={semMovimento ? TD_NUM : TD_NUM_FORTE}>{linha.entradas}</td>
                  <td className={linha.saidas > 0 ? TD_NUM_PERIGO : TD_NUM}>{linha.saidas}</td>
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
          className={`group relative inline-flex items-center gap-1.5 ${LINK} after:absolute after:inset-x-0 after:-inset-y-2`}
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
