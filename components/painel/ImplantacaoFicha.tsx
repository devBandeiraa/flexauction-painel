'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Check, Pencil, Trash2, Undo2 } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Botao } from '@/components/ui/Botao';
import { Caixa } from '@/components/ui/Caixa';
import { Campo } from '@/components/ui/Campo';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { Selecao } from '@/components/ui/Selecao';
import {
  APOIO_ESTADO,
  LADOS_ITEM,
  LIMITES_IMPLANTACAO,
  ROTULO_ESTADO,
  ROTULO_LADO,
} from '@/lib/implantacao/estados';
import type { FichaDeImplantacao, ItemDoChecklist } from '@/lib/implantacao/implantacao';
import {
  CAMPOS_IMPLANTACAO,
  ESTADO_IMPLANTACAO_TELA_INICIAL,
  ESTADO_NAO_ESCOLHIDO,
  MANTER_RESPONSAVEL,
  SEM_RESPONSAVEL_IMPLANTACAO,
  type EstadoImplantacaoTela,
} from '@/lib/implantacao/implantacao-tipos';
import { tomDoEstadoImplantacao } from './ImplantacaoTom';

export type AcaoImplantacao = (
  anterior: EstadoImplantacaoTela,
  dados: FormData,
) => Promise<EstadoImplantacaoTela>;

export type AcoesDaFicha = {
  abrir: AcaoImplantacao;
  estado: AcaoImplantacao;
  item: AcaoImplantacao;
  conclusao: AcaoImplantacao;
  remover: AcaoImplantacao;
};

/**
 * A ficha de implantação de uma empresa (tarefa 6.15, seções 6.8 e 7).
 *
 * ---------------------------------------------------------------------------
 * Por que um estado de formulário por ação, e não um só
 * ---------------------------------------------------------------------------
 * São cinco mutações, e cada uma tem o seu `useFormState`. Um estado único
 * faria a confirmação de "item marcado" aparecer colada ao formulário de
 * estado, longe do item que a pessoa acabou de marcar — e, pior, a recusa de um
 * formulário apareceria dentro do outro. A mensagem fica onde a ação foi.
 *
 * ---------------------------------------------------------------------------
 * O movimento é só o que indica estado
 * ---------------------------------------------------------------------------
 * Nada entra animado. O que se move é o que responde a uma ação: a marca da
 * caixa, o realce da linha concluída e a abertura do formulário de edição.
 * `prefers-reduced-motion` já está respeitado globalmente em `app/globals.css`.
 */
function Enviar({
  children,
  rotuloCarregando,
  variante = 'primario',
}: {
  children: React.ReactNode;
  rotuloCarregando: string;
  variante?: 'primario' | 'neutro' | 'fantasma';
}) {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" variante={variante} carregando={pending} rotuloCarregando={rotuloCarregando}>
      {children}
    </Botao>
  );
}

/** Confirmação e recusa de um formulário, no lugar em que a ação aconteceu. */
function Resposta({ estado }: { estado: EstadoImplantacaoTela }) {
  if (estado.erro) {
    return (
      <Aviso tom="erro" titulo="A gravação não passou">
        {estado.erro}
      </Aviso>
    );
  }
  if (estado.feito) {
    return <Aviso tom="sucesso">{estado.feito}</Aviso>;
  }
  return null;
}

/**
 * Recarrega a ficha quando uma gravação passa.
 *
 * A ficha inteira depende de cada gravação: marcar um item muda a conferência
 * de entrada em produção no topo, e mudar o estado muda quais transições o
 * seletor oferece. Redesenhar só o pedaço tocado deixaria o resto da tela
 * afirmando o que já não é verdade.
 */
function useRecarregarQuandoGravar(estado: EstadoImplantacaoTela): void {
  const router = useRouter();
  React.useEffect(() => {
    if (estado.feito) router.refresh();
  }, [estado.feito, estado.tentativa, router]);
}

// ---------------------------------------------------------------------------
// Abrir a implantação
// ---------------------------------------------------------------------------

/**
 * O que a ficha mostra quando ninguém abriu a implantação.
 *
 * Não é um "cadastro vazio": é um botão só, porque abrir a implantação não pede
 * decisão nenhuma — ela nasce em `NAO_INICIADA` com o checklist de partida, e a
 * equipe ajusta depois. Pedir campos aqui seria formulário antes de haver o que
 * preencher.
 */
function Abrir({
  ficha,
  acao,
  tokenCsrf,
}: {
  ficha: FichaDeImplantacao;
  acao: AcaoImplantacao;
  tokenCsrf: string;
}) {
  const [estado, enviar] = useFormState(acao, ESTADO_IMPLANTACAO_TELA_INICIAL);
  useRecarregarQuandoGravar(estado);

  return (
    <section
      aria-labelledby="imp-abrir-titulo"
      className="space-y-4 rounded-lg border border-dashed border-line-strong bg-surface-sunken/40 px-4 py-8 sm:px-6"
    >
      <div className="space-y-1 text-center">
        <h2 id="imp-abrir-titulo" className="text-[0.9375rem] font-medium text-ink">
          Esta empresa não tem implantação aberta
        </h2>
        <p className="mx-auto max-w-prose text-sm leading-relaxed text-muted">
          A implantação é o projeto de entrada em produção: enquanto ela não existir e o checklist
          obrigatório não estiver concluído, a liberação do acesso ao produto é recusada. Ela nasce
          com o checklist que a Flex sempre faz, e a equipe tira ou acrescenta o que este cliente
          exige.
        </p>
      </div>

      <Resposta estado={estado} />

      {ficha.podeEditar ? (
        <form action={enviar} className="flex justify-center">
          <input type="hidden" name={CAMPOS_IMPLANTACAO.csrf} value={tokenCsrf} />
          <input type="hidden" name={CAMPOS_IMPLANTACAO.empresa} value={ficha.organizacaoId} />
          <Enviar rotuloCarregando="Abrindo a implantação">Abrir implantação</Enviar>
        </form>
      ) : (
        <p className="text-center text-sm text-muted">
          O seu perfil vê a implantação e não a altera. Quem abre é o time técnico.
        </p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Conferência de entrada em produção
// ---------------------------------------------------------------------------

/**
 * O veredito que a trava do acesso ao produto usa, dito na tela.
 *
 * É a **mesma** conferência do servidor (`conferirEntradaEmProducao`), não uma
 * reconstrução da regra no cliente: duas versões da mesma condição é a receita
 * para a tela dizer "pode liberar" e a gravação recusar. Os pendentes vêm
 * nomeados porque "falta concluir o checklist" manda a pessoa procurar às
 * cegas.
 */
function Conferencia({ ficha }: { ficha: FichaDeImplantacao }) {
  const { conferencia } = ficha;

  if (conferencia.autorizada) {
    return (
      <Aviso tom="sucesso" titulo="Entrada em produção autorizada">
        O checklist obrigatório está concluído e a implantação está concluída. O acesso ao produto
        desta empresa já pode ser liberado na ficha do cliente.
      </Aviso>
    );
  }

  return (
    <Aviso tom="alerta" titulo="O acesso ao produto ainda não pode ser liberado">
      {/* O motivo cita o item pendente pelo título, que é texto de quem
          digitou: sem a quebra forçada, um item sem espaços estica a página
          inteira e o celular ganha rolagem horizontal. */}
      <p className="[overflow-wrap:anywhere]">{conferencia.motivo}</p>
      {conferencia.pendentes.length > 0 ? (
        <ul className="mt-2 list-disc space-y-0.5 pl-5">
          {/* A chave leva o índice porque nada impede dois itens obrigatórios
              com o mesmo título, e chave duplicada vira erro de console. */}
          {conferencia.pendentes.map((pendente, i) => (
            <li key={`${i}-${pendente}`} className="[overflow-wrap:anywhere]">
              {pendente}
            </li>
          ))}
        </ul>
      ) : null}
    </Aviso>
  );
}

// ---------------------------------------------------------------------------
// Estado da implantação
// ---------------------------------------------------------------------------

function Estado({
  ficha,
  acao,
  tokenCsrf,
}: {
  ficha: FichaDeImplantacao;
  acao: AcaoImplantacao;
  tokenCsrf: string;
}) {
  const [estado, enviar] = useFormState(acao, ESTADO_IMPLANTACAO_TELA_INICIAL);
  useRecarregarQuandoGravar(estado);
  const campos = estado.campos ?? {};
  const atual = ficha.estado;

  return (
    <section aria-labelledby="imp-estado-titulo" className="space-y-4">
      <div className="space-y-1">
        <h2 id="imp-estado-titulo" className="text-sm font-medium text-navy">
          Estado da implantação
        </h2>
        <p className="max-w-prose text-[0.8125rem] leading-relaxed text-muted">
          Toda mudança de estado fica na trilha de auditoria com autor, data, valor anterior e
          valor novo. O seletor só oferece as transições que existem a partir do estado de agora.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Etiqueta tom={tomDoEstadoImplantacao(atual)}>
          {atual ? ROTULO_ESTADO[atual] : 'Sem implantação'}
        </Etiqueta>
        {atual ? (
          <span className="text-[0.8125rem] text-muted">{APOIO_ESTADO[atual]}</span>
        ) : null}
      </div>

      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted">
        {ficha.iniciadaEm ? (
          <div className="flex items-center gap-1">
            <dt>Iniciada em</dt>
            <dd className="tabular-nums text-ink-soft">{ficha.iniciadaEm}</dd>
          </div>
        ) : null}
        {ficha.concluidaEm ? (
          <div className="flex items-center gap-1">
            <dt>Concluída em</dt>
            <dd className="tabular-nums text-ink-soft">{ficha.concluidaEm}</dd>
          </div>
        ) : null}
        <div className="flex min-w-0 max-w-full items-center gap-1">
          <dt>Responsável</dt>
          <dd className="truncate text-ink-soft">{ficha.responsavel ?? 'ninguém'}</dd>
        </div>
      </dl>

      {ficha.observacao ? (
        <div className="rounded-md border border-line bg-surface-sunken/60 px-3.5 py-3">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Observação</p>
          <p className="mt-1 whitespace-pre-wrap text-[0.8125rem] leading-relaxed text-ink-soft [overflow-wrap:anywhere]">
            {ficha.observacao}
          </p>
        </div>
      ) : null}

      <Resposta estado={estado} />

      {ficha.podeEditar && ficha.proximosEstados.length > 0 ? (
        <form
          action={enviar}
          className="space-y-4 rounded-lg border border-line-strong bg-surface p-4 sm:p-5"
        >
          <input type="hidden" name={CAMPOS_IMPLANTACAO.csrf} value={tokenCsrf} />
          <input type="hidden" name={CAMPOS_IMPLANTACAO.empresa} value={ficha.organizacaoId} />

          <div className="grid gap-4 sm:grid-cols-2">
            {/* Sem `vazio`: ele é renderizado `disabled`, e o navegador pula
                opção desabilitada ao escolher a seleção inicial — a ficha
                chegava com a primeira transição já escolhida, e um clique
                em "Mudar estado" bastava para movê-la sem ninguém pedir. */}
            <Selecao
              id="imp-estado"
              name={CAMPOS_IMPLANTACAO.estado}
              rotulo="Levar a implantação para"
              erro={campos[CAMPOS_IMPLANTACAO.estado]}
              defaultValue={
                estado.valores?.[CAMPOS_IMPLANTACAO.estado] ?? ESTADO_NAO_ESCOLHIDO
              }
              opcoes={[
                { valor: ESTADO_NAO_ESCOLHIDO, rotulo: 'Escolha o estado' },
                ...ficha.proximosEstados.map((proximo) => ({
                  valor: proximo,
                  rotulo: ROTULO_ESTADO[proximo],
                })),
              ]}
            />
            {/* "Não alterar" é uma opção de verdade, com valor próprio, e não
                a opção `vazio`: desabilitada, ela era pulada, e todo avanço
                de estado chegava ao servidor pedindo para apagar quem
                responde pela implantação. */}
            <Selecao
              id="imp-responsavel"
              name={CAMPOS_IMPLANTACAO.responsavel}
              rotulo="Responsável pela implantação"
              ajuda="Quem responde por ela do lado da Flex."
              erro={campos[CAMPOS_IMPLANTACAO.responsavel]}
              defaultValue={
                estado.valores?.[CAMPOS_IMPLANTACAO.responsavel] ?? MANTER_RESPONSAVEL
              }
              opcoes={[
                { valor: MANTER_RESPONSAVEL, rotulo: 'Não alterar' },
                { valor: SEM_RESPONSAVEL_IMPLANTACAO, rotulo: 'Ninguém' },
                ...ficha.atendentes.map((pessoa) => ({ valor: pessoa.id, rotulo: pessoa.nome })),
              ]}
            />
          </div>

          <AreaTexto
            id="imp-observacao"
            name={CAMPOS_IMPLANTACAO.observacao}
            rotulo="Observação"
            ajuda="O impedimento, quando bloqueada, ou o que o cliente precisa devolver. Substitui a observação atual."
            limite={LIMITES_IMPLANTACAO.observacaoMax}
            rows={3}
            erro={campos[CAMPOS_IMPLANTACAO.observacao]}
            defaultValue={estado.valores?.[CAMPOS_IMPLANTACAO.observacao] ?? ficha.observacao ?? ''}
          />

          <Enviar rotuloCarregando="Mudando o estado">Mudar estado</Enviar>
        </form>
      ) : null}

      {ficha.podeEditar && ficha.proximosEstados.length === 0 ? (
        <Aviso tom="informacao">
          A implantação está em {atual ? ROTULO_ESTADO[atual] : 'um estado final'} e não há
          transição a partir daqui.
        </Aviso>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Checklist
// ---------------------------------------------------------------------------

/**
 * Uma linha do checklist: a caixa de concluir, o que o item é, e a edição.
 *
 * A caixa é um formulário de uma parte só, e não um `onChange` que grava
 * sozinho: marcar um item do checklist de entrada em produção é o ato que
 * destrava o acesso ao produto, e ele carrega nome na trilha. Um clique
 * acidental que grava sem confirmação é exatamente o que não se quer aqui — por
 * isso a caixa envia e o botão diz o que vai acontecer.
 */
function Item({
  item,
  ficha,
  acoes,
  tokenCsrf,
}: {
  item: ItemDoChecklist;
  ficha: FichaDeImplantacao;
  acoes: AcoesDaFicha;
  tokenCsrf: string;
}) {
  const [conclusao, enviarConclusao] = useFormState(
    acoes.conclusao,
    ESTADO_IMPLANTACAO_TELA_INICIAL,
  );
  const [edicao, enviarEdicao] = useFormState(acoes.item, ESTADO_IMPLANTACAO_TELA_INICIAL);
  const [remocao, enviarRemocao] = useFormState(acoes.remover, ESTADO_IMPLANTACAO_TELA_INICIAL);
  useRecarregarQuandoGravar(conclusao);
  useRecarregarQuandoGravar(edicao);
  useRecarregarQuandoGravar(remocao);

  const [editando, setEditando] = React.useState(false);
  const campos = edicao.campos ?? {};
  const concluido = item.concluidoEm !== null;

  // Gravou a edição: o formulário fecha, porque deixá-lo aberto com os valores
  // antigos ao lado da linha já atualizada mostra o mesmo item duas vezes, com
  // dois conteúdos.
  React.useEffect(() => {
    if (edicao.feito) setEditando(false);
  }, [edicao.feito, edicao.tentativa]);

  return (
    <li
      className={[
        'px-3 py-3 transition-colors duration-150 sm:px-4',
        concluido ? 'bg-success-bg/30' : '',
      ].join(' ')}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {/* `min-w-0` e `[overflow-wrap:anywhere]`: o título é texto de
                quem digitou, e um item de 160 caracteres sem um espaço
                sequer vazava a borda do cartão em toda largura. */}
            <span
              className={[
                'min-w-0 text-[0.8125rem] font-medium [overflow-wrap:anywhere]',
                concluido ? 'text-ink-soft' : 'text-ink',
              ].join(' ')}
            >
              {item.titulo}
            </span>
            {item.obrigatorio ? (
              <Etiqueta tom={concluido ? 'neutro' : 'alerta'}>Obrigatório</Etiqueta>
            ) : (
              <Etiqueta tom="neutro">Opcional</Etiqueta>
            )}
            <Etiqueta tom="neutro">{ROTULO_LADO[item.responsavel]}</Etiqueta>
          </div>

          {concluido ? (
            <p className="flex flex-wrap items-center gap-1 text-xs text-muted">
              <Check aria-hidden className="size-3.5 text-success" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                Concluído em{' '}
                <span className="tabular-nums">{item.concluidoEm}</span>
                {item.concluidoPor ? ` por ${item.concluidoPor}` : ''}
              </span>
            </p>
          ) : (
            <p className="text-xs text-muted">Pendente</p>
          )}

          {item.observacao ? (
            <p className="whitespace-pre-wrap text-xs leading-relaxed text-ink-soft [overflow-wrap:anywhere]">
              {item.observacao}
            </p>
          ) : null}
        </div>

        {ficha.podeEditar ? (
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <form action={enviarConclusao}>
              <input type="hidden" name={CAMPOS_IMPLANTACAO.csrf} value={tokenCsrf} />
              <input type="hidden" name={CAMPOS_IMPLANTACAO.empresa} value={ficha.organizacaoId} />
              <input type="hidden" name={CAMPOS_IMPLANTACAO.item} value={item.id} />
              {/* Marcar manda a parte; reabrir não manda nenhuma. É o mesmo
                  formulário, e o que muda é o verbo do botão. */}
              {concluido ? null : (
                <input type="hidden" name={CAMPOS_IMPLANTACAO.concluir} value="1" />
              )}
              <Enviar
                variante={concluido ? 'fantasma' : 'neutro'}
                rotuloCarregando={concluido ? 'Reabrindo o item' : 'Marcando o item'}
              >
                {concluido ? (
                  <>
                    <Undo2 aria-hidden className="size-3.5" />
                    Reabrir
                  </>
                ) : (
                  <>
                    <Check aria-hidden className="size-3.5" />
                    Concluir
                  </>
                )}
              </Enviar>
            </form>

            <div className="flex items-center gap-1">
              <Botao
                type="button"
                variante="fantasma"
                onClick={() => setEditando((aberto) => !aberto)}
                aria-expanded={editando}
                aria-controls={`imp-item-${item.id}-form`}
              >
                <Pencil aria-hidden className="size-3.5" />
                {editando ? 'Fechar' : 'Editar'}
              </Botao>

              <form action={enviarRemocao}>
                <input type="hidden" name={CAMPOS_IMPLANTACAO.csrf} value={tokenCsrf} />
                <input
                  type="hidden"
                  name={CAMPOS_IMPLANTACAO.empresa}
                  value={ficha.organizacaoId}
                />
                <input type="hidden" name={CAMPOS_IMPLANTACAO.item} value={item.id} />
                <Enviar variante="fantasma" rotuloCarregando="Retirando o item">
                  <Trash2 aria-hidden className="size-3.5" />
                  Retirar
                </Enviar>
              </form>
            </div>
          </div>
        ) : null}
      </div>

      <div className="mt-2 space-y-2">
        <Resposta estado={conclusao} />
        <Resposta estado={remocao} />
        {editando ? null : <Resposta estado={edicao} />}
      </div>

      {editando && ficha.podeEditar ? (
        <form
          id={`imp-item-${item.id}-form`}
          action={enviarEdicao}
          className="mt-3 space-y-4 rounded-md border border-line-strong bg-surface p-3.5"
        >
          <input type="hidden" name={CAMPOS_IMPLANTACAO.csrf} value={tokenCsrf} />
          <input type="hidden" name={CAMPOS_IMPLANTACAO.empresa} value={ficha.organizacaoId} />
          <input type="hidden" name={CAMPOS_IMPLANTACAO.item} value={item.id} />

          <Resposta estado={edicao} />

          <Campo
            id={`imp-item-${item.id}-titulo`}
            name={CAMPOS_IMPLANTACAO.titulo}
            rotulo="O que precisa estar feito"
            maxLength={LIMITES_IMPLANTACAO.tituloMax}
            erro={campos[CAMPOS_IMPLANTACAO.titulo]}
            defaultValue={edicao.valores?.[CAMPOS_IMPLANTACAO.titulo] ?? item.titulo}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <Selecao
              id={`imp-item-${item.id}-lado`}
              name={CAMPOS_IMPLANTACAO.lado}
              rotulo="De que lado está a tarefa"
              erro={campos[CAMPOS_IMPLANTACAO.lado]}
              defaultValue={edicao.valores?.[CAMPOS_IMPLANTACAO.lado] ?? item.responsavel}
              opcoes={LADOS_ITEM.map((lado) => ({ valor: lado, rotulo: ROTULO_LADO[lado] }))}
            />
            <div className="flex items-end pb-1">
              <Caixa
                id={`imp-item-${item.id}-obrigatorio`}
                name={CAMPOS_IMPLANTACAO.obrigatorio}
                value="1"
                defaultChecked={item.obrigatorio}
              >
                <span className="text-[0.8125rem] text-ink">Obrigatório</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                  Item obrigatório pendente recusa a liberação do acesso ao produto.
                </span>
              </Caixa>
            </div>
          </div>

          <AreaTexto
            id={`imp-item-${item.id}-obs`}
            name={CAMPOS_IMPLANTACAO.observacaoItem}
            rotulo="Observação"
            limite={LIMITES_IMPLANTACAO.observacaoItemMax}
            rows={2}
            erro={campos[CAMPOS_IMPLANTACAO.observacaoItem]}
            defaultValue={
              edicao.valores?.[CAMPOS_IMPLANTACAO.observacaoItem] ?? item.observacao ?? ''
            }
          />

          <Enviar rotuloCarregando="Gravando o item">Gravar item</Enviar>
        </form>
      ) : null}
    </li>
  );
}

/** O formulário de acrescentar um item ao checklist. */
function ItemNovo({
  ficha,
  acao,
  tokenCsrf,
}: {
  ficha: FichaDeImplantacao;
  acao: AcaoImplantacao;
  tokenCsrf: string;
}) {
  const [estado, enviar] = useFormState(acao, ESTADO_IMPLANTACAO_TELA_INICIAL);
  useRecarregarQuandoGravar(estado);
  const campos = estado.campos ?? {};

  // Gravou: o campo volta a vazio para o próximo item. A chave trocando
  // remonta o formulário, que é mais honesto do que limpar campo por campo.
  const chave = estado.feito ? `gravado-${estado.tentativa}` : 'novo';

  return (
    <section aria-labelledby="imp-item-novo-titulo" className="space-y-3">
      <h3 id="imp-item-novo-titulo" className="text-sm font-medium text-navy">
        Acrescentar item ao checklist
      </h3>

      <Resposta estado={estado} />

      <form
        key={chave}
        action={enviar}
        className="space-y-4 rounded-lg border border-line-strong bg-surface p-4 sm:p-5"
      >
        <input type="hidden" name={CAMPOS_IMPLANTACAO.csrf} value={tokenCsrf} />
        <input type="hidden" name={CAMPOS_IMPLANTACAO.empresa} value={ficha.organizacaoId} />
        {/* Item vazio quer dizer "novo", e é o serviço que decide inserir. */}
        <input type="hidden" name={CAMPOS_IMPLANTACAO.item} value="" />

        <Campo
          id="imp-novo-titulo"
          name={CAMPOS_IMPLANTACAO.titulo}
          rotulo="O que precisa estar feito"
          ajuda={`De ${LIMITES_IMPLANTACAO.tituloMin} a ${LIMITES_IMPLANTACAO.tituloMax} caracteres.`}
          maxLength={LIMITES_IMPLANTACAO.tituloMax}
          erro={campos[CAMPOS_IMPLANTACAO.titulo]}
          defaultValue={estado.valores?.[CAMPOS_IMPLANTACAO.titulo] ?? ''}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Selecao
            id="imp-novo-lado"
            name={CAMPOS_IMPLANTACAO.lado}
            rotulo="De que lado está a tarefa"
            erro={campos[CAMPOS_IMPLANTACAO.lado]}
            defaultValue={estado.valores?.[CAMPOS_IMPLANTACAO.lado] ?? 'FLEX'}
            opcoes={LADOS_ITEM.map((lado) => ({ valor: lado, rotulo: ROTULO_LADO[lado] }))}
          />
          <div className="flex items-end pb-1">
            <Caixa
              id="imp-novo-obrigatorio"
              name={CAMPOS_IMPLANTACAO.obrigatorio}
              value="1"
              defaultChecked
            >
              <span className="text-[0.8125rem] text-ink">Obrigatório</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                Item obrigatório pendente recusa a liberação do acesso ao produto.
              </span>
            </Caixa>
          </div>
        </div>

        <AreaTexto
          id="imp-novo-obs"
          name={CAMPOS_IMPLANTACAO.observacaoItem}
          rotulo="Observação"
          limite={LIMITES_IMPLANTACAO.observacaoItemMax}
          rows={2}
          erro={campos[CAMPOS_IMPLANTACAO.observacaoItem]}
          defaultValue={estado.valores?.[CAMPOS_IMPLANTACAO.observacaoItem] ?? ''}
        />

        <Enviar rotuloCarregando="Acrescentando o item">Acrescentar item</Enviar>
      </form>
    </section>
  );
}

function Checklist({
  ficha,
  acoes,
  tokenCsrf,
}: {
  ficha: FichaDeImplantacao;
  acoes: AcoesDaFicha;
  tokenCsrf: string;
}) {
  const obrigatorios = ficha.itens.filter((item) => item.obrigatorio);
  const pendentesObrigatorios = obrigatorios.filter((item) => item.concluidoEm === null).length;
  const concluidos = ficha.itens.filter((item) => item.concluidoEm !== null).length;

  return (
    <section aria-labelledby="imp-checklist-titulo" className="space-y-4">
      <div className="space-y-1">
        <h2 id="imp-checklist-titulo" className="text-sm font-medium text-navy">
          Checklist de entrada em produção
        </h2>
        <p className="max-w-prose text-[0.8125rem] leading-relaxed text-muted">
          Nenhum item é marcado pelo sistema: quem confere é uma pessoa, e o nome dela fica na
          trilha junto com o item. Item obrigatório pendente recusa a liberação do acesso ao
          produto no servidor, não só nesta tela.
        </p>
        <p className="text-xs tabular-nums text-muted">
          {ficha.itens.length === 0
            ? 'Nenhum item no checklist'
            : `${concluidos} de ${ficha.itens.length} concluídos`}
          {pendentesObrigatorios > 0
            ? ` · ${pendentesObrigatorios} obrigatório${
                pendentesObrigatorios === 1 ? '' : 's'
              } pendente${pendentesObrigatorios === 1 ? '' : 's'}`
            : ''}
        </p>
      </div>

      {ficha.itens.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-strong bg-surface-sunken/40 px-4 py-8 text-center">
          <p className="text-[0.9375rem] font-medium text-ink">O checklist está vazio</p>
          <p className="mx-auto mt-1 max-w-prose text-sm leading-relaxed text-muted">
            Sem item obrigatório, a conferência de entrada em produção depende só do estado da
            implantação. Acrescente abaixo o que este cliente exige.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          {ficha.itens.map((item) => (
            <Item
              key={item.id}
              item={item}
              ficha={ficha}
              acoes={acoes}
              tokenCsrf={tokenCsrf}
            />
          ))}
        </ul>
      )}

      {ficha.podeEditar ? (
        <ItemNovo ficha={ficha} acao={acoes.item} tokenCsrf={tokenCsrf} />
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// A ficha
// ---------------------------------------------------------------------------

export function ImplantacaoFicha({
  ficha,
  acoes,
  tokenCsrf,
}: {
  ficha: FichaDeImplantacao;
  acoes: AcoesDaFicha;
  tokenCsrf: string;
}) {
  if (ficha.id === null) {
    return <Abrir ficha={ficha} acao={acoes.abrir} tokenCsrf={tokenCsrf} />;
  }

  return (
    <div className="space-y-8">
      <Conferencia ficha={ficha} />
      <Estado ficha={ficha} acao={acoes.estado} tokenCsrf={tokenCsrf} />
      <Checklist ficha={ficha} acoes={acoes} tokenCsrf={tokenCsrf} />
    </div>
  );
}
