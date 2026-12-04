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
import { GradeDeIndicadores, Indicador } from './Indicador';
import {
  ABA,
  ABA_ATIVA,
  ABA_CONTAGEM,
  ABA_CONTAGEM_ATIVA,
  ABAS as FAIXA_DE_ABAS,
  CARTAO_LATERAL,
  CARTAO_LATERAL_TITULO,
  CARTAO_TABELA,
  CONTROLE,
  FILTROS,
  LINK,
  LINK_BOTAO_SM,
  LINK_PEQUENO,
  NOTA,
  PROGRESSO,
  PROGRESSO_BARRA,
  ROTULO,
  TABELA,
  TD,
  TD_SECUNDARIO,
  TH,
  THEAD,
  TIPO,
  TR,
  VAZIO,
  VAZIO_TITULO,
} from './estilo';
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
 * Os três cartões de quebra (tipo, cliente, competência) ficam ABAIXO da
 * tabela, numa faixa de duas colunas a partir de 768 px e três a partir de
 * 1280 — e não na coluna lateral de 340 px do canvas. A tabela tem seis
 * colunas e precisa de ~1000 px; com a lateral, a 1440 sobravam 774 e as
 * colunas Situação e Valor ficavam fora da vista. Desvio consciente do canvas,
 * relatado na entrega.
 */
const FAIXA_DE_QUEBRAS = 'grid min-w-0 grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3';

/**
 * Os totais do recorte.
 *
 * Quatro cartões de KPI, como no canvas e na visão executiva: rótulo em
 * overline, valor 26/700 e a barra de 3 px no gradiente. Só o vencido com saldo
 * passa ao tom de perigo — é o número que pede ação hoje.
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
    },
    {
      rotulo: 'Recebido',
      valor: pagina.totais.recebidoCentavos,
      detalhe: 'pagamentos que abatem',
    },
    {
      rotulo: 'Em aberto',
      valor: pagina.totais.emAbertoCentavos,
      detalhe: 'saldo a receber',
    },
    {
      rotulo: 'Vencido',
      valor: pagina.totais.vencidoCentavos,
      detalhe: 'saldo em atraso',
      alarme: pagina.totais.vencidoCentavos > 0,
    },
  ];

  return (
    <div className="flex flex-col gap-2">
      <GradeDeIndicadores>
        {figuras.map((figura) => (
          <Indicador
            key={figura.rotulo}
            rotulo={figura.rotulo}
            valor={formatarReais(figura.valor)}
            detalhe={figura.detalhe}
            alerta={figura.alarme}
          />
        ))}
      </GradeDeIndicadores>

      {/* O subtotal da página só aparece quando difere do total do recorte:
          em lista de uma página, repeti-lo seria o mesmo número duas vezes. */}
      {pagina.paginas > 1 ? (
        <p className={NOTA}>
          Nesta página:{' '}
          <span className="font-semibold tabular-nums text-fx-text-1">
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
    // Cartão lateral do canvas ("Receita por tipo, no recorte"): cada tipo numa
    // linha com borda em cima, valor à direita e a barra de 6 px embaixo.
    <section className={CARTAO_LATERAL}>
      <div>
        <h2 className={CARTAO_LATERAL_TITULO}>Receita por tipo, no recorte</h2>
        <p className={cn('mt-0.5', NOTA)}>
          Soma dos itens das faturas listadas. Fecha com o cobrado acima.
        </p>
      </div>
      <ul>
        {pagina.porTipoReceita.map((receita) => (
          <li key={receita.tipo} className="border-t border-fx-border py-2">
            <div className="flex items-baseline justify-between gap-3 text-[12px] leading-4">
              <span className="truncate text-fx-text-1">{receita.rotulo}</span>
              <span className="shrink-0 font-semibold tabular-nums text-fx-text-1">
                {formatarReais(receita.totalCentavos)}
              </span>
            </div>
            <div className={cn('mt-1.5', PROGRESSO)}>
              <div
                className={PROGRESSO_BARRA}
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
    <section className={CARTAO_LATERAL}>
      <div>
        <h2 className={CARTAO_LATERAL_TITULO}>{titulo}</h2>
        <p className={cn('mt-0.5', NOTA)}>{nota}</p>
      </div>
      <ul>
        {grupos.map((grupo) => (
          // A linha inteira é o alvo do link (o `after` dele cobre o `li`, que é
          // o `relative`): o rótulo sozinho tem 18 px. O `after` fica no `li` e
          // não no link porque o link trunca, e o `overflow` do truncamento
          // cortaria a área estendida.
          <li
            key={grupo.chave}
            className="relative flex items-baseline justify-between gap-3 border-t border-fx-border py-2.5"
          >
            <Link
              href={href(grupo)}
              title={rotuloEstreito ? grupo.rotulo : undefined}
              className={cn(
                LINK_PEQUENO,
                'text-[13px] leading-[18px] tabular-nums after:absolute after:inset-0',
                rotuloEstreito ? 'min-w-0 truncate' : 'shrink-0',
              )}
            >
              {grupo.rotulo}
            </Link>
            <span className="shrink-0 text-right text-[13px] font-semibold leading-[18px] tabular-nums text-fx-text-1">
              {formatarReais(grupo.cobradoCentavos)}
              {grupo.emAbertoCentavos > 0 ? (
                <span className="block text-[12px] font-normal leading-4 text-fx-text-2">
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
      // Sem recuo vertical: a altura vem do link, que tem os 36 px de alvo.
      className={cn(TH, 'py-0', className)}
    >
      <Link
        href={href}
        className={cn(
          'inline-flex min-h-9 items-center gap-1 rounded-fx-sm transition-colors duration-150',
          ativo ? 'text-fx-text-1' : 'hover:text-fx-text-1',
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
        <span className="whitespace-nowrap text-[12px] font-medium leading-4 text-fx-danger-strong">
          {linha.diasDeAtraso} {linha.diasDeAtraso === 1 ? 'dia' : 'dias'} de atraso
        </span>
      ) : null}
      {linha.situacao === 'VENCIDO' ? (
        <span className="whitespace-nowrap text-[12px] leading-4 text-fx-text-2">
          {linha.diasDeAtraso} {linha.diasDeAtraso === 1 ? 'dia' : 'dias'}
        </span>
      ) : null}
    </span>
  );
}

function Valores({ linha }: { linha: LinhaContas }) {
  return (
    <span className="block whitespace-nowrap text-right">
      <span className="block font-semibold tabular-nums text-fx-text-1">
        {formatarReais(linha.totalCentavos)}
      </span>
      {linha.recebidoCentavos > 0 && linha.saldoCentavos > 0 ? (
        <span className="mt-0.5 block text-[12px] leading-4 tabular-nums text-fx-text-2">
          {formatarReais(linha.recebidoCentavos)} recebidos
        </span>
      ) : null}
      {linha.divergente ? (
        <span
          className="mt-0.5 inline-flex items-center gap-1 text-[12px] font-medium leading-4 text-fx-danger-strong"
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

  // O `select` nativo, no desenho do controle de 38 px: a seta é a do sistema,
  // como nos filtros da fila de interessados.
  const classeCampo = cn(CONTROLE, 'px-2.5');

  return (
    <div>
      {/* Faixa rolável, como os estados da carteira: seis situações com
          contagem não cabem em 390 px. A linha de base fica na lista
          (`min-w-full`), para o traço da aba ativa assentar nela; o respiro em
          cima e embaixo é o do contorno de foco. */}
      <nav aria-label="Situação da cobrança" className="overflow-x-auto pb-1 pt-1.5 [scrollbar-width:thin]">
        <ul className={cn(FAIXA_DE_ABAS, 'w-max min-w-full flex-nowrap px-3')}>
          {abas.map((aba) => {
            const atual = filtro.situacao === aba.situacao;
            const href = urlDeContas({ ...filtro, situacao: aba.situacao, pagina: 1 }, caminho);
            return (
              <li key={aba.situacao ?? 'todas'}>
                <Link
                  href={href}
                  aria-current={atual ? 'page' : undefined}
                  className={cn(ABA, 'whitespace-nowrap', atual && ABA_ATIVA)}
                >
                  {aba.rotulo}
                  <span className={cn(ABA_CONTAGEM, atual && ABA_CONTAGEM_ATIVA)}>
                    {aba.total}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <form method="get" action={caminho} className={cn(FILTROS, 'space-y-3')}>
        {/* A situação e a ordenação viajam escondidas: filtrar dentro de um
            recorte não deve jogar a pessoa de volta para "Todas". */}
        {filtro.situacao ? <input type="hidden" name="situacao" value={filtro.situacao} /> : null}
        <input type="hidden" name="ordenar" value={filtro.ordenarPor} />
        <input type="hidden" name="direcao" value={filtro.direcao} />
        {/* O tamanho da página viaja junto: quem escolheu 200 por página e
            aplica um filtro continua com 200, e não volta calado para 50. */}
        <input type="hidden" name="porPagina" value={String(filtro.porPagina)} />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <label htmlFor="contas-cliente" className={ROTULO}>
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

          <div className="space-y-1.5">
            <label htmlFor="contas-competencia" className={ROTULO}>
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

          <div className="space-y-1.5">
            <label htmlFor="contas-tipo" className={ROTULO}>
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

          <div className="space-y-1.5">
            <label htmlFor="contas-recorrencia" className={ROTULO}>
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
          <div className="min-w-0 flex-1 space-y-1.5 sm:max-w-sm">
            <label htmlFor="contas-busca" className={ROTULO}>
              Buscar
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute inset-y-0 left-3 my-auto h-4 w-4 text-fx-text-2"
                aria-hidden="true"
              />
              <input
                id="contas-busca"
                name="busca"
                type="search"
                defaultValue={filtro.busca}
                maxLength={120}
                placeholder="Cliente, CNPJ ou número da fatura"
                className={cn(CONTROLE, 'pl-9')}
              />
            </div>
          </div>

          {/* Neutro, como o "Aplicar filtros" da fila de interessados: o
              primário da tela é "Nova cobrança avulsa", no cabeçalho. */}
          <Botao type="submit" tamanho="md" variante="neutro">
            Aplicar filtros
          </Botao>

          {contasSemRecorte(filtro) ? null : (
            <Link
              href={caminho}
              className="inline-flex h-[38px] items-center rounded-fx-md px-2.5 text-[13px] font-medium text-fx-text-2 underline-offset-2 transition-colors duration-150 hover:text-fx-text-1 hover:underline"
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
    <div className={VAZIO}>
      <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-fx-pill bg-fx-bg text-fx-text-2">
        <Receipt className="h-5 w-5" aria-hidden="true" />
      </span>

      {carteiraInteiraVazia ? (
        <>
          <p className={VAZIO_TITULO}>Nenhuma fatura foi emitida ainda</p>
          <p className="max-w-md">
            A fatura recorrente nasce da assinatura, que nasce de um contrato ativo. Até o primeiro
            ciclo abrir, esta tela fica vazia — e esse vazio é verdadeiro, não um defeito.
            {podeEditar
              ? ' Para cobrar algo fora do ciclo, emita uma cobrança avulsa.'
              : ' Quem emite cobrança avulsa é o perfil financeiro.'}
          </p>
          {podeEditar ? (
            <Link
              href={`${caminho}/avulsa`}
              className={cn(LINK, 'inline-flex min-h-9 items-center')}
            >
              Nova cobrança avulsa
            </Link>
          ) : null}
        </>
      ) : (
        <>
          <p className={VAZIO_TITULO}>Nenhuma fatura neste recorte</p>
          <p className="max-w-md">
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
  const classe = LINK_BOTAO_SM;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-fx-border px-4 py-3">
      <p className={TIPO.legenda}>
        {pagina.total === 0 ? (
          'Nenhuma fatura'
        ) : (
          <>
            <span className="font-semibold tabular-nums text-fx-text-1">
              {pagina.primeiro}–{pagina.ultimo}
            </span>{' '}
            de <span className="tabular-nums">{pagina.total}</span>
          </>
        )}
      </p>

      {pagina.paginas > 1 ? (
        <div className="flex items-center gap-2">
          <span className={cn(TIPO.legenda, 'tabular-nums')}>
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
    <div className="flex flex-col gap-5">
      {pagina.truncada ? (
        <Aviso tom="alerta" titulo="A lista foi cortada e os totais são parciais">
          Este recorte tem mais faturas do que a tela carrega de uma vez. Filtre por cliente ou por
          competência para que os totais voltem a fechar com o que existe.
        </Aviso>
      ) : null}

      <Totais pagina={pagina} />

      <div className="flex flex-col gap-5">
        {/* Um cartão só, como no canvas e na carteira de clientes: situação,
            filtros e a tabela são o mesmo recorte visto por partes. */}
        <div className={CARTAO_TABELA}>
          <FiltrosContas {...props} />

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
              {/* `relative` prende o `sr-only` do cabeçalho ordenável aqui
                  dentro, como na carteira de clientes. */}
              {/* Tabela a partir de 1280: a 1024 sobram 718 px, pouco para estas
                  colunas sem esmagar a primeira. Abaixo disso, a lista. */}
              <div className="relative hidden overflow-x-auto xl:block">
                <table className={cn(TABELA, 'min-w-[58rem]')}>
                  <caption className="sr-only">
                    Contas a receber, {pagina.primeiro} a {pagina.ultimo} de {pagina.total},
                    ordenadas por {rotuloDaOrdenacaoContas(filtro.ordenarPor)}
                  </caption>
                  <thead className={THEAD}>
                    <tr>
                      <CabecalhoOrdenavel chave="cliente" filtro={filtro} caminho={caminho} />
                      <th scope="col" className={TH}>
                        Fatura
                      </th>
                      <CabecalhoOrdenavel chave="competencia" filtro={filtro} caminho={caminho} />
                      <CabecalhoOrdenavel chave="vencimento" filtro={filtro} caminho={caminho} />
                      <th scope="col" className={TH}>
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
                  <tbody>
                    {pagina.linhas.map((linha) => (
                      <tr key={linha.faturaId} className={cn(TR, 'align-top')}>
                        <td className={cn(TD, 'w-[26%] max-w-0 py-3')}>
                          <span
                            className="block truncate font-semibold text-fx-text-1"
                            title={linha.cliente}
                          >
                            {linha.cliente}
                          </span>
                          <span className={cn(TD_SECUNDARIO, 'truncate tabular-nums')}>
                            {linha.clienteCnpjFormatado ?? '—'}
                          </span>
                        </td>
                        <td className={cn(TD, 'py-3')}>
                          <span className="block whitespace-nowrap font-mono text-[12px] leading-[18px] text-fx-text-1">
                            {linha.numero}
                          </span>
                          <span className={TD_SECUNDARIO}>
                            {ROTULO_RECORRENCIA_COBRANCA[linha.recorrencia]} ·{' '}
                            {linha.rotuloStatus}
                          </span>
                        </td>
                        <td className={cn(TD, 'whitespace-nowrap py-3 tabular-nums')}>
                          {linha.competenciaFormatada}
                        </td>
                        <td className={cn(TD, 'whitespace-nowrap py-3 tabular-nums text-fx-text-2')}>
                          {dataBR(linha.vencimentoEm)}
                        </td>
                        <td className={cn(TD, 'py-3')}>
                          <SituacaoDaLinha linha={linha} />
                        </td>
                        <td className={cn(TD, 'py-3')}>
                          <Valores linha={linha} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Celular: cartões. */}
              <ul className="divide-y divide-fx-border xl:hidden">
                {pagina.linhas.map((linha) => (
                  <li key={linha.faturaId} className="space-y-2 px-4 py-3.5 text-[14px] leading-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-fx-text-1">{linha.cliente}</p>
                        <p className="mt-0.5 truncate font-mono text-[12px] leading-4 text-fx-text-2">
                          {linha.numero}
                        </p>
                      </div>
                      <p className="shrink-0 text-right font-semibold tabular-nums text-fx-text-1">
                        {formatarReais(linha.totalCentavos)}
                      </p>
                    </div>
                    <SituacaoDaLinha linha={linha} />
                    <dl className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] leading-4 text-fx-text-2">
                      <div className="flex gap-1">
                        <dt>Competência</dt>
                        <dd className="tabular-nums text-fx-text-1">
                          {linha.competenciaFormatada}
                        </dd>
                      </div>
                      <div className="flex gap-1">
                        <dt>Vence</dt>
                        <dd className="tabular-nums text-fx-text-1">
                          {dataBR(linha.vencimentoEm)}
                        </dd>
                      </div>
                      <div className="flex gap-1">
                        <dt>Cobrança</dt>
                        <dd className="text-fx-text-1">
                          {ROTULO_RECORRENCIA_COBRANCA[linha.recorrencia]}
                        </dd>
                      </div>
                      {linha.recebidoCentavos > 0 && linha.saldoCentavos > 0 ? (
                        <div className="flex gap-1">
                          <dt>Recebido</dt>
                          <dd className="tabular-nums text-fx-text-1">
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
          <div className={FAIXA_DE_QUEBRAS}>
            <ReceitaPorTipo pagina={pagina} />
            <PorCliente {...props} />
            <PorCompetencia {...props} />
          </div>
        )}
      </div>
    </div>
  );
}
