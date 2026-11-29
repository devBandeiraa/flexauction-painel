import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { ROTULO_ESTADO } from '@/lib/implantacao/estados';
import { rotaDaImplantacao, type LinhaDaLista, type ListaDeImplantacoes } from '@/lib/implantacao/implantacao';
import { tomDoChecklist, tomDoEstadoImplantacao } from './ImplantacaoTom';

/**
 * A fila de implantações de todos os clientes (tarefa 6.15, seções 6.8 e 7).
 *
 * Componente de servidor: a tela só lê e navega, e a escrita toda mora na
 * ficha. Sem `use client` não há estado de formulário aqui, e a lista continua
 * sendo HTML que chega pronto.
 */

/**
 * O estado da linha, com a frase do que falta por baixo.
 *
 * A empresa sem implantação não recebe a etiqueta "—": ela recebe o aviso de
 * que ninguém abriu o projeto, porque é esse o caso que a fila existe para não
 * deixar passar. Dizer "—" seria a tela afirmando que não há nada a fazer.
 */
function EstadoDaLinha({ linha }: { linha: LinhaDaLista }) {
  return (
    <Etiqueta tom={tomDoEstadoImplantacao(linha.estado)}>
      {linha.estado === null ? 'Sem implantação' : ROTULO_ESTADO[linha.estado]}
    </Etiqueta>
  );
}

/**
 * O checklist em números, e o que ainda trava.
 *
 * Não é barra de progresso: "4 de 6" responde quantos faltam, e a barra só
 * responde "mais ou menos quanto". O que decide a entrada em produção é o
 * obrigatório pendente, e ele vem escrito, não desenhado.
 */
function Checklist({ linha }: { linha: LinhaDaLista }) {
  if (linha.itens === 0) {
    return <span className="text-muted">Sem checklist</span>;
  }
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="tabular-nums text-ink-soft">
        {linha.concluidos} de {linha.itens}
      </span>
      {linha.obrigatoriosPendentes > 0 ? (
        <Etiqueta tom={tomDoChecklist(linha.obrigatoriosPendentes)}>
          {linha.obrigatoriosPendentes} obrigatório
          {linha.obrigatoriosPendentes === 1 ? '' : 's'} pendente
          {linha.obrigatoriosPendentes === 1 ? '' : 's'}
        </Etiqueta>
      ) : null}
    </span>
  );
}

/** O nome da empresa, que é o caminho para a ficha. */
function Empresa({ linha }: { linha: LinhaDaLista }) {
  return (
    <Link
      href={rotaDaImplantacao(linha.organizacaoId)}
      className="group flex items-center gap-1.5 rounded-sm font-medium text-navy underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-coral/50"
    >
      <span className="truncate">{linha.razaoSocial}</span>
      <ArrowRight
        aria-hidden
        className="size-3.5 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5"
      />
    </Link>
  );
}

/**
 * O que a fila diz quando não há uma linha sequer.
 *
 * Vazio aqui não é recorte malfeito: a fila lista toda empresa que deixou de
 * ser prospect, então ela só fica vazia quando nenhuma empresa chegou lá. A
 * frase diz isso, em vez de "nenhum resultado", que mandaria a pessoa procurar
 * um filtro que esta tela não tem.
 */
function Vazio() {
  return (
    <div className="rounded-lg border border-dashed border-line-strong bg-surface-sunken/40 px-4 py-10 text-center">
      <p className="text-[0.9375rem] font-medium text-ink">Nenhuma empresa em implantação</p>
      <p className="mx-auto mt-1 max-w-prose text-sm leading-relaxed text-muted">
        A fila mostra toda empresa que deixou de ser prospect. Assim que um interessado for ganho e
        promovido a cliente, ele aparece aqui para a implantação ser aberta.
      </p>
    </div>
  );
}

export function ImplantacaoFila({ lista }: { lista: ListaDeImplantacoes }) {
  if (lista.linhas.length === 0) return <Vazio />;

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      {/* Desktop. `overflow-x-auto` aqui, e não no container externo, para o
          recorte arredondado continuar no lugar. */}
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full min-w-[52rem] border-collapse text-[0.8125rem]">
          <caption className="sr-only">
            Implantações dos clientes, {lista.linhas.length} no total, as não concluídas primeiro
          </caption>
          <thead className="border-b border-line bg-surface-sunken/60 text-xs uppercase tracking-wide">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Empresa
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Estado
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Responsável
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Checklist
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Movimento
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {lista.linhas.map((linha) => (
              <tr
                key={linha.organizacaoId}
                className="align-middle transition-colors duration-150 hover:bg-surface-sunken/50"
              >
                <td className="max-w-[24rem] px-3 py-2.5">
                  <Empresa linha={linha} />
                </td>
                <td className="px-3 py-2.5">
                  <EstadoDaLinha linha={linha} />
                </td>
                <td className="max-w-[14rem] px-3 py-2.5 text-ink-soft">
                  {linha.responsavel ? (
                    <span className="block truncate">{linha.responsavel}</span>
                  ) : (
                    <span className="text-muted">Ninguém</span>
                  )}
                </td>
                <td className="px-3 py-2.5">
                  <Checklist linha={linha} />
                </td>
                {/* A data vem pronta de `listaDeImplantacoes`, que já a
                    formatou. Reformatá-la aqui seria passar texto em
                    português para `new Date`, que devolve data inválida. */}
                <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-soft">
                  {linha.atualizadoEm ?? <span className="text-muted">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Celular e tablet */}
      <ul className="divide-y divide-line lg:hidden">
        {lista.linhas.map((linha) => (
          <li key={linha.organizacaoId} className="space-y-2 px-3 py-3 sm:px-4">
            <div className="flex items-start justify-between gap-3">
              {/* `min-w-0` segura o `truncate` do nome: sem ele o item flex
                  nasce com a largura do conteúdo e uma razão social longa vaza
                  pela borda do cartão em 320 px. */}
              <div className="min-w-0">
                <Empresa linha={linha} />
              </div>
              <span className="mt-0.5 shrink-0">
                <EstadoDaLinha linha={linha} />
              </span>
            </div>
            <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
              <div className="flex min-w-0 max-w-full items-center gap-1">
                <dt>Responsável</dt>
                <dd className="truncate text-ink-soft">{linha.responsavel ?? 'ninguém'}</dd>
              </div>
              <div className="flex min-w-0 max-w-full items-center gap-1">
                <dt className="sr-only">Checklist</dt>
                <dd className="min-w-0">
                  <Checklist linha={linha} />
                </dd>
              </div>
              {linha.atualizadoEm ? (
                <div className="flex items-center gap-1">
                  <dt>Movimento</dt>
                  <dd className="tabular-nums">{linha.atualizadoEm}</dd>
                </div>
              ) : null}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
