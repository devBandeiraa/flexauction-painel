import * as React from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, LifeBuoy } from 'lucide-react';
import { Botao } from '@/components/ui/Botao';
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
import {
  CARTAO_TABELA,
  CONTROLE,
  FILTROS,
  LINK,
  LINK_BOTAO_SM,
  NOTA,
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

/** Texto secundário de 12 px numa célula ou no cartão do celular. */
const SECUNDARIO = 'text-[12px] leading-4 text-fx-text-2';

export type FilaChamadosProps = {
  pagina: PaginaDaFila;
  filtro: FiltroFila;
  caminho: string;
};

/** Valor que pode faltar. Travessão e não vazio: célula vazia parece defeito. */
function Dado({ children }: { children: React.ReactNode }) {
  if (children === null || children === undefined || children === '') {
    return <span className="text-fx-text-2">—</span>;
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
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={id} className={ROTULO}>
        {rotulo}
      </label>
      <select id={id} name={name} defaultValue={valor} className={cn(CONTROLE, 'px-2.5')}>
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
    <form method="get" action={caminho} className={FILTROS}>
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

      {/* Neutro, como o "Buscar" da carteira e o "Aplicar" do financeiro: o
          filtro não é a ação principal da tela. */}
      <div className="mt-3 flex items-center justify-between gap-3">
        <Botao type="submit" tamanho="md" variante="neutro">
          Aplicar
        </Botao>
        {filaSemRecorte(filtro) ? null : (
          <Link
            href={caminho}
            className="inline-flex h-[38px] items-center rounded-fx-md px-2.5 text-[13px] font-medium text-fx-text-2 underline-offset-2 transition-colors duration-150 hover:text-fx-text-1 hover:underline"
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
      <p className={NOTA}>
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
          <p className={cn('mt-1', SECUNDARIO)}>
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
        <p className={cn('mt-1', SECUNDARIO)}>
          Cliente pediu {linha.prioridadeSugeridaRotulo?.toLowerCase()}
        </p>
      ) : null}
    </div>
  );
}

function Protocolo({ linha, caminho }: { linha: LinhaDaFila; caminho: string }) {
  return (
    // Alvo de 36 px: o `after` sobe pelo respiro de cima e para antes do assunto.
    <div className="relative min-w-0">
      <Link
        href={`${caminho}/${linha.id}`}
        className="block rounded-fx-sm font-semibold text-fx-text-1 underline-offset-2 transition-colors duration-150 after:absolute after:inset-x-0 after:-top-4 after:h-9 hover:text-fx-brand-magenta hover:underline"
      >
        <span className="whitespace-nowrap tabular-nums">{linha.codigo}</span>
      </Link>
      <p className={cn('mt-0.5 truncate', SECUNDARIO)} title={linha.assunto}>
        {linha.assunto}
      </p>
    </div>
  );
}

function Empresa({ linha }: { linha: LinhaDaFila }) {
  return (
    <div className="min-w-0">
      <p className="truncate font-medium text-fx-text-1" title={linha.razaoSocial}>
        {linha.razaoSocial}
      </p>
      <p className={cn('mt-0.5 truncate', SECUNDARIO)}>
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
    <div className={VAZIO}>
      <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-fx-pill bg-fx-bg text-fx-text-2">
        <LifeBuoy className="h-5 w-5" aria-hidden="true" />
      </span>
      <p className={VAZIO_TITULO}>
        {semRecorte ? 'Nenhum chamado em aberto' : 'Nenhum chamado neste recorte'}
      </p>
      <p className="max-w-prose">
        {semRecorte
          ? 'Quando uma empresa abrir um chamado na Central, ele aparece aqui para a equipe classificar e atender.'
          : 'O recorte atual não tem chamado. Os chamados encerrados ficam fora de “Em aberto”.'}
      </p>
      {semRecorte ? null : (
        <Link href={caminho} className={cn(LINK, 'inline-flex min-h-9 items-center')}>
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

  const classe = LINK_BOTAO_SM;
  // O fim da lista fica no lugar, apagado: o botão que não leva a lugar nenhum
  // segura a posição do outro, que é onde a pessoa já está com o cursor.
  const desligado = cn(classe, 'cursor-not-allowed opacity-55 hover:bg-fx-surface');

  return (
    <nav
      aria-label="Páginas da fila"
      className="flex items-center justify-between gap-3 border-t border-fx-border px-4 py-3"
    >
      {temAnterior ? (
        <Link href={anterior} className={classe} rel="prev">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          Anterior
        </Link>
      ) : (
        <span className={desligado} aria-disabled="true">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          Anterior
        </span>
      )}

      <p className={cn(TIPO.legenda, 'tabular-nums')}>
        Página {pagina.pagina} de {pagina.paginas}
      </p>

      {temProxima ? (
        <Link href={proxima} className={classe} rel="next">
          Próxima
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      ) : (
        <span className={desligado} aria-disabled="true">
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
    // Um cartão só, como a carteira de clientes: filtro, tabela e paginação
    // são o mesmo recorte visto por partes.
    <div className={CARTAO_TABELA}>
      <FiltrosDaFila pagina={pagina} filtro={filtro} caminho={caminho} />

      {pagina.itens.length === 0 ? (
        <FilaVazia filtro={filtro} caminho={caminho} />
      ) : (
        <>
          {/* Desktop. */}
          <div className="relative hidden overflow-x-auto xl:block">
            <table className={cn(TABELA, 'min-w-[60rem]')}>
              <caption className="sr-only">
                Chamados de todos os clientes, com prazo de SLA, prioridade, responsável e estado
              </caption>
              <thead className={THEAD}>
                <tr>
                  <th scope="col" className={TH}>
                    Protocolo
                  </th>
                  <CabecalhoOrdenavel chave="empresa" filtro={filtro} caminho={caminho} />
                  <CabecalhoOrdenavel chave="prioridade" filtro={filtro} caminho={caminho} />
                  <th scope="col" className={TH}>
                    Prazo
                  </th>
                  <CabecalhoOrdenavel chave="estado" filtro={filtro} caminho={caminho} />
                  <th scope="col" className={TH}>
                    Responsável
                  </th>
                  <CabecalhoOrdenavel chave="abertura" filtro={filtro} caminho={caminho} />
                </tr>
              </thead>
              <tbody>
                {pagina.itens.map((linha) => (
                  <tr key={linha.id} className={cn(TR, 'align-top')}>
                    <td className={cn(TD, 'w-[15%] max-w-0 pb-3 pt-4')}>
                      <Protocolo linha={linha} caminho={caminho} />
                    </td>
                    <td className={cn(TD, 'w-[15%] max-w-0 py-3')}>
                      <Empresa linha={linha} />
                    </td>
                    <td className={cn(TD, 'py-3')}>
                      <Prioridade linha={linha} />
                    </td>
                    <td className={cn(TD, 'w-[15%] max-w-0 py-3')}>
                      <PrazoDaLinha linha={linha} />
                    </td>
                    <td className={cn(TD, 'py-3')}>
                      <Etiqueta tom={tomDoStatusTicket(linha.status)}>{linha.statusRotulo}</Etiqueta>
                      {linha.comentariosInternos > 0 ? (
                        <p className={cn('mt-1', SECUNDARIO)}>
                          {linha.comentariosInternos}{' '}
                          {linha.comentariosInternos === 1 ? 'nota interna' : 'notas internas'}
                        </p>
                      ) : null}
                    </td>
                    <td className={cn(TD, 'w-[10%] max-w-0 py-3')}>
                      <p className="truncate">
                        <Dado>{linha.responsavel}</Dado>
                      </p>
                      {linha.responsavel === null ? (
                        <p className={cn('mt-0.5', SECUNDARIO)}>Ninguém pegou</p>
                      ) : null}
                    </td>
                    <td className={cn(TD, 'whitespace-nowrap py-3 text-[12px] tabular-nums text-fx-text-2')}>
                      {linha.abertoEm}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Celular e telas médias. */}
          <ul className="divide-y divide-fx-border xl:hidden">
            {pagina.itens.map((linha) => (
              <li key={linha.id} className="px-4 py-3.5 text-[13px] leading-[18px]">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <Protocolo linha={linha} caminho={caminho} />
                  <Etiqueta tom={tomDoStatusTicket(linha.status)}>{linha.statusRotulo}</Etiqueta>
                </div>

                <div className="mt-2.5 space-y-2.5">
                  <Empresa linha={linha} />
                  <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
                    <Prioridade linha={linha} />
                    <PrazoDaLinha linha={linha} />
                  </div>
                  <p className={NOTA}>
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
