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
import { cn } from '@/lib/utils';
import {
  CAIXA,
  LINHA_LISTA,
  NOTA,
  SECAO,
  SECAO_CABECALHO,
  SECAO_TITULO,
  TEXTO,
  TEXTO_APOIO,
  TIPO,
} from './estilo';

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
    <dl className="mt-2 grid gap-x-4 gap-y-1 text-[13px] leading-[18px] sm:grid-cols-[auto_minmax(0,1fr)]">
      <dt className="text-fx-text-2">Valor atual</dt>
      <dd className="break-words text-fx-text-1">{pedido.valorAtual ?? 'Não informado'}</dd>
      <dt className="text-fx-text-2">Valor pedido</dt>
      <dd className="break-words font-semibold text-fx-text-1">{pedido.valorSolicitado}</dd>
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
    // a seção do canvas, com a barra e o título 15/600. Um bloco com título de
    // outro tamanho no meio da coluna seria o mesmo controle com duas
    // aparências.
    <section className={SECAO}>
      <div className={SECAO_CABECALHO}>
        <h2 className={SECAO_TITULO}>Pedidos de alteração cadastral</h2>
        {pendentes.length > 0 ? (
          <Etiqueta tom="alerta" descricao="Pedidos que ainda esperam decisão da equipe.">
            {pendentes.length === 1 ? '1 aguardando' : `${pendentes.length} aguardando`}
          </Etiqueta>
        ) : null}
      </div>

      <div className="space-y-4">
        <p className={cn('max-w-[60ch]', TEXTO_APOIO)}>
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
          <p className={TEXTO_APOIO}>
            Esta empresa nunca pediu alteração de razão social, CNPJ ou representante legal.
          </p>
        ) : null}

        {/* Pedido aberto em caixa neutra: quem diz "espera decisão" é a
            etiqueta laranja, e ela só se destaca sobre fundo sem tom. */}
        {pendentes.map((pedido) => (
          <article key={pedido.id} className={cn(CAIXA, 'p-4')}>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <h3 className="text-[14px] font-semibold leading-5 text-fx-text-1">{pedido.rotulo}</h3>
              <Etiqueta tom={TOM.PENDENTE}>{NOME_DO_STATUS.PENDENTE}</Etiqueta>
            </div>

            <Passagem pedido={pedido} />

            {pedido.fichaMudou ? (
              <p className="mt-3 text-[13px] font-medium leading-[18px] text-fx-warn-strong">
                A ficha mudou depois do pedido: quando a empresa pediu, o valor era “
                {pedido.valorAnterior ?? 'não informado'}”. Aprovar grava a passagem a partir do
                valor atual.
              </p>
            ) : null}

            {pedido.justificativa ? (
              <div className="mt-3">
                <p className="text-[12px] font-medium leading-4 text-fx-text-2">
                  Justificativa da empresa
                </p>
                <p className={cn('mt-0.5 whitespace-pre-line break-words', TEXTO)}>
                  {pedido.justificativa}
                </p>
              </div>
            ) : null}

            <p className={cn('mt-3', NOTA)}>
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
              <p className={cn('mt-4', TEXTO_APOIO)}>
                Seu perfil não decide pedido de alteração cadastral. Fale com um administrador
                master.
              </p>
            )}
          </article>
        ))}

        {decididos.length > 0 ? (
          <div>
            <h3 className={TIPO.overline}>Já decididos</h3>
            <ul className="mt-2">
              {decididos.map((pedido) => (
                <li key={pedido.id} className={LINHA_LISTA}>
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                    <span className="text-[13px] font-semibold leading-[18px] text-fx-text-1">
                      {pedido.rotulo}
                    </span>
                    <Etiqueta tom={TOM[pedido.status]}>{NOME_DO_STATUS[pedido.status]}</Etiqueta>
                  </div>
                  <p className={cn('mt-1.5 break-words', TEXTO_APOIO)}>
                    Pedido: <span className="text-fx-text-1">{pedido.valorSolicitado}</span>
                  </p>
                  {pedido.motivoDecisao ? (
                    <p className={cn('mt-1 whitespace-pre-line break-words', TEXTO_APOIO)}>
                      {pedido.motivoDecisao}
                    </p>
                  ) : null}
                  <p className={cn('mt-1.5', NOTA)}>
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
