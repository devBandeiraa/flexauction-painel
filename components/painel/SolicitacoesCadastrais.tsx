'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useFormState, useFormStatus } from 'react-dom';
import { Botao } from '@/components/ui/Botao';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Aviso } from '@/components/ui/Aviso';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { LIMITE_SOLICITACAO } from '@/lib/cadastro/dados-sensiveis';
import type { Solicitacao, StatusSolicitacao } from '@/lib/cadastro/solicitacoes-cadastrais';
import {
  CAMPO_DECISAO_CADASTRAL,
  ESTADO_DECISAO_CADASTRAL_INICIAL,
  type EstadoDecisaoCadastral,
} from '@/lib/clientes/estados-cliente';

export type AcaoDecisaoCadastral = (
  anterior: EstadoDecisaoCadastral,
  dados: FormData,
) => Promise<EstadoDecisaoCadastral>;

export type SolicitacoesCadastraisProps = {
  /** A empresa dona dos pedidos. Vai no formulário; o servidor confere. */
  organizacaoId: string;
  pedidos: readonly Solicitacao[];
  tokenCsrf: string;
  acao: AcaoDecisaoCadastral;
  /** `cliente.editar`. Sem ela o bloco só lê. */
  pode: boolean;
};

const TOM: Record<StatusSolicitacao, TomEtiqueta> = {
  PENDENTE: 'alerta',
  APROVADA: 'sucesso',
  RECUSADA: 'erro',
  CANCELADA: 'neutro',
};

const NOME_DO_STATUS: Record<StatusSolicitacao, string> = {
  PENDENTE: 'Aguardando decisão',
  APROVADA: 'Aprovado',
  RECUSADA: 'Recusado',
  CANCELADA: 'Cancelado pela empresa',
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

/**
 * Par "de → para" do pedido.
 *
 * O "de" é o valor de **agora** na ficha, não o que o pedido registrou: é com
 * o valor de agora que a aprovação vai gravar a trilha.
 */
function Passagem({ pedido }: { pedido: Solicitacao }) {
  return (
    <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
      <dt className="text-ink-soft">Valor atual</dt>
      <dd className="break-words text-ink">{pedido.valorAtual ?? 'Não informado'}</dd>
      <dt className="text-ink-soft">Valor pedido</dt>
      <dd className="break-words font-medium text-ink">{pedido.valorSolicitado}</dd>
    </dl>
  );
}

function BotoesDaDecisao() {
  const { pending } = useFormStatus();
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <Botao
        type="submit"
        name={CAMPO_DECISAO_CADASTRAL.decisao}
        value="aprovar"
        carregando={pending}
        rotuloCarregando="Gravando"
      >
        Aprovar e aplicar
      </Botao>
      <Botao
        type="submit"
        variante="neutro"
        name={CAMPO_DECISAO_CADASTRAL.decisao}
        value="recusar"
        disabled={pending}
      >
        Recusar
      </Botao>
    </div>
  );
}

/**
 * Pedidos de alteração de dado sensível, na ficha do cliente (tarefa 4.4).
 *
 * O bloco fica na coluna larga da ficha, junto do cadastro que ele altera, e
 * não na coluna do estado: o que ele decide é o conteúdo da ficha, não a
 * situação da conta.
 *
 * Três coisas ditas antes do clique, porque as três mudam o resultado:
 *
 *  - **aprovar aplica na hora.** Não há etapa seguinte: o valor entra na ficha
 *    e a trilha registra a passagem, com autor, data e os dois valores;
 *  - **o motivo da recusa é lido pela empresa na Central.** Não é nota de
 *    equipe, e por isso é obrigatório ao recusar;
 *  - **a ficha pode ter mudado depois do pedido.** Quando mudou, o cartão diz
 *    isso em voz alta: aprovar sem ver que o valor atual já não é o que a
 *    empresa viu seria decidir sobre outra realidade.
 */
export function SolicitacoesCadastrais({
  organizacaoId,
  pedidos,
  tokenCsrf,
  acao,
  pode,
}: SolicitacoesCadastraisProps) {
  const [estado, decidir] = useFormState(acao, ESTADO_DECISAO_CADASTRAL_INICIAL);
  const router = useRouter();

  // Gravou: a ficha inteira relê o servidor, porque a aprovação muda o cadastro
  // desenhado acima deste bloco e a lista de pendentes abaixo dele.
  React.useEffect(() => {
    if (estado.decidido) router.refresh();
  }, [estado.tentativa, estado.decidido, router]);

  const pendentes = pedidos.filter((p) => p.status === 'PENDENTE');
  const decididos = pedidos.filter((p) => p.status !== 'PENDENTE');
  const campos = estado.campos ?? {};

  return (
    // Mesma moldura dos blocos irmãos da ficha (`Painel`, em `FichaCliente`):
    // cabeçalho em caixa alta sobre a faixa recuada, borda e sombra iguais. Um
    // bloco com título de outro tamanho no meio da coluna seria o mesmo
    // controle com duas aparências.
    <section className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line bg-surface-sunken/60 px-4 py-2.5">
        <h2 className="text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">
          Pedidos de alteração cadastral
        </h2>
        {pendentes.length > 0 ? (
          <Etiqueta tom="alerta" descricao="Pedidos que ainda esperam decisão da equipe.">
            {pendentes.length === 1 ? '1 aguardando' : `${pendentes.length} aguardando`}
          </Etiqueta>
        ) : null}
      </div>

      <div className="space-y-4 px-4 py-4">
        <p className="max-w-[60ch] text-[0.8125rem] leading-relaxed text-muted">
          A empresa não altera razão social, CNPJ e representante legal sozinha: ela pede, e a
          decisão é aqui. Aprovar aplica o valor na ficha e registra a alteração na auditoria.
        </p>
        {estado.decidido ? (
          <Aviso
            tom={estado.aprovado ? 'sucesso' : 'informacao'}
            urgente
            titulo={estado.aprovado ? 'Pedido aprovado' : 'Pedido recusado'}
          >
            <p>
              {!estado.aprovado
                ? `O pedido de ${estado.decidido.toLowerCase()} foi recusado e a ficha não mudou. A empresa lê o motivo na Central.`
                : estado.alterou
                  ? `${estado.decidido} foi atualizado na ficha, com registro na auditoria.`
                  : // Aprovação que não mudou nada não gera linha de trilha, e
                    // dizer "com registro na auditoria" mandaria alguém
                    // procurar um evento que não existe.
                    `A ficha já estava com o valor pedido, então ${estado.decidido.toLowerCase()} não mudou. O pedido foi fechado como aprovado.`}
            </p>
          </Aviso>
        ) : null}

        {estado.erro ? (
          <Aviso tom="erro" urgente titulo="Não foi possível gravar a decisão">
            <p>{estado.erro}</p>
          </Aviso>
        ) : null}

        {pedidos.length === 0 ? (
          <p className="text-sm text-muted">
            Esta empresa nunca pediu alteração de razão social, CNPJ ou representante legal.
          </p>
        ) : null}

        {pendentes.map((pedido) => (
          <article key={pedido.id} className="rounded-lg border border-warning/30 bg-warning-bg/30 p-4">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <h3 className="text-sm font-semibold text-ink">{pedido.rotulo}</h3>
              <Etiqueta tom={TOM.PENDENTE}>{NOME_DO_STATUS.PENDENTE}</Etiqueta>
            </div>

            <Passagem pedido={pedido} />

            {pedido.fichaMudou ? (
              <p className="mt-3 text-sm text-warning">
                A ficha mudou depois do pedido: quando a empresa pediu, o valor era “
                {pedido.valorAnterior ?? 'não informado'}”. Aprovar grava a passagem a partir do
                valor atual.
              </p>
            ) : null}

            {pedido.justificativa ? (
              <div className="mt-3">
                <p className="text-[0.8125rem] font-medium text-ink-soft">
                  Justificativa da empresa
                </p>
                <p className="mt-0.5 whitespace-pre-line break-words text-sm text-ink">
                  {pedido.justificativa}
                </p>
              </div>
            ) : null}

            <p className="mt-3 text-xs text-muted">
              Pedido por {pedido.solicitadoPor} em {quandoLegivel(pedido.solicitadoEm)}
            </p>

            {pode ? (
              <form action={decidir} noValidate className="mt-4 space-y-3">
                <input type="hidden" name="_csrf" value={tokenCsrf} />
                <input
                  type="hidden"
                  name={CAMPO_DECISAO_CADASTRAL.organizacao}
                  value={organizacaoId}
                />
                <input type="hidden" name={CAMPO_DECISAO_CADASTRAL.pedido} value={pedido.id} />
                <AreaTexto
                  id={`${CAMPO_DECISAO_CADASTRAL.motivo}-${pedido.id}`}
                  name={CAMPO_DECISAO_CADASTRAL.motivo}
                  rotulo="Motivo da decisão"
                  ajuda="A empresa lê este texto na Central. Obrigatório ao recusar."
                  rows={2}
                  limite={LIMITE_SOLICITACAO.motivoDecisao}
                  maxLength={LIMITE_SOLICITACAO.motivoDecisao}
                  // Só o cartão que foi enviado recebe o erro: o estado é um
                  // para todos, e pintar os cinco campos por causa de um
                  // seria acusar pedidos que ninguém tentou decidir.
                  erro={
                    estado.pedido === pedido.id
                      ? campos[CAMPO_DECISAO_CADASTRAL.motivo]
                      : undefined
                  }
                />
                <BotoesDaDecisao />
              </form>
            ) : (
              <p className="mt-4 text-sm text-muted">
                Seu perfil não decide pedido de alteração cadastral. Fale com um administrador
                master.
              </p>
            )}
          </article>
        ))}

        {decididos.length > 0 ? (
          <div>
            <h3 className="text-[0.8125rem] font-semibold uppercase tracking-wide text-ink-soft">
              Já decididos
            </h3>
            <ul className="mt-2 divide-y divide-line">
              {decididos.map((pedido) => (
                <li key={pedido.id} className="py-3 text-sm first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                    <span className="font-medium text-ink">{pedido.rotulo}</span>
                    <Etiqueta tom={TOM[pedido.status]}>{NOME_DO_STATUS[pedido.status]}</Etiqueta>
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
                    {pedido.decididoEm ? `Decidido em ${quandoLegivel(pedido.decididoEm)}` : null}
                    {pedido.decididoPor ? ` por ${pedido.decididoPor}` : null}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}
