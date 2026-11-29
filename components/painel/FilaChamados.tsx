import * as React from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, LifeBuoy } from 'lucide-react';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { cn } from '@/lib/utils';
import {
  CHAVES_ORDENACAO_FILA,
  ROTULO_SITUACAO_FILA,
  SITUACOES_FILA,
  filaSemRecorte,
  rotuloDaOrdenacaoFila,
  urlDaFila,
  type ChaveOrdenacaoFila,
  type FiltroFila,
  type LinhaDaFila,
  type PaginaDaFila,
} from '@/lib/suporte/fila';
import { PRIORIDADES_TICKET, ROTULO_PRIORIDADE } from '@/lib/suporte/estados';
import { SEM_RESPONSAVEL } from '@/lib/suporte/fila-tipos';
import { ROTULO_SITUACAO_SLA } from '@/lib/suporte/sla';
import { tomDaPrioridade, tomDoSla, tomDoStatusTicket } from './SuporteTom';

export type FilaChamadosProps = {
  pagina: PaginaDaFila;
  filtro: FiltroFila;
  caminho: string;
};

/** Valor que pode faltar. Travessão e não vazio: célula vazia parece defeito. */
function Dado({ children }: { children: React.ReactNode }) {
  if (children === null || children === undefined || children === '') {
    return <span className="text-muted">—</span>;
  }
  return <>{children}</>;
}

/**
 * Um `<select>` do filtro.
 *
 * Mesmo desenho e mesma altura do filtro da fila de interessados: são quatro
 * controles numa barra, e a altura de campo de cadastro empurraria a primeira
 * linha da lista para fora da tela.
 */
function CampoFiltro({
  id,
  rotulo,
  name,
  valor,
  opcoes,
  rotuloVazio,
}: {
  id: string;
  rotulo: string;
  name: string;
  valor: string;
  opcoes: readonly { valor: string; rotulo: string }[];
  rotuloVazio: string;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="block text-xs font-medium text-muted">
        {rotulo}
      </label>
      <select
        id={id}
        name={name}
        defaultValue={valor}
        className="h-9 w-full rounded-md border border-line-strong bg-surface px-2.5 text-[0.8125rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15"
      >
        <option value="">{rotuloVazio}</option>
        {opcoes.map((o) => (
          <option key={o.valor} value={o.valor}>
            {o.rotulo}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Filtros da fila, como formulário `GET`.
 *
 * `GET` e não ação de servidor: o estado do filtro é a URL. Isso dá de graça o
 * que a equipe usa todo dia — recarregar sem perder o recorte, voltar no
 * histórico, mandar o link do "sem responsável" para alguém. Sem JavaScript
 * nenhum, a tela funciona igual.
 */
function FiltrosDaFila({ pagina, filtro, caminho }: FilaChamadosProps) {
  return (
    <form
      method="get"
      action={caminho}
      className="rounded-lg border border-line bg-surface p-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-4"
    >
      {/* A ordenação viaja escondida: trocar o filtro não deve devolver a
          pessoa à ordem padrão. A página, ao contrário, volta para a primeira:
          a página 4 do recorte anterior não significa nada no recorte novo. */}
      <input type="hidden" name="ordenar" value={filtro.ordenarPor} />
      <input type="hidden" name="direcao" value={filtro.direcao} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <CampoFiltro
          id="filtro-situacao"
          name="situacao"
          rotulo="Situação"
          valor={filtro.situacao}
          rotuloVazio="Em aberto"
          opcoes={SITUACOES_FILA.filter((s) => s !== 'ABERTOS').map((s) => ({
            valor: s,
            rotulo: ROTULO_SITUACAO_FILA[s],
          }))}
        />
        <CampoFiltro
          id="filtro-prioridade"
          name="prioridade"
          rotulo="Prioridade"
          valor={filtro.prioridade ?? ''}
          rotuloVazio="Qualquer"
          opcoes={[
            { valor: 'SEM', rotulo: 'Sem classificação' },
            ...PRIORIDADES_TICKET.map((p) => ({ valor: p, rotulo: ROTULO_PRIORIDADE[p] })),
          ]}
        />
        <CampoFiltro
          id="filtro-responsavel"
          name="responsavel"
          rotulo="Responsável"
          valor={filtro.responsavel ?? ''}
          rotuloVazio="Qualquer"
          opcoes={[
            { valor: SEM_RESPONSAVEL, rotulo: 'Ninguém pegou' },
            ...pagina.responsaveis.map((r) => ({
              valor: r.id,
              rotulo: `${r.nome} (${r.abertos})`,
            })),
          ]}
        />
        <CampoFiltro
          id="filtro-cliente"
          name="cliente"
          rotulo="Cliente"
          valor={filtro.cliente ?? ''}
          rotuloVazio="Toda a carteira"
          opcoes={pagina.clientes.map((c) => ({
            valor: c.id,
            rotulo: `${c.razaoSocial} (${c.abertos})`,
          }))}
        />
      </div>

      <div className="mt-3 flex items-center justify-between gap-3">
        <button
          type="submit"
          className="inline-flex h-9 items-center rounded-md bg-coral-deep px-4 text-[0.8125rem] font-medium text-white transition-colors duration-150 hover:bg-[hsl(var(--coral-text))]"
        >
          Aplicar
        </button>
        {filaSemRecorte(filtro) ? null : (
          <Link
            href={caminho}
            className="text-[0.8125rem] font-medium text-coral-text underline-offset-4 hover:underline"
          >
            Limpar o recorte
          </Link>
        )}
      </div>
    </form>
  );
}

/** Cabeçalho que ordena. Link, não botão: muda a URL, e a URL é o estado. */
function CabecalhoOrdenavel({
  chave,
  filtro,
  caminho,
  className,
}: {
  chave: ChaveOrdenacaoFila;
  filtro: FiltroFila;
  caminho: string;
  className?: string;
}) {
  const ativo = filtro.ordenarPor === chave;
  const proximaDirecao = ativo && filtro.direcao === 'asc' ? 'desc' : 'asc';
  const href = urlDaFila(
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
        {rotuloDaOrdenacaoFila(chave)}
        {ativo ? (
          <Seta className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <span className="sr-only">, ordenar</span>
        )}
      </Link>
    </th>
  );
}

/** O prazo, dito em texto. Sem política, diz que não há — nunca um número. */
function PrazoDaLinha({ linha }: { linha: LinhaDaFila }) {
  // Só a etiqueta, sem o motivo por extenso: na lista, o motivo é a mesma
  // frase em todas as linhas sem prazo, e repetida quinze vezes ela vira ruído
  // que empurra para baixo as linhas que **têm** prazo. O motivo fica no
  // detalhe, onde há uma linha só e espaço para explicá-lo. Medido na captura.
  if (!linha.sla.definido) {
    return <Etiqueta tom="neutro">SLA não definido</Etiqueta>;
  }

  const { primeiraResposta, resolucao, situacao } = linha.sla;

  return (
    <div className="min-w-0 space-y-1">
      <Etiqueta tom={tomDoSla(situacao)} descricao={ROTULO_SITUACAO_SLA[situacao]}>
        {ROTULO_SITUACAO_SLA[situacao]}
      </Etiqueta>
      <p className="text-xs leading-relaxed text-muted">
        1ª resposta: {primeiraResposta.frase}
        <br />
        Resolução: {resolucao.frase}
      </p>
    </div>
  );
}

function Prioridade({ linha }: { linha: LinhaDaFila }) {
  if (linha.prioridade === null) {
    return (
      <div className="min-w-0">
        <Etiqueta tom="informacao">A classificar</Etiqueta>
        {linha.prioridadeSugeridaRotulo ? (
          <p className="mt-1 text-xs text-muted">
            Cliente pediu {linha.prioridadeSugeridaRotulo.toLowerCase()}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="min-w-0">
      <Etiqueta tom={tomDaPrioridade(linha.prioridade)}>{linha.prioridadeRotulo}</Etiqueta>
      {linha.prioridadeDivergente ? (
        <p className="mt-1 text-xs text-muted">
          Cliente pediu {linha.prioridadeSugeridaRotulo?.toLowerCase()}
        </p>
      ) : null}
    </div>
  );
}

function Protocolo({ linha, caminho }: { linha: LinhaDaFila; caminho: string }) {
  return (
    <div className="min-w-0">
      <Link
        href={`${caminho}/${linha.id}`}
        className="block rounded font-medium text-ink underline-offset-4 transition-colors duration-150 hover:text-coral-text hover:underline"
      >
        <span className="tabular-nums">{linha.codigo}</span>
      </Link>
      <p className="truncate text-xs text-muted" title={linha.assunto}>
        {linha.assunto}
      </p>
    </div>
  );
}

function Empresa({ linha }: { linha: LinhaDaFila }) {
  return (
    <div className="min-w-0">
      <p className="truncate font-medium text-ink" title={linha.razaoSocial}>
        {linha.razaoSocial}
      </p>
      <p className="truncate text-xs text-muted">
        {linha.cnpjFormatado ? (
          <span className="tabular-nums">{linha.cnpjFormatado}</span>
        ) : (
          'CNPJ não informado'
        )}
        <span> · {linha.categoriaRotulo}</span>
      </p>
    </div>
  );
}

/** O que a fila mostra quando não tem linha. Ensina o recorte, não "vazio". */
function FilaVazia({ filtro, caminho }: { filtro: FiltroFila; caminho: string }) {
  const semRecorte = filaSemRecorte(filtro);

  return (
    <div className="rounded-lg border border-dashed border-line-strong bg-surface-sunken/40 px-5 py-10 text-center">
      <LifeBuoy className="mx-auto h-6 w-6 text-muted" aria-hidden="true" />
      <p className="mt-3 text-sm font-medium text-ink">
        {semRecorte ? 'Nenhum chamado em aberto' : 'Nenhum chamado neste recorte'}
      </p>
      <p className="mx-auto mt-1 max-w-prose text-[0.8125rem] leading-relaxed text-muted">
        {semRecorte
          ? 'Quando uma empresa abrir um chamado na Central, ele aparece aqui para a equipe classificar e atender.'
          : 'O recorte atual não tem chamado. Os chamados encerrados ficam fora de “Em aberto”.'}
      </p>
      {semRecorte ? null : (
        <Link
          href={caminho}
          className="mt-4 inline-flex text-[0.8125rem] font-medium text-coral-text underline-offset-4 hover:underline"
        >
          Ver a fila em aberto
        </Link>
      )}
    </div>
  );
}

function Paginacao({ pagina, filtro, caminho }: FilaChamadosProps) {
  if (pagina.paginas <= 1) return null;

  const anterior = urlDaFila({ ...filtro, pagina: pagina.pagina - 1 }, caminho);
  const proxima = urlDaFila({ ...filtro, pagina: pagina.pagina + 1 }, caminho);
  const temAnterior = pagina.pagina > 1;
  const temProxima = pagina.pagina < pagina.paginas;

  const classe =
    'inline-flex h-9 items-center gap-1 rounded-md border border-line-strong bg-surface px-3 text-[0.8125rem] font-medium text-ink transition-colors duration-150 hover:bg-surface-sunken';

  return (
    <nav aria-label="Páginas da fila" className="flex items-center justify-between gap-3">
      {temAnterior ? (
        <Link href={anterior} className={classe} rel="prev">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          Anterior
        </Link>
      ) : (
        <span className={cn(classe, 'cursor-not-allowed opacity-50')} aria-disabled="true">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          Anterior
        </span>
      )}

      <p className="text-xs tabular-nums text-muted">
        Página {pagina.pagina} de {pagina.paginas}
      </p>

      {temProxima ? (
        <Link href={proxima} className={classe} rel="next">
          Próxima
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      ) : (
        <span className={cn(classe, 'cursor-not-allowed opacity-50')} aria-disabled="true">
          Próxima
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </span>
      )}
    </nav>
  );
}

/**
 * A fila central de chamados (seção 6.8; tarefa 6.13).
 *
 * Tabela em telas largas e cartão empilhado no celular — a mesma divisão do
 * inventário, e pelo mesmo motivo: seis colunas em 390 px viram seis colunas
 * ilegíveis, e rolagem horizontal em tela de operação esconde justamente a
 * coluna que a pessoa foi procurar. O `overflow-x-auto` fica no bloco da
 * tabela, não na página.
 *
 * O prazo de SLA aparece em **texto** ("faltam 2 h 10 min"), e a cor só
 * reforça: etiqueta lida de relance precisa sobreviver a monitor ruim e a
 * daltonismo.
 */
export function FilaChamados({ pagina, filtro, caminho }: FilaChamadosProps) {
  return (
    <div className="space-y-4">
      <FiltrosDaFila pagina={pagina} filtro={filtro} caminho={caminho} />

      {pagina.itens.length === 0 ? (
        <FilaVazia filtro={filtro} caminho={caminho} />
      ) : (
        <>
          {/* Desktop. */}
          <div className="hidden overflow-x-auto xl:block">
            <table className="w-full min-w-[64rem] border-separate border-spacing-0 text-sm">
              <caption className="sr-only">
                Chamados de todos os clientes, com prazo de SLA, prioridade, responsável e estado
              </caption>
              <thead>
                <tr className="border-b border-line">
                  <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                    Protocolo
                  </th>
                  <CabecalhoOrdenavel chave="empresa" filtro={filtro} caminho={caminho} />
                  <CabecalhoOrdenavel chave="prioridade" filtro={filtro} caminho={caminho} />
                  <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                    Prazo
                  </th>
                  <CabecalhoOrdenavel chave="estado" filtro={filtro} caminho={caminho} />
                  <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                    Responsável
                  </th>
                  <CabecalhoOrdenavel chave="abertura" filtro={filtro} caminho={caminho} />
                </tr>
              </thead>
              <tbody>
                {pagina.itens.map((linha) => (
                  <tr
                    key={linha.id}
                    className="border-b border-line/70 align-top transition-colors duration-150 hover:bg-surface-sunken/50"
                  >
                    <td className="max-w-[16rem] px-3 py-3">
                      <Protocolo linha={linha} caminho={caminho} />
                    </td>
                    <td className="max-w-[16rem] px-3 py-3">
                      <Empresa linha={linha} />
                    </td>
                    <td className="px-3 py-3">
                      <Prioridade linha={linha} />
                    </td>
                    <td className="max-w-[14rem] px-3 py-3">
                      <PrazoDaLinha linha={linha} />
                    </td>
                    <td className="px-3 py-3">
                      <Etiqueta tom={tomDoStatusTicket(linha.status)}>{linha.statusRotulo}</Etiqueta>
                      {linha.comentariosInternos > 0 ? (
                        <p className="mt-1 text-xs text-muted">
                          {linha.comentariosInternos}{' '}
                          {linha.comentariosInternos === 1 ? 'nota interna' : 'notas internas'}
                        </p>
                      ) : null}
                    </td>
                    <td className="max-w-[12rem] px-3 py-3">
                      <p className="truncate text-ink">
                        <Dado>{linha.responsavel}</Dado>
                      </p>
                      {linha.responsavel === null ? (
                        <p className="mt-0.5 text-xs text-muted">Ninguém pegou</p>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-xs tabular-nums text-muted">
                      {linha.abertoEm}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Celular e telas médias. */}
          <ul className="space-y-3 xl:hidden">
            {pagina.itens.map((linha) => (
              <li
                key={linha.id}
                className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <Protocolo linha={linha} caminho={caminho} />
                  <Etiqueta tom={tomDoStatusTicket(linha.status)}>{linha.statusRotulo}</Etiqueta>
                </div>

                <div className="mt-3 space-y-3 border-t border-line pt-3">
                  <Empresa linha={linha} />
                  <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
                    <Prioridade linha={linha} />
                    <PrazoDaLinha linha={linha} />
                  </div>
                  <p className="text-xs leading-relaxed text-muted">
                    {linha.responsavel === null
                      ? 'Ninguém pegou'
                      : `Responsável: ${linha.responsavel}`}
                    <br />
                    Aberto em <span className="tabular-nums">{linha.abertoEm}</span>
                  </p>
                </div>
              </li>
            ))}
          </ul>

          <Paginacao pagina={pagina} filtro={filtro} caminho={caminho} />
        </>
      )}
    </div>
  );
}
