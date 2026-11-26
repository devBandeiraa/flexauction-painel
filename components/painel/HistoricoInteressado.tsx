'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import {
  CalendarClock,
  ChevronDown,
  ListChecks,
  Phone,
  StickyNote,
  Trash2,
} from 'lucide-react';
import { Botao } from '@/components/ui/Botao';
import { Aviso } from '@/components/ui/Aviso';
import { Campo } from '@/components/ui/Campo';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { Selecao } from '@/components/ui/Selecao';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { cn } from '@/lib/utils';
import { dataHoraBR } from '@/lib/dominio/formato';
import {
  CANAIS_INTERACAO,
  LIMITE_ASSUNTO,
  LIMITE_DESCRICAO,
  LIMITE_HISTORICO,
  LIMITE_MOTIVO,
  TIPOS_INTERACAO,
  canalRotulo,
  tipoInteracaoRotulo,
  type StatusTarefa,
  type TipoInteracao,
} from '@/lib/dominio/crm';
import {
  CAMPO_INTERACAO,
  ESTADO_CONTROLE_INICIAL,
  type EstadoControleLead,
} from '@/lib/crm/estados';
import type { LinhaInteracao, ResumoInteracoes } from '@/lib/crm/interacoes';

export type AcaoInteracao = (
  anterior: EstadoControleLead,
  dados: FormData,
) => Promise<EstadoControleLead>;

export type HistoricoInteressadoProps = {
  leadId: string;
  historico: readonly LinhaInteracao[];
  resumo: ResumoInteracoes;
  responsaveis: readonly { id: string; nome: string }[];
  tokenCsrf: string;
  acoes: {
    registrar: AcaoInteracao;
    mudarStatus: AcaoInteracao;
    excluir: AcaoInteracao;
  };
  /** Sem `lead.editar` o histórico é só leitura, e a tela diz por quê. */
  podeEditar: boolean;
};

const ICONE: Record<TipoInteracao, typeof Phone> = {
  CONTATO: Phone,
  REUNIAO: CalendarClock,
  NOTA: StickyNote,
  TAREFA: ListChecks,
};

const TOM_TAREFA: Record<StatusTarefa, TomEtiqueta> = {
  ABERTA: 'alerta',
  CONCLUIDA: 'sucesso',
  CANCELADA: 'neutro',
};

const ROTULO_TAREFA: Record<StatusTarefa, string> = {
  ABERTA: 'Tarefa aberta',
  CONCLUIDA: 'Tarefa concluída',
  CANCELADA: 'Tarefa cancelada',
};

/**
 * Hora local do navegador em `datetime-local`, para o campo nascer preenchido.
 *
 * `toISOString()` não serve: ele devolve UTC, e o campo entenderia como hora
 * local — num fuso de -03:00, "agora" apareceria três horas no futuro, que é
 * exatamente o valor que o servidor recusa.
 */
function paraCampoLocal(data: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${data.getFullYear()}-${p(data.getMonth() + 1)}-${p(data.getDate())}T${p(data.getHours())}:${p(data.getMinutes())}`;
}

/**
 * `datetime-local` → ISO com fuso, feito no navegador.
 *
 * O campo entrega `2026-11-26T14:30`, sem fuso. Mandado assim, quem interpreta
 * é o `new Date` do **servidor**, no fuso do servidor — e aí "14:30 aqui" vira
 * outra hora lá. A conversão acontece no cliente, que é o único lugar que sabe
 * em que fuso a pessoa está.
 */
function paraIso(valorLocal: string): string {
  if (valorLocal === '') return '';
  const data = new Date(valorLocal);
  return Number.isNaN(data.getTime()) ? valorLocal : data.toISOString();
}

/** Campos que o navegador entrega sem fuso e que viajam convertidos. */
const CAMPOS_DE_DATA = [CAMPO_INTERACAO.ocorridaEm, CAMPO_INTERACAO.agendadaEm] as const;

/**
 * O envio de uma ação do histórico: estado, bloqueio de clique repetido,
 * conversão das datas e releitura.
 *
 * Mesma costura de `ControlesInteressado`: a ação devolve o estado, a tela
 * mostra, e `router.refresh()` relê o servidor quando a gravação passa.
 */
function useAcao(acao: AcaoInteracao, tokenCsrf: string, leadId: string) {
  const [estado, setEstado] = React.useState<EstadoControleLead>(ESTADO_CONTROLE_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const roteador = useRouter();

  async function enviar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    setEnviando(true);

    const dados = new FormData(evento.currentTarget);
    dados.set('_csrf', tokenCsrf);
    dados.set(CAMPO_INTERACAO.lead, leadId);
    for (const campo of CAMPOS_DE_DATA) {
      const valor = dados.get(campo);
      if (typeof valor === 'string' && valor !== '') dados.set(campo, paraIso(valor));
    }

    try {
      const resposta = await acao(estado, dados);
      setEstado(resposta ?? { salvo: true, tentativa: Date.now() });
      setEnviando(false);
      if (!resposta || resposta.salvo) roteador.refresh();
      return resposta ?? { salvo: true };
    } catch {
      setEstado({
        erro:
          'A requisição não chegou ao servidor: a conexão falhou no caminho. Confira a internet e ' +
          'tente de novo — nada foi gravado.',
        tentativa: Date.now(),
      });
      setEnviando(false);
      return null;
    }
  }

  return { estado, enviando, enviar, limpar: () => setEstado(ESTADO_CONTROLE_INICIAL) };
}

/** Resposta do servidor, logo acima do botão que a provocou. */
function Resposta({
  estado,
  textoSalvo,
}: {
  estado: EstadoControleLead;
  textoSalvo: string;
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
        A requisição passou e nada mudou: o valor enviado já era o que estava gravado.
      </Aviso>
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// Registro
// ---------------------------------------------------------------------------

/** O que cada tipo pede. Espelha as regras de `lib/crm/interacoes.ts`. */
const PEDE: Record<
  TipoInteracao,
  { canal: 'exigido' | 'opcional' | 'nenhum'; ocorrida: boolean; agendada: 'exigida' | 'prazo' | 'nenhuma'; responsavel: boolean }
> = {
  CONTATO: { canal: 'exigido', ocorrida: true, agendada: 'nenhuma', responsavel: false },
  REUNIAO: { canal: 'opcional', ocorrida: true, agendada: 'exigida', responsavel: false },
  NOTA: { canal: 'nenhum', ocorrida: false, agendada: 'nenhuma', responsavel: false },
  TAREFA: { canal: 'nenhum', ocorrida: false, agendada: 'prazo', responsavel: true },
};

const AJUDA_DO_TIPO: Record<TipoInteracao, string> = {
  CONTATO: 'Uma conversa que já aconteceu: ligação, e-mail, WhatsApp, visita.',
  REUNIAO: 'Um encontro com hora marcada. Se já aconteceu, diga também quando foi.',
  NOTA: 'Registro interno, sem interlocutor do outro lado. Fica com a hora de agora.',
  TAREFA: 'Algo a fazer, com prazo e responsável. Nasce aberta.',
};

function FormularioRegistro({
  leadId,
  acao,
  tokenCsrf,
  responsaveis,
}: {
  leadId: string;
  acao: AcaoInteracao;
  tokenCsrf: string;
  responsaveis: readonly { id: string; nome: string }[];
}) {
  const { estado, enviando, enviar } = useAcao(acao, tokenCsrf, leadId);
  const [tipo, setTipo] = React.useState<TipoInteracao>('CONTATO');
  const formulario = React.useRef<HTMLFormElement>(null);
  const pede = PEDE[tipo];
  const campos = estado.campos ?? {};

  // A hora de agora é calculada depois da hidratação: no servidor ela seria a
  // hora do servidor, e o HTML entregue discordaria do que o navegador mostra.
  const [agoraLocal, setAgoraLocal] = React.useState('');
  React.useEffect(() => setAgoraLocal(paraCampoLocal(new Date())), []);

  async function aoEnviar(evento: React.FormEvent<HTMLFormElement>) {
    const resposta = await enviar(evento);
    // Limpa só quando gravou: com erro, o que a pessoa escreveu continua na
    // tela para ela corrigir em vez de digitar de novo.
    if (resposta?.salvo) {
      formulario.current?.reset();
      setAgoraLocal(paraCampoLocal(new Date()));
    }
  }

  return (
    <form ref={formulario} onSubmit={aoEnviar} noValidate className="space-y-4 px-4 py-4">
      <input type="hidden" name="_csrf" value={tokenCsrf} />
      <input type="hidden" name={CAMPO_INTERACAO.lead} value={leadId} />

      <fieldset>
        <legend className="text-[0.8125rem] font-medium text-ink">O que você está registrando</legend>
        {/* Quatro opções lado a lado em vez de `<select>`: a escolha muda os
            campos abaixo, e esconder as alternativas atrás de um toque faria a
            pessoa abrir a lista só para descobrir o que existe. */}
        <div className="mt-2 flex flex-wrap gap-2">
          {TIPOS_INTERACAO.map((valor) => {
            const Icone = ICONE[valor];
            const escolhido = tipo === valor;
            return (
              <label
                key={valor}
                className={cn(
                  'inline-flex min-h-[2.5rem] cursor-pointer items-center gap-2 rounded-md border px-3 py-2',
                  'text-[0.8125rem] font-medium transition-[background-color,border-color,color] duration-150 ease-out',
                  'focus-within:ring-4 focus-within:ring-coral/20',
                  escolhido
                    ? 'border-coral-deep bg-coral-deep text-white'
                    : 'border-line-strong bg-surface text-ink-soft hover:border-ink/25 hover:bg-surface-sunken',
                )}
              >
                <input
                  type="radio"
                  name={CAMPO_INTERACAO.tipo}
                  value={valor}
                  checked={escolhido}
                  onChange={() => setTipo(valor)}
                  className="sr-only"
                />
                <Icone className="h-4 w-4 shrink-0" aria-hidden="true" />
                {tipoInteracaoRotulo(valor)}
              </label>
            );
          })}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted">{AJUDA_DO_TIPO[tipo]}</p>
      </fieldset>

      <Campo
        id="interacao-assunto"
        name={CAMPO_INTERACAO.assunto}
        rotulo="Assunto"
        maxLength={LIMITE_ASSUNTO}
        required
        erro={campos[CAMPO_INTERACAO.assunto]}
        ajuda="Uma linha: é o que aparece na lista do histórico."
      />

      <div className="grid gap-4 sm:grid-cols-2">
        {pede.canal !== 'nenhum' ? (
          <Selecao
            id="interacao-canal"
            name={CAMPO_INTERACAO.canal}
            rotulo={pede.canal === 'exigido' ? 'Como foi feito' : 'Como vai ser'}
            vazio={pede.canal === 'exigido' ? 'Escolha o canal' : 'Não informado'}
            opcoes={CANAIS_INTERACAO.map((c) => ({ valor: c, rotulo: canalRotulo(c) }))}
            erro={campos[CAMPO_INTERACAO.canal]}
          />
        ) : null}

        {pede.ocorrida ? (
          <Campo
            id="interacao-ocorrida"
            name={CAMPO_INTERACAO.ocorridaEm}
            type="datetime-local"
            rotulo={tipo === 'REUNIAO' ? 'Já aconteceu em' : 'Quando foi'}
            defaultValue={tipo === 'CONTATO' ? agoraLocal : ''}
            max={agoraLocal || undefined}
            erro={campos[CAMPO_INTERACAO.ocorridaEm]}
            ajuda={tipo === 'REUNIAO' ? 'Deixe em branco se ainda não aconteceu.' : undefined}
          />
        ) : null}

        {pede.agendada !== 'nenhuma' ? (
          <Campo
            id="interacao-agendada"
            name={CAMPO_INTERACAO.agendadaEm}
            type="datetime-local"
            rotulo={pede.agendada === 'exigida' ? 'Marcada para' : 'Prazo'}
            required={pede.agendada === 'exigida'}
            erro={campos[CAMPO_INTERACAO.agendadaEm]}
            ajuda={pede.agendada === 'prazo' ? 'Opcional.' : undefined}
          />
        ) : null}

        {pede.responsavel ? (
          <Selecao
            id="interacao-responsavel"
            name={CAMPO_INTERACAO.tarefaResponsavel}
            rotulo="Responsável pela tarefa"
            vazio="Ninguém ainda"
            opcoes={responsaveis.map((r) => ({ valor: r.id, rotulo: r.nome }))}
            erro={campos[CAMPO_INTERACAO.tarefaResponsavel]}
            ajuda={
              responsaveis.length === 0
                ? 'Nenhuma pessoa da equipe comercial está ativa no sistema.'
                : undefined
            }
          />
        ) : null}
      </div>

      <AreaTexto
        id="interacao-descricao"
        name={CAMPO_INTERACAO.descricao}
        rotulo="Descrição"
        rows={3}
        maxLength={LIMITE_DESCRICAO}
        erro={campos[CAMPO_INTERACAO.descricao]}
        ajuda="Opcional. O que foi dito, o que ficou combinado, o que precisa de atenção."
      />

      <Resposta estado={estado} textoSalvo="Registrado no histórico." />

      <Botao type="submit" carregando={enviando} rotuloCarregando="Registrando">
        Registrar no histórico
      </Botao>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Uma linha do histórico
// ---------------------------------------------------------------------------

/** Acima disto, a descrição vem recolhida com um botão para abrir. */
const CARACTERES_ANTES_DE_RECOLHER = 320;

/**
 * As datas da linha, cada uma dizendo o que é.
 *
 * Sem o rótulo, "Tarefa · 28/11/2026 às 08:43" não diz se aquilo é o prazo, a
 * conclusão ou a hora em que a linha foi criada — e as três são leituras
 * diferentes do mesmo registro. Medido no navegador: era o que a lista mostrava
 * para toda tarefa cujo prazo é o instante de ordenação.
 */
function datasDaLinha(linha: LinhaInteracao): Array<{ rotulo: string; quando: string }> {
  const datas: Array<{ rotulo: string; quando: string }> = [];

  if (linha.tipo === 'TAREFA') {
    if (linha.concluidaEm) datas.push({ rotulo: 'concluída em', quando: linha.concluidaEm });
    if (linha.agendadaEm) datas.push({ rotulo: 'prazo', quando: linha.agendadaEm });
    if (datas.length === 0) datas.push({ rotulo: 'registrada em', quando: linha.criadoEm });
    return datas;
  }

  if (linha.tipo === 'REUNIAO') {
    if (linha.ocorridaEm) datas.push({ rotulo: 'realizada em', quando: linha.ocorridaEm });
    if (linha.agendadaEm && linha.agendadaEm !== linha.ocorridaEm) {
      datas.push({ rotulo: 'marcada para', quando: linha.agendadaEm });
    }
    return datas;
  }

  // Contato e nota têm um instante só, e ele é óbvio pelo tipo.
  return [{ rotulo: '', quando: linha.ocorridaEm ?? linha.criadoEm }];
}

function LinhaDoHistorico({
  linha,
  leadId,
  tokenCsrf,
  acoes,
  podeEditar,
}: {
  linha: LinhaInteracao;
  leadId: string;
  tokenCsrf: string;
  acoes: HistoricoInteressadoProps['acoes'];
  podeEditar: boolean;
}) {
  const Icone = ICONE[linha.tipo];
  const status = useAcao(acoes.mudarStatus, tokenCsrf, leadId);
  const exclusao = useAcao(acoes.excluir, tokenCsrf, leadId);
  const [aberta, setAberta] = React.useState(false);
  const [excluindo, setExcluindo] = React.useState(false);

  const longa = (linha.descricao?.length ?? 0) > CARACTERES_ANTES_DE_RECOLHER;
  const idDescricao = `descricao-${linha.id}`;

  return (
    <li className="px-4 py-3.5">
      <div className="flex items-start gap-3">
        <span
          className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-surface-sunken text-muted"
          aria-hidden="true"
        >
          <Icone className="h-3.5 w-3.5" />
        </span>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <p className="min-w-0 break-words text-[0.9375rem] font-medium leading-snug text-ink">
              {linha.assunto}
            </p>
            {linha.tarefaStatus ? (
              <Etiqueta tom={TOM_TAREFA[linha.tarefaStatus]} className="shrink-0">
                {ROTULO_TAREFA[linha.tarefaStatus]}
              </Etiqueta>
            ) : null}
          </div>

          {/* Uma linha de metadado, separada por ponto: tipo, canal, quando,
              quem registrou, responsável. Tudo que a pessoa precisa para
              localizar o registro, sem virar tabela. */}
          <p className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted">
            <span>{tipoInteracaoRotulo(linha.tipo)}</span>
            {linha.canal ? <span>· {canalRotulo(linha.canal)}</span> : null}
            {datasDaLinha(linha).map(({ rotulo, quando }) => (
              <span key={rotulo + quando} className="tabular-nums">
                · {rotulo ? `${rotulo} ` : ''}
                {dataHoraBR(quando)}
              </span>
            ))}
            <span className="min-w-0 break-words">· por {linha.registradaPorNome}</span>
            {linha.tarefaResponsavelNome ? (
              <span className="min-w-0 break-words">
                · para {linha.tarefaResponsavelNome}
              </span>
            ) : null}
          </p>

          {linha.descricao ? (
            <div>
              <p
                id={idDescricao}
                className={cn(
                  'whitespace-pre-line break-words text-[0.8125rem] leading-relaxed text-ink-soft',
                  longa && !aberta && 'line-clamp-3',
                )}
              >
                {linha.descricao}
              </p>
              {longa ? (
                <button
                  type="button"
                  onClick={() => setAberta((v) => !v)}
                  aria-expanded={aberta}
                  aria-controls={idDescricao}
                  className="mt-1 inline-flex min-h-8 items-center gap-1 rounded text-xs font-medium text-ink-soft underline-offset-4 transition-colors hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20"
                >
                  <ChevronDown
                    className={cn(
                      'h-3.5 w-3.5 transition-transform duration-150 ease-out',
                      aberta && 'rotate-180',
                    )}
                    aria-hidden="true"
                  />
                  {aberta ? 'Recolher' : 'Ler tudo'}
                </button>
              ) : null}
            </div>
          ) : null}

          {podeEditar ? (
            <div className="space-y-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                {linha.tarefaStatus === 'ABERTA' ? (
                  <>
                    <FormularioStatus
                      acao={status}
                      interacaoId={linha.id}
                      status="CONCLUIDA"
                      rotulo="Concluir"
                      tokenCsrf={tokenCsrf}
                      leadId={leadId}
                    />
                    <FormularioStatus
                      acao={status}
                      interacaoId={linha.id}
                      status="CANCELADA"
                      rotulo="Cancelar tarefa"
                      tokenCsrf={tokenCsrf}
                      leadId={leadId}
                    />
                  </>
                ) : null}
                {linha.tarefaStatus === 'CONCLUIDA' || linha.tarefaStatus === 'CANCELADA' ? (
                  <FormularioStatus
                    acao={status}
                    interacaoId={linha.id}
                    status="ABERTA"
                    rotulo="Reabrir"
                    tokenCsrf={tokenCsrf}
                    leadId={leadId}
                  />
                ) : null}

                {!excluindo ? (
                  <button
                    type="button"
                    onClick={() => setExcluindo(true)}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded px-1 text-xs font-medium text-muted transition-colors hover:text-danger focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Excluir
                  </button>
                ) : null}
              </div>

              <Resposta estado={status.estado} textoSalvo="Status da tarefa atualizado." />

              {/* A exclusão abre no lugar, e não em modal: ela não precisa
                  interromper nem proteger o foco, e o registro que vai sair
                  continua visível ao lado do motivo que se escreve. */}
              {excluindo ? (
                <form
                  onSubmit={exclusao.enviar}
                  noValidate
                  className="space-y-2 rounded-md border border-line bg-surface-sunken/60 p-3"
                >
                  <input type="hidden" name="_csrf" value={tokenCsrf} />
                  <input type="hidden" name={CAMPO_INTERACAO.lead} value={leadId} />
                  <input type="hidden" name={CAMPO_INTERACAO.interacao} value={linha.id} />
                  <AreaTexto
                    id={`motivo-${linha.id}`}
                    name={CAMPO_INTERACAO.motivo}
                    rotulo="Por que este registro sai do histórico"
                    rows={2}
                    maxLength={LIMITE_MOTIVO}
                    required
                    erro={exclusao.estado.campos?.[CAMPO_INTERACAO.motivo]}
                    ajuda="Fica na trilha de auditoria. O registro não é apagado do banco."
                  />
                  <Resposta estado={exclusao.estado} textoSalvo="Registro retirado do histórico." />
                  <div className="flex flex-wrap gap-2">
                    <Botao
                      type="submit"
                      variante="neutro"
                      carregando={exclusao.enviando}
                      rotuloCarregando="Excluindo"
                    >
                      Confirmar exclusão
                    </Botao>
                    <Botao
                      type="button"
                      variante="fantasma"
                      onClick={() => {
                        setExcluindo(false);
                        exclusao.limpar();
                      }}
                    >
                      Deixar como está
                    </Botao>
                  </div>
                </form>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/** Um botão que é um formulário: a mudança de status é mutação, não link. */
function FormularioStatus({
  acao,
  interacaoId,
  status,
  rotulo,
  tokenCsrf,
  leadId,
}: {
  acao: ReturnType<typeof useAcao>;
  interacaoId: string;
  status: StatusTarefa;
  rotulo: string;
  tokenCsrf: string;
  leadId: string;
}) {
  return (
    <form onSubmit={acao.enviar} className="contents">
      <input type="hidden" name="_csrf" value={tokenCsrf} />
      <input type="hidden" name={CAMPO_INTERACAO.lead} value={leadId} />
      <input type="hidden" name={CAMPO_INTERACAO.interacao} value={interacaoId} />
      <input type="hidden" name={CAMPO_INTERACAO.status} value={status} />
      <button
        type="submit"
        disabled={acao.enviando}
        className="inline-flex min-h-8 items-center rounded border border-line-strong bg-surface px-2.5 text-xs font-medium text-ink transition-[background-color,border-color] duration-150 ease-out hover:border-ink/25 hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20 disabled:pointer-events-none disabled:opacity-55"
      >
        {rotulo}
      </button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// O painel inteiro
// ---------------------------------------------------------------------------

/**
 * Histórico de interações do interessado (tarefa 3.4b, seção 6.2, item 4).
 *
 * Largura inteira e abaixo das duas colunas, não dentro de uma delas: a
 * descrição de uma reunião tem até 4000 caracteres, e numa coluna de 23rem
 * isso viraria uma tira de texto. O registro vem **antes** da lista, porque
 * quem abre esta parte da ficha quase sempre vem registrar o que acabou de
 * fazer.
 */
/**
 * Quantas linhas por vez.
 *
 * Com os 200 do teto desenhados de uma vez, a seção media 23.686 px de altura
 * no desktop — medido com a massa de pior caso. Ninguém rola isso para achar
 * nada, e cada linha carrega dois formulários. Vinte cobrem o que a equipe lê
 * ao abrir a ficha; o resto entra a pedido.
 */
const LINHAS_POR_VEZ = 20;

export function HistoricoInteressado({
  leadId,
  historico,
  resumo,
  responsaveis,
  tokenCsrf,
  acoes,
  podeEditar,
}: HistoricoInteressadoProps) {
  const [filtro, setFiltro] = React.useState<TipoInteracao | null>(null);
  const [quantas, setQuantas] = React.useState(LINHAS_POR_VEZ);
  // Filtro no cliente, e não na URL: as linhas já estão todas aqui (o servidor
  // tem teto de 200 por cadastro), então ir ao servidor de novo só para
  // esconder linhas custaria uma ida sem nada em troca.
  const filtradas = filtro ? historico.filter((l) => l.tipo === filtro) : historico;
  const visiveis = filtradas.slice(0, quantas);
  const faltam = filtradas.length - visiveis.length;

  function escolherFiltro(valor: TipoInteracao | null) {
    setFiltro(valor);
    // Volta ao começo: continuar em "60 de 61" depois de trocar o recorte
    // mostraria um pedaço do meio de uma lista que a pessoa nunca rolou.
    setQuantas(LINHAS_POR_VEZ);
  }

  return (
    <section className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="border-b border-line bg-surface-sunken/60 px-4 py-2.5">
        <h2 className="text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">
          Histórico
        </h2>
        <dl className="mt-1.5 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-xs text-muted">
          <div className="flex items-baseline gap-1.5">
            <dt>Registros</dt>
            <dd className="tabular-nums text-ink-soft">{resumo.total}</dd>
          </div>
          {resumo.tarefasAbertas > 0 ? (
            <div className="flex items-baseline gap-1.5">
              <dt>Tarefas abertas</dt>
              <dd className="tabular-nums text-ink-soft">{resumo.tarefasAbertas}</dd>
            </div>
          ) : null}
          {resumo.ultimoEm ? (
            <div className="flex items-baseline gap-1.5">
              <dt>Último contato</dt>
              <dd className="tabular-nums text-ink-soft">{dataHoraBR(resumo.ultimoEm)}</dd>
            </div>
          ) : null}
          {resumo.proximoCompromissoEm ? (
            <div className="flex items-baseline gap-1.5">
              <dt>Próximo compromisso</dt>
              <dd className="tabular-nums text-ink-soft">
                {dataHoraBR(resumo.proximoCompromissoEm)}
              </dd>
            </div>
          ) : null}
        </dl>
      </div>

      {podeEditar ? (
        <div className="border-b border-line">
          <FormularioRegistro
            leadId={leadId}
            acao={acoes.registrar}
            tokenCsrf={tokenCsrf}
            responsaveis={responsaveis}
          />
        </div>
      ) : (
        <p className="border-b border-line px-4 py-3 text-[0.8125rem] leading-relaxed text-muted">
          Seu perfil vê o histórico e não registra nele. Quem cuida disso é o Comercial.
        </p>
      )}

      {historico.length === 0 ? (
        <p className="px-4 py-4 text-[0.8125rem] leading-relaxed text-muted">
          Nenhum registro ainda. O primeiro contato com esta empresa entra aqui.
        </p>
      ) : (
        <>
          {/* O filtro só aparece quando há mais de um tipo gravado: com três
              notas e nada mais, quatro botões de recorte não recortam nada. */}
          {new Set(historico.map((l) => l.tipo)).size > 1 ? (
            <div className="flex flex-wrap gap-1.5 border-b border-line px-4 py-2.5">
              {[null, ...TIPOS_INTERACAO].map((valor) => {
                const escolhido = filtro === valor;
                const quantos = valor ? resumo.porTipo[valor] : resumo.total;
                if (valor && quantos === 0) return null;
                return (
                  <button
                    key={valor ?? 'todos'}
                    type="button"
                    onClick={() => escolherFiltro(valor)}
                    aria-pressed={escolhido}
                    className={cn(
                      'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium',
                      'transition-[background-color,border-color,color] duration-150 ease-out',
                      'focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20',
                      escolhido
                        ? 'border-ink/20 bg-ink text-white'
                        : 'border-line-strong bg-surface text-ink-soft hover:border-ink/25 hover:bg-surface-sunken',
                    )}
                  >
                    {valor ? tipoInteracaoRotulo(valor) : 'Tudo'}
                    <span className="tabular-nums opacity-70">{quantos}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {visiveis.length === 0 ? (
            <p className="px-4 py-4 text-[0.8125rem] text-muted">
              Nenhum registro deste tipo neste cadastro.
            </p>
          ) : (
            <>
              <ul className="divide-y divide-line">
                {visiveis.map((linha) => (
                  <LinhaDoHistorico
                    key={linha.id}
                    linha={linha}
                    leadId={leadId}
                    tokenCsrf={tokenCsrf}
                    acoes={acoes}
                    podeEditar={podeEditar}
                  />
                ))}
              </ul>

              {faltam > 0 ? (
                <div className="border-t border-line px-4 py-3">
                  <Botao
                    type="button"
                    variante="neutro"
                    onClick={() => setQuantas((q) => q + LINHAS_POR_VEZ)}
                  >
                    Mostrar mais {Math.min(faltam, LINHAS_POR_VEZ)}
                  </Botao>
                  <p className="mt-1.5 text-xs text-muted">
                    <span className="tabular-nums">{visiveis.length}</span> de{' '}
                    <span className="tabular-nums">{filtradas.length}</span> nesta lista.
                  </p>
                </div>
              ) : null}

              {/* O servidor tem teto por cadastro. Dizer isso é o que impede a
                  tela de afirmar, em silêncio, que mostra tudo que existe. */}
              {historico.length >= LIMITE_HISTORICO ? (
                <p className="border-t border-line px-4 py-3 text-xs leading-relaxed text-muted">
                  Este cadastro chegou ao teto de{' '}
                  <span className="tabular-nums">{LIMITE_HISTORICO}</span> registros carregados.
                  Se houver algo mais antigo, ele está no banco e não nesta lista.
                </p>
              ) : null}
            </>
          )}
        </>
      )}
    </section>
  );
}
