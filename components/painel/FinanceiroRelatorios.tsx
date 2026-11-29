import Link from 'next/link';
import { Search, TrendingUp, TriangleAlert } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { TOM_SITUACAO_COBRANCA } from '@/components/ui/tom-financeiro';
import { formatarReais } from '@/lib/dominio/dinheiro';
import { dataBR } from '@/lib/dominio/formato';
import { ROTULO_TIPO_RECEITA, TIPOS_RECEITA } from '@/lib/dominio/financeiro';
import {
  EXPLICACAO_SITUACAO_COBRANCA,
  SITUACOES_COBRANCA,
  ROTULO_SITUACAO_COBRANCA,
} from '@/lib/financeiro/interno/contas-tipos';
import {
  BASES_PERIODO,
  EXPLICACAO_BASE_PERIODO,
  ROTULO_BASE_PERIODO,
} from '@/lib/financeiro/interno/relatorios-tipos';
import {
  relatorioSemRecorte,
  urlDeRelatorio,
  type LinhaAgregada,
  type Previsao,
  type RelatorioFinanceiro,
} from '@/lib/financeiro/interno/relatorios';

/**
 * Relatórios financeiros do Painel (tarefa 5.12, seção 6.5).
 *
 * Componente de **servidor**, como o resto do financeiro: o estado inteiro mora
 * na URL, os filtros são um `<form method="get">` e cada recorte é um link.
 * Nada aqui precisa de interatividade de cliente, e o dado é sensível o
 * bastante para não atravessar a fronteira sem motivo.
 *
 * ---------------------------------------------------------------------------
 * A decisão de desenho que organiza a tela: projeção nunca parece faturado
 * ---------------------------------------------------------------------------
 * A previsão é a única parte com número que não existe no banco, e por isso ela
 * é a única seção com coluna etiquetada, regra escrita em texto e **nenhum
 * total que some as duas colunas**. O cartão de totais no topo mostra só
 * realizado. Em nenhum lugar da tela um valor projetado entra na mesma soma de
 * um valor faturado — é a mesma regra do módulo, agora visível.
 *
 * ---------------------------------------------------------------------------
 * Tabela larga em tela estreita
 * ---------------------------------------------------------------------------
 * Toda tabela vive num `overflow-x-auto` **próprio**, e nunca no cartão que a
 * contém: é o que faz a tabela rolar dentro dela mesma em 320 px em vez de a
 * página inteira rolar na horizontal.
 */

const CARTAO =
  'rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]';
const CARTAO_TABELA = `min-w-0 overflow-hidden ${CARTAO}`;
const CABECALHO_CARTAO =
  'flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-3';
const TITULO_SECAO = 'text-sm font-medium text-navy';
const NOTA = 'mt-0.5 text-xs text-muted';
const TH = 'px-3 py-2 text-left font-medium text-muted';
const TH_NUM = 'px-3 py-2 text-right font-medium text-muted';
const TD_NUM = 'whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-ink-soft';
const TD_NUM_FORTE =
  'whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-navy';
const CLASSE_CAMPO =
  'h-10 w-full appearance-none rounded-md border border-line-strong bg-surface px-3 text-[0.9375rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15';
const ROTULO_CAMPO = 'block text-xs font-medium text-muted';

export type RelatoriosProps = {
  relatorio: RelatorioFinanceiro;
  previsao: Previsao;
  opcoes: {
    clientes: Array<{ id: string; rotulo: string }>;
    competencias: Array<{ valor: string; rotulo: string }>;
  };
  caminho: string;
};

export function Relatorios({ relatorio, previsao, opcoes, caminho }: RelatoriosProps) {
  const { filtro, totais } = relatorio;
  const vazio = totais.faturas === 0;

  return (
    <div className="space-y-5">
      {relatorio.truncada ? (
        <Aviso tom="alerta" titulo="O recorte é grande e a lista foi cortada">
          Os totais abaixo somam só as faturas que couberam. Estreite o período ou escolha um
          cliente para que os números voltem a ser do conjunto inteiro.
        </Aviso>
      ) : null}

      <Totais relatorio={relatorio} />

      <Filtros relatorio={relatorio} opcoes={opcoes} caminho={caminho} />

      {vazio ? (
        <Vazio relatorio={relatorio} caminho={caminho} />
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 space-y-5">
            <PorPeriodo relatorio={relatorio} caminho={caminho} />
            <PorCliente relatorio={relatorio} caminho={caminho} />
          </div>
          <div className="space-y-5">
            <PorTipoReceita relatorio={relatorio} caminho={caminho} />
            <PorSituacao relatorio={relatorio} caminho={caminho} />
          </div>
        </div>
      )}

      <PrevisaoDeRecebimento previsao={previsao} />

      <Inadimplencia relatorio={relatorio} />

      <p className="flex items-start gap-2 text-xs text-muted">
        <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          Os números vêm do que a plataforma registrou — fatura emitida e pagamento lançado. Não há
          telemetria de nenhum gateway de pagamento, porque nenhum está contratado. O dia de
          referência para vencimento e atraso é {dataBR(relatorio.hoje)}.
        </span>
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Totais
// ---------------------------------------------------------------------------

/**
 * Faixa única dividida, e não quatro cartões: os quatro números são leituras do
 * mesmo dinheiro, e separá-los em caixas sugeriria que são quatro assuntos.
 *
 * Só realizado. A previsão tem seção própria, e um valor projetado nesta faixa
 * seria lido como receita.
 */
function Totais({ relatorio }: { relatorio: RelatorioFinanceiro }) {
  const { totais } = relatorio;
  const itens = [
    {
      rotulo: 'Cobrado',
      valor: totais.cobradoCentavos,
      detalhe: `${totais.faturas} ${totais.faturas === 1 ? 'fatura' : 'faturas'}`,
      destaque: true,
      alarme: false,
    },
    {
      rotulo: 'Recebido',
      valor: totais.recebidoCentavos,
      detalhe: 'Pagamentos que abatem',
      destaque: false,
      alarme: false,
    },
    {
      rotulo: 'Em aberto',
      valor: totais.emAbertoCentavos,
      detalhe: 'Saldo a receber',
      destaque: false,
      alarme: false,
    },
    {
      rotulo: 'Vencido',
      valor: totais.vencidoCentavos,
      detalhe: 'Passou do vencimento',
      destaque: false,
      alarme: totais.vencidoCentavos > 0,
    },
  ];

  return (
    <div className={CARTAO}>
      <dl className="grid grid-cols-1 divide-y divide-line sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4">
        {itens.map((item, indice) => (
          <div
            key={item.rotulo}
            className={[
              'px-4 py-3.5',
              indice % 2 === 1 ? 'sm:border-l sm:border-line' : '',
              indice >= 2 ? 'sm:border-t sm:border-line lg:border-t-0' : '',
              indice > 0 ? 'lg:border-l lg:border-line' : '',
              indice === 2 ? 'lg:border-l lg:border-line' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <dt className="text-xs font-medium uppercase tracking-wide text-muted">
              {item.rotulo}
            </dt>
            <dd
              className={[
                'mt-1 font-display tabular-nums tracking-[-0.02em]',
                item.destaque ? 'text-2xl font-semibold' : 'text-xl font-medium',
                item.alarme ? 'text-danger' : 'text-navy',
              ].join(' ')}
            >
              {formatarReais(item.valor)}
            </dd>
            <p className={NOTA}>{item.detalhe}</p>
          </div>
        ))}
      </dl>
      <p className="border-t border-line px-4 py-2 text-xs text-muted">
        Período por{' '}
        <span className="font-medium text-ink-soft">
          {ROTULO_BASE_PERIODO[relatorio.base].toLowerCase()}
        </span>
        . {EXPLICACAO_BASE_PERIODO[relatorio.base]}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Filtros
// ---------------------------------------------------------------------------

function Filtros({
  relatorio,
  opcoes,
  caminho,
}: {
  relatorio: RelatorioFinanceiro;
  opcoes: RelatoriosProps['opcoes'];
  caminho: string;
}) {
  const { filtro } = relatorio;
  const semRecorte = relatorioSemRecorte(filtro);

  return (
    <section className={`${CARTAO} p-4`} aria-labelledby="rel-filtros">
      <h2 id="rel-filtros" className={TITULO_SECAO}>
        Recorte
      </h2>
      <p className={NOTA}>
        A faixa de período incide sobre a base escolhida. Trocar a base muda quais faturas entram e
        em que mês elas aparecem.
      </p>

      <form method="get" action={caminho} className="mt-3 space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label className={ROTULO_CAMPO} htmlFor="rel-base">
              Base do período
            </label>
            <select id="rel-base" name="base" defaultValue={filtro.base} className={CLASSE_CAMPO}>
              {BASES_PERIODO.map((base) => (
                <option key={base} value={base}>
                  {ROTULO_BASE_PERIODO[base]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className={ROTULO_CAMPO} htmlFor="rel-de">
              De (mês)
            </label>
            <input
              id="rel-de"
              name="de"
              type="month"
              defaultValue={filtro.de ?? ''}
              className={CLASSE_CAMPO}
            />
          </div>

          <div className="space-y-1">
            <label className={ROTULO_CAMPO} htmlFor="rel-ate">
              Até (mês)
            </label>
            <input
              id="rel-ate"
              name="ate"
              type="month"
              defaultValue={filtro.ate ?? ''}
              className={CLASSE_CAMPO}
            />
          </div>

          <div className="space-y-1">
            <label className={ROTULO_CAMPO} htmlFor="rel-cliente">
              Cliente
            </label>
            <select
              id="rel-cliente"
              name="cliente"
              defaultValue={filtro.cliente ?? ''}
              className={CLASSE_CAMPO}
            >
              <option value="">Todos</option>
              {opcoes.clientes.map((cliente) => (
                <option key={cliente.id} value={cliente.id}>
                  {cliente.rotulo}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className={ROTULO_CAMPO} htmlFor="rel-tipo">
              Tipo de receita
            </label>
            <select
              id="rel-tipo"
              name="tipo"
              defaultValue={filtro.tipoReceita ?? ''}
              className={CLASSE_CAMPO}
            >
              <option value="">Todos</option>
              {TIPOS_RECEITA.map((tipo) => (
                <option key={tipo} value={tipo}>
                  {ROTULO_TIPO_RECEITA[tipo]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className={ROTULO_CAMPO} htmlFor="rel-situacao">
              Status
            </label>
            <select
              id="rel-situacao"
              name="situacao"
              defaultValue={filtro.situacao ?? ''}
              className={CLASSE_CAMPO}
            >
              <option value="">Todos</option>
              {SITUACOES_COBRANCA.map((situacao) => (
                <option key={situacao} value={situacao}>
                  {ROTULO_SITUACAO_COBRANCA[situacao]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1 sm:col-span-2">
            <label className={ROTULO_CAMPO} htmlFor="rel-busca">
              Buscar
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute inset-y-0 left-3 my-auto h-4 w-4 text-muted"
                aria-hidden="true"
              />
              <input
                id="rel-busca"
                name="busca"
                type="search"
                defaultValue={filtro.busca}
                placeholder="Razão social, CNPJ ou número da fatura"
                className="h-10 w-full rounded-md border border-line-strong bg-surface pl-9 pr-3 text-[0.9375rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out placeholder:text-muted/90 hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            className="h-10 shrink-0 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors duration-150 hover:border-ink/25 hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/25"
          >
            Aplicar recorte
          </button>
          {semRecorte ? null : (
            <Link
              href={caminho}
              className="inline-flex h-10 shrink-0 items-center rounded-md px-3 text-sm font-medium text-ink-soft underline-offset-4 transition-colors duration-150 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/25"
            >
              Limpar recorte
            </Link>
          )}
        </div>
      </form>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Vazios
// ---------------------------------------------------------------------------

/**
 * Dois vazios diferentes, porque são duas afirmações diferentes: "nunca houve
 * fatura" e "não há fatura **neste recorte**". Dizer a primeira quando a
 * verdadeira é a segunda faz a tela mentir sobre o estado do negócio.
 */
function Vazio({ relatorio, caminho }: { relatorio: RelatorioFinanceiro; caminho: string }) {
  const nunca = relatorio.carteiraInteiraVazia;
  return (
    <section className={`${CARTAO} px-6 py-14 text-center`}>
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-surface-sunken text-muted">
        <TrendingUp className="h-5 w-5" aria-hidden="true" />
      </div>
      <h2 className="mt-3 text-[0.9375rem] font-medium text-ink">
        {nunca ? 'Ainda não há receita para relatar' : 'Nenhuma fatura neste recorte'}
      </h2>
      <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-muted">
        {nunca
          ? 'Nenhuma fatura foi apresentada a nenhum cliente até agora. Quando o primeiro contrato formalizado gerar cobrança, os números aparecem aqui.'
          : 'Há faturas na carteira, mas nenhuma atende ao recorte escolhido. Amplie o período, troque a base ou limpe o recorte.'}
      </p>
      {nunca ? null : (
        <Link
          href={caminho}
          className="mt-3 inline-block text-sm font-medium text-coral-text underline-offset-4 hover:underline"
        >
          Limpar recorte
        </Link>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Agregados
// ---------------------------------------------------------------------------

function PorPeriodo({
  relatorio,
  caminho,
}: {
  relatorio: RelatorioFinanceiro;
  caminho: string;
}) {
  const { porPeriodo, filtro, base } = relatorio;
  const rotuloBase = ROTULO_BASE_PERIODO[base];

  return (
    <section className={CARTAO_TABELA} aria-labelledby="rel-periodo">
      <div className={CABECALHO_CARTAO}>
        <div>
          <h2 id="rel-periodo" className={TITULO_SECAO}>
            Por período
          </h2>
          <p className={NOTA}>Mês de {rotuloBase.toLowerCase()}, do mais recente para o mais antigo.</p>
        </div>
        <span className="text-xs tabular-nums text-muted">
          {porPeriodo.length} {porPeriodo.length === 1 ? 'mês' : 'meses'}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[42rem] border-collapse text-[0.8125rem]">
          <caption className="sr-only">
            Receita por mês de {rotuloBase.toLowerCase()}, com cobrado, recebido, em aberto e
            vencido.
          </caption>
          <thead className="border-b border-line bg-surface-sunken text-xs">
            <tr>
              <th scope="col" className={TH}>
                {rotuloBase}
              </th>
              <th scope="col" className={TH_NUM}>
                Faturas
              </th>
              <th scope="col" className={TH_NUM}>
                Cobrado
              </th>
              <th scope="col" className={TH_NUM}>
                Recebido
              </th>
              <th scope="col" className={TH_NUM}>
                Em aberto
              </th>
              <th scope="col" className={TH_NUM}>
                Vencido
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {porPeriodo.map((linha) => (
              <tr key={linha.chave} className="align-top hover:bg-surface-sunken/40">
                <th scope="row" className="px-3 py-2.5 text-left font-normal">
                  <Link
                    href={urlDeRelatorio({ ...filtro, de: linha.chave, ate: linha.chave }, caminho)}
                    className="font-medium tabular-nums text-ink underline-offset-4 hover:text-coral-text hover:underline"
                  >
                    {linha.rotulo}
                  </Link>
                </th>
                <td className={TD_NUM}>{linha.faturas}</td>
                <td className={TD_NUM_FORTE}>{formatarReais(linha.cobradoCentavos)}</td>
                <td className={TD_NUM}>{formatarReais(linha.recebidoCentavos)}</td>
                <td className={TD_NUM}>{formatarReais(linha.emAbertoCentavos)}</td>
                <td
                  className={
                    linha.vencidoCentavos > 0
                      ? 'whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-danger'
                      : TD_NUM
                  }
                >
                  {formatarReais(linha.vencidoCentavos)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-line bg-surface-sunken/60">
            <tr>
              <th scope="row" className="px-3 py-2.5 text-left text-xs font-medium text-muted">
                Total do recorte
              </th>
              <td className={`${TD_NUM} font-medium`}>{relatorio.totais.faturas}</td>
              <td className={TD_NUM_FORTE}>{formatarReais(relatorio.totais.cobradoCentavos)}</td>
              <td className={`${TD_NUM} font-medium`}>
                {formatarReais(relatorio.totais.recebidoCentavos)}
              </td>
              <td className={`${TD_NUM} font-medium`}>
                {formatarReais(relatorio.totais.emAbertoCentavos)}
              </td>
              <td className={`${TD_NUM} font-medium`}>
                {formatarReais(relatorio.totais.vencidoCentavos)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function PorCliente({
  relatorio,
  caminho,
}: {
  relatorio: RelatorioFinanceiro;
  caminho: string;
}) {
  const { porCliente, filtro } = relatorio;

  return (
    <section className={CARTAO_TABELA} aria-labelledby="rel-cliente">
      <div className={CABECALHO_CARTAO}>
        <div>
          <h2 id="rel-cliente" className={TITULO_SECAO}>
            Por cliente
          </h2>
          <p className={NOTA}>Do maior valor cobrado para o menor.</p>
        </div>
        <span className="text-xs tabular-nums text-muted">
          {porCliente.length} {porCliente.length === 1 ? 'cliente' : 'clientes'}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[46rem] border-collapse text-[0.8125rem]">
          <caption className="sr-only">
            Receita por cliente, com cobrado, recebido, em aberto e vencido.
          </caption>
          <thead className="border-b border-line bg-surface-sunken text-xs">
            <tr>
              <th scope="col" className={TH}>
                Cliente
              </th>
              <th scope="col" className={TH_NUM}>
                Faturas
              </th>
              <th scope="col" className={TH_NUM}>
                Cobrado
              </th>
              <th scope="col" className={TH_NUM}>
                Recebido
              </th>
              <th scope="col" className={TH_NUM}>
                Em aberto
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {porCliente.map((linha) => (
              <tr key={linha.chave} className="align-top hover:bg-surface-sunken/40">
                <th scope="row" className="max-w-[20rem] px-3 py-2.5 text-left font-normal">
                  <Link
                    href={urlDeRelatorio({ ...filtro, cliente: linha.chave }, caminho)}
                    className="block truncate font-medium text-ink underline-offset-4 hover:text-coral-text hover:underline"
                    title={linha.rotulo}
                  >
                    {linha.rotulo}
                  </Link>
                  {linha.detalhe ? (
                    <span className="block whitespace-nowrap font-mono text-xs text-ink-soft">
                      {linha.detalhe}
                    </span>
                  ) : null}
                </th>
                <td className={TD_NUM}>{linha.faturas}</td>
                <td className={TD_NUM_FORTE}>{formatarReais(linha.cobradoCentavos)}</td>
                <td className={TD_NUM}>{formatarReais(linha.recebidoCentavos)}</td>
                <td className={TD_NUM}>{formatarReais(linha.emAbertoCentavos)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * A composição da receita. A barra é proporcional ao maior tipo do recorte, e
 * não ao total: com um tipo dominante, barras sobre o total ficariam todas
 * invisíveis e a comparação entre os menores se perderia.
 */
function PorTipoReceita({
  relatorio,
  caminho,
}: {
  relatorio: RelatorioFinanceiro;
  caminho: string;
}) {
  const { porTipoReceita, filtro } = relatorio;
  if (porTipoReceita.length === 0) return null;
  // Piso de 1: item de desconto é linha negativa de fatura, e um recorte só de
  // descontos daria divisor zero ou negativo. Achado da revisão.
  const maior = Math.max(...porTipoReceita.map((l) => l.totalCentavos), 1);

  return (
    <section className={`${CARTAO} p-4`} aria-labelledby="rel-tipo">
      <h2 id="rel-tipo" className={TITULO_SECAO}>
        Por tipo de receita
      </h2>
      <p className={NOTA}>A composição inteira das faturas do recorte.</p>
      <ul className="mt-3 divide-y divide-line">
        {porTipoReceita.map((linha) => (
          <li key={linha.tipo} className="py-2">
            <div className="flex items-baseline justify-between gap-3">
              <Link
                href={urlDeRelatorio({ ...filtro, tipoReceita: linha.tipo }, caminho)}
                className="min-w-0 truncate text-[0.8125rem] font-medium text-ink underline-offset-4 hover:text-coral-text hover:underline"
              >
                {linha.rotulo}
              </Link>
              <span className="shrink-0 text-right text-[0.8125rem] tabular-nums text-ink-soft">
                {formatarReais(linha.totalCentavos)}
              </span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-sunken">
              <div
                className="h-full rounded-full bg-coral/70"
                style={{ width: `${Math.max(2, Math.round((linha.totalCentavos / maior) * 100))}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PorSituacao({
  relatorio,
  caminho,
}: {
  relatorio: RelatorioFinanceiro;
  caminho: string;
}) {
  const { porSituacao, filtro } = relatorio;
  const comFatura = porSituacao.filter((l) => l.faturas > 0);
  if (comFatura.length === 0) return null;

  return (
    <section className={`${CARTAO} p-4`} aria-labelledby="rel-situacao">
      <h2 id="rel-situacao" className={TITULO_SECAO}>
        Por status
      </h2>
      <p className={NOTA}>
        A contagem não muda quando você escolhe um status: ela é o que cada escolha vai mostrar.
      </p>
      <ul className="mt-3 divide-y divide-line">
        {comFatura.map((linha) => (
          <li key={linha.situacao} className="flex items-baseline justify-between gap-3 py-2">
            <Link
              href={urlDeRelatorio({ ...filtro, situacao: linha.situacao }, caminho)}
              className="shrink-0 underline-offset-4 hover:underline"
            >
              <Etiqueta
                tom={TOM_SITUACAO_COBRANCA[linha.situacao]}
                descricao={EXPLICACAO_SITUACAO_COBRANCA[linha.situacao]}
              >
                {linha.rotulo}
              </Etiqueta>
            </Link>
            <span className="text-right text-[0.8125rem] tabular-nums text-ink-soft">
              {formatarReais(linha.cobradoCentavos)}
              <span className="block text-xs tabular-nums text-muted">
                {linha.faturas} {linha.faturas === 1 ? 'fatura' : 'faturas'}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Previsão de recebimento
// ---------------------------------------------------------------------------

/**
 * A seção com a regra mais delicada da tela.
 *
 * Duas colunas, lado a lado e **sem** uma terceira que as some: "A vencer" é
 * fatura que existe, "Projeção" é cálculo sobre o contrato. A etiqueta no
 * cabeçalho da coluna e a regra escrita abaixo da tabela existem para que
 * ninguém exporte esta tabela e leia a segunda coluna como receita.
 */
function PrevisaoDeRecebimento({ previsao }: { previsao: Previsao }) {
  return (
    <section className={CARTAO_TABELA} aria-labelledby="rel-previsao">
      <div className={CABECALHO_CARTAO}>
        <div>
          <h2 id="rel-previsao" className={TITULO_SECAO}>
            Previsão de recebimento
          </h2>
          <p className={NOTA}>
            Os próximos meses, por mês de vencimento. Independe da faixa de período escolhida
            acima: o horizonte é de {previsao.de.slice(5)}/{previsao.de.slice(0, 4)} a{' '}
            {previsao.ate.slice(5)}/{previsao.ate.slice(0, 4)}.
          </p>
        </div>
      </div>

      {previsao.projecaoForaDoRecorte ? (
        <div className="px-4 pt-4">
          <Aviso tom="informacao" titulo="A projeção está fora deste recorte">
            A assinatura projeta mensalidade, e o recorte pede outro tipo de receita. A coluna de
            projeção fica vazia de propósito: projetar um item que só é cobrado uma vez inventaria
            receita.
          </Aviso>
        </div>
      ) : null}

      {previsao.ciclosAtrasados > 0 ? (
        <div className="px-4 pt-4">
          <Aviso tom="alerta" titulo="Há ciclos de assinatura atrasados de faturamento">
            {previsao.ciclosAtrasados}{' '}
            {previsao.ciclosAtrasados === 1
              ? 'ciclo já venceu a competência e ainda não virou fatura'
              : 'ciclos já venceram a competência e ainda não viraram fatura'}
            . Eles ficam fora da tabela abaixo, que é dos próximos meses, e não entram em nenhum
            total daqui.
          </Aviso>
        </div>
      ) : null}

      {previsao.semPrevisao ? (
        <p className="px-4 py-6 text-center text-[0.8125rem] text-muted">
          Nada a receber no horizonte: nenhuma fatura a vencer e nenhuma assinatura em estado que
          cobre.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] border-collapse text-[0.8125rem]">
              <caption className="sr-only">
                Previsão por mês de vencimento, separando o já faturado a vencer da projeção das
                assinaturas.
              </caption>
              <thead className="border-b border-line bg-surface-sunken text-xs">
                <tr>
                  <th scope="col" className={TH}>
                    Mês
                  </th>
                  <th scope="col" className={TH_NUM}>
                    Faturas
                  </th>
                  <th scope="col" className={TH_NUM}>
                    A vencer
                  </th>
                  <th scope="col" className={TH_NUM}>
                    Ciclos
                  </th>
                  <th scope="col" className={TH_NUM}>
                    <span className="inline-flex items-center gap-1.5">
                      Projeção
                      <Etiqueta tom="informacao" descricao="Valor calculado; nada foi cobrado.">
                        estimativa
                      </Etiqueta>
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {previsao.linhas.map((linha) => (
                  <tr key={linha.competencia} className="align-top hover:bg-surface-sunken/40">
                    <th
                      scope="row"
                      className="px-3 py-2.5 text-left font-medium tabular-nums text-ink"
                    >
                      {linha.rotulo}
                    </th>
                    <td className={TD_NUM}>{linha.faturas === 0 ? '—' : linha.faturas}</td>
                    <td className={TD_NUM_FORTE}>
                      {linha.faturadoCentavos === 0 ? '—' : formatarReais(linha.faturadoCentavos)}
                    </td>
                    <td className={TD_NUM}>{linha.ciclos === 0 ? '—' : linha.ciclos}</td>
                    <td className={TD_NUM}>
                      {linha.ciclos === 0 ? '—' : formatarReais(linha.projetadoCentavos)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-line bg-surface-sunken/60">
                <tr>
                  <th scope="row" className="px-3 py-2.5 text-left text-xs font-medium text-muted">
                    Total do horizonte
                  </th>
                  <td className={TD_NUM} />
                  <td className={TD_NUM_FORTE}>
                    {formatarReais(previsao.totalFaturadoCentavos)}
                  </td>
                  <td className={TD_NUM} />
                  <td className={`${TD_NUM} font-medium`}>
                    {formatarReais(previsao.totalProjetadoCentavos)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="border-t border-line px-4 py-3">
            <p className="max-w-prose text-xs leading-relaxed text-muted">
              <span className="font-medium text-ink-soft">Como a projeção é calculada:</span>{' '}
              {previsao.regra}
            </p>
            <p className="mt-1.5 text-xs text-muted">
              {previsao.semAssinaturaQueProjeta
                ? 'Nenhuma assinatura em estado que cobre: a coluna de projeção está vazia porque não há contrato gerando ciclo, e não porque o valor seja zero.'
                : `${previsao.assinaturas} ${previsao.assinaturas === 1 ? 'assinatura' : 'assinaturas'} em estado que cobra entraram na projeção. As duas colunas não se somam: uma é fatura, a outra é estimativa.`}
            </p>
          </div>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Inadimplência
// ---------------------------------------------------------------------------

function Inadimplencia({ relatorio }: { relatorio: RelatorioFinanceiro }) {
  const { inadimplencia: i } = relatorio;

  if (i.semInadimplencia) {
    return (
      <section className={`${CARTAO} p-6 text-center`} aria-labelledby="rel-inad">
        <h2 id="rel-inad" className={TITULO_SECAO}>
          Inadimplência
        </h2>
        <p className="mx-auto mt-1 max-w-prose text-[0.8125rem] text-muted">
          {relatorio.carteiraInteiraVazia
            ? 'Não há fatura nenhuma na carteira, então não há atraso a relatar.'
            : 'Nenhuma fatura deste recorte passou do vencimento com saldo em aberto. Fatura que vence hoje não conta como atraso.'}
        </p>
      </section>
    );
  }

  const maior = Math.max(...i.porFaixa.map((l) => l.saldoCentavos), 1);

  return (
    <section className={CARTAO_TABELA} aria-labelledby="rel-inad">
      <div className={CABECALHO_CARTAO}>
        <div>
          <h2 id="rel-inad" className={TITULO_SECAO}>
            Inadimplência
          </h2>
          <p className={NOTA}>
            Saldo em aberto de fatura que passou do vencimento, por idade do atraso.
          </p>
        </div>
        <span className="text-xs font-medium tabular-nums text-danger">
          {formatarReais(i.totalSaldoCentavos)} em {i.totalFaturas}{' '}
          {i.totalFaturas === 1 ? 'fatura' : 'faturas'}
        </span>
      </div>

      <div className="border-b border-line px-4 py-3">
        <h3 className="text-[0.8125rem] font-medium text-ink">Por idade do atraso</h3>
        <ul className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
          {i.porFaixa.map((faixa) => (
            <li key={faixa.chave}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[0.8125rem] text-ink-soft">{faixa.rotulo}</span>
                <span className="shrink-0 text-right text-[0.8125rem] tabular-nums text-ink-soft">
                  {faixa.faturas === 0 ? '—' : formatarReais(faixa.saldoCentavos)}
                </span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-sunken">
                <div
                  className="h-full rounded-full bg-danger"
                  style={{
                    width:
                      faixa.saldoCentavos === 0
                        ? '0%'
                        : `${Math.max(2, Math.round((faixa.saldoCentavos / maior) * 100))}%`,
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[42rem] border-collapse text-[0.8125rem]">
          <caption className="sr-only">
            Inadimplência por cliente, com saldo em aberto e o atraso mais antigo.
          </caption>
          <thead className="border-b border-line bg-surface-sunken text-xs">
            <tr>
              <th scope="col" className={TH}>
                Cliente
              </th>
              <th scope="col" className={TH_NUM}>
                Faturas
              </th>
              <th scope="col" className={TH_NUM}>
                Saldo em aberto
              </th>
              <th scope="col" className={TH}>
                Atraso mais antigo
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {i.porCliente.map((linha) => (
              <tr key={linha.organizationId} className="align-top hover:bg-surface-sunken/40">
                <th scope="row" className="max-w-[20rem] px-3 py-2.5 text-left font-normal">
                  <span className="block truncate font-medium text-ink" title={linha.cliente}>
                    {linha.cliente}
                  </span>
                  {linha.clienteCnpjFormatado ? (
                    <span className="block whitespace-nowrap font-mono text-xs text-ink-soft">
                      {linha.clienteCnpjFormatado}
                    </span>
                  ) : null}
                </th>
                <td className={TD_NUM}>{linha.faturas}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-danger">
                  {formatarReais(linha.saldoCentavos)}
                </td>
                <td className="px-3 py-2.5">
                  <span className="block whitespace-nowrap tabular-nums text-ink-soft">
                    {linha.maiorAtrasoDias} {linha.maiorAtrasoDias === 1 ? 'dia' : 'dias'}
                  </span>
                  <span className="block text-xs text-muted">{linha.rotuloFaixaMaisVelha}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
