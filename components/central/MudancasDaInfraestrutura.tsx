'use client';

import * as React from 'react';
import { useFormState } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { tomDoEstadoMudanca } from '@/components/ui/tom-mudanca';
import { CAMPO_CSRF } from '@/lib/seguranca/csrf-comum';
import { formatarReais } from '@/lib/dominio/dinheiro';
import { dataHoraBR } from '@/lib/dominio/formato';
import {
  CAMPO_SOLICITACAO,
  DESCRICAO_STATUS_MUDANCA,
  ESTADO_MUTACAO_MUDANCA_INICIAL,
  ORDEM_MUDANCA,
  ROTULO_STATUS_MUDANCA,
  ROTULO_TIPO_MUDANCA,
  precoPorDefinir,
  temValorDaFlex,
  type EstadoMutacaoMudanca,
  type SolicitacaoDeMudanca,
} from '@/lib/infraestrutura/solicitacoes-tipos';

export type AcaoAceite = (
  anterior: EstadoMutacaoMudanca,
  dados: FormData,
) => Promise<EstadoMutacaoMudanca>;

export type MudancasDaInfraestruturaProps = {
  pedidos: readonly SolicitacaoDeMudanca[];
  tokenCsrf: string;
  acaoAceite: AcaoAceite;
  /** `infra.solicitar`. Sem ela a lista é leitura e o aceite não aparece. */
  podeAceitar: boolean;
};

/**
 * Os pedidos de mudança da empresa, na Central (seção 5.6; tarefa 6.8).
 *
 * ---------------------------------------------------------------------------
 * O que esta seção responde
 * ---------------------------------------------------------------------------
 * "Acompanhar pedido: solicitado, em análise, aguardando aprovação/pagamento,
 * agendado, executando, concluído ou recusado" — e, quando há valor, o aceite
 * que a seção 5.6 exige antes da execução.
 *
 * A posição do pedido aparece de duas formas, porque são duas perguntas
 * diferentes: o trilho de etapas responde "onde isto está" de relance, e a
 * lista de carimbos com data responde "o que já aconteceu". O trilho é
 * `aria-hidden` e a frase ao lado dele diz a mesma coisa em texto — estado
 * comunicado só por posição e cor não chega a quem usa leitor de tela.
 *
 * **Nenhum carimbo é inventado.** A lista de datas só mostra o que está
 * gravado: pedido sem aceite não ganha linha de aceite vazia, porque linha
 * vazia com rótulo já parece etapa cumprida.
 */
export function MudancasDaInfraestrutura({
  pedidos,
  tokenCsrf,
  acaoAceite,
  podeAceitar,
}: MudancasDaInfraestruturaProps) {
  return (
    <section
      id="pedidos-de-mudanca"
      aria-labelledby="pedidos-de-mudanca-titulo"
      className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-5"
    >
      <h2
        id="pedidos-de-mudanca-titulo"
        className="text-[0.9375rem] font-semibold text-ink"
      >
        Pedidos de mudança
      </h2>
      <p className="mt-1 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
        O que a sua empresa já pediu de alteração na infraestrutura, em que etapa cada pedido está
        e o que falta para ele andar. Nada é executado sem validação técnica da Flex e sem o seu
        aceite quando há valor.
      </p>

      {pedidos.length === 0 ? (
        <p className="mt-4 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
          Nenhum pedido de mudança até agora. Quando você pedir uma expansão acima, ela aparece
          aqui com a etapa em que está.
        </p>
      ) : (
        <ul className="mt-5 divide-y divide-line border-t border-line">
          {pedidos.map((pedido) => (
            <Pedido
              key={pedido.id}
              pedido={pedido}
              tokenCsrf={tokenCsrf}
              acaoAceite={acaoAceite}
              podeAceitar={podeAceitar}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function Pedido({
  pedido,
  tokenCsrf,
  acaoAceite,
  podeAceitar,
}: {
  pedido: SolicitacaoDeMudanca;
  tokenCsrf: string;
  acaoAceite: AcaoAceite;
  podeAceitar: boolean;
}) {
  const carimbos = carimbosDoPedido(pedido);
  const aguardaAceite =
    temValorDaFlex(pedido) &&
    pedido.aceitoEm === null &&
    (pedido.status === 'AGUARDANDO_PAGAMENTO' || pedido.status === 'APROVADA');

  return (
    <li className="py-4 first:pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
        <h3 className="text-[0.9375rem] font-medium text-ink">
          {ROTULO_TIPO_MUDANCA[pedido.tipo]}
          {pedido.ambienteNome ? (
            <span className="font-normal text-muted"> · {pedido.ambienteNome}</span>
          ) : null}
        </h3>
        <Etiqueta
          tom={tomDoEstadoMudanca(pedido.status)}
          descricao={DESCRICAO_STATUS_MUDANCA[pedido.status]}
        >
          {ROTULO_STATUS_MUDANCA[pedido.status]}
        </Etiqueta>
      </div>

      <p className="mt-1.5 max-w-[62ch] whitespace-pre-line text-[0.8125rem] leading-relaxed text-ink-soft">
        {pedido.escopo}
      </p>

      {pedido.status === 'RECUSADA' ? (
        <Aviso tom="alerta" titulo="Pedido recusado" className="mt-3">
          {pedido.motivoRecusa ?? 'Sem motivo registrado.'}
        </Aviso>
      ) : (
        <Trilho status={pedido.status} />
      )}

      {temValorDaFlex(pedido) ? (
        <Valores pedido={pedido} />
      ) : precoPorDefinir(pedido) && pedido.status !== 'RECUSADA' ? (
        <p className="mt-3 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
          O valor desta mudança ainda está sendo definido pela equipe comercial. Quando ele for
          informado, ele aparece aqui e você aceita antes de qualquer execução ou cobrança.
        </p>
      ) : null}

      <dl className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {carimbos.map((carimbo) => (
          <div key={carimbo.rotulo} className="flex flex-wrap items-baseline gap-x-2">
            <dt className="text-xs text-muted">{carimbo.rotulo}</dt>
            <dd className="text-xs tabular-nums text-ink-soft">{carimbo.valor}</dd>
          </div>
        ))}
      </dl>

      {pedido.riscoIndisponibilidade ? (
        <p className="mt-2.5 max-w-[62ch] text-xs leading-relaxed text-muted">
          Esta mudança derruba o ambiente por alguns minutos. Ela só é executada em janela de
          manutenção combinada e com política de backup registrada.
          {pedido.janelaInicio && pedido.janelaFim
            ? ` Janela combinada: ${dataHoraBR(pedido.janelaInicio)} até ${dataHoraBR(pedido.janelaFim)}.`
            : ''}
        </p>
      ) : null}

      {aguardaAceite ? (
        podeAceitar ? (
          <FormularioDeAceite pedido={pedido} tokenCsrf={tokenCsrf} acao={acaoAceite} />
        ) : (
          <p className="mt-3 max-w-[62ch] text-xs leading-relaxed text-muted">
            Este pedido espera o aceite do valor. O seu perfil não inclui essa permissão — quem
            administra a conta na Central pode aceitar.
          </p>
        )
      ) : null}
    </li>
  );
}

/**
 * O trilho de etapas: sete marcas, a atual cheia, as cumpridas marcadas e as
 * seguintes abertas.
 *
 * `aria-hidden`, com a mesma informação em texto ao lado: a barra é atalho
 * visual, não a única maneira de saber onde o pedido está.
 */
function Trilho({ status }: { status: SolicitacaoDeMudanca['status'] }) {
  const posicao = ORDEM_MUDANCA.indexOf(status);
  return (
    <div className="mt-3">
      <div className="flex items-center gap-1" aria-hidden="true">
        {ORDEM_MUDANCA.map((etapa, indice) => (
          <span key={etapa} className="flex min-w-0 flex-1 items-center gap-1">
            <span
              className={
                indice <= posicao
                  ? 'h-1.5 w-full rounded-full bg-coral'
                  : 'h-1.5 w-full rounded-full bg-line-strong'
              }
            />
          </span>
        ))}
      </div>
      <p className="mt-1.5 max-w-[62ch] text-xs leading-relaxed text-muted">
        Etapa {posicao + 1} de {ORDEM_MUDANCA.length}. {DESCRICAO_STATUS_MUDANCA[status]}
      </p>
    </div>
  );
}

function Valores({ pedido }: { pedido: SolicitacaoDeMudanca }) {
  return (
    <dl className="mt-3 divide-y divide-line border-y border-line">
      {pedido.precoCentavos !== null && pedido.precoCentavos > 0 ? (
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 py-2">
          <dt className="text-[0.8125rem] text-muted">Acréscimo na mensalidade</dt>
          <dd className="text-[0.9375rem] font-semibold tabular-nums text-ink">
            {formatarReais(pedido.precoCentavos)} por mês
          </dd>
        </div>
      ) : null}
      {pedido.proporcionalCentavos !== null && pedido.proporcionalCentavos > 0 ? (
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 py-2">
          <dt className="text-[0.8125rem] text-muted">Proporcional do mês da mudança</dt>
          <dd className="text-[0.9375rem] font-semibold tabular-nums text-ink">
            {formatarReais(pedido.proporcionalCentavos)}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

function FormularioDeAceite({
  pedido,
  tokenCsrf,
  acao,
}: {
  pedido: SolicitacaoDeMudanca;
  tokenCsrf: string;
  acao: AcaoAceite;
}) {
  const [estado, enviar] = useFormState(acao, ESTADO_MUTACAO_MUDANCA_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const router = useRouter();
  const confirmacao = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    setEnviando(false);
    if (!estado.gravado && !estado.erro) return;
    if (estado.gravado) {
      router.refresh();
      confirmacao.current?.focus();
    }
  }, [estado.gravado, estado.erro, estado.tentativa, router]);

  return (
    <div className="mt-3 rounded-md border border-line bg-surface-sunken p-3.5">
      <h4 className="text-[0.8125rem] font-medium text-ink">Aceitar o valor</h4>
      <p className="mt-1 max-w-[62ch] text-xs leading-relaxed text-muted">
        O aceite autoriza a Flex a executar a mudança e a cobrar os valores acima. Enquanto ele não
        for dado, nada entra na sua fatura e nada é alterado no ambiente.
      </p>

      {estado.erro ? (
        <Aviso tom="erro" titulo="O aceite não passou" urgente className="mt-3">
          {estado.erro}
        </Aviso>
      ) : null}

      {estado.gravado ? (
        <div ref={confirmacao} tabIndex={-1} className="mt-3 outline-none">
          <Aviso tom="sucesso" titulo="Valor aceito">
            A equipe da Flex Auction agenda a execução e você acompanha a etapa aqui.
          </Aviso>
        </div>
      ) : null}

      <form action={enviar} onSubmit={() => setEnviando(true)} className="mt-3">
        <input type="hidden" name={CAMPO_CSRF} value={tokenCsrf} />
        <input type="hidden" name={CAMPO_SOLICITACAO.solicitacao} value={pedido.id} />
        <Botao type="submit" variante="primario" disabled={enviando}>
          {enviando ? 'Registrando…' : 'Aceitar o valor e autorizar a execução'}
        </Botao>
      </form>
    </div>
  );
}

/** Só o que aconteceu, com data. Carimbo ausente não gera linha. */
function carimbosDoPedido(
  pedido: SolicitacaoDeMudanca,
): Array<{ rotulo: string; valor: string }> {
  const linhas: Array<{ rotulo: string; valor: string }> = [
    { rotulo: 'Pedido em', valor: dataHoraBR(pedido.solicitadoEm) },
  ];
  const talvez = (rotulo: string, quando: string | null) => {
    if (quando) linhas.push({ rotulo, valor: dataHoraBR(quando) });
  };
  talvez('Validado tecnicamente em', pedido.validadoTecnicamenteEm);
  talvez('Aprovado em', pedido.aprovadoEm);
  talvez('Valor aceito em', pedido.aceitoEm);
  talvez('Execução marcada para', pedido.agendadoPara);
  talvez('Execução iniciada em', pedido.executadoEm);
  talvez('Concluído em', pedido.concluidoEm);
  return linhas;
}
