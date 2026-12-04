'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { Botao } from '@/components/ui/Botao';
import { Aviso } from '@/components/ui/Aviso';
import { Radio } from '@/components/ui/Radio';
import { AreaTexto } from '@/components/ui/AreaTexto';
import {
  bloqueiaAcessoAoProduto,
  descricaoPublicaCliente,
  exigeMotivoDeStatus,
  rotuloInternoCliente,
  rotuloPublicoCliente,
  type StatusCliente,
} from '@/lib/dominio/cliente-status';
import {
  CAMPO_ESTADO_CLIENTE,
  ESTADO_MUTACAO_CLIENTE_INICIAL,
  LIMITE_MOTIVO_STATUS,
  LIMITE_NOTA_INTERNA,
  type EstadoMutacaoCliente,
} from '@/lib/clientes/estados-cliente';
import type { FichaCliente } from '@/lib/clientes/ficha-cliente';
import { cn } from '@/lib/utils';
import {
  CAIXA,
  CARTAO_LATERAL,
  CARTAO_LATERAL_TITULO,
  LINK,
  NOTA,
  TEXTO_APOIO,
} from './estilo';

export type AcaoEstadoCliente = (
  anterior: EstadoMutacaoCliente,
  dados: FormData,
) => Promise<EstadoMutacaoCliente>;

export type ControleEstadoClienteProps = {
  ficha: FichaCliente;
  tokenCsrf: string;
  acao: AcaoEstadoCliente;
  /** `cliente.editar`. Sem ela o controle fecha e diz o que falta. */
  pode: boolean;
};

/**
 * Mudar o estado do cliente (tarefa 3.9c, seções 6.3 e 7).
 *
 * O cartão fica logo abaixo de "Estado do cliente", que é onde a pessoa acabou
 * de ler em que pé a conta está: a leitura pergunta, o controle responde. Os
 * destinos são as **transições válidas** do estado atual, que o servidor já
 * calcula e a ficha já carrega — oferecer os cinco estados e deixar a regra
 * recusar seria ensinar errado o que a seção 7 permite.
 *
 * Três coisas ditas antes do clique, porque as três mudam o que a empresa vê ou
 * pode fazer:
 *
 *  - **o rótulo público de cada destino.** A equipe fala "em implantação" e a
 *    Central fala a mesma coisa, mas em suspensão e encerramento as frases
 *    carregam instrução para a empresa. Quem decide precisa ler o que vai ser
 *    lido do outro lado;
 *  - **o motivo é texto para a empresa**, e não nota de equipe. `audit_log` é
 *    leitura de Painel, e a Central não a tem: sem o motivo escrito aqui, a
 *    suspensão chega sem explicação;
 *
 * **Toda frase sobre a Central está no futuro, e isso é literal.** A tela da
 * Central que mostra o estado da conta é da fase 4: hoje `rotuloPublicoCliente`
 * e `descricaoPublicaCliente` só têm leitor no Painel, e o motivo fica no
 * histórico desta conta esperando aquela tela. A primeira versão desta tela
 * dizia "a empresa lê este texto na Central", no presente, e isso era um fato
 * que o sistema não cumpria — a mesma classe de afirmação falsa que esta
 * tarefa corrigiu em outros dois lugares. Quando a fase 4 entregar a tela, o
 * tempo verbal destas frases muda junto;
 *  - **o que acontece com o acesso ao sistema de leilões.** Sair de ATIVO
 *    barra; chegar a ATIVO só **deixa de barrar** — a liberação depende de
 *    contrato formalizado e de provisionamento (seções 2 e 5.7), e nunca deste
 *    botão.
 *
 * Empresa que nunca foi promovida não tem destino nenhum: a regra recusa toda
 * saída de PROSPECT sem ficha de cliente. Então o controle não desenha rádio
 * que só levaria à recusa — ele diz por que está fechado e aponta o cadastro
 * que promove.
 */
export function ControleEstadoCliente({
  ficha,
  tokenCsrf,
  acao,
  pode,
}: ControleEstadoClienteProps) {
  const [estado, setEstado] = React.useState<EstadoMutacaoCliente>(
    ESTADO_MUTACAO_CLIENTE_INICIAL,
  );
  const [enviando, setEnviando] = React.useState(false);
  const [destino, setDestino] = React.useState<StatusCliente>(ficha.status);
  /**
   * Quantas gravações já passaram. É a `key` dos dois campos de texto.
   *
   * Sem ela, o motivo e a nota **continuam escritos depois de gravados** —
   * medido no navegador: gravei "ambiente homologado" na ativação e o texto
   * seguia no campo, pronto para ir junto na suspensão seguinte, numa
   * transição a que ele não pertence e sem ninguém perceber. Os campos são
   * não controlados (é o que o contador de caracteres de `AreaTexto` espera),
   * então quem os limpa é a remontagem.
   *
   * Só os campos trocam de `key`, e não o formulário inteiro: remontar o
   * `<form>` levaria junto o botão que acabou de ser clicado, e o foco cairia
   * no `body` — defeito que já custou uma correção em D-183.
   */
  const [gravacoes, setGravacoes] = React.useState(0);
  const formulario = React.useRef<HTMLFormElement>(null);
  const roteador = useRouter();

  /**
   * Depois de gravar, a escolha volta a ser "manter onde está".
   *
   * Sem isto o grupo de rádios fica com **nenhum marcado**: o destino escolhido
   * era o estado que o cliente acabou de assumir, e esse destino sai da lista de
   * transições na releitura. Foi um defeito medido no navegador no controle de
   * etapa do interessado (D-123), e a forma aqui é a mesma — os rádios são
   * controlados por este estado justamente para que a releitura mande neles.
   */
  React.useEffect(() => {
    setDestino(ficha.status);
  }, [ficha.status]);

  async function enviar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    setEnviando(true);

    const dados = new FormData(evento.currentTarget);
    dados.set('_csrf', tokenCsrf);
    dados.set(CAMPO_ESTADO_CLIENTE.organizacao, ficha.id);

    try {
      const resposta = await acao(estado, dados);
      setEstado(resposta ?? { salvo: true, tentativa: Date.now() });
      setEnviando(false);
      // Gravou: o que estava escrito já virou linha de histórico, e deixá-lo
      // no campo é oferecê-lo de novo à próxima transição.
      if (resposta?.salvo) setGravacoes((n) => n + 1);
      // Recusou um campo: leva o foco até ele. Sem isto o foco fica no botão,
      // e o campo recusado pode estar acima da área visível — em 320 px o
      // motivo fica 300 px acima de "Gravar o estado", e a pessoa lê um botão
      // que falhou sem ver por quê. Mesmo achado da tela do catálogo.
      const recusado = resposta?.campos ? Object.keys(resposta.campos)[0] : null;
      if (recusado) {
        const campo = formulario.current?.querySelector<HTMLElement>(`[name="${recusado}"]`);
        campo?.focus();
        campo?.scrollIntoView({ block: 'center' });
      }
      // Relê também na recusa, e não só na gravação: recusa aqui costuma ser
      // tela velha — outra pessoa mudou o estado em outra aba, e o destino que
      // esta tela oferecia deixou de valer. A releitura traz os destinos de
      // agora; o aviso de erro fica.
      roteador.refresh();
    } catch {
      setEstado({
        erro:
          'A requisição não chegou ao servidor: a conexão falhou no caminho. Confira a internet e ' +
          'tente de novo — nada foi gravado.',
        tentativa: Date.now(),
      });
      setEnviando(false);
    }
  }

  const destinos = ficha.transicoesValidas;
  const mudando = destino !== ficha.status;
  const pedeMotivo = mudando && exigeMotivoDeStatus(destino);
  // Dois efeitos opostos, e nenhum deles é "liberar": sair de ATIVO barra o
  // acesso; chegar a ATIVO apenas deixa de barrá-lo por estado.
  const vaiBarrar = mudando && bloqueiaAcessoAoProduto(destino) && !ficha.acessoAoProdutoBloqueado;
  const vaiDesbloquear =
    mudando && !bloqueiaAcessoAoProduto(destino) && ficha.acessoAoProdutoBloqueado;

  function corpo() {
    if (!ficha.promovido) {
      return (
        <div className="space-y-2">
          <p className={TEXTO_APOIO}>
            Esta empresa ainda não foi promovida a cliente, então não há implantação a começar nem
            contrato a encerrar. Ela fica em “Prospect” até a promoção.
          </p>
          {/* `cadastroPromovivel`, e **não** `cadastroDeOrigem`: este último só
              existe depois da promoção, e lê-lo aqui fazia a tela afirmar que
              a empresa não tem cadastro justamente quando ela tem um ganho
              esperando. Medido no navegador. */}
          {ficha.cadastroPromovivel ? (
            <Link
              href={`/admin/interessados/${ficha.cadastroPromovivel.id}`}
              className={cn(LINK, 'inline-flex min-h-9 items-center gap-1.5 text-[13px] leading-[18px]')}
            >
              Abrir o cadastro ganho e promover
              <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </Link>
          ) : (
            <p className={NOTA}>
              {ficha.promocaoRestrita
                ? 'A promoção acontece na ficha do cadastro ganho desta empresa, e o seu perfil não abre cadastros.'
                : 'Nenhum cadastro desta empresa está em “Ganho”, e a promoção parte de um cadastro ganho.'}
            </p>
          )}
        </div>
      );
    }

    if (!pode) {
      return (
        <p className={TEXTO_APOIO}>
          Mudar o estado exige a permissão de editar clientes, que o seu perfil não tem. Hoje esta
          conta está em {ficha.rotuloStatus.toLowerCase()}.
        </p>
      );
    }

    if (destinos.length === 0) {
      return (
        <p className={TEXTO_APOIO}>
          Não há próximo estado a partir de {ficha.rotuloStatus.toLowerCase()}.
        </p>
      );
    }

    return (
      <form ref={formulario} onSubmit={enviar} noValidate className="space-y-3.5">
        {/* 21 px de linha + 8 em cima e embaixo dá 37 px de alvo no rótulo de
            uma linha só ("Manter em …"); a margem negativa devolve ao fluxo o
            que o padding acrescenta. Mesma medida dos controles do interessado. */}
        <fieldset className="space-y-2.5 [&_label]:-my-1.5 [&_label]:py-2" disabled={enviando}>
          <legend className="sr-only">Estado de destino</legend>

          <Radio
            id="estado-manter"
            name={CAMPO_ESTADO_CLIENTE.destino}
            value={ficha.status}
            checked={destino === ficha.status}
            onChange={() => setDestino(ficha.status)}
          >
            <span className="text-fx-text-2">Manter em “{ficha.rotuloStatus}”</span>
          </Radio>

          {destinos.map((valor) => (
            <Radio
              key={valor}
              id={`estado-${valor}`}
              name={CAMPO_ESTADO_CLIENTE.destino}
              value={valor}
              checked={destino === valor}
              onChange={() => setDestino(valor)}
            >
              <span className="block">{rotuloInternoCliente(valor)}</span>
              <span className={cn('block', NOTA)}>
                A empresa passará a ver: {rotuloPublicoCliente(valor)}
              </span>
            </Radio>
          ))}
        </fieldset>

        {/* A frase que a Central mostra no destino escolhido. Ela só aparece
            quando há destino, porque é a consequência do que está marcado — e
            em suspensão e encerramento ela traz instrução para a empresa. */}
        {mudando ? (
          <p className={cn(CAIXA, 'px-3 py-2.5 text-[12px] leading-[18px] text-fx-text-1')}>
            Na Central, quando ela mostrar o estado da conta, a empresa vai ler:
            “{descricaoPublicaCliente(destino)}”
          </p>
        ) : null}

        {/* Montado só quando o destino pede, e não escondido com `hidden`:
            campo obrigatório dentro de bloco escondido é o jeito clássico de
            travar o envio sem dizer por quê. */}
        {pedeMotivo ? (
          <AreaTexto
            key={`motivo-${gravacoes}`}
            id="estado-motivo"
            name={CAMPO_ESTADO_CLIENTE.motivo}
            rotulo="Motivo (obrigatório)"
            ajuda="Escrito para a empresa, não para a equipe: ele fica no histórico desta conta e é o que irá para a Central. A empresa não tem acesso à trilha de auditoria, então o que não estiver aqui ela não fica sabendo."
            limite={LIMITE_MOTIVO_STATUS}
            rows={3}
            erro={estado.campos?.[CAMPO_ESTADO_CLIENTE.motivo] ?? null}
          />
        ) : null}

        <AreaTexto
          key={`nota-${gravacoes}`}
          id="estado-nota"
          name={CAMPO_ESTADO_CLIENTE.notaInterna}
          rotulo="Nota interna (opcional)"
          ajuda="Fica no histórico do Painel e não sai para a Central."
          limite={LIMITE_NOTA_INTERNA}
          rows={2}
          erro={estado.campos?.[CAMPO_ESTADO_CLIENTE.notaInterna] ?? null}
        />

        {vaiBarrar ? (
          <Aviso tom="alerta" titulo="O acesso ao sistema de leilões passa a ser barrado">
            Neste estado os usuários desta empresa não entram no sistema de leilões. A Central
            continua aberta para eles acompanharem a conta.
          </Aviso>
        ) : null}

        {/* "Deixa de barrar" e não "libera": a liberação é do provisionamento
            sobre um contrato formalizado, e prometer acesso aqui seria afirmar
            o que este botão não faz. */}
        {vaiDesbloquear ? (
          <p className={NOTA}>
            <span className="font-medium text-fx-text-1">O estado deixa de barrar o acesso.</span> Entrar
            no sistema de leilões ainda depende de contrato formalizado e de provisionamento
            concluído — este controle não libera nada por conta própria.
          </p>
        ) : null}

        {estado.campos?.[CAMPO_ESTADO_CLIENTE.destino] ? (
          <p
            className="text-[12px] font-medium leading-4 text-fx-danger-strong"
            key={estado.tentativa}
          >
            {estado.campos[CAMPO_ESTADO_CLIENTE.destino]}
          </p>
        ) : null}

        {estado.erro ? (
          <Aviso tom="erro" urgente key={estado.tentativa}>
            {estado.erro}
          </Aviso>
        ) : estado.salvo ? (
          <Aviso tom="sucesso" key={estado.tentativa}>
            Estado gravado e registrado no histórico desta conta.
          </Aviso>
        ) : estado.semMudanca ? (
          <Aviso tom="informacao" key={estado.tentativa}>
            A conta já estava neste estado. Nada foi alterado.
          </Aviso>
        ) : null}

        {/* Largura inteira, como os botões da coluna lateral no canvas. */}
        <Botao
          type="submit"
          variante={mudando ? 'primario' : 'neutro'}
          carregando={enviando}
          rotuloCarregando="Gravando"
          className="w-full"
        >
          Gravar o estado
        </Botao>
      </form>
    );
  }

  return (
    <section className={CARTAO_LATERAL}>
      <div>
        <h2 className={CARTAO_LATERAL_TITULO}>Mudar o estado</h2>
        <p className={cn('mt-0.5', NOTA)}>
          Cada mudança entra no histórico desta conta, com autor, data e motivo.
        </p>
      </div>
      <div>{corpo()}</div>
    </section>
  );
}
