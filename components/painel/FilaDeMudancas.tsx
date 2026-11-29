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
import type { OrdemRegistrada } from '@/lib/infraestrutura/provisionamento';

export type AcaoDecisao = (
  anterior: EstadoMutacaoMudanca,
  dados: FormData,
) => Promise<EstadoMutacaoMudanca>;

export type FilaDeMudancasProps = {
  itens: readonly ItemDaFila[];
  /**
   * A última ordem enviada ao provedor cloud, por id de pedido (tarefa 6.9).
   *
   * Objeto simples e não `Map`: a fila é componente de cliente, e o que
   * atravessa a borda do servidor tem de ser serializável sem surpresa.
   */
  ordens?: Readonly<Record<string, OrdemRegistrada>>;
  /** `false` quando nenhum provedor cloud está contratado: a ordem é só registro. */
  provedorContratado?: boolean;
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
export function FilaDeMudancas({
  itens,
  tokenCsrf,
  acao,
  podeDecidir,
  ordens,
  provedorContratado = false,
}: FilaDeMudancasProps) {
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
          ordem={ordens?.[item.id]}
          provedorContratado={provedorContratado}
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
  ordem,
  provedorContratado,
}: {
  item: ItemDaFila;
  tokenCsrf: string;
  acao: AcaoDecisao;
  podeDecidir: boolean;
  ordem?: OrdemRegistrada;
  provedorContratado: boolean;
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

      <Provisionamento item={item} ordem={ordem} provedorContratado={provedorContratado} />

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
 * O que foi pedido ao provedor cloud, e o que ele respondeu (tarefa 6.9).
 *
 * Aparece a partir de `EXECUTANDO`, porque antes disso não existe ordem a
 * mostrar. O caso que mais importa é o de hoje: sem provedor contratado, a
 * ordem fica registrada como simulada, e a linha **diz** que o ambiente não
 * foi alterado. Uma tela de infraestrutura que calasse isso deixaria a equipe
 * marcar a mudança como concluída achando que alguém mexeu na máquina.
 */
function Provisionamento({
  item,
  ordem,
  provedorContratado,
}: {
  item: ItemDaFila;
  ordem?: OrdemRegistrada;
  provedorContratado: boolean;
}) {
  const emExecucao = item.status === 'EXECUTANDO' || item.status === 'CONCLUIDA';
  if (!emExecucao) return null;

  return (
    <div className="mt-3 border-t border-line pt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
        <h4 className="text-xs font-medium uppercase tracking-[0.04em] text-muted">
          Ordem ao provedor
        </h4>
        {ordem ? (
          <Etiqueta tom={TOM_ORDEM[ordem.status]} descricao={DESCRICAO_ORDEM[ordem.status]}>
            {ROTULO_ORDEM[ordem.status]}
          </Etiqueta>
        ) : null}
      </div>

      {ordem ? (
        <>
          <p className="mt-1.5 text-[0.8125rem] leading-relaxed text-ink-soft">
            {ROTULO_OPERACAO[ordem.operacao]} enviada em {dataHoraBR(ordem.criadoEm)} por{' '}
            {ordem.solicitadoPorNome}, pelo adaptador {ordem.adaptador}.
          </p>
          <p className="mt-1 max-w-prose text-[0.8125rem] leading-relaxed text-muted">
            {ordem.mensagemErro ?? ordem.detalhe}
          </p>
        </>
      ) : (
        <p className="mt-1.5 max-w-prose text-[0.8125rem] leading-relaxed text-muted">
          Nenhuma ordem foi registrada para este pedido. A execução foi marcada sem passar pela
          porta do provedor — confira com quem respondeu pelo ambiente o que foi feito à mão.
        </p>
      )}

      {!provedorContratado ? (
        <p className="mt-1.5 max-w-prose text-[0.8125rem] leading-relaxed text-muted">
          Nenhum provedor cloud está contratado, então o sistema não provisiona nada: a mudança
          no ambiente é feita pela equipe, e aqui fica o registro de que ela foi autorizada.
        </p>
      ) : null}
    </div>
  );
}

const TOM_ORDEM: Record<OrdemRegistrada['status'], 'alerta' | 'sucesso' | 'erro'> = {
  SIMULADO: 'alerta',
  APLICADO: 'sucesso',
  FALHOU: 'erro',
};

const ROTULO_ORDEM: Record<OrdemRegistrada['status'], string> = {
  SIMULADO: 'Registrada, não aplicada',
  APLICADO: 'Aplicada pelo provedor',
  FALHOU: 'Falhou no provedor',
};

const DESCRICAO_ORDEM: Record<OrdemRegistrada['status'], string> = {
  SIMULADO: 'O provedor não foi acionado: o ambiente não foi alterado pelo sistema',
  APLICADO: 'O provedor confirmou a alteração do ambiente',
  FALHOU: 'O provedor recusou ou falhou: o ambiente não foi alterado',
};

const ROTULO_OPERACAO: Record<OrdemRegistrada['operacao'], string> = {
  REDIMENSIONAR: 'Mudança de capacidade',
  MIGRAR: 'Migração',
  MANUTENCAO: 'Manutenção',
};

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
