import * as React from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Inbox } from 'lucide-react';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { cn } from '@/lib/utils';
import { dataBR, dataHoraBR } from '@/lib/dominio/formato';
import { formatarCnpj } from '@/lib/dominio/documentos-br';
import { classificacaoRotulo, canalOrigemRotulo } from '@/lib/dominio/crm';
import { rotuloInterno, type StatusLead } from '@/lib/dominio/lead-status';
import {
  CHAVES_ORDENACAO,
  rotuloDaOrdenacao,
  urlDoFiltro,
  filtroEstaLimpo,
  type ChaveOrdenacao,
  type FiltroInteressados,
  type LinhaInteressado,
  type PaginaDeInteressados,
} from '@/lib/crm/interessados';

export type ListaInteressadosProps = {
  pagina: PaginaDeInteressados;
  filtro: FiltroInteressados;
  caminho: string;
};

/**
 * Tom da etiqueta por etapa do funil.
 *
 * Verde é só para ganho e vermelho só para perdido: pintar "em negociação" de
 * verde faria a fila parecer resolvida. "Aguardando a empresa" é o único
 * alerta, porque é o único estado em que alguém precisa ser cobrado.
 */
function tomDoStatus(status: StatusLead): TomEtiqueta {
  if (status === 'GANHO') return 'sucesso';
  if (status === 'PERDIDO') return 'erro';
  if (status === 'AGUARDANDO_DOCUMENTOS') return 'alerta';
  if (status === 'RASCUNHO' || status === 'ARQUIVADO') return 'neutro';
  return 'informacao';
}

/** Ponto de classificação: cor com o nome escrito ao lado, nunca cor sozinha. */
function Classificacao({ valor }: { valor: LinhaInteressado['classificacao'] }) {
  if (!valor) return <span className="text-muted">—</span>;
  const cor =
    valor === 'QUENTE' ? 'bg-danger' : valor === 'MORNO' ? 'bg-warning' : 'bg-info';
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[0.8125rem] text-ink-soft">
      <span className={cn('h-2 w-2 shrink-0 rounded-full', cor)} aria-hidden="true" />
      {classificacaoRotulo(valor)}
    </span>
  );
}

/** Cabeçalho que ordena. Link, não botão: muda a URL, e a URL é o estado. */
function CabecalhoOrdenavel({
  chave,
  filtro,
  caminho,
  className,
}: {
  chave: ChaveOrdenacao;
  filtro: FiltroInteressados;
  caminho: string;
  className?: string;
}) {
  const ativo = filtro.ordenarPor === chave;
  const proximaDirecao = ativo && filtro.direcao === 'asc' ? 'desc' : 'asc';
  const href = urlDoFiltro(
    { ...filtro, ordenarPor: chave, direcao: proximaDirecao, pagina: 1 },
    caminho,
  );
  const Seta = filtro.direcao === 'asc' ? ArrowUp : ArrowDown;

  return (
    <th
      scope="col"
      aria-sort={ativo ? (filtro.direcao === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn('px-3 py-2 text-left font-medium', className)}
    >
      <Link
        href={href}
        className={cn(
          'inline-flex items-center gap-1 rounded transition-colors duration-150',
          ativo ? 'text-ink' : 'text-muted hover:text-ink',
        )}
      >
        {rotuloDaOrdenacao(chave)}
        {ativo ? (
          <Seta className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <span className="sr-only">, ordenar</span>
        )}
      </Link>
    </th>
  );
}

/**
 * Endereço da ficha, levando o filtro atual.
 *
 * O filtro viaja junto para que o link "Interessados" da ficha devolva a pessoa
 * ao mesmo recorte, página e ordenação de onde ela saiu.
 */
function hrefDaFicha(linha: LinhaInteressado, filtro: FiltroInteressados, caminho: string): string {
  return urlDoFiltro(filtro, `${caminho}/${linha.id}`);
}

function Empresa({
  linha,
  filtro,
  caminho,
}: {
  linha: LinhaInteressado;
  filtro: FiltroInteressados;
  caminho: string;
}) {
  return (
    <div className="min-w-0">
      {/* O nome da empresa é o link, e não a linha inteira: linha clicável
          engole a seleção de texto do CNPJ, que é o que a equipe copia para
          colar em outro sistema. */}
      <Link
        href={hrefDaFicha(linha, filtro, caminho)}
        className="block truncate rounded font-medium text-ink underline-offset-4 transition-colors duration-150 hover:text-coral-text hover:underline"
        title={linha.razaoSocial}
      >
        {linha.razaoSocial}
      </Link>
      <p className="truncate text-xs text-muted">
        {/* CNPJ em numeral tabular: coluna de números que não se alinham é
            coluna que ninguém compara. */}
        <span className="tabular-nums">{formatarCnpj(linha.cnpj) || '—'}</span>
        {linha.nomeFantasia ? <span> · {linha.nomeFantasia}</span> : null}
      </p>
    </div>
  );
}

function Pendencias({ quantas }: { quantas: number }) {
  if (quantas === 0) return <span className="text-muted">—</span>;
  return (
    <Etiqueta tom="alerta" descricao="Pedidos de complementação em aberto com a empresa">
      {quantas} {quantas === 1 ? 'pendência' : 'pendências'}
    </Etiqueta>
  );
}

/** Estado vazio. Diz qual dos dois vazios é, porque a saída é diferente. */
function Vazio({ filtro, caminho }: { filtro: FiltroInteressados; caminho: string }) {
  const semFiltro = filtroEstaLimpo(filtro);
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-sunken text-muted">
        <Inbox className="h-5 w-5" aria-hidden="true" />
      </span>
      {semFiltro ? (
        <>
          <p className="text-[0.9375rem] font-medium text-ink">Nenhum interessado neste recorte</p>
          <p className="max-w-md text-sm leading-relaxed text-muted">
            Cadastros enviados pela landing page entram aqui automaticamente, sem ninguém precisar
            lançá-los.
          </p>
        </>
      ) : (
        <>
          <p className="text-[0.9375rem] font-medium text-ink">Nenhum resultado para este filtro</p>
          {/* Não afirma que o recorte tem interessados: este componente não
              sabe disso, e a frase anterior mentia quando o recorte estava
              vazio por conta própria. Diz só a saída, que é o que serve. */}
          <p className="max-w-md text-sm leading-relaxed text-muted">
            Tente um termo mais curto na busca ou tire um dos filtros.
          </p>
          <Link
            href={`${caminho}?recorte=${filtro.recorte}`}
            className="text-sm font-medium text-coral-text underline-offset-4 hover:underline"
          >
            Limpar filtros
          </Link>
        </>
      )}
    </div>
  );
}

function Paginacao({
  pagina,
  filtro,
  caminho,
}: {
  pagina: PaginaDeInteressados;
  filtro: FiltroInteressados;
  caminho: string;
}) {
  const anterior = pagina.pagina > 1;
  const proxima = pagina.pagina < pagina.paginas;
  const classe =
    'inline-flex h-9 items-center gap-1 rounded-md border border-line-strong bg-surface px-3 text-[0.8125rem] font-medium text-ink transition-colors duration-150 hover:border-ink/25 hover:bg-surface-sunken';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-3 py-3 sm:px-4">
      <p className="text-[0.8125rem] text-muted">
        {pagina.total === 0 ? (
          'Nenhum interessado'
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
          {/* Fim da lista não ganha botão morto: o controle só existe quando
              leva a algum lugar. */}
          {anterior ? (
            <Link href={urlDoFiltro({ ...filtro, pagina: pagina.pagina - 1 }, caminho)} className={classe}>
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              Anterior
            </Link>
          ) : null}
          {proxima ? (
            <Link href={urlDoFiltro({ ...filtro, pagina: pagina.pagina + 1 }, caminho)} className={classe}>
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
 * A fila de interessados.
 *
 * Tabela no desktop e cartões no celular — não uma tabela que rola na
 * horizontal. Nove colunas num aparelho de 390px viram nove colunas invisíveis:
 * o cartão mostra as quatro informações que decidem o que fazer com a linha
 * (empresa, etapa, responsável, pendência) e deixa o resto para a ficha.
 *
 * O nome da empresa abre a ficha (tarefa 3.3b) e leva o filtro atual na URL,
 * para o caminho de volta devolver a pessoa ao mesmo recorte. A linha inteira
 * continua não sendo clicável: linha clicável engole a seleção de texto do
 * CNPJ, que é justamente o que a equipe copia para outro sistema.
 */
export function ListaInteressados({ pagina, filtro, caminho }: ListaInteressadosProps) {
  if (pagina.total === 0) {
    return (
      <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <Vazio filtro={filtro} caminho={caminho} />
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      {/* Desktop. `overflow-x-auto` aqui, e não no container externo, para o
          recorte arredondado continuar no lugar: oito colunas pedem ~1.300 px e
          o `overflow-hidden` do pai cortava o excesso em silêncio, sem barra. */}
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full min-w-[68rem] border-collapse text-[0.8125rem]">
          <caption className="sr-only">
            Interessados, {pagina.primeiro} a {pagina.ultimo} de {pagina.total}, ordenados por{' '}
            {rotuloDaOrdenacao(filtro.ordenarPor)}
          </caption>
          <thead className="border-b border-line bg-surface-sunken/60 text-xs uppercase tracking-wide">
            <tr>
              <CabecalhoOrdenavel chave="empresa" filtro={filtro} caminho={caminho} />
              <CabecalhoOrdenavel chave="etapa" filtro={filtro} caminho={caminho} />
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Classificação
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Responsável
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Pendências
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Origem
              </th>
              <CabecalhoOrdenavel chave="previsao" filtro={filtro} caminho={caminho} />
              <CabecalhoOrdenavel chave="recentes" filtro={filtro} caminho={caminho} />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {pagina.linhas.map((linha) => (
              <tr key={linha.id} className="align-middle transition-colors duration-150 hover:bg-surface-sunken/50">
                <td className="max-w-[22rem] px-3 py-2.5">
                  <Empresa linha={linha} filtro={filtro} caminho={caminho} />
                  {linha.protocolo ? (
                    <p className="mt-0.5 font-mono text-[0.6875rem] text-muted">{linha.protocolo}</p>
                  ) : null}
                </td>
                <td className="px-3 py-2.5">
                  <Etiqueta tom={tomDoStatus(linha.status)}>
                    {rotuloInterno(linha.status)}
                  </Etiqueta>
                  <p className="mt-1 text-xs text-muted" title={dataHoraBR(linha.statusEm)}>
                    desde {dataBR(linha.statusEm)}
                  </p>
                </td>
                <td className="px-3 py-2.5">
                  <Classificacao valor={linha.classificacao} />
                </td>
                <td className="max-w-[12rem] px-3 py-2.5">
                  {linha.responsavelNome ? (
                    <span className="block truncate text-ink-soft" title={linha.responsavelNome}>
                      {linha.responsavelNome}
                    </span>
                  ) : (
                    <span className="text-muted">Sem responsável</span>
                  )}
                </td>
                <td className="px-3 py-2.5">
                  <Pendencias quantas={linha.pendenciasAbertas} />
                </td>
                <td className="max-w-[10rem] px-3 py-2.5">
                  <span className="block truncate text-ink-soft">
                    {canalOrigemRotulo(linha.canalOrigem)}
                  </span>
                  {linha.campanha ? (
                    <span className="block truncate text-xs text-muted" title={linha.campanha}>
                      {linha.campanha}
                    </span>
                  ) : null}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-soft">
                  {linha.previsaoFechamentoEm ? (
                    dataBR(`${linha.previsaoFechamentoEm}T12:00:00.000Z`)
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </td>
                <td
                  className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-soft"
                  title={dataHoraBR(linha.criadoEm)}
                >
                  {dataBR(linha.criadoEm)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Celular e tablet */}
      <ul className="divide-y divide-line lg:hidden">
        {pagina.linhas.map((linha) => (
          <li key={linha.id} className="space-y-2 px-3 py-3 sm:px-4">
            <div className="flex items-start justify-between gap-3">
              <Empresa linha={linha} filtro={filtro} caminho={caminho} />
              <Etiqueta tom={tomDoStatus(linha.status)} className="mt-0.5 shrink-0">
                {rotuloInterno(linha.status)}
              </Etiqueta>
            </div>
            <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
              {/* `min-w-0` e `max-w-full` não são enfeite: sem eles o item flex
                  nasce com a largura do conteúdo, `truncate` nunca entra, e um
                  nome de 70 caracteres vaza pela borda do cartão em 320 px.
                  Medido no navegador antes de existir esta linha. */}
              <div className="flex min-w-0 max-w-full items-center gap-1">
                <dt className="sr-only">Responsável</dt>
                <dd className="truncate">{linha.responsavelNome ?? 'Sem responsável'}</dd>
              </div>
              <div className="flex items-center gap-1">
                <dt className="sr-only">Classificação</dt>
                <dd>
                  <Classificacao valor={linha.classificacao} />
                </dd>
              </div>
              <div className="flex items-center gap-1">
                <dt className="sr-only">Entrada</dt>
                <dd className="tabular-nums">{dataBR(linha.criadoEm)}</dd>
              </div>
            </dl>
            {linha.pendenciasAbertas > 0 ? <Pendencias quantas={linha.pendenciasAbertas} /> : null}
          </li>
        ))}
      </ul>

      <Paginacao pagina={pagina} filtro={filtro} caminho={caminho} />
    </div>
  );
}

/** As ordenações que a tela oferece fora da tabela (no celular não há cabeçalho). */
export function OrdenarPor({
  filtro,
  caminho,
}: {
  filtro: FiltroInteressados;
  caminho: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 lg:hidden">
      <span className="text-xs font-medium text-muted">Ordenar por</span>
      {CHAVES_ORDENACAO.map((chave) => {
        const ativo = filtro.ordenarPor === chave;
        const proxima = ativo && filtro.direcao === 'asc' ? 'desc' : 'asc';
        return (
          <Link
            key={chave}
            href={urlDoFiltro({ ...filtro, ordenarPor: chave, direcao: proxima, pagina: 1 }, caminho)}
            aria-current={ativo ? 'true' : undefined}
            className={cn(
              'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors duration-150',
              ativo
                ? 'border-ink/15 bg-surface text-ink'
                : 'border-transparent text-muted hover:bg-surface hover:text-ink',
            )}
          >
            {rotuloDaOrdenacao(chave)}
            {ativo ? (
              filtro.direcao === 'asc' ? (
                <ArrowUp className="h-3 w-3" aria-hidden="true" />
              ) : (
                <ArrowDown className="h-3 w-3" aria-hidden="true" />
              )
            ) : null}
          </Link>
        );
      })}
    </div>
  );
}
