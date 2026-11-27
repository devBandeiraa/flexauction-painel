'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { Botao } from '@/components/ui/Botao';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Aviso } from '@/components/ui/Aviso';
import { Campo } from '@/components/ui/Campo';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { Selecao } from '@/components/ui/Selecao';
import {
  CAMPO_PEDIDO,
  ESTADO_PEDIDO_ALTERACAO_INICIAL,
  type EstadoPedidoAlteracao,
} from '@/lib/central/estados';
import { LIMITE_SOLICITACAO } from '@/lib/cadastro/dados-sensiveis';
import type { Solicitacao, StatusSolicitacao } from '@/lib/cadastro/solicitacoes-cadastrais';

export type OpcaoCampoSensivel = {
  valor: string;
  rotulo: string;
  ajuda: string;
  limite: number;
};

export type PedidosDeAlteracaoProps = {
  pedidos: readonly Solicitacao[];
  /** Os campos sensíveis, na ordem da ficha. Vem do servidor, não do cliente. */
  campos: readonly OpcaoCampoSensivel[];
  podePedir: boolean;
  /** Frase do porquê, quando o perfil não pede. */
  motivoSemPedido?: string;
  acaoPedido: (
    anterior: EstadoPedidoAlteracao,
    dados: FormData,
  ) => Promise<EstadoPedidoAlteracao>;
  acaoCancelamento: (
    anterior: EstadoPedidoAlteracao,
    dados: FormData,
  ) => Promise<EstadoPedidoAlteracao>;
  tokenCsrf: string;
};

const TOM: Record<StatusSolicitacao, TomEtiqueta> = {
  PENDENTE: 'informacao',
  APROVADA: 'sucesso',
  RECUSADA: 'erro',
  CANCELADA: 'neutro',
};

const NOME_DO_STATUS: Record<StatusSolicitacao, string> = {
  PENDENTE: 'Em análise',
  APROVADA: 'Aprovado',
  RECUSADA: 'Recusado',
  CANCELADA: 'Cancelado',
};

const EXPLICACAO: Record<StatusSolicitacao, string> = {
  PENDENTE: 'A nossa equipe ainda não decidiu este pedido.',
  APROVADA: 'O valor pedido passou a valer na ficha da empresa.',
  RECUSADA: 'O valor não foi alterado. O motivo está ao lado.',
  CANCELADA: 'O pedido foi retirado antes da decisão.',
};

function quandoLegivel(iso: string): string {
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return iso;
  return data.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Botão que mostra o próprio progresso: o formulário é de uma ação só. */
function BotaoEnviar({ children }: { children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" carregando={pending}>
      {children}
    </Botao>
  );
}

function BotaoCancelar() {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" variante="fantasma" tamanho="md" carregando={pending}>
      Cancelar pedido
    </Botao>
  );
}

/**
 * Pedido de alteração de dado sensível, na Central (seção 5.2).
 *
 * Mora dentro da seção "Identificação da empresa" porque é a resposta à
 * pergunta que aquela seção levanta: "e se este dado estiver errado?". Antes
 * desta tarefa a resposta era um parágrafo mandando a pessoa ligar para alguém.
 *
 * Três partes, na ordem do que a pessoa precisa saber: o que já está em
 * análise, como pedir, e o que já foi decidido. O formulário fica recolhido
 * enquanto não há nada a corrigir — num bloco que é de leitura, três campos
 * abertos competem com o dado que a pessoa veio ver —, e abre sozinho quando o
 * servidor devolve recusa: erro escondido atrás de um botão é erro que ninguém
 * encontra.
 */
export function PedidosDeAlteracao({
  pedidos,
  campos,
  podePedir,
  motivoSemPedido,
  acaoPedido,
  acaoCancelamento,
  tokenCsrf,
}: PedidosDeAlteracaoProps) {
  const [estado, enviar] = useFormState(acaoPedido, ESTADO_PEDIDO_ALTERACAO_INICIAL);
  const [estadoCancelamento, cancelar] = useFormState(
    acaoCancelamento,
    ESTADO_PEDIDO_ALTERACAO_INICIAL,
  );
  const [aberto, setAberto] = React.useState(false);
  const formulario = React.useRef<HTMLFormElement>(null);

  const temRecusa = Boolean(estado.erro) || Boolean(estado.campos);

  React.useEffect(() => {
    if (!estado.tentativa) return;
    if (temRecusa) setAberto(true);
    // Pedido aceito: o formulário se recolhe, porque o que importa agora é a
    // linha nova da lista — e deixá-lo aberto com os campos limpos parece
    // convite a mandar o mesmo pedido de novo.
    if (estado.pedido) setAberto(false);
  }, [estado.tentativa, estado.pedido, temRecusa]);

  React.useEffect(() => {
    if (!estado.tentativa || !temRecusa) return;
    const invalido = formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    invalido?.focus();
  }, [estado.tentativa, temRecusa]);

  const pendentes = pedidos.filter((p) => p.status === 'PENDENTE');
  const decididos = pedidos.filter((p) => p.status !== 'PENDENTE');
  const emAnalise = new Set(pendentes.map((p) => p.campo));
  const disponiveis = campos.filter((c) => !emAnalise.has(c.valor as never));

  const campos_ = estado.campos ?? {};
  const valor = (nome: string) => estado.valores?.[nome] ?? '';
  const escolhido = campos.find((c) => c.valor === valor(CAMPO_PEDIDO.campo));

  return (
    <div className="mt-6 space-y-5 border-t border-line pt-6">
      <div>
        <h3 className="text-sm font-semibold text-navy">Pedir alteração destes dados</h3>
        <p className="mt-1 max-w-[58ch] text-sm leading-relaxed text-muted">
          Você envia o novo valor com a justificativa; a nossa equipe confere e responde aqui
          mesmo. Até a aprovação, o dado continua como está.
        </p>
      </div>

      {estado.pedido ? (
        <Aviso tom="sucesso" urgente titulo="Pedido enviado">
          <p>
            Recebemos o pedido de alteração de {estado.pedido.toLowerCase()}. Ele aparece abaixo
            como “em análise” até a nossa equipe responder.
          </p>
        </Aviso>
      ) : null}

      {estado.erro ? (
        <Aviso tom="erro" urgente titulo="Não foi possível enviar o pedido">
          <p>{estado.erro}</p>
        </Aviso>
      ) : null}

      {estadoCancelamento.cancelado ? (
        <Aviso tom="informacao" urgente titulo="Pedido cancelado">
          <p>
            O pedido de alteração de {estadoCancelamento.cancelado.toLowerCase()} foi retirado.
            Você pode enviar outro para esse mesmo dado.
          </p>
        </Aviso>
      ) : null}

      {estadoCancelamento.erro ? (
        <Aviso tom="erro" urgente titulo="Não foi possível cancelar">
          <p>{estadoCancelamento.erro}</p>
        </Aviso>
      ) : null}

      {/* Parte 1 — o que está em análise. Vem antes do formulário: é o que
          explica por que um campo pode não estar na lista de escolha. */}
      {pendentes.length > 0 ? (
        <ul className="space-y-3">
          {pendentes.map((pedido) => (
            <li
              key={pedido.id}
              className="rounded-lg border border-info/25 bg-info-bg/40 p-4 text-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                <span className="font-medium text-ink">{pedido.rotulo}</span>
                <Etiqueta tom={TOM.PENDENTE} descricao={EXPLICACAO.PENDENTE}>
                  {NOME_DO_STATUS.PENDENTE}
                </Etiqueta>
              </div>
              <p className="mt-2 break-words text-ink-soft">
                De <span className="text-ink">{pedido.valorAtual ?? 'não informado'}</span> para{' '}
                <span className="font-medium text-ink">{pedido.valorSolicitado}</span>
              </p>
              {pedido.justificativa ? (
                <p className="mt-1.5 whitespace-pre-line break-words text-muted">
                  {pedido.justificativa}
                </p>
              ) : null}
              <p className="mt-2 text-xs text-muted">
                Pedido por {pedido.solicitadoPor} em {quandoLegivel(pedido.solicitadoEm)}
              </p>
              {podePedir ? (
                <form action={cancelar} className="mt-3">
                  <input type="hidden" name="_csrf" value={tokenCsrf} />
                  <input type="hidden" name={CAMPO_PEDIDO.pedido} value={pedido.id} />
                  <BotaoCancelar />
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {/* Parte 2 — o formulário. */}
      {!podePedir ? (
        <p className="text-sm text-muted">
          {motivoSemPedido ??
            'O seu perfil não envia pedido de alteração destes dados. Quem administra a conta da sua empresa na Central pode enviá-lo.'}
        </p>
      ) : disponiveis.length === 0 ? (
        <p className="text-sm text-muted">
          Todos estes dados já têm pedido em análise. Para trocar um valor pedido, cancele o
          pedido correspondente acima e envie outro.
        </p>
      ) : aberto ? (
        <form ref={formulario} action={enviar} noValidate className="space-y-5">
          <input type="hidden" name="_csrf" value={tokenCsrf} />

          <Selecao
            id={CAMPO_PEDIDO.campo}
            name={CAMPO_PEDIDO.campo}
            rotulo="Qual dado mudou"
            vazio="Escolha o dado"
            opcoes={disponiveis.map((c) => ({ valor: c.valor, rotulo: c.rotulo }))}
            defaultValue={valor(CAMPO_PEDIDO.campo)}
            erro={campos_[CAMPO_PEDIDO.campo]}
          />

          <Campo
            id={CAMPO_PEDIDO.valor}
            name={CAMPO_PEDIDO.valor}
            rotulo="Novo valor"
            ajuda={escolhido?.ajuda ?? 'O valor como ele deve passar a constar na ficha.'}
            defaultValue={valor(CAMPO_PEDIDO.valor)}
            erro={campos_[CAMPO_PEDIDO.valor]}
            maxLength={escolhido?.limite ?? 600}
          />

          <AreaTexto
            id={CAMPO_PEDIDO.justificativa}
            name={CAMPO_PEDIDO.justificativa}
            rotulo="Justificativa"
            ajuda="O que mudou e onde está registrado: alteração contratual, nova procuração, decisão de assembleia."
            rows={3}
            limite={LIMITE_SOLICITACAO.justificativa}
            maxLength={LIMITE_SOLICITACAO.justificativa}
            defaultValue={valor(CAMPO_PEDIDO.justificativa)}
            erro={campos_[CAMPO_PEDIDO.justificativa]}
          />

          <div className="flex flex-wrap items-center gap-3">
            <BotaoEnviar>Enviar pedido</BotaoEnviar>
            <Botao type="button" variante="fantasma" onClick={() => setAberto(false)}>
              Fechar
            </Botao>
          </div>
        </form>
      ) : (
        <Botao type="button" variante="neutro" onClick={() => setAberto(true)}>
          Pedir alteração
        </Botao>
      )}

      {/* Parte 3 — o que já foi decidido. */}
      {decididos.length > 0 ? (
        <div className="space-y-3">
          <h4 className="text-[0.8125rem] font-semibold uppercase tracking-wide text-ink-soft">
            Pedidos já respondidos
          </h4>
          <ul className="divide-y divide-line">
            {decididos.map((pedido) => (
              <li key={pedido.id} className="py-3 text-sm first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                  <span className="font-medium text-ink">{pedido.rotulo}</span>
                  <Etiqueta tom={TOM[pedido.status]} descricao={EXPLICACAO[pedido.status]}>
                    {NOME_DO_STATUS[pedido.status]}
                  </Etiqueta>
                </div>
                <p className="mt-1.5 break-words text-ink-soft">
                  Pedido: <span className="text-ink">{pedido.valorSolicitado}</span>
                </p>
                {pedido.motivoDecisao ? (
                  <p className="mt-1 whitespace-pre-line break-words text-muted">
                    {pedido.motivoDecisao}
                  </p>
                ) : null}
                <p className="mt-1.5 text-xs text-muted">
                  {pedido.decididoEm ? `Respondido em ${quandoLegivel(pedido.decididoEm)}` : null}
                  {pedido.decididoPor ? ` por ${pedido.decididoPor}` : null}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
