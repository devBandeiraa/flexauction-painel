import * as React from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Search,
  ServerCog,
} from 'lucide-react';
import { Botao } from '@/components/ui/Botao';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { cn } from '@/lib/utils';
import { dataBR, dataHoraBR } from '@/lib/dominio/formato';
import {
  CHAVES_ORDENACAO_INVENTARIO,
  inventarioSemRecorte,
  rotuloDaOrdenacaoInventario,
  urlDoInventario,
  type ChaveOrdenacaoInventario,
  type FiltroInventario,
  type LinhaInventario,
  type PaginaDoInventario,
} from '@/lib/infraestrutura/inventario';
import {
  DESCRICAO_STATUS_AMBIENTE,
  LIMITES_INVENTARIO,
  ROTULO_TIPO_AMBIENTE,
  TIPOS_AMBIENTE,
  resumoDeServicos,
} from '@/lib/infraestrutura/inventario-tipos';
import { ROTA_RESPONSABILIDADE } from '@/lib/infraestrutura/responsabilidade';
import { tomDoEstadoAmbiente, tomDoServico } from './InfraTom';

export type InfraInventarioProps = {
  pagina: PaginaDoInventario;
  filtro: FiltroInventario;
  caminho: string;
};

/** Valor que pode faltar. Travessão e não vazio: célula vazia parece defeito. */
function Dado({ children, className }: { children: React.ReactNode; className?: string }) {
  if (children === null || children === undefined || children === '') {
    return <span className="text-muted">—</span>;
  }
  return <span className={className}>{children}</span>;
}

/** Cabeçalho que ordena. Link, não botão: muda a URL, e a URL é o estado. */
function CabecalhoOrdenavel({
  chave,
  filtro,
  caminho,
  className,
}: {
  chave: ChaveOrdenacaoInventario;
  filtro: FiltroInventario;
  caminho: string;
  className?: string;
}) {
  const ativo = filtro.ordenarPor === chave;
  const proximaDirecao = ativo && filtro.direcao === 'asc' ? 'desc' : 'asc';
  const href = urlDoInventario(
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
        {rotuloDaOrdenacaoInventario(chave)}
        {ativo ? (
          <Seta className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <span className="sr-only">, ordenar</span>
        )}
      </Link>
    </th>
  );
}

/** A empresa dona do ambiente, com link para a ficha dela. */
function Empresa({ linha }: { linha: LinhaInventario }) {
  return (
    <div className="min-w-0">
      <Link
        href={`/admin/clientes/${linha.organizationId}`}
        className="block truncate rounded font-medium text-ink underline-offset-4 transition-colors duration-150 hover:text-coral-text hover:underline"
        title={linha.razaoSocial}
      >
        {linha.razaoSocial}
      </Link>
      <p className="truncate text-xs text-muted">
        {linha.cnpjFormatado ? (
          <span className="tabular-nums">{linha.cnpjFormatado}</span>
        ) : (
          'CNPJ não informado'
        )}
        {' · '}
        {/* Quem paga o provedor é decidido na tela da tarefa 6.2, e o rótulo
            leva até lá já com a empresa escolhida: o caminho de volta do dado
            é o próprio dado. */}
        <Link
          href={`${ROTA_RESPONSABILIDADE}?empresa=${encodeURIComponent(linha.organizationId)}`}
          className="rounded underline-offset-4 transition-colors duration-150 hover:text-ink hover:underline"
        >
          {linha.rotuloResponsabilidade}
        </Link>
      </p>
    </div>
  );
}

function Ambiente({ linha }: { linha: LinhaInventario }) {
  return (
    <div className="min-w-0">
      <p className="truncate font-medium text-ink" title={linha.nome}>
        {linha.nome}
      </p>
      <p className="truncate text-xs text-muted">
        {linha.rotuloTipo}
        {linha.recursos > 0
          ? ` · ${linha.recursos} ${linha.recursos === 1 ? 'recurso' : 'recursos'}`
          : ' · sem recurso cadastrado'}
      </p>
    </div>
  );
}

function Local({ linha }: { linha: LinhaInventario }) {
  return (
    <div className="min-w-0">
      <p className="truncate" title={linha.provedor ?? undefined}>
        <Dado>{linha.provedor}</Dado>
        {linha.regiao ? <span className="text-muted"> · {linha.regiao}</span> : null}
      </p>
      {/* O identificador da instância é o que a equipe copia para colar no
          console do provedor, então ele é selecionável e vem em dígitos
          tabulares. */}
      <p
        className="truncate font-mono text-xs text-muted"
        title={linha.instanciaIdentificador ?? undefined}
      >
        {linha.instanciaIdentificador ?? 'instância não informada'}
      </p>
    </div>
  );
}

function Endereco({ linha }: { linha: LinhaInventario }) {
  return (
    <div className="min-w-0">
      {/* Domínio é texto, não link: daqui não se entra no ambiente do cliente —
          o acesso ao produto tem tela própria, com as três condições da seção
          5.7. Link aqui convidaria a equipe a abrir o ambiente por fora. */}
      <p className="truncate break-all" title={linha.dominio ?? undefined}>
        <Dado>{linha.dominio}</Dado>
      </p>
      <p className="truncate font-mono text-xs tabular-nums text-muted">
        {linha.ip ?? 'IP não informado'}
      </p>
    </div>
  );
}

function Versao({ linha }: { linha: LinhaInventario }) {
  return (
    <div className="min-w-0">
      <p className="truncate tabular-nums" title={linha.versaoSistema ?? undefined}>
        <Dado>{linha.versaoSistema}</Dado>
      </p>
      <p
        className="truncate text-xs tabular-nums text-muted"
        title={linha.atualizadoSistemaEm ? dataHoraBR(linha.atualizadoSistemaEm) : undefined}
      >
        {linha.atualizadoSistemaEm
          ? `atualizado em ${dataBR(linha.atualizadoSistemaEm)}`
          : 'sem atualização registrada'}
      </p>
    </div>
  );
}

/** Aplicação, banco, backup e monitoramento, sem afirmar o que não se sabe. */
function Servicos({ linha }: { linha: LinhaInventario }) {
  const resumo = resumoDeServicos(linha);

  if (resumo.tipo === 'sem_telemetria') {
    return (
      <span className="text-xs text-muted">
        Sem monitoramento integrado
      </span>
    );
  }
  if (resumo.tipo === 'normal') {
    return (
      <span className="text-xs text-ink-soft">
        Aplicação, banco, backup e monitoramento normais
      </span>
    );
  }
  if (resumo.tipo === 'parcial') {
    // Os dois lados, nesta ordem: o que está normal, e o que ninguém mediu.
    return (
      <span className="block text-xs text-ink-soft">
        {resumo.normais.join(', ')} {resumo.normais.length === 1 ? 'normal' : 'normais'}
        <span className="block text-muted">Sem dado: {resumo.semDado.join(', ').toLowerCase()}</span>
      </span>
    );
  }

  return (
    <ul className="flex flex-wrap gap-1">
      {resumo.itens.map((item) => (
        <li key={item.titulo}>
          <Etiqueta tom={tomDoServico(item.status)}>
            {item.titulo}: {item.rotulo.toLowerCase()}
          </Etiqueta>
        </li>
      ))}
    </ul>
  );
}

/**
 * A janela combinada, em no máximo duas linhas.
 *
 * O campo aceita 200 caracteres e a operação usa o espaço: sem o limite de
 * duas linhas, uma janela longa esticava a **linha inteira** da tabela em
 * ~200 px e empurrava os ambientes seguintes para fora da primeira tela
 * (medido na captura de 1440 px). O texto inteiro continua alcançável pelo
 * `title` e aparece sem corte no cartão do celular.
 */
function Janela({ linha, resumida = false }: { linha: LinhaInventario; resumida?: boolean }) {
  if (!linha.janelaManutencao) {
    return <span className="text-xs text-muted">Sem janela combinada</span>;
  }
  return (
    <span
      className={cn('block break-words text-xs text-ink-soft', resumida && 'line-clamp-2')}
      title={resumida ? linha.janelaManutencao : undefined}
    >
      {linha.janelaManutencao}
    </span>
  );
}

/** Faixa de estados, filtro de tipo e busca. */
function Recorte({ pagina, filtro, caminho }: InfraInventarioProps) {
  const abas = [
    { chave: null as string | null, rotulo: 'Todos', total: pagina.porEstado.reduce((s, e) => s + e.total, 0) },
    ...pagina.porEstado.map((e) => ({ chave: e.estado as string | null, rotulo: e.rotulo, total: e.total })),
  ];

  return (
    <div className="space-y-3">
      <nav aria-label="Filtrar por estado do ambiente">
        {/* Faixa rolável no celular, e não quebra de linha: com seis atalhos a
            quebra empurrava a tabela para fora da primeira tela em 320 px. */}
        <ul className="-mx-3 flex gap-1 overflow-x-auto px-3 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
          {abas.map((aba) => {
            const ativo = filtro.estado === aba.chave;
            return (
              <li key={aba.chave ?? 'todos'} className="shrink-0">
                <Link
                  href={urlDoInventario(
                    { ...filtro, estado: aba.chave as FiltroInventario['estado'], pagina: 1 },
                    caminho,
                  )}
                  aria-current={ativo ? 'page' : undefined}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[0.8125rem] font-medium transition-colors duration-150',
                    ativo
                      ? 'border-ink/15 bg-surface text-ink shadow-[0_1px_2px_rgba(16,24,40,0.04)]'
                      : 'border-transparent text-muted hover:bg-surface hover:text-ink',
                  )}
                >
                  {aba.rotulo}
                  <span
                    className={cn(
                      'tabular-nums',
                      ativo ? 'text-ink-soft' : 'text-muted',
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
        {/* O estado e a ordenação viajam escondidos: buscar dentro de um recorte
            não deve jogar a pessoa de volta para "Todos". */}
        {filtro.estado ? <input type="hidden" name="estado" value={filtro.estado} /> : null}
        <input type="hidden" name="ordenar" value={filtro.ordenarPor} />
        <input type="hidden" name="direcao" value={filtro.direcao} />

        <div className="min-w-0 flex-1 space-y-1 sm:max-w-sm">
          <label htmlFor="busca-inventario" className="block text-xs font-medium text-muted">
            Buscar
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute inset-y-0 left-3 my-auto h-4 w-4 text-muted"
              aria-hidden="true"
            />
            <input
              id="busca-inventario"
              name="busca"
              type="search"
              defaultValue={filtro.busca}
              maxLength={LIMITES_INVENTARIO.busca}
              placeholder="Empresa, ambiente, domínio, IP ou instância"
              className="h-10 w-full rounded-md border border-line-strong bg-surface pl-9 pr-3 text-[0.9375rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out placeholder:text-muted/90 hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="tipo-inventario" className="block text-xs font-medium text-muted">
            Tipo
          </label>
          <select
            id="tipo-inventario"
            name="tipo"
            defaultValue={filtro.tipo ?? ''}
            className="h-10 rounded-md border border-line-strong bg-surface px-2 text-[0.9375rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15"
          >
            <option value="">Todos</option>
            {TIPOS_AMBIENTE.map((tipo) => (
              <option key={tipo} value={tipo}>
                {ROTULO_TIPO_AMBIENTE[tipo]}
              </option>
            ))}
          </select>
        </div>

        <Botao type="submit" tamanho="md">
          Buscar
        </Botao>

        {inventarioSemRecorte(filtro) ? null : (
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
 * Inventário vazio.
 *
 * Diz qual dos vazios é, porque a saída é diferente em cada um: nenhum ambiente
 * cadastrado na plataforma (o trabalho é cadastrar a configuração do cliente),
 * ou recorte sem resultado. Um texto só para os dois mandaria metade das
 * pessoas para o lugar errado.
 */
function Vazio({
  filtro,
  inventarioInteiroVazio,
}: {
  filtro: FiltroInventario;
  inventarioInteiroVazio: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-sunken text-muted">
        <ServerCog className="h-5 w-5" aria-hidden="true" />
      </span>

      {inventarioInteiroVazio ? (
        <>
          <p className="text-[0.9375rem] font-medium text-ink">Nenhum ambiente no inventário</p>
          <p className="max-w-md text-sm leading-relaxed text-muted">
            O ambiente entra aqui depois que a configuração de infraestrutura do cliente é
            registrada: provedor, modelo de cobrança e vigência. Enquanto nada estiver registrado,
            esta tela fica vazia de verdade — ela não estima nem supõe nenhum ambiente.
          </p>
          <Link
            href="/admin/clientes"
            className="text-sm font-medium text-coral-text underline-offset-4 hover:underline"
          >
            Ver a carteira de clientes
          </Link>
        </>
      ) : (
        <>
          <p className="text-[0.9375rem] font-medium text-ink">Nenhum ambiente neste recorte</p>
          <p className="max-w-md text-sm leading-relaxed text-muted">
            {filtro.busca
              ? 'Tente um termo mais curto, ou confira o domínio. Para ver o inventário inteiro, use “Limpar recorte” acima.'
              : 'Há ambientes no inventário, mas nenhum neste estado e tipo. Volte para “Todos” na faixa acima.'}
          </p>
        </>
      )}
    </div>
  );
}

function Paginacao({ pagina, filtro, caminho }: InfraInventarioProps) {
  const anterior = pagina.pagina > 1;
  const proxima = pagina.pagina < pagina.paginas;
  const classe =
    'inline-flex h-9 items-center gap-1 rounded-md border border-line-strong bg-surface px-3 text-[0.8125rem] font-medium text-ink transition-colors duration-150 hover:border-ink/25 hover:bg-surface-sunken';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-3 py-3 sm:px-4">
      <p className="text-[0.8125rem] text-muted">
        {pagina.total === 0 ? (
          'Nenhum ambiente'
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
          {anterior ? (
            <Link
              href={urlDoInventario({ ...filtro, pagina: pagina.pagina - 1 }, caminho)}
              className={classe}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              Anterior
            </Link>
          ) : null}
          {proxima ? (
            <Link
              href={urlDoInventario({ ...filtro, pagina: pagina.pagina + 1 }, caminho)}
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
 * O inventário de ambientes (seção 6.7).
 *
 * Tabela no desktop e cartões no celular, como a carteira e a fila — não uma
 * tabela que rola na horizontal no celular. O cartão mostra as informações que
 * decidem o que fazer com a linha (empresa, ambiente, estado, endereço) e o
 * resto fica em texto secundário.
 */
export function InfraInventario({ pagina, filtro, caminho }: InfraInventarioProps) {
  const inventarioInteiroVazio =
    filtro.busca === '' && filtro.tipo === null && pagina.porEstado.every((e) => e.total === 0);

  return (
    <div className="space-y-4">
      <Recorte pagina={pagina} filtro={filtro} caminho={caminho} />

      {pagina.total === 0 ? (
        <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <Vazio filtro={filtro} inventarioInteiroVazio={inventarioInteiroVazio} />
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          {/* Desktop. `overflow-x-auto` aqui, e não no container externo, para o
              recorte arredondado continuar no lugar. */}
          <div className="hidden overflow-x-auto xl:block">
            <table className="w-full min-w-[72rem] border-collapse text-[0.8125rem]">
              <caption className="sr-only">
                Ambientes, {pagina.primeiro} a {pagina.ultimo} de {pagina.total}, ordenados por{' '}
                {rotuloDaOrdenacaoInventario(filtro.ordenarPor)}
              </caption>
              <thead className="border-b border-line bg-surface-sunken/60 text-xs uppercase tracking-wide">
                <tr>
                  <CabecalhoOrdenavel chave="empresa" filtro={filtro} caminho={caminho} />
                  <CabecalhoOrdenavel chave="ambiente" filtro={filtro} caminho={caminho} />
                  <CabecalhoOrdenavel chave="estado" filtro={filtro} caminho={caminho} />
                  <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                    Provedor e instância
                  </th>
                  <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                    Domínio e IP
                  </th>
                  <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                    Serviços
                  </th>
                  <CabecalhoOrdenavel chave="atualizacao" filtro={filtro} caminho={caminho} />
                  <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                    Responsável e janela
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {pagina.linhas.map((linha) => (
                  <tr
                    key={linha.id}
                    className="align-top transition-colors duration-150 hover:bg-surface-sunken/50"
                  >
                    <td className="max-w-[18rem] px-3 py-2.5">
                      <Empresa linha={linha} />
                    </td>
                    <td className="max-w-[12rem] px-3 py-2.5">
                      <Ambiente linha={linha} />
                    </td>
                    <td className="px-3 py-2.5">
                      <Etiqueta
                        tom={tomDoEstadoAmbiente(linha.status)}
                        descricao={DESCRICAO_STATUS_AMBIENTE[linha.status]}
                      >
                        {linha.rotuloStatus}
                      </Etiqueta>
                    </td>
                    <td className="max-w-[12rem] px-3 py-2.5 text-ink-soft">
                      <Local linha={linha} />
                    </td>
                    <td className="max-w-[14rem] px-3 py-2.5 text-ink-soft">
                      <Endereco linha={linha} />
                    </td>
                    <td className="max-w-[14rem] px-3 py-2.5">
                      <Servicos linha={linha} />
                    </td>
                    <td className="max-w-[10rem] px-3 py-2.5 text-ink-soft">
                      <Versao linha={linha} />
                    </td>
                    <td className="max-w-[13rem] px-3 py-2.5 text-ink-soft">
                      <p className="truncate" title={linha.responsavelNome ?? undefined}>
                        <Dado>{linha.responsavelNome}</Dado>
                      </p>
                      <Janela linha={linha} resumida />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Celular, tablet e desktop estreito */}
          <ul className="divide-y divide-line xl:hidden">
            {pagina.linhas.map((linha) => (
              <li key={linha.id} className="space-y-2 px-3 py-3 sm:px-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <Ambiente linha={linha} />
                    <Empresa linha={linha} />
                  </div>
                  <Etiqueta
                    tom={tomDoEstadoAmbiente(linha.status)}
                    descricao={DESCRICAO_STATUS_AMBIENTE[linha.status]}
                    className="mt-0.5 shrink-0"
                  >
                    {linha.rotuloStatus}
                  </Etiqueta>
                </div>

                <dl className="grid gap-x-4 gap-y-1 text-xs text-muted sm:grid-cols-2">
                  <div className="min-w-0">
                    <dt className="text-muted">Provedor e instância</dt>
                    <dd className="min-w-0 text-ink-soft">
                      <Local linha={linha} />
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted">Domínio e IP</dt>
                    <dd className="min-w-0 text-ink-soft">
                      <Endereco linha={linha} />
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted">Versão</dt>
                    <dd className="min-w-0 text-ink-soft">
                      <Versao linha={linha} />
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted">Responsável</dt>
                    <dd className="min-w-0 truncate text-ink-soft">
                      <Dado>{linha.responsavelNome}</Dado>
                    </dd>
                  </div>
                  <div className="min-w-0 sm:col-span-2">
                    <dt className="text-muted">Serviços</dt>
                    <dd className="min-w-0">
                      <Servicos linha={linha} />
                    </dd>
                  </div>
                  <div className="min-w-0 sm:col-span-2">
                    <dt className="text-muted">Janela de manutenção</dt>
                    <dd className="min-w-0">
                      <Janela linha={linha} />
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>

          <Paginacao pagina={pagina} filtro={filtro} caminho={caminho} />
        </div>
      )}
    </div>
  );
}

/** As ordenações que a tela oferece fora da tabela (no celular não há cabeçalho). */
export function OrdenarInventarioPor({
  filtro,
  caminho,
}: {
  filtro: FiltroInventario;
  caminho: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 xl:hidden">
      <span className="text-xs font-medium text-muted">Ordenar por</span>
      {CHAVES_ORDENACAO_INVENTARIO.map((chave) => {
        const ativo = filtro.ordenarPor === chave;
        const proxima = ativo && filtro.direcao === 'asc' ? 'desc' : 'asc';
        return (
          <Link
            key={chave}
            href={urlDoInventario(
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
            {rotuloDaOrdenacaoInventario(chave)}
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
