'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, EyeOff, Lock, Paperclip, Send } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Botao } from '@/components/ui/Botao';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { Radio } from '@/components/ui/Radio';
import { Selecao } from '@/components/ui/Selecao';
import { cn } from '@/lib/utils';
import { LIMITES, VISIBILIDADE_DO_CLIENTE } from '@/lib/suporte/estados';
import {
  CAMPOS_FILA,
  ESTADO_FILA_INICIAL,
  MANTER_STATUS,
  MAX_ANEXOS_DA_FLEX,
  SEM_RESPONSAVEL,
  type EstadoFila,
} from '@/lib/suporte/fila-tipos';
import { ROTULO_SITUACAO_SLA } from '@/lib/suporte/sla';
import type { ChamadoDaFila as Chamado } from '@/lib/suporte/fila';
import { tomDaPrioridade, tomDoSla, tomDoStatusTicket } from './SuporteTom';

export type AcaoDaFila = (anterior: EstadoFila, dados: FormData) => Promise<EstadoFila>;

export type ChamadoDaFilaProps = {
  chamado: Chamado;
  tokenCsrf: string;
  rotaFila: string;
  /** Endereço do passo 1 da entrega de anexo, já com o chamado. */
  rotaAnexo: string;
  acaoAtribuir: AcaoDaFila;
  acaoClassificar: AcaoDaFila;
  acaoEscrever: AcaoDaFila;
  formatosAceitos: string;
  tamanhoMaximo: string;
  /** As quatro prioridades, do servidor. */
  prioridades: readonly { valor: string; rotulo: string }[];
};

const ERRO_DE_REDE =
  'A requisição não chegou ao servidor: a conexão falhou no caminho. Confira a internet e ' +
  'tente de novo — nada foi gravado.';

/**
 * Costura comum dos três formulários desta tela.
 *
 * Um `useState` por formulário, e não um para a tela: o aviso de "resposta
 * enviada" não pode aparecer em cima do formulário de atribuição, e um estado
 * só para os três faria exatamente isso. A releitura (`router.refresh`) é
 * pedida também na recusa, porque recusa aqui costuma ser tela velha — alguém
 * mudou o chamado em outra aba, e os destinos oferecidos deixaram de valer.
 */
function useFormularioDaFila(acao: AcaoDaFila, chamadoId: string, tokenCsrf: string) {
  const [estado, setEstado] = React.useState<EstadoFila>(ESTADO_FILA_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const [gravacoes, setGravacoes] = React.useState(0);
  const formulario = React.useRef<HTMLFormElement>(null);
  const roteador = useRouter();

  async function enviar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    setEnviando(true);

    const dados = new FormData(evento.currentTarget);
    dados.set('_csrf', tokenCsrf);
    dados.set(CAMPOS_FILA.chamado, chamadoId);

    try {
      const resposta = await acao(estado, dados);
      setEstado(resposta ?? { feito: 'Gravado.', tentativa: Date.now() });
      setEnviando(false);
      if (resposta?.feito) setGravacoes((n) => n + 1);

      // Recusou um campo: leva o foco até ele. Sem isto o foco fica no botão e
      // o campo recusado pode estar fora da área visível.
      const recusado = resposta?.campos ? Object.keys(resposta.campos)[0] : null;
      if (recusado) {
        const campo = formulario.current?.querySelector<HTMLElement>(`[name="${recusado}"]`);
        campo?.focus();
        campo?.scrollIntoView({ block: 'center' });
      }
      roteador.refresh();
    } catch {
      setEstado({ erro: ERRO_DE_REDE, tentativa: Date.now() });
      setEnviando(false);
    }
  }

  return { estado, enviando, gravacoes, formulario, enviar };
}

/** Cartão de um bloco da coluna lateral. */
function Cartao({
  titulo,
  children,
  apoio,
}: {
  titulo: string;
  apoio?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <h2 className="text-[0.9375rem] font-semibold tracking-[-0.01em] text-navy">{titulo}</h2>
      {apoio ? <p className="mt-1 text-xs leading-relaxed text-muted">{apoio}</p> : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** Faixa de resultado de um formulário. */
function Resultado({ estado }: { estado: EstadoFila }) {
  if (estado.erro) {
    return (
      <Aviso tom="erro" urgente className="mt-3">
        {estado.erro}
      </Aviso>
    );
  }
  if (estado.feito) {
    return (
      <Aviso tom="sucesso" urgente className="mt-3">
        {estado.feito}
      </Aviso>
    );
  }
  return null;
}

/** O bloco de prazo: os dois marcos, ou o motivo de não haver prazo. */
function BlocoDeSla({ chamado }: { chamado: Chamado }) {
  if (!chamado.sla.definido) {
    return (
      <Cartao titulo="Prazo de SLA">
        <Etiqueta tom="neutro">SLA não definido</Etiqueta>
        <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted">{chamado.sla.motivo}</p>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          Nenhum prazo é mostrado ao cliente enquanto não houver política: prazo inventado é
          promessa que ninguém fez.
        </p>
      </Cartao>
    );
  }

  const { politica, primeiraResposta, resolucao, situacao } = chamado.sla;

  return (
    <Cartao
      titulo="Prazo de SLA"
      apoio={
        politica.doContrato
          ? 'Política do contrato desta empresa, contada da abertura.'
          : 'Política padrão da Flex, contada da abertura.'
      }
    >
      <Etiqueta tom={tomDoSla(situacao)} descricao={ROTULO_SITUACAO_SLA[situacao]}>
        {ROTULO_SITUACAO_SLA[situacao]}
      </Etiqueta>

      <dl className="mt-3 space-y-3 text-[0.8125rem]">
        <div>
          <dt className="font-medium text-ink-soft">Primeira resposta</dt>
          <dd className="text-muted">
            <span className="tabular-nums">{primeiraResposta.prazoTexto}</span> ·{' '}
            {primeiraResposta.frase}
          </dd>
        </div>
        <div>
          <dt className="font-medium text-ink-soft">Resolução</dt>
          <dd className="text-muted">
            <span className="tabular-nums">{resolucao.prazoTexto}</span> · {resolucao.frase}
          </dd>
        </div>
      </dl>
    </Cartao>
  );
}

/** Atribuir ou devolver o chamado à fila. */
function Atribuicao({
  chamado,
  tokenCsrf,
  acao,
}: {
  chamado: Chamado;
  tokenCsrf: string;
  acao: AcaoDaFila;
}) {
  const { estado, enviando, formulario, enviar } = useFormularioDaFila(
    acao,
    chamado.id,
    tokenCsrf,
  );

  if (chamado.status === 'FECHADO') {
    return (
      <Cartao titulo="Responsável">
        <p className="text-[0.8125rem] leading-relaxed text-muted">
          {chamado.responsavel === null
            ? 'Ninguém chegou a pegar este chamado.'
            : `Atendeu: ${chamado.responsavel}.`}{' '}
          Chamado fechado não troca de responsável.
        </p>
      </Cartao>
    );
  }

  if (!chamado.podeEditar) {
    return (
      <Cartao titulo="Responsável">
        <p className="text-[0.8125rem] leading-relaxed text-muted">
          {chamado.responsavel === null
            ? 'Ninguém pegou este chamado.'
            : `Atende: ${chamado.responsavel}.`}{' '}
          Atribuir exige a permissão de responder no suporte, que o seu perfil não tem.
        </p>
      </Cartao>
    );
  }

  return (
    <Cartao
      titulo="Responsável"
      apoio="Deixar em “ninguém” devolve o chamado à fila — é o que fazer quando quem pegou sai."
    >
      <form ref={formulario} onSubmit={enviar} noValidate className="space-y-3">
        <Selecao
          id="fila-responsavel"
          name={CAMPOS_FILA.responsavel}
          rotulo="Quem atende"
          defaultValue={chamado.responsavelUserId ?? SEM_RESPONSAVEL}
          disabled={enviando}
          opcoes={[
            { valor: SEM_RESPONSAVEL, rotulo: 'Ninguém (volta para a fila)' },
            ...chamado.atendentes.map((a) => ({ valor: a.id, rotulo: a.nome })),
          ]}
        />
        <Botao type="submit" variante="neutro" carregando={enviando} rotuloCarregando="Gravando">
          Gravar o responsável
        </Botao>
      </form>
      <Resultado estado={estado} />
    </Cartao>
  );
}

/** Classificar a prioridade efetiva e, se quiser, mudar o estado. */
function Classificacao({
  chamado,
  tokenCsrf,
  acao,
  prioridades,
}: {
  chamado: Chamado;
  tokenCsrf: string;
  acao: AcaoDaFila;
  prioridades: readonly { valor: string; rotulo: string }[];
}) {
  const { estado, enviando, formulario, enviar } = useFormularioDaFila(
    acao,
    chamado.id,
    tokenCsrf,
  );

  if (chamado.status === 'FECHADO') {
    return (
      <Cartao titulo="Classificação">
        <p className="text-[0.8125rem] leading-relaxed text-muted">
          Encerrado como{' '}
          {chamado.prioridadeRotulo
            ? `prioridade ${chamado.prioridadeRotulo.toLowerCase()}`
            : 'chamado sem classificação'}
          . Chamado fechado não muda de prioridade nem de estado: o assunto que
          voltar vira um chamado novo, com protocolo próprio.
        </p>
      </Cartao>
    );
  }

  if (!chamado.podeEditar) {
    return (
      <Cartao titulo="Classificação">
        <p className="text-[0.8125rem] leading-relaxed text-muted">
          Classificar a prioridade e mudar o estado exigem a permissão de responder no suporte, que
          o seu perfil não tem.
        </p>
      </Cartao>
    );
  }

  return (
    <Cartao
      titulo="Classificação"
      apoio="A prioridade efetiva é a decisão da Flex, e é ela que define o prazo. O que o cliente sugeriu fica registrado."
    >
      <form ref={formulario} onSubmit={enviar} noValidate className="space-y-3">
        <Selecao
          id="fila-prioridade"
          name={CAMPOS_FILA.prioridade}
          rotulo="Prioridade efetiva"
          defaultValue={chamado.prioridade ?? ''}
          vazio={chamado.prioridade === null ? 'Ainda não classificado' : undefined}
          erro={estado.campos?.[CAMPOS_FILA.prioridade] ?? null}
          disabled={enviando}
          opcoes={prioridades}
          ajuda={
            chamado.prioridadeSugeridaRotulo
              ? `O cliente sugeriu: ${chamado.prioridadeSugeridaRotulo.toLowerCase()}.`
              : undefined
          }
        />

        <Selecao
          id="fila-status"
          name={CAMPOS_FILA.status}
          rotulo="Estado"
          defaultValue={MANTER_STATUS}
          erro={estado.campos?.[CAMPOS_FILA.status] ?? null}
          disabled={enviando || chamado.destinos.length === 0}
          opcoes={[
            { valor: MANTER_STATUS, rotulo: `Manter em “${chamado.statusRotulo}”` },
            ...chamado.destinos.map((d) => ({ valor: d.valor, rotulo: d.rotulo })),
          ]}
          ajuda={
            chamado.destinos.length === 0
              ? 'Chamado fechado não tem próximo estado.'
              : 'Só os destinos válidos a partir do estado de agora.'
          }
        />

        <Botao type="submit" variante="neutro" carregando={enviando} rotuloCarregando="Gravando">
          Gravar a classificação
        </Botao>
      </form>
      <Resultado estado={estado} />
    </Cartao>
  );
}

/**
 * Escrever no chamado: resposta ao cliente ou comentário interno.
 *
 * A escolha entre os dois é o **primeiro** controle do formulário, e não uma
 * caixa marcável no fim: é ela que decide se o texto vai para o cliente, e
 * decisão dessa consequência não pode ficar depois do campo que ela governa. O
 * rótulo do botão e o aviso embaixo mudam junto com ela — quem está escrevendo
 * uma nota interna lê "Gravar comentário interno", não "Enviar".
 */
function Escrita({
  chamado,
  tokenCsrf,
  acao,
  formatosAceitos,
  tamanhoMaximo,
}: {
  chamado: Chamado;
  tokenCsrf: string;
  acao: AcaoDaFila;
  formatosAceitos: string;
  tamanhoMaximo: string;
}) {
  const { estado, enviando, gravacoes, formulario, enviar } = useFormularioDaFila(
    acao,
    chamado.id,
    tokenCsrf,
  );
  const [visibilidade, setVisibilidade] = React.useState<string>(VISIBILIDADE_DO_CLIENTE);
  const publica = visibilidade === VISIBILIDADE_DO_CLIENTE;

  if (!chamado.podeEditar) {
    return (
      <Aviso tom="informacao">
        O seu perfil lê a fila, mas não responde ao cliente nem escreve comentário interno. Quem
        administra os perfis pode incluir a permissão de responder no suporte.
      </Aviso>
    );
  }

  if (chamado.status === 'FECHADO') {
    return (
      <Aviso tom="informacao">
        Este chamado está fechado: ele não recebe resposta nem comentário novo. Chamado fechado não
        volta — se o assunto reaparecer, o cliente abre outro, com protocolo próprio.
      </Aviso>
    );
  }

  return (
    <section className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-5">
      <h2 className="text-[0.9375rem] font-semibold tracking-[-0.01em] text-navy">
        Escrever no chamado
      </h2>

      <form ref={formulario} onSubmit={enviar} noValidate className="mt-3 space-y-4">
        <fieldset className="space-y-2.5 [&_label]:-my-1 [&_label]:py-1.5" disabled={enviando}>
          <legend className="mb-1 block text-[0.8125rem] font-medium text-ink-soft">
            Quem vai ler
          </legend>

          <Radio
            id="visibilidade-publica"
            name={CAMPOS_FILA.visibilidade}
            value={VISIBILIDADE_DO_CLIENTE}
            checked={publica}
            onChange={() => setVisibilidade(VISIBILIDADE_DO_CLIENTE)}
          >
            <span className="block">Resposta ao cliente</span>
            <span className="block text-xs text-muted">
              Aparece na Central da empresa, com o seu nome.
            </span>
          </Radio>

          <Radio
            id="visibilidade-interna"
            name={CAMPOS_FILA.visibilidade}
            value="INTERNA"
            checked={!publica}
            onChange={() => setVisibilidade('INTERNA')}
          >
            <span className="block">Comentário interno</span>
            <span className="block text-xs text-muted">
              Fica só entre a equipe da Flex. O cliente não o recebe.
            </span>
          </Radio>
        </fieldset>

        <AreaTexto
          key={`corpo-${gravacoes}`}
          id="fila-corpo"
          name={CAMPOS_FILA.corpo}
          rotulo={publica ? 'Resposta' : 'Comentário interno'}
          rows={6}
          limite={LIMITES.mensagemMax}
          maxLength={LIMITES.mensagemMax}
          erro={estado.campos?.[CAMPOS_FILA.corpo] ?? null}
          defaultValue={estado.valores?.[CAMPOS_FILA.corpo] ?? ''}
          ajuda={
            publica
              ? 'O texto chega inteiro ao cliente, com as quebras de linha que você escrever.'
              : 'Use para registrar diagnóstico, combinado interno e o que não cabe dizer ao cliente.'
          }
        />

        <div className="space-y-1.5">
          <label
            htmlFor="fila-anexos"
            className="block text-[0.8125rem] font-medium text-ink-soft"
          >
            Anexos (opcional)
          </label>
          <p className="text-xs text-muted">
            Até {MAX_ANEXOS_DA_FLEX} arquivos, {formatosAceitos}, {tamanhoMaximo} cada. O anexo
            segue a visibilidade escolhida acima.
          </p>
          <input
            key={`anexos-${gravacoes}`}
            id="fila-anexos"
            name={CAMPOS_FILA.arquivos}
            type="file"
            multiple
            disabled={enviando}
            className="block w-full cursor-pointer rounded-md border border-line-strong bg-surface p-2 text-[0.8125rem] text-ink-soft file:mr-3 file:cursor-pointer file:rounded file:border-0 file:bg-surface-sunken file:px-3 file:py-1.5 file:text-[0.8125rem] file:font-medium file:text-ink hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Botao type="submit" carregando={enviando} rotuloCarregando="Gravando">
            {publica ? (
              <>
                <Send className="h-4 w-4" aria-hidden="true" />
                Enviar ao cliente
              </>
            ) : (
              <>
                <Lock className="h-4 w-4" aria-hidden="true" />
                Gravar comentário interno
              </>
            )}
          </Botao>
          <p className="text-xs leading-relaxed text-muted">
            {publica
              ? 'A primeira resposta ao cliente marca o prazo de primeira resposta do SLA.'
              : 'Comentário interno não marca o SLA e não muda o estado do chamado.'}
          </p>
        </div>
      </form>

      <Resultado estado={estado} />
    </section>
  );
}

/** Uma linha do histórico: mensagem pública ou comentário interno. */
function Mensagem({
  mensagem,
  anexos,
  rotaAnexo,
}: {
  mensagem: Chamado['historico'][number];
  anexos: Chamado['anexos'];
  rotaAnexo: string;
}) {
  const daMensagem = anexos.filter((a) => a.mensagemId === mensagem.id);

  return (
    <li
      className={cn(
        'rounded-lg border p-4',
        // A nota interna é **visivelmente outra coisa**: borda tracejada e sem
        // sombra, contra a borda cheia e elevada da mensagem que o cliente lê.
        // Só o fundo mais escuro não bastava — na captura as duas eram o mesmo
        // cartão com dois cinzas, e aqui confundi-las é escrever ao cliente o
        // que era recado de equipe.
        mensagem.interna
          ? 'border-dashed border-ink/30 bg-surface-sunken'
          : 'border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]',
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="text-[0.8125rem] font-medium text-ink">{mensagem.autor}</p>
        <Etiqueta tom="neutro">{mensagem.daFlex ? 'Flex' : 'Cliente'}</Etiqueta>
        {mensagem.interna ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-ink-soft">
            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            Interno — o cliente não vê
          </span>
        ) : null}
        <time className="ml-auto text-xs tabular-nums text-muted">{mensagem.quando}</time>
      </div>

      <p className="mt-2 whitespace-pre-wrap break-words text-[0.9375rem] leading-relaxed text-ink-soft">
        {mensagem.corpo}
      </p>

      {daMensagem.length > 0 ? (
        <ul className="mt-3 space-y-1.5 border-t border-line pt-3">
          {daMensagem.map((anexo) => (
            <li key={anexo.id}>
              <a
                href={`${rotaAnexo}&anexo=${encodeURIComponent(anexo.id)}`}
                className="inline-flex items-center gap-2 rounded text-[0.8125rem] font-medium text-coral-text underline-offset-4 hover:underline"
              >
                <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="break-all">{anexo.nome}</span>
                <span className="shrink-0 text-xs font-normal text-muted">{anexo.tamanho}</span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * Um chamado, do lado da Flex (seção 6.8; tarefa 6.13).
 *
 * Duas colunas em tela larga: a conversa à esquerda, porque é o que a pessoa lê
 * para entender o caso, e os controles à direita, porque são o que ela faz
 * depois de entender. No celular a ordem é a mesma de cima para baixo — e o
 * prazo sobe para o topo, antes da conversa, porque é a informação que decide
 * se este chamado é o próximo.
 */
export function ChamadoDaFila({
  chamado,
  tokenCsrf,
  rotaFila,
  rotaAnexo,
  acaoAtribuir,
  acaoClassificar,
  acaoEscrever,
  formatosAceitos,
  tamanhoMaximo,
  prioridades,
}: ChamadoDaFilaProps) {
  const anexosDaAbertura = chamado.anexos.filter((a) => a.mensagemId === null);

  return (
    <div className="mx-auto w-full max-w-[82rem] space-y-6">
      <div className="space-y-3">
        <Link
          href={rotaFila}
          className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-muted underline-offset-4 transition-colors duration-150 hover:text-ink hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Voltar à fila
        </Link>

        <div className="space-y-1">
          <p className="text-xs font-medium tabular-nums text-muted">{chamado.codigo}</p>
          <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl">
            {chamado.assunto}
          </h1>
          <p className="text-[0.8125rem] leading-relaxed text-muted">
            {chamado.razaoSocial} · {chamado.categoriaRotulo} · aberto em{' '}
            <span className="tabular-nums">{chamado.abertoEm}</span>
            {chamado.abertoPor ? ` por ${chamado.abertoPor}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Etiqueta tom={tomDoStatusTicket(chamado.status)}>{chamado.statusRotulo}</Etiqueta>
          {chamado.prioridade === null ? (
            <Etiqueta tom="informacao">Prioridade a classificar</Etiqueta>
          ) : (
            <Etiqueta tom={tomDaPrioridade(chamado.prioridade)}>
              Prioridade {chamado.prioridadeRotulo?.toLowerCase()}
            </Etiqueta>
          )}
          {chamado.sla.definido ? (
            <Etiqueta tom={tomDoSla(chamado.sla.situacao)}>
              {ROTULO_SITUACAO_SLA[chamado.sla.situacao]}
            </Etiqueta>
          ) : (
            <Etiqueta tom="neutro">SLA não definido</Etiqueta>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(18rem,1fr)]">
        <div className="space-y-4">
          <section className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-5">
            <h2 className="text-[0.9375rem] font-semibold tracking-[-0.01em] text-navy">
              O que o cliente relatou
            </h2>
            <p className="mt-2 whitespace-pre-wrap break-words text-[0.9375rem] leading-relaxed text-ink-soft">
              {chamado.descricao}
            </p>

            {anexosDaAbertura.length > 0 ? (
              <ul className="mt-3 space-y-1.5 border-t border-line pt-3">
                {anexosDaAbertura.map((anexo) => (
                  <li key={anexo.id}>
                    <a
                      href={`${rotaAnexo}&anexo=${encodeURIComponent(anexo.id)}`}
                      className="inline-flex items-center gap-2 rounded text-[0.8125rem] font-medium text-coral-text underline-offset-4 hover:underline"
                    >
                      <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="break-all">{anexo.nome}</span>
                      <span className="shrink-0 text-xs font-normal text-muted">
                        {anexo.tamanho}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          <section className="space-y-3">
            <h2 className="text-[0.9375rem] font-semibold tracking-[-0.01em] text-navy">
              Histórico
            </h2>
            {chamado.historico.length === 0 ? (
              <p className="rounded-lg border border-dashed border-line-strong bg-surface-sunken/40 px-4 py-6 text-center text-[0.8125rem] leading-relaxed text-muted">
                Ninguém escreveu neste chamado ainda. A primeira resposta ao cliente marca o prazo
                de primeira resposta do SLA.
              </p>
            ) : (
              <ul className="space-y-3">
                {chamado.historico.map((mensagem) => (
                  <Mensagem
                    key={mensagem.id}
                    mensagem={mensagem}
                    anexos={chamado.anexos}
                    rotaAnexo={rotaAnexo}
                  />
                ))}
              </ul>
            )}
          </section>

          <Escrita
            chamado={chamado}
            tokenCsrf={tokenCsrf}
            acao={acaoEscrever}
            formatosAceitos={formatosAceitos}
            tamanhoMaximo={tamanhoMaximo}
          />
        </div>

        <div className="space-y-4">
          <BlocoDeSla chamado={chamado} />
          <Atribuicao chamado={chamado} tokenCsrf={tokenCsrf} acao={acaoAtribuir} />
          <Classificacao
            chamado={chamado}
            tokenCsrf={tokenCsrf}
            acao={acaoClassificar}
            prioridades={prioridades}
          />
          <Cartao titulo="Empresa">
            <dl className="space-y-2 text-[0.8125rem]">
              <div>
                <dt className="font-medium text-ink-soft">Razão social</dt>
                <dd className="break-words text-muted">{chamado.razaoSocial}</dd>
              </div>
              <div>
                <dt className="font-medium text-ink-soft">CNPJ</dt>
                <dd className="tabular-nums text-muted">
                  {chamado.cnpjFormatado ?? 'não informado'}
                </dd>
              </div>
            </dl>
            <Link
              href={`/admin/clientes/${chamado.organizationId}`}
              className="mt-3 inline-flex text-[0.8125rem] font-medium text-coral-text underline-offset-4 hover:underline"
            >
              Abrir a ficha do cliente
            </Link>
          </Cartao>
        </div>
      </div>
    </div>
  );
}
