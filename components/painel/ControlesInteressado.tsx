'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Building2, FileText } from 'lucide-react';
import { Botao } from '@/components/ui/Botao';
import { Aviso } from '@/components/ui/Aviso';
import { Campo } from '@/components/ui/Campo';
import { Radio } from '@/components/ui/Radio';
import { Selecao } from '@/components/ui/Selecao';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { cn } from '@/lib/utils';
import { dataBR } from '@/lib/dominio/formato';
import {
  CANAIS_ORIGEM,
  CLASSIFICACOES_LEAD,
  LIMITE_ANOS_PREVISAO,
  LIMITE_CAMPANHA,
  LIMITE_INDICADO_POR,
  LIMITE_MOTIVO,
  LIMITE_OBSERVACAO,
  LIMITE_UTM,
  canalOrigemRotulo,
  classificacaoRotulo,
} from '@/lib/dominio/crm';
import {
  eFechado,
  entraNoFunil,
  exigeMotivoDePerda,
  rotuloInterno,
  rotuloPublico,
  transicoesValidas,
  type StatusLead,
} from '@/lib/dominio/lead-status';
import {
  CAMPO,
  CAMPO_FUNIL,
  ESTADO_CONTROLE_INICIAL,
  type EstadoControleLead,
} from '@/lib/crm/estados';
import {
  CAMPO_NOVA_PROPOSTA,
  ESTADO_PROPOSTA_INICIAL,
  type EstadoProposta,
} from '@/lib/propostas/estados-proposta';
import { formatarReais } from '@/lib/dominio/dinheiro';
import { LIMITE_TITULO_PROPOSTA } from '@/lib/dominio/proposta';
import type { PropostaDoLead } from '@/lib/propostas/visao-proposta';
import type { FichaInteressado } from '@/lib/crm/ficha-interessado';
import { CAIXA, CARTAO, LINK, PONTO_CLASSIFICACAO } from './estilo';

export type AcaoControle = (
  anterior: EstadoControleLead,
  dados: FormData,
) => Promise<EstadoControleLead>;

/**
 * A criação de proposta tem estado próprio, e não `EstadoControleLead`: ela é a
 * única ação desta ficha que devolve um id — o da proposta criada, que a tela
 * usa para levar a pessoa ao construtor.
 */
export type AcaoProposta = (
  anterior: EstadoProposta,
  dados: FormData,
) => Promise<EstadoProposta>;

/** Motivo de perda do catálogo, do jeito que o seletor precisa. */
export type MotivoDePerdaNaTela = { id: string; nome: string; exigeDetalhe: boolean };

export type ControlesInteressadoProps = {
  ficha: FichaInteressado;
  responsaveis: readonly { id: string; nome: string }[];
  /** Catálogo em uso. Motivo desativado não entra: o servidor o recusaria. */
  motivosDePerda: readonly MotivoDePerdaNaTela[];
  /**
   * Hoje no fuso da operação, vindo do servidor.
   *
   * É o piso do campo de previsão. Calcular no navegador faria o limite
   * depender do relógio da máquina de quem usa — e o servidor recusaria uma
   * data que o próprio campo deixou escolher.
   */
  hoje: string;
  tokenCsrf: string;
  acoes: {
    moverEtapa: AcaoControle;
    definirPrevisao: AcaoControle;
    classificar: AcaoControle;
    atribuir: AcaoControle;
    registrarOrigem: AcaoControle;
    /**
     * Promover a cliente (tarefa 3.9c).
     *
     * O tipo é o mesmo `AcaoControle` das outras porque a forma da resposta é
     * a mesma — `EstadoMutacaoCliente` e `EstadoControleLead` têm os mesmos
     * campos, de propósito: a costura de recusa, gravação e "nada mudou" já
     * existe aqui e não precisa de uma segunda.
     */
    promover: AcaoControle;
    /** Criar a proposta (tarefa 3.11b). Devolve o id, e por isso tem tipo próprio. */
    criarProposta: AcaoProposta;
  };
  /** As propostas deste cadastro. Vazia quando o perfil não vê preço. */
  propostas: readonly PropostaDoLead[];
  /** O que o papel desta sessão pode fazer. Controle fechado diz por quê. */
  permissoes: {
    editar: boolean;
    atribuir: boolean;
    /** `cliente.editar`: é o que promove um cadastro ganho a cliente. */
    promover: boolean;
    /** `cliente.ler`: sem ela não há link para a ficha do cliente. */
    verClientes: boolean;
    /** `proposta.editar`: é o que cria proposta a partir do cadastro. */
    propor: boolean;
    /** `proposta.ler` **e** `preco.ler`: sem as duas a lista não mostra valor. */
    verPrecos: boolean;
  };
};

/**
 * O envio de um controle: estado, bloqueio de clique repetido e releitura.
 *
 * Mesma costura de `PedidosComplementacao`: a ação devolve o estado, a tela
 * mostra, e `router.refresh()` relê o servidor quando a gravação passa. A tela
 * não recalcula o que mudou por conta própria — ela pergunta de novo.
 */
function useControle(acao: AcaoControle, tokenCsrf: string, leadId: string) {
  const [estado, setEstado] = React.useState<EstadoControleLead>(ESTADO_CONTROLE_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const roteador = useRouter();

  async function enviar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    setEnviando(true);

    const dados = new FormData(evento.currentTarget);
    dados.set('_csrf', tokenCsrf);
    dados.set(CAMPO.lead, leadId);

    try {
      const resposta = await acao(estado, dados);
      setEstado(resposta ?? { salvo: true, tentativa: Date.now() });
      setEnviando(false);
      // Relê também quando o servidor **recusa**, e não só quando grava.
      // Recusa costuma ser sinal de que a tela está velha: a etapa mudou em
      // outra aba, o cadastro saiu do alcance, ou a página atravessou a
      // meia-noite e o piso do campo de previsão ficou no dia anterior — e aí
      // o campo deixa escolher uma data que o servidor recusa como passada. A
      // releitura devolve o estado do servidor; o aviso de erro fica.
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

  return { estado, enviando, enviar };
}

/** Moldura de um controle: título, descrição curta e corpo (cartão de 18 px do canvas). */
function Controle({
  titulo,
  descricao,
  children,
}: {
  titulo: string;
  descricao: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn(CARTAO, 'p-[18px]')}>
      <h2 className="text-[14px] font-semibold leading-5 text-fx-text-1">{titulo}</h2>
      <p className="mt-1 text-[12px] leading-[18px] text-fx-text-2">{descricao}</p>
      <div className="mt-3.5">{children}</div>
    </section>
  );
}

/** Resposta do servidor, logo acima do botão que a provocou. */
function Resposta({
  estado,
  textoSalvo,
  textoSemMudanca,
}: {
  estado: EstadoControleLead;
  textoSalvo: string;
  textoSemMudanca: string;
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
      // A observação entra **dentro** do aviso de sucesso, e não como parágrafo
      // depois dele: o `key` do aviso é o que faz o leitor de tela reanunciar a
      // resposta, e texto solto ao lado ficaria fora desse anúncio.
      <Aviso tom="sucesso" key={estado.tentativa}>
        {textoSalvo}
        {estado.observacao ? (
          <span className="mt-1 block text-[13px] leading-[18px]">{estado.observacao}</span>
        ) : null}
      </Aviso>
    );
  }
  if (estado.semMudanca) {
    return (
      <Aviso tom="informacao" key={estado.tentativa}>
        {textoSemMudanca}
      </Aviso>
    );
  }
  return null;
}

/** Controle fechado por falta de permissão: diz o que falta, sem campo morto. */
function Fechado({ children }: { children: React.ReactNode }) {
  return <p className="text-[13px] leading-[18px] text-fx-text-2">{children}</p>;
}

// ---------------------------------------------------------------------------
// Etapa do funil
// ---------------------------------------------------------------------------

/**
 * Soma anos a uma data `AAAA-MM-DD` sem passar por `Date`.
 *
 * `new Date('2026-11-26')` é meia-noite UTC, e somar três anos a isso e voltar
 * para texto dá 2029-11-25 em fuso negativo. Teto de campo errado por um dia
 * recusa no servidor a última data que o campo deixou escolher.
 */
function somarAnos(iso: string, anos: number): string {
  const ano = Number(iso.slice(0, 4)) + anos;
  const mes = iso.slice(5, 7);
  const dia = iso.slice(8, 10);
  // 29 de fevereiro + 3 anos não existe. Sem recuar para o dia 28, o atributo
  // `max` fica com uma data inválida, que o navegador **descarta** — e naquele
  // dia o teto some do campo. Recuar é o mesmo que o servidor faz com
  // `setUTCFullYear`, que rola para 1º de março; um dia a menos no campo é o
  // lado seguro, porque o servidor ainda aceita.
  const bissexto = (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;
  const diaFinal = mes === '02' && dia === '29' && !bissexto ? '28' : dia;
  return `${String(ano).padStart(4, '0')}-${mes}-${diaFinal}`;
}

/**
 * Controle de etapa: para onde este interessado pode ir a partir de onde está.
 *
 * A lista não é o catálogo de etapas, são as **transições válidas** do lead
 * (D-006) mais a opção de ficar onde está. Oferecer todas as etapas e deixar o
 * servidor recusar seria ensinar errado o que o funil permite — e obrigaria a
 * pessoa a descobrir a regra por tentativa.
 *
 * Cada destino diz também o que a empresa passa a ver na Central. É a pergunta
 * que aparece quando alguém do comercial move uma etapa e o interessado liga
 * perguntando do status; ter a resposta no momento da decisão evita a surpresa.
 */
function ControleEtapa({
  ficha,
  motivosDePerda,
  acao,
  tokenCsrf,
  pode,
}: {
  ficha: FichaInteressado;
  motivosDePerda: readonly MotivoDePerdaNaTela[];
  acao: AcaoControle;
  tokenCsrf: string;
  pode: boolean;
}) {
  const { estado, enviando, enviar } = useControle(acao, tokenCsrf, ficha.id);
  const [destino, setDestino] = React.useState<StatusLead>(ficha.status);
  // Motivo vem pré-escolhido quando o lead já está perdido: reenviar `PERDIDO`
  // passa pela mesma cobrança de motivo, e abrir o seletor vazio obrigaria a
  // redigitar o que já estava gravado.
  const motivoGravado = ficha.motivoPerda?.ativo ? ficha.motivoPerda.id : '';
  const [motivoId, setMotivoId] = React.useState(motivoGravado);

  /**
   * Depois de gravar, a escolha volta a ser "manter onde está".
   *
   * Sem isto a tela fica com **nenhum destino marcado**: o rádio escolhido era
   * o do status que o lead acabou de assumir, e esse destino some da lista de
   * transições na releitura. Medido no navegador: mover para Perdido deixava o
   * grupo inteiro vazio, e o próximo envio ia sem etapa. Os rádios são
   * controlados por este estado justamente para que a releitura mande neles.
   */
  React.useEffect(() => {
    setDestino(ficha.status);
    setMotivoId(motivoGravado);
  }, [ficha.status, motivoGravado]);

  const noFunil = entraNoFunil(ficha.status);
  const destinos = transicoesValidas(ficha.status).filter((s) => entraNoFunil(s));
  // Do mapa, e não de uma comparação escrita à mão: é o segundo lugar onde a
  // regra moraria, e é exatamente isso que D-006 existe para impedir. Com a
  // comparação literal, um status novo que exigisse motivo não montaria o
  // bloco, o servidor recusaria por `motivo_perda_ausente` e a mensagem cairia
  // num campo que não está na tela — botão que falha sem erro visível.
  const pedeMotivo = exigeMotivoDePerda(destino);
  // Sair de `PERDIDO` apaga motivo e detalhe (D-117), e isso precisa estar
  // dito antes do clique: o bloco some da ficha e, sem aviso, parece perda de
  // dado.
  const vaiApagarMotivo =
    ficha.motivoPerda !== null && exigeMotivoDePerda(ficha.status) && !pedeMotivo;
  const motivoEscolhido = motivosDePerda.find((m) => m.id === motivoId) ?? null;

  function corpo() {
    if (!noFunil) {
      return (
        <Fechado>
          Cadastro em rascunho não entra no funil: quem envia é a própria empresa, pela Central do
          Cliente. Enquanto isso, o que a equipe pode fazer é classificar e acompanhar.
        </Fechado>
      );
    }
    if (!pode) {
      return (
        <Fechado>
          Mover de etapa exige a permissão de editar interessados, que o seu perfil não tem. Hoje
          este cadastro está em {rotuloInterno(ficha.status).toLowerCase()}.
        </Fechado>
      );
    }
    if (destinos.length === 0) {
      return (
        <Fechado>
          Não há próxima etapa a partir de {rotuloInterno(ficha.status).toLowerCase()}. Este
          cadastro saiu do funil comercial.
        </Fechado>
      );
    }

    return (
      <form onSubmit={enviar} className="space-y-3.5">
        <fieldset
          // 21 px de linha + 8 em cima e embaixo dá 37 px de alvo; a margem
          // negativa devolve ao fluxo o mesmo que antes (+4 px por opção).
          className="space-y-2.5 [&_label]:-my-1.5 [&_label]:py-2"
          disabled={enviando}
        >
          <legend className="sr-only">Etapa de destino</legend>

          <Radio
            id="destino-manter"
            name={CAMPO_FUNIL.destino}
            value={ficha.status}
            checked={destino === ficha.status}
            onChange={() => setDestino(ficha.status)}
          >
            <span className="text-fx-text-2">Manter em “{rotuloInterno(ficha.status)}”</span>
          </Radio>

          {destinos.map((valor) => (
            <Radio
              key={valor}
              id={`destino-${valor}`}
              name={CAMPO_FUNIL.destino}
              value={valor}
              checked={destino === valor}
              onChange={() => setDestino(valor)}
            >
              <span className="block">{rotuloInterno(valor)}</span>
              <span className="block text-[12px] leading-4 text-fx-text-2">
                A empresa passa a ver: {rotuloPublico(valor)}
              </span>
            </Radio>
          ))}
        </fieldset>

        {/* Montado só quando `PERDIDO` está escolhido, e não escondido com
            `hidden`: diferente dos UTM, aqui não há valor digitado a preservar
            de um estado para o outro, e campo obrigatório dentro de bloco
            escondido é o jeito clássico de travar o envio sem dizer por quê. */}
        {pedeMotivo ? (
          <div className={cn(CAIXA, 'space-y-3.5 p-3')}>
            <Selecao
              id="motivo-perda"
              name={CAMPO_FUNIL.motivoPerda}
              rotulo="Por que foi perdido"
              vazio="Escolha o motivo"
              value={motivoId}
              onChange={(e) => setMotivoId(e.currentTarget.value)}
              erro={estado.campos?.[CAMPO_FUNIL.motivoPerda] ?? null}
              opcoes={motivosDePerda.map((m) => ({ valor: m.id, rotulo: m.nome }))}
              ajuda={
                motivosDePerda.length === 0
                  ? 'O catálogo de motivos de perda está vazio. Sem motivo em uso, a etapa Perdido não pode ser gravada.'
                  : // Sem este aviso, a tela abriria com o seletor vazio num
                    // cadastro que **tem** motivo, e a pessoa pensaria que o
                    // registro se perdeu. Ele está logo acima, e continua lá.
                    ficha.motivoPerda && !ficha.motivoPerda.ativo
                    ? 'O motivo registrado saiu do catálogo. Ele continua no histórico; para gravar de novo, escolha um dos que estão em uso.'
                    : undefined
              }
            />
            <AreaTexto
              id="motivo-perda-detalhe"
              name={CAMPO_FUNIL.motivoPerdaDetalhe}
              rotulo={
                motivoEscolhido?.exigeDetalhe ? 'Detalhe (obrigatório)' : 'Detalhe (opcional)'
              }
              ajuda={
                motivoEscolhido?.exigeDetalhe
                  ? 'Este motivo pede explicação: daqui a três meses “outro” não diz nada.'
                  : 'Fica na trilha e no relatório de perda.'
              }
              limite={LIMITE_MOTIVO}
              rows={2}
              defaultValue={ficha.motivoPerda?.detalhe ?? ''}
              erro={estado.campos?.[CAMPO_FUNIL.motivoPerdaDetalhe] ?? null}
            />
          </div>
        ) : null}

        {/* Consequência dita antes do clique, e não depois: o motivo some do
            cadastro quando ele sai de Perdido, e sem este aviso o bloco
            "Perdido por…" simplesmente desaparece da ficha. */}
        {vaiApagarMotivo ? (
          <p className="text-[12px] leading-[18px] text-fx-text-1">
            Reabrir apaga o motivo de perda registrado neste cadastro. Ele continua legível na
            trilha de auditoria.
          </p>
        ) : null}

        {estado.campos?.[CAMPO_FUNIL.destino] ? (
          <p className="text-[12px] font-medium leading-4 text-fx-danger-strong" key={estado.tentativa}>
            {estado.campos[CAMPO_FUNIL.destino]}
          </p>
        ) : null}

        <Resposta
          estado={estado}
          textoSalvo="Etapa gravada. O status que a empresa vê foi atualizado."
          textoSemMudanca="O cadastro já estava nesta etapa. Nada foi alterado."
        />

        <Botao type="submit" variante="primario" carregando={enviando} rotuloCarregando="Movendo">
          Mover de etapa
        </Botao>
      </form>
    );
  }

  return (
    <Controle
      titulo="Etapa do funil"
      descricao="Onde a negociação está. Mudar aqui muda o que a empresa vê na Central."
    >
      {/* O motivo registrado aparece em cima do controle porque é a razão de o
          cadastro estar onde está — e porque motivo tirado do catálogo precisa
          continuar legível mesmo sem poder ser reescolhido. */}
      {ficha.motivoPerda ? (
        <p className="mb-3.5 text-[13px] leading-[18px] text-fx-text-1">
          <span className="text-fx-text-2">Perdido por</span> {ficha.motivoPerda.nome}
          {ficha.motivoPerda.ativo ? null : (
            <span className="text-fx-text-2"> (motivo fora do catálogo)</span>
          )}
          {ficha.motivoPerda.detalhe ? (
            <span className="mt-1 block text-fx-text-2 [overflow-wrap:anywhere]">
              {ficha.motivoPerda.detalhe}
            </span>
          ) : null}
        </p>
      ) : null}
      {corpo()}
    </Controle>
  );
}

// ---------------------------------------------------------------------------
// Previsão de fechamento
// ---------------------------------------------------------------------------

/**
 * Previsão de fechamento: estimativa comercial, não compromisso.
 *
 * Formulário à parte do de etapa de propósito. Revisar a data prevista não é
 * movimento de funil — não reordena a fila e a trilha a grava com outro verbo —
 * e juntar os dois faria o erro do motivo de perda barrar a correção de uma
 * data.
 */
function ControlePrevisao({
  ficha,
  hoje,
  acao,
  tokenCsrf,
  pode,
}: {
  ficha: FichaInteressado;
  hoje: string;
  acao: AcaoControle;
  tokenCsrf: string;
  pode: boolean;
}) {
  const { estado, enviando, enviar } = useControle(acao, tokenCsrf, ficha.id);
  // Etapa fechada não tem previsão vencida: a data ficou para trás porque o
  // negócio acabou, e cobrar revisão de um cadastro ganho ou perdido manda a
  // equipe trabalhar o que já foi decidido. Mesma regra de `funilDoCrm`.
  const vencida =
    ficha.previsaoFechamentoEm !== null &&
    ficha.previsaoFechamentoEm < hoje &&
    !eFechado(ficha.status);

  return (
    <Controle
      titulo="Previsão de fechamento"
      descricao="Quando a equipe espera decidir. Estimativa comercial, não prazo contratual."
    >
      {pode ? (
        <form onSubmit={enviar} className="space-y-3.5">
          <fieldset disabled={enviando}>
            <legend className="sr-only">Previsão de fechamento</legend>
            <Campo
              id="previsao-fechamento"
              name={CAMPO_FUNIL.previsao}
              type="date"
              rotulo="Data prevista"
              defaultValue={ficha.previsaoFechamentoEm ?? ''}
              min={hoje}
              max={somarAnos(hoje, LIMITE_ANOS_PREVISAO)}
              ajuda="Deixe em branco para tirar a previsão."
              erro={estado.campos?.[CAMPO_FUNIL.previsao] ?? null}
            />
          </fieldset>

          {/* Previsão que já passou é dito aqui, e não só na visão do funil: é
              nesta tela que a pessoa tem como corrigir. */}
          {vencida ? (
            <p className="text-[12px] font-medium leading-[18px] text-fx-warn-strong">
              A data prevista já passou. Revise para o funil parar de cobrar este cadastro.
            </p>
          ) : null}

          <Resposta
            estado={estado}
            textoSalvo="Previsão gravada."
            textoSemMudanca="A previsão já era esta. Nada foi alterado."
          />

          <Botao type="submit" variante="neutro" carregando={enviando} rotuloCarregando="Gravando">
            Gravar previsão
          </Botao>
        </form>
      ) : (
        <Fechado>
          Registrar previsão exige a permissão de editar interessados, que o seu perfil não tem.{' '}
          {ficha.previsaoFechamentoEm
            ? `A previsão registrada é ${dataBR(ficha.previsaoFechamentoEm)}.`
            : 'Este cadastro está sem previsão de fechamento.'}
        </Fechado>
      )}
    </Controle>
  );
}

// ---------------------------------------------------------------------------
// Classificação
// ---------------------------------------------------------------------------

function ControleClassificacao({
  ficha,
  acao,
  tokenCsrf,
  pode,
}: {
  ficha: FichaInteressado;
  acao: AcaoControle;
  tokenCsrf: string;
  pode: boolean;
}) {
  const { estado, enviando, enviar } = useControle(acao, tokenCsrf, ficha.id);

  return (
    <Controle
      titulo="Classificação"
      descricao="Quanto este interessado está perto de decidir. Não move a etapa do funil."
    >
      {pode ? (
        <form onSubmit={enviar} className="space-y-3.5">
          {/* O alvo de toque do rádio é o rótulo, e o componente o entrega com
              22 px de altura — abaixo do piso de dedo. O padding entra só
              aqui, por variante, em vez de no `Radio` compartilhado, que o
              questionário do cadastro já usa com o espaçamento fechado na fase
              2. A margem negativa devolve o crescimento ao fluxo: o alvo passa
              a 42 px e a lista continua com a mesma altura na tela. */}
          <fieldset
            className="space-y-2.5 [&_label]:-my-2 [&_label]:py-2.5"
            disabled={enviando}
          >
            <legend className="sr-only">Classificação do interessado</legend>
            {CLASSIFICACOES_LEAD.map((valor) => (
              <Radio
                key={valor}
                id={`classificacao-${valor}`}
                name={CAMPO.classificacao}
                value={valor}
                defaultChecked={ficha.classificacao === valor}
              >
                <span className="inline-flex items-center gap-2">
                  <span
                    className={cn('h-2 w-2 shrink-0 rounded-fx-pill', PONTO_CLASSIFICACAO[valor])}
                    aria-hidden="true"
                  />
                  {classificacaoRotulo(valor)}
                </span>
              </Radio>
            ))}
            {/* "Ainda não sei" é resposta legítima, então é opção de verdade e
                não a ausência de escolha: sem ela, desclassificar exigiria
                recarregar a página e não teria como ser gravado. */}
            <Radio
              id="classificacao-nenhuma"
              name={CAMPO.classificacao}
              value=""
              defaultChecked={ficha.classificacao === null}
            >
              Sem classificação
            </Radio>
          </fieldset>

          {estado.campos?.[CAMPO.classificacao] ? (
            <p className="text-[12px] font-medium leading-4 text-fx-danger-strong" key={estado.tentativa}>
              {estado.campos[CAMPO.classificacao]}
            </p>
          ) : null}

          <Resposta
            estado={estado}
            textoSalvo="Classificação gravada."
            textoSemMudanca="A classificação já era esta. Nada foi alterado."
          />

          <Botao type="submit" variante="neutro" carregando={enviando} rotuloCarregando="Gravando">
            Gravar classificação
          </Botao>
        </form>
      ) : (
        <Fechado>
          Classificar exige a permissão de editar interessados, que o seu perfil não tem. A
          classificação atual é {classificacaoRotulo(ficha.classificacao).toLowerCase()}.
        </Fechado>
      )}
    </Controle>
  );
}

// ---------------------------------------------------------------------------
// Responsável
// ---------------------------------------------------------------------------

function ControleResponsavel({
  ficha,
  responsaveis,
  acao,
  tokenCsrf,
  pode,
}: {
  ficha: FichaInteressado;
  responsaveis: readonly { id: string; nome: string }[];
  acao: AcaoControle;
  tokenCsrf: string;
  pode: boolean;
}) {
  const { estado, enviando, enviar } = useControle(acao, tokenCsrf, ficha.id);
  const atual = ficha.responsavel?.responsavelUserId ?? '';

  return (
    <Controle
      titulo="Responsável comercial"
      descricao="Quem responde por este cadastro. Trocar fecha o período anterior e começa outro."
    >
      {pode ? (
        <form onSubmit={enviar} className="space-y-3.5">
          <fieldset className="space-y-3.5" disabled={enviando}>
            <legend className="sr-only">Responsável comercial</legend>
            <Selecao
              id="responsavel"
              name={CAMPO.responsavel}
              rotulo="Responsável"
              defaultValue={atual}
              erro={estado.campos?.[CAMPO.responsavel] ?? null}
              opcoes={[
                { valor: '', rotulo: 'Sem responsável (volta para a fila)' },
                ...responsaveis.map((r) => ({ valor: r.id, rotulo: r.nome })),
              ]}
            />
            <AreaTexto
              id="motivo-atribuicao"
              name={CAMPO.motivo}
              rotulo="Motivo (opcional)"
              ajuda="Por que a responsabilidade mudou. Fica no histórico e na trilha."
              limite={LIMITE_MOTIVO}
              rows={2}
              erro={estado.campos?.[CAMPO.motivo] ?? null}
            />
          </fieldset>

          <Resposta
            estado={estado}
            textoSalvo="Responsável atualizado."
            textoSemMudanca="Este já era o responsável. Nada foi alterado."
          />

          <Botao type="submit" variante="neutro" carregando={enviando} rotuloCarregando="Gravando">
            Gravar responsável
          </Botao>
        </form>
      ) : (
        <Fechado>
          Atribuir exige a permissão de atribuição, que o seu perfil não tem.{' '}
          {ficha.responsavel
            ? `Hoje responde ${ficha.responsavel.responsavelNome}.`
            : 'Este cadastro está sem responsável.'}
        </Fechado>
      )}
    </Controle>
  );
}

// ---------------------------------------------------------------------------
// Origem e campanha
// ---------------------------------------------------------------------------

function ControleOrigem({
  ficha,
  acao,
  tokenCsrf,
  pode,
}: {
  ficha: FichaInteressado;
  acao: AcaoControle;
  tokenCsrf: string;
  pode: boolean;
}) {
  const { estado, enviando, enviar } = useControle(acao, tokenCsrf, ficha.id);
  const origem = ficha.origem;
  const [utmAberto, setUtmAberto] = React.useState(
    Boolean(
      origem?.utmSource ||
        origem?.utmMedium ||
        origem?.utmCampaign ||
        origem?.utmTerm ||
        origem?.utmContent,
    ),
  );

  const utms = [
    { campo: CAMPO.utmSource, rotulo: 'utm_source', valor: origem?.utmSource ?? '' },
    { campo: CAMPO.utmMedium, rotulo: 'utm_medium', valor: origem?.utmMedium ?? '' },
    { campo: CAMPO.utmCampaign, rotulo: 'utm_campaign', valor: origem?.utmCampaign ?? '' },
    { campo: CAMPO.utmTerm, rotulo: 'utm_term', valor: origem?.utmTerm ?? '' },
    { campo: CAMPO.utmContent, rotulo: 'utm_content', valor: origem?.utmContent ?? '' },
  ];

  return (
    <Controle
      titulo="Origem e campanha"
      descricao="De onde veio o interesse. Alimenta o relatório de conversão."
    >
      {pode ? (
        <form onSubmit={enviar} className="space-y-3.5">
          <fieldset className="space-y-3.5" disabled={enviando}>
            <legend className="sr-only">Origem e campanha</legend>
            <Selecao
              id="canal"
              name={CAMPO.canal}
              rotulo="Canal de aquisição"
              defaultValue={origem?.canal ?? 'NAO_INFORMADO'}
              erro={estado.campos?.[CAMPO.canal] ?? null}
              opcoes={CANAIS_ORIGEM.map((c) => ({ valor: c, rotulo: canalOrigemRotulo(c) }))}
            />
            <Campo
              id="campanha"
              name={CAMPO.campanha}
              rotulo="Campanha (opcional)"
              defaultValue={origem?.campanha ?? ''}
              maxLength={LIMITE_CAMPANHA}
              erro={estado.campos?.[CAMPO.campanha] ?? null}
            />
            <Campo
              id="indicado-por"
              name={CAMPO.indicadoPor}
              rotulo="Indicado por (opcional)"
              defaultValue={origem?.indicadoPor ?? ''}
              maxLength={LIMITE_INDICADO_POR}
              erro={estado.campos?.[CAMPO.indicadoPor] ?? null}
            />
            <AreaTexto
              id="observacao-origem"
              name={CAMPO.observacao}
              rotulo="Observação (opcional)"
              limite={LIMITE_OBSERVACAO}
              rows={2}
              defaultValue={origem?.observacao ?? ''}
              erro={estado.campos?.[CAMPO.observacao] ?? null}
            />

            {/* Os cinco UTM ficam recolhidos porque quase nunca são digitados à
                mão: no cadastro público quem os preenche é o link. Abrir já
                aberto custaria cinco campos de ruído em cima dos quatro que a
                equipe usa — e eles aparecem abertos quando têm valor. */}
            <div className={cn(CAIXA, 'p-3')}>
              <button
                type="button"
                onClick={() => setUtmAberto((v) => !v)}
                aria-expanded={utmAberto}
                aria-controls="campos-utm"
                // `min-h-9 -my-2.5`: o botão de texto nasce com 16 px de altura,
                // e dedo não acerta 16 px. A altura mínima sobe o alvo para os
                // 36 px do Painel, e a margem negativa devolve o crescimento ao
                // fluxo, sem abrir buraco no cartão.
                className="-my-2.5 inline-flex min-h-9 items-center rounded-fx-sm text-[12px] font-semibold text-fx-text-1 underline-offset-2 transition-colors duration-150 hover:text-fx-brand-magenta hover:underline"
              >
                {utmAberto ? 'Esconder parâmetros UTM' : 'Preencher parâmetros UTM'}
              </button>
              {/* Escondido por `hidden`, e não desmontado. Os campos continuam
                  no formulário nos dois estados, o que resolve as duas coisas
                  de uma vez: recolher não apaga os UTM que o cadastro público
                  gravou, e não descarta o que a pessoa acabou de digitar.
                  Trocar os campos por `<input type="hidden">` com o valor do
                  servidor fazia exatamente isso — abrir, editar, recolher,
                  salvar, e a edição sumia em silêncio. `hidden` também tira o
                  bloco da árvore de acessibilidade enquanto está fechado. */}
              <div id="campos-utm" className="mt-3 grid gap-3" hidden={!utmAberto}>
                {utms.map((u) => (
                  <Campo
                    key={u.campo}
                    id={u.campo}
                    name={u.campo}
                    rotulo={u.rotulo}
                    defaultValue={u.valor}
                    maxLength={LIMITE_UTM}
                    erro={estado.campos?.[u.campo] ?? null}
                  />
                ))}
              </div>
            </div>
          </fieldset>

          <Resposta
            estado={estado}
            textoSalvo="Origem gravada."
            textoSemMudanca="A origem já estava assim. Nada foi alterado."
          />

          <Botao type="submit" variante="neutro" carregando={enviando} rotuloCarregando="Gravando">
            Gravar origem
          </Botao>
        </form>
      ) : (
        <Fechado>
          Registrar origem exige a permissão de editar interessados, que o seu perfil não tem. A
          origem registrada é {canalOrigemRotulo(origem?.canal).toLowerCase()}.
        </Fechado>
      )}
    </Controle>
  );
}

// ---------------------------------------------------------------------------
// Promover a cliente
// ---------------------------------------------------------------------------

/**
 * O controle que faz a carteira de clientes existir (tarefa 3.9c, D-180).
 *
 * **Ele só se desenha quando tem o que dizer**: cadastro em "Ganho", ou empresa
 * que já tem ficha de cliente. Nas outras etapas o cartão seria um lembrete de
 * algo que ninguém pode fazer ainda, numa coluna que já tem cinco controles — e
 * o controle de etapa, logo abaixo, é quem ensina o caminho até "Ganho".
 *
 * Duas frases carregam o peso da tarefa, e as duas precisam estar antes do
 * clique: **o que a promoção copia** e **o que ela não faz**. A segunda é a
 * regra inegociável da seção 2 — cadastro não é contratação, e promover não
 * libera acesso nenhum (D-166). Quem clica aqui esperando "liberar o cliente"
 * precisa descobrir isso lendo, não esperando.
 *
 * A confirmação em dois passos é a mesma da desativação de tipo de documento:
 * promover não se desfaz. Não existe "despromover", porque a ficha passa a ser
 * a verdade cadastral da empresa, e o que vier depois é correção lá.
 */
function ControlePromocao({
  ficha,
  acao,
  tokenCsrf,
  pode,
  verClientes,
}: {
  ficha: FichaInteressado;
  acao: AcaoControle;
  tokenCsrf: string;
  pode: boolean;
  verClientes: boolean;
}) {
  const { estado, enviando, enviar } = useControle(acao, tokenCsrf, ficha.id);
  const [confirmando, setConfirmando] = React.useState(false);
  const promovidaEm = ficha.empresaPromovidaEm;
  const ganho = ficha.status === 'GANHO';

  /**
   * Depois de gravar, o passo de confirmação volta ao início.
   *
   * Sem isto o cartão relido mostraria "Confirmar a promoção" sobre uma empresa
   * que já foi promovida — o mesmo defeito dos rádios do controle de etapa
   * (D-123), medido no navegador: estado local sobrevive à releitura.
   */
  React.useEffect(() => {
    if (promovidaEm) setConfirmando(false);
  }, [promovidaEm]);

  // Nada a dizer: nem é ganho, nem é cliente. O cartão não existe.
  if (!ganho && !promovidaEm) return null;

  function corpo() {
    if (promovidaEm) {
      return (
        <div className="space-y-3">
          <p className="text-[13px] leading-[18px] text-fx-text-1">
            Esta empresa tem ficha de cliente desde {dataBR(promovidaEm)}.
            {ficha.empresaPromovidaDeOutroCadastro
              ? ' Ela foi criada a partir de outro cadastro da mesma empresa, então os dados deste cadastro não foram copiados para lá.'
              : ' O cadastro, o endereço, o representante e os contatos deste cadastro foram copiados para ela.'}
          </p>
          {verClientes ? (
            <Link
              href={`/admin/clientes/${ficha.organizationId}`}
              className={cn(LINK, 'inline-flex min-h-9 items-center gap-1.5 text-[13px]')}
            >
              Abrir a ficha do cliente
              <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </Link>
          ) : (
            <p className="text-[12px] leading-[18px] text-fx-text-2">
              Abrir a ficha de cliente exige a permissão de ver clientes, que o seu perfil não tem.
            </p>
          )}
        </div>
      );
    }

    if (!pode) {
      return (
        <Fechado>
          Promover a cliente exige a permissão de editar clientes, que o seu perfil não tem. Este
          cadastro está ganho e espera a promoção de quem a tenha.
        </Fechado>
      );
    }

    return (
      <form onSubmit={enviar} noValidate className="space-y-3.5">
        <div className={cn(CAIXA, 'space-y-2 p-3')}>
          <p className="text-[13px] font-semibold leading-[18px] text-fx-text-1">A promoção copia para a ficha</p>
          <ul className="space-y-1 text-[12px] leading-[18px] text-fx-text-1">
            <li>o cadastro, o endereço e o representante desta empresa;</li>
            <li>
              {ficha.contatos.length === 0
                ? 'nenhum contato: este cadastro não tem contato registrado;'
                : `${ficha.contatos.length === 1 ? 'o contato' : `os ${ficha.contatos.length} contatos`} do cadastro;`}
            </li>
            <li>a data de hoje, como “cliente desde”.</li>
          </ul>
        </div>

        {/* A regra inegociável da seção 2, dita onde ela é mais fácil de
            confundir. Não é rodapé jurídico: é o que separa este botão de
            "liberar o cliente no sistema". */}
        <p className="text-[12px] leading-[18px] text-fx-text-1">
          <span className="font-semibold">Não libera acesso nenhum.</span> A empresa continua
          em “Prospect” e os usuários dela não entram no sistema de leilões: isso depende de
          contrato formalizado e de provisionamento.
        </p>

        {confirmando ? (
          <div className="space-y-3">
            <p className="text-[12px] font-medium leading-[18px] text-fx-warn-strong">
              A promoção não se desfaz: a partir dela, a ficha de cliente é a verdade cadastral
              desta empresa.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Botao type="submit" variante="navy" carregando={enviando} rotuloCarregando="Promovendo">
                Confirmar a promoção
              </Botao>
              <Botao type="button" variante="fantasma" onClick={() => setConfirmando(false)}>
                Cancelar
              </Botao>
            </div>
          </div>
        ) : (
          // `navy`: o primário da ficha é "Mover de etapa", como no canvas.
          <Botao type="button" variante="navy" onClick={() => setConfirmando(true)}>
            <Building2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            Promover a cliente
          </Botao>
        )}
      </form>
    );
  }

  return (
    <Controle
      titulo="Ficha de cliente"
      descricao={
        promovidaEm
          ? 'O registro cadastral desta empresa como cliente da Flex.'
          : 'Ganhar o negócio é a decisão comercial; a ficha de cliente é o registro dela.'
      }
    >
      {/* A resposta fica **fora** de `corpo()`, e é o único controle da ficha
          em que isso é necessário: a gravação que dá certo troca o corpo
          inteiro — o formulário some e entra o bloco "já é cliente". Com o
          aviso dentro do formulário, ele era desmontado junto, e quem clicava
          via o cartão mudar de forma sem nunca ler "promovida" nem a frase de
          que nenhum acesso foi liberado. Medido no navegador; é o mesmo
          defeito de D-141 e D-160, pela terceira vez. */}
      <div className="space-y-3.5">
        <Resposta
          estado={estado}
          textoSalvo="Empresa promovida a cliente. A ficha de cliente já existe."
          textoSemMudanca="Nada mudou nesta empresa."
        />
        {corpo()}
      </div>
    </Controle>
  );
}

/**
 * Os controles comerciais da ficha.
 *
 * Formulários independentes, e não um só com vários blocos: cada um grava
 * uma coisa, tem a sua permissão e a sua resposta. Um formulário único faria o
 * erro de um campo barrar a gravação dos outros dois, e obrigaria quem só quer
 * classificar a reenviar origem e responsável junto.
 */
export function ControlesInteressado({
  ficha,
  responsaveis,
  motivosDePerda,
  hoje,
  tokenCsrf,
  acoes,
  permissoes,
  propostas,
}: ControlesInteressadoProps) {
  return (
    <div className="space-y-4">
      {/* Promover vem antes de tudo, e só aparece em cadastro ganho ou já
          promovido: naquele momento é a única coisa que falta fazer, e deixá-la
          no fim da coluna, abaixo de cinco cartões, é esconder o passo que faz
          a carteira de clientes existir. */}
      <ControlePromocao
        ficha={ficha}
        acao={acoes.promover}
        tokenCsrf={tokenCsrf}
        pode={permissoes.promover}
        verClientes={permissoes.verClientes}
      />
      {/* Etapa depois: é o controle que a pessoa veio usar no resto do ciclo.
          Classificação e origem alimentam relatório; etapa é a decisão
          comercial. */}
      <ControleEtapa
        ficha={ficha}
        motivosDePerda={motivosDePerda}
        acao={acoes.moverEtapa}
        tokenCsrf={tokenCsrf}
        pode={permissoes.editar}
      />
      <ControlePrevisao
        ficha={ficha}
        hoje={hoje}
        acao={acoes.definirPrevisao}
        tokenCsrf={tokenCsrf}
        pode={permissoes.editar}
      />
      <ControleClassificacao
        ficha={ficha}
        acao={acoes.classificar}
        tokenCsrf={tokenCsrf}
        pode={permissoes.editar}
      />
      <ControleResponsavel
        ficha={ficha}
        responsaveis={responsaveis}
        acao={acoes.atribuir}
        tokenCsrf={tokenCsrf}
        pode={permissoes.atribuir}
      />
      {/* Proposta vem depois de etapa e antes de classificação e origem: ela é
          a decisão comercial seguinte à etapa, e as duas últimas alimentam
          relatório. */}
      <ControleProposta
        ficha={ficha}
        propostas={propostas}
        acao={acoes.criarProposta}
        tokenCsrf={tokenCsrf}
        pode={permissoes.propor}
        vePreco={permissoes.verPrecos}
      />
      <ControleOrigem
        ficha={ficha}
        acao={acoes.registrarOrigem}
        tokenCsrf={tokenCsrf}
        pode={permissoes.editar}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Montar proposta (tarefa 3.11b)
// ---------------------------------------------------------------------------

/**
 * O ponto de partida da proposta, na ficha do cadastro que a origina.
 *
 * Aqui, e não numa tela própria de "nova proposta", porque proposta nasce de
 * uma negociação concreta: a empresa, o cadastro e o histórico estão nesta
 * página, e uma tela separada começaria pedindo de novo qual empresa é.
 *
 * ---------------------------------------------------------------------------
 * A lista existe para a proposta não ficar inalcançável
 * ---------------------------------------------------------------------------
 * O construtor abre por id (`/admin/propostas/<id>`) e não há lista geral de
 * propostas até a tarefa 3.12. Sem as linhas abaixo, quem criasse uma proposta
 * e saísse da tela não teria caminho de volta — ela existiria no banco e em
 * lugar nenhum da interface. É por isso que a lista vem **antes** do
 * formulário: na segunda visita, continuar é mais comum que começar.
 *
 * Criar leva direto ao construtor. A pessoa pediu uma proposta; fazê-la
 * procurar na lista a proposta que ela acabou de criar seria devolver trabalho.
 */
function ControleProposta({
  ficha,
  propostas,
  acao,
  tokenCsrf,
  pode,
  vePreco,
}: {
  ficha: FichaInteressado;
  propostas: readonly PropostaDoLead[];
  acao: AcaoProposta;
  tokenCsrf: string;
  /** `proposta.editar`. Sem ela o cartão lista e não cria. */
  pode: boolean;
  /** `preco.ler` **e** `proposta.ler`: sem as duas a lista não mostra valor. */
  vePreco: boolean;
}) {
  const [estado, setEstado] = React.useState<EstadoProposta>(ESTADO_PROPOSTA_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const [gravacoes, setGravacoes] = React.useState(0);
  const formulario = React.useRef<HTMLFormElement>(null);
  const roteador = useRouter();

  // Os três estados em que propor é erro de quem clicou: rascunho é formulário
  // que a empresa nem terminou, e perdido e arquivado são negociação encerrada.
  // Todos os outros são negociação em algum ponto, e propor é justamente o que
  // faz o cadastro andar.
  const negociavel =
    ficha.status !== 'RASCUNHO' && ficha.status !== 'PERDIDO' && ficha.status !== 'ARQUIVADO';

  async function enviar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    setEnviando(true);

    const dados = new FormData(evento.currentTarget);
    dados.set('_csrf', tokenCsrf);
    dados.set(CAMPO_NOVA_PROPOSTA.lead, ficha.id);

    try {
      const resposta = (await acao(estado, dados)) ?? { salvo: true, tentativa: Date.now() };
      setEstado(resposta);
      setEnviando(false);
      if (resposta.salvo) setGravacoes((n) => n + 1);

      const recusado = resposta.campos ? Object.keys(resposta.campos)[0] : null;
      if (recusado) {
        const campo = formulario.current?.querySelector<HTMLElement>(`[name="${recusado}"]`);
        campo?.focus();
        campo?.scrollIntoView({ block: 'center' });
      }

      // Criou: vai para o construtor. `push` e não `refresh`, porque o trabalho
      // continua lá — a ficha não tem nada novo a mostrar além da linha que a
      // navegação já deixa para trás.
      if (resposta.salvo && resposta.propostaId) {
        roteador.push(`/admin/propostas/${resposta.propostaId}`);
        return;
      }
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

  function corpo() {
    if (!vePreco) {
      return (
        <p className="text-[13px] leading-[18px] text-fx-text-2">
          Proposta carrega valor em toda linha, e o seu perfil não inclui as permissões de ver
          propostas e preços. Fale com um administrador master.
        </p>
      );
    }

    return (
      <div className="space-y-3.5">
        {propostas.length > 0 ? (
          <ul className="divide-y divide-fx-border overflow-hidden rounded-fx-md border border-fx-border">
            {propostas.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/admin/propostas/${p.id}`}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2.5 transition-colors duration-150 hover:bg-fx-surface-hover"
                >
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold leading-[18px] text-fx-text-1 [overflow-wrap:anywhere]">
                      {p.titulo}
                    </span>
                    <span className="mt-0.5 block font-mono text-[12px] leading-4 tabular-nums text-fx-text-2">
                      {p.codigo}
                      {p.versao === null ? '' : ` · versão ${p.versao}`}
                      {p.congelada ? ' · congelada' : ''}
                    </span>
                  </span>
                  {/* Os dois valores somam ~250 px contra ~230 px úteis em
                      320 px: sem `basis-full` o par forçava a rolagem
                      horizontal do documento, porque nada acima recorta. */}
                  <span className="basis-full text-[12px] leading-4 tabular-nums text-fx-text-1 sm:basis-auto sm:shrink-0">
                    {formatarReais(p.unicaCentavos)} único · {formatarReais(p.mensalCentavos)}/mês
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}

        {!pode ? (
          <p className="text-[13px] leading-[18px] text-fx-text-2">
            Montar proposta exige a permissão de editar propostas, que o seu perfil não tem.
            {propostas.length === 0 ? ' Este cadastro ainda não tem nenhuma.' : ''}
          </p>
        ) : !negociavel ? (
          <p className="text-[13px] leading-[18px] text-fx-text-2">
            Cadastro em “{rotuloInterno(ficha.status)}” não recebe proposta. Reabra o cadastro
            pelo controle de etapa antes de montar uma.
          </p>
        ) : (
          <form ref={formulario} onSubmit={enviar} noValidate className="space-y-3.5">
            <fieldset disabled={enviando}>
              <legend className="sr-only">Nova proposta</legend>
              <Campo
                key={`proposta-titulo-${gravacoes}`}
                id="nova-proposta-titulo"
                name={CAMPO_NOVA_PROPOSTA.titulo}
                rotulo="Título da proposta"
                maxLength={LIMITE_TITULO_PROPOSTA}
                ajuda="É por ele que a proposta é reconhecida. O número é gerado pelo sistema."
                erro={estado.campos?.[CAMPO_NOVA_PROPOSTA.titulo] ?? null}
              />
            </fieldset>

            {estado.erro ? (
              <Aviso tom="erro" urgente key={estado.tentativa}>
                {estado.erro}
              </Aviso>
            ) : null}

            {/* Neutro, como no canvas: o primário da ficha é "Mover de etapa". */}
            <Botao type="submit" variante="neutro" carregando={enviando} rotuloCarregando="Criando">
              <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
              Montar proposta
            </Botao>

            <p className="text-[12px] leading-[18px] text-fx-text-2">
              A proposta nasce em rascunho, com a versão 1 aberta. Nada é enviado à empresa neste
              passo.
            </p>
          </form>
        )}
      </div>
    );
  }

  return (
    <Controle
      titulo="Propostas"
      descricao="Implantação, mensalidade, módulos, prazo, fidelidade e escopo desta negociação."
    >
      {corpo()}
    </Controle>
  );
}
