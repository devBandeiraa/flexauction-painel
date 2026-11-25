'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Caixa } from '@/components/ui/Caixa';
import { Campo } from '@/components/ui/Campo';
import { Radio } from '@/components/ui/Radio';
import { Selecao } from '@/components/ui/Selecao';
import { cn } from '@/lib/utils';
import { ESTADO_QUESTIONARIO_INICIAL, type EstadoQuestionario } from '@/lib/cadastro/estados';
import {
  CAMPOS_QUESTIONARIO,
  campoDaPergunta,
  SUFIXO_ERRO_TEXTO_TELA,
} from '@/lib/cadastro/campos-questionario';
import type { PerguntaNaTela, ValoresPergunta, VisaoQuestionario } from '@/lib/cadastro/visao-questionario';
import {
  OPCAO_NAO,
  OPCAO_NENHUMA,
  OPCAO_SIM,
  type Pergunta,
} from '@/lib/dominio/questionario';

export type AcaoQuestionario = (
  anterior: EstadoQuestionario,
  dados: FormData,
) => Promise<EstadoQuestionario>;

export type FormularioQuestionarioProps = {
  acao: AcaoQuestionario;
  tokenCsrf: string;
  visao: VisaoQuestionario;
  /** Rota desta tela, para montar o endereço de cada bloco. */
  rota: string;
};

/** Para onde o botão apertado leva. */
type Destino = 'anterior' | 'proximo';

const DESABILITADO = 'disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-muted';

/** Mensagem de erro de um grupo de campos (rádio, caixa, número com faixa). */
function MensagemErro({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-xs font-medium text-danger">
      <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

/** Rótulo da pergunta quando ela tem mais de um campo e precisa de `fieldset`. */
function Enunciado({ pergunta, idAjuda }: { pergunta: Pergunta; idAjuda: string }) {
  return (
    <>
      <legend className="flex flex-wrap items-baseline gap-x-2 text-[0.8125rem] font-medium text-ink-soft">
        {pergunta.rotulo}
        {pergunta.obrigatoria ? null : (
          <span className="text-xs font-normal text-muted">Opcional</span>
        )}
      </legend>
      <p id={idAjuda} className="mt-1 text-xs leading-relaxed text-muted">
        {pergunta.ajuda}
      </p>
    </>
  );
}

/** "Opcional" ao lado do rótulo, nas perguntas de campo único. */
function Opcional({ pergunta }: { pergunta: Pergunta }) {
  if (pergunta.obrigatoria) return null;
  return <span className="text-xs text-muted">Opcional</span>;
}

/**
 * "Não sei informar" (seção 4.5).
 *
 * Aparece em **todas** as perguntas, porque a especificação aceita estimativa
 * e não saber é resposta. Marcada, ela desabilita os campos da pergunta: o
 * banco e o serviço recusam a resposta que vem com as duas coisas, e um
 * formulário que deixa montar o estado inválido só para recusá-lo depois
 * transforma uma escolha em erro.
 */
function NaoSei({
  pergunta,
  marcado,
  aoMudar,
  bloqueado,
}: {
  pergunta: Pergunta;
  marcado: boolean;
  aoMudar: (marcado: boolean) => void;
  bloqueado: boolean;
}) {
  return (
    <Caixa
      id={campoDaPergunta('naoSei', pergunta.chave)}
      name={campoDaPergunta('naoSei', pergunta.chave)}
      value="1"
      checked={marcado}
      disabled={bloqueado}
      onChange={(evento) => aoMudar(evento.target.checked)}
    >
      Não sei informar
    </Caixa>
  );
}

/** Uma pergunta na tela: enunciado, campos do formato, "não sei" e erro. */
function PerguntaDoBloco({
  item,
  erros,
  aoMudar,
  bloqueado,
}: {
  item: PerguntaNaTela;
  erros: Record<string, string>;
  aoMudar: (parcial: Partial<ValoresPergunta>) => void;
  bloqueado: boolean;
}) {
  const { pergunta } = item;
  const valores = item.valores;
  const erro = erros[pergunta.chave];
  const erroTexto = erros[`${pergunta.chave}${SUFIXO_ERRO_TEXTO_TELA}`];
  const idErro = `${pergunta.chave}-erro`;
  const idAjuda = `${pergunta.chave}-ajuda`;
  const desligado = bloqueado || valores.naoSei;
  const opcoes = pergunta.opcoes ?? [];

  const campoNumero = (rotulo: string, aoDigitar: (valor: string) => void) => (
    <Campo
      id={campoDaPergunta('numero', pergunta.chave)}
      name={campoDaPergunta('numero', pergunta.chave)}
      rotulo={rotulo}
      inputMode="numeric"
      autoComplete="off"
      value={valores.numero}
      disabled={desligado}
      onChange={(evento) => aoDigitar(evento.target.value)}
      erro={erro ?? null}
      className={DESABILITADO}
      acessorio={<Opcional pergunta={pergunta} />}
      ajuda={pergunta.formato === 'NUMERO' ? pergunta.ajuda : undefined}
    />
  );

  const campoTexto = (obrigatorioAgora: boolean) => {
    const complemento = pergunta.texto;
    if (!complemento) return null;
    return (
      <AreaTexto
        id={campoDaPergunta('texto', pergunta.chave)}
        name={campoDaPergunta('texto', pergunta.chave)}
        rotulo={complemento.rotulo}
        limite={complemento.limite}
        value={valores.texto}
        disabled={desligado}
        onChange={(evento) => aoMudar({ texto: evento.target.value })}
        erro={erroTexto ?? (pergunta.formato === 'TEXTO' ? erro : undefined) ?? null}
        className={DESABILITADO}
        ajuda={
          obrigatorioAgora
            ? undefined
            : pergunta.formato === 'TEXTO'
              ? pergunta.ajuda
              : 'Se preferir, deixe em branco e conversamos sobre isso depois.'
        }
      />
    );
  };

  switch (pergunta.formato) {
    case 'NUMERO':
      return (
        <div className="space-y-3">
          {campoNumero(pergunta.rotulo, (valor) => aoMudar({ numero: valor }))}
          <NaoSei
            pergunta={pergunta}
            marcado={valores.naoSei}
            aoMudar={(marcado) => aoMudar({ naoSei: marcado })}
            bloqueado={bloqueado}
          />
        </div>
      );

    case 'NUMERO_OU_FAIXA':
      return (
        <fieldset aria-describedby={idAjuda}>
          <Enunciado pergunta={pergunta} idAjuda={idAjuda} />
          {/* Número e faixa se limpam um ao outro: o serviço recusa os dois
              juntos, e a pessoa que escolhe a faixa depois de digitar o número
              está trocando de resposta, não somando duas. */}
          {/* A faixa não cresce até a margem: um seletor de 700px para seis
              itens curtos desequilibra a dupla e faz o olho viajar do rótulo
              até a seta. */}
          <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,20rem)] sm:items-start sm:gap-4">
            <Campo
              id={campoDaPergunta('numero', pergunta.chave)}
              name={campoDaPergunta('numero', pergunta.chave)}
              rotulo={pergunta.unidade ? `Número em ${pergunta.unidade}` : 'Número exato'}
              inputMode="numeric"
              autoComplete="off"
              value={valores.numero}
              disabled={desligado}
              onChange={(evento) => aoMudar({ numero: evento.target.value, opcao: '' })}
              aria-invalid={erro ? true : undefined}
              aria-describedby={erro ? idErro : undefined}
              className={DESABILITADO}
            />
            <Selecao
              id={campoDaPergunta('opcao', pergunta.chave)}
              name={campoDaPergunta('opcao', pergunta.chave)}
              rotulo="Ou uma faixa"
              vazio="Escolha uma faixa"
              opcoes={opcoes.map((opcao) => ({ valor: opcao.chave, rotulo: opcao.rotulo }))}
              value={valores.opcao}
              disabled={desligado}
              onChange={(evento) => aoMudar({ opcao: evento.target.value, numero: '' })}
              className={cn(DESABILITADO, valores.opcao === '' && 'text-muted')}
            />
          </div>
          <div className="mt-3 space-y-3">
            {erro ? <MensagemErro id={idErro}>{erro}</MensagemErro> : null}
            <NaoSei
              pergunta={pergunta}
              marcado={valores.naoSei}
              aoMudar={(marcado) => aoMudar({ naoSei: marcado })}
              bloqueado={bloqueado}
            />
          </div>
        </fieldset>
      );

    case 'SELECAO':
      return (
        <div className="space-y-3">
          <Selecao
            id={campoDaPergunta('opcao', pergunta.chave)}
            name={campoDaPergunta('opcao', pergunta.chave)}
            rotulo={pergunta.rotulo}
            ajuda={pergunta.ajuda}
            vazio="Escolha uma opção"
            opcoes={opcoes.map((opcao) => ({ valor: opcao.chave, rotulo: opcao.rotulo }))}
            value={valores.opcao}
            disabled={desligado}
            onChange={(evento) => aoMudar({ opcao: evento.target.value })}
            erro={erro ?? null}
            className={cn(DESABILITADO, valores.opcao === '' && 'text-muted')}
          />
          <NaoSei
            pergunta={pergunta}
            marcado={valores.naoSei}
            aoMudar={(marcado) => aoMudar({ naoSei: marcado })}
            bloqueado={bloqueado}
          />
        </div>
      );

    case 'SELECAO_MULTIPLA': {
      const marcadas = new Set(valores.opcoes);
      const exigeTexto = pergunta.texto?.exigidoPor
        ? marcadas.has(pergunta.texto.exigidoPor)
        : false;

      return (
        <fieldset aria-describedby={idAjuda}>
          <Enunciado pergunta={pergunta} idAjuda={idAjuda} />
          {/* Grupo desligado por "não sei informar": a caixa vazia desabilitada é
              igual à caixa vazia comum, então quem avisa é o conjunto esmaecido. */}
          <div
            className={cn('mt-4 grid gap-2.5 sm:grid-cols-2 sm:gap-x-6', desligado && 'opacity-60')}
          >
            {opcoes.map((opcao, indice) => (
              <Caixa
                key={opcao.chave}
                id={`${campoDaPergunta('opcoes', pergunta.chave)}-${opcao.chave}`}
                name={campoDaPergunta('opcoes', pergunta.chave)}
                value={opcao.chave}
                checked={marcadas.has(opcao.chave)}
                disabled={desligado}
                {...(indice === 0 && erro
                  ? { 'aria-invalid': true, 'aria-describedby': idErro }
                  : {})}
                onChange={(evento) => {
                  const ligada = evento.target.checked;
                  // "Nenhuma integração" e as outras não convivem: marcar uma
                  // desmarca a outra, em vez de deixar o serviço recusar a
                  // combinação que a própria tela ofereceu.
                  const base = ligada
                    ? opcao.chave === OPCAO_NENHUMA
                      ? []
                      : valores.opcoes.filter((chave) => chave !== OPCAO_NENHUMA)
                    : valores.opcoes;
                  const proximas = ligada
                    ? [...base, opcao.chave]
                    : base.filter((chave) => chave !== opcao.chave);
                  // Com "nenhuma integração" marcada, o complemento em texto
                  // sai de cena: perguntar quais sistemas logo depois de a
                  // pessoa dizer que não há nenhum é desatenção.
                  aoMudar(
                    ligada && opcao.chave === OPCAO_NENHUMA
                      ? { opcoes: proximas, texto: '' }
                      : { opcoes: proximas },
                  );
                }}
              >
                {opcao.rotulo}
              </Caixa>
            ))}
          </div>
          <div className="mt-3 space-y-4">
            {erro ? <MensagemErro id={idErro}>{erro}</MensagemErro> : null}
            {marcadas.has(OPCAO_NENHUMA) ? null : campoTexto(exigeTexto)}
            <NaoSei
              pergunta={pergunta}
              marcado={valores.naoSei}
              aoMudar={(marcado) => aoMudar({ naoSei: marcado })}
              bloqueado={bloqueado}
            />
          </div>
        </fieldset>
      );
    }

    case 'SIM_NAO':
      return (
        <fieldset aria-describedby={idAjuda}>
          <Enunciado pergunta={pergunta} idAjuda={idAjuda} />
          <div className={cn('mt-4 flex flex-wrap gap-x-8 gap-y-2.5', desligado && 'opacity-60')}>
            {[
              { valor: OPCAO_SIM, rotulo: 'Sim' },
              { valor: OPCAO_NAO, rotulo: 'Não' },
            ].map((opcao, indice) => (
              <Radio
                key={opcao.valor}
                id={`${campoDaPergunta('simNao', pergunta.chave)}-${opcao.valor}`}
                name={campoDaPergunta('simNao', pergunta.chave)}
                value={opcao.valor}
                checked={valores.simNao === opcao.valor}
                disabled={desligado}
                {...(indice === 0 && erro
                  ? { 'aria-invalid': true, 'aria-describedby': idErro }
                  : {})}
                onChange={() => aoMudar({ simNao: opcao.valor })}
              >
                {opcao.rotulo}
              </Radio>
            ))}
          </div>
          <div className="mt-3 space-y-4">
            {erro ? <MensagemErro id={idErro}>{erro}</MensagemErro> : null}
            {/* O complemento aparece quando a resposta o pede: "sim, temos
                dados para migrar" sem dizer de onde não ajuda a dimensionar
                nada, e o campo em branco na resposta "não" seria só ruído. */}
            {valores.simNao === OPCAO_SIM ? campoTexto(true) : null}
            <NaoSei
              pergunta={pergunta}
              marcado={valores.naoSei}
              aoMudar={(marcado) => aoMudar({ naoSei: marcado })}
              bloqueado={bloqueado}
            />
          </div>
        </fieldset>
      );

    case 'TEXTO':
      return (
        <div className="space-y-3">
          {campoTexto(false)}
          <NaoSei
            pergunta={pergunta}
            marcado={valores.naoSei}
            aoMudar={(marcado) => aoMudar({ naoSei: marcado })}
            bloqueado={bloqueado}
          />
        </div>
      );
  }
}

/**
 * O questionário de dimensionamento, um bloco por vez (seção 4.5, tarefa 2.20).
 *
 * Por que os campos são controlados, ao contrário dos do passo da empresa: lá
 * cada campo é independente, e `defaultValue` é o que faz o texto digitado
 * sobreviver a uma recusa do servidor. Aqui as respostas conversam entre si —
 * "não sei informar" desliga os campos da pergunta, número e faixa se limpam
 * um ao outro, "nenhuma integração" desmarca as demais e "sim" revela a
 * descrição. Estado em React é o que torna esses acordos possíveis sem mexer
 * no DOM à mão.
 *
 * E por que a ação é chamada à mão, em vez de `action={...}` com
 * `useFormState`: quando a requisição da Server Action falha no transporte,
 * `useFormState` não recebe resposta nenhuma e a tela ficaria muda — foi o
 * defeito que a tela de documentos encontrou no navegador. Com `try/catch`, a
 * falha vira texto na tela. O envio monta o `FormData` a partir do estado, e
 * não do DOM: é o estado que conhece a resposta de cada pergunta.
 */
export function FormularioQuestionario({
  acao,
  tokenCsrf,
  visao,
  rota,
}: FormularioQuestionarioProps) {
  const roteador = useRouter();
  const formulario = React.useRef<HTMLFormElement>(null);
  const [estado, setEstado] = React.useState<EstadoQuestionario>(ESTADO_QUESTIONARIO_INICIAL);
  const [enviando, setEnviando] = React.useState<Destino | null>(null);

  const [respostas, setRespostas] = React.useState<Record<string, ValoresPergunta>>(() => {
    const inicial: Record<string, ValoresPergunta> = {};
    for (const item of visao.bloco.perguntas) inicial[item.pergunta.chave] = item.valores;
    return inicial;
  });

  const bloqueado = visao.cadastroEnviado || estado.bloqueado === true;
  const campos = estado.campos ?? {};

  React.useEffect(() => {
    if (!estado.tentativa) return;
    const invalido = formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (invalido) {
      invalido.focus();
      return;
    }
    if (estado.erro || estado.salvo) formulario.current?.scrollIntoView({ block: 'start' });
  }, [estado.tentativa, estado.erro, estado.salvo]);

  function mudar(chave: string, parcial: Partial<ValoresPergunta>) {
    setRespostas((anteriores) => {
      const atual = anteriores[chave];
      if (!atual) return anteriores;
      const proximo = { ...atual, ...parcial };
      return { ...anteriores, [chave]: proximo };
    });
  }

  function montarFormData(destino: Destino): FormData {
    const dados = new FormData();
    dados.set('_csrf', tokenCsrf);
    dados.set(CAMPOS_QUESTIONARIO.bloco, visao.bloco.chave);
    const alvo = destino === 'anterior' ? visao.anterior?.chave : visao.proximo?.chave;
    if (alvo) dados.set(CAMPOS_QUESTIONARIO.destino, alvo);

    for (const item of visao.bloco.perguntas) {
      const chave = item.pergunta.chave;
      const valores = respostas[chave];
      if (!valores) continue;
      if (valores.naoSei) {
        dados.set(campoDaPergunta('naoSei', chave), '1');
        continue;
      }
      if (valores.numero.trim() !== '') dados.set(campoDaPergunta('numero', chave), valores.numero);
      if (valores.opcao !== '') dados.set(campoDaPergunta('opcao', chave), valores.opcao);
      for (const opcao of valores.opcoes) {
        dados.append(campoDaPergunta('opcoes', chave), opcao);
      }
      if (valores.simNao !== '') dados.set(campoDaPergunta('simNao', chave), valores.simNao);
      if (valores.texto.trim() !== '') dados.set(campoDaPergunta('texto', chave), valores.texto);
    }
    return dados;
  }

  async function enviar(destino: Destino) {
    if (enviando) return;
    setEnviando(destino);
    try {
      const resposta = await acao(estado, montarFormData(destino));
      setEstado(resposta);
      if (resposta.salvo) {
        const alvo = resposta.destino;
        if (alvo) roteador.push(`${rota}?bloco=${encodeURIComponent(alvo)}`);
        roteador.refresh();
      }
    } catch {
      setEstado({
        erro:
          'Não foi possível salvar as respostas: a conexão falhou antes de chegar ao servidor. ' +
          'Confira a internet e tente de novo — o que você respondeu continua na tela.',
        tentativa: Date.now(),
      });
    } finally {
      setEnviando(null);
    }
  }

  if (bloqueado) {
    // Em leitura as 14 perguntas aparecem de uma vez, agrupadas por parte:
    // sem formulário não há botão para trocar de parte, e mostrar só uma
    // deixaria as outras doze fora de alcance. O aviso de que o cadastro foi
    // enviado é da página, que tem a situação e o protocolo; aqui só aparece
    // a recusa que surgiu no meio do preenchimento, que é notícia nova.
    return (
      <div className="space-y-8">
        {estado.bloqueado ? (
          <Aviso tom="alerta" titulo="Este cadastro acabou de ser enviado" urgente>
            {estado.erro}
          </Aviso>
        ) : null}

        {visao.blocos.map((bloco) => (
          <section key={bloco.chave}>
            <h2 className="font-display text-base font-semibold tracking-[-0.01em] text-navy">
              {bloco.rotulo}
            </h2>
            <dl className="mt-3 divide-y divide-line border-y border-line">
              {bloco.perguntas.map((item) => (
                <div key={item.pergunta.chave} className="py-3.5">
                  <dt className="text-[0.8125rem] font-medium text-ink-soft">
                    {item.pergunta.rotulo}
                  </dt>
                  <dd className="mt-0.5 text-[0.9375rem] leading-relaxed text-ink">
                    {item.resumo ?? <span className="text-muted">Sem resposta</span>}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    );
  }

  return (
    <form
      ref={formulario}
      onSubmit={(evento) => {
        evento.preventDefault();
        void enviar('proximo');
      }}
      className="space-y-7"
      noValidate
    >
      <input type="hidden" name="_csrf" value={tokenCsrf} />
      <input type="hidden" name={CAMPOS_QUESTIONARIO.bloco} value={visao.bloco.chave} />

      <header>
        <p className="text-xs font-medium uppercase tracking-[0.08em] text-muted">
          Parte {visao.bloco.indice} de {visao.totalBlocos}
        </p>
        <h2 className="mt-1.5 font-display text-lg font-semibold tracking-[-0.01em] text-navy">
          {visao.bloco.rotulo}
        </h2>
        <p className="mt-1.5 max-w-[52ch] text-sm leading-relaxed text-muted">
          {visao.bloco.apoio}
        </p>
      </header>

      {estado.erro ? (
        <Aviso key={`erro-${estado.tentativa}`} tom="erro" urgente>
          {estado.erro}
        </Aviso>
      ) : null}

      {Object.keys(campos).length > 0 ? (
        <Aviso key={`campos-${estado.tentativa}`} tom="erro" urgente>
          {Object.keys(campos).length === 1
            ? 'Uma resposta precisa de correção. Ela está marcada abaixo.'
            : `${Object.keys(campos).length} respostas precisam de correção. Elas estão marcadas abaixo.`}
        </Aviso>
      ) : null}

      {estado.salvo && !estado.destino ? (
        <Aviso key={`ok-${estado.tentativa}`} tom="sucesso" urgente>
          {estado.completo
            ? 'Respostas salvas, e o questionário está completo. Você pode rever qualquer resposta enquanto o cadastro não for enviado.'
            : estado.alteradas === 0
              ? 'Nada mudou desde a última vez que você salvou.'
              : 'Respostas salvas. Ainda faltam perguntas obrigatórias — elas estão listadas abaixo.'}
        </Aviso>
      ) : null}

      <div className="divide-y divide-line border-y border-line">
        {visao.bloco.perguntas.map((item) => (
          <div key={item.pergunta.chave} className="py-6 first:pt-5 last:pb-5">
            <PerguntaDoBloco
              item={{ ...item, valores: respostas[item.pergunta.chave] ?? item.valores }}
              erros={campos}
              aoMudar={(parcial) => mudar(item.pergunta.chave, parcial)}
              bloqueado={false}
            />
          </div>
        ))}
      </div>

      {/* O que ainda falta, em texto: é a resposta de "posso enviar o
          cadastro?", e ela não muda de lugar conforme o bloco.

          Os nomes das perguntas só aparecem na reta final (três ou menos).
          No começo, com onze em aberto, a lista virava um parágrafo que
          ninguém lê e que empurrava o botão para fora da tela do celular — o
          número já responde "quanto falta", e a trilha diz onde. */}
      <p className="text-[0.8125rem] leading-relaxed text-ink-soft">
        {visao.respondidas} de {visao.total} perguntas respondidas.{' '}
        {visao.faltando.length === 0
          ? 'Nenhuma pergunta obrigatória em aberto.'
          : visao.faltando.length <= 3
            ? `Falta responder: ${visao.faltando.map((pergunta) => pergunta.rotulo).join(', ')}.`
            : `Faltam ${visao.faltando.length} perguntas obrigatórias, distribuídas pelas quatro partes.`}
      </p>

      <div className="lg:flex lg:items-center lg:justify-between lg:gap-6">
        <p className="mb-3.5 max-w-[46ch] text-xs leading-relaxed text-muted lg:mb-0">
          Cada parte é salva quando você continua, e estimativa serve: nada aqui vira limite
          técnico sem conversa. Salvar não envia o cadastro para análise.
        </p>
        {/* Fundo opaco e barra fixa só no celular, como no passo da empresa. */}
        <div
          className={cn(
            'sticky bottom-0 -mx-5 border-t border-line bg-surface px-5 py-3.5',
            'shadow-[0_-4px_12px_-8px_rgba(16,24,40,0.25)] sm:-mx-8 sm:px-8',
            'lg:static lg:mx-0 lg:shrink-0 lg:border-t-0 lg:bg-transparent lg:p-0 lg:shadow-none',
          )}
        >
          <div className="flex flex-col gap-2.5 sm:flex-row-reverse sm:justify-start">
            <Botao
              type="submit"
              tamanho="lg"
              carregando={enviando === 'proximo'}
              rotuloCarregando="Salvando as respostas"
            >
              {visao.proximo ? (
                <>
                  Salvar e continuar
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </>
              ) : estado.salvo && !enviando ? (
                <>
                  <Check className="h-4 w-4" aria-hidden="true" />
                  Salvo
                </>
              ) : (
                'Salvar respostas'
              )}
            </Botao>
            {visao.anterior ? (
              <Botao
                type="button"
                variante="neutro"
                tamanho="lg"
                carregando={enviando === 'anterior'}
                rotuloCarregando="Salvando e voltando"
                onClick={() => void enviar('anterior')}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                {visao.anterior.rotulo}
              </Botao>
            ) : null}
          </div>
        </div>
      </div>
    </form>
  );
}
