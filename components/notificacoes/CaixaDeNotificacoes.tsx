'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormState, useFormStatus } from 'react-dom';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { cn } from '@/lib/utils';
import {
  CAMPOS_NOTIFICACAO,
  ESTADO_LEITURA_INICIAL,
  ROTULO_CANAL,
  ROTULO_STATUS_ENVIO,
  type EstadoLeitura,
} from '@/lib/notificacoes/tela-tipos';
import type {
  FiltroNotificacoes,
  LinhaNotificacao,
  PaginaNotificacoes,
} from '@/lib/notificacoes/notificacoes';

export type AcaoLeitura = (
  anterior: EstadoLeitura,
  dados: FormData,
) => Promise<EstadoLeitura>;

export type CaixaDeNotificacoesProps = {
  pagina: PaginaNotificacoes;
  filtro: FiltroNotificacoes;
  /** Rota da própria tela, para os links de filtro e de paginação. */
  caminho: string;
  acaoMarcar: AcaoLeitura;
  acaoMarcarTodas: AcaoLeitura;
  tokenCsrf: string;
};

function urlCom(
  caminho: string,
  filtro: FiltroNotificacoes,
  mudanca: Partial<FiltroNotificacoes>,
): string {
  const final = { ...filtro, ...mudanca };
  const p = new URLSearchParams();
  if (final.situacao === 'NAO_LIDAS') p.set('situacao', 'nao_lidas');
  if (final.tipo) p.set('tipo', final.tipo);
  if (final.pagina > 1) p.set('pagina', String(final.pagina));
  const consulta = p.toString();
  return consulta ? `${caminho}?${consulta}` : caminho;
}

function BotaoMarcarTodas({ quantas }: { quantas: number }) {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      variante="neutro"
      carregando={pending}
      rotuloCarregando="Marcando"
      disabled={quantas === 0}
    >
      Marcar todas como lidas
    </Botao>
  );
}

function BotaoMarcarUma() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className={cn(
        'inline-flex h-8 shrink-0 items-center rounded-md border border-line-strong bg-surface',
        'px-2.5 text-xs font-medium text-ink-soft transition-colors duration-150',
        'hover:border-ink/25 hover:text-ink disabled:pointer-events-none disabled:opacity-55',
      )}
    >
      {pending ? 'Marcando…' : 'Marcar como lida'}
    </button>
  );
}

/** O que aconteceu em cada canal externo, na linha do aviso. */
function Envios({ envios }: { envios: LinhaNotificacao['envios'] }) {
  if (envios.length === 0) return null;
  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
      {envios.map((envio, indice) => (
        <li key={`${envio.canal}-${indice}`} className="min-w-0">
          <span className="font-medium text-ink-soft">
            {ROTULO_CANAL[envio.canal] ?? envio.canal}
          </span>{' '}
          <span>
            {(ROTULO_STATUS_ENVIO[envio.status] ?? envio.status).toLowerCase()} em{' '}
            {envio.quandoBR}
          </span>
          {envio.status === 'FALHOU' && envio.motivoFalha ? (
            <span className="text-danger"> — {envio.motivoFalha}</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * A caixa de notificações desta pessoa (seção 6.10; tarefa 7.7).
 *
 * ---------------------------------------------------------------------------
 * Lista, não cartões
 * ---------------------------------------------------------------------------
 * Linhas de altura variável separadas por filete, dentro de um só quadro. O
 * aviso tem título curto e corpo de duas linhas, e cartão de tamanho igual
 * obrigaria a cortar o corpo de uns e a esticar o quadro de outros. A não lida
 * se distingue por **fundo e peso do título**, nunca só por um ponto colorido:
 * a lista é varrida de relance, e cor sozinha não sobrevive a monitor ruim.
 *
 * ---------------------------------------------------------------------------
 * Marcar é um formulário, não um botão de JavaScript
 * ---------------------------------------------------------------------------
 * Cada linha carrega o seu `<form>` com o id e o token de CSRF. Quem navega por
 * teclado alcança o botão na ordem da linha, e a gravação funciona com o
 * JavaScript ainda carregando. Depois do sucesso a tela se recarrega — a lista,
 * a contagem do cabeçalho e o sino voltam juntos, porque todos os três leem o
 * mesmo número.
 */
export function CaixaDeNotificacoes({
  pagina,
  filtro,
  caminho,
  acaoMarcar,
  acaoMarcarTodas,
  tokenCsrf,
}: CaixaDeNotificacoesProps) {
  const [estadoUma, marcarUma] = useFormState(acaoMarcar, ESTADO_LEITURA_INICIAL);
  const [estadoTodas, marcarTodas] = useFormState(acaoMarcarTodas, ESTADO_LEITURA_INICIAL);
  const router = useRouter();
  const confirmacao = React.useRef<HTMLDivElement>(null);

  // Uma marcação muda a lista, a contagem e o sino: recarregar é o jeito de os
  // três contarem a mesma história.
  React.useEffect(() => {
    if (estadoUma.marcado) router.refresh();
  }, [estadoUma.marcado, estadoUma.tentativa, router]);

  React.useEffect(() => {
    if (!estadoTodas.marcado) return;
    router.refresh();
    confirmacao.current?.focus();
  }, [estadoTodas.marcado, estadoTodas.tentativa, router]);

  const erro = estadoUma.erro ?? estadoTodas.erro;
  const vazioSemFiltro =
    pagina.itens.length === 0 && filtro.situacao === 'TODAS' && !filtro.tipo;

  return (
    <div className="space-y-4">
      {erro ? (
        <Aviso tom="erro" titulo="A marcação não foi aplicada" urgente>
          {erro}
        </Aviso>
      ) : null}

      {estadoTodas.marcado ? (
        <div ref={confirmacao} tabIndex={-1} className="outline-none">
          <Aviso tom="sucesso" urgente>
            {estadoTodas.quantas === 0
              ? 'Não havia aviso não lido.'
              : `${estadoTodas.quantas} ${
                  estadoTodas.quantas === 1 ? 'aviso marcado' : 'avisos marcados'
                } como lido.`}
          </Aviso>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* O filtro é link, e não controle de formulário: ele muda a URL, e a
            URL do recorte precisa ser copiável e sobreviver ao recarregar. */}
        <nav aria-label="Filtrar por situação" className="flex items-center gap-1">
          {(
            [
              { rotulo: 'Todas', valor: 'TODAS' as const },
              { rotulo: `Não lidas (${pagina.naoLidas})`, valor: 'NAO_LIDAS' as const },
            ]
          ).map((opcao) => {
            const ativo = filtro.situacao === opcao.valor;
            return (
              <Link
                key={opcao.valor}
                href={urlCom(caminho, filtro, { situacao: opcao.valor, pagina: 1 })}
                aria-current={ativo ? 'true' : undefined}
                className={cn(
                  'inline-flex h-9 items-center rounded-md px-3 text-[0.8125rem] font-medium',
                  'transition-colors duration-150',
                  ativo
                    ? 'border border-line-strong bg-surface-sunken text-ink'
                    : 'border border-transparent text-muted hover:bg-surface-sunken hover:text-ink',
                )}
              >
                {opcao.rotulo}
              </Link>
            );
          })}
        </nav>

        <form action={marcarTodas}>
          <input type="hidden" name={CAMPOS_NOTIFICACAO.csrf} value={tokenCsrf} />
          <BotaoMarcarTodas quantas={pagina.naoLidas} />
        </form>
      </div>

      {pagina.tiposPresentes.length > 1 ? (
        <nav aria-label="Filtrar por tipo de aviso" className="flex flex-wrap gap-1.5">
          <Link
            href={urlCom(caminho, filtro, { tipo: null, pagina: 1 })}
            aria-current={filtro.tipo === null ? 'true' : undefined}
            className={cn(
              'inline-flex h-7 items-center rounded-full border px-2.5 text-xs font-medium',
              'transition-colors duration-150',
              filtro.tipo === null
                ? 'border-ink/25 bg-surface-sunken text-ink'
                : 'border-line text-muted hover:border-ink/20 hover:text-ink',
            )}
          >
            Todos os tipos
          </Link>
          {pagina.tiposPresentes.map((opcao) => {
            const ativo = filtro.tipo === opcao.tipo;
            return (
              <Link
                key={opcao.tipo}
                href={urlCom(caminho, filtro, { tipo: opcao.tipo, pagina: 1 })}
                aria-current={ativo ? 'true' : undefined}
                className={cn(
                  'inline-flex h-7 items-center rounded-full border px-2.5 text-xs font-medium',
                  'transition-colors duration-150',
                  ativo
                    ? 'border-ink/25 bg-surface-sunken text-ink'
                    : 'border-line text-muted hover:border-ink/20 hover:text-ink',
                )}
              >
                {opcao.rotulo}
              </Link>
            );
          })}
        </nav>
      ) : null}

      {pagina.itens.length === 0 ? (
        <div className="rounded-lg border border-line bg-surface p-6">
          <p className="text-sm font-medium text-ink">
            {vazioSemFiltro ? 'Nenhum aviso até agora' : 'Nenhum aviso neste recorte'}
          </p>
          <p className="mt-1 max-w-prose text-sm leading-relaxed text-muted">
            {vazioSemFiltro
              ? 'Esta é a sua caixa de avisos. A plataforma escreve aqui os lembretes que ela própria gera: contrato perto do fim da vigência, aceite parado, documento vencido ou a vencer e chamado sem primeira resposta. A aba de preferências lista esses tipos e diz quais também chegam por e-mail.'
              : 'Troque o filtro acima para ver os avisos que já chegaram.'}
          </p>
        </div>
      ) : (
        <ul
          aria-label="Avisos"
          className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface"
        >
          {pagina.itens.map((item) => (
            <li
              key={item.id}
              className={cn('p-4 sm:p-5', item.lida ? 'bg-surface' : 'bg-brand-50/40')}
            >
              {/* Coluna única em celular, duas colunas a partir de 640 px. Era
                  `flex-wrap` com a coluna de texto em `flex-1 min-w-0`, e aí a
                  coluna de texto **encolhia** em vez de a de botões descer: em
                  320 px sobravam ~100 px para o título, e a data de uma linha
                  ("29/11/2026 às 21:11") saía cortada. */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Etiqueta tom={item.lida ? 'neutro' : 'informacao'}>{item.rotulo}</Etiqueta>
                    {!item.lida ? (
                      <span className="text-xs font-medium text-coral-text">Não lida</span>
                    ) : null}
                  </div>
                  <h3
                    className={cn(
                      'break-words text-sm leading-snug text-ink',
                      item.lida ? 'font-medium' : 'font-semibold',
                    )}
                  >
                    {item.titulo}
                  </h3>
                  <p className="max-w-prose whitespace-pre-line break-words text-sm leading-relaxed text-ink-soft">
                    {item.corpo}
                  </p>
                  <p className="text-xs tabular-nums text-muted">
                    {item.criadaEmBR}
                    {item.lidaEmBR ? ` · lida em ${item.lidaEmBR}` : ''}
                  </p>
                  <Envios envios={item.envios} />
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {item.caminho ? (
                    <Link
                      href={item.caminho}
                      className={cn(
                        'inline-flex h-8 items-center rounded-md border border-line-strong',
                        'bg-surface px-2.5 text-xs font-medium text-ink',
                        'transition-colors duration-150 hover:border-ink/25',
                      )}
                    >
                      Abrir
                    </Link>
                  ) : null}
                  {!item.lida ? (
                    <form action={marcarUma}>
                      <input type="hidden" name={CAMPOS_NOTIFICACAO.csrf} value={tokenCsrf} />
                      <input
                        type="hidden"
                        name={CAMPOS_NOTIFICACAO.notificacao}
                        value={item.id}
                      />
                      <BotaoMarcarUma />
                    </form>
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {pagina.paginas > 1 ? (
        <nav
          aria-label="Páginas de avisos"
          className="flex items-center justify-between gap-3 text-[0.8125rem]"
        >
          {pagina.pagina > 1 ? (
            <Link
              href={urlCom(caminho, filtro, { pagina: pagina.pagina - 1 })}
              className="font-medium text-ink-soft underline decoration-line-strong underline-offset-4 hover:text-ink"
            >
              Anterior
            </Link>
          ) : (
            <span className="text-muted">Anterior</span>
          )}
          <span className="tabular-nums text-muted">
            Página {pagina.pagina} de {pagina.paginas}
          </span>
          {pagina.pagina < pagina.paginas ? (
            <Link
              href={urlCom(caminho, filtro, { pagina: pagina.pagina + 1 })}
              className="font-medium text-ink-soft underline decoration-line-strong underline-offset-4 hover:text-ink"
            >
              Próxima
            </Link>
          ) : (
            <span className="text-muted">Próxima</span>
          )}
        </nav>
      ) : null}
    </div>
  );
}
