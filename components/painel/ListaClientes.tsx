import * as React from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Building2, Search } from 'lucide-react';
import { Botao } from '@/components/ui/Botao';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { tomDoEstadoCliente } from '@/components/ui/tom-cliente';
import { cn } from '@/lib/utils';
import {
  ABA,
  ABA_ATIVA,
  ABA_CONTAGEM,
  ABA_CONTAGEM_ATIVA,
  ABAS as FAIXA_DE_ABAS,
  CONTROLE,
  FILTRO_PILULA,
  FILTRO_PILULA_LIVRE,
  FILTROS,
  LINK,
  LINK_BOTAO_SM,
  ROTULO,
  TABELA,
  TD,
  TH,
  THEAD,
  TIPO,
  TR,
  VAZIO,
  VAZIO_TITULO,
} from './estilo';
import { dataBR, dataHoraBR } from '@/lib/dominio/formato';
import { STATUS_CLIENTE, rotuloInternoCliente, type StatusCliente } from '@/lib/dominio/cliente-status';
import {
  CHAVES_ORDENACAO_CARTEIRA,
  carteiraSemRecorte,
  rotuloDaOrdenacaoCarteira,
  urlDaCarteira,
  type ChaveOrdenacaoCarteira,
  type FiltroCarteira,
  type LinhaCarteira,
  type PaginaDaCarteira,
} from '@/lib/clientes/carteira';

export type ListaClientesProps = {
  pagina: PaginaDaCarteira;
  filtro: FiltroCarteira;
  caminho: string;
};

/** Cabeçalho que ordena. Link, não botão: muda a URL, e a URL é o estado. */
function CabecalhoOrdenavel({
  chave,
  filtro,
  caminho,
  className,
}: {
  chave: ChaveOrdenacaoCarteira;
  filtro: FiltroCarteira;
  caminho: string;
  className?: string;
}) {
  const ativo = filtro.ordenarPor === chave;
  const proximaDirecao = ativo && filtro.direcao === 'asc' ? 'desc' : 'asc';
  const href = urlDaCarteira(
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
        {rotuloDaOrdenacaoCarteira(chave)}
        {ativo ? (
          <Seta className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <span className="sr-only">, ordenar</span>
        )}
      </Link>
    </th>
  );
}

/** Endereço da ficha, levando o recorte atual para o caminho de volta. */
function hrefDaFicha(linha: LinhaCarteira, filtro: FiltroCarteira, caminho: string): string {
  return urlDaCarteira(filtro, `${caminho}/${linha.id}`);
}

function Empresa({
  linha,
  filtro,
  caminho,
}: {
  linha: LinhaCarteira;
  filtro: FiltroCarteira;
  caminho: string;
}) {
  return (
    <div className="relative min-w-0">
      {/* O nome é o link, e não a linha inteira: linha clicável engole a
          seleção de texto do CNPJ, que é o que a equipe copia para colar em
          outro sistema. Mesma decisão da fila de interessados, e o mesmo alvo
          de 36 px: `after` sobe pelo respiro de cima e para antes do CNPJ. */}
      <Link
        href={hrefDaFicha(linha, filtro, caminho)}
        className="block truncate rounded-fx-sm font-semibold text-fx-text-1 underline-offset-2 transition-colors duration-150 after:absolute after:inset-x-0 after:-top-4 after:h-9 hover:text-fx-brand-magenta hover:underline"
        title={linha.razaoSocial}
      >
        {linha.razaoSocial}
      </Link>
      <p className="mt-0.5 truncate text-[12px] leading-4 text-fx-text-2">
        <span className="tabular-nums">{linha.cnpjFormatado ?? linha.cnpj ?? '—'}</span>
        {linha.nomeFantasia ? <span> · {linha.nomeFantasia}</span> : null}
      </p>
    </div>
  );
}

function Praca({ linha }: { linha: LinhaCarteira }) {
  if (!linha.cidade && !linha.uf) return <span className="text-fx-text-2">—</span>;
  return (
    <span className="block truncate" title={[linha.cidade, linha.uf].filter(Boolean).join(' · ')}>
      {linha.cidade ?? '—'}
      {linha.uf ? <span className="text-fx-text-2"> · {linha.uf}</span> : null}
    </span>
  );
}

/**
 * Usuários ativos da empresa.
 *
 * Zero é informação, não vazio: empresa ativa sem ninguém para entrar é
 * exatamente o caso que alguém precisa olhar. Por isso o número aparece com a
 * palavra, em vez de um travessão.
 */
function Usuarios({ quantos }: { quantos: number }) {
  if (quantos === 0) {
    // "nenhum" sozinho não diz nenhum do quê. Na tabela o cabeçalho da coluna
    // resolveria, mas no cartão de celular o rótulo é `sr-only` e o valor fica
    // solto entre a praça e a data — visto na verificação em 390 px.
    return (
      <span className="whitespace-nowrap text-fx-text-2" title="Ninguém desta empresa entra na Central">
        sem usuários ativos
      </span>
    );
  }
  return (
    <span className="whitespace-nowrap tabular-nums text-fx-text-1">
      {quantos} {quantos === 1 ? 'usuário' : 'usuários'}
    </span>
  );
}

/**
 * Recorte por estado e busca.
 *
 * `GET` e não ação de servidor, igual aos filtros da fila: o estado do filtro é
 * a URL, e isso dá de graça recarregar sem perder o recorte, voltar no
 * histórico e mandar o link para alguém.
 *
 * Os estados vêm de `porEstado`, que já conta **com a busca aplicada** — então
 * o número ao lado de cada aba é o número que a aba vai mostrar, e não a
 * contagem geral. Aba de contagem que não corresponde ao que ela abre é pior
 * que aba sem contagem.
 */
export function FiltrosCarteira({
  pagina,
  filtro,
  caminho,
}: {
  pagina: PaginaDaCarteira;
  filtro: FiltroCarteira;
  caminho: string;
}) {
  const totalGeral = pagina.porEstado.reduce((soma, e) => soma + e.total, 0);
  const abas = [
    { estado: null as StatusCliente | null, rotulo: 'Todos', total: totalGeral },
    ...STATUS_CLIENTE.map((estado) => ({
      estado,
      rotulo: rotuloInternoCliente(estado),
      total: pagina.porEstado.find((e) => e.estado === estado)?.total ?? 0,
    })),
  ];

  return (
    <div>
      {/* Faixa rolável, como os recortes da fila de interessados: seis estados
          com contagem não cabem em 390 px. A linha de base fica na lista
          (`min-w-full`), para o traço da aba ativa assentar nela; o respiro em
          cima e embaixo é o do contorno de foco. */}
      <nav aria-label="Estados do cliente" className="overflow-x-auto pb-1 pt-1.5 [scrollbar-width:thin]">
        <ul className={cn(FAIXA_DE_ABAS, 'w-max min-w-full flex-nowrap px-3')}>
          {abas.map((aba) => {
            const atual = filtro.estado === aba.estado;
            // Trocar de aba preserva a busca e volta para a primeira página: a
            // página 4 do estado anterior não significa nada no estado novo.
            const href = urlDaCarteira(
              { ...filtro, estado: aba.estado, pagina: 1 },
              caminho,
            );
            return (
              <li key={aba.estado ?? 'todos'}>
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

      <form method="get" action={caminho} className={cn(FILTROS, 'flex flex-wrap items-end gap-2')}>
        {/* O estado e a ordenação viajam escondidos: buscar dentro de um
            recorte não deve jogar a pessoa de volta para "Todos". */}
        {filtro.estado ? <input type="hidden" name="estado" value={filtro.estado} /> : null}
        <input type="hidden" name="ordenar" value={filtro.ordenarPor} />
        <input type="hidden" name="direcao" value={filtro.direcao} />

        <div className="min-w-0 flex-1 space-y-1.5 sm:max-w-sm">
          <label htmlFor="busca-carteira" className={ROTULO}>
            Buscar
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute inset-y-0 left-3 my-auto h-4 w-4 text-fx-text-2"
              aria-hidden="true"
            />
            <input
              id="busca-carteira"
              name="busca"
              type="search"
              defaultValue={filtro.busca}
              maxLength={120}
              placeholder="Razão social, nome fantasia ou CNPJ"
              className={cn(CONTROLE, 'pl-9')}
            />
          </div>
        </div>

        {/* Mesma altura e mesmo tom do "Aplicar filtros" da fila: dois botões
            de busca com aparências diferentes em telas vizinhas é o tipo de
            inconsistência que faz a pessoa procurar o controle. */}
        <Botao type="submit" tamanho="md" variante="neutro">
          Buscar
        </Botao>

        {carteiraSemRecorte(filtro) ? null : (
          <Link
            href={caminho}
            className="inline-flex h-[38px] items-center rounded-fx-md px-2.5 text-[13px] font-medium text-fx-text-2 underline-offset-2 transition-colors duration-150 hover:text-fx-text-1 hover:underline"
          >
            Limpar recorte
          </Link>
        )}
      </form>
    </div>
  );
}

/**
 * Carteira vazia.
 *
 * Diz **qual** dos três vazios é, porque a saída é diferente em cada um:
 * ninguém promovido (o trabalho está na fila de interessados), recorte de
 * estado sem ninguém, ou busca sem resultado. Um texto só para os três mandaria
 * dois terços das pessoas para o lugar errado.
 */
function Vazio({
  filtro,
  caminho,
  carteiraInteiraVazia,
}: {
  filtro: FiltroCarteira;
  caminho: string;
  /** Não há cliente nenhum, nem fora deste recorte. */
  carteiraInteiraVazia: boolean;
}) {
  return (
    <div className={VAZIO}>
      <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-fx-pill bg-fx-bg text-fx-text-2">
        <Building2 className="h-5 w-5" aria-hidden="true" />
      </span>

      {carteiraInteiraVazia ? (
        <>
          <p className={VAZIO_TITULO}>Nenhuma empresa é cliente ainda</p>
          <p className="max-w-md">
            A empresa entra aqui quando o cadastro é ganho e promovido a cliente. Até lá ela vive na
            fila de interessados, e é de lá que a promoção parte.
          </p>
          <Link
            href="/admin/interessados"
            className={cn(LINK, 'inline-flex min-h-9 items-center')}
          >
            Ver a fila de interessados
          </Link>
        </>
      ) : (
        <>
          <p className={VAZIO_TITULO}>Nenhum cliente neste recorte</p>
          {/* Sem segundo "Limpar recorte" aqui: a barra de filtro, logo acima,
              já tem o dele — e é lá que está o termo digitado que a pessoa vai
              querer apagar ou corrigir. Mesmo botão em dois lugares foi defeito
              real da tela do catálogo (3.7b). */}
          <p className="max-w-md">
            {filtro.busca
              ? 'Tente um termo mais curto, ou confira se o CNPJ foi digitado inteiro. Para ver a carteira inteira, use “Limpar recorte” acima.'
              : 'Há clientes na carteira, mas nenhum neste estado. Volte para “Todos” na faixa acima.'}
          </p>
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
  pagina: PaginaDaCarteira;
  filtro: FiltroCarteira;
  caminho: string;
}) {
  const anterior = pagina.pagina > 1;
  const proxima = pagina.pagina < pagina.paginas;
  const classe = LINK_BOTAO_SM;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-fx-border px-4 py-3">
      <p className={TIPO.legenda}>
        {pagina.total === 0 ? (
          'Nenhum cliente'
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
            <Link
              href={urlDaCarteira({ ...filtro, pagina: pagina.pagina - 1 }, caminho)}
              className={classe}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              Anterior
            </Link>
          ) : null}
          {proxima ? (
            <Link
              href={urlDaCarteira({ ...filtro, pagina: pagina.pagina + 1 }, caminho)}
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
 * A carteira de clientes.
 *
 * Tabela no desktop e cartões no celular, igual à fila de interessados — não
 * uma tabela que rola na horizontal. O cartão mostra as três informações que
 * decidem o que fazer com a linha (empresa, estado, usuários) e deixa o resto
 * para a ficha.
 */
export function ListaClientes({ pagina, filtro, caminho }: ListaClientesProps) {
  if (pagina.total === 0) {
    // `porEstado` **ignora o filtro de estado** e respeita só a busca
    // (`carteira.ts`), então com busca vazia a soma é a carteira inteira — e é
    // só da busca que a conclusão depende. Exigir também `estado === null`,
    // como a primeira versão fazia, dizia "há clientes na carteira, mas nenhum
    // neste estado" num banco sem cliente nenhum, bastando clicar numa aba.
    // Achado na revisão independente.
    const carteiraInteiraVazia =
      filtro.busca === '' && pagina.porEstado.every((e) => e.total === 0);
    // O cartão em volta vem da página: estados, busca e esta lista são um
    // cartão só, como a fila de interessados.
    return (
      <div className="min-w-0">
        <Vazio filtro={filtro} caminho={caminho} carteiraInteiraVazia={carteiraInteiraVazia} />
      </div>
    );
  }

  return (
    <div className="min-w-0">
      {/* Desktop. `overflow-x-auto` aqui, e não no container externo, para o
          recorte arredondado continuar no lugar: oito colunas pedem ~1.300 px e
          o `overflow-hidden` do pai cortava o excesso em silêncio, sem barra.
          `relative` prende o `sr-only` do cabeçalho ordenável aqui dentro, como
          na fila de interessados. */}
      {/* Tabela a partir de 1280: a 1024 sobram 718 px, pouco para estas
          colunas sem esmagar a primeira. Abaixo disso, a lista. */}
      <div className="relative hidden overflow-x-auto xl:block">
        <table className={cn(TABELA, 'min-w-[56rem]')}>
          <caption className="sr-only">
            Clientes, {pagina.primeiro} a {pagina.ultimo} de {pagina.total}, ordenados por{' '}
            {rotuloDaOrdenacaoCarteira(filtro.ordenarPor)}
          </caption>
          <thead className={THEAD}>
            <tr>
              <CabecalhoOrdenavel chave="empresa" filtro={filtro} caminho={caminho} />
              <CabecalhoOrdenavel chave="estado" filtro={filtro} caminho={caminho} />
              <th scope="col" className={TH}>
                Praça
              </th>
              <th scope="col" className={TH}>
                Usuários ativos
              </th>
              <CabecalhoOrdenavel chave="desde" filtro={filtro} caminho={caminho} />
              <CabecalhoOrdenavel chave="movimento" filtro={filtro} caminho={caminho} />
            </tr>
          </thead>
          <tbody>
            {pagina.linhas.map((linha) => (
              <tr key={linha.id} className={cn(TR, 'align-middle')}>
                <td className={cn(TD, 'w-[34%] max-w-0 pb-3 pt-4')}>
                  <Empresa linha={linha} filtro={filtro} caminho={caminho} />
                </td>
                <td className={cn(TD, 'py-3')}>
                  <Etiqueta tom={tomDoEstadoCliente(linha.status)}>{linha.rotuloStatus}</Etiqueta>
                </td>
                <td className={cn(TD, 'w-[14%] max-w-0 py-3')}>
                  <Praca linha={linha} />
                </td>
                <td className={cn(TD, 'py-3')}>
                  <Usuarios quantos={linha.usuariosAtivos} />
                </td>
                <td className={cn(TD, 'whitespace-nowrap py-3 tabular-nums text-fx-text-2')}>
                  {linha.clienteDesde ? dataBR(linha.clienteDesde) : <span>—</span>}
                </td>
                <td
                  className={cn(TD, 'whitespace-nowrap py-3 tabular-nums text-fx-text-2')}
                  title={linha.statusEm ? dataHoraBR(linha.statusEm) : undefined}
                >
                  {linha.statusEm ? dataBR(linha.statusEm) : <span>—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Celular e tablet */}
      <ul className="divide-y divide-fx-border xl:hidden">
        {pagina.linhas.map((linha) => (
          <li key={linha.id} className="space-y-2 px-4 py-3 text-[14px] leading-5">
            <div className="flex items-start justify-between gap-3">
              <Empresa linha={linha} filtro={filtro} caminho={caminho} />
              <Etiqueta tom={tomDoEstadoCliente(linha.status)} className="mt-0.5 shrink-0">
                {linha.rotuloStatus}
              </Etiqueta>
            </div>
            <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] leading-4 text-fx-text-2">
              {/* `min-w-0` e `max-w-full` seguram o `truncate`: sem eles o item
                  flex nasce com a largura do conteúdo e um nome de cidade longo
                  vaza pela borda do cartão em 320 px. */}
              <div className="flex min-w-0 max-w-full items-center gap-1">
                <dt className="sr-only">Praça</dt>
                <dd className="truncate">
                  <Praca linha={linha} />
                </dd>
              </div>
              <div className="flex items-center gap-1">
                <dt className="sr-only">Usuários ativos</dt>
                <dd>
                  <Usuarios quantos={linha.usuariosAtivos} />
                </dd>
              </div>
              {linha.clienteDesde ? (
                <div className="flex items-center gap-1">
                  <dt>Cliente desde</dt>
                  <dd className="tabular-nums">{dataBR(linha.clienteDesde)}</dd>
                </div>
              ) : null}
            </dl>
          </li>
        ))}
      </ul>

      <Paginacao pagina={pagina} filtro={filtro} caminho={caminho} />
    </div>
  );
}

/** As ordenações que a tela oferece fora da tabela (no celular não há cabeçalho). */
export function OrdenarCarteiraPor({
  filtro,
  caminho,
}: {
  filtro: FiltroCarteira;
  caminho: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-fx-border px-4 py-2.5 xl:hidden">
      <span className="mr-1 text-[12px] font-medium leading-4 text-fx-text-2">Ordenar por</span>
      {CHAVES_ORDENACAO_CARTEIRA.map((chave) => {
        const ativo = filtro.ordenarPor === chave;
        const proxima = ativo && filtro.direcao === 'asc' ? 'desc' : 'asc';
        return (
          <Link
            key={chave}
            href={urlDaCarteira(
              { ...filtro, ordenarPor: chave, direcao: proxima, pagina: 1 },
              caminho,
            )}
            aria-current={ativo ? 'true' : undefined}
            className={cn(
              FILTRO_PILULA,
              'gap-1',
              ativo ? 'border-transparent bg-fx-brand-magenta-soft text-fx-brand-magenta' : FILTRO_PILULA_LIVRE,
            )}
          >
            {rotuloDaOrdenacaoCarteira(chave)}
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
