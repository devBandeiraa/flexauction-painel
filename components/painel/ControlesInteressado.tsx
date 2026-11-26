'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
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
  type ClassificacaoLead,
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
import type { FichaInteressado } from '@/lib/crm/ficha-interessado';

export type AcaoControle = (
  anterior: EstadoControleLead,
  dados: FormData,
) => Promise<EstadoControleLead>;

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
  };
  /** O que o papel desta sessão pode fazer. Controle fechado diz por quê. */
  permissoes: { editar: boolean; atribuir: boolean };
};

const PONTO_CLASSIFICACAO: Record<ClassificacaoLead, string> = {
  QUENTE: 'bg-danger',
  MORNO: 'bg-warning',
  FRIO: 'bg-info',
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

/** Moldura de um controle: título, descrição curta e corpo. */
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
    <section className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <h2 className="text-[0.9375rem] font-semibold text-ink">{titulo}</h2>
      <p className="mt-0.5 text-xs leading-relaxed text-muted">{descricao}</p>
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
      <Aviso tom="sucesso" key={estado.tentativa}>
        {textoSalvo}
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
  return <p className="text-[0.8125rem] leading-relaxed text-muted">{children}</p>;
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
          className="space-y-2.5 [&_label]:-my-1 [&_label]:py-1.5"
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
            <span className="text-muted">Manter em “{rotuloInterno(ficha.status)}”</span>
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
              <span className="block text-xs text-muted">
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
          <div className="space-y-3.5 rounded-md border border-line bg-surface-sunken/50 p-3">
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
          <p className="text-xs leading-relaxed text-ink-soft">
            Reabrir apaga o motivo de perda registrado neste cadastro. Ele continua legível na
            trilha de auditoria.
          </p>
        ) : null}

        {estado.campos?.[CAMPO_FUNIL.destino] ? (
          <p className="text-xs font-medium text-danger" key={estado.tentativa}>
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
        <p className="mb-3.5 text-[0.8125rem] leading-relaxed text-ink-soft">
          <span className="text-muted">Perdido por</span> {ficha.motivoPerda.nome}
          {ficha.motivoPerda.ativo ? null : (
            <span className="text-muted"> (motivo fora do catálogo)</span>
          )}
          {ficha.motivoPerda.detalhe ? (
            <span className="mt-1 block break-words text-muted">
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
            <p className="text-xs leading-relaxed text-warning">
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
                    className={cn('h-2 w-2 shrink-0 rounded-full', PONTO_CLASSIFICACAO[valor])}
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
            <p className="text-xs font-medium text-danger" key={estado.tentativa}>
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
            <div className="rounded-md border border-line bg-surface-sunken/50 p-3">
              <button
                type="button"
                onClick={() => setUtmAberto((v) => !v)}
                aria-expanded={utmAberto}
                aria-controls="campos-utm"
                // `py-2 -my-1.5`: o botão de texto nasce com 16 px de altura, e
                // dedo não acerta 16 px. O padding sobe o alvo para 32 px sem
                // abrir buraco no cartão.
                className="-my-1.5 py-2 text-xs font-medium text-ink-soft underline-offset-4 transition-colors hover:text-ink hover:underline"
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

/**
 * Os três controles comerciais da ficha.
 *
 * Três formulários independentes, e não um só com três blocos: cada um grava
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
}: ControlesInteressadoProps) {
  return (
    <div className="space-y-4">
      {/* Etapa primeiro: é o controle que a pessoa veio usar. Classificação e
          origem alimentam relatório; etapa é a decisão comercial. */}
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
      <ControleOrigem
        ficha={ficha}
        acao={acoes.registrarOrigem}
        tokenCsrf={tokenCsrf}
        pode={permissoes.editar}
      />
    </div>
  );
}
