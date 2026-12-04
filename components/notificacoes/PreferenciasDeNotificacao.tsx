'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Lock } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import {
  CAMPOS_NOTIFICACAO,
  ESTADO_PREFERENCIAS_INICIAL,
  ROTULO_CANAL,
  type EstadoPreferencias,
} from '@/lib/notificacoes/tela-tipos';
import type { PainelDePreferencias } from '@/lib/notificacoes/preferencias';

export type AcaoPreferencias = (
  anterior: EstadoPreferencias,
  dados: FormData,
) => Promise<EstadoPreferencias>;

function Gravar() {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" carregando={pending} rotuloCarregando="Gravando as preferências">
      Gravar preferências
    </Botao>
  );
}

/**
 * Preferências de notificação, por tipo e por canal (seção 6.10; tarefa 7.7).
 *
 * ---------------------------------------------------------------------------
 * O aviso interno não está aqui
 * ---------------------------------------------------------------------------
 * A tela só oferece e-mail e WhatsApp. O aviso dentro da plataforma é a própria
 * caixa de entrada, e desligá-lo esvaziaria o histórico que a pessoa consulta
 * depois. A primeira linha da tela diz isso em uma frase, em vez de deixar a
 * coluna ausente virar dúvida.
 *
 * ---------------------------------------------------------------------------
 * A caixa travada mostra o motivo, e não só o cadeado
 * ---------------------------------------------------------------------------
 * E-mail de aviso com consequência contratual (fatura a vencer, contrato para
 * aceitar) vem marcado e desabilitado. Desabilitado sozinho é uma caixa que não
 * obedece sem dizer por quê, então o motivo acompanha o cadeado — e o servidor
 * recusa de novo, porque caixa desabilitada só vale enquanto o formulário é o
 * que a tela desenhou.
 *
 * ---------------------------------------------------------------------------
 * Linha, não grade, em celular
 * ---------------------------------------------------------------------------
 * No desktop é uma grade: tipo à esquerda, um par de caixas à direita. Abaixo
 * de 640 px a grade virava três colunas de 60 px e o rótulo quebrava em quatro
 * linhas, então as caixas descem para baixo do texto do tipo.
 */
export function PreferenciasDeNotificacao({
  painel,
  acao,
  tokenCsrf,
}: {
  painel: PainelDePreferencias;
  acao: AcaoPreferencias;
  tokenCsrf: string;
}) {
  const [estado, enviar] = useFormState(acao, ESTADO_PREFERENCIAS_INICIAL);
  const router = useRouter();
  const confirmacao = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!estado.gravado) return;
    router.refresh();
    confirmacao.current?.focus();
  }, [estado.gravado, estado.tentativa, router]);

  return (
    <form action={enviar} className="space-y-5">
      <input type="hidden" name={CAMPOS_NOTIFICACAO.csrf} value={tokenCsrf} />

      <p className="max-w-prose text-sm leading-relaxed text-muted painel:text-[14px] painel:leading-5 painel:text-fx-text-2">
        O aviso dentro da plataforma chega sempre e fica no histórico. O que você escolhe aqui é o
        que também sai por e-mail e por WhatsApp.
        {!painel.whatsappDisponivel
          ? ' O canal de WhatsApp ainda não está contratado: a sua escolha fica gravada e passa a valer quando ele entrar no ar.'
          : ''}
      </p>

      {estado.erro ? (
        <Aviso tom="erro" titulo="As preferências não foram gravadas" urgente>
          {estado.erro}
        </Aviso>
      ) : null}

      {estado.gravado ? (
        <div ref={confirmacao} tabIndex={-1} className="outline-none">
          <Aviso tom="sucesso" urgente>
            {estado.alteradas === 0
              ? 'Nada mudou: as escolhas já eram essas.'
              : `${estado.alteradas} ${
                  estado.alteradas === 1 ? 'escolha gravada' : 'escolhas gravadas'
                }.`}
            {estado.ignoradas
              ? ` ${estado.ignoradas} ${
                  estado.ignoradas === 1 ? 'escolha foi recusada' : 'escolhas foram recusadas'
                }: aviso com prazo contratual não se desliga por e-mail.`
              : ''}
          </Aviso>
        </div>
      ) : null}

      {painel.grupos.map((grupo) => (
        // Painel: cartão do canvas com o grupo no cabeçalho cinza da tabela
        // (`--bg`, rótulo 11/600 em caixa alta).
        <fieldset
          key={grupo.grupo}
          className="rounded-lg border border-line bg-surface painel:overflow-hidden painel:rounded-fx-lg painel:border-fx-border painel:bg-fx-surface painel:shadow-fx-card"
        >
          <legend className="float-left mb-0 w-full border-b border-line px-4 py-2.5 text-xs font-semibold uppercase tracking-[0.06em] text-muted sm:px-5 painel:border-fx-border painel:bg-fx-bg painel:text-[11px] painel:leading-[14px] painel:tracking-[0.05em] painel:text-fx-text-2">
            {grupo.grupo}
          </legend>
          <ul className="clear-both divide-y divide-line painel:divide-fx-border">
            {grupo.linhas.map((linha) => (
              <li
                key={linha.tipo}
                className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6 sm:p-5"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium text-ink painel:text-[14px] painel:leading-5 painel:text-fx-text-1">
                    {linha.rotulo}
                  </p>
                  <p className="max-w-prose text-xs leading-relaxed text-muted painel:text-[12px] painel:leading-[18px] painel:text-fx-text-2">
                    {linha.quando}
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap gap-x-5 gap-y-2 sm:w-[16rem] sm:justify-end">
                  {linha.canais.map((canal) => {
                    const valor = `${linha.tipo}:${canal.canal}`;
                    const id = `pref-${valor.replace(/[^a-zA-Z0-9]/g, '-')}`;
                    return (
                      // Painel: o rótulo estica até 36 px de altura, e caixa mais
                      // rótulo viram um alvo só, como no `Caixa`.
                      <span key={canal.canal} className="inline-flex items-center gap-2 painel:min-h-9">
                        {/* O par `presentes` + `ligados` é o que permite ler
                            "desmarcado": caixa desmarcada não é enviada pelo
                            navegador, e sem a lista do que a tela desenhou ela
                            seria indistinguível de campo ausente.
                            A caixa travada fica **fora** de `presentes`: ela
                            não é escolha, e mandá-la só faria o servidor
                            recusar a própria tela e contar uma recusa que não
                            aconteceu. */}
                        {canal.editavel ? (
                          <input
                            type="hidden"
                            name={CAMPOS_NOTIFICACAO.presentes}
                            value={valor}
                          />
                        ) : null}
                        <input
                          id={id}
                          type="checkbox"
                          name={CAMPOS_NOTIFICACAO.ligados}
                          value={valor}
                          defaultChecked={canal.ligado}
                          disabled={!canal.editavel}
                          aria-describedby={canal.motivo ? `${id}-motivo` : undefined}
                          className="h-5 w-5 shrink-0 cursor-pointer appearance-none rounded border border-line-strong bg-surface transition-[background-color,border-color,box-shadow] duration-150 ease-out checked:border-coral-deep checked:bg-coral-deep checked:bg-[url('data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2020%2020%22%20fill%3D%22none%22%20stroke%3D%22white%22%20stroke-width%3D%222.5%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M5%2010.5l3.2%203.2L15%207%22%2F%3E%3C%2Fsvg%3E')] checked:bg-center checked:bg-no-repeat hover:border-ink/30 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20 disabled:cursor-not-allowed disabled:opacity-70 painel:rounded-fx-sm painel:border-fx-border-strong painel:bg-fx-surface painel:checked:border-fx-brand-magenta painel:checked:bg-fx-brand-magenta painel:focus-visible:ring-fx-brand-magenta-soft"
                        />
                        <label
                          htmlFor={id}
                          className="inline-flex items-center gap-1 text-[0.8125rem] text-ink-soft painel:cursor-pointer painel:self-stretch painel:pr-1 painel:text-[13px] painel:text-fx-text-1"
                        >
                          {ROTULO_CANAL[canal.canal] ?? canal.canal}
                          {canal.motivo ? (
                            <>
                              <Lock className="h-3 w-3 text-muted painel:text-fx-text-2" aria-hidden="true" />
                              <span id={`${id}-motivo`} className="sr-only">
                                {canal.motivo}
                              </span>
                            </>
                          ) : null}
                        </label>
                      </span>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
        </fieldset>
      ))}

      <p className="max-w-prose text-xs leading-relaxed text-muted painel:text-[12px] painel:leading-[18px] painel:text-fx-text-2">
        Alguns avisos por e-mail não podem ser desligados — eles têm prazo e consequência
        contratual, e a caixa deles aparece marcada com um cadeado.
      </p>

      <Gravar />
    </form>
  );
}
