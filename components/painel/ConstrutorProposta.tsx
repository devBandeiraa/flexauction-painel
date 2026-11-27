'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { Botao } from '@/components/ui/Botao';
import { Aviso } from '@/components/ui/Aviso';
import { Campo } from '@/components/ui/Campo';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Selecao, type OpcaoSelecao } from '@/components/ui/Selecao';
import { centavosParaReais, formatarReais, reaisParaCentavos } from '@/lib/dominio/dinheiro';
import {
  CATEGORIAS_ITEM_PROPOSTA,
  DIA_VENCIMENTO_MAXIMO,
  DIA_VENCIMENTO_MINIMO,
  INDICES_REAJUSTE,
  ITENS_MAXIMOS_POR_VERSAO,
  LIMITE_CONDICOES_PAGAMENTO,
  LIMITE_DESCRICAO_ITEM,
  LIMITE_DETALHE_ITEM,
  LIMITE_ESCOPO_PROPOSTA,
  LIMITE_NOTA_INTERNA_PROPOSTA,
  LIMITE_OBSERVACAO_REAJUSTE,
  LIMITE_OBSERVACOES_PROPOSTA,
  LIMITE_TITULO_PROPOSTA,
  PERIODICIDADES_PAGAMENTO,
  PRAZO_MESES_MAXIMO,
  RECORRENCIAS_ITEM_PROPOSTA,
  ROTULO_CATEGORIA_ITEM,
  ROTULO_INDICE_REAJUSTE,
  ROTULO_PERIODICIDADE,
  ROTULO_RECORRENCIA_ITEM,
} from '@/lib/dominio/proposta';
import {
  CAMPO_CONDICOES,
  CAMPO_ITEM,
  CAMPO_PROPOSTA,
  ESTADO_PROPOSTA_INICIAL,
  type EstadoProposta,
} from '@/lib/propostas/estados-proposta';
import type { ItemMontado, VisaoProposta } from '@/lib/propostas/visao-proposta';

export type AcaoProposta = (
  anterior: EstadoProposta,
  dados: FormData,
) => Promise<EstadoProposta>;

export type AcoesDoConstrutor = {
  identidade: AcaoProposta;
  condicoes: AcaoProposta;
  item: AcaoProposta;
  remover: AcaoProposta;
};

/**
 * A tela que monta a proposta (tarefa 3.11b, seção 6.4).
 *
 * ---------------------------------------------------------------------------
 * Três formulários, e não um
 * ---------------------------------------------------------------------------
 * Identidade, condições e itens gravam separado porque são três ritmos
 * diferentes de trabalho: o título sai em dez segundos, as condições saem numa
 * conversa, e os itens entram um a um ao longo de dias. Um formulário único
 * obrigaria a reenviar as sete condições a cada item lançado, e qualquer recusa
 * em qualquer campo pararia a montagem inteira.
 *
 * As **sete condições**, em contrapartida, são um formulário só e um envio só:
 * elas se conferem entre si — fidelidade contra prazo, observação contra índice
 * — e gravar campo por campo faria metade dos envios serem recusados por um
 * par que a pessoa ainda estava montando.
 *
 * ---------------------------------------------------------------------------
 * Nenhum modal
 * ---------------------------------------------------------------------------
 * Editar um item abre a linha **no lugar**, e remover grava direto. Montar
 * proposta é trabalho de ida e volta entre a lista e os totais ao lado; um
 * modal esconderia justamente os dois números que a pessoa está tentando
 * acertar. Remoção não pede confirmação porque é uma linha de preço numa
 * versão ainda não apresentada, a trilha registra quem removeu e o quê, e
 * reacrescentá-la leva dez segundos.
 *
 * ---------------------------------------------------------------------------
 * Versão congelada
 * ---------------------------------------------------------------------------
 * Com a versão congelada, condições e itens ficam em leitura e a tela diz por
 * quê. A identidade continua editável, porque é o que a regra permite depois do
 * envio: corrigir o título não muda o que foi apresentado.
 */
export function ConstrutorProposta({
  visao,
  tokenCsrf,
  acoes,
  podeEditar,
  responsaveis,
}: {
  visao: VisaoProposta;
  tokenCsrf: string;
  acoes: AcoesDoConstrutor;
  /** `proposta.editar` **e** `preco.ler`. Sem as duas a tela só lê. */
  podeEditar: boolean;
  responsaveis: readonly { id: string; nome: string }[];
}) {
  const congelada = Boolean(visao.versao?.congelada_em);
  const editavel = podeEditar && !congelada;

  return (
    <div className="space-y-4">
      <Identidade
        visao={visao}
        tokenCsrf={tokenCsrf}
        acao={acoes.identidade}
        podeEditar={podeEditar}
        responsaveis={responsaveis}
      />

      {congelada ? (
        <Aviso tom="informacao" titulo="Esta versão está congelada">
          O que ela diz é o que foi apresentado à empresa, então condição e item não mudam mais.
          Para alterar valores, abra uma versão nova — o histórico da anterior fica inteiro.
        </Aviso>
      ) : null}

      {editavel ? (
        <>
          <Condicoes visao={visao} tokenCsrf={tokenCsrf} acao={acoes.condicoes} />
          <Itens visao={visao} tokenCsrf={tokenCsrf} acoes={acoes} />
        </>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Costura comum das mutações
// ---------------------------------------------------------------------------

/**
 * O que os quatro envios desta tela têm em comum: CSRF, o id da proposta, o
 * estado da resposta, o foco no campo recusado e a releitura do servidor.
 *
 * `gravacoes` é a `key` dos campos que precisam voltar vazios depois de
 * gravados. Sem ela o formulário de item novo **continua preenchido** e a linha
 * seguinte sai igual à anterior sem ninguém perceber — foi o defeito medido no
 * controle de estado do cliente (D-183 e vizinhança).
 */
export function useEnvio(acao: AcaoProposta, tokenCsrf: string, propostaId: string) {
  const [estado, setEstado] = React.useState<EstadoProposta>(ESTADO_PROPOSTA_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const [gravacoes, setGravacoes] = React.useState(0);
  const formulario = React.useRef<HTMLFormElement>(null);
  const roteador = useRouter();

  const enviar = React.useCallback(
    async (dados: FormData): Promise<EstadoProposta> => {
      dados.set('_csrf', tokenCsrf);
      dados.set(CAMPO_PROPOSTA.proposta, propostaId);
      setEnviando(true);
      try {
        const resposta = (await acao(estado, dados)) ?? { salvo: true, tentativa: Date.now() };
        setEstado(resposta);
        setEnviando(false);
        if (resposta.salvo) setGravacoes((n) => n + 1);

        // Recusou um campo: leva o foco até ele. Sem isto o foco fica no botão,
        // e o campo recusado pode estar acima da área visível — em 320 px o
        // valor do item fica 300 px acima de "Acrescentar", e a pessoa lê um
        // botão que falhou sem ver por quê.
        const recusado = resposta.campos ? Object.keys(resposta.campos)[0] : null;
        if (recusado) {
          const campo = formulario.current?.querySelector<HTMLElement>(`[name="${recusado}"]`);
          campo?.focus();
          campo?.scrollIntoView({ block: 'center' });
        }

        // Relê também na recusa, e não só na gravação: recusa aqui costuma ser
        // tela velha — outra pessoa congelou a versão ou removeu o item em
        // outra aba. A releitura traz a lista de agora; o aviso de erro fica.
        roteador.refresh();
        return resposta;
      } catch {
        const falha: EstadoProposta = {
          erro:
            'A requisição não chegou ao servidor: a conexão falhou no caminho. Confira a internet ' +
            'e tente de novo — nada foi gravado.',
          tentativa: Date.now(),
        };
        setEstado(falha);
        setEnviando(false);
        return falha;
      }
    },
    [acao, estado, propostaId, roteador, tokenCsrf],
  );

  return { estado, setEstado, enviando, gravacoes, formulario, enviar };
}

/** Os avisos de resultado, iguais nos quatro formulários e no painel do ciclo. */
export function Resultado({
  estado,
  gravado,
  semMudanca,
}: {
  estado: EstadoProposta;
  gravado: string;
  semMudanca: string;
}) {
  if (estado.erro) {
    return (
      <Aviso tom="erro" urgente key={estado.tentativa}>
        {estado.erro}
      </Aviso>
    );
  }
  if (estado.salvo) {
    return (
      <Aviso tom="sucesso" key={estado.tentativa}>
        {gravado}
        {estado.observacao ? ` ${estado.observacao}` : ''}
      </Aviso>
    );
  }
  if (estado.semMudanca) {
    return (
      <Aviso tom="informacao" key={estado.tentativa}>
        {semMudanca}
      </Aviso>
    );
  }
  return null;
}

/** Moldura dos cartões de edição. Mesma do controle de estado do cliente. */
function Cartao({
  titulo,
  descricao,
  children,
}: {
  titulo: string;
  descricao?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <h2 className="text-[0.9375rem] font-semibold text-ink">{titulo}</h2>
      {descricao ? (
        <p className="mt-0.5 text-xs leading-relaxed text-muted">{descricao}</p>
      ) : null}
      <div className="mt-3.5">{children}</div>
    </section>
  );
}

const opcoes = <T extends string>(
  valores: readonly T[],
  rotulos: Record<T, string>,
): OpcaoSelecao[] => valores.map((v) => ({ valor: v, rotulo: rotulos[v] }));

// ---------------------------------------------------------------------------
// Identidade
// ---------------------------------------------------------------------------

/**
 * Título e responsável, os dois campos que continuam editáveis depois do envio.
 *
 * O número da proposta não está aqui e nunca vai estar: ele já circulou por
 * e-mail, e mudá-lo faria duas conversas diferentes atenderem pelo mesmo nome.
 */
function Identidade({
  visao,
  tokenCsrf,
  acao,
  podeEditar,
  responsaveis,
}: {
  visao: VisaoProposta;
  tokenCsrf: string;
  acao: AcaoProposta;
  podeEditar: boolean;
  responsaveis: readonly { id: string; nome: string }[];
}) {
  const { estado, enviando, gravacoes, formulario, enviar } = useEnvio(
    acao,
    tokenCsrf,
    visao.proposta.id,
  );

  if (!podeEditar) return null;

  return (
    <Cartao
      titulo="Identidade"
      descricao="Vale depois do envio: corrigir o título ou passar a negociação para outra pessoa não muda o que já foi apresentado."
    >
      <form
        ref={formulario}
        onSubmit={(evento) => {
          evento.preventDefault();
          if (enviando) return;
          void enviar(new FormData(evento.currentTarget));
        }}
        noValidate
        className="space-y-3.5"
      >
        <fieldset className="space-y-3.5" disabled={enviando}>
          <legend className="sr-only">Identidade da proposta</legend>

          <Campo
            key={`titulo-${gravacoes}`}
            id="proposta-titulo"
            name={CAMPO_PROPOSTA.titulo}
            rotulo="Título"
            defaultValue={visao.proposta.titulo}
            maxLength={LIMITE_TITULO_PROPOSTA}
            ajuda="É por ele que a proposta é reconhecida na lista e no e-mail."
            erro={estado.campos?.[CAMPO_PROPOSTA.titulo] ?? null}
          />

          <Selecao
            key={`responsavel-${gravacoes}`}
            id="proposta-responsavel"
            name={CAMPO_PROPOSTA.responsavel}
            rotulo="Responsável"
            defaultValue={visao.responsavel?.id ?? ''}
            vazio="Sem responsável"
            opcoes={responsaveis.map((p) => ({ valor: p.id, rotulo: p.nome }))}
            ajuda="Quem conduz a negociação. A lista traz quem pode editar propostas."
            erro={estado.campos?.[CAMPO_PROPOSTA.responsavel] ?? null}
          />
        </fieldset>

        <Resultado
          estado={estado}
          gravado="Identidade gravada e registrada na trilha."
          semMudanca="Nada mudou: os valores já eram estes."
        />

        <Botao type="submit" variante="neutro" carregando={enviando} rotuloCarregando="Gravando">
          Gravar identidade
        </Botao>
      </form>
    </Cartao>
  );
}

// ---------------------------------------------------------------------------
// As sete condições
// ---------------------------------------------------------------------------

function Condicoes({
  visao,
  tokenCsrf,
  acao,
}: {
  visao: VisaoProposta;
  tokenCsrf: string;
  acao: AcaoProposta;
}) {
  const { estado, enviando, formulario, enviar } = useEnvio(acao, tokenCsrf, visao.proposta.id);
  const v = visao.versao;
  const [indice, setIndice] = React.useState<string>(v?.reajuste_indice ?? 'NENHUM');

  if (!v) return null;

  const temReajuste = indice !== 'NENHUM';
  const erro = (campo: string) => estado.campos?.[campo] ?? null;

  return (
    <Cartao
      titulo="Condições comerciais"
      descricao="Prazo, fidelidade, vencimento, reajuste, pagamento, escopo e validade — gravadas juntas, porque se conferem entre si."
    >
      <form
        ref={formulario}
        onSubmit={(evento) => {
          evento.preventDefault();
          if (enviando) return;
          void enviar(new FormData(evento.currentTarget));
        }}
        noValidate
        className="space-y-3.5"
      >
        <fieldset className="space-y-3.5" disabled={enviando}>
          <legend className="sr-only">Condições comerciais da versão {v.numero}</legend>

          <div className="grid gap-3.5 sm:grid-cols-2">
            {/* `type="text"` com `inputMode="numeric"`, nunca `type="number"`
                (D-158): o navegador sanitiza para string vazia tudo o que ele
                mesmo não entende, e um prazo recusado sumiria do campo sem que
                a pessoa soubesse por quê. */}
            <Campo
              id="condicao-prazo"
              name={CAMPO_CONDICOES.prazoMeses}
              rotulo="Prazo (meses)"
              type="text"
              inputMode="numeric"
              defaultValue={v.prazo_meses ?? ''}
              ajuda={`De 1 a ${PRAZO_MESES_MAXIMO}. Em branco enquanto não estiver definido.`}
              erro={erro(CAMPO_CONDICOES.prazoMeses)}
            />
            <Campo
              id="condicao-fidelidade"
              name={CAMPO_CONDICOES.fidelidadeMeses}
              rotulo="Fidelidade (meses)"
              type="text"
              inputMode="numeric"
              defaultValue={v.fidelidade_meses ?? ''}
              ajuda="Escreva 0 para declarar que não há fidelidade. Acima do prazo ela grava e entra em “Antes de apresentar”."
              erro={erro(CAMPO_CONDICOES.fidelidadeMeses)}
            />
            <Selecao
              id="condicao-periodicidade"
              name={CAMPO_CONDICOES.periodicidade}
              rotulo="Periodicidade do pagamento"
              defaultValue={v.pagamento_periodicidade}
              opcoes={opcoes(PERIODICIDADES_PAGAMENTO, ROTULO_PERIODICIDADE)}
              erro={erro(CAMPO_CONDICOES.periodicidade)}
            />
            <Campo
              id="condicao-vencimento"
              name={CAMPO_CONDICOES.diaVencimento}
              rotulo="Dia do vencimento"
              type="text"
              inputMode="numeric"
              defaultValue={v.pagamento_dia_vencimento ?? ''}
              ajuda={`De ${DIA_VENCIMENTO_MINIMO} a ${DIA_VENCIMENTO_MAXIMO} — acima de ${DIA_VENCIMENTO_MAXIMO} não existe em fevereiro.`}
              erro={erro(CAMPO_CONDICOES.diaVencimento)}
            />
            <Selecao
              id="condicao-indice"
              name={CAMPO_CONDICOES.indiceReajuste}
              rotulo="Índice de reajuste"
              value={indice}
              onChange={(e) => setIndice(e.target.value)}
              opcoes={opcoes(INDICES_REAJUSTE, ROTULO_INDICE_REAJUSTE)}
              erro={erro(CAMPO_CONDICOES.indiceReajuste)}
            />
            {/* Montado só quando há índice, e não escondido com `hidden`: campo
                obrigatório dentro de bloco escondido é o jeito clássico de
                travar o envio sem dizer por quê. */}
            {temReajuste ? (
              <Campo
                id="condicao-reajuste-periodo"
                name={CAMPO_CONDICOES.reajustePeriodicidadeMeses}
                rotulo="Reajuste a cada (meses)"
                type="text"
                inputMode="numeric"
                defaultValue={v.reajuste_periodicidade_meses ?? ''}
                ajuda="12 é o usual. Só existe quando há índice."
                erro={erro(CAMPO_CONDICOES.reajustePeriodicidadeMeses)}
              />
            ) : null}
            <Campo
              id="condicao-validade"
              name={CAMPO_CONDICOES.validaAte}
              rotulo="Válida até"
              type="date"
              defaultValue={v.valida_ate ?? ''}
              ajuda="Em branco se não há prazo para resposta."
              erro={erro(CAMPO_CONDICOES.validaAte)}
            />
          </div>

          {temReajuste ? (
            <AreaTexto
              id="condicao-reajuste-observacao"
              name={CAMPO_CONDICOES.reajusteObservacao}
              rotulo={
                indice === 'OUTRO' ? 'Qual índice (obrigatório)' : 'Sobre o reajuste (opcional)'
              }
              defaultValue={v.reajuste_observacao ?? ''}
              limite={LIMITE_OBSERVACAO_REAJUSTE}
              rows={2}
              ajuda={
                indice === 'OUTRO'
                  ? 'Com o índice “Outro”, o contrato precisa dizer por que o valor muda.'
                  : undefined
              }
              erro={erro(CAMPO_CONDICOES.reajusteObservacao)}
            />
          ) : null}

          <AreaTexto
            id="condicao-escopo"
            name={CAMPO_CONDICOES.escopo}
            rotulo="Escopo"
            defaultValue={v.escopo ?? ''}
            limite={LIMITE_ESCOPO_PROPOSTA}
            rows={5}
            ajuda="O que está incluído. É o texto que a empresa lê como a entrega combinada."
            erro={erro(CAMPO_CONDICOES.escopo)}
          />

          <AreaTexto
            id="condicao-pagamento"
            name={CAMPO_CONDICOES.condicoesPagamento}
            rotulo="Condições de pagamento"
            defaultValue={v.pagamento_condicoes ?? ''}
            limite={LIMITE_CONDICOES_PAGAMENTO}
            rows={3}
            ajuda="Forma, parcelamento da implantação, primeira cobrança."
            erro={erro(CAMPO_CONDICOES.condicoesPagamento)}
          />

          <AreaTexto
            id="condicao-observacoes"
            name={CAMPO_CONDICOES.observacoes}
            rotulo="Observações (opcional)"
            defaultValue={v.observacoes ?? ''}
            limite={LIMITE_OBSERVACOES_PROPOSTA}
            rows={3}
            ajuda="Sai na proposta, junto do escopo."
            erro={erro(CAMPO_CONDICOES.observacoes)}
          />

          <AreaTexto
            id="condicao-nota"
            name={CAMPO_CONDICOES.notaInterna}
            rotulo="Nota interna (opcional)"
            defaultValue={v.nota_interna ?? ''}
            limite={LIMITE_NOTA_INTERNA_PROPOSTA}
            rows={2}
            ajuda="Rascunho da equipe. Não sai para a empresa."
            erro={erro(CAMPO_CONDICOES.notaInterna)}
          />
        </fieldset>

        <Resultado
          estado={estado}
          gravado="Condições gravadas e registradas na trilha."
          semMudanca="Nada mudou: as condições já eram estas."
        />

        <Botao type="submit" carregando={enviando} rotuloCarregando="Gravando">
          Gravar condições
        </Botao>
      </form>
    </Cartao>
  );
}

// ---------------------------------------------------------------------------
// Itens de preço
// ---------------------------------------------------------------------------

/**
 * A lista de itens e os dois formulários que a mexem.
 *
 * Tabela no desktop e cartão empilhado no celular: em 320 px seis colunas
 * deixariam 2rem para a descrição. O subtotal da linha é calculado aqui, pela
 * mesma multiplicação do servidor — ele é saída, nunca entrada (foi o defeito
 * que a revisão da 3.11 achou em `totaisDeItens`).
 */
function Itens({
  visao,
  tokenCsrf,
  acoes,
}: {
  visao: VisaoProposta;
  tokenCsrf: string;
  acoes: AcoesDoConstrutor;
}) {
  const [editando, setEditando] = React.useState<string | null>(null);
  const noTeto = visao.itens.length >= ITENS_MAXIMOS_POR_VERSAO;

  return (
    <Cartao
      titulo="Itens de preço"
      descricao="Implantação, mensalidade, módulo, integração, infraestrutura, serviço adicional e desconto. Desconto é valor negativo, e é assim que ele baixa o total certo."
    >
      <div className="space-y-4">
        {visao.itens.length === 0 ? (
          <p className="rounded-md border border-dashed border-line-strong bg-surface-sunken/40 px-3 py-6 text-center text-[0.8125rem] leading-relaxed text-muted">
            Nenhum item lançado. A primeira linha costuma ser a mensalidade; a implantação vem
            depois, como cobrança única.
          </p>
        ) : (
          <ul className="divide-y divide-line rounded-md border border-line">
            {visao.itens.map((item) =>
              editando === item.id ? (
                <li key={item.id} className="bg-surface-sunken/40 p-3">
                  <FormularioItem
                    propostaId={visao.proposta.id}
                    tokenCsrf={tokenCsrf}
                    acao={acoes.item}
                    item={item}
                    aoFechar={() => setEditando(null)}
                  />
                </li>
              ) : (
                <LinhaItem
                  key={item.id}
                  item={item}
                  propostaId={visao.proposta.id}
                  tokenCsrf={tokenCsrf}
                  acaoRemover={acoes.remover}
                  aoEditar={() => setEditando(item.id)}
                />
              ),
            )}
          </ul>
        )}

        {noTeto ? (
          <Aviso tom="alerta" titulo="Esta versão chegou ao teto de itens">
            São {ITENS_MAXIMOS_POR_VERSAO} linhas, que é o máximo por versão. Agrupe linhas
            parecidas ou abra uma versão nova.
          </Aviso>
        ) : (
          <div className="rounded-md border border-line bg-surface-sunken/40 p-3">
            <h3 className="text-[0.8125rem] font-semibold text-ink">Acrescentar item</h3>
            <div className="mt-3">
              <FormularioItem
                propostaId={visao.proposta.id}
                tokenCsrf={tokenCsrf}
                acao={acoes.item}
                item={null}
              />
            </div>
          </div>
        )}
      </div>
    </Cartao>
  );
}

/** Uma linha da lista, em leitura, com os dois controles dela. */
function LinhaItem({
  item,
  propostaId,
  tokenCsrf,
  acaoRemover,
  aoEditar,
}: {
  item: ItemMontado;
  propostaId: string;
  tokenCsrf: string;
  acaoRemover: AcaoProposta;
  aoEditar: () => void;
}) {
  const { estado, enviando, enviar } = useEnvio(acaoRemover, tokenCsrf, propostaId);

  return (
    <li className="px-3 py-2.5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        {/* `flex-[1_1_10rem]`: com `flex-1` e o irmão `shrink-0`, em 320 px a
            descrição colapsa para ~36 px e os 200 caracteres do limite viram
            uma tira de um caractere por linha. A base de 10rem segura a coluna;
            o `flex-wrap` do pai quebra o grupo do valor para a linha de baixo. */}
        <div className="min-w-0 flex-[1_1_10rem]">
          <p className="text-[0.9375rem] font-medium leading-snug text-ink">
            <span className="break-words">{item.descricao}</span>
          </p>
          <p className="mt-0.5 text-xs text-muted">
            {ROTULO_CATEGORIA_ITEM[item.categoria]} · {ROTULO_RECORRENCIA_ITEM[item.recorrencia]} ·{' '}
            <span className="tabular-nums">
              {item.quantidade} × {formatarReais(item.valorUnitarioCentavos)}
            </span>
          </p>
          {item.detalhe ? (
            <p className="mt-1 break-words text-xs leading-relaxed text-ink-soft">{item.detalhe}</p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <p
            className={`text-[0.9375rem] font-semibold tabular-nums ${
              item.totalCentavos < 0 ? 'text-success' : 'text-ink'
            }`}
          >
            {formatarReais(item.totalCentavos)}
          </p>
          <button
            type="button"
            onClick={aoEditar}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-sunken hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-coral"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only">Editar “{item.descricao}”</span>
          </button>
          <button
            type="button"
            disabled={enviando}
            onClick={() => {
              const dados = new FormData();
              dados.set(CAMPO_ITEM.item, item.id);
              void enviar(dados);
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-danger-bg hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-coral disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only">Remover “{item.descricao}”</span>
          </button>
        </div>
      </div>

      {/* A recusa da remoção fica na linha que a pessoa tentou remover: um
          aviso no topo da tela, a seis linhas de distância, não se liga ao
          gesto que o produziu. */}
      {estado.erro ? (
        <Aviso tom="erro" urgente className="mt-2" key={estado.tentativa}>
          {estado.erro}
        </Aviso>
      ) : null}
    </li>
  );
}

/**
 * O formulário de um item: o mesmo para acrescentar e para editar.
 *
 * Um formulário só porque os campos são os mesmos, e o que separa as duas
 * operações é `itemId` — que o servidor usa para decidir entre `adicionarItem`
 * e `atualizarItem`. Dois formulários seriam duas verdades sobre um conjunto
 * de campos.
 *
 * O subtotal aparece enquanto a pessoa digita, e é a prévia do que o servidor
 * vai calcular. Ele vem de `quantidade × valor`, pela mesma multiplicação —
 * nunca de um total que o formulário declare.
 */
function FormularioItem({
  propostaId,
  tokenCsrf,
  acao,
  item,
  aoFechar,
}: {
  propostaId: string;
  tokenCsrf: string;
  acao: AcaoProposta;
  item: ItemMontado | null;
  aoFechar?: () => void;
}) {
  const { estado, enviando, gravacoes, formulario, enviar } = useEnvio(acao, tokenCsrf, propostaId);
  const [categoria, setCategoria] = React.useState<string>(item?.categoria ?? 'MENSALIDADE');
  const [quantidade, setQuantidade] = React.useState<string>(String(item?.quantidade ?? 1));
  const [valor, setValor] = React.useState<string>(
    item ? centavosParaReais(item.valorUnitarioCentavos) : '',
  );

  const erro = (campo: string) => estado.campos?.[campo] ?? null;
  const desconto = categoria === 'DESCONTO';

  // A prévia só aparece quando os dois números são legíveis: mostrar
  // "R$ 0,00" para texto inválido afirmaria um valor que o servidor vai
  // recusar.
  const centavos = reaisParaCentavos(valor);
  const qtd = /^\d+$/.test(quantidade.trim()) ? Number(quantidade.trim()) : null;
  const previa =
    typeof centavos === 'number' && centavos !== 0 && qtd !== null && qtd > 0
      ? centavos * qtd
      : null;

  return (
    <form
      ref={formulario}
      onSubmit={async (evento) => {
        evento.preventDefault();
        if (enviando) return;
        const resposta = await enviar(new FormData(evento.currentTarget));
        // Fecha a edição só quando gravou: fechar na recusa levaria embora a
        // mensagem que explica por que não gravou.
        if (resposta.salvo && aoFechar) aoFechar();
        if (resposta.salvo && !item) {
          setCategoria('MENSALIDADE');
          setQuantidade('1');
          setValor('');
        }
      }}
      noValidate
      className="space-y-3"
    >
      {item ? <input type="hidden" name={CAMPO_ITEM.item} value={item.id} /> : null}

      <fieldset className="space-y-3" disabled={enviando}>
        <legend className="sr-only">{item ? 'Editar item' : 'Novo item'}</legend>

        <div className="grid gap-3 sm:grid-cols-2">
          <Selecao
            id={`item-categoria-${item?.id ?? 'novo'}`}
            name={CAMPO_ITEM.categoria}
            rotulo="Categoria"
            value={categoria}
            onChange={(e) => setCategoria(e.target.value)}
            opcoes={opcoes(CATEGORIAS_ITEM_PROPOSTA, ROTULO_CATEGORIA_ITEM)}
            erro={erro(CAMPO_ITEM.categoria)}
          />
          <Selecao
            id={`item-recorrencia-${item?.id ?? 'novo'}`}
            name={CAMPO_ITEM.recorrencia}
            rotulo="Cobrança"
            defaultValue={item?.recorrencia ?? 'MENSAL'}
            key={`recorrencia-${gravacoes}`}
            opcoes={opcoes(RECORRENCIAS_ITEM_PROPOSTA, ROTULO_RECORRENCIA_ITEM)}
            ajuda="É isto que separa os dois totais da proposta."
            erro={erro(CAMPO_ITEM.recorrencia)}
          />
        </div>

        <Campo
          key={`descricao-${gravacoes}`}
          id={`item-descricao-${item?.id ?? 'novo'}`}
          name={CAMPO_ITEM.descricao}
          rotulo="Descrição"
          defaultValue={item?.descricao ?? ''}
          maxLength={LIMITE_DESCRICAO_ITEM}
          ajuda="A linha que a empresa vai ler na proposta."
          erro={erro(CAMPO_ITEM.descricao)}
        />

        <div className="grid gap-3 sm:grid-cols-[7rem_minmax(0,1fr)]">
          <Campo
            id={`item-quantidade-${item?.id ?? 'novo'}`}
            name={CAMPO_ITEM.quantidade}
            rotulo="Quantidade"
            type="text"
            inputMode="numeric"
            value={quantidade}
            onChange={(e) => setQuantidade(e.target.value)}
            erro={erro(CAMPO_ITEM.quantidade)}
          />
          <Campo
            id={`item-valor-${item?.id ?? 'novo'}`}
            name={CAMPO_ITEM.valorUnitario}
            rotulo="Valor unitário (R$)"
            type="text"
            inputMode="decimal"
            value={valor}
            onChange={(e) => setValor(e.target.value)}
            ajuda={
              desconto
                ? 'Desconto é negativo: escreva -1.200,00. Ponto é separador de milhar.'
                : 'Como 1.200,00. Ponto é separador de milhar, vírgula separa os centavos.'
            }
            erro={erro(CAMPO_ITEM.valorUnitario)}
          />
        </div>

        <AreaTexto
          key={`detalhe-${gravacoes}`}
          id={`item-detalhe-${item?.id ?? 'novo'}`}
          name={CAMPO_ITEM.detalhe}
          rotulo="Detalhe (opcional)"
          defaultValue={item?.detalhe ?? ''}
          limite={LIMITE_DETALHE_ITEM}
          rows={2}
          ajuda="O que a descrição não cabe: limites, premissas, o que não está incluído."
          erro={erro(CAMPO_ITEM.detalhe)}
        />
      </fieldset>

      {previa !== null ? (
        <p className="text-[0.8125rem] text-muted">
          Subtotal desta linha:{' '}
          <span className="font-semibold tabular-nums text-ink">{formatarReais(previa)}</span>
        </p>
      ) : null}

      <Resultado
        estado={estado}
        gravado={item ? 'Item alterado e registrado na trilha.' : 'Item acrescentado à versão.'}
        semMudanca="Nada mudou: o item já era este."
      />

      <div className="flex flex-wrap items-center gap-2">
        <Botao
          type="submit"
          variante={item ? 'primario' : 'neutro'}
          carregando={enviando}
          rotuloCarregando="Gravando"
        >
          {item ? (
            'Gravar o item'
          ) : (
            <>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Acrescentar
            </>
          )}
        </Botao>
        {aoFechar ? (
          <Botao type="button" variante="fantasma" onClick={aoFechar} disabled={enviando}>
            <X className="h-4 w-4" aria-hidden="true" />
            Cancelar
          </Botao>
        ) : null}
      </div>
    </form>
  );
}
