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
import {
  ABA,
  ABA_ATIVA,
  ABA_CONTAGEM,
  ABA_CONTAGEM_ATIVA,
  ABAS as FAIXA_DE_ABAS,
  CARTAO_TABELA,
  CONTROLE,
  FILTROS,
  FILTRO_PILULA,
  FILTRO_PILULA_LIVRE,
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

/** Linha secundária de uma célula: 12/16 em text-2, numa linha só. */
const LINHA_DE_APOIO = `mt-0.5 truncate ${TIPO.legenda}`;

export type InfraInventarioProps = {
  pagina: PaginaDoInventario;
  filtro: FiltroInventario;
  caminho: string;
};

/** Valor que pode faltar. Travessão e não vazio: célula vazia parece defeito. */
function Dado({ children, className }: { children: React.ReactNode; className?: string }) {
  if (children === null || children === undefined || children === '') {
    return <span className="text-fx-text-2">—</span>;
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

/**
 * A empresa dona do ambiente, com link para a ficha dela.
 *
 * Dois links empilhados, cada um com alvo de 36 px sem invadir o outro: o do
 * nome sobe 16 px pelo respiro de cima; o da responsabilidade desce 20 px pelo
 * respiro de baixo. Por isso a célula da tabela tem `pt-4 pb-5`, e a lista
 * deixa 16 px acima e 20 px abaixo deste bloco. A linha do CNPJ não corta
 * (`truncate`) porque o corte também cortaria o alvo do segundo link; ela
 * quebra, e o link desce inteiro.
 */
function Empresa({ linha }: { linha: LinhaInventario }) {
  return (
    <div className="relative min-w-0">
      <Link
        href={`/admin/clientes/${linha.organizationId}`}
        className="block truncate rounded-fx-sm font-semibold text-fx-text-1 underline-offset-2 transition-colors duration-150 after:absolute after:inset-x-0 after:-top-4 after:h-9 hover:text-fx-brand-magenta hover:underline"
        title={linha.razaoSocial}
      >
        {linha.razaoSocial}
      </Link>
      <p className={`mt-0.5 ${TIPO.legenda}`}>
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
          className="relative whitespace-nowrap rounded-fx-sm underline decoration-fx-border-strong underline-offset-2 transition-colors duration-150 after:absolute after:inset-x-0 after:-bottom-5 after:-top-0.5 hover:text-fx-text-1 hover:decoration-current"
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
      <p className="truncate font-medium text-fx-text-1" title={linha.nome}>
        {linha.nome}
      </p>
      <p className={LINHA_DE_APOIO}>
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
        {linha.regiao ? <span className="text-fx-text-2"> · {linha.regiao}</span> : null}
      </p>
      {/* O identificador da instância é o que a equipe copia para colar no
          console do provedor, então ele é selecionável e vem em dígitos
          tabulares. */}
      <p
        className={cn(LINHA_DE_APOIO, 'font-mono')}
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
      <p className={cn(LINHA_DE_APOIO, 'font-mono tabular-nums')}>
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
        className={cn(LINHA_DE_APOIO, 'tabular-nums')}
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
      <span className={TIPO.legenda}>
        Sem monitoramento integrado
      </span>
    );
  }
  if (resumo.tipo === 'normal') {
    return (
      <span className="text-[12px] leading-4 text-fx-text-1">
        Aplicação, banco, backup e monitoramento normais
      </span>
    );
  }
  if (resumo.tipo === 'parcial') {
    // Os dois lados, nesta ordem: o que está normal, e o que ninguém mediu.
    return (
      <span className="block text-[12px] leading-4 text-fx-text-1">
        {resumo.normais.join(', ')} {resumo.normais.length === 1 ? 'normal' : 'normais'}
        <span className="mt-0.5 block text-fx-text-2">Sem dado: {resumo.semDado.join(', ').toLowerCase()}</span>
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
    return <span className={TIPO.legenda}>Sem janela combinada</span>;
  }
  return (
    <span
      className={cn('block break-words text-[12px] leading-4 text-fx-text-1', resumida && 'line-clamp-2')}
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
    <div>
      {/* As abas do canvas no topo do cartão, como na carteira de clientes. */}
      <nav
        aria-label="Filtrar por estado do ambiente"
        className="overflow-x-auto pb-1 pt-1.5 [scrollbar-width:thin]"
      >
        {/* Faixa rolável no celular, e não quebra de linha: com seis atalhos a
            quebra empurrava a tabela para fora da primeira tela em 320 px. */}
        <ul className={cn(FAIXA_DE_ABAS, 'w-max min-w-full flex-nowrap px-3')}>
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
                  className={cn(ABA, 'whitespace-nowrap', ativo && ABA_ATIVA)}
                >
                  {aba.rotulo}
                  <span className={cn(ABA_CONTAGEM, ativo && ABA_CONTAGEM_ATIVA)}>
                    {aba.total}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <form method="get" action={caminho} className={cn(FILTROS, 'flex flex-wrap items-end gap-2')}>
        {/* O estado e a ordenação viajam escondidos: buscar dentro de um recorte
            não deve jogar a pessoa de volta para "Todos". */}
        {filtro.estado ? <input type="hidden" name="estado" value={filtro.estado} /> : null}
        <input type="hidden" name="ordenar" value={filtro.ordenarPor} />
        <input type="hidden" name="direcao" value={filtro.direcao} />

        {/* Linha inteira no celular: dividindo a linha com o tipo e o botão, o
            campo ficava com 80 px e cortava o próprio placeholder. */}
        <div className="min-w-0 flex-1 basis-full space-y-1.5 sm:max-w-sm sm:basis-0">
          <label htmlFor="busca-inventario" className={ROTULO}>
            Buscar
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute inset-y-0 left-3 my-auto h-4 w-4 text-fx-text-2"
              aria-hidden="true"
            />
            <input
              id="busca-inventario"
              name="busca"
              type="search"
              defaultValue={filtro.busca}
              maxLength={LIMITES_INVENTARIO.busca}
              placeholder="Empresa, ambiente, domínio, IP ou instância"
              className={cn(CONTROLE, 'pl-9')}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="tipo-inventario" className={ROTULO}>
            Tipo
          </label>
          <select
            id="tipo-inventario"
            name="tipo"
            defaultValue={filtro.tipo ?? ''}
            className={cn(CONTROLE, 'w-auto px-2.5')}
          >
            <option value="">Todos</option>
            {TIPOS_AMBIENTE.map((tipo) => (
              <option key={tipo} value={tipo}>
                {ROTULO_TIPO_AMBIENTE[tipo]}
              </option>
            ))}
          </select>
        </div>

        {/* Neutro, como o "Buscar" da carteira: a tela só lê, e os botões de
            busca de telas vizinhas têm o mesmo tom. */}
        <Botao type="submit" tamanho="md" variante="neutro">
          Buscar
        </Botao>

        {inventarioSemRecorte(filtro) ? null : (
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
    <div className={VAZIO}>
      <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-fx-pill bg-fx-bg text-fx-text-2">
        <ServerCog className="h-5 w-5" aria-hidden="true" />
      </span>

      {inventarioInteiroVazio ? (
        <>
          <p className={VAZIO_TITULO}>Nenhum ambiente no inventário</p>
          <p className="max-w-md">
            O ambiente entra aqui depois que a configuração de infraestrutura do cliente é
            registrada: provedor, modelo de cobrança e vigência. Enquanto nada estiver registrado,
            esta tela fica vazia de verdade — ela não estima nem supõe nenhum ambiente.
          </p>
          <Link href="/admin/clientes" className={cn(LINK, 'inline-flex min-h-9 items-center')}>
            Ver a carteira de clientes
          </Link>
        </>
      ) : (
        <>
          <p className={VAZIO_TITULO}>Nenhum ambiente neste recorte</p>
          <p className="max-w-md">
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
  const classe = LINK_BOTAO_SM;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-fx-border px-4 py-3">
      <p className={TIPO.legenda}>
        {pagina.total === 0 ? (
          'Nenhum ambiente'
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
    // Um cartão só, como a carteira de clientes: estados, busca e a tabela são
    // o mesmo inventário visto por partes.
    <div className={CARTAO_TABELA}>
      <Recorte pagina={pagina} filtro={filtro} caminho={caminho} />

      {pagina.total === 0 ? (
        <div>
          <Vazio filtro={filtro} inventarioInteiroVazio={inventarioInteiroVazio} />
        </div>
      ) : (
        <div>
          {/* Desktop. `overflow-x-auto` aqui, e não no container externo, para o
              recorte arredondado continuar no lugar. */}
          {/* Tabela só a partir de 1440: a 1280 sobram 974 px, e oito colunas
              não cabem sem esmagar a primeira. Abaixo disso, a lista. */}
          <div className="relative hidden overflow-x-auto min-[1440px]:block">
            <table className={cn(TABELA, 'min-w-[68rem]')}>
              <caption className="sr-only">
                Ambientes, {pagina.primeiro} a {pagina.ultimo} de {pagina.total}, ordenados por{' '}
                {rotuloDaOrdenacaoInventario(filtro.ordenarPor)}
              </caption>
              <thead className={THEAD}>
                <tr>
                  <CabecalhoOrdenavel chave="empresa" filtro={filtro} caminho={caminho} />
                  <CabecalhoOrdenavel chave="ambiente" filtro={filtro} caminho={caminho} />
                  <CabecalhoOrdenavel chave="estado" filtro={filtro} caminho={caminho} />
                  <th scope="col" className={TH}>
                    Provedor e instância
                  </th>
                  <th scope="col" className={TH}>
                    Domínio e IP
                  </th>
                  <th scope="col" className={TH}>
                    Serviços
                  </th>
                  <CabecalhoOrdenavel chave="atualizacao" filtro={filtro} caminho={caminho} />
                  <th scope="col" className={TH}>
                    Responsável e janela
                  </th>
                </tr>
              </thead>
              <tbody>
                {pagina.linhas.map((linha) => (
                  <tr key={linha.id} className={cn(TR, 'align-top')}>
                    <td className={cn(TD, 'w-[20%] max-w-0 pt-4 pb-5')}>
                      <Empresa linha={linha} />
                    </td>
                    <td className={cn(TD, 'w-[12%] max-w-0 pt-4 pb-5')}>
                      <Ambiente linha={linha} />
                    </td>
                    <td className={cn(TD, 'pt-4 pb-5')}>
                      <Etiqueta
                        tom={tomDoEstadoAmbiente(linha.status)}
                        descricao={DESCRICAO_STATUS_AMBIENTE[linha.status]}
                      >
                        {linha.rotuloStatus}
                      </Etiqueta>
                    </td>
                    <td className={cn(TD, 'w-[12%] max-w-0 pt-4 pb-5')}>
                      <Local linha={linha} />
                    </td>
                    <td className={cn(TD, 'w-[13%] max-w-0 pt-4 pb-5')}>
                      <Endereco linha={linha} />
                    </td>
                    <td className={cn(TD, 'max-w-[14rem] pt-4 pb-5')}>
                      <Servicos linha={linha} />
                    </td>
                    <td className={cn(TD, 'w-[9%] max-w-0 pt-4 pb-5')}>
                      <Versao linha={linha} />
                    </td>
                    <td className={cn(TD, 'w-[11%] max-w-0 pt-4 pb-5')}>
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
          <ul className="divide-y divide-fx-border min-[1440px]:hidden">
            {pagina.linhas.map((linha) => (
              <li key={linha.id} className="space-y-2.5 px-4 py-3.5 text-[13px] leading-[18px]">
                <div className="flex items-start justify-between gap-3 pb-2.5">
                  <div className="min-w-0 space-y-4">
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

                <dl className="grid gap-x-4 gap-y-2 text-[12px] leading-4 text-fx-text-2 sm:grid-cols-2">
                  <div className="min-w-0">
                    <dt className="text-fx-text-2">Provedor e instância</dt>
                    <dd className="min-w-0 text-[13px] leading-[18px] text-fx-text-1">
                      <Local linha={linha} />
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-fx-text-2">Domínio e IP</dt>
                    <dd className="min-w-0 text-[13px] leading-[18px] text-fx-text-1">
                      <Endereco linha={linha} />
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-fx-text-2">Versão</dt>
                    <dd className="min-w-0 text-[13px] leading-[18px] text-fx-text-1">
                      <Versao linha={linha} />
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-fx-text-2">Responsável</dt>
                    <dd className="min-w-0 truncate text-[13px] leading-[18px] text-fx-text-1">
                      <Dado>{linha.responsavelNome}</Dado>
                    </dd>
                  </div>
                  <div className="min-w-0 sm:col-span-2">
                    <dt className="text-fx-text-2">Serviços</dt>
                    <dd className="mt-0.5 min-w-0">
                      <Servicos linha={linha} />
                    </dd>
                  </div>
                  <div className="min-w-0 sm:col-span-2">
                    <dt className="text-fx-text-2">Janela de manutenção</dt>
                    <dd className="mt-0.5 min-w-0">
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
    <div className="flex flex-wrap items-center gap-1.5 min-[1440px]:hidden">
      <span className="mr-1 text-[12px] font-medium leading-4 text-fx-text-2">Ordenar por</span>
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
              FILTRO_PILULA,
              'gap-1',
              ativo
                ? 'border-transparent bg-fx-brand-magenta-soft text-fx-brand-magenta'
                : FILTRO_PILULA_LIVRE,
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
