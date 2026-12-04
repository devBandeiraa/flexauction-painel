import Link from 'next/link';
import { Search, TrendingUp, TriangleAlert } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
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
import { cn } from '@/lib/utils';
import {
  CARTAO,
  CARTAO_CABECALHO,
  CARTAO_LATERAL,
  CARTAO_LATERAL_TITULO,
  CARTAO_META,
  CARTAO_SUBTITULO,
  CARTAO_TABELA,
  CARTAO_TITULO,
  CARTAO_VAZIO,
  CONTROLE,
  LINK,
  NOTA,
  PROGRESSO,
  PROGRESSO_BARRA,
  ROTULO,
  SECAO_APOIO,
  SECAO_CABECALHO,
  SECAO_TITULO,
  TABELA,
  TD,
  TD_NUM,
  TD_NUM_FORTE,
  TD_NUM_PERIGO,
  TEXTO_APOIO,
  TFOOT,
  TH,
  TH_NUM,
  THEAD,
  TIPO,
  TR,
  TR_PE,
  VAZIO,
  VAZIO_TITULO,
} from './estilo';
import { GradeDeIndicadores, Indicador } from './Indicador';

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
 * total que some as duas colunas**. Os cartões de totais no topo mostram só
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

/**
 * Link de recorte (mês, cliente, tipo): no peso do texto vizinho, magenta e
 * sublinhado só no hover, como o nome da empresa nas listas. O `after` leva o
 * alvo a 36 px sem mudar a altura da linha; o texto que trunca vai num `span`
 * dentro, para o `overflow` do truncamento não cortar o `after`.
 */
const LINK_RECORTE =
  'relative font-medium text-fx-text-1 underline-offset-2 transition-colors duration-150 hover:text-fx-brand-magenta hover:underline after:absolute after:inset-x-0 after:-inset-y-[11px]';
/** "Limpar recorte" ao lado do botão: o mesmo da barra de filtros das listas. */
const LIMPAR =
  'inline-flex h-[38px] shrink-0 items-center rounded-fx-md px-2.5 text-[13px] font-medium text-fx-text-2 underline-offset-2 transition-colors duration-150 hover:text-fx-text-1 hover:underline';
/** Linha de total no pé da tabela: rótulo 12/600, sem caixa alta. */
const TH_PE = 'px-4 text-left text-[12px] font-semibold leading-4 text-fx-text-2';
/** CNPJ e número de fatura embaixo do nome, dentro da mesma célula. */
const DETALHE_MONO = 'mt-0.5 block whitespace-nowrap font-mono text-[12px] leading-4 text-fx-text-2';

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
    <div className="flex flex-col gap-5">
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
        // Coluna lateral de 340 px, como a ficha do cliente e a lateral de
        // contas a receber no canvas — mas só a partir de 1440: a 1280 ela
        // deixava 614 px para tabelas de seis colunas de valor, que rolavam.
        // Abaixo disso, os quadros laterais descem para depois das tabelas.
        <div className="grid grid-cols-1 items-start gap-5 min-[1440px]:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex min-w-0 flex-col gap-5">
            <PorPeriodo relatorio={relatorio} caminho={caminho} />
            <PorCliente relatorio={relatorio} caminho={caminho} />
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <PorTipoReceita relatorio={relatorio} caminho={caminho} />
            <PorSituacao relatorio={relatorio} caminho={caminho} />
          </div>
        </div>
      )}

      <PrevisaoDeRecebimento previsao={previsao} />

      <Inadimplencia relatorio={relatorio} />

      <p className={cn('flex items-start gap-2', NOTA)}>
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
 * Os quatro números em cartões de KPI, os mesmos quatro de contas a receber no
 * canvas (cobrado, recebido, em aberto, vencido): a tela de relatório e a de
 * contas leem o mesmo dinheiro, e o desenho igual diz isso. O vencido acende a
 * barra e o valor no tom de perigo quando há atraso.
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
      alarme: false,
    },
    {
      rotulo: 'Recebido',
      valor: totais.recebidoCentavos,
      detalhe: 'Pagamentos que abatem',
      alarme: false,
    },
    {
      rotulo: 'Em aberto',
      valor: totais.emAbertoCentavos,
      detalhe: 'Saldo a receber',
      alarme: false,
    },
    {
      rotulo: 'Vencido',
      valor: totais.vencidoCentavos,
      detalhe: 'Passou do vencimento',
      alarme: totais.vencidoCentavos > 0,
    },
  ];

  return (
    <div className="flex flex-col gap-2.5">
      <GradeDeIndicadores>
        {itens.map((item) => (
          <Indicador
            key={item.rotulo}
            rotulo={item.rotulo}
            valor={formatarReais(item.valor)}
            detalhe={item.detalhe}
            alerta={item.alarme}
          />
        ))}
      </GradeDeIndicadores>
      <p className={NOTA}>
        Período por{' '}
        <span className="font-medium text-fx-text-1">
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
    <section className={cn(CARTAO, 'p-5 sm:p-6')} aria-labelledby="rel-filtros">
      <div className={SECAO_CABECALHO}>
        <h2 id="rel-filtros" className={SECAO_TITULO}>
          Recorte
        </h2>
      </div>
      <p className={cn('mt-1.5 max-w-[72ch]', SECAO_APOIO)}>
        A faixa de período incide sobre a base escolhida. Trocar a base muda quais faturas entram e
        em que mês elas aparecem.
      </p>

      <form method="get" action={caminho} className="mt-4 space-y-4">
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <label className={ROTULO} htmlFor="rel-base">
              Base do período
            </label>
            <select
              id="rel-base"
              name="base"
              defaultValue={filtro.base}
              className={cn(CONTROLE, 'px-2.5')}
            >
              {BASES_PERIODO.map((base) => (
                <option key={base} value={base}>
                  {ROTULO_BASE_PERIODO[base]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className={ROTULO} htmlFor="rel-de">
              De (mês)
            </label>
            <input
              id="rel-de"
              name="de"
              type="month"
              defaultValue={filtro.de ?? ''}
              className={CONTROLE}
            />
          </div>

          <div className="space-y-1.5">
            <label className={ROTULO} htmlFor="rel-ate">
              Até (mês)
            </label>
            <input
              id="rel-ate"
              name="ate"
              type="month"
              defaultValue={filtro.ate ?? ''}
              className={CONTROLE}
            />
          </div>

          <div className="space-y-1.5">
            <label className={ROTULO} htmlFor="rel-cliente">
              Cliente
            </label>
            <select
              id="rel-cliente"
              name="cliente"
              defaultValue={filtro.cliente ?? ''}
              className={cn(CONTROLE, 'px-2.5')}
            >
              <option value="">Todos</option>
              {opcoes.clientes.map((cliente) => (
                <option key={cliente.id} value={cliente.id}>
                  {cliente.rotulo}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className={ROTULO} htmlFor="rel-tipo">
              Tipo de receita
            </label>
            <select
              id="rel-tipo"
              name="tipo"
              defaultValue={filtro.tipoReceita ?? ''}
              className={cn(CONTROLE, 'px-2.5')}
            >
              <option value="">Todos</option>
              {TIPOS_RECEITA.map((tipo) => (
                <option key={tipo} value={tipo}>
                  {ROTULO_TIPO_RECEITA[tipo]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className={ROTULO} htmlFor="rel-situacao">
              Status
            </label>
            <select
              id="rel-situacao"
              name="situacao"
              defaultValue={filtro.situacao ?? ''}
              className={cn(CONTROLE, 'px-2.5')}
            >
              <option value="">Todos</option>
              {SITUACOES_COBRANCA.map((situacao) => (
                <option key={situacao} value={situacao}>
                  {ROTULO_SITUACAO_COBRANCA[situacao]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <label className={ROTULO} htmlFor="rel-busca">
              Buscar
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute inset-y-0 left-3 my-auto h-4 w-4 text-fx-text-2"
                aria-hidden="true"
              />
              <input
                id="rel-busca"
                name="busca"
                type="search"
                defaultValue={filtro.busca}
                placeholder="Razão social, CNPJ ou número da fatura"
                className={cn(CONTROLE, 'pl-9')}
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Mesmo tom do "Aplicar filtros" das listas: botão neutro, porque o
              recorte não é a ação principal da tela. */}
          <button
            type="submit"
            className={cn(classesBotao({ variante: 'neutro', tamanho: 'md' }), 'shrink-0')}
          >
            Aplicar recorte
          </button>
          {semRecorte ? null : (
            <Link href={caminho} className={LIMPAR}>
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
    <section className={cn(CARTAO, VAZIO)}>
      <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-fx-pill bg-fx-bg text-fx-text-2">
        <TrendingUp className="h-5 w-5" aria-hidden="true" />
      </span>
      <h2 className={VAZIO_TITULO}>
        {nunca ? 'Ainda não há receita para relatar' : 'Nenhuma fatura neste recorte'}
      </h2>
      <p className="max-w-md">
        {nunca
          ? 'Nenhuma fatura foi apresentada a nenhum cliente até agora. Quando o primeiro contrato formalizado gerar cobrança, os números aparecem aqui.'
          : 'Há faturas na carteira, mas nenhuma atende ao recorte escolhido. Amplie o período, troque a base ou limpe o recorte.'}
      </p>
      {nunca ? null : (
        <Link href={caminho} className={cn(LINK, 'inline-flex min-h-9 items-center')}>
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
      <div className={CARTAO_CABECALHO}>
        <div className="min-w-0">
          <h2 id="rel-periodo" className={CARTAO_TITULO}>
            Por período
          </h2>
          <p className={CARTAO_SUBTITULO}>
            Mês de {rotuloBase.toLowerCase()}, do mais recente para o mais antigo.
          </p>
        </div>
        <span className={CARTAO_META}>
          {porPeriodo.length} {porPeriodo.length === 1 ? 'mês' : 'meses'}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className={cn(TABELA, 'min-w-[42rem] [&_td]:px-3 [&_th]:px-3')}>
          <caption className="sr-only">
            Receita por mês de {rotuloBase.toLowerCase()}, com cobrado, recebido, em aberto e
            vencido.
          </caption>
          <thead className={THEAD}>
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
          <tbody>
            {porPeriodo.map((linha) => (
              <tr key={linha.chave} className={TR}>
                <th scope="row" className={cn(TD, 'text-left font-normal')}>
                  <Link
                    href={urlDeRelatorio({ ...filtro, de: linha.chave, ate: linha.chave }, caminho)}
                    className={cn(LINK_RECORTE, 'font-semibold tabular-nums')}
                  >
                    {linha.rotulo}
                  </Link>
                </th>
                <td className={TD_NUM}>{linha.faturas}</td>
                <td className={TD_NUM_FORTE}>{formatarReais(linha.cobradoCentavos)}</td>
                <td className={TD_NUM}>{formatarReais(linha.recebidoCentavos)}</td>
                <td className={TD_NUM}>{formatarReais(linha.emAbertoCentavos)}</td>
                <td className={linha.vencidoCentavos > 0 ? TD_NUM_PERIGO : TD_NUM}>
                  {formatarReais(linha.vencidoCentavos)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className={TFOOT}>
            <tr className={TR_PE}>
              <th scope="row" className={TH_PE}>
                Total do recorte
              </th>
              <td className={cn(TD_NUM, 'font-semibold text-fx-text-1')}>
                {relatorio.totais.faturas}
              </td>
              <td className={TD_NUM_FORTE}>{formatarReais(relatorio.totais.cobradoCentavos)}</td>
              <td className={cn(TD_NUM, 'font-semibold text-fx-text-1')}>
                {formatarReais(relatorio.totais.recebidoCentavos)}
              </td>
              <td className={cn(TD_NUM, 'font-semibold text-fx-text-1')}>
                {formatarReais(relatorio.totais.emAbertoCentavos)}
              </td>
              <td className={cn(TD_NUM, 'font-semibold text-fx-text-1')}>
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
      <div className={CARTAO_CABECALHO}>
        <div className="min-w-0">
          <h2 id="rel-cliente" className={CARTAO_TITULO}>
            Por cliente
          </h2>
          <p className={CARTAO_SUBTITULO}>Do maior valor cobrado para o menor.</p>
        </div>
        <span className={CARTAO_META}>
          {porCliente.length} {porCliente.length === 1 ? 'cliente' : 'clientes'}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className={cn(TABELA, 'min-w-[40rem] [&_td]:px-3 [&_th]:px-3')}>
          <caption className="sr-only">
            Receita por cliente, com cobrado, recebido, em aberto e vencido.
          </caption>
          <thead className={THEAD}>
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
          <tbody>
            {porCliente.map((linha) => (
              <tr key={linha.chave} className={TR}>
                {/* A coluna do nome encolhe (`max-w-0` + porcentagem) em vez
                    de empurrar "Em aberto" para fora do cartão; o nome
                    inteiro fica no `title`. */}
                <th scope="row" className={cn(TD, 'w-[30%] max-w-0 py-3 text-left font-normal')}>
                  <Link
                    href={urlDeRelatorio({ ...filtro, cliente: linha.chave }, caminho)}
                    className={cn(LINK_RECORTE, 'block font-semibold')}
                    title={linha.rotulo}
                  >
                    <span className="block truncate">{linha.rotulo}</span>
                  </Link>
                  {linha.detalhe ? <span className={DETALHE_MONO}>{linha.detalhe}</span> : null}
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
 *
 * Desenho do cartão lateral "Receita por tipo" de contas a receber no canvas:
 * rótulo e valor na linha, barra de 6 px embaixo, borda em cima.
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
    <section className={CARTAO_LATERAL} aria-labelledby="rel-tipo">
      <div>
        <h2 id="rel-tipo" className={CARTAO_LATERAL_TITULO}>
          Por tipo de receita
        </h2>
        <p className={cn('mt-0.5', TIPO.legenda)}>A composição inteira das faturas do recorte.</p>
      </div>
      <ul>
        {porTipoReceita.map((linha) => (
          <li key={linha.tipo} className="border-t border-fx-border py-2.5">
            <div className="flex items-baseline justify-between gap-3 text-[13px] leading-[18px]">
              <Link
                href={urlDeRelatorio({ ...filtro, tipoReceita: linha.tipo }, caminho)}
                className={cn(LINK_RECORTE, 'min-w-0')}
              >
                <span className="block truncate">{linha.rotulo}</span>
              </Link>
              <span className="shrink-0 text-right font-semibold tabular-nums text-fx-text-1">
                {formatarReais(linha.totalCentavos)}
              </span>
            </div>
            <div className={cn(PROGRESSO, 'mt-1.5')}>
              <div
                className={PROGRESSO_BARRA}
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
    <section className={CARTAO_LATERAL} aria-labelledby="rel-situacao">
      <div>
        <h2 id="rel-situacao" className={CARTAO_LATERAL_TITULO}>
          Por status
        </h2>
        <p className={cn('mt-0.5', TIPO.legenda)}>
          A contagem não muda quando você escolhe um status: ela é o que cada escolha vai mostrar.
        </p>
      </div>
      <ul>
        {comFatura.map((linha) => (
          <li
            key={linha.situacao}
            className="flex items-center justify-between gap-3 border-t border-fx-border py-2.5"
          >
            {/* A etiqueta é o link: o `after` estende o alvo a 36 px em volta
                da pílula de 22. */}
            <Link
              href={urlDeRelatorio({ ...filtro, situacao: linha.situacao }, caminho)}
              className="relative inline-flex shrink-0 rounded-fx-pill transition-opacity duration-150 hover:opacity-80 after:absolute after:-inset-x-1 after:-inset-y-2"
            >
              <Etiqueta
                tom={TOM_SITUACAO_COBRANCA[linha.situacao]}
                descricao={EXPLICACAO_SITUACAO_COBRANCA[linha.situacao]}
              >
                {linha.rotulo}
              </Etiqueta>
            </Link>
            <span className="text-right text-[13px] font-semibold leading-[18px] tabular-nums text-fx-text-1">
              {formatarReais(linha.cobradoCentavos)}
              <span className={cn('block font-normal tabular-nums', TIPO.legenda)}>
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
      <div className={CARTAO_CABECALHO}>
        <div className="min-w-0">
          <h2 id="rel-previsao" className={CARTAO_TITULO}>
            Previsão de recebimento
          </h2>
          <p className={CARTAO_SUBTITULO}>
            Os próximos meses, por mês de vencimento. Independe da faixa de período escolhida
            acima: o horizonte é de {previsao.de.slice(5)}/{previsao.de.slice(0, 4)} a{' '}
            {previsao.ate.slice(5)}/{previsao.ate.slice(0, 4)}.
          </p>
        </div>
      </div>

      {previsao.projecaoForaDoRecorte ? (
        <div className="px-5 pt-4">
          <Aviso tom="informacao" titulo="A projeção está fora deste recorte">
            A assinatura projeta mensalidade, e o recorte pede outro tipo de receita. A coluna de
            projeção fica vazia de propósito: projetar um item que só é cobrado uma vez inventaria
            receita.
          </Aviso>
        </div>
      ) : null}

      {previsao.ciclosAtrasados > 0 ? (
        <div className="px-5 pt-4">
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
        <p className={cn(CARTAO_VAZIO, 'text-center')}>
          Nada a receber no horizonte: nenhuma fatura a vencer e nenhuma assinatura em estado que
          cobre.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className={cn(TABELA, 'min-w-[40rem]')}>
              <caption className="sr-only">
                Previsão por mês de vencimento, separando o já faturado a vencer da projeção das
                assinaturas.
              </caption>
              <thead className={THEAD}>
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
              <tbody>
                {previsao.linhas.map((linha) => (
                  <tr key={linha.competencia} className={TR}>
                    <th
                      scope="row"
                      className={cn(TD, 'text-left font-semibold tabular-nums')}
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
              <tfoot className={TFOOT}>
                <tr className={TR_PE}>
                  <th scope="row" className={TH_PE}>
                    Total do horizonte
                  </th>
                  <td className={TD_NUM} />
                  <td className={TD_NUM_FORTE}>
                    {formatarReais(previsao.totalFaturadoCentavos)}
                  </td>
                  <td className={TD_NUM} />
                  <td className={cn(TD_NUM, 'font-semibold text-fx-text-1')}>
                    {formatarReais(previsao.totalProjetadoCentavos)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="border-t border-fx-border px-5 py-3.5">
            <p className={cn('max-w-prose', NOTA)}>
              <span className="font-medium text-fx-text-1">Como a projeção é calculada:</span>{' '}
              {previsao.regra}
            </p>
            <p className={cn('mt-1.5', NOTA)}>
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
      <section className={cn(CARTAO, 'p-6 text-center')} aria-labelledby="rel-inad">
        <h2 id="rel-inad" className={CARTAO_TITULO}>
          Inadimplência
        </h2>
        <p className={cn('mx-auto mt-1 max-w-prose', TEXTO_APOIO)}>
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
      <div className={CARTAO_CABECALHO}>
        <div className="min-w-0">
          <h2 id="rel-inad" className={CARTAO_TITULO}>
            Inadimplência
          </h2>
          <p className={CARTAO_SUBTITULO}>
            Saldo em aberto de fatura que passou do vencimento, por idade do atraso.
          </p>
        </div>
        <span className="shrink-0 text-[12px] font-semibold leading-4 tabular-nums text-fx-danger-strong">
          {formatarReais(i.totalSaldoCentavos)} em {i.totalFaturas}{' '}
          {i.totalFaturas === 1 ? 'fatura' : 'faturas'}
        </span>
      </div>

      <div className="border-b border-fx-border px-5 py-4">
        <h3 className="text-[13px] font-semibold leading-[18px] text-fx-text-1">
          Por idade do atraso
        </h3>
        <ul className="mt-2.5 grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
          {i.porFaixa.map((faixa) => (
            <li key={faixa.chave}>
              <div className="flex items-baseline justify-between gap-3 text-[13px] leading-[18px]">
                <span className="text-fx-text-2">{faixa.rotulo}</span>
                <span className="shrink-0 text-right font-medium tabular-nums text-fx-text-1">
                  {faixa.faturas === 0 ? '—' : formatarReais(faixa.saldoCentavos)}
                </span>
              </div>
              {/* Barra no tom de perigo, e não na marca: aqui ela mede atraso. */}
              <div className={cn(PROGRESSO, 'mt-1.5')}>
                <div
                  className="block h-full bg-fx-danger"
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
        <table className={cn(TABELA, 'min-w-[42rem]')}>
          <caption className="sr-only">
            Inadimplência por cliente, com saldo em aberto e o atraso mais antigo.
          </caption>
          <thead className={THEAD}>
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
          <tbody>
            {i.porCliente.map((linha) => (
              <tr key={linha.organizationId} className={TR}>
                <th scope="row" className={cn(TD, 'max-w-[20rem] py-3 text-left font-normal')}>
                  <span className="block truncate font-semibold text-fx-text-1" title={linha.cliente}>
                    {linha.cliente}
                  </span>
                  {linha.clienteCnpjFormatado ? (
                    <span className={DETALHE_MONO}>{linha.clienteCnpjFormatado}</span>
                  ) : null}
                </th>
                <td className={TD_NUM}>{linha.faturas}</td>
                <td className={TD_NUM_PERIGO}>{formatarReais(linha.saldoCentavos)}</td>
                <td className={cn(TD, 'py-3')}>
                  <span className="block whitespace-nowrap tabular-nums text-fx-text-1">
                    {linha.maiorAtrasoDias} {linha.maiorAtrasoDias === 1 ? 'dia' : 'dias'}
                  </span>
                  <span className={cn('mt-0.5 block', TIPO.legenda)}>
                    {linha.rotuloFaixaMaisVelha}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
