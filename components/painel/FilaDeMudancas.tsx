'use client';

import * as React from 'react';
import { useFormState } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { tomDoEstadoMudanca } from '@/components/ui/tom-mudanca';
import { CAMPO_CSRF } from '@/lib/seguranca/csrf-comum';
import { formatarReais } from '@/lib/dominio/dinheiro';
import { dataHoraBR, localDeBrasilia } from '@/lib/dominio/formato';
import {
  CAMPO_SOLICITACAO,
  DEFINICAO_ACAO,
  ESTADO_MUTACAO_MUDANCA_INICIAL,
  FRASE_REQUISITO,
  LIMITE_MOTIVO_RECUSA,
  LIMITE_POLITICA_BACKUP,
  ROTULO_STATUS_MUDANCA,
  ROTULO_TIPO_MUDANCA,
  acoesDisponiveis,
  precoPorDefinir,
  requisitosDaExecucao,
  temValorDaFlex,
  type AcaoMudanca,
  type EstadoMutacaoMudanca,
} from '@/lib/infraestrutura/solicitacoes-tipos';
import type { ItemDaFila } from '@/lib/infraestrutura/solicitacoes';

export type AcaoDecisao = (
  anterior: EstadoMutacaoMudanca,
  dados: FormData,
) => Promise<EstadoMutacaoMudanca>;

export type FilaDeMudancasProps = {
  itens: readonly ItemDaFila[];
  tokenCsrf: string;
  acao: AcaoDecisao;
  /** `infra.aprovar`. Sem ela a fila é leitura. */
  podeDecidir: boolean;
};

/**
 * A fila de solicitações de mudança de infraestrutura (seções 5.6, 6.7 e 7;
 * tarefa 6.8).
 *
 * ---------------------------------------------------------------------------
 * O que a fila mostra antes de qualquer botão
 * ---------------------------------------------------------------------------
 * **O que falta.** Cada linha lista os requisitos pendentes da execução —
 * validação técnica, aprovação, aceite do cliente, janela e backup quando há
 * risco, e o agendamento. É o que transforma "Iniciar execução" de um botão que
 * recusa num botão que a pessoa sabe quando usar.
 *
 * As ações oferecidas são as transições válidas do estado atual (seção 7), e
 * nada mais. Oferecer as oito e deixar o servidor recusar ensinaria errado o
 * que o fluxo permite — a mesma escolha do controle de estado do cliente.
 */
export function FilaDeMudancas({ itens, tokenCsrf, acao, podeDecidir }: FilaDeMudancasProps) {
  if (itens.length === 0) {
    return (
      <p className="rounded-lg border border-line bg-surface p-4 text-[0.8125rem] leading-relaxed text-muted sm:p-5">
        Nenhuma solicitação neste recorte. Quando um cliente pedir uma expansão na Central, ela
        aparece aqui.
      </p>
    );
  }

  return (
    <ul className="space-y-3">
      {itens.map((item) => (
        <Linha
          key={item.id}
          item={item}
          tokenCsrf={tokenCsrf}
          acao={acao}
          podeDecidir={podeDecidir}
        />
      ))}
    </ul>
  );
}

function Linha({
  item,
  tokenCsrf,
  acao,
  podeDecidir,
}: {
  item: ItemDaFila;
  tokenCsrf: string;
  acao: AcaoDecisao;
  podeDecidir: boolean;
}) {
  const [escolhida, setEscolhida] = React.useState<AcaoMudanca | null>(null);
  const faltam = requisitosDaExecucao(item);
  const oferecidas = acoesDisponiveis(item);

  return (
    <li className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
        <div className="min-w-0">
          <h3 className="truncate text-[0.9375rem] font-medium text-navy">
            {item.empresaRotulo}
          </h3>
          <p className="mt-0.5 text-xs text-muted">
            {ROTULO_TIPO_MUDANCA[item.tipo]}
            {item.ambienteNome ? ` · ${item.ambienteNome}` : ''} · pedido por{' '}
            {item.solicitadoPorNome} em {dataHoraBR(item.solicitadoEm)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {item.riscoIndisponibilidade ? (
            <Etiqueta tom="alerta" descricao="Exige janela de manutenção e política de backup">
              Derruba o ambiente
            </Etiqueta>
          ) : null}
          <Etiqueta tom={tomDoEstadoMudanca(item.status)}>
            {ROTULO_STATUS_MUDANCA[item.status]}
          </Etiqueta>
        </div>
      </div>

      <p className="mt-2.5 max-w-prose whitespace-pre-line text-[0.8125rem] leading-relaxed text-ink-soft">
        {item.escopo}
      </p>

      {temValorDaFlex(item) ? (
        <p className="mt-2 text-[0.8125rem] tabular-nums text-ink-soft">
          {item.precoCentavos !== null && item.precoCentavos > 0
            ? `${formatarReais(item.precoCentavos)} por mês`
            : 'Sem acréscimo mensal'}
          {item.proporcionalCentavos !== null && item.proporcionalCentavos > 0
            ? ` · ${formatarReais(item.proporcionalCentavos)} de proporcional`
            : ''}
          {item.aceitoEm ? ` · aceito em ${dataHoraBR(item.aceitoEm)}` : ' · aceite pendente'}
        </p>
      ) : item.cobrancaDaFlex ? (
        // A Flex fatura esta infraestrutura e o preço ainda não foi definido:
        // dizer "sem valor da Flex" aqui seria falso, e era o que a tela dizia
        // antes de o pedido guardar quem cobra (achado da revisão da 6.8).
        <p className="mt-2 text-[0.8125rem] text-muted">
          Faturada pela Flex, com o preço por definir. Ele é informado na aprovação, e o cliente
          aceita antes da execução.
        </p>
      ) : (
        <p className="mt-2 text-[0.8125rem] text-muted">
          Sem valor da Flex: pedido técnico, cobrança do provedor com o cliente.
        </p>
      )}

      {faltam.length > 0 ? (
        <div className="mt-3 border-t border-line pt-3">
          <h4 className="text-xs font-medium uppercase tracking-[0.04em] text-muted">
            Falta para executar
          </h4>
          <ul className="mt-1.5 space-y-1">
            {faltam.map((requisito) => (
              <li key={requisito} className="text-[0.8125rem] leading-relaxed text-ink-soft">
                {FRASE_REQUISITO[requisito]}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="mt-3 border-t border-line pt-3 text-[0.8125rem] text-success">
          Todas as condições de execução estão cumpridas.
        </p>
      )}

      {!podeDecidir ? (
        <p className="mt-3 text-xs leading-relaxed text-muted">
          O seu perfil não inclui a permissão de aprovar mudança de infraestrutura, então esta fila é só leitura para você.
        </p>
      ) : oferecidas.length === 0 ? (
        <p className="mt-3 text-xs leading-relaxed text-muted">
          Este pedido terminou e não tem ação pendente.
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            {/* Uma ação em destaque por linha: a primeira da ordem, que é a
                que faz o pedido andar. Três botões vermelhos empilhados no
                celular competiam entre si e não diziam qual era o passo —
                medido em 320 px. */}
            {oferecidas.map((nome, indice) => (
              <Botao
                key={nome}
                type="button"
                variante={indice === 0 ? 'primario' : 'neutro'}
                aria-expanded={escolhida === nome}
                aria-controls={`acao-${item.id}`}
                onClick={() => setEscolhida(escolhida === nome ? null : nome)}
              >
                {DEFINICAO_ACAO[nome].rotulo}
              </Botao>
            ))}
          </div>

          {escolhida ? (
            // `key` pela ação: sem ela, trocar de ação reaproveita a mesma
            // instância e o erro da ação anterior fica à vista sob o título
            // da nova (achado da revisão da 6.8).
            <Formulario
              key={escolhida}
              id={`acao-${item.id}`}
              item={item}
              nome={escolhida}
              tokenCsrf={tokenCsrf}
              acao={acao}
              aoGravar={() => setEscolhida(null)}
            />
          ) : null}
        </>
      )}
    </li>
  );
}

/**
 * O formulário da ação escolhida, com os campos que **aquela** ação exige.
 *
 * Confirmar em duas etapas (escolher a ação, então enviar) é de propósito:
 * "Iniciar execução" e "Recusar" mudam o ambiente e o pedido do cliente, e um
 * clique único no meio de uma lista é clique errado por acidente. Não é modal:
 * a decisão não precisa de foco protegido, precisa do pedido continuar à vista.
 */
function Formulario({
  id,
  item,
  nome,
  tokenCsrf,
  acao,
  aoGravar,
}: {
  id: string;
  item: ItemDaFila;
  nome: AcaoMudanca;
  tokenCsrf: string;
  acao: AcaoDecisao;
  aoGravar: () => void;
}) {
  const [estado, enviar] = useFormState(acao, ESTADO_MUTACAO_MUDANCA_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const router = useRouter();
  const definicao = DEFINICAO_ACAO[nome];
  const campos = estado.campos ?? {};

  React.useEffect(() => {
    setEnviando(false);
    if (!estado.gravado) return;
    router.refresh();
    aoGravar();
    // `aoGravar` fecha o formulário, então ele não fica aberto repetindo uma
    // confirmação que a linha recarregada já conta pelo estado novo.
  }, [estado.gravado, estado.tentativa, router, aoGravar]);

  return (
    <form
      id={id}
      action={enviar}
      onSubmit={() => setEnviando(true)}
      className="mt-3 space-y-3 rounded-md border border-line bg-surface-sunken p-3.5"
    >
      <input type="hidden" name={CAMPO_CSRF} value={tokenCsrf} />
      <input type="hidden" name={CAMPO_SOLICITACAO.solicitacao} value={item.id} />
      <input type="hidden" name="organizacao" value={item.organizationId} />
      <input type="hidden" name={CAMPO_SOLICITACAO.acao} value={nome} />

      <p className="text-[0.8125rem] font-medium text-ink">{definicao.rotulo}</p>

      {estado.erro ? (
        <Aviso tom="erro" titulo="A ação não passou" urgente>
          {estado.erro}
        </Aviso>
      ) : null}

      {definicao.exigeMotivo ? (
        <AreaTexto
          id={`${id}-motivo`}
          name={CAMPO_SOLICITACAO.motivo}
          rotulo="Motivo da recusa"
          ajuda="O cliente lê este texto na Central."
          limite={LIMITE_MOTIVO_RECUSA}
          rows={3}
          erro={campos[CAMPO_SOLICITACAO.motivo]}
        />
      ) : null}

      {definicao.aceitaPreco && precoPorDefinir(item) ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo
            id={`${id}-preco`}
            name={CAMPO_SOLICITACAO.preco}
            rotulo="Acréscimo mensal, em reais"
            ajuda="O cliente aceita este valor antes da execução. Use 0 para cortesia."
            inputMode="decimal"
            placeholder="0,00"
            erro={campos[CAMPO_SOLICITACAO.preco]}
          />
          <Campo
            id={`${id}-proporcional`}
            name={CAMPO_SOLICITACAO.proporcional}
            rotulo="Proporcional do mês, em reais (opcional)"
            ajuda="Deixe em branco se não houver rateio."
            inputMode="decimal"
            placeholder="0,00"
            erro={campos[CAMPO_SOLICITACAO.proporcional]}
          />
        </div>
      ) : null}

      {definicao.exigeAgendamento ? (
        <>
          <Campo
            id={`${id}-agendado`}
            name={CAMPO_SOLICITACAO.agendadoPara}
            rotulo="Execução em (hora de Brasília)"
            type="datetime-local"
            defaultValue={item.agendadoPara ? localDeBrasilia(item.agendadoPara) : ''}
            erro={campos[CAMPO_SOLICITACAO.agendadoPara]}
          />

          {item.riscoIndisponibilidade ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <Campo
                  id={`${id}-janela-inicio`}
                  name={CAMPO_SOLICITACAO.janelaInicio}
                  rotulo="Janela começa em"
                  type="datetime-local"
                  defaultValue={item.janelaInicio ? localDeBrasilia(item.janelaInicio) : ''}
                  erro={campos[CAMPO_SOLICITACAO.janelaInicio]}
                />
                <Campo
                  id={`${id}-janela-fim`}
                  name={CAMPO_SOLICITACAO.janelaFim}
                  rotulo="Janela termina em"
                  type="datetime-local"
                  defaultValue={item.janelaFim ? localDeBrasilia(item.janelaFim) : ''}
                  erro={campos[CAMPO_SOLICITACAO.janelaFim]}
                />
              </div>
              <AreaTexto
                id={`${id}-backup`}
                name={CAMPO_SOLICITACAO.politicaBackup}
                rotulo="Política de backup"
                ajuda="O que é salvo antes da mudança e como se volta se ela falhar."
                limite={LIMITE_POLITICA_BACKUP}
                rows={3}
                defaultValue={item.politicaBackup ?? ''}
                erro={campos[CAMPO_SOLICITACAO.politicaBackup]}
              />
            </>
          ) : null}
        </>
      ) : null}

      <Botao type="submit" variante="primario" disabled={enviando}>
        {enviando ? 'Gravando…' : `Confirmar: ${definicao.rotulo.toLocaleLowerCase('pt-BR')}`}
      </Botao>
    </form>
  );
}
