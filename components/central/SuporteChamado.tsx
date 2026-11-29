'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormState, useFormStatus } from 'react-dom';
import { ArrowLeft, Paperclip } from 'lucide-react';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import {
  CAMPOS_CHAMADO,
  ESTADO_RESPOSTA_INICIAL,
  MAX_ANEXOS_POR_ENVIO,
  type AnexoVisivel,
  type EstadoResposta,
} from '@/lib/suporte/chamado-tipos';
import { LIMITES, type StatusTicket } from '@/lib/suporte/estados';
import type { ChamadoDetalhado } from '@/lib/suporte/chamados';

export type SuporteChamadoProps = {
  chamado: ChamadoDetalhado;
  acaoResponder: (anterior: EstadoResposta, dados: FormData) => Promise<EstadoResposta>;
  tokenCsrf: string;
  /** Rota que emite o link assinado e entrega o anexo. */
  rotaAnexo: string;
  formatosAceitos: string;
  tamanhoMaximo: string;
};

const TOM_STATUS: Record<StatusTicket, TomEtiqueta> = {
  ABERTO: 'neutro',
  EM_ATENDIMENTO: 'informacao',
  AGUARDANDO_CLIENTE: 'alerta',
  RESOLVIDO: 'sucesso',
  FECHADO: 'neutro',
};

function BotaoEnviar() {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" carregando={pending}>
      Enviar resposta
    </Botao>
  );
}

/** Dado do cabeçalho: rótulo pequeno em cima, valor abaixo. */
function Dado({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-[0.06em] text-muted">{rotulo}</dt>
      <dd className="mt-1 text-sm text-ink">{children}</dd>
    </div>
  );
}

/** Lista de anexos, cada um atrás de um link assinado de validade curta. */
function Anexos({ anexos, rotaAnexo }: { anexos: readonly AnexoVisivel[]; rotaAnexo: string }) {
  if (anexos.length === 0) return null;
  return (
    <ul className="mt-3 flex flex-wrap gap-2">
      {anexos.map((anexo) => (
        <li key={anexo.id} className="min-w-0 max-w-full">
          <a
            href={`${rotaAnexo}&anexo=${encodeURIComponent(anexo.id)}`}
            className="flex max-w-full items-center gap-2 rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-ink transition-colors hover:border-ink/30 hover:text-coral-text focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20"
          >
            <Paperclip
              className="h-4 w-4 shrink-0 text-muted"
              aria-hidden="true"
              strokeWidth={1.75}
            />
            <span className="min-w-0 truncate">{anexo.nome}</span>
            <span className="shrink-0 text-xs tabular-nums text-muted">{anexo.tamanho}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * Um chamado, com a conversa e a resposta do cliente (seção 5.8, segundo e
 * terceiro itens; tarefa 6.11).
 *
 * A conversa é uma coluna única em ordem cronológica, e não bolhas alternadas
 * de um lado e do outro: isto é registro de atendimento, não aplicativo de
 * mensagem — a pessoa vem reler o que foi combinado, às vezes meses depois, e a
 * coluna única é o que se lê de cima para baixo sem perder o fio. Quem escreveu
 * se distingue pelo nome e por uma borda de tom, não pela posição.
 *
 * **Nenhum comentário interno chega aqui.** O filtro é da consulta
 * (`lib/suporte/chamados.ts`), não deste componente: um componente que recebe a
 * linha e decide não desenhá-la é um `console.log` de distância do vazamento.
 */
export function SuporteChamado({
  chamado,
  acaoResponder,
  tokenCsrf,
  rotaAnexo,
  formatosAceitos,
  tamanhoMaximo,
}: SuporteChamadoProps) {
  const [estado, responder] = useFormState(acaoResponder, ESTADO_RESPOSTA_INICIAL);
  const router = useRouter();
  const formulario = React.useRef<HTMLFormElement>(null);

  // Resposta aceita: a página recarrega para a mensagem nova entrar no
  // histórico e o estado do chamado se atualizar no cabeçalho. Sem isto, a tela
  // diria "enviada" e mostraria a conversa sem ela.
  React.useEffect(() => {
    if (estado.respondido) router.refresh();
  }, [estado.respondido, estado.tentativa, router]);

  const abertura = {
    id: 'abertura',
    autor: 'Você',
    daFlex: false,
    quando: chamado.abertoEm,
    corpo: chamado.descricao,
  };
  const linhas = [abertura, ...chamado.historico];

  // Cada anexo embaixo da mensagem dele. `mensagemId` nulo é o anexo da
  // abertura, e só ele fica na primeira linha: pendurar todos ali diria que o
  // print enviado na terceira resposta veio junto do chamado.
  const anexosDe = (mensagemId: string | null) =>
    chamado.anexos.filter((anexo) => anexo.mensagemId === mensagemId);

  return (
    <div className="space-y-7">
      <div>
        <Link
          href="/central/suporte"
          className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-coral-text focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" strokeWidth={1.75} />
          Todos os chamados
        </Link>

        <div className="mt-3 flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
          <div className="min-w-0">
            <p className="font-mono text-sm tabular-nums text-muted">{chamado.codigo}</p>
            <h1 className="mt-1 break-words font-display text-xl font-semibold tracking-[-0.015em] text-navy">
              {chamado.assunto}
            </h1>
          </div>
          <Etiqueta tom={TOM_STATUS[chamado.status]}>{chamado.statusRotulo}</Etiqueta>
        </div>
      </div>

      <dl className="grid gap-5 border-y border-line py-5 sm:grid-cols-2 lg:grid-cols-4">
        <Dado rotulo="Categoria">{chamado.categoriaRotulo}</Dado>
        <Dado rotulo="Aberto em">{chamado.abertoEm}</Dado>
        <Dado rotulo="Responsável">
          {chamado.responsavel ?? <span className="text-muted">a nossa equipe vai assumir</span>}
        </Dado>
        <Dado rotulo="Prioridade">
          {chamado.prioridadeRotulo ?? (
            <span className="text-muted">
              a definir
              {chamado.prioridadeSugeridaRotulo
                ? ` · você sugeriu ${chamado.prioridadeSugeridaRotulo.toLowerCase()}`
                : ''}
            </span>
          )}
          {chamado.prioridadeRotulo &&
          chamado.prioridadeSugeridaRotulo &&
          chamado.prioridadeRotulo !== chamado.prioridadeSugeridaRotulo ? (
            <span className="mt-0.5 block text-xs text-muted">
              Você sugeriu {chamado.prioridadeSugeridaRotulo.toLowerCase()}.
            </span>
          ) : null}
        </Dado>
      </dl>

      {chamado.aguardaCliente ? (
        <Aviso tom="alerta" titulo="Este chamado aguarda a sua resposta">
          <p>
            A nossa equipe respondeu e precisa de algo de você para seguir. Enquanto a resposta não
            chega, o atendimento fica parado.
          </p>
        </Aviso>
      ) : null}

      {chamado.status === 'FECHADO' ? (
        <Aviso tom="informacao" titulo="Chamado fechado">
          <p>
            Este chamado foi encerrado e não recebe mensagem nova. Para falar deste assunto outra
            vez, abra um chamado novo — ele nasce com protocolo próprio, e a conversa aqui fica
            registrada.
          </p>
        </Aviso>
      ) : null}

      <section>
        <h2 className="font-display text-base font-semibold tracking-[-0.01em] text-navy">
          Histórico
        </h2>
        <ol className="mt-5 space-y-5">
          {linhas.map((linha, indice) => (
            <li
              key={linha.id}
              className={`rounded-lg border px-4 py-4 sm:px-5 ${
                linha.daFlex
                  ? 'border-info/25 bg-info-bg/40'
                  : 'border-line bg-surface-sunken/50'
              }`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <p className="text-sm font-semibold text-navy">
                  {linha.autor}
                  {linha.daFlex ? (
                    <span className="ml-2 font-normal text-muted">Flex Auction</span>
                  ) : null}
                </p>
                <p className="text-xs tabular-nums text-muted">{linha.quando}</p>
              </div>
              {/* `whitespace-pre-line`, e não HTML: o texto é dado de quem
                  escreveu, e as quebras de linha dele são o que precisa
                  sobreviver — não marcação. */}
              <p className="mt-2 max-w-[70ch] whitespace-pre-line text-[0.9375rem] leading-relaxed text-ink">
                {linha.corpo}
              </p>
              <Anexos
                anexos={anexosDe(indice === 0 ? null : linha.id)}
                rotaAnexo={rotaAnexo}
              />
            </li>
          ))}
        </ol>

      </section>

      {chamado.podeResponder ? (
        <section className="border-t border-line pt-7">
          <h2 className="font-display text-base font-semibold tracking-[-0.01em] text-navy">
            Responder
          </h2>
          <p className="mt-1.5 max-w-[58ch] text-sm leading-relaxed text-muted">
            {chamado.status === 'RESOLVIDO'
              ? 'Marcamos este chamado como resolvido. Se o problema voltou, conte aqui o que aconteceu e ele reabre com a nossa equipe.'
              : 'A sua mensagem entra no histórico acima e chega à pessoa que está atendendo.'}
          </p>

          <form ref={formulario} action={responder} className="mt-5 space-y-5" noValidate>
            <input type="hidden" name="_csrf" value={tokenCsrf} />
            <input type="hidden" name={CAMPOS_CHAMADO.chamado} value={chamado.id} />

            {estado.erro ? (
              <Aviso tom="erro" urgente titulo="Não foi possível enviar a resposta">
                <p>{estado.erro}</p>
              </Aviso>
            ) : null}

            <AreaTexto
              id="resposta-corpo"
              name={CAMPOS_CHAMADO.corpo}
              rotulo="Sua resposta"
              rows={5}
              limite={LIMITES.mensagemMax}
              maxLength={LIMITES.mensagemMax}
              // A caixa nasce vazia depois do envio: o texto enviado já está no
              // histórico, e repeti-lo aqui convida a mandar duas vezes.
              key={estado.respondido ? `enviada-${estado.tentativa}` : 'rascunho'}
              defaultValue={estado.respondido ? '' : (estado.valores?.[CAMPOS_CHAMADO.corpo] ?? '')}
              erro={estado.campos?.[CAMPOS_CHAMADO.corpo]}
              required
            />

            <div className="space-y-2">
              <label
                htmlFor="resposta-anexos"
                className="flex items-center gap-2 text-sm font-medium text-ink"
              >
                <Paperclip className="h-4 w-4 text-muted" aria-hidden="true" strokeWidth={1.75} />
                Anexar evidência (opcional)
              </label>
              <p id="resposta-anexos-ajuda" className="text-sm leading-relaxed text-muted">
                Até {MAX_ANEXOS_POR_ENVIO} arquivos, {formatosAceitos}, {tamanhoMaximo} cada.
              </p>
              <input
                id="resposta-anexos"
                name={CAMPOS_CHAMADO.arquivos}
                type="file"
                multiple
                accept="application/pdf,image/jpeg,image/png"
                aria-describedby="resposta-anexos-ajuda"
                className="block w-full cursor-pointer rounded-lg border border-line-strong bg-surface text-sm text-ink-soft transition-colors file:mr-4 file:cursor-pointer file:border-0 file:border-r file:border-line file:bg-surface-sunken file:px-4 file:py-2.5 file:text-sm file:font-medium file:text-navy hover:border-ink/30 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20"
              />
            </div>

            <BotaoEnviar />
          </form>
        </section>
      ) : null}
    </div>
  );
}
