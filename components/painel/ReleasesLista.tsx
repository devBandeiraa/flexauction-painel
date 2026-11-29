import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { ROTULO_TIPO_RELEASE } from '@/lib/releases/estados';
import { rotaDoRelease, type LinhaDeRelease, type ListaDeReleases } from '@/lib/releases/releases';
import { tomDoTipoRelease } from './ReleaseTom';

/**
 * A lista de versões do produto (tarefa 6.16, seção 6.9).
 *
 * Componente de servidor: a tela só lê e navega, e a escrita toda mora na
 * ficha e no formulário de cadastro. Sem `use client` não há estado de
 * formulário aqui, e a lista continua sendo HTML que chega pronto.
 */

/** O número da versão, que é o caminho para a ficha. */
function Versao({ linha }: { linha: LinhaDeRelease }) {
  return (
    <Link
      href={rotaDoRelease(linha.id)}
      className="group flex items-center gap-1.5 rounded-sm font-medium tabular-nums text-navy underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-coral/50"
    >
      <span className="truncate">{linha.versao}</span>
      <ArrowRight
        aria-hidden
        className="size-3.5 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5"
      />
    </Link>
  );
}

/**
 * Publicada em que dia, ou rascunho.
 *
 * Rascunho não recebe "—": recebe a palavra, porque a diferença entre "ainda
 * não publicamos" e "não sabemos a data" é a única coisa que esta coluna
 * precisa deixar claro.
 */
function Publicacao({ linha }: { linha: LinhaDeRelease }) {
  if (linha.rascunho) {
    return <Etiqueta tom="informacao">Rascunho</Etiqueta>;
  }
  return <span className="tabular-nums text-ink-soft">{linha.publicadoEm}</span>;
}

/**
 * Onde a versão chegou.
 *
 * Em clientes, não em ambientes: a pergunta da seção 6.9 é "quais clientes
 * receberam", e um cliente com produção e homologação atualizadas é um cliente,
 * não dois. A contagem de ambientes fica na ficha, onde cabe a linha a linha.
 *
 * Falha em aberto ganha etiqueta porque é a única coisa aqui que pede ação
 * hoje; agendamento é fato, não pendência.
 */
function Cobertura({ linha }: { linha: LinhaDeRelease }) {
  if (linha.concluidos === 0 && linha.emAberto === 0 && linha.falhas === 0) {
    return <span className="text-muted">Ninguém ainda</span>;
  }
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {linha.concluidos > 0 ? (
        <span className="tabular-nums text-ink-soft">
          {linha.clientes} {linha.clientes === 1 ? 'cliente' : 'clientes'}
        </span>
      ) : null}
      {/* "em aberto", e não "agendadas": a contagem soma o que está agendado
          com o que já está executando, e chamar de agendada uma atualização em
          curso é a tela afirmando o estado errado. */}
      {linha.emAberto > 0 ? (
        <span className="tabular-nums text-muted">{linha.emAberto} em aberto</span>
      ) : null}
      {linha.falhas > 0 ? (
        <Etiqueta tom="erro">
          {linha.falhas} {linha.falhas === 1 ? 'falha' : 'falhas'}
        </Etiqueta>
      ) : null}
    </span>
  );
}

/**
 * O que a lista diz quando não há uma versão sequer.
 *
 * Vazio aqui não é recorte malfeito — esta tela não tem filtro —, então a frase
 * diz o que fazer em vez de "nenhum resultado", que mandaria a pessoa procurar
 * um filtro que não existe.
 */
function Vazio() {
  return (
    <div className="rounded-lg border border-dashed border-line-strong bg-surface-sunken/40 px-4 py-10 text-center">
      <p className="text-[0.9375rem] font-medium text-ink">Nenhuma versão cadastrada</p>
      <p className="mx-auto mt-1 max-w-prose text-sm leading-relaxed text-muted">
        Cadastre a versão com o número e o tamanho da mudança. Ela nasce como rascunho: as notas
        entram na ficha dela, e a publicação é o último passo, quando a versão está pronta para ir
        aos ambientes.
      </p>
    </div>
  );
}

export function ReleasesLista({ lista }: { lista: ListaDeReleases }) {
  if (lista.linhas.length === 0) return <Vazio />;

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      {/* Desktop. `overflow-x-auto` aqui, e não no container externo, para o
          recorte arredondado continuar no lugar. */}
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full min-w-[48rem] border-collapse text-[0.8125rem]">
          <caption className="sr-only">
            Versões do produto, {lista.linhas.length} no total, rascunho primeiro e as publicadas da
            mais recente para a mais antiga
          </caption>
          <thead className="border-b border-line bg-surface-sunken/60 text-xs uppercase tracking-wide">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Versão
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Mudança
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Publicação
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Notas
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium text-muted">
                Onde chegou
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {lista.linhas.map((linha) => (
              <tr
                key={linha.id}
                className="align-middle transition-colors duration-150 hover:bg-surface-sunken/50"
              >
                <td className="max-w-[16rem] px-3 py-2.5">
                  <Versao linha={linha} />
                  {linha.resumo ? (
                    <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">
                      {linha.resumo}
                    </p>
                  ) : null}
                </td>
                <td className="px-3 py-2.5">
                  <Etiqueta tom={tomDoTipoRelease(linha.tipo)}>
                    {ROTULO_TIPO_RELEASE[linha.tipo]}
                  </Etiqueta>
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  <Publicacao linha={linha} />
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-soft">
                  {linha.notas === 0 ? <span className="text-muted">Nenhuma</span> : linha.notas}
                </td>
                <td className="px-3 py-2.5">
                  <Cobertura linha={linha} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Celular e tablet */}
      <ul className="divide-y divide-line lg:hidden">
        {lista.linhas.map((linha) => (
          <li key={linha.id} className="space-y-2 px-3 py-3 sm:px-4">
            <div className="flex items-start justify-between gap-3">
              {/* `min-w-0` segura o `truncate` do número: sem ele o item flex
                  nasce com a largura do conteúdo e uma versão longa vaza pela
                  borda do cartão em 320 px. */}
              <div className="min-w-0">
                <Versao linha={linha} />
              </div>
              <span className="mt-0.5 shrink-0">
                <Etiqueta tom={tomDoTipoRelease(linha.tipo)}>
                  {ROTULO_TIPO_RELEASE[linha.tipo]}
                </Etiqueta>
              </span>
            </div>
            {linha.resumo ? (
              <p className="text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">
                {linha.resumo}
              </p>
            ) : null}
            <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
              <div className="flex items-center gap-1">
                <dt>Publicação</dt>
                <dd>
                  <Publicacao linha={linha} />
                </dd>
              </div>
              <div className="flex items-center gap-1">
                <dt>Notas</dt>
                <dd className="tabular-nums text-ink-soft">{linha.notas}</dd>
              </div>
              <div className="flex min-w-0 max-w-full items-center gap-1">
                <dt className="sr-only">Onde chegou</dt>
                <dd className="min-w-0">
                  <Cobertura linha={linha} />
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
