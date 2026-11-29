import Link from 'next/link';
import { BookOpen, CalendarClock, Megaphone, Search, TriangleAlert, Wrench } from 'lucide-react';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { Botao, classesBotao } from '@/components/ui/Botao';
import { Selecao } from '@/components/ui/Selecao';
import {
  CAMPOS_BUSCA_AJUDA,
  LIMITES_CONTEUDO,
  type TipoComunicado,
} from '@/lib/suporte/conteudo-tipos';
import {
  ROTA_AJUDA_CENTRAL,
  urlDaAjuda,
  type AjudaDaCentral,
  type ComunicadoVisivel,
  type VerbeteResumido,
} from '@/lib/suporte/conteudo';

export type AjudaConteudoProps = { dados: AjudaDaCentral };

/**
 * Tom e ícone por tipo de comunicado. A gravidade vem do tipo, e não de quem
 * escreveu: "o sistema está fora" e "saiu uma versão nova" não podem chegar com
 * a mesma cara.
 */
const APARENCIA_COMUNICADO: Record<
  TipoComunicado,
  { tom: TomEtiqueta; Icone: typeof Wrench; fundo: string; moldura: string }
> = {
  INDISPONIBILIDADE: {
    tom: 'erro',
    Icone: TriangleAlert,
    fundo: 'bg-danger-bg',
    moldura: 'border-danger/25',
  },
  MANUTENCAO: {
    tom: 'alerta',
    Icone: Wrench,
    fundo: 'bg-warning-bg',
    moldura: 'border-warning/25',
  },
  ATUALIZACAO: {
    tom: 'informacao',
    Icone: Megaphone,
    fundo: 'bg-info-bg',
    moldura: 'border-info/25',
  },
};

/**
 * Comunicado como bloco de conteúdo, e **não** como `Aviso`.
 *
 * `Aviso` é região viva (`role=status`): seis comunicados viriam seis anúncios
 * atropelados no leitor de tela, numa página que a pessoa abriu para ler. Aqui
 * o tom tinge o bloco e o tipo está escrito na etiqueta — a gravidade aparece
 * sem fingir que acabou de acontecer.
 */
function Comunicado({ item, programado }: { item: ComunicadoVisivel; programado: boolean }) {
  const { tom, Icone, fundo, moldura } = APARENCIA_COMUNICADO[item.tipo];
  return (
    <li
      className={`rounded-lg border px-4 py-4 ${
        programado ? 'border-line bg-surface-sunken/50' : `${moldura} ${fundo}`
      }`}
    >
      <div className="flex items-start gap-3">
        <Icone
          className={`mt-0.5 h-4 w-4 shrink-0 ${programado ? 'text-muted' : 'text-current'}`}
          aria-hidden="true"
          strokeWidth={1.75}
        />
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Etiqueta tom={programado ? 'neutro' : tom}>{item.tipoRotulo}</Etiqueta>
            {item.soParaEstaEmpresa ? <Etiqueta tom="neutro">Só para a sua empresa</Etiqueta> : null}
          </div>
          <h3 className="text-[0.9375rem] font-medium leading-snug text-ink [overflow-wrap:anywhere]">
            {item.titulo}
          </h3>
          <p className="max-w-[68ch] whitespace-pre-line text-sm leading-relaxed text-ink-soft [overflow-wrap:anywhere]">
            {item.corpo}
          </p>
          <p className="flex items-center gap-1.5 pt-0.5 text-xs text-muted">
            <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" strokeWidth={1.75} />
            {item.periodo}
          </p>
        </div>
      </div>
    </li>
  );
}

function Verbete({ item }: { item: VerbeteResumido }) {
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <h3 className="text-[0.9375rem] font-medium text-ink">
        <Link
          href={`${ROTA_AJUDA_CENTRAL}/${item.id}`}
          className="rounded-sm underline decoration-line-strong underline-offset-[3px] transition-colors duration-150 hover:text-coral-text hover:decoration-coral/50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20 [overflow-wrap:anywhere]"
        >
          {item.titulo}
        </Link>
      </h3>
      {item.resumo === '' ? null : (
        <p className="mt-1 max-w-[68ch] text-sm leading-relaxed text-ink-soft [overflow-wrap:anywhere]">
          {item.resumo}
        </p>
      )}
      <p className="mt-1 text-xs text-muted">{item.tipoRotulo}</p>
    </li>
  );
}

/**
 * Ajuda da Central: comunicados primeiro, base de conhecimento depois
 * (seção 5.8, dois últimos itens; tarefa 6.14).
 *
 * A ordem é a da pergunta que traz a pessoa aqui. Quem abre a ajuda num dia de
 * indisponibilidade quer saber se o problema é da Flex — e essa resposta não
 * pode estar embaixo de uma lista de artigos. Quem abre num dia comum passa
 * reto por uma linha curta e cai na busca.
 *
 * A busca é um `<form method="get">`: o resultado fica na URL, dá para
 * compartilhar com um colega e voltar pelo histórico do navegador. Busca que
 * só existe no estado de um componente perde as três coisas.
 */
export function AjudaConteudo({ dados }: AjudaConteudoProps) {
  const { filtro } = dados;
  const filtrando = filtro.busca !== '' || filtro.categoria !== null;
  const temComunicado =
    dados.comunicadosAtivos.length > 0 || dados.comunicadosProgramados.length > 0;

  const porCategoria = new Map<string, VerbeteResumido[]>();
  for (const verbete of dados.verbetes) {
    const lista = porCategoria.get(verbete.categoria);
    if (lista) lista.push(verbete);
    else porCategoria.set(verbete.categoria, [verbete]);
  }

  return (
    <div className="space-y-10">
      <div>
        <h1 className="font-display text-xl font-semibold tracking-[-0.015em] text-navy">Ajuda</h1>
        <p className="mt-2 max-w-[58ch] text-sm leading-relaxed text-muted">
          Os comunicados que a Flex Auction envia à sua empresa e a base de conhecimento do
          produto. Se a resposta não estiver aqui,{' '}
          <Link
            href="/central/suporte"
            className="font-medium underline decoration-line-strong underline-offset-[3px] transition-colors duration-150 hover:text-coral-text hover:decoration-coral/50"
          >
            abra um chamado
          </Link>
          .
        </p>
      </div>

      <section className="space-y-4" aria-labelledby="ajuda-comunicados">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h2
            id="ajuda-comunicados"
            className="text-[0.9375rem] font-semibold tracking-[-0.01em] text-navy"
          >
            Comunicados
          </h2>
          <p className="text-xs tabular-nums text-muted">
            {dados.comunicadosAtivos.length === 0
              ? 'Nada em andamento'
              : `${dados.comunicadosAtivos.length} em andamento`}
            {dados.comunicadosProgramados.length > 0
              ? ` · ${dados.comunicadosProgramados.length} programado${
                  dados.comunicadosProgramados.length === 1 ? '' : 's'
                }`
              : ''}
          </p>
        </div>

        {temComunicado ? (
          <ul className="space-y-3">
            {dados.comunicadosAtivos.map((item) => (
              <Comunicado key={item.id} item={item} programado={false} />
            ))}
            {dados.comunicadosProgramados.map((item) => (
              <Comunicado key={item.id} item={item} programado />
            ))}
          </ul>
        ) : (
          <p className="rounded-lg border border-dashed border-line-strong bg-surface-sunken/60 px-4 py-5 text-sm leading-relaxed text-muted">
            Nenhuma manutenção, indisponibilidade ou atualização comunicada agora. Quando houver
            uma janela marcada, ela aparece aqui antes de acontecer.
          </p>
        )}
      </section>

      <section className="space-y-5" aria-labelledby="ajuda-base">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h2
            id="ajuda-base"
            className="text-[0.9375rem] font-semibold tracking-[-0.01em] text-navy"
          >
            Base de conhecimento
          </h2>
          {dados.totalPublicado > 0 ? (
            <p className="text-xs tabular-nums text-muted">
              {filtrando
                ? `${dados.verbetes.length} de ${dados.totalPublicado}`
                : `${dados.totalPublicado} ${dados.totalPublicado === 1 ? 'item' : 'itens'}`}
            </p>
          ) : null}
        </div>

        {dados.totalPublicado === 0 ? (
          <div className="rounded-lg border border-dashed border-line-strong bg-surface-sunken/60 px-6 py-10 text-center">
            <BookOpen className="mx-auto h-6 w-6 text-muted" aria-hidden="true" strokeWidth={1.5} />
            <p className="mt-3 text-[0.9375rem] font-medium text-ink">
              A base de conhecimento ainda está sendo escrita
            </p>
            <p className="mx-auto mt-1.5 max-w-[46ch] text-sm leading-relaxed text-muted">
              Os artigos, vídeos e perguntas frequentes do produto aparecem aqui conforme a nossa
              equipe os publica. Até lá, pergunte por chamado: a resposta costuma virar um verbete
              desta lista.
            </p>
            <Link
              href="/central/suporte/novo"
              className={`${classesBotao({ variante: 'neutro', tamanho: 'md' })} mt-5`}
            >
              Abrir chamado
            </Link>
          </div>
        ) : (
          <>
            <form
              method="get"
              action={ROTA_AJUDA_CENTRAL}
              className="flex flex-wrap items-end gap-3"
              role="search"
            >
              <div className="min-w-0 flex-1 basis-56 space-y-1.5">
                <label
                  htmlFor="ajuda-busca"
                  className="block text-[0.8125rem] font-medium text-ink-soft"
                >
                  Buscar por título ou categoria
                </label>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                    aria-hidden="true"
                    strokeWidth={1.75}
                  />
                  <input
                    id="ajuda-busca"
                    name={CAMPOS_BUSCA_AJUDA.busca}
                    type="search"
                    defaultValue={filtro.busca}
                    maxLength={LIMITES_CONTEUDO.buscaMax}
                    autoComplete="off"
                    placeholder="nota fiscal, lance, acesso…"
                    className="h-11 w-full rounded-md border border-line-strong bg-surface pl-9 pr-3 text-[0.9375rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out placeholder:text-muted/90 hover:border-ink/30 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15"
                  />
                </div>
              </div>

              {dados.categorias.length > 1 ? (
                <div className="min-w-0 basis-48">
                  {/*
                    O `Selecao` do sistema, e não um `<select>` solto: ele traz
                    a seta do mesmo conjunto de ícones e os estados de foco e
                    erro que o resto dos formulários usa. Um `select` com
                    `appearance-none` e sem seta é um campo que não parece
                    campo.
                  */}
                  <Selecao
                    id="ajuda-categoria"
                    name={CAMPOS_BUSCA_AJUDA.categoria}
                    rotulo="Categoria"
                    defaultValue={filtro.categoria ?? ''}
                    opcoes={[
                      { valor: '', rotulo: 'Todas' },
                      ...dados.categorias.map((categoria) => ({
                        valor: categoria,
                        rotulo: categoria,
                      })),
                    ]}
                  />
                </div>
              ) : null}

              <div className="flex items-center gap-2">
                <Botao type="submit" variante="neutro" tamanho="lg">
                  Buscar
                </Botao>
                {filtrando ? (
                  <Link
                    href={ROTA_AJUDA_CENTRAL}
                    className={classesBotao({ variante: 'fantasma', tamanho: 'lg' })}
                  >
                    Limpar
                  </Link>
                ) : null}
              </div>
            </form>

            {dados.verbetes.length === 0 ? (
              <div className="rounded-lg border border-dashed border-line-strong bg-surface-sunken/60 px-5 py-8">
                <p className="text-[0.9375rem] font-medium text-ink [overflow-wrap:anywhere]">
                  Nada encontrado
                  {filtro.busca === '' ? '' : ` para “${filtro.busca}”`}
                  {filtro.categoria === null ? '' : ` em ${filtro.categoria}`}
                </p>
                <p className="mt-1.5 max-w-[56ch] text-sm leading-relaxed text-muted">
                  A busca olha o título e a categoria. Tente uma palavra mais curta, ou veja a base
                  inteira — são {dados.totalPublicado}{' '}
                  {dados.totalPublicado === 1 ? 'item' : 'itens'}.
                </p>
                <Link
                  href={urlDaAjuda({ busca: '', categoria: null })}
                  className={`${classesBotao({ variante: 'neutro', tamanho: 'md' })} mt-4`}
                >
                  Ver a base inteira
                </Link>
              </div>
            ) : (
              <div className="space-y-8">
                {[...porCategoria.entries()].map(([categoria, itens]) => (
                  <div key={categoria} className="space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">
                      {categoria}
                    </h3>
                    <ol className="divide-y divide-line">
                      {itens.map((item) => (
                        <Verbete key={item.id} item={item} />
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
