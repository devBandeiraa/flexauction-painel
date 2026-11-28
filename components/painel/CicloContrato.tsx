'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { CircleDot, FileCheck2, FileSignature, Send } from 'lucide-react';
import { Botao } from '@/components/ui/Botao';
import { Aviso } from '@/components/ui/Aviso';
import { Campo } from '@/components/ui/Campo';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Selecao } from '@/components/ui/Selecao';
import { Caixa } from '@/components/ui/Caixa';
import { dataHoraBR } from '@/lib/dominio/formato';
import {
  LIMITE_DECLARACAO_ACEITE,
  ROTULO_STATUS_CONTRATO,
  eStatusContrato,
} from '@/lib/dominio/contrato';
import {
  CAMPO_ACEITE,
  CAMPO_ADITIVO,
  CAMPO_RETIRADA,
  CAMPO_CONTRATO,
  CAMPO_CONVERSAO,
  ESTADO_CONTRATO_INICIAL,
  type EstadoContrato,
  LIMITE_RESUMO_ALTERACAO,
} from '@/lib/contratos/estados-contrato';
import type { VisaoContrato } from '@/lib/contratos/visao-contrato';

export type AcaoContrato = (
  anterior: EstadoContrato,
  dados: FormData,
) => Promise<EstadoContrato>;

/**
 * As ações do contrato (tarefa 3.14c): apresentar o instrumento e registrar o
 * aceite recebido fora da plataforma.
 *
 * ---------------------------------------------------------------------------
 * Um painel por estado, e só as ações que o estado permite
 * ---------------------------------------------------------------------------
 * Versão em redação há um caminho (apresentar); versão apresentada esperando
 * aceite há um (registrar o aceite recebido fora da tela); contrato ativo sem
 * nada pendente há um (abrir aditivo ou renovação, tarefa 4.11); expirado e
 * rescindido não há nenhum, e o painel diz por quê.
 *
 * Os dois primeiros ramos leem a **versão**, não o status do contrato: um
 * contrato ativo pode estar com um aditivo em redação ou com um aditivo
 * apresentado à espera do aceite, e nos dois casos o contrato segue vigorando.
 * Botão desabilitado é convite seguido de recusa — a exceção é "Apresentar" com
 * pendência, que fica visível e inerte porque o que falta está listado no painel
 * logo acima e a pessoa precisa ligar uma coisa à outra. Mesma regra do ciclo da
 * proposta.
 *
 * ---------------------------------------------------------------------------
 * Nenhum modal
 * ---------------------------------------------------------------------------
 * O registro do aceite pede três informações e abre **no lugar**, embaixo do
 * botão, com o foco levado até ele e `Esc` fechando sem gravar. O que a pessoa
 * precisa olhar enquanto preenche — as condições herdadas, os valores, a
 * evidência do envio — está nesta mesma tela, e um modal cobriria justamente
 * isso (D-216).
 *
 * ---------------------------------------------------------------------------
 * O que o painel afirma, e o que ele nunca afirma
 * ---------------------------------------------------------------------------
 * "Apresentado" significa registrado como apresentado, com autor, data e
 * impressão digital; a entrega do arquivo por e-mail depende de fornecedor que
 * ainda não existe, e o painel não promete ter mandado nada. "Ativo" significa
 * contrato vigente — **não** que o sistema de leilões esteja liberado, que
 * depende também de implantação e permissão individual (seção 2).
 */
export function CicloContrato({
  visao,
  tokenCsrf,
  podeEditar,
  aceitantes,
  avisoFormalizacao,
  acoes,
}: {
  visao: VisaoContrato;
  tokenCsrf: string;
  /** `contrato.editar` **e** as leituras de proposta e preço. */
  podeEditar: boolean;
  /**
   * O que a formalização em uso é, nas palavras do nível configurado (tarefa
   * 4.12). Vem do servidor, e não de constante aqui, porque é configuração:
   * quem apresenta o contrato precisa saber o que o aceite prova antes de
   * chamá-lo de assinatura ao telefone com o cliente.
   */
  avisoFormalizacao: string;
  aceitantes: readonly { id: string; nome: string; email: string }[];
  acoes: {
    enviar: AcaoContrato;
    aceitar: AcaoContrato;
    abrirVersao: AcaoContrato;
    retirarVersao: AcaoContrato;
  };
}) {
  const { contrato, versao } = visao;
  // Os ramos leem a **versão**, não só o status do contrato: desde a tarefa
  // 4.11 um contrato ativo pode ter versão em redação (aditivo aberto) ou
  // versão apresentada esperando aceite novo, e nos dois casos há um ato a
  // oferecer. Status sozinho oferecia "não há nada a fazer" com um aditivo
  // pendente na tela.
  const versaoEmRedacao = Boolean(versao && !versao.congelada_em);
  const esperaAceite = visao.aceitePendente !== null;

  return (
    <Painel titulo="Formalização">
      <div className="space-y-3 px-4 py-3.5">
        <InstrumentoApresentado visao={visao} />

        {!podeEditar ? (
          <p className="text-[0.8125rem] leading-relaxed text-muted">
            O seu perfil vê a formalização e não a movimenta. Para apresentar o contrato ou
            registrar o aceite da empresa, peça a um administrador master a permissão de editar
            contratos.
          </p>
        ) : versaoEmRedacao ? (
          <Envio visao={visao} tokenCsrf={tokenCsrf} acao={acoes.enviar} />
        ) : esperaAceite ? (
          <div className="space-y-2.5">
            <Aceite
              visao={visao}
              tokenCsrf={tokenCsrf}
              acao={acoes.aceitar}
              aceitantes={aceitantes}
            />
            {/* A saída do contrato travado: só na versão que veio depois da
                original, e só enquanto ela espera resposta (tarefa 4.11). */}
            {versao && versao.numero > 1 ? (
              <Retirada visao={visao} tokenCsrf={tokenCsrf} acao={acoes.retirarVersao} />
            ) : null}
          </div>
        ) : contrato.status === 'ATIVO' ? (
          <NovaVersao visao={visao} tokenCsrf={tokenCsrf} acao={acoes.abrirVersao} />
        ) : (
          <p className="text-[0.8125rem] leading-relaxed text-muted">
            {contrato.status === 'ENVIADO'
              ? 'Esta versão foi apresentada sem exigência de aceite, então não há aceite a registrar.'
              : 'Este contrato chegou ao fim do seu ciclo. O que ele diz, e a evidência do aceite, ficam como registro.'}
          </p>
        )}

        {/* O que o aceite prova, e o que ele não prova. Fica ao pé do bloco,
            em voz baixa e sempre visível: não depende de haver ato a fazer,
            porque a frase vale também para quem só está lendo a evidência. */}
        <p className="border-t border-line pt-3 text-xs leading-relaxed text-muted">
          {avisoFormalizacao}
        </p>
      </div>
    </Painel>
  );
}

// ---------------------------------------------------------------------------
// O instrumento apresentado
// ---------------------------------------------------------------------------

/**
 * Quem apresentou, quando, e com qual impressão digital.
 *
 * É a parte que não depende de permissão de edição, e é ela que torna a ação
 * seguinte uma decisão informada em vez de um botão no escuro.
 */
function InstrumentoApresentado({ visao }: { visao: VisaoContrato }) {
  const v = visao.versao;
  if (!v) return null;
  const linhas: { icone: React.ReactNode; texto: React.ReactNode }[] = [];

  if (!v.enviada_em) {
    linhas.push({
      icone: <CircleDot className="h-4 w-4 text-muted" aria-hidden="true" />,
      // "O contrato não vigora" só vale para o instrumento original: a versão
      // em redação de um contrato ativo é um aditivo em negociação, e ali o
      // contrato vigora — pelas condições da versão anterior (4.11).
      texto:
        visao.contrato.status === 'ATIVO' ? (
          <>
            Versão {v.numero} em redação. A empresa não a vê ainda, e o contrato segue em vigor
            pelas condições da versão anterior.
          </>
        ) : (
          <>
            Versão {v.numero} em redação. Nada foi apresentado à empresa e o contrato não vigora.
          </>
        ),
    });
  } else {
    // **A espera só é afirmada enquanto ela existe.** Com o aceite registrado,
    // dizer "aguardando o aceite da empresa" ao lado da evidência do aceite é
    // a tela contando duas histórias — defeito visto na captura do contrato
    // ativo, antes de entregar.
    //
    // A fonte é `aceitePendente`, que lê a versão — e não o status do contrato:
    // no aditivo o contrato segue `ATIVO` e quem espera é a versão (4.11).
    const aindaEspera = visao.aceitePendente !== null;
    linhas.push({
      icone: <Send className="h-4 w-4 text-info" aria-hidden="true" />,
      texto: (
        <>
          {v.tipo === 'ORIGINAL' ? 'Instrumento apresentado' : 'Versão apresentada'} por{' '}
          {v.enviada_por_nome ?? 'alguém da equipe'} em{' '}
          <span className="tabular-nums">{dataHoraBR(v.enviada_em)}</span>
          {aindaEspera
            ? ', aguardando o aceite da empresa'
            : v.exige_aceite === 1
              ? ''
              : ', sem exigência de aceite'}
          .
        </>
      ),
    });
  }

  if (v.documento_gerado_em && v.documento_sha256) {
    linhas.push({
      icone: <FileCheck2 className="h-4 w-4 text-muted" aria-hidden="true" />,
      texto: (
        <>
          Documento guardado em{' '}
          <span className="tabular-nums">{dataHoraBR(v.documento_gerado_em)}</span>, com impressão
          digital{' '}
          <span className="font-mono text-xs" title={v.documento_sha256}>
            {v.documento_sha256.slice(0, 12)}
          </span>
          .
        </>
      ),
    });
  }

  return (
    <ul className="space-y-2">
      {linhas.map((linha, indice) => (
        <li
          key={indice}
          className="flex items-start gap-2 text-[0.8125rem] leading-relaxed text-ink-soft"
        >
          <span className="mt-0.5 shrink-0">{linha.icone}</span>
          <span className="min-w-0">{linha.texto}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Moldura do painel, igual à dos painéis de leitura ao lado.
 *
 * Repetida aqui, e não importada de `FichaContrato.tsx`, porque lá ela é
 * interna a um arquivo de componentes de servidor — e a coluna precisa que os
 * painéis tenham a mesma cabeça, senão o único que escreve parece de outra
 * tela. Mesma repetição, pelo mesmo motivo, de `CicloProposta.tsx`.
 */
function Painel({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <h2 className="border-b border-line bg-surface-sunken/60 px-4 py-2.5 text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">
        {titulo}
      </h2>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Costura comum das mutações
// ---------------------------------------------------------------------------

/**
 * O que os envios desta família têm em comum: CSRF, o id do alvo, o estado da
 * resposta, o foco no campo recusado e a releitura do servidor.
 *
 * Irmão de `useEnvio`, da tela da proposta, e separado dele por um motivo
 * concreto: lá o campo do alvo é `propostaId` e aqui é `contratoId` ou
 * `propostaId`, dependendo da ação. O nome do campo entra como argumento em vez
 * de ficar fixo.
 */
function useEnvioContrato(
  acao: AcaoContrato,
  tokenCsrf: string,
  campoAlvo: string,
  alvoId: string,
) {
  const [estado, setEstado] = React.useState<EstadoContrato>(ESTADO_CONTRATO_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const formulario = React.useRef<HTMLFormElement>(null);
  const roteador = useRouter();

  const enviar = React.useCallback(
    async (dados: FormData): Promise<EstadoContrato> => {
      dados.set('_csrf', tokenCsrf);
      dados.set(campoAlvo, alvoId);
      setEnviando(true);
      try {
        const resposta = (await acao(estado, dados)) ?? { salvo: true, tentativa: Date.now() };
        setEstado(resposta);
        setEnviando(false);

        // Recusou um campo: leva o foco até ele. Sem isto o foco fica no botão,
        // e o campo recusado pode estar acima da área visível — em 320 px a
        // escolha de quem aceitou fica longe do botão de confirmar.
        const recusado = resposta.campos ? Object.keys(resposta.campos)[0] : null;
        if (recusado) {
          const campo = formulario.current?.querySelector<HTMLElement>(`[name="${recusado}"]`);
          campo?.focus();
          campo?.scrollIntoView({ block: 'center' });
        }

        // Relê também na recusa, e não só na gravação: recusa aqui costuma ser
        // tela velha — outra pessoa apresentou o contrato em outra aba. A
        // releitura traz o estado de agora; o aviso de erro fica.
        roteador.refresh();
        return resposta;
      } catch {
        const falha: EstadoContrato = {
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
    [acao, alvoId, campoAlvo, estado, roteador, tokenCsrf],
  );

  return { estado, enviando, formulario, enviar };
}

/** Os avisos de resultado, iguais em todos os formulários desta família. */
function Resultado({
  estado,
  gravado,
  acao,
}: {
  estado: EstadoContrato;
  gravado: string;
  /** Link opcional depois do êxito — ou depois da recusa que achou o alvo. */
  acao?: { href: string; rotulo: string };
}) {
  if (estado.erro) {
    return (
      <div className="space-y-2" key={estado.tentativa}>
        <Aviso tom="erro" urgente>
          {estado.erro}
        </Aviso>
        {acao ? <Atalho href={acao.href} rotulo={acao.rotulo} /> : null}
      </div>
    );
  }
  if (estado.salvo) {
    return (
      <div className="space-y-2" key={estado.tentativa}>
        <Aviso tom="sucesso">
          {gravado}
          {estado.observacao ? ` ${estado.observacao}` : ''}
        </Aviso>
        {acao ? <Atalho href={acao.href} rotulo={acao.rotulo} /> : null}
      </div>
    );
  }
  return null;
}

/** O caminho até o contrato, depois de convertido — ou depois da corrida perdida. */
function Atalho({ href, rotulo }: { href: string; rotulo: string }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-navy underline underline-offset-4 transition-colors hover:text-ink"
    >
      <FileSignature className="h-3.5 w-3.5" aria-hidden="true" />
      {rotulo}
    </Link>
  );
}

/** Um formulário de uma ação só: CSRF e id do alvo entram no envio. */
function FormaDeAcao({
  aoEnviar,
  enviando,
  formulario,
  children,
}: {
  aoEnviar: (dados: FormData) => void;
  enviando: boolean;
  formulario: React.RefObject<HTMLFormElement>;
  children: React.ReactNode;
}) {
  return (
    <form
      ref={formulario}
      onSubmit={(evento) => {
        evento.preventDefault();
        if (enviando) return;
        aoEnviar(new FormData(evento.currentTarget));
      }}
      noValidate
      className="space-y-2.5"
    >
      {children}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Apresentar o instrumento
// ---------------------------------------------------------------------------

/**
 * Congelar a versão, guardar o documento e apresentar o contrato.
 *
 * Com pendência o botão fica inerte e a frase manda ler o painel acima, que é
 * onde está a lista. A frase não repete a lista: dois lugares com as mesmas
 * pendências e uma delas desatualizada é pior que um lugar só.
 */
function Envio({
  visao,
  tokenCsrf,
  acao,
}: {
  visao: VisaoContrato;
  tokenCsrf: string;
  acao: AcaoContrato;
}) {
  const { estado, enviando, formulario, enviar } = useEnvioContrato(
    acao,
    tokenCsrf,
    CAMPO_CONTRATO.contrato,
    visao.contrato.id,
  );
  const impedido = visao.pendencias.length > 0;

  return (
    <div className="space-y-2.5">
      <FormaDeAcao
        aoEnviar={(dados) => void enviar(dados)}
        enviando={enviando}
        formulario={formulario}
      >
        <Botao
          type="submit"
          carregando={enviando}
          rotuloCarregando="Apresentando o contrato"
          disabled={impedido}
          largura="cheia"
        >
          Apresentar à empresa
        </Botao>
      </FormaDeAcao>
      <p className="text-xs leading-relaxed text-muted">
        {impedido
          ? 'Antes de apresentar, resolva o que o painel “Antes de apresentar” lista: congelar é definitivo.'
          : 'Congelar é definitivo: a versão passa a ser o instrumento apresentado, com autor, data e impressão digital do documento. Apresentar não faz o contrato vigorar — isso é o aceite.'}
      </p>
      <Resultado estado={estado} gravado="Contrato apresentado." />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Registrar o aceite recebido fora da plataforma
// ---------------------------------------------------------------------------

/**
 * O aceite transcrito pelo Painel (seção 5.4).
 *
 * Abre em dois passos: um botão, e o formulário no lugar. Não é cerimônia —
 * este ato leva o contrato a `ATIVO`, que é o estado que a cobrança da fase 5
 * vai ler, e ele não se reescreve. O primeiro passo existe para que ninguém
 * ative um contrato com um clique de passagem.
 *
 * **Sem aceitante possível, não há formulário.** Quando a empresa não tem
 * ninguém com o poder de aceitar — o representante legal —, a tela diz isso em
 * vez de oferecer uma lista vazia: o que falta é um convite de usuário na
 * empresa, não um campo em branco.
 */
function Aceite({
  visao,
  tokenCsrf,
  acao,
  aceitantes,
}: {
  visao: VisaoContrato;
  tokenCsrf: string;
  acao: AcaoContrato;
  aceitantes: readonly { id: string; nome: string; email: string }[];
}) {
  const { estado, enviando, formulario, enviar } = useEnvioContrato(
    acao,
    tokenCsrf,
    CAMPO_CONTRATO.contrato,
    visao.contrato.id,
  );
  const [aberto, setAberto] = React.useState(false);

  // O foco vai para a escolha de quem aceitou assim que o passo abre: sem isto
  // a pessoa clica no botão, o formulário aparece abaixo dele e o foco continua
  // no botão — em 320 px o primeiro campo pode nascer fora da área visível. A
  // busca é pelo nome do campo porque `Selecao` é componente de função sem
  // repasse de referência, mesmo caminho do ciclo da proposta.
  React.useEffect(() => {
    if (!aberto) return;
    formulario.current?.querySelector<HTMLSelectElement>(`[name="${CAMPO_ACEITE.aceitante}"]`)?.focus();
  }, [aberto, formulario]);

  if (aceitantes.length === 0) {
    return (
      <p className="text-[0.8125rem] leading-relaxed text-muted">
        Esta empresa não tem ninguém com o poder de aceitar contrato: ele é do representante legal.
        Convide essa pessoa na Central do Cliente antes de registrar o aceite — a evidência precisa
        dizer quem, da empresa, confirmou.
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      <FormaDeAcao
        aoEnviar={(dados) => {
          void enviar(dados).then((resposta) => {
            if (resposta.salvo) setAberto(false);
          });
        }}
        enviando={enviando}
        formulario={formulario}
      >
        {aberto ? (
          <fieldset
            className="animate-fade-up space-y-2.5"
            disabled={enviando}
            // `Esc` fecha o passo sem gravar. Ele abriu por um clique, e sair
            // dele precisa ser tão barato quanto entrar.
            onKeyDown={(evento) => {
              if (evento.key === 'Escape') setAberto(false);
            }}
          >
            <legend className="sr-only">Aceite recebido da empresa</legend>
            <Selecao
              id="contrato-aceitante"
              name={CAMPO_ACEITE.aceitante}
              rotulo="Quem aceitou pela empresa"
              // `defaultValue` vazio, e não por acaso: a opção de `vazio` é
              // desabilitada, e sem isto o navegador escolhe sozinho a
              // primeira pessoa da lista — a evidência do aceite nomearia
              // alguém que ninguém escolheu. Defeito visto na captura.
              defaultValue=""
              vazio="Escolha quem confirmou"
              opcoes={aceitantes.map((p) => ({ valor: p.id, rotulo: `${p.nome} · ${p.email}` }))}
              ajuda="Só o representante legal da empresa pode aceitar contrato."
              erro={estado.campos?.[CAMPO_ACEITE.aceitante] ?? null}
            />
            <Campo
              id="contrato-vigencia-inicio"
              name={CAMPO_ACEITE.vigenciaInicio}
              type="date"
              rotulo="Início da vigência"
              ajuda="Em branco, vale de hoje. Preencha quando o aceite aconteceu antes — contrato assinado em papel, por exemplo."
              erro={estado.campos?.[CAMPO_ACEITE.vigenciaInicio] ?? null}
            />
            <AreaTexto
              id="contrato-declaracao"
              name={CAMPO_ACEITE.declaracao}
              rotulo="Como o aceite foi recebido"
              rows={3}
              limite={LIMITE_DECLARACAO_ACEITE}
              ajuda="Fica na evidência, para quem ler isto meses depois. Em branco, vale a frase padrão da transcrição pela equipe."
              erro={estado.campos?.[CAMPO_ACEITE.declaracao] ?? null}
            />
            <div className="flex flex-wrap gap-2">
              <Botao type="submit" carregando={enviando} rotuloCarregando="Registrando o aceite">
                Registrar o aceite
              </Botao>
              <Botao type="button" variante="fantasma" onClick={() => setAberto(false)}>
                Cancelar
              </Botao>
            </div>
          </fieldset>
        ) : (
          <Botao type="button" largura="cheia" onClick={() => setAberto(true)}>
            Registrar aceite da empresa
          </Botao>
        )}
      </FormaDeAcao>

      <p className="text-xs leading-relaxed text-muted">
        Este registro transcreve um aceite recebido fora da plataforma, e fica marcado como tal, com
        o seu nome. O aceite dado pela pessoa na própria conta é o caminho da Central do Cliente.
        Contrato ativo não libera o sistema de leilões.
      </p>
      <Resultado estado={estado} gravado="Aceite registrado e contrato ativo." />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Abrir aditivo ou renovação (tarefa 4.11)
// ---------------------------------------------------------------------------

/**
 * A versão seguinte de um contrato em vigor (seção 5.4: "permitir aditivos e
 * novas versões").
 *
 * Abre em dois passos, como o aceite: um botão, e o formulário no lugar. O que
 * a tela pede é só o que **não** está na proposta aceita — que tipo de versão é,
 * o que ela muda, e se a empresa precisa aceitar de novo. As condições vêm
 * herdadas, e por isso não há campo de condição aqui (seção 6.4).
 *
 * **Sem proposta aceita disponível, não há formulário.** O painel diz o caminho
 * — montar a proposta da alteração e registrar a resposta da empresa — em vez de
 * oferecer um seletor vazio que o servidor recusaria.
 */
/**
 * Retirar a versão apresentada que a empresa não respondeu (tarefa 4.11).
 *
 * Existe porque, sem ela, o aditivo apresentado e nunca aceito travava o
 * contrato vigente: nenhuma versão nova se abria e a etapa contratual não
 * liberava. Fica escondida atrás de um clique e abaixo do formulário de
 * aceite, porque o caminho esperado é a empresa responder — retirar é a saída
 * de quando a negociação morreu.
 */
function Retirada({
  visao,
  tokenCsrf,
  acao,
}: {
  visao: VisaoContrato;
  tokenCsrf: string;
  acao: AcaoContrato;
}) {
  const { estado, enviando, formulario, enviar } = useEnvioContrato(
    acao,
    tokenCsrf,
    CAMPO_RETIRADA.contrato,
    visao.contrato.id,
  );
  const [aberto, setAberto] = React.useState(false);

  React.useEffect(() => {
    if (!aberto) return;
    formulario.current
      ?.querySelector<HTMLTextAreaElement>(`[name="${CAMPO_RETIRADA.motivo}"]`)
      ?.focus();
  }, [aberto, formulario]);

  return (
    <FormaDeAcao
      aoEnviar={(dados) => {
        void enviar(dados).then((resposta) => {
          if (resposta.salvo) setAberto(false);
        });
      }}
      enviando={enviando}
      formulario={formulario}
    >
      {aberto ? (
        <fieldset
          className="animate-fade-up space-y-2.5"
          disabled={enviando}
          onKeyDown={(evento) => {
            if (evento.key === 'Escape') setAberto(false);
          }}
        >
          <legend className="sr-only">Retirar a versão apresentada</legend>
          <AreaTexto
            id="contrato-retirada-motivo"
            name={CAMPO_RETIRADA.motivo}
            rotulo="Por que esta versão está sendo retirada"
            rows={3}
            limite={LIMITE_RESUMO_ALTERACAO}
            ajuda="Fica no histórico do contrato. Retirar não apaga: a versão e o documento apresentado continuam lá."
            erro={estado.campos?.[CAMPO_RETIRADA.motivo] ?? null}
          />
          <p className="text-[0.8125rem] leading-relaxed text-muted">
            O contrato continua em vigor pelas condições da versão anterior, que volta a ser a
            atual. Depois disso, um aditivo novo pode ser aberto.
          </p>
          <div className="flex flex-wrap gap-2">
            <Botao
              type="submit"
              variante="neutro"
              carregando={enviando}
              rotuloCarregando="Retirando a versão"
            >
              Retirar a versão
            </Botao>
            <Botao type="button" variante="fantasma" onClick={() => setAberto(false)}>
              Cancelar
            </Botao>
          </div>
        </fieldset>
      ) : (
        <Botao type="button" variante="fantasma" largura="cheia" onClick={() => setAberto(true)}>
          A empresa não respondeu? Retirar esta versão
        </Botao>
      )}
    </FormaDeAcao>
  );
}

function NovaVersao({
  visao,
  tokenCsrf,
  acao,
}: {
  visao: VisaoContrato;
  tokenCsrf: string;
  acao: AcaoContrato;
}) {
  const { estado, enviando, formulario, enviar } = useEnvioContrato(
    acao,
    tokenCsrf,
    CAMPO_ADITIVO.contrato,
    visao.contrato.id,
  );
  const [aberto, setAberto] = React.useState(false);
  const origens = visao.propostasParaAditivo;

  React.useEffect(() => {
    if (!aberto) return;
    formulario.current
      ?.querySelector<HTMLSelectElement>(`[name="${CAMPO_ADITIVO.tipo}"]`)
      ?.focus();
  }, [aberto, formulario]);

  if (origens.length === 0) {
    return (
      <p className="text-[0.8125rem] leading-relaxed text-muted">
        O contrato está ativo, com a evidência do aceite ao lado. Para alterar condição ou
        prorrogar, monte a proposta da alteração, apresente-a e registre a resposta da empresa: o
        aditivo nasce de proposta aceita, e é assim que o preço continua morando num lugar só.
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      <FormaDeAcao
        aoEnviar={(dados) => {
          void enviar(dados).then((resposta) => {
            if (resposta.salvo) setAberto(false);
          });
        }}
        enviando={enviando}
        formulario={formulario}
      >
        {aberto ? (
          <fieldset
            className="animate-fade-up space-y-2.5"
            disabled={enviando}
            onKeyDown={(evento) => {
              if (evento.key === 'Escape') setAberto(false);
            }}
          >
            <legend className="sr-only">Versão nova do contrato</legend>
            <Selecao
              id="contrato-tipo-versao"
              name={CAMPO_ADITIVO.tipo}
              rotulo="O que esta versão é"
              defaultValue=""
              vazio="Escolha o tipo"
              opcoes={[
                { valor: 'ADITIVO', rotulo: 'Aditivo — muda condição ou escopo' },
                { valor: 'RENOVACAO', rotulo: 'Renovação — prorroga o contrato' },
              ]}
              ajuda="A renovação prorroga a vigência pelo prazo da proposta, a partir do dia seguinte ao fim atual."
              erro={estado.campos?.[CAMPO_ADITIVO.tipo] ?? null}
            />
            <Selecao
              id="contrato-proposta-origem"
              name={CAMPO_ADITIVO.proposta}
              rotulo="Proposta aceita que negociou a alteração"
              defaultValue=""
              vazio="Escolha a proposta"
              opcoes={origens.map((p) => ({
                valor: p.id,
                rotulo: `${p.codigo} · ${p.titulo} (versão ${p.versaoNumero})`,
              }))}
              ajuda="As condições da versão nova são herdadas dela, coluna por coluna. Nada é redigitado aqui."
              erro={estado.campos?.[CAMPO_ADITIVO.proposta] ?? null}
            />
            <AreaTexto
              id="contrato-alteracao-resumo"
              name={CAMPO_ADITIVO.resumo}
              rotulo="O que esta versão muda"
              rows={3}
              limite={LIMITE_RESUMO_ALTERACAO}
              ajuda="Fica gravado na versão e aparece para a empresa. É o que responde “o que o aditivo 2 aditou?” sem comparar duas versões."
              erro={estado.campos?.[CAMPO_ADITIVO.resumo] ?? null}
            />
            <input type="hidden" name={CAMPO_ADITIVO.exigeAceiteEnviado} value="1" />
            <Caixa id="contrato-exige-aceite" name={CAMPO_ADITIVO.exigeAceite} value="1" defaultChecked>
              Exigir aceite novo da empresa. Desmarque só quando a versão não muda obrigação —
              correção de redação, por exemplo.
            </Caixa>
            <div className="flex flex-wrap gap-2">
              <Botao type="submit" carregando={enviando} rotuloCarregando="Abrindo a versão">
                Abrir a versão
              </Botao>
              <Botao type="button" variante="fantasma" onClick={() => setAberto(false)}>
                Cancelar
              </Botao>
            </div>
          </fieldset>
        ) : (
          <Botao type="button" largura="cheia" onClick={() => setAberto(true)}>
            Abrir aditivo ou renovação
          </Botao>
        )}
      </FormaDeAcao>

      <p className="text-xs leading-relaxed text-muted">
        Abrir não apresenta: a versão nasce em redação, e a empresa só a vê quando você clicar em
        “Apresentar à empresa”. Até o aceite da versão nova, o que vale é a anterior — e o contrato
        segue em vigor o tempo todo.
      </p>
      <Resultado estado={estado} gravado="Versão aberta." />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Converter a proposta aceita em contrato — painel da tela da proposta
// ---------------------------------------------------------------------------

/**
 * O painel "Contrato" da coluna de ações da tela da proposta (tarefa 3.14c).
 *
 * Três estados, e um só aparece de cada vez:
 *
 *  - a proposta **não** foi aceita: o painel diz que o contrato sai do aceite,
 *    em vez de oferecer um botão que o servidor recusaria;
 *  - já existe contrato: o painel leva até ele, com o número e o estado. Nunca
 *    oferece converter de novo — dois instrumentos da mesma proposta é o que
 *    ninguém saberia desempatar;
 *  - aceita e sem contrato: o botão de converter, com a frase do que vai
 *    acontecer e do que **não** vai.
 *
 * O campo de responsável é o único de entrada, e é opcional: em branco, o
 * contrato herda quem conduz a proposta. Nenhuma condição comercial tem campo
 * aqui, e é a tela afirmando o que a regra faz — sem redigitação (seção 6.4).
 */
export function ConversaoEmContrato({
  propostaId,
  propostaAceita,
  contrato,
  responsaveis,
  tokenCsrf,
  podeConverter,
  acao,
}: {
  propostaId: string;
  propostaAceita: boolean;
  /** O contrato que já nasceu desta proposta, se houver. */
  contrato: { id: string; codigo: string; status: string; total: number } | null;
  responsaveis: readonly { id: string; nome: string }[];
  tokenCsrf: string;
  /** `contrato.editar` e as leituras que a conversão exige. */
  podeConverter: boolean;
  acao: AcaoContrato;
}) {
  const { estado, enviando, formulario, enviar } = useEnvioContrato(
    acao,
    tokenCsrf,
    CAMPO_CONVERSAO.proposta,
    propostaId,
  );

  return (
    <Painel titulo="Contrato">
      <div className="space-y-2.5 px-4 py-3.5">
        {contrato ? (
          <>
            <p className="text-[0.8125rem] leading-relaxed text-ink-soft">
              Esta proposta já virou o contrato{' '}
              <span className="font-mono text-xs tabular-nums">{contrato.codigo}</span>, que está em{' '}
              <span className="font-medium">
                {eStatusContrato(contrato.status)
                  ? ROTULO_STATUS_CONTRATO[contrato.status].toLowerCase()
                  : contrato.status}
              </span>
              .
            </p>
            <Atalho href={`/admin/contratos/${contrato.id}`} rotulo="Abrir o contrato" />
            {contrato.total > 1 ? (
              <Aviso tom="alerta" titulo="Mais de um contrato nesta proposta">
                Existem {contrato.total} contratos apontando para esta proposta, e deveria haver no
                máximo um. O link acima é o mais recente — avise quem cuida da base antes de seguir.
              </Aviso>
            ) : null}
          </>
        ) : !propostaAceita ? (
          <p className="text-[0.8125rem] leading-relaxed text-muted">
            O contrato nasce do aceite: ele herda as condições da versão que a empresa aceitar, sem
            nada digitado de novo. Registre a resposta da empresa primeiro.
          </p>
        ) : !podeConverter ? (
          <p className="text-[0.8125rem] leading-relaxed text-muted">
            Esta proposta está aceita e pode virar contrato. O seu perfil não inclui a permissão de
            editar contratos — peça a um administrador master.
          </p>
        ) : (
          <>
            <FormaDeAcao
              aoEnviar={(dados) => void enviar(dados)}
              enviando={enviando}
              formulario={formulario}
            >
              <fieldset className="space-y-2.5" disabled={enviando}>
                <legend className="sr-only">Converter esta proposta em contrato</legend>
                {responsaveis.length > 0 ? (
                  <Selecao
                    id="contrato-responsavel"
                    name={CAMPO_CONVERSAO.responsavel}
                    rotulo="Quem conduz o contrato"
                    // "Mesmo responsável da proposta" é **opção de verdade**,
                    // e não o `vazio` do componente: aquele nasce
                    // desabilitado, serve de instrução ("escolha") e faria o
                    // navegador pré-selecionar a primeira pessoa da lista.
                    // Aqui herdar é o padrão, e precisa ser escolhível de
                    // volta depois de a pessoa mexer. Defeito visto na captura.
                    defaultValue=""
                    opcoes={[
                      { valor: '', rotulo: 'Mesmo responsável da proposta' },
                      ...responsaveis.map((p) => ({ valor: p.id, rotulo: p.nome })),
                    ]}
                    erro={estado.campos?.[CAMPO_CONVERSAO.responsavel] ?? null}
                  />
                ) : null}
                <Botao
                  type="submit"
                  carregando={enviando}
                  rotuloCarregando="Convertendo em contrato"
                  largura="cheia"
                >
                  Converter em contrato
                </Botao>
              </fieldset>
            </FormaDeAcao>
            <p className="text-xs leading-relaxed text-muted">
              O contrato nasce em rascunho com as condições desta proposta — prazo, pagamento,
              reajuste e escopo vêm copiados, sem redigitação. Converter não apresenta nada à
              empresa, não cria cobrança e não libera acesso ao sistema de leilões.
            </p>
          </>
        )}
        <Resultado
          estado={estado}
          gravado="Contrato criado."
          // O link só quando o painel acima ainda não o mostra: depois do
          // `router.refresh()`, o bloco "esta proposta já virou o contrato…"
          // traz o mesmo caminho, e dois "Abrir o contrato" empilhados é a
          // mesma oferta repetida (achado 13 da revisão).
          acao={
            estado.contratoId && !contrato
              ? { href: `/admin/contratos/${estado.contratoId}`, rotulo: 'Abrir o contrato' }
              : undefined
          }
        />
      </div>
    </Painel>
  );
}
