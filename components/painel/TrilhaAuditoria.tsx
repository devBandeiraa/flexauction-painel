import * as React from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, ScrollText } from 'lucide-react';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { cn } from '@/lib/utils';
import {
  CATEGORIAS_AUDITORIA,
  RESULTADOS_AUDITORIA,
  ROTULO_CATEGORIA,
  ROTULO_RESULTADO,
  type CategoriaAuditoria,
} from '@/lib/auditoria/classificacao';
import {
  ATOR_DO_SISTEMA,
  auditoriaSemRecorte,
  urlDaAuditoria,
  type FiltroAuditoria,
  type LinhaDaTrilha,
  type PaginaDaTrilha,
} from '@/lib/auditoria/consulta';

export type TrilhaAuditoriaProps = {
  pagina: PaginaDaTrilha;
  filtro: FiltroAuditoria;
  caminho: string;
};

/**
 * A cor de cada categoria.
 *
 * Quatro tons para dez categorias, e não dez: a tela é uma lista longa, e dez
 * cores distintas em dez etiquetas viram ruído em que nenhuma se destaca. O tom
 * agrupa por **gravidade do que o evento mexe** — dinheiro e permissão em
 * alerta, exclusão em vermelho, o resto neutro ou informativo. O rótulo em
 * texto é que diz a categoria; a cor só ajuda a varrer a coluna com o olho.
 */
const TOM_CATEGORIA: Record<CategoriaAuditoria, TomEtiqueta> = {
  AUTENTICACAO: 'informacao',
  PERMISSAO: 'alerta',
  PRECO: 'alerta',
  PAGAMENTO: 'alerta',
  CONTRATO: 'informacao',
  INFRAESTRUTURA: 'informacao',
  EXCLUSAO: 'erro',
  CRIACAO: 'neutro',
  EDICAO: 'neutro',
  OUTROS: 'neutro',
};

const ROTULO_AREA: Record<LinhaDaTrilha['origemArea'], string> = {
  PAINEL: 'Painel',
  CENTRAL: 'Central do Cliente',
  PUBLICO: 'Site público',
  API: 'API',
  SISTEMA: 'Rotina do sistema',
};

/** Valor que pode faltar. Travessão e não vazio: célula vazia parece defeito. */
function Dado({ children }: { children: React.ReactNode }) {
  if (children === null || children === undefined || children === '') {
    return <span className="text-muted">—</span>;
  }
  return <>{children}</>;
}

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

function CampoDia({
  id,
  rotulo,
  name,
  valor,
}: {
  id: string;
  rotulo: string;
  name: string;
  valor: string;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="block text-xs font-medium text-muted">
        {rotulo}
      </label>
      <input
        id={id}
        name={name}
        type="date"
        defaultValue={valor}
        className="h-9 w-full rounded-md border border-line-strong bg-surface px-2.5 text-[0.8125rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15"
      />
    </div>
  );
}

function FiltrosDaTrilha({ pagina, filtro, caminho }: TrilhaAuditoriaProps) {
  return (
    <form
      method="get"
      action={caminho}
      className="rounded-lg border border-line bg-surface p-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-4"
    >
      {/* A página volta para a primeira a cada recorte novo: a página 4 do
          recorte anterior não significa nada no recorte novo. */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <CampoDia id="filtro-de" name="de" rotulo="De" valor={filtro.de ?? ''} />
        <CampoDia id="filtro-ate" name="ate" rotulo="Até" valor={filtro.ate ?? ''} />
        <CampoFiltro
          id="filtro-categoria"
          name="categoria"
          rotulo="Tipo de ação"
          valor={filtro.categoria ?? ''}
          rotuloVazio="Qualquer tipo"
          opcoes={CATEGORIAS_AUDITORIA.map((c) => ({ valor: c, rotulo: ROTULO_CATEGORIA[c] }))}
        />
        <CampoFiltro
          id="filtro-resultado"
          name="resultado"
          rotulo="Resultado"
          valor={filtro.resultado ?? ''}
          rotuloVazio="Qualquer"
          opcoes={RESULTADOS_AUDITORIA.map((r) => ({ valor: r, rotulo: ROTULO_RESULTADO[r] }))}
        />
        <CampoFiltro
          id="filtro-responsavel"
          name="responsavel"
          rotulo="Responsável"
          valor={filtro.responsavel ?? ''}
          rotuloVazio="Qualquer"
          opcoes={[
            { valor: ATOR_DO_SISTEMA, rotulo: 'O próprio sistema' },
            ...pagina.autores.map((a) => ({ valor: a.id, rotulo: a.nome })),
          ]}
        />
        {pagina.podeEscolherEmpresa ? (
          <CampoFiltro
            id="filtro-cliente"
            name="cliente"
            rotulo="Cliente"
            valor={filtro.cliente ?? ''}
            rotuloVazio="Toda a carteira"
            opcoes={pagina.empresas.map((e) => ({ valor: e.id, rotulo: e.razaoSocial }))}
          />
        ) : null}
      </div>

      <div className="mt-3 flex items-center justify-between gap-3">
        <button
          type="submit"
          className="inline-flex h-9 items-center rounded-md bg-coral-deep px-4 text-[0.8125rem] font-medium text-white transition-colors duration-150 hover:bg-[hsl(var(--coral-text))]"
        >
          Aplicar
        </button>
        {auditoriaSemRecorte(filtro) ? null : (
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

/**
 * O par de valores.
 *
 * Em uma linha quando cabe, empilhado quando não: o par é a informação central
 * da trilha, e quebrá-lo em duas colunas de tabela separaria "de" de "para"
 * justamente no celular, onde a pessoa mais precisa dos dois juntos. O texto
 * quebra em qualquer caractere porque o valor pode ser um id sem espaço, e um
 * valor longo não pode empurrar a tabela para a rolagem horizontal.
 */
function ParDeValores({ linha }: { linha: LinhaDaTrilha }) {
  if (linha.valorAnterior === null && linha.valorNovo === null) {
    // Texto menor que o da linha, de propósito: aqui não há par de valores, e
    // uma frase explicativa no mesmo tamanho do dado competiria com o dado.
    return (
      <span className="block text-xs leading-relaxed text-muted">
        {linha.detalhe ? (
          <span className="line-clamp-3 break-words font-mono" title={linha.detalhe}>
            {linha.detalhe}
          </span>
        ) : (
          'Sem par de valores: o evento é o fato, não uma alteração de campo'
        )}
      </span>
    );
  }

  return (
    <div className="min-w-0 space-y-1">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="shrink-0 text-xs uppercase tracking-wide text-muted">De</span>
        <ValorDoPar valor={linha.valorAnterior} className="text-ink-soft line-through decoration-line-strong" />
      </div>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="shrink-0 text-xs uppercase tracking-wide text-muted">Para</span>
        <ValorDoPar valor={linha.valorNovo} className="font-medium text-ink" />
      </div>
    </div>
  );
}

/**
 * Acima disto o valor não cabe em três linhas na coluna mais estreita, e o
 * corte esconderia justamente o trecho que mudou.
 */
const LIMITE_SEM_CORTE = 160;

/**
 * Um lado do par. O valor da trilha vai até 2.000 caracteres (`LIMITE_VALOR` em
 * `lib/auditoria.ts`): cortar em três linhas e parar aí deixaria a resposta da
 * tela — "de qual valor para qual" — permanentemente inacessível. Então o valor
 * curto aparece inteiro, e o longo vira um `<details>`: resumo cortado, valor
 * completo a um clique ou um Enter, sem sair da linha e sem tela nova.
 */
function ValorDoPar({ valor, className }: { valor: string | null; className: string }) {
  if (valor === null || valor === '') {
    return (
      <span className={`min-w-0 break-words ${className}`}>
        <Dado>{valor}</Dado>
      </span>
    );
  }

  if (valor.length <= LIMITE_SEM_CORTE) {
    return <span className={`min-w-0 break-words ${className}`}>{valor}</span>;
  }

  return (
    <details className="group min-w-0">
      <summary className="cursor-pointer list-none rounded marker:content-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2">
        <span className={`line-clamp-3 min-w-0 break-words group-open:line-clamp-none ${className}`}>
          {valor}
        </span>
        <span className="mt-0.5 block text-xs text-accent underline-offset-2 hover:underline">
          <span className="group-open:hidden">Ver o valor inteiro</span>
          <span className="hidden group-open:inline">Encolher o valor</span>
        </span>
      </summary>
    </details>
  );
}

function Acao({ linha }: { linha: LinhaDaTrilha }) {
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <Etiqueta tom={TOM_CATEGORIA[linha.categoria]}>{linha.categoriaRotulo}</Etiqueta>
        {linha.resultado === 'RECUSADO' ? (
          <Etiqueta tom="erro" descricao="A ação foi barrada e não produziu efeito">
            {linha.resultadoRotulo}
          </Etiqueta>
        ) : null}
      </div>
      <p className="break-words font-mono text-[0.8125rem] text-ink">{linha.acao}</p>
      <p className="break-words text-xs text-muted">
        {linha.entidade}
        {linha.entidadeId ? ` · ${linha.entidadeId}` : ''}
        {linha.campo ? ` · campo ${linha.campo}` : ''}
      </p>
    </div>
  );
}

function Autor({ linha }: { linha: LinhaDaTrilha }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="break-words font-medium text-ink">{linha.autor}</p>
      {linha.autorEmail && linha.autorEmail !== linha.autor ? (
        <p className="break-all text-xs text-muted">{linha.autorEmail}</p>
      ) : null}
      <p className="text-xs text-muted">
        {ROTULO_AREA[linha.origemArea]}
        {linha.origemIp ? ` · ${linha.origemIp}` : ''}
      </p>
      {linha.origemUserAgent ? (
        <p className="line-clamp-2 break-words text-xs text-muted" title={linha.origemUserAgent}>
          {linha.origemUserAgent}
        </p>
      ) : null}
    </div>
  );
}

function Quando({ linha }: { linha: LinhaDaTrilha }) {
  return (
    <time dateTime={linha.ocorridoEm} className="whitespace-nowrap tabular-nums text-ink-soft">
      {linha.ocorridoEmBR}
    </time>
  );
}

function TrilhaVazia({ filtro, caminho }: { filtro: FiltroAuditoria; caminho: string }) {
  const semRecorte = auditoriaSemRecorte(filtro);
  return (
    <div className="rounded-lg border border-dashed border-line-strong bg-surface-sunken px-6 py-12 text-center">
      <ScrollText className="mx-auto h-6 w-6 text-muted" aria-hidden="true" />
      <p className="mt-3 font-medium text-ink">
        {semRecorte ? 'A trilha ainda não tem nenhum evento' : 'Nenhum evento neste recorte'}
      </p>
      <p className="mx-auto mt-1 max-w-prose text-sm leading-relaxed text-muted">
        {semRecorte
          ? 'A trilha é escrita pelo próprio sistema: o primeiro login, o primeiro cadastro ou a primeira alteração de contrato já aparecem aqui.'
          : 'Nenhum evento foi registrado com esse período, esse tipo de ação e esse responsável. A ausência aqui é ausência de evento, não de registro: a trilha nunca é apagada.'}
      </p>
      {semRecorte ? null : (
        <Link
          href={caminho}
          className="mt-4 inline-flex text-[0.8125rem] font-medium text-coral-text underline-offset-4 hover:underline"
        >
          Ver a trilha inteira
        </Link>
      )}
    </div>
  );
}

function Paginacao({ pagina, filtro, caminho }: TrilhaAuditoriaProps) {
  if (pagina.paginas <= 1) return null;

  const anterior = urlDaAuditoria({ ...filtro, pagina: pagina.pagina - 1 }, caminho);
  const proxima = urlDaAuditoria({ ...filtro, pagina: pagina.pagina + 1 }, caminho);
  const temAnterior = pagina.pagina > 1;
  const temProxima = pagina.pagina < pagina.paginas;

  const classe =
    'inline-flex h-9 items-center gap-1 rounded-md border border-line-strong bg-surface px-3 text-[0.8125rem] font-medium text-ink transition-colors duration-150 hover:bg-surface-sunken';

  return (
    <nav aria-label="Páginas da trilha" className="flex items-center justify-between gap-3">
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
 * A trilha de auditoria consultável (seção 6.10; tarefa 7.5).
 *
 * Tabela em telas largas e cartão empilhado no celular — a mesma divisão da
 * fila de chamados e do inventário, e pelo mesmo motivo: cinco colunas em
 * 390 px viram cinco colunas ilegíveis, e rolagem horizontal em tela de
 * operação esconde justamente a coluna que a pessoa foi procurar. O
 * `overflow-x-auto` fica no bloco da tabela, não na página.
 *
 * A ordem é fixa — do evento mais recente para o mais antigo — e não há coluna
 * ordenável. Trilha é cronologia: oferecer "ordenar por empresa" convidaria a
 * ler a trilha como cadastro, e a pergunta que ela responde é sempre "o que
 * aconteceu, em que ordem".
 */
export function TrilhaAuditoria({ pagina, filtro, caminho }: TrilhaAuditoriaProps) {
  return (
    <div className="space-y-4">
      <FiltrosDaTrilha pagina={pagina} filtro={filtro} caminho={caminho} />

      {pagina.itens.length === 0 ? (
        <TrilhaVazia filtro={filtro} caminho={caminho} />
      ) : (
        <>
          {/* Desktop. */}
          <div className="hidden overflow-x-auto xl:block">
            <table className="w-full min-w-[72rem] border-separate border-spacing-0 text-sm">
              <caption className="sr-only">
                Eventos da trilha de auditoria, do mais recente para o mais antigo, com autor,
                origem, entidade, valor anterior e valor novo
              </caption>
              <thead>
                <tr className="border-b border-line">
                  {['Quando', 'Quem e de onde', 'Empresa', 'O que', 'De / para'].map((rotulo) => (
                    <th
                      key={rotulo}
                      scope="col"
                      className="border-b border-line px-3 py-2 text-left font-medium text-muted"
                    >
                      {rotulo}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pagina.itens.map((linha) => (
                  <tr key={linha.id} className="align-top transition-colors hover:bg-surface-sunken">
                    <td className="border-b border-line px-3 py-3">
                      <Quando linha={linha} />
                    </td>
                    <td className="max-w-[16rem] border-b border-line px-3 py-3">
                      <Autor linha={linha} />
                    </td>
                    <td className="max-w-[12rem] border-b border-line px-3 py-3">
                      <span className="break-words text-ink-soft">
                        <Dado>{linha.empresa ?? (linha.organizationId ? '—' : 'Interno da Flex')}</Dado>
                      </span>
                    </td>
                    <td className="max-w-[18rem] border-b border-line px-3 py-3">
                      <Acao linha={linha} />
                    </td>
                    <td className="max-w-[22rem] border-b border-line px-3 py-3">
                      <ParDeValores linha={linha} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Celular e tablet. */}
          <ul className="space-y-3 xl:hidden">
            {pagina.itens.map((linha) => (
              <li
                key={linha.id}
                className="space-y-3 rounded-lg border border-line bg-surface p-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
                  <Quando linha={linha} />
                  <span className="min-w-0 break-words text-right text-muted">
                    {linha.empresa ?? (linha.organizationId ? '—' : 'Interno da Flex')}
                  </span>
                </div>
                <Acao linha={linha} />
                <ParDeValores linha={linha} />
                <div className="border-t border-line pt-2 text-sm">
                  <Autor linha={linha} />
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
