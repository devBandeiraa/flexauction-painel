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
import { cn } from '@/lib/utils';
import {
  CAIXA,
  CARTAO,
  CARTAO_LATERAL,
  CARTAO_LATERAL_TITULO,
  CHECKLIST_MARCA,
  CHECKLIST_MARCA_FEITA,
  NOTA,
  SECAO_APOIO,
  SECAO_CABECALHO,
  SECAO_TITULO,
  TEXTO,
  TEXTO_APOIO,
  TIPO,
  VAZIO,
  VAZIO_TITULO,
} from './estilo';
import { tomDoEstadoImplantacao } from './ImplantacaoTom';

/** Rótulo do `Caixa` de obrigatório e a frase de apoio embaixo dele. */
const CAIXA_ROTULO = 'text-[13px] leading-[18px] text-fx-text-1';
/** Título de subseção dentro de um cartão (13/600). */
const SUBTITULO = 'text-[13px] font-semibold leading-[18px] text-fx-text-1';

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
  tamanho = 'md',
}: {
  children: React.ReactNode;
  rotuloCarregando: string;
  variante?: 'primario' | 'neutro' | 'fantasma';
  /** `sm` nas ações da linha do checklist, como o `btn-sm` do canvas. */
  tamanho?: 'md' | 'sm';
}) {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      variante={variante}
      tamanho={tamanho}
      carregando={pending}
      rotuloCarregando={rotuloCarregando}
    >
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
      className={cn(CARTAO, 'space-y-4 px-6 py-10')}
    >
      <div className={cn(VAZIO, 'p-0')}>
        <h2 id="imp-abrir-titulo" className={VAZIO_TITULO}>
          Esta empresa não tem implantação aberta
        </h2>
        <p className="mx-auto max-w-prose">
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
        <p className={cn('text-center', TEXTO_APOIO)}>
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
      <Aviso tom="sucesso" titulo="Entrada em produção autorizada" className="xl:col-span-2">
        O checklist obrigatório está concluído e a implantação está concluída. O acesso ao produto
        desta empresa já pode ser liberado na ficha do cliente.
      </Aviso>
    );
  }

  return (
    <Aviso
      tom="alerta"
      titulo="O acesso ao produto ainda não pode ser liberado"
      className="xl:col-span-2"
    >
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
    // O cartão lateral do canvas ("Estado da implantação"): na grade da ficha
    // ele fica à direita do checklist a partir de 1280 px, sem mudar a ordem
    // do DOM — quem navega por teclado continua chegando nele antes da lista.
    <section
      aria-labelledby="imp-estado-titulo"
      className={cn(CARTAO_LATERAL, 'gap-4 xl:col-start-2 xl:row-start-2')}
    >
      <div>
        <h2 id="imp-estado-titulo" className={CARTAO_LATERAL_TITULO}>
          Estado da implantação
        </h2>
        <p className={cn('mt-1', NOTA)}>
          Toda mudança de estado fica na trilha de auditoria com autor, data, valor anterior e
          valor novo. O seletor só oferece as transições que existem a partir do estado de agora.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Etiqueta tom={tomDoEstadoImplantacao(atual)}>
          {atual ? ROTULO_ESTADO[atual] : 'Sem implantação'}
        </Etiqueta>
        {atual ? <span className={TEXTO_APOIO}>{APOIO_ESTADO[atual]}</span> : null}
      </div>

      <dl className="flex flex-wrap gap-x-5 gap-y-1 text-[12px] leading-4 text-fx-text-2">
        {ficha.iniciadaEm ? (
          <div className="flex items-center gap-1">
            <dt>Iniciada em</dt>
            <dd className="font-medium tabular-nums text-fx-text-1">{ficha.iniciadaEm}</dd>
          </div>
        ) : null}
        {ficha.concluidaEm ? (
          <div className="flex items-center gap-1">
            <dt>Concluída em</dt>
            <dd className="font-medium tabular-nums text-fx-text-1">{ficha.concluidaEm}</dd>
          </div>
        ) : null}
        <div className="flex min-w-0 max-w-full items-center gap-1">
          <dt>Responsável</dt>
          <dd className="truncate font-medium text-fx-text-1">{ficha.responsavel ?? 'ninguém'}</dd>
        </div>
      </dl>

      {ficha.observacao ? (
        <div className={cn(CAIXA, 'px-3.5 py-3')}>
          <p className={TIPO.overline}>Observação</p>
          <p className={cn('mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]', TEXTO)}>
            {ficha.observacao}
          </p>
        </div>
      ) : null}

      <Resposta estado={estado} />

      {ficha.podeEditar && ficha.proximosEstados.length > 0 ? (
        <form action={enviar} className="space-y-4 border-t border-fx-border pt-4">
          <input type="hidden" name={CAMPOS_IMPLANTACAO.csrf} value={tokenCsrf} />
          <input type="hidden" name={CAMPOS_IMPLANTACAO.empresa} value={ficha.organizacaoId} />

          {/* Uma coluna no cartão lateral (340 px); duas enquanto o cartão
              ocupa a largura toda. */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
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
    // A linha do canvas (`.checkrow`): a marca de 22 px diz o estado do item
    // à primeira vista. Ela é só desenho (`aria-hidden`): quem conclui é o
    // botão, que diz o que vai acontecer.
    <li className="border-t border-fx-border py-3.5">
      <div className="flex items-start gap-3">
        <span aria-hidden className={cn(CHECKLIST_MARCA, concluido && CHECKLIST_MARCA_FEITA)}>
          {concluido ? <Check className="size-3.5" strokeWidth={2.5} /> : null}
        </span>
        {/* Texto e ações lado a lado a partir de 640 px; no celular as ações
            descem para baixo do texto, que não cabe espremido ao lado delas. */}
        <div className="flex min-w-0 flex-1 flex-col gap-2.5 sm:flex-row sm:items-start sm:gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {/* `min-w-0` e `[overflow-wrap:anywhere]`: o título é texto de
                  quem digitou, e um item de 160 caracteres sem um espaço
                  sequer vazava a borda do cartão em toda largura. */}
              <span
                className={cn(
                  'min-w-0 text-[13px] font-semibold leading-[18px] [overflow-wrap:anywhere]',
                  concluido ? 'text-fx-text-2' : 'text-fx-text-1',
                )}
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
              <p className={cn('flex items-start gap-1', TIPO.legenda)}>
                <Check aria-hidden className="mt-px size-3.5 shrink-0 text-fx-ok-strong" />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  Concluído em{' '}
                  <span className="tabular-nums">{item.concluidoEm}</span>
                  {item.concluidoPor ? ` por ${item.concluidoPor}` : ''}
                </span>
              </p>
            ) : (
              <p className={TIPO.legenda}>Pendente</p>
            )}

            {item.observacao ? (
              <p className={cn('whitespace-pre-wrap [overflow-wrap:anywhere]', NOTA)}>
                {item.observacao}
              </p>
            ) : null}
          </div>

          {ficha.podeEditar ? (
            // As três ações numa linha só, como no canvas (`btn-sm` lado a lado).
            <div className="flex shrink-0 flex-wrap items-center gap-1">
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
                  tamanho="sm"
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
                  tamanho="sm"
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
                  <Enviar variante="fantasma" tamanho="sm" rotuloCarregando="Retirando o item">
                    <Trash2 aria-hidden className="size-3.5" />
                    Retirar
                  </Enviar>
                </form>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* Respostas e edição alinhadas ao texto do item, depois da marca. */}
      <div className="mt-2 space-y-2 sm:pl-[34px]">
        <Resposta estado={conclusao} />
        <Resposta estado={remocao} />
        {editando ? null : <Resposta estado={edicao} />}
      </div>

      {editando && ficha.podeEditar ? (
        <form
          id={`imp-item-${item.id}-form`}
          action={enviarEdicao}
          className={cn(CAIXA, 'mt-3 space-y-4 p-4 sm:ml-[34px]')}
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
                <span className={CAIXA_ROTULO}>Obrigatório</span>
                <span className={cn('mt-0.5 block', NOTA)}>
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
    <section
      aria-labelledby="imp-item-novo-titulo"
      className="space-y-3 border-t border-fx-border pt-4"
    >
      <h3 id="imp-item-novo-titulo" className={SUBTITULO}>
        Acrescentar item ao checklist
      </h3>

      <Resposta estado={estado} />

      <form
        key={chave}
        action={enviar}
        className={cn(CAIXA, 'space-y-4 p-4')}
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
              <span className={CAIXA_ROTULO}>Obrigatório</span>
              <span className={cn('mt-0.5 block', NOTA)}>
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

        {/* Secundário, como no canvas: o primário da ficha é mudar o estado. */}
        <Enviar variante="neutro" rotuloCarregando="Acrescentando o item">
          Acrescentar item
        </Enviar>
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
    // O cartão principal do canvas: barra de seção, linhas do checklist com
    // borda em cima e, por último, o formulário de acrescentar.
    <section
      aria-labelledby="imp-checklist-titulo"
      className={cn(CARTAO, 'flex min-w-0 flex-col gap-4 p-5 sm:p-6 xl:col-start-1 xl:row-start-2')}
    >
      <div className={cn(SECAO_CABECALHO, 'flex-nowrap items-start before:mt-0.5')}>
        <div className="min-w-0 flex-1">
          <h2 id="imp-checklist-titulo" className={SECAO_TITULO}>
            Checklist de entrada em produção
          </h2>
          <p className={cn('mt-1 max-w-prose', SECAO_APOIO)}>
            Nenhum item é marcado pelo sistema: quem confere é uma pessoa, e o nome dela fica na
            trilha junto com o item. Item obrigatório pendente recusa a liberação do acesso ao
            produto no servidor, não só nesta tela.
          </p>
          <p className={cn('mt-1.5 tabular-nums', NOTA)}>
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
      </div>

      {ficha.itens.length === 0 ? (
        <div className={cn(CAIXA, VAZIO, 'py-8')}>
          <p className={VAZIO_TITULO}>O checklist está vazio</p>
          <p className="mx-auto max-w-prose">
            Sem item obrigatório, a conferência de entrada em produção depende só do estado da
            implantação. Acrescente abaixo o que este cliente exige.
          </p>
        </div>
      ) : (
        <ul>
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
    // Grade do canvas: a conferência em cima, de ponta a ponta; o checklist na
    // coluna principal e o estado no cartão lateral de 340 px a partir de 1280.
    <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
      <Conferencia ficha={ficha} />
      <Estado ficha={ficha} acao={acoes.estado} tokenCsrf={tokenCsrf} />
      <Checklist ficha={ficha} acoes={acoes} tokenCsrf={tokenCsrf} />
    </div>
  );
}
