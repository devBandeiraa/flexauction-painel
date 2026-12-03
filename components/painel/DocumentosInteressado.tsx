'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import {
  ChevronDown,
  Download,
  ExternalLink,
  FileText,
  Lock,
  ShieldAlert,
  ThumbsUp,
  ThumbsDown,
  RotateCcw,
} from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Botao } from '@/components/ui/Botao';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { cn } from '@/lib/utils';
import { dataBR } from '@/lib/dominio/formato';
import { LIMITE_DESCRICAO, LIMITE_NOTA_INTERNA } from '@/lib/dominio/pendencias';
import type { DecisaoDocumento, StatusDocumento } from '@/lib/dominio/documentos';
import { CAMPO_ANALISE } from '@/lib/documentos/estados-analise';
import { ESTADO_CONTROLE_INICIAL, type EstadoControleLead } from '@/lib/crm/estados';
import type {
  DossieNaAnalise,
  GrupoNaAnalise,
  VersaoNaAnalise,
  VisaoAnalise,
} from '@/lib/documentos/visao-analise';
import {
  CAIXA,
  CARTAO,
  ESCOLHA,
  ESCOLHA_IMPEDIDA,
  ESCOLHA_LIVRE,
  ESCOLHA_MARCADA,
  LINK_BOTAO_SM,
  TIPO,
} from './estilo';

export type AcaoAnalise = (
  anterior: EstadoControleLead,
  dados: FormData,
) => Promise<EstadoControleLead>;

export type DocumentosInteressadoProps = {
  leadId: string;
  visao: VisaoAnalise;
  tokenCsrf: string;
  acao: AcaoAnalise;
  /**
   * Frase pronta da recusa da rota do arquivo. A tradução do motivo da URL é
   * da biblioteca (`avisoDeAberturaDoPainel`, D-405): aqui não há mapa para
   * indexar com texto de fora.
   */
  avisoDeAbertura?: string | null;
};

/** Endereço da rota que emite o bilhete e entrega o arquivo no Painel. */
const ROTA_ARQUIVO = '/admin/arquivo';

const TOM_STATUS: Record<StatusDocumento, TomEtiqueta> = {
  AUSENTE: 'neutro',
  PENDENTE: 'informacao',
  APROVADO: 'sucesso',
  RECUSADO: 'erro',
  REENVIAR: 'alerta',
};

const EXIGENCIA: Record<GrupoNaAnalise['obrigatoriedade'], string> = {
  OBRIGATORIO: 'Obrigatório',
  CONDICIONAL: 'Quando se aplica',
  OPCIONAL: 'Opcional',
};

/**
 * As três decisões, na ordem em que a equipe pensa: primeiro o caminho comum
 * (está certo), depois os dois desvios. O ícone diferencia sem depender da cor.
 */
const DECISOES: Array<{
  valor: DecisaoDocumento;
  rotulo: string;
  Icone: typeof ThumbsUp;
  ajuda: string;
}> = [
  {
    valor: 'APROVADO',
    rotulo: 'Aprovar',
    Icone: ThumbsUp,
    ajuda: 'O documento cumpre a exigência. O interessado vê "Aprovado".',
  },
  {
    valor: 'RECUSADO',
    rotulo: 'Recusar',
    Icone: ThumbsDown,
    ajuda: 'O documento não serve. O motivo vai para o interessado como pedido de correção.',
  },
  {
    valor: 'REENVIAR',
    rotulo: 'Pedir reenvio',
    Icone: RotateCcw,
    ajuda: 'O documento serve, mas esta cópia não: ilegível, cortada, vencida.',
  },
];

/** Mensagem da recusa de abertura devolvida pela rota do arquivo. */
/**
 * O envio da decisão: estado, bloqueio de clique repetido e releitura.
 *
 * Mesma costura de `ControlesInteressado` — a ação devolve o estado, a tela
 * mostra, e `router.refresh()` relê o servidor. Um `useAcao` por dossiê, para
 * o aviso de um nunca aparecer embaixo do outro.
 */
function useAcao(acao: AcaoAnalise, tokenCsrf: string, leadId: string) {
  const [estado, setEstado] = React.useState<EstadoControleLead>(ESTADO_CONTROLE_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const roteador = useRouter();

  async function enviar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return null;
    setEnviando(true);

    const dados = new FormData(evento.currentTarget);
    dados.set('_csrf', tokenCsrf);
    dados.set(CAMPO_ANALISE.lead, leadId);

    try {
      const resposta = await acao(estado, dados);
      setEstado(resposta ?? { salvo: true, tentativa: Date.now() });
      setEnviando(false);
      // Relê **sempre**, inclusive na recusa, como `ControlesInteressado` faz
      // (D-126). Aqui a recusa que mais acontece é `versao_superada`: o
      // interessado anexou arquivo novo noutra aba, e a tela está apontando
      // para a versão velha. Sem a releitura, a mensagem manda analisar a
      // versão atual e a tela continua mostrando a antiga.
      roteador.refresh();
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

  return { estado, enviando, enviar };
}

/** Resposta do servidor, logo acima do botão que a provocou. */
function Resposta({ estado }: { estado: EstadoControleLead }) {
  if (estado.erro) {
    return (
      <Aviso tom="erro" urgente key={estado.tentativa}>
        {estado.erro}
      </Aviso>
    );
  }
  if (estado.salvo || estado.semMudanca) {
    return (
      <Aviso tom={estado.observacao ? 'alerta' : 'sucesso'} key={estado.tentativa}>
        {estado.salvo
          ? 'Decisão gravada.'
          : 'A requisição passou e nada mudou: esta já era a decisão gravada.'}
        {estado.observacao ? <> {estado.observacao}</> : null}
      </Aviso>
    );
  }
  return null;
}

/** Linha de metadado: rótulo curto e valor, separados por ponto médio. */
function Meta({ itens }: { itens: Array<string | null> }) {
  const visiveis = itens.filter((i): i is string => Boolean(i));
  if (visiveis.length === 0) return null;
  return (
    <p className={cn('flex flex-wrap items-center gap-x-2 gap-y-0.5', TIPO.legenda)}>
      {visiveis.map((item, indice) => (
        <React.Fragment key={item}>
          {indice > 0 ? (
            <span aria-hidden="true" className="text-fx-border-strong">
              ·
            </span>
          ) : null}
          <span className="min-w-0 [overflow-wrap:anywhere]">{item}</span>
        </React.Fragment>
      ))}
    </p>
  );
}

/** Links de abrir e baixar. Cada clique emite um bilhete novo e fica na trilha. */
function Abertura({
  leadId,
  documentoId,
  versaoId,
  nome,
}: {
  leadId: string;
  documentoId: string;
  versaoId?: string;
  nome: string;
}) {
  const base = new URLSearchParams({ documento: documentoId, lead: leadId });
  if (versaoId) base.set('versao', versaoId);
  const abrir = `${ROTA_ARQUIVO}?${base.toString()}`;
  const baixar = `${ROTA_ARQUIVO}?${new URLSearchParams({ ...Object.fromEntries(base), acao: 'baixar' }).toString()}`;
  const classe = LINK_BOTAO_SM;

  return (
    <div className="flex flex-wrap gap-2">
      {/* `target="_blank"` porque abrir o PDF na mesma aba tiraria a ficha da
          tela, e quem analisa compara o arquivo com o que está escrito aqui. */}
      <a href={abrir} target="_blank" rel="noopener noreferrer" className={classe}>
        <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Abrir
        <span className="sr-only">{` ${nome} em nova aba`}</span>
      </a>
      <a href={baixar} className={classe}>
        <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Baixar
        <span className="sr-only">{` ${nome}`}</span>
      </a>
    </div>
  );
}

/** Histórico de versões, fechado por padrão. A atual aparece na linha de cima. */
function Versoes({
  dossie,
  leadId,
}: {
  dossie: DossieNaAnalise;
  leadId: string;
}) {
  const anteriores = dossie.versoes.filter((v) => !v.atual);
  if (anteriores.length === 0) return null;

  return (
    <details className={cn(CAIXA, 'group')}>
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-fx-md px-3 text-[12px] font-semibold text-fx-text-1 transition-colors duration-150 ease-out hover:text-fx-brand-magenta">
        <ChevronDown
          className="h-3.5 w-3.5 shrink-0 transition-transform duration-150 ease-out group-open:rotate-180"
          aria-hidden="true"
        />
        {anteriores.length === 1
          ? 'Ver a versão anterior'
          : `Ver as ${anteriores.length} versões anteriores`}
      </summary>
      <ol className="divide-y divide-fx-border border-t border-fx-border">
        {anteriores.map((versao) => (
          <li key={versao.id} className="space-y-1.5 px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-semibold leading-4 tabular-nums text-fx-text-1">
                {`Versão ${versao.numero}`}
              </span>
              <Etiqueta tom={TOM_STATUS[versao.status]}>
                {versao.decisao ? versao.rotuloStatus : 'Substituída sem decisão'}
              </Etiqueta>
            </div>
            <p className="min-w-0 break-all text-[13px] leading-[18px] text-fx-text-1">{versao.nome}</p>
            <Meta
              itens={[
                versao.enviadoEm,
                versao.tamanho,
                versao.decididoEm ? `Decidida em ${versao.decididoEm}` : null,
                versao.decididoPor ? `por ${versao.decididoPor}` : null,
              ]}
            />
            {versao.motivo ? (
              <p className="min-w-0 rounded-fx-sm border border-fx-border bg-fx-surface px-2.5 py-1.5 text-[12px] leading-[18px] text-fx-text-1 [overflow-wrap:anywhere]">
                <span className="font-semibold">Motivo informado: </span>
                {versao.motivo}
              </p>
            ) : null}
            {/* Botão só quando o arquivo sai: o servidor recusa versão barrada
                pela varredura, e oferecer "Abrir" ali seria um clique que só
                produz linha de acesso recusado na trilha. */}
            {versao.abrivel ? (
              <Abertura
                leadId={leadId}
                documentoId={dossie.id}
                versaoId={versao.id}
                nome={versao.nome}
              />
            ) : (
              <p className="text-[12px] font-medium leading-4 text-fx-warn-strong">{versao.rotuloAntivirus}</p>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}

/**
 * O formulário da decisão.
 *
 * Inline e não em janela modal: analisar documento é comparar o arquivo com o
 * que está escrito na ficha, e uma janela que cobre a ficha atrapalha
 * exatamente isso. O campo de motivo aparece quando a decisão escolhida o
 * exige, porque pedir motivo de uma aprovação é campo que mente.
 */
function FormularioDecisao({
  dossie,
  versao,
  leadId,
  tokenCsrf,
  envio,
}: {
  dossie: DossieNaAnalise;
  versao: VersaoNaAnalise;
  leadId: string;
  tokenCsrf: string;
  envio: ReturnType<typeof useAcao>;
}) {
  const { estado, enviando, enviar } = envio;
  const [decisao, setDecisao] = React.useState<DecisaoDocumento | ''>('');
  const campos = estado.campos ?? {};
  const escolhida = DECISOES.find((d) => d.valor === decisao) ?? null;
  const pedeMotivo = decisao === 'RECUSADO' || decisao === 'REENVIAR';
  const idBase = `decisao-${dossie.id}`;

  return (
    <form onSubmit={enviar} noValidate className="space-y-3">
      <input type="hidden" name="_csrf" value={tokenCsrf} />
      <input type="hidden" name={CAMPO_ANALISE.lead} value={leadId} />
      <input type="hidden" name={CAMPO_ANALISE.versao} value={versao.id} />

      <fieldset>
        <legend className="text-[13px] font-semibold leading-[18px] text-fx-text-1">
          {versao.decisao ? 'Revisar a decisão' : 'Decidir sobre este arquivo'}
        </legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {DECISOES.map(({ valor, rotulo, Icone }) => {
            // Aprovar fica fora quando a varredura barra o arquivo: aprovado
            // significa "exigência cumprida", e este arquivo não vai sair do
            // armazenamento. Recusar e pedir reenvio continuam — é o que se
            // faz com arquivo infectado.
            const impedido = valor === 'APROVADO' && !dossie.aprovavel;
            const marcada = decisao === valor;
            return (
              <label
                key={valor}
                className={cn(
                  ESCOLHA,
                  impedido ? ESCOLHA_IMPEDIDA : marcada ? ESCOLHA_MARCADA : ESCOLHA_LIVRE,
                )}
              >
                <input
                  type="radio"
                  name={CAMPO_ANALISE.decisao}
                  value={valor}
                  checked={marcada}
                  disabled={impedido}
                  onChange={() => setDecisao(valor)}
                  className="sr-only"
                />
                <Icone className="h-4 w-4 shrink-0" aria-hidden="true" />
                {rotulo}
                {versao.decisao === valor ? (
                  <span className="text-[12px] font-normal">(decisão atual)</span>
                ) : null}
              </label>
            );
          })}
        </div>
        {escolhida ? (
          <p className="mt-2 text-[12px] leading-[18px] text-fx-text-2">{escolhida.ajuda}</p>
        ) : null}
        {campos[CAMPO_ANALISE.decisao] ? (
          <p className="mt-2 text-[12px] font-medium leading-4 text-fx-danger-strong">{campos[CAMPO_ANALISE.decisao]}</p>
        ) : null}
      </fieldset>

      {pedeMotivo ? (
        <AreaTexto
          id={`${idBase}-motivo`}
          name={CAMPO_ANALISE.motivo}
          rotulo="Motivo (o interessado lê este texto)"
          ajuda={`Diga o que precisa ser corrigido, em pelo menos ${LIMITE_DESCRICAO.minimo} caracteres. Ele vira o pedido que aparece na Central do Cliente.`}
          limite={LIMITE_DESCRICAO.maximo}
          defaultValue={versao.motivo ?? ''}
          erro={campos[CAMPO_ANALISE.motivo]}
          required
        />
      ) : null}

      <AreaTexto
        id={`${idBase}-nota`}
        name={CAMPO_ANALISE.nota}
        rotulo="Nota interna (opcional)"
        ajuda="Recado para a equipe da Flex. Não sai do Painel."
        limite={LIMITE_NOTA_INTERNA}
        defaultValue={versao.notaInterna ?? ''}
        erro={campos[CAMPO_ANALISE.nota]}
        rows={2}
      />

      {/* A resposta **não** mora aqui: ver o comentário em `Dossie`. */}

      <Botao type="submit" carregando={enviando} rotuloCarregando="Gravando a decisão">
        Gravar decisão
      </Botao>
    </form>
  );
}

/** Um dossiê: a versão atual, o que decidir sobre ela e as versões anteriores. */
function Dossie({
  dossie,
  grupo,
  leadId,
  tokenCsrf,
  acao,
  podeAnalisar,
}: {
  dossie: DossieNaAnalise;
  grupo: GrupoNaAnalise;
  leadId: string;
  tokenCsrf: string;
  acao: AcaoAnalise;
  podeAnalisar: boolean;
}) {
  const versao = dossie.atual;
  /**
   * O estado do envio mora aqui, e não dentro do formulário, por um defeito
   * que só apareceu no navegador: ao gravar a primeira decisão, o dossiê
   * passa a ter decisão, o formulário muda de lugar (vai para dentro do
   * `<details>` recolhido) e o React o desmonta — levando junto o aviso
   * "Decisão gravada". A pessoa via o formulário sumir sem nenhuma
   * confirmação. Com o estado um nível acima, o aviso sobrevive à releitura,
   * porque `Dossie` continua montado no mesmo lugar da lista.
   */
  const envio = useAcao(acao, tokenCsrf, leadId);

  if (dossie.restrito) {
    return (
      <li className="space-y-2 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <Lock className="h-4 w-4 shrink-0 text-fx-text-2" aria-hidden="true" />
          <span className="text-[13px] font-semibold leading-[18px] text-fx-text-1">
            {dossie.titulo ?? 'Arquivo enviado'}
          </span>
          <Etiqueta tom={TOM_STATUS[dossie.status]}>{dossie.rotuloStatus}</Etiqueta>
        </div>
        {/* Uma linha, e não a explicação inteira: com quatro dossiês sensíveis
            o mesmo parágrafo aparecia quatro vezes na tela. O porquê fica no
            aviso do alto da seção, dito uma vez. */}
        <p className="text-[12px] leading-[18px] text-fx-text-2">
          Arquivo, remetente e histórico ficam com quem tem a permissão de abrir documento
          sensível.
        </p>
      </li>
    );
  }

  return (
    <li className="space-y-3 px-5 py-3.5">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 space-y-1">
          {dossie.titulo ? (
            <p className="min-w-0 text-[12px] font-medium leading-4 text-fx-text-2 [overflow-wrap:anywhere]">
              {dossie.titulo}
            </p>
          ) : null}
          <p className="flex min-w-0 items-start gap-2 text-[13px] font-semibold leading-[18px] text-fx-text-1">
            <FileText className="mt-px h-4 w-4 shrink-0 text-fx-text-2" aria-hidden="true" />
            <span className="min-w-0 break-all">{versao ? versao.nome : 'Sem arquivo'}</span>
          </p>
          {versao ? (
            <Meta
              itens={[
                `Versão ${versao.numero}`,
                `Enviado em ${versao.enviadoEm}`,
                versao.enviadoPor,
                versao.enviadoDe,
                versao.tamanho,
              ]}
            />
          ) : null}
        </div>
        <Etiqueta tom={TOM_STATUS[dossie.status]}>{dossie.rotuloStatus}</Etiqueta>
      </div>

      {versao?.decisao ? (
        <Meta
          itens={[
            versao.decididoEm ? `Decidido em ${versao.decididoEm}` : null,
            versao.decididoPor ? `por ${versao.decididoPor}` : null,
          ]}
        />
      ) : null}

      {versao?.motivo ? (
        <p className={cn(CAIXA, 'min-w-0 px-3 py-2 text-[13px] leading-[18px] text-fx-text-1 [overflow-wrap:anywhere]')}>
          <span className="font-semibold">Motivo informado ao interessado: </span>
          {versao.motivo}
        </p>
      ) : null}

      {versao?.notaInterna ? (
        <p className={cn(CAIXA, 'min-w-0 px-3 py-2 text-[13px] leading-[18px] text-fx-text-1 [overflow-wrap:anywhere]')}>
          <span className="font-semibold">Nota interna: </span>
          {versao.notaInterna}
        </p>
      ) : null}

      {versao && !versao.abrivel ? (
        <Aviso tom="alerta" titulo="A varredura antivírus não liberou este arquivo">
          {`${versao.rotuloAntivirus}. Ele não pode ser aberto nem aprovado — recuse ou peça reenvio.`}
        </Aviso>
      ) : versao?.varreduraIncerta ? (
        <p className="flex items-start gap-1.5 text-[12px] font-medium leading-4 text-fx-warn-strong">
          <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{`${versao.rotuloAntivirus}: o arquivo abre, mas não houve varredura confiável.`}</span>
        </p>
      ) : null}

      {versao?.abrivel ? (
        <Abertura leadId={leadId} documentoId={dossie.id} nome={versao.nome} />
      ) : null}

      <Versoes dossie={dossie} leadId={leadId} />

      {versao && dossie.decidivel ? (
        /* Aberto quando a decisão é a próxima ação, recolhido quando já houve
           uma. Com os cinco formulários abertos a seção media 3.946 px de
           altura no desktop, medido com a massa de pior caso — e quatro deles
           eram revisão de decisão que ninguém pediu. Rever continua a um
           clique, e o que fica à vista é o que espera a equipe. */
        <div className="space-y-2">
          <Resposta estado={envio.estado} />
          {versao.decisao ? (
            <details className={cn(CAIXA, 'group')}>
              <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-fx-md px-3 text-[12px] font-semibold text-fx-text-1 transition-colors duration-150 ease-out hover:text-fx-brand-magenta">
                <ChevronDown
                  className="h-3.5 w-3.5 shrink-0 transition-transform duration-150 ease-out group-open:rotate-180"
                  aria-hidden="true"
                />
                Rever a decisão
              </summary>
              <div className="border-t border-fx-border bg-fx-surface px-3 py-3">
                <FormularioDecisao
                  dossie={dossie}
                  versao={versao}
                  leadId={leadId}
                  tokenCsrf={tokenCsrf}
                  envio={envio}
                />
              </div>
            </details>
          ) : (
            <div className="rounded-fx-md border border-fx-border px-3 py-3">
              <FormularioDecisao
                dossie={dossie}
                versao={versao}
                leadId={leadId}
                tokenCsrf={tokenCsrf}
                envio={envio}
              />
            </div>
          )}
        </div>
      ) : versao && !podeAnalisar ? (
        <p className="text-[12px] leading-[18px] text-fx-text-2">
          Seu perfil não inclui a permissão de analisar documentos, então esta parte é só leitura.
        </p>
      ) : null}
      {/* `grupo` entra aqui só pelo que o tipo exige do arquivo; o restante da
          exigência é desenhado no cabeçalho do grupo. */}
      {versao === null && grupo.multiplos ? (
        <p className={TIPO.legenda}>
          Este dossiê existe, mas não tem arquivo atual: todas as versões foram substituídas.
        </p>
      ) : null}
    </li>
  );
}

/** Um tipo do catálogo: a exigência, o que foi enviado nela e o que falta. */
function Grupo({
  grupo,
  leadId,
  tokenCsrf,
  acao,
  podeAnalisar,
}: {
  grupo: GrupoNaAnalise;
  leadId: string;
  tokenCsrf: string;
  acao: AcaoAnalise;
  podeAnalisar: boolean;
}) {
  return (
    <section className="border-b border-fx-border last:border-b-0">
      <div className="space-y-1.5 border-b border-fx-border bg-fx-bg px-5 py-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h3 className="min-w-0 text-[14px] font-semibold leading-5 text-fx-text-1 [overflow-wrap:anywhere]">
            {grupo.nome}
          </h3>
          <Etiqueta tom={TOM_STATUS[grupo.status]}>{grupo.rotuloStatus}</Etiqueta>
          {grupo.sensivel ? (
            <span className={cn('inline-flex items-center gap-1', TIPO.legenda)}>
              <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
              Restrito
            </span>
          ) : null}
        </div>
        <Meta
          itens={[
            EXIGENCIA[grupo.obrigatoriedade],
            grupo.condicao,
            grupo.multiplos ? 'Aceita mais de um arquivo' : null,
          ]}
        />
        {grupo.descricao ? (
          <p className="min-w-0 text-[12px] leading-[18px] text-fx-text-2 [overflow-wrap:anywhere]">
            {grupo.descricao}
          </p>
        ) : null}
      </div>

      {grupo.pendencias.length > 0 ? (
        <ul className="space-y-1.5 px-5 pt-3">
          {grupo.pendencias.map((pendencia) => (
            <li key={pendencia.id}>
              <Aviso
                tom="informacao"
                titulo={
                  pendencia.respondidaEm
                    ? 'O interessado respondeu a este pedido e ele espera sua conferência'
                    : 'Há um pedido em aberto com o interessado'
                }
              >
                <span className="break-words">
                  {pendencia.descricao ??
                    'O texto do pedido não aparece aqui: ele cita o conteúdo de um documento restrito ao seu perfil.'}
                </span>
                {pendencia.prazoEm ? ` Prazo: ${dataBR(pendencia.prazoEm)}.` : null}
              </Aviso>
            </li>
          ))}
        </ul>
      ) : null}

      {grupo.dossies.length === 0 ? (
        <p className="px-5 py-3.5 text-[13px] leading-[18px] text-fx-text-2">
          {grupo.obrigatoriedade === 'OBRIGATORIO'
            ? 'Nenhum arquivo enviado. Este documento é obrigatório para seguir com a análise.'
            : 'Nenhum arquivo enviado.'}
        </p>
      ) : (
        <ul className="divide-y divide-fx-border">
          {grupo.dossies.map((dossie) => (
            <Dossie
              key={dossie.id}
              dossie={dossie}
              grupo={grupo}
              leadId={leadId}
              tokenCsrf={tokenCsrf}
              acao={acao}
              podeAnalisar={podeAnalisar}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// O painel inteiro
// ---------------------------------------------------------------------------

/**
 * Análise documental na ficha do interessado (tarefa 3.6b, seções 4.4 e 6.2).
 *
 * Largura inteira, e abaixo das duas colunas da ficha: nome de arquivo,
 * histórico de versões e um motivo de até 1000 caracteres não caberiam na
 * coluna de 23rem dos controles.
 *
 * **A lista é o catálogo, não os arquivos enviados** — mesma escolha da tela da
 * Central. Tipo exigido e ainda sem arquivo aparece como não enviado, porque é
 * justamente o que falta que a equipe precisa ver; listar só o que chegou
 * faria um cadastro incompleto parecer pronto.
 */
export function DocumentosInteressado({
  leadId,
  visao,
  tokenCsrf,
  acao,
  avisoDeAbertura,
}: DocumentosInteressadoProps) {
  const resumo: Array<[string, string]> = [
    ['Dossiês', String(visao.totalDossies)],
    ['Aguardando análise', String(visao.aguardandoAnalise)],
    ['Com o interessado', String(visao.esperandoCliente)],
    ['Aprovados', String(visao.aprovados)],
    ['Obrigatórios sem arquivo', String(visao.obrigatoriosFaltando)],
  ];

  return (
    <section
      id="documentos"
      className={cn(CARTAO, 'overflow-hidden')}
    >
      <div className="border-b border-fx-border px-5 py-4">
        <h2 className="text-[15px] font-semibold leading-[22px] text-fx-text-1">Documentos</h2>
        <dl className={cn('mt-0.5 flex flex-wrap items-baseline gap-x-5 gap-y-1', TIPO.legenda)}>
          {resumo.map(([rotulo, valor]) => (
            <div key={rotulo} className="flex items-baseline gap-1.5">
              <dt>{rotulo}</dt>
              <dd className="font-medium tabular-nums text-fx-text-1">{valor}</dd>
            </div>
          ))}
        </dl>
      </div>

      {avisoDeAbertura ? (
        <div className="border-b border-fx-border px-5 py-3">
          <Aviso tom="erro" urgente>
            {avisoDeAbertura}
          </Aviso>
        </div>
      ) : null}

      {visao.restritos > 0 ? (
        <div className="border-b border-fx-border px-5 py-3">
          <Aviso tom="informacao" titulo="Parte dos documentos está restrita ao seu perfil">
            {visao.restritos === 1
              ? 'Um documento é de tipo sensível: você vê o estado dele, não o arquivo.'
              : `${visao.restritos} documentos são de tipo sensível: você vê o estado deles, não os arquivos.`}
          </Aviso>
        </div>
      ) : null}

      {visao.grupos.length === 0 ? (
        <p className="px-5 py-6 text-[13px] leading-[18px] text-fx-text-2">
          O catálogo de documentos exigidos está vazio. Configure os tipos no Painel para que a
          equipe tenha o que conferir.
        </p>
      ) : (
        visao.grupos.map((grupo) => (
          <Grupo
            key={grupo.chave}
            grupo={grupo}
            leadId={leadId}
            tokenCsrf={tokenCsrf}
            acao={acao}
            podeAnalisar={visao.podeAnalisar}
          />
        ))
      )}
    </section>
  );
}
