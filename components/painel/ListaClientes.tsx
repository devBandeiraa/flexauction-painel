import * as React from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Building2, Search } from 'lucide-react';
import { Botao } from '@/components/ui/Botao';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { cn } from '@/lib/utils';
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

/**
 * Tom da etiqueta por estado do cliente.
 *
 * Verde é só para `ATIVO`, porque é o único estado em que o produto está no ar
 * e ninguém precisa fazer nada. Suspenso e encerrado são os dois que barram o
 * acesso ao sistema de leilões (seção 7) e ganham os dois tons de alarme —
 * suspenso é alerta porque volta, encerrado é erro porque não volta. Prospect e
 * em implantação são trabalho em curso, não problema.
 */
function tomDoEstado(estado: StatusCliente): TomEtiqueta {
  if (estado === 'ATIVO') return 'sucesso';
  if (estado === 'SUSPENSO') return 'alerta';
  if (estado === 'ENCERRADO') return 'erro';
  if (estado === 'EM_IMPLANTACAO') return 'informacao';
  return 'neutro';
}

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
      className={cn('px-3 py-2 text-left font-medium text-muted', className)}
    >
      <Link
        href={href}
        className={cn(
          'inline-flex items-center gap-1 rounded transition-colors duration-150',
          ativo ? 'text-ink' : 'text-muted hover:text-ink',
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
    <div className="min-w-0">
      {/* O nome é o link, e não a linha inteira: linha clicável engole a
          seleção de texto do CNPJ, que é o que a equipe copia para colar em
          outro sistema. Mesma decisão da fila de interessados. */}
      <Link
        href={hrefDaFicha(linha, filtro, caminho)}
        className="block truncate rounded font-medium text-ink underline-offset-4 transition-colors duration-150 hover:text-coral-text hover:underline"
        title={linha.razaoSocial}
      >
        {linha.razaoSocial}
      </Link>
      <p className="truncate text-xs text-muted">
        <span className="tabular-nums">{linha.cnpjFormatado ?? linha.cnpj ?? '—'}</span>
        {linha.nomeFantasia ? <span> · {linha.nomeFantasia}</span> : null}
      </p>
    </div>
  );
}

function Praca({ linha }: { linha: LinhaCarteira }) {
  if (!linha.cidade && !linha.uf) return <span className="text-muted">—</span>;
  return (
    <span className="block truncate" title={[linha.cidade, linha.uf].filter(Boolean).join(' · ')}>
      {linha.cidade ?? '—'}
      {linha.uf ? <span className="text-muted"> · {linha.uf}</span> : null}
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
      <span className="whitespace-nowrap text-muted" title="Ninguém desta empresa entra na Central">
        sem usuários ativos
      </span>
    );
  }
  return (
    <span className="whitespace-nowrap tabular-nums text-ink-soft">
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
    <div className="space-y-4">
      <nav aria-label="Estados do cliente" className="-mx-1 overflow-x-auto px-1 pb-1">
        <ul className="flex min-w-max items-center gap-1">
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
                  className={cn(
                    'inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-[0.8125rem] font-medium transition-colors duration-150',
                    atual
                      ? 'border-ink/15 bg-surface text-ink'
                      : 'border-transparent text-muted hover:bg-surface hover:text-ink',
                  )}
                >
                  {aba.rotulo}
                  <span
                    className={cn(
                      'tabular-nums',
                      atual ? 'text-ink-soft' : 'text-muted',
                    )}
                  >
                    {aba.total}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <form method="get" action={caminho} className="flex flex-wrap items-end gap-2">
        {/* O estado e a ordenação viajam escondidos: buscar dentro de um
            recorte não deve jogar a pessoa de volta para "Todos". */}
        {filtro.estado ? <input type="hidden" name="estado" value={filtro.estado} /> : null}
        <input type="hidden" name="ordenar" value={filtro.ordenarPor} />
        <input type="hidden" name="direcao" value={filtro.direcao} />

        <div className="min-w-0 flex-1 space-y-1 sm:max-w-sm">
          <label htmlFor="busca-carteira" className="block text-xs font-medium text-muted">
            Buscar
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute inset-y-0 left-3 my-auto h-4 w-4 text-muted"
              aria-hidden="true"
            />
            <input
              id="busca-carteira"
              name="busca"
              type="search"
              defaultValue={filtro.busca}
              maxLength={120}
              placeholder="Razão social, nome fantasia ou CNPJ"
              className="h-10 w-full rounded-md border border-line-strong bg-surface pl-9 pr-3 text-[0.9375rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out placeholder:text-muted/90 hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15"
            />
          </div>
        </div>

        {/* Mesma altura e mesmo tom do "Aplicar filtros" da fila: dois botões
            de busca com aparências diferentes em telas vizinhas é o tipo de
            inconsistência que faz a pessoa procurar o controle. */}
        <Botao type="submit" tamanho="md">
          Buscar
        </Botao>

        {carteiraSemRecorte(filtro) ? null : (
          <Link
            href={caminho}
            className="inline-flex h-10 items-center rounded-md px-3 text-[0.8125rem] font-medium text-muted underline-offset-4 transition-colors hover:text-ink hover:underline"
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
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-sunken text-muted">
        <Building2 className="h-5 w-5" aria-hidden="true" />
      </span>

      {carteiraInteiraVazia ? (
        <>
          <p className="text-[0.9375rem] font-medium text-ink">Nenhuma empresa é cliente ainda</p>
          <p className="max-w-md text-sm leading-relaxed text-muted">
            A empresa entra aqui quando o cadastro é ganho e promovido a cliente. Até lá ela vive na
            fila de interessados, e é de lá que a promoção parte.
          </p>
          <Link
            href="/admin/interessados"
            className="text-sm font-medium text-coral-text underline-offset-4 hover:underline"
          >
            Ver a fila de interessados
          </Link>
        </>
      ) : (
        <>
          <p className="text-[0.9375rem] font-medium text-ink">Nenhum cliente neste recorte</p>
          {/* Sem segundo "Limpar recorte" aqui: a barra de filtro, logo acima,
              já tem o dele — e é lá que está o termo digitado que a pessoa vai
              querer apagar ou corrigir. Mesmo botão em dois lugares foi defeito
              real da tela do catálogo (3.7b). */}
          <p className="max-w-md text-sm leading-relaxed text-muted">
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
  const classe =
    'inline-flex h-9 items-center gap-1 rounded-md border border-line-strong bg-surface px-3 text-[0.8125rem] font-medium text-ink transition-colors duration-150 hover:border-ink/25 hover:bg-surface-sunken';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-3 py-3 sm:px-4">
      <p className="text-[0.8125rem] text-muted">
        {pagina.total === 0 ? (
          'Nenhum cliente'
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
    return (
      <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <Vazio filtro={filtro} caminho={caminho} carteiraInteiraVazia={carteiraInteiraVazia} />
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      {/* Desktop. `overflow-x-auto` aqui, e não no container externo, para o
          recorte arredondado continuar no lugar: oito colunas pedem ~1.300 px e
          o `overflow-hidden` do pai cortava o excesso em silêncio, sem barra. */}
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full min-w-[56rem] border-collapse text-[0.8125rem]">
          <caption className="sr-only">
            Clientes, {pagina.primeiro} a {pagina.ultimo} de {pagina.total}, ordenados por{' '}
            {rotuloDaOrdenacaoCarteira(filtro.ordenarPor)}
          </caption>
          <thead className="border-b border-line bg-surface-sunken/60 text-xs uppercase tracking-wide">
            <tr>
              <CabecalhoOrdenavel chave="empresa" filtro={filtro} caminho={caminho} />
              <CabecalhoOrdenavel chave="estado" filtro={filtro} caminho={caminho} />
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Praça
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Usuários ativos
              </th>
              <CabecalhoOrdenavel chave="desde" filtro={filtro} caminho={caminho} />
              <CabecalhoOrdenavel chave="movimento" filtro={filtro} caminho={caminho} />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {pagina.linhas.map((linha) => (
              <tr
                key={linha.id}
                className="align-middle transition-colors duration-150 hover:bg-surface-sunken/50"
              >
                <td className="max-w-[24rem] px-3 py-2.5">
                  <Empresa linha={linha} filtro={filtro} caminho={caminho} />
                </td>
                <td className="px-3 py-2.5">
                  <Etiqueta tom={tomDoEstado(linha.status)}>{linha.rotuloStatus}</Etiqueta>
                </td>
                <td className="max-w-[12rem] px-3 py-2.5 text-ink-soft">
                  <Praca linha={linha} />
                </td>
                <td className="px-3 py-2.5">
                  <Usuarios quantos={linha.usuariosAtivos} />
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-soft">
                  {linha.clienteDesde ? (
                    dataBR(linha.clienteDesde)
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </td>
                <td
                  className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-soft"
                  title={linha.statusEm ? dataHoraBR(linha.statusEm) : undefined}
                >
                  {linha.statusEm ? dataBR(linha.statusEm) : <span className="text-muted">—</span>}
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
              <Etiqueta tom={tomDoEstado(linha.status)} className="mt-0.5 shrink-0">
                {linha.rotuloStatus}
              </Etiqueta>
            </div>
            <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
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
    <div className="flex flex-wrap items-center gap-1.5 lg:hidden">
      <span className="text-xs font-medium text-muted">Ordenar por</span>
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
              'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors duration-150',
              ativo
                ? 'border-ink/15 bg-surface text-ink'
                : 'border-transparent text-muted hover:bg-surface hover:text-ink',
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
