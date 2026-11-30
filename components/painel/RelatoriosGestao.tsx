import * as React from 'react';
import Link from 'next/link';
import { BarChart3, Download } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Aviso } from '@/components/ui/Aviso';
import { dataBR } from '@/lib/dominio/formato';
import {
  CHAVES_RELATORIO,
  RELATORIOS,
  ROTA_RELATORIOS_GESTAO,
  type ChaveRelatorio,
} from '@/lib/relatorios/catalogo';
import {
  TETO_LINHAS,
  semRecorte,
  urlDeGestao,
  type FiltroGestao,
  type OpcaoCliente,
  type OpcaoResponsavel,
  type RelatorioMontado,
} from '@/lib/relatorios/gestao';
import type { Celula } from '@/lib/financeiro/interno/planilha';
import {
  FORMATOS,
  ROTULO_FORMATO,
  urlDeExportacaoDeGestao,
} from '@/lib/relatorios/exportacao';

export type RelatoriosGestaoProps = {
  relatorio: RelatorioMontado;
  filtro: FiltroGestao;
  clientes: readonly OpcaoCliente[];
  responsaveis: readonly OpcaoResponsavel[];
  /** Relatórios que o perfil não pode abrir, com a permissão que falta. */
  bloqueados: readonly { chave: ChaveRelatorio; falta: string }[];
  /**
   * O perfil tem `relatorio.exportar`. Falso esconde o controle inteiro, em
   * vez de mostrá-lo desabilitado: controle desabilitado anuncia uma porta que
   * não abre. A rota recusa de novo (tarefa 7.9).
   */
  podeExportar?: boolean;
  caminho?: string;
};

// ---------------------------------------------------------------------------
// Célula
// ---------------------------------------------------------------------------

/**
 * Texto de uma célula.
 *
 * O módulo entrega valor cru (centavos, `AAAA-MM-DD`, inteiro) e é aqui que ele
 * ganha forma de leitura — uma vez, não uma por relatório. Dinheiro em reais,
 * data no formato do Brasil, número com separador de milhar. Célula vazia vira
 * travessão: branco em tabela densa parece defeito de carregamento.
 */
function textoDaCelula(celula: Celula | undefined): string | null {
  if (!celula || celula.valor === null || celula.valor === '') return null;
  switch (celula.tipo) {
    case 'dinheiro':
      return (celula.valor / 100)
        .toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
        .replace(new RegExp(String.fromCharCode(160), 'g'), ' ');
    case 'numero':
      return celula.valor.toLocaleString('pt-BR');
    case 'data':
      // `AAAA-MM` não é dia e `dataBR` o recusaria; sai como mês/ano.
      return celula.valor.length === 7
        ? `${celula.valor.slice(5)}/${celula.valor.slice(0, 4)}`
        : dataBR(celula.valor);
    default:
      return celula.valor;
  }
}

function Celula({ celula, alinhamento }: { celula: Celula | undefined; alinhamento: string }) {
  const texto = textoDaCelula(celula);
  const numerico = celula?.tipo === 'dinheiro' || celula?.tipo === 'numero';
  if (texto === null) {
    return <span className="text-muted">—</span>;
  }
  return (
    <span
      className={cn(
        'min-w-0 break-words',
        numerico && 'tabular-nums',
        alinhamento === 'direita' && 'block text-right',
      )}
    >
      {texto}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Escolha do relatório
// ---------------------------------------------------------------------------

/**
 * Os oito relatórios como abas.
 *
 * Abas, e não um `<select>` de oito opções: a lista inteira visível é o índice
 * do que a gestão pode perguntar, e um seletor fechado esconderia sete
 * perguntas atrás de um clique. O recorte de período e cliente **viaja** com a
 * troca de aba — quem olhou a carteira de novembro e troca para inadimplência
 * quer novembro ali também. O status não viaja: ele é do vocabulário de cada
 * relatório, e `ATIVO` de cliente não quer dizer nada em fatura.
 *
 * O relatório que o perfil não pode abrir aparece desabilitado com o motivo,
 * em vez de desaparecer: quem não tem `financeiro.ler` precisa saber que o
 * relatório existe para pedir acesso.
 */
function AbasDeRelatorio({
  filtro,
  bloqueados,
  caminho,
}: {
  filtro: FiltroGestao;
  bloqueados: readonly { chave: ChaveRelatorio; falta: string }[];
  caminho: string;
}) {
  const bloqueio = new Map(bloqueados.map((b) => [b.chave, b.falta]));

  return (
    <nav aria-label="Relatórios de gestão" className="-mx-1">
      <ul className="flex flex-wrap items-center gap-1 px-1">
        {CHAVES_RELATORIO.map((chave) => {
          const definicao = RELATORIOS[chave];
          const atual = chave === filtro.relatorio;
          const falta = bloqueio.get(chave);
          const classe =
            'inline-flex h-9 items-center rounded-md px-3 text-[0.8125rem] font-medium transition-colors duration-150';

          if (falta) {
            return (
              <li key={chave}>
                <span
                  aria-disabled="true"
                  title={`Exige a permissão ${falta}`}
                  className={cn(classe, 'cursor-not-allowed text-muted/70')}
                >
                  {definicao.titulo}
                </span>
              </li>
            );
          }

          return (
            <li key={chave}>
              <Link
                href={urlDeGestao(
                  {
                    relatorio: chave,
                    de: filtro.de,
                    ate: filtro.ate,
                    cliente: filtro.cliente,
                    responsavel: filtro.responsavel,
                  },
                  caminho,
                )}
                aria-current={atual ? 'page' : undefined}
                className={cn(
                  classe,
                  atual
                    ? 'bg-surface-sunken text-ink'
                    : 'text-muted hover:bg-surface-sunken hover:text-ink',
                )}
              >
                {definicao.titulo}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Filtros
// ---------------------------------------------------------------------------

const CLASSE_CAMPO =
  'h-9 w-full rounded-md border border-line-strong bg-surface px-2.5 text-[0.8125rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15';

function Campo({
  id,
  rotulo,
  children,
}: {
  id: string;
  rotulo: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="block text-xs font-medium text-muted">
        {rotulo}
      </label>
      {children}
    </div>
  );
}

function Filtros({
  relatorio,
  filtro,
  clientes,
  responsaveis,
  caminho,
}: {
  relatorio: RelatorioMontado;
  filtro: FiltroGestao;
  clientes: readonly OpcaoCliente[];
  responsaveis: readonly OpcaoResponsavel[];
  caminho: string;
}) {
  const definicao = relatorio.definicao;
  const temStatus = definicao.statusDisponiveis.length > 0;

  return (
    <form
      method="get"
      action={caminho}
      className="rounded-lg border border-line bg-surface p-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-4"
    >
      {/* O relatório viaja escondido: o `GET` do formulário reescreve a query
          inteira, e sem isto aplicar um filtro devolveria sempre o padrão. */}
      <input type="hidden" name="relatorio" value={filtro.relatorio} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-5">
        <Campo id="filtro-de" rotulo="De">
          <input
            id="filtro-de"
            name="de"
            type="date"
            defaultValue={filtro.de ?? ''}
            className={CLASSE_CAMPO}
          />
        </Campo>
        <Campo id="filtro-ate" rotulo="Até">
          <input
            id="filtro-ate"
            name="ate"
            type="date"
            defaultValue={filtro.ate ?? ''}
            className={CLASSE_CAMPO}
          />
        </Campo>
        <Campo id="filtro-cliente" rotulo="Cliente">
          <select
            id="filtro-cliente"
            name="cliente"
            defaultValue={filtro.cliente ?? ''}
            className={CLASSE_CAMPO}
          >
            <option value="">Toda a carteira</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </select>
        </Campo>
        {temStatus ? (
          <Campo id="filtro-status" rotulo="Status">
            <select
              id="filtro-status"
              name="status"
              defaultValue={filtro.status ?? ''}
              className={CLASSE_CAMPO}
            >
              <option value="">Qualquer</option>
              {definicao.statusDisponiveis.map((o) => (
                <option key={o.valor} value={o.valor}>
                  {o.rotulo}
                </option>
              ))}
            </select>
          </Campo>
        ) : null}
        <Campo id="filtro-responsavel" rotulo="Responsável">
          <select
            id="filtro-responsavel"
            name="responsavel"
            defaultValue={filtro.responsavel ?? ''}
            className={CLASSE_CAMPO}
          >
            <option value="">Qualquer</option>
            {responsaveis.map((r) => (
              <option key={r.id} value={r.id}>
                {r.nome}
              </option>
            ))}
          </select>
        </Campo>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-muted">
        O período recorta {definicao.periodo}
        {temStatus ? `; o status, ${definicao.status}` : ''}; o responsável é {definicao.responsavel}
        .
      </p>

      <div className="mt-3 flex items-center justify-between gap-3">
        <button
          type="submit"
          className="inline-flex h-9 items-center rounded-md bg-coral-deep px-4 text-[0.8125rem] font-medium text-white transition-colors duration-150 hover:bg-[hsl(var(--coral-text))]"
        >
          Aplicar
        </button>
        {semRecorte(filtro) ? null : (
          <Link
            href={urlDeGestao({ relatorio: filtro.relatorio }, caminho)}
            className="text-[0.8125rem] font-medium text-coral-text underline-offset-4 hover:underline"
          >
            Limpar o recorte
          </Link>
        )}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Resumo
// ---------------------------------------------------------------------------

/**
 * Os números de cabeceira, como lista de definição e não como fileira de
 * cartões: eles são o mesmo recorte lido de três ou quatro ângulos, e dar a
 * cada um a sua caixa com sombra sugeriria quatro coisas independentes. A
 * contagem vem primeiro porque é ela que diz se o número de dinheiro ao lado
 * fala de duas linhas ou de duzentas.
 */
function Resumo({ relatorio }: { relatorio: RelatorioMontado }) {
  return (
    <dl className="grid gap-x-6 gap-y-4 border-y border-line py-4 sm:grid-cols-2 xl:grid-cols-4">
      {relatorio.resumo.map((item) => (
        <div key={item.rotulo} className="min-w-0">
          <dt className="text-xs font-medium uppercase tracking-wide text-muted">{item.rotulo}</dt>
          <dd className="mt-1 break-words font-display text-lg font-semibold tabular-nums text-navy">
            {item.valor}
          </dd>
          {item.detalhe ? (
            <dd className="mt-1 max-w-prose text-xs leading-relaxed text-muted">{item.detalhe}</dd>
          ) : null}
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------------------
// Tabela
// ---------------------------------------------------------------------------

function Vazio({
  relatorio,
  filtro,
  caminho,
}: {
  relatorio: RelatorioMontado;
  filtro: FiltroGestao;
  caminho: string;
}) {
  const sem = semRecorte(filtro);
  return (
    <div className="rounded-lg border border-dashed border-line-strong bg-surface-sunken px-6 py-12 text-center">
      <BarChart3 className="mx-auto h-6 w-6 text-muted" aria-hidden="true" />
      <p className="mt-3 font-medium text-ink">
        {sem
          ? `Nada a mostrar em ${relatorio.definicao.titulo.toLowerCase()} ainda`
          : 'Nenhuma linha neste recorte'}
      </p>
      <p className="mx-auto mt-1 max-w-prose text-sm leading-relaxed text-muted">
        {sem
          ? 'A tabela é leitura do que existe no banco: nada aqui significa que esse fato ainda não aconteceu, não que o relatório falhou.'
          : `Nenhuma linha tem ${relatorio.definicao.periodo} dentro do período, com esse cliente, esse status e esse responsável.`}
      </p>
      {sem ? null : (
        <Link
          href={urlDeGestao({ relatorio: filtro.relatorio }, caminho)}
          className="mt-4 inline-flex text-[0.8125rem] font-medium text-coral-text underline-offset-4 hover:underline"
        >
          Ver sem recorte
        </Link>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Exportação (tarefa 7.9)
// ---------------------------------------------------------------------------

/**
 * Baixar o relatório que está na tela, com o recorte que está na tela.
 *
 * Dois links de verdade (`<a download>`) para a rota, e nenhum JavaScript:
 * um `<button>` com `fetch` tiraria o "abrir em nova aba", o "salvar como" e o
 * menu de contexto que a pessoa já sabe usar. A diferença em relação ao
 * controle do financeiro é que aqui há **um** relatório por vez — o escolhido
 * na faixa de abas — então o cartão vira um par de botões ao lado do título,
 * e não uma lista de fontes.
 *
 * O texto embaixo diz as duas coisas que mudam a decisão de quem clica: que o
 * arquivo leva o recorte aplicado (ou que não há recorte) e que a saída fica
 * registrada na auditoria. Recorte vazio é dito como tal, em vez de entregar
 * um arquivo só de cabeçalho sem avisar.
 */
function Exportar({
  relatorio,
  filtro,
}: {
  relatorio: RelatorioMontado;
  filtro: FiltroGestao;
}) {
  const vazio = relatorio.linhas.length === 0;
  const recorte = semRecorte(filtro);

  return (
    // O bloco encosta à direita; o texto dentro dele continua alinhado à
    // esquerda. Três linhas com a margem esquerda irregular custam leitura, e
    // esta é a frase que diz à pessoa o que vai dentro do arquivo.
    <div className="shrink-0 sm:w-[16rem]">
      <div className="flex items-center gap-2 sm:justify-end">
        <Download className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
        {FORMATOS.map((formato) => (
          <a
            key={formato}
            href={urlDeExportacaoDeGestao(formato, filtro)}
            download
            aria-label={`Baixar ${relatorio.definicao.titulo.toLowerCase()} em ${ROTULO_FORMATO[formato]}`}
            className="inline-flex h-9 items-center rounded-md border border-line-strong bg-surface px-3 text-[0.8125rem] font-medium tabular-nums text-ink shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors duration-150 hover:border-ink/25 hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/25"
          >
            {ROTULO_FORMATO[formato]}
          </a>
        ))}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">
        {vazio
          ? 'O recorte não tem nenhuma linha: o arquivo sai só com o cabeçalho e as notas.'
          : recorte
            ? 'O arquivo sai com o relatório inteiro.'
            : 'O arquivo sai com o recorte aplicado abaixo.'}{' '}
        Toda exportação fica na auditoria, com quem baixou, o quê e com que recorte.
      </p>
    </div>
  );
}

/**
 * A central de relatórios da seção 6.10 (tarefa 7.8).
 *
 * Tabela em telas largas e lista de pares rótulo/valor no celular — a mesma
 * divisão da trilha de auditoria e da fila de chamados, e pelo mesmo motivo:
 * onze colunas em 390 px viram onze colunas ilegíveis, e rolagem horizontal na
 * página esconde a coluna que a pessoa foi procurar. O `overflow-x-auto` fica
 * no bloco da tabela, nunca na página.
 *
 * A ordem de cada relatório é fixa e declarada pelo módulo (a mais recente, a
 * maior, a mais atrasada): coluna ordenável prometeria uma leitura que o teto
 * de linhas não sustenta — ordenar 2.000 linhas cortadas de 5.000 ordenaria o
 * recorte, não o fato.
 */
export function RelatoriosGestao({
  relatorio,
  filtro,
  clientes,
  responsaveis,
  bloqueados,
  podeExportar = false,
  caminho = ROTA_RELATORIOS_GESTAO,
}: RelatoriosGestaoProps) {
  const definicao = relatorio.definicao;

  return (
    <div className="space-y-4">
      <AbasDeRelatorio filtro={filtro} bloqueados={bloqueados} caminho={caminho} />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="min-w-0 space-y-1">
          <h2 className="font-display text-base font-semibold tracking-[-0.01em] text-navy">
            {definicao.titulo}
          </h2>
          <p className="max-w-prose text-sm leading-relaxed text-muted">{definicao.resposta}</p>
        </div>

        {podeExportar ? (
          <Exportar relatorio={relatorio} filtro={filtro} />
        ) : null}
      </div>

      <Filtros
        relatorio={relatorio}
        filtro={filtro}
        clientes={clientes}
        responsaveis={responsaveis}
        caminho={caminho}
      />

      {relatorio.truncado ? (
        <Aviso tom="alerta" titulo="A lista está cortada">
          O recorte tem mais de {TETO_LINHAS.toLocaleString('pt-BR')} linhas, e a tabela mostra as{' '}
          {TETO_LINHAS.toLocaleString('pt-BR')} primeiras. Os números do resumo somam só o que está
          na lista: estreite o período ou escolha um cliente para ter um total que fecha.
        </Aviso>
      ) : null}

      {relatorio.linhas.length === 0 ? (
        <Vazio relatorio={relatorio} filtro={filtro} caminho={caminho} />
      ) : (
        <>
          <Resumo relatorio={relatorio} />

          {/* Desktop. */}
          <div className="hidden overflow-x-auto xl:block">
            <table className="w-full min-w-[64rem] border-separate border-spacing-0 text-sm">
              <caption className="sr-only">
                {definicao.titulo}: {definicao.resposta} Dia de referência:{' '}
                {dataBR(relatorio.referencia)}.
              </caption>
              <thead>
                <tr>
                  {relatorio.colunas.map((coluna) => (
                    <th
                      key={coluna.rotulo}
                      scope="col"
                      className={cn(
                        'border-b border-line px-3 py-2 font-medium text-muted',
                        coluna.alinhamento === 'direita' ? 'text-right' : 'text-left',
                      )}
                    >
                      {coluna.rotulo}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {relatorio.linhas.map((linha, i) => (
                  <tr
                    key={i}
                    className="align-top transition-colors duration-150 hover:bg-surface-sunken"
                  >
                    {relatorio.colunas.map((coluna, j) => (
                      <td
                        key={coluna.rotulo}
                        className="max-w-[18rem] border-b border-line px-3 py-2.5 text-ink-soft"
                      >
                        <Celula celula={linha[j]} alinhamento={coluna.alinhamento} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Celular e tablet: cada linha vira pares rótulo/valor. A primeira
              coluna é o título do bloco — nos oito relatórios ela é o cliente,
              que é por onde a pessoa procura. */}
          <ul className="space-y-3 xl:hidden">
            {relatorio.linhas.map((linha, i) => (
              <li
                key={i}
                className="rounded-lg border border-line bg-surface p-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
              >
                <p className="break-words font-medium text-ink">
                  <Celula celula={linha[0]} alinhamento="esquerda" />
                </p>
                <dl className="mt-2 space-y-1.5 border-t border-line pt-2 text-[0.8125rem]">
                  {relatorio.colunas.slice(1).map((coluna, j) => (
                    <div
                      key={coluna.rotulo}
                      className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5"
                    >
                      <dt className="shrink-0 text-xs text-muted">{coluna.rotulo}</dt>
                      <dd className="min-w-0 text-right text-ink-soft">
                        <Celula celula={linha[j + 1]} alinhamento="esquerda" />
                      </dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>

          <p className="text-xs text-muted">
            {relatorio.linhas.length.toLocaleString('pt-BR')}{' '}
            {relatorio.linhas.length === 1 ? 'linha' : 'linhas'} · dia de referência{' '}
            {dataBR(relatorio.referencia)}
          </p>
        </>
      )}
    </div>
  );
}
