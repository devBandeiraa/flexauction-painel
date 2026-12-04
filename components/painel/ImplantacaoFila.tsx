import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { ROTULO_ESTADO } from '@/lib/implantacao/estados';
import { rotaDaImplantacao, type LinhaDaLista, type ListaDeImplantacoes } from '@/lib/implantacao/implantacao';
import { cn } from '@/lib/utils';
import {
  CARTAO,
  CARTAO_TABELA,
  TABELA,
  TD,
  TH,
  THEAD,
  TR,
  VAZIO,
  VAZIO_TITULO,
} from './estilo';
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
    return <span className="text-fx-text-2">Sem checklist</span>;
  }
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="tabular-nums text-fx-text-1">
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

/**
 * O nome da empresa, que é o caminho para a ficha. Sem linha de apoio embaixo,
 * o link ocupa os 36 px de alvo sem mudar a altura da linha da tabela.
 */
function Empresa({ linha }: { linha: LinhaDaLista }) {
  return (
    <Link
      href={rotaDaImplantacao(linha.organizacaoId)}
      className="group inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-fx-sm font-semibold text-fx-text-1 underline-offset-2 transition-colors duration-150 hover:text-fx-brand-magenta hover:underline"
    >
      <span className="truncate">{linha.razaoSocial}</span>
      <ArrowRight
        aria-hidden
        className="size-3.5 shrink-0 text-fx-text-2 transition-transform duration-150 group-hover:translate-x-0.5"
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
    <div className={cn(CARTAO, VAZIO)}>
      <p className={VAZIO_TITULO}>Nenhuma empresa em implantação</p>
      <p className="max-w-prose">
        A fila mostra toda empresa que deixou de ser prospect. Assim que um interessado for ganho e
        promovido a cliente, ele aparece aqui para a implantação ser aberta.
      </p>
    </div>
  );
}

export function ImplantacaoFila({ lista }: { lista: ListaDeImplantacoes }) {
  if (lista.linhas.length === 0) return <Vazio />;

  return (
    <div className={CARTAO_TABELA}>
      {/* Desktop. `overflow-x-auto` aqui, e não no container externo, para o
          recorte arredondado continuar no lugar. */}
      {/* Tabela a partir de 1280: a 1024 sobram 718 px, pouco para estas
          colunas sem esmagar a primeira. Abaixo disso, a lista. */}
      <div className="hidden overflow-x-auto xl:block">
        <table className={cn(TABELA, 'min-w-[52rem]')}>
          <caption className="sr-only">
            Implantações dos clientes, {lista.linhas.length} no total, as não concluídas primeiro
          </caption>
          <thead className={THEAD}>
            <tr>
              <th scope="col" className={TH}>
                Empresa
              </th>
              <th scope="col" className={TH}>
                Estado
              </th>
              <th scope="col" className={TH}>
                Responsável
              </th>
              <th scope="col" className={TH}>
                Checklist
              </th>
              <th scope="col" className={TH}>
                Movimento
              </th>
            </tr>
          </thead>
          <tbody>
            {lista.linhas.map((linha) => (
              <tr key={linha.organizacaoId} className={TR}>
                <td className={cn(TD, 'w-[30%] max-w-0')}>
                  <Empresa linha={linha} />
                </td>
                <td className={TD}>
                  <EstadoDaLinha linha={linha} />
                </td>
                <td className={cn(TD, 'w-[18%] max-w-0')}>
                  {linha.responsavel ? (
                    <span className="block truncate">{linha.responsavel}</span>
                  ) : (
                    <span className="text-fx-text-2">Ninguém</span>
                  )}
                </td>
                <td className={TD}>
                  <Checklist linha={linha} />
                </td>
                {/* A data vem pronta de `listaDeImplantacoes`, que já a
                    formatou. Reformatá-la aqui seria passar texto em
                    português para `new Date`, que devolve data inválida. */}
                <td className={cn(TD, 'whitespace-nowrap tabular-nums text-fx-text-2')}>
                  {linha.atualizadoEm ?? <span>—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Celular e tablet */}
      <ul className="divide-y divide-fx-border xl:hidden">
        {lista.linhas.map((linha) => (
          <li key={linha.organizacaoId} className="space-y-1.5 px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              {/* `min-w-0` segura o `truncate` do nome: sem ele o item flex
                  nasce com a largura do conteúdo e uma razão social longa vaza
                  pela borda do cartão em 320 px. */}
              <div className="min-w-0">
                <Empresa linha={linha} />
              </div>
              <span className="mt-2 shrink-0">
                <EstadoDaLinha linha={linha} />
              </span>
            </div>
            <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] leading-4 text-fx-text-2">
              <div className="flex min-w-0 max-w-full items-center gap-1">
                <dt>Responsável</dt>
                <dd className="truncate font-medium text-fx-text-1">{linha.responsavel ?? 'ninguém'}</dd>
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
