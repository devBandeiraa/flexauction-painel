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
  FILTRO_PILULA,
  FILTRO_PILULA_LIVRE,
  LINK,
  LINK_BOTAO_SM,
  SELO,
  SELO_CLASSIFICACAO,
  SELO_PONTO,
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

/** Selo de classificação: cor com o nome escrito dentro, nunca cor sozinha. */
function Classificacao({ valor }: { valor: LinhaInteressado['classificacao'] }) {
  if (!valor) return <span className="text-fx-text-2">—</span>;
  return (
    <span className={cn(SELO, SELO_CLASSIFICACAO[valor])}>
      <span className={SELO_PONTO} aria-hidden="true" />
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
    <div className="relative min-w-0">
      {/* O nome da empresa é o link, e não a linha inteira: linha clicável
          engole a seleção de texto do CNPJ, que é o que a equipe copia para
          colar em outro sistema. O alvo de 36 px sobe pelo respiro de cima
          (`after`, medido a partir deste bloco porque o `truncate` do link
          cortaria o pseudo-elemento) e para antes do CNPJ. */}
      <Link
        href={hrefDaFicha(linha, filtro, caminho)}
        className="block truncate rounded-fx-sm font-semibold text-fx-text-1 underline-offset-2 transition-colors duration-150 after:absolute after:inset-x-0 after:-top-4 after:h-9 hover:text-fx-brand-magenta hover:underline"
        title={linha.razaoSocial}
      >
        {linha.razaoSocial}
      </Link>
      <p className="mt-0.5 truncate text-[12px] leading-4 text-fx-text-2">
        {/* CNPJ em numeral tabular: coluna de números que não se alinham é
            coluna que ninguém compara. */}
        <span className="tabular-nums">{formatarCnpj(linha.cnpj) || '—'}</span>
        {linha.nomeFantasia ? <span> · {linha.nomeFantasia}</span> : null}
      </p>
    </div>
  );
}

function Pendencias({ quantas }: { quantas: number }) {
  if (quantas === 0) return <span className="text-fx-text-2">—</span>;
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
    <div className={VAZIO}>
      <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-fx-pill bg-fx-bg text-fx-text-2">
        <Inbox className="h-5 w-5" aria-hidden="true" />
      </span>
      {semFiltro ? (
        <>
          <p className={VAZIO_TITULO}>Nenhum interessado neste recorte</p>
          <p className="max-w-md">
            Cadastros enviados pela landing page entram aqui automaticamente, sem ninguém precisar
            lançá-los.
          </p>
        </>
      ) : (
        <>
          <p className={VAZIO_TITULO}>Nenhum resultado para este filtro</p>
          {/* Não afirma que o recorte tem interessados: este componente não
              sabe disso, e a frase anterior mentia quando o recorte estava
              vazio por conta própria. Diz só a saída, que é o que serve. */}
          <p className="max-w-md">Tente um termo mais curto na busca ou tire um dos filtros.</p>
          <Link
            href={`${caminho}?recorte=${filtro.recorte}`}
            className={cn(LINK, 'inline-flex min-h-9 items-center')}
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
  const classe = LINK_BOTAO_SM;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-fx-border px-4 py-3">
      <p className={TIPO.legenda}>
        {pagina.total === 0 ? (
          'Nenhum interessado'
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
  // O cartão em volta vem da página: recortes, filtros e esta lista são um
  // cartão só no canvas.
  if (pagina.total === 0) {
    return (
      <div className="min-w-0">
        <Vazio filtro={filtro} caminho={caminho} />
      </div>
    );
  }

  return (
    <div className="min-w-0">
      {/* Desktop. `overflow-x-auto` aqui, e não no container externo, para o
          recorte arredondado continuar no lugar: oito colunas pedem ~1.300 px e
          o `overflow-hidden` do pai cortava o excesso em silêncio, sem barra.
          `relative` para o `sr-only` do cabeçalho ordenável (posição absoluta)
          ficar preso aqui: sem ele, o texto escondido da última coluna saía da
          rolagem e alargava a página inteira entre 1024 e 1300 px. */}
      {/* Tabela só a partir de 1440: a 1280 sobram 974 px, e oito colunas
          não cabem sem esmagar a primeira. Abaixo disso, a lista. */}
      <div className="relative hidden overflow-x-auto min-[1440px]:block">
        <table className={cn(TABELA, 'min-w-[68rem]')}>
          <caption className="sr-only">
            Interessados, {pagina.primeiro} a {pagina.ultimo} de {pagina.total}, ordenados por{' '}
            {rotuloDaOrdenacao(filtro.ordenarPor)}
          </caption>
          <thead className={THEAD}>
            <tr>
              <CabecalhoOrdenavel chave="empresa" filtro={filtro} caminho={caminho} />
              <CabecalhoOrdenavel chave="etapa" filtro={filtro} caminho={caminho} />
              <th scope="col" className={TH}>
                Classificação
              </th>
              <th scope="col" className={TH}>
                Responsável
              </th>
              <th scope="col" className={TH}>
                Pendências
              </th>
              <th scope="col" className={TH}>
                Origem
              </th>
              <CabecalhoOrdenavel chave="previsao" filtro={filtro} caminho={caminho} />
              <CabecalhoOrdenavel chave="recentes" filtro={filtro} caminho={caminho} />
            </tr>
          </thead>
          <tbody>
            {pagina.linhas.map((linha) => (
              <tr key={linha.id} className={cn(TR, 'align-middle')}>
                <td className={cn(TD, 'w-[22%] max-w-0 pb-3 pt-4')}>
                  <Empresa linha={linha} filtro={filtro} caminho={caminho} />
                  {linha.protocolo ? (
                    <p className="mt-0.5 font-mono text-[11px] leading-4 text-fx-text-2">
                      {linha.protocolo}
                    </p>
                  ) : null}
                </td>
                <td className={cn(TD, 'py-3')}>
                  <Etiqueta tom={tomDoStatus(linha.status)}>
                    {rotuloInterno(linha.status)}
                  </Etiqueta>
                  <p className={cn('mt-1 whitespace-nowrap', TIPO.legenda)} title={dataHoraBR(linha.statusEm)}>
                    desde {dataBR(linha.statusEm)}
                  </p>
                </td>
                <td className={cn(TD, 'py-3')}>
                  <Classificacao valor={linha.classificacao} />
                </td>
                <td className={cn(TD, 'max-w-[12rem] py-3')}>
                  {linha.responsavelNome ? (
                    <span className="block truncate" title={linha.responsavelNome}>
                      {linha.responsavelNome}
                    </span>
                  ) : (
                    <span className="whitespace-nowrap text-fx-text-2">Sem responsável</span>
                  )}
                </td>
                <td className={cn(TD, 'py-3')}>
                  <Pendencias quantas={linha.pendenciasAbertas} />
                </td>
                <td className={cn(TD, 'max-w-[10rem] py-3')}>
                  <span className="block truncate">{canalOrigemRotulo(linha.canalOrigem)}</span>
                  {linha.campanha ? (
                    <span className={cn('truncate', TD_SECUNDARIO)} title={linha.campanha}>
                      {linha.campanha}
                    </span>
                  ) : null}
                </td>
                <td className={cn(TD, 'whitespace-nowrap py-3 tabular-nums text-fx-text-2')}>
                  {linha.previsaoFechamentoEm ? (
                    dataBR(`${linha.previsaoFechamentoEm}T12:00:00.000Z`)
                  ) : (
                    <span>—</span>
                  )}
                </td>
                <td
                  className={cn(TD, 'whitespace-nowrap py-3 tabular-nums text-fx-text-2')}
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
      <ul className="divide-y divide-fx-border min-[1440px]:hidden">
        {pagina.linhas.map((linha) => (
          <li key={linha.id} className="space-y-2 px-4 py-3 text-[14px] leading-5">
            <div className="flex items-start justify-between gap-3">
              <Empresa linha={linha} filtro={filtro} caminho={caminho} />
              <Etiqueta tom={tomDoStatus(linha.status)} className="mt-0.5 shrink-0">
                {rotuloInterno(linha.status)}
              </Etiqueta>
            </div>
            <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] leading-4 text-fx-text-2">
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
    <div className="flex flex-wrap items-center gap-1.5 border-b border-fx-border px-4 py-2.5 min-[1440px]:hidden">
      <span className="mr-1 text-[12px] font-medium leading-4 text-fx-text-2">Ordenar por</span>
      {CHAVES_ORDENACAO.map((chave) => {
        const ativo = filtro.ordenarPor === chave;
        const proxima = ativo && filtro.direcao === 'asc' ? 'desc' : 'asc';
        return (
          <Link
            key={chave}
            href={urlDoFiltro({ ...filtro, ordenarPor: chave, direcao: proxima, pagina: 1 }, caminho)}
            aria-current={ativo ? 'true' : undefined}
            className={cn(
              FILTRO_PILULA,
              'gap-1',
              ativo ? 'border-transparent bg-fx-brand-magenta-soft text-fx-brand-magenta' : FILTRO_PILULA_LIVRE,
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
