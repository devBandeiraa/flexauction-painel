import * as React from 'react';
import Link from 'next/link';
import { Search } from 'lucide-react';
import { Botao } from '@/components/ui/Botao';
import { cn } from '@/lib/utils';
import {
  CANAIS_ORIGEM,
  CLASSIFICACOES_LEAD,
  canalOrigemRotulo,
  classificacaoRotulo,
} from '@/lib/dominio/crm';
import { ETAPAS_CRM, etapaCrmRotulo, STATUS_LEAD, etapaCrm } from '@/lib/dominio/lead-status';
import {
  RECORTES_DA_FILA,
  SEM_RESPONSAVEL,
  filtroEstaLimpo,
  type FiltroInteressados,
  type ChaveRecorte,
} from '@/lib/crm/interessados';

export type FiltrosInteressadosProps = {
  filtro: FiltroInteressados;
  contagem: Record<ChaveRecorte, number>;
  responsaveis: readonly { id: string; nome: string }[];
  caminho: string;
};

/** Etapas que algum status alcança: o funil, sem o rascunho. */
const ETAPAS_DO_FUNIL = ETAPAS_CRM.filter(
  (etapa) => etapa !== 'FORA_DO_FUNIL' && STATUS_LEAD.some((s) => etapaCrm(s) === etapa),
);

/**
 * Um `<select>` do filtro.
 *
 * Mais baixo e mais estreito que o `Selecao` do cadastro (44px, rótulo em
 * cima): aqui são cinco controles numa barra, e a altura de formulário longo
 * empurraria a primeira linha da tabela para fora da tela. O rótulo fica
 * visível acima, como no resto da plataforma — placeholder como rótulo
 * desaparece quando a pessoa quer conferir o que filtrou.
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
 * Recortes da fila e filtros, como formulário `GET`.
 *
 * `GET` e não ação de servidor: o estado do filtro é a URL. Isso dá de graça o
 * que a equipe usa todo dia — recarregar sem perder o filtro, voltar no
 * histórico, abrir em outra aba e mandar o link para alguém. Sem JavaScript
 * nenhum, a tela funciona igual.
 */
export function FiltrosInteressados({
  filtro,
  contagem,
  responsaveis,
  caminho,
}: FiltrosInteressadosProps) {
  const limpo = filtroEstaLimpo(filtro);
  const temFiltro = !limpo;

  return (
    <div className="space-y-4">
      <nav aria-label="Recortes da fila" className="-mx-1 overflow-x-auto px-1 pb-1">
        <ul className="flex min-w-max items-center gap-1">
          {RECORTES_DA_FILA.map((recorte) => {
            const atual = recorte.chave === filtro.recorte;
            const parametros = new URLSearchParams();
            parametros.set('recorte', recorte.chave);
            // Trocar de recorte preserva busca e filtros e volta para a
            // primeira página: a página 4 do recorte anterior não significa
            // nada no recorte novo.
            if (filtro.busca) parametros.set('busca', filtro.busca);
            if (filtro.etapa) parametros.set('etapa', filtro.etapa);
            if (filtro.classificacao) parametros.set('classificacao', filtro.classificacao);
            if (filtro.responsavel) parametros.set('responsavel', filtro.responsavel);
            if (filtro.canal) parametros.set('canal', filtro.canal);

            return (
              <li key={recorte.chave}>
                <Link
                  href={`${caminho}?${parametros.toString()}`}
                  aria-current={atual ? 'page' : undefined}
                  title={recorte.descricao}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-[0.8125rem] font-medium transition-colors duration-150',
                    atual
                      ? 'border-ink/15 bg-surface text-ink shadow-[0_1px_2px_rgba(16,24,40,0.05)]'
                      : 'border-transparent text-muted hover:bg-surface/70 hover:text-ink',
                  )}
                >
                  {recorte.rotulo}
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-px text-xs font-semibold tabular-nums',
                      atual ? 'bg-surface-sunken text-ink-soft' : 'bg-surface text-muted',
                    )}
                  >
                    {contagem[recorte.chave]}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <form
        method="get"
        action={caminho}
        className="rounded-lg border border-line bg-surface p-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-4"
      >
        {/* O recorte viaja escondido: trocar o filtro não deve jogar a pessoa
            de volta para "Em aberto". */}
        <input type="hidden" name="recorte" value={filtro.recorte} />
        {filtro.porPagina !== 25 ? (
          <input type="hidden" name="porPagina" value={filtro.porPagina} />
        ) : null}
        {filtro.ordenarPor !== 'recentes' ? (
          <input type="hidden" name="ordenar" value={filtro.ordenarPor} />
        ) : null}
        <input type="hidden" name="direcao" value={filtro.direcao} />

        <div className="space-y-1">
          <label htmlFor="busca" className="block text-xs font-medium text-muted">
            Buscar
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute inset-y-0 left-3 my-auto h-4 w-4 text-muted"
              aria-hidden="true"
            />
            <input
              id="busca"
              name="busca"
              type="search"
              defaultValue={filtro.busca}
              placeholder="Empresa, CNPJ ou protocolo"
              className="h-10 w-full rounded-md border border-line-strong bg-surface pl-9 pr-3 text-[0.9375rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out placeholder:text-muted/90 hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15"
            />
          </div>
        </div>

        {/* Os quatro seletores ficam sempre visíveis, em 2×2 no celular.
            Dobrá-los atrás de "mais filtros" economizaria 120px e custaria o
            que importa: ver de relance por que a lista está recortada. */}
        <div className="mt-3">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <CampoFiltro
              id="etapa"
              name="etapa"
              rotulo="Etapa"
              valor={filtro.etapa ?? ''}
              rotuloVazio="Todas"
              opcoes={ETAPAS_DO_FUNIL.map((etapa) => ({
                valor: etapa,
                rotulo: etapaCrmRotulo(
                  STATUS_LEAD.find((s) => etapaCrm(s) === etapa) ?? 'ENVIADO',
                ),
              }))}
            />
            <CampoFiltro
              id="classificacao"
              name="classificacao"
              rotulo="Classificação"
              valor={filtro.classificacao ?? ''}
              rotuloVazio="Todas"
              opcoes={CLASSIFICACOES_LEAD.map((c) => ({
                valor: c,
                rotulo: classificacaoRotulo(c),
              }))}
            />
            <CampoFiltro
              id="responsavel"
              name="responsavel"
              rotulo="Responsável"
              valor={filtro.responsavel ?? ''}
              rotuloVazio="Qualquer"
              opcoes={[
                { valor: SEM_RESPONSAVEL, rotulo: 'Sem responsável' },
                ...responsaveis.map((r) => ({ valor: r.id, rotulo: r.nome })),
              ]}
            />
            <CampoFiltro
              id="canal"
              name="canal"
              rotulo="Origem"
              valor={filtro.canal ?? ''}
              rotuloVazio="Qualquer"
              opcoes={CANAIS_ORIGEM.map((c) => ({ valor: c, rotulo: canalOrigemRotulo(c) }))}
            />
          </div>
        </div>

        <div className="mt-3 flex items-center gap-2">
          <Botao type="submit" tamanho="md">
            Aplicar filtros
          </Botao>
          {temFiltro ? (
            <Link
              href={`${caminho}?recorte=${filtro.recorte}`}
              className="inline-flex h-10 items-center rounded-md px-3 text-[0.8125rem] font-medium text-muted underline-offset-4 transition-colors hover:text-ink hover:underline"
            >
              Limpar filtros
            </Link>
          ) : null}
        </div>
      </form>
    </div>
  );
}
