import * as React from 'react';
import Link from 'next/link';
import { Search } from 'lucide-react';
import { Botao } from '@/components/ui/Botao';
import { cn } from '@/lib/utils';
import {
  ABA,
  ABA_ATIVA,
  ABA_CONTAGEM,
  ABA_CONTAGEM_ATIVA,
  ABAS as FAIXA_DE_ABAS,
  CONTROLE,
  FILTROS,
  ROTULO,
} from './estilo';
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
    <div>
      {/* Faixa rolável, e não quebra de linha: seis recortes com contagem não
          cabem em 390 px. A linha de base fica na lista (`min-w-full`), para
          o traço da aba ativa assentar nela sem ser recortado pela rolagem;
          o respiro em cima e embaixo é o do contorno de foco. */}
      <nav
        aria-label="Recortes da fila"
        className="overflow-x-auto pb-1 pt-1.5 [scrollbar-width:thin]"
      >
        <ul className={cn(FAIXA_DE_ABAS, 'w-max min-w-full flex-nowrap px-3')}>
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
                  className={cn(ABA, 'whitespace-nowrap', atual && ABA_ATIVA)}
                >
                  {recorte.rotulo}
                  <span className={cn(ABA_CONTAGEM, atual && ABA_CONTAGEM_ATIVA)}>
                    {contagem[recorte.chave]}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <form method="get" action={caminho} className={FILTROS}>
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

        {/* Uma linha só a partir de 1280 px, como a barra do canvas: busca
            mais larga e os quatro seletores ao lado. Abaixo disso, a busca
            ocupa a linha e os seletores vêm embaixo. */}
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.6fr)_repeat(4,minmax(0,1fr))]">
          <div className="min-w-0 space-y-1.5">
            <label htmlFor="busca" className={ROTULO}>
              Buscar
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute inset-y-0 left-3 my-auto h-4 w-4 text-fx-text-2"
                aria-hidden="true"
              />
              <input
                id="busca"
                name="busca"
                type="search"
                defaultValue={filtro.busca}
                placeholder="Empresa, CNPJ ou protocolo"
                className={cn(CONTROLE, 'pl-9')}
              />
            </div>
          </div>

          {/* Os quatro seletores ficam sempre visíveis, em 2×2 no celular.
              Dobrá-los atrás de "mais filtros" economizaria 120px e custaria o
              que importa: ver de relance por que a lista está recortada. */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:contents">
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
          <Botao type="submit" tamanho="md" variante="neutro">
            Aplicar filtros
          </Botao>
          {temFiltro ? (
            <Link
              href={`${caminho}?recorte=${filtro.recorte}`}
              className="inline-flex h-[38px] items-center rounded-fx-md px-2.5 text-[13px] font-medium text-fx-text-2 underline-offset-2 transition-colors duration-150 hover:text-fx-text-1 hover:underline"
            >
              Limpar filtros
            </Link>
          ) : null}
        </div>
      </form>
    </div>
  );
}
