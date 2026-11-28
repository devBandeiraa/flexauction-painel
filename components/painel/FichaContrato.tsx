import * as React from 'react';
import Link from 'next/link';
import { ArrowLeft, CircleCheck, CircleDot, Lock } from 'lucide-react';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { dataBR, dataHoraBR } from '@/lib/dominio/formato';
import { formatarReais } from '@/lib/dominio/dinheiro';
import {
  ROTULO_ORIGEM_ACEITE,
  ROTULO_STATUS_CONTRATO,
  ROTULO_TIPO_VERSAO_CONTRATO,
  eOrigemAceite,
  eTipoVersaoContrato,
  type StatusContrato,
} from '@/lib/dominio/contrato';
import {
  ROTULO_CATEGORIA_ITEM,
  ROTULO_INDICE_REAJUSTE,
  ROTULO_PERIODICIDADE,
  ROTULO_RECORRENCIA_ITEM,
  type IndiceReajuste,
  type PeriodicidadePagamento,
} from '@/lib/dominio/proposta';
import type { PendenciaDoContrato, VisaoContrato } from '@/lib/contratos/visao-contrato';

/**
 * Os painéis de leitura da tela do contrato (tarefa 3.14c).
 *
 * Componentes de leitura: eles só desenham o que a visão trouxe. Tudo o que
 * escreve mora em `CicloContrato.tsx`, que é `'use client'`.
 *
 * Este arquivo não declara `'use client'` e **não é importado por nenhum
 * componente que o declare** — o painel de evidência que o ciclo precisava
 * mudou de casa justamente por isso (achado 7 da revisão): um arquivo de
 * leitura puxado para o pacote do navegador leva os ícones e a moldura junto,
 * sem ninguém pedir. Os tipos que ele importa de `lib/` são só tipo, e os
 * rótulos vêm de `lib/dominio/*`, que não alcança `next/headers`, o banco nem
 * `node:crypto` (D-111).
 *
 * A moldura é a da tela da proposta, propositalmente: contrato e proposta são
 * dois passos do mesmo trabalho, e quem acabou de converter não deve sentir que
 * trocou de sistema.
 */

/** Mesmo mapa de tom em toda superfície: um contrato não muda de cor ao abrir. */
function tomDoStatus(status: StatusContrato): TomEtiqueta {
  if (status === 'ATIVO') return 'sucesso';
  if (status === 'RESCINDIDO') return 'erro';
  if (status === 'EXPIRADO') return 'alerta';
  if (status === 'AGUARDANDO_ACEITE' || status === 'ENVIADO') return 'informacao';
  return 'neutro';
}

/** Painel de rótulo e valor. Mesma moldura das fichas e da tela da proposta. */
function Painel({
  titulo,
  children,
  rodape,
}: {
  titulo: string;
  children: React.ReactNode;
  rodape?: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <h2 className="border-b border-line bg-surface-sunken/60 px-4 py-2.5 text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">
        {titulo}
      </h2>
      {children}
      {rodape ? <div className="border-t border-line px-4 py-3">{rodape}</div> : null}
    </section>
  );
}

type Linha = { rotulo: string; valor: React.ReactNode };

function Linhas({
  linhas,
  vazio,
  empilhado = false,
}: {
  linhas: readonly Linha[];
  vazio: string;
  /**
   * Rótulo **acima** do valor, em vez de ao lado.
   *
   * Os painéis da coluna de ações têm 23 rem de largura, e a grade de duas
   * colunas reserva 12 rem para o rótulo: o valor ficava com menos da metade,
   * e um nome com sobrenome composto ou um e-mail quebravam em quatro linhas
   * picadas. Medido na captura do contrato ativo, em 1440 px.
   */
  empilhado?: boolean;
}) {
  const visiveis = linhas.filter(
    (l) => l.valor !== null && l.valor !== undefined && l.valor !== '',
  );
  if (visiveis.length === 0) {
    return <p className="px-4 py-4 text-[0.8125rem] text-muted">{vazio}</p>;
  }
  return (
    <dl className="divide-y divide-line">
      {visiveis.map((linha) => (
        <div
          key={linha.rotulo}
          className={
            empilhado
              ? 'grid gap-0.5 px-4 py-2.5'
              : 'grid gap-0.5 px-4 py-2.5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-4'
          }
        >
          <dt className="text-[0.8125rem] text-muted">{linha.rotulo}</dt>
          <dd className="min-w-0 break-words text-[0.9375rem] text-ink">{linha.valor}</dd>
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------------------
// Cabeçalho
// ---------------------------------------------------------------------------

/**
 * Quem é este contrato: o número que a equipe cita por telefone, o título, o
 * estado, e os links para a empresa e para a proposta de origem.
 *
 * O número vem **antes** do título e em `tabular-nums`, como na proposta: é por
 * ele que o instrumento é citado ("a CTR-2026-0003").
 *
 * A volta é para a proposta de origem, e não para uma lista de contratos: é de
 * lá que se chega aqui, e a lista de contratos não existe até a fase 4.
 */
export function CabecalhoContrato({
  visao,
  voltarPara,
}: {
  visao: VisaoContrato;
  voltarPara: string;
}) {
  const { contrato, versao, empresa, proposta, responsavel, autor } = visao;
  const tipo = versao && eTipoVersaoContrato(versao.tipo) ? versao.tipo : null;
  return (
    <div className="space-y-3">
      <Link
        href={voltarPara}
        className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-muted underline-offset-4 transition-colors hover:text-ink hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        {/* O destino tem dois ramos (proposta de origem ou ficha da empresa):
            um rótulo fixo mentia o segundo. */}
        {proposta ? 'Voltar à proposta' : 'Voltar à empresa'}
      </Link>

      <div className="space-y-1.5">
        <p className="font-mono text-xs tracking-wide text-muted tabular-nums">{contrato.codigo}</p>
        {/* `break-words` no título pela mesma medição da proposta: 160
            caracteres colados sem espaço faziam a página inteira rolar na
            horizontal em 1440 px. */}
        <h1 className="break-words font-display text-xl font-semibold leading-tight tracking-[-0.02em] text-navy sm:text-2xl">
          {contrato.titulo}
        </h1>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Etiqueta tom={tomDoStatus(contrato.status)}>
          {ROTULO_STATUS_CONTRATO[contrato.status]}
        </Etiqueta>
        {versao ? (
          <Etiqueta tom={versao.congelada_em ? 'neutro' : 'informacao'}>
            {`Versão ${versao.numero}${tipo ? `, ${ROTULO_TIPO_VERSAO_CONTRATO[tipo].toLowerCase()}` : ''}${
              versao.congelada_em ? ', congelada' : ', aberta'
            }`}
          </Etiqueta>
        ) : null}
      </div>

      <dl className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <dt>Empresa</dt>
          <dd className="min-w-0 truncate">
            {/* `title` com a truncagem, como na carteira e na ficha do
                interessado: em 320 px a contraparte do instrumento fica
                ilegível e não há outro lugar que mostre o nome inteiro. */}
            <Link
              href={`/admin/clientes/${empresa.id}`}
              className="font-medium text-ink-soft underline-offset-4 hover:text-ink hover:underline"
              title={empresa.nome}
            >
              {empresa.nome}
            </Link>
          </dd>
        </div>
        {proposta ? (
          <div className="flex items-baseline gap-1.5">
            <dt>Proposta</dt>
            <dd>
              <Link
                href={`/admin/propostas/${proposta.id}`}
                className="font-medium tabular-nums text-ink-soft underline-offset-4 hover:text-ink hover:underline"
              >
                {proposta.codigo}
              </Link>
            </dd>
          </div>
        ) : null}
        <div className="flex items-baseline gap-1.5">
          <dt>Responsável</dt>
          <dd className="text-ink-soft">{responsavel?.nome ?? 'sem responsável'}</dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt>Criado por</dt>
          <dd className="text-ink-soft">
            {autor?.nome ?? '—'} em{' '}
            <span className="tabular-nums">{dataBR(contrato.criado_em)}</span>
          </dd>
        </div>
      </dl>
    </div>
  );
}

// ---------------------------------------------------------------------------
// As condições herdadas
// ---------------------------------------------------------------------------

/**
 * As dez condições que a versão 1 copiou da proposta aceita.
 *
 * **Leitura, e só leitura, em qualquer estado do contrato** — e esta é a tela
 * inteira cumprindo "converter proposta aprovada em contrato sem redigitação"
 * (seção 6.4). Não há formulário aqui, nem com a versão aberta: mudar uma
 * condição é mudar na proposta (versão nova, que reabre a negociação) ou no
 * contrato (aditivo, tarefa 4.11), e cada caminho tem o seu registro. Campo de
 * edição nesta tela seria exatamente a redigitação que a regra proíbe.
 *
 * O rodapé diz de onde cada valor veio, com o número da proposta e da versão:
 * sem ele, "prazo de 24 meses" é um número sem procedência, e a procedência é
 * o que esta tarefa existe para provar.
 */
export function CondicoesHerdadas({ visao }: { visao: VisaoContrato }) {
  const v = visao.versao;
  if (!v) {
    return (
      <Painel titulo="Condições do contrato">
        <p className="px-4 py-4 text-[0.8125rem] text-muted">
          Este contrato não tem versão. Recarregue a página.
        </p>
      </Painel>
    );
  }
  const periodicidade = v.pagamento_periodicidade as PeriodicidadePagamento;
  const indice = v.reajuste_indice as IndiceReajuste;
  return (
    <Painel
      titulo="Condições do contrato"
      rodape={
        <p className="text-xs leading-relaxed text-muted">
          {visao.proposta
            ? `Herdadas da versão ${visao.proposta.versaoNumero ?? '—'} da proposta ${visao.proposta.codigo}, aceita pela empresa. Nenhuma delas foi digitada aqui: para mudar condição, o caminho é um aditivo com aceite novo.`
            : 'Herdadas da versão de proposta aceita. Nenhuma delas foi digitada aqui.'}
        </p>
      }
    >
      <Linhas
        vazio="A versão de proposta de origem não tinha condição nenhuma preenchida."
        linhas={[
          { rotulo: 'Prazo', valor: v.prazo_meses ? `${v.prazo_meses} meses` : null },
          {
            rotulo: 'Fidelidade',
            valor:
              v.fidelidade_meses === null
                ? null
                : v.fidelidade_meses === 0
                  ? 'Sem fidelidade'
                  : `${v.fidelidade_meses} meses`,
          },
          { rotulo: 'Periodicidade', valor: ROTULO_PERIODICIDADE[periodicidade] ?? periodicidade },
          {
            rotulo: 'Vencimento',
            valor: v.pagamento_dia_vencimento ? `Dia ${v.pagamento_dia_vencimento}` : null,
          },
          { rotulo: 'Reajuste', valor: ROTULO_INDICE_REAJUSTE[indice] ?? indice },
          {
            rotulo: 'Periodicidade do reajuste',
            valor: v.reajuste_periodicidade_meses
              ? `A cada ${v.reajuste_periodicidade_meses} meses`
              : null,
          },
          { rotulo: 'Sobre o reajuste', valor: v.reajuste_observacao },
          { rotulo: 'Condições de pagamento', valor: v.pagamento_condicoes },
          { rotulo: 'Escopo', valor: v.escopo },
          { rotulo: 'Observações', valor: v.observacoes },
        ]}
      />
    </Painel>
  );
}

// ---------------------------------------------------------------------------
// Itens e totais, lidos da versão de proposta
// ---------------------------------------------------------------------------

/**
 * Os itens de preço e os dois totais.
 *
 * Vêm da **versão de proposta** apontada pela versão do contrato, porque é lá
 * que o preço vive: `contrato_versoes` não tem coluna de valor (D-224). O
 * rodapé diz isso, para que ninguém procure nesta tela um campo de preço que
 * não existe — e para que a leitura de "quanto vale" tenha uma fonte só.
 */
export function ItensDoContrato({ visao }: { visao: VisaoContrato }) {
  return (
    <Painel
      titulo="Itens e valores"
      rodape={
        <p className="text-xs leading-relaxed text-muted">
          Os valores são os da versão de proposta aceita, lidos dela a cada abertura — o contrato
          não guarda preço em lugar nenhum, e é isso que impede as duas partes de divergirem.
        </p>
      }
    >
      {visao.itens.length === 0 ? (
        <p className="px-4 py-4 text-[0.8125rem] text-muted">
          A versão de proposta de origem está sem item nenhum, então não há valor a publicar.
        </p>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {visao.itens.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="break-words text-[0.9375rem] font-medium leading-snug text-ink">
                    {item.descricao}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    {ROTULO_CATEGORIA_ITEM[item.categoria]} ·{' '}
                    {ROTULO_RECORRENCIA_ITEM[item.recorrencia]} ·{' '}
                    <span className="tabular-nums">
                      {item.quantidade} × {formatarReais(item.valorUnitarioCentavos)}
                    </span>
                  </p>
                  {item.detalhe ? (
                    <p className="mt-1 break-words text-xs leading-relaxed text-ink-soft">
                      {item.detalhe}
                    </p>
                  ) : null}
                </div>
                {/* Desconto em verde e com o sinal, nunca convertido: é o que o
                    contrato diz, e esconder o sinal faria a linha somar na
                    direção errada aos olhos de quem confere. */}
                <p
                  className={`shrink-0 text-[0.9375rem] font-semibold tabular-nums ${
                    item.totalCentavos < 0 ? 'text-success' : 'text-ink'
                  }`}
                >
                  {formatarReais(item.totalCentavos)}
                </p>
              </li>
            ))}
          </ul>
          <dl className="divide-y divide-line border-t border-line bg-surface-sunken/40">
            <div className="flex items-baseline justify-between gap-3 px-4 py-2.5">
              <dt className="text-[0.8125rem] text-muted">Pagamento único</dt>
              <dd className="text-base font-semibold tabular-nums text-navy">
                {formatarReais(visao.totais.unicaCentavos)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 px-4 py-2.5">
              <dt className="text-[0.8125rem] text-muted">Mensalidade</dt>
              <dd className="text-base font-semibold tabular-nums text-navy">
                {formatarReais(visao.totais.mensalCentavos)}
              </dd>
            </div>
          </dl>
        </>
      )}
    </Painel>
  );
}

// ---------------------------------------------------------------------------
// Vigência
// ---------------------------------------------------------------------------

/**
 * Desde quando e até quando o contrato vale.
 *
 * Fica vazio enquanto o contrato não tem aceite, e o painel **diz isso** em vez
 * de desaparecer: "sem vigência" é informação, e painel ausente é lido como
 * "ninguém preencheu ainda". O fim é calculado do prazo herdado no momento do
 * aceite — nunca digitado.
 */
export function VigenciaDoContrato({ visao }: { visao: VisaoContrato }) {
  const { contrato } = visao;
  const inicio = contrato.vigencia_inicio_em;
  return (
    <Painel titulo="Vigência">
      {inicio ? (
        <Linhas
          vazio="—"
          empilhado
          linhas={[
            { rotulo: 'Início', valor: <span className="tabular-nums">{dataBR(inicio)}</span> },
            {
              rotulo: 'Fim',
              valor: contrato.vigencia_fim_em ? (
                <span className="tabular-nums">{dataBR(contrato.vigencia_fim_em)}</span>
              ) : (
                'Sem prazo definido na proposta aceita'
              ),
            },
            {
              rotulo: 'Rescisão',
              valor: contrato.rescindido_em ? (
                <>
                  <span className="tabular-nums">{dataHoraBR(contrato.rescindido_em)}</span>
                  {contrato.rescisao_motivo ? (
                    <span className="mt-1 block break-words text-muted">
                      “{contrato.rescisao_motivo}”
                    </span>
                  ) : null}
                </>
              ) : null,
            },
          ]}
        />
      ) : (
        <p className="px-4 py-3.5 text-[0.8125rem] leading-relaxed text-muted">
          A vigência começa com o aceite: o início é a data do aceite — ou a data informada, quando
          ele foi recebido em papel — e o fim é calculado do prazo herdado da proposta.
        </p>
      )}
    </Painel>
  );
}

// ---------------------------------------------------------------------------
// Evidência do aceite
// ---------------------------------------------------------------------------

/**
 * A evidência do aceite, quando já houve um (seção 5.4).
 *
 * Mostra quem aceitou, quando, por qual caminho, quem transcreveu — quando foi
 * transcrição — e a impressão digital do documento aceito. O painel não oferece
 * abrir o arquivo: isso é rota própria, com link assinado e expiração, e
 * prometer um botão que não existe seria pior que a ausência.
 */
export function EvidenciaDoAceite({ visao }: { visao: VisaoContrato }) {
  const aceite = visao.aceite;
  if (!aceite) return null;
  const origem = eOrigemAceite(aceite.origem) ? ROTULO_ORIGEM_ACEITE[aceite.origem] : aceite.origem;
  return (
    <Painel titulo="Evidência do aceite">
      <Linhas
        vazio="—"
        empilhado
        linhas={[
          {
            rotulo: 'Quem aceitou',
            // Nome e e-mail em linhas próprias: juntos entre parênteses, o
            // e-mail quebrava no ponto do domínio e a evidência ficava
            // ilegível na coluna estreita. `break-all` só no e-mail, que é a
            // única cadeia sem espaço desta tela.
            valor: (
              <>
                {aceite.usuarioNome}
                <span className="mt-0.5 block break-all text-xs text-muted">
                  {aceite.usuarioEmail}
                </span>
              </>
            ),
          },
          {
            rotulo: 'Quando',
            valor: <span className="tabular-nums">{dataHoraBR(aceite.aceitoEm)}</span>,
          },
          { rotulo: 'Caminho', valor: origem },
          { rotulo: 'Transcrito por', valor: aceite.registradoPorNome },
          {
            rotulo: 'Documento aceito',
            valor: (
              <span className="font-mono text-xs" title={aceite.documentoSha256}>
                {aceite.documentoSha256.slice(0, 16)}…
              </span>
            ),
          },
          {
            rotulo: 'O que foi confirmado',
            valor: <span className="text-[0.8125rem] text-ink-soft">{aceite.declaracao}</span>,
          },
        ]}
      />
    </Painel>
  );
}

// ---------------------------------------------------------------------------
// Antes de apresentar
// ---------------------------------------------------------------------------

const FRASE_DA_PENDENCIA: Record<PendenciaDoContrato, string> = {
  versao_ja_congelada:
    'Esta versão já foi congelada sem registro de apresentação. Confira o contrato antes de seguir.',
  sem_itens:
    'A versão de proposta de origem está sem item: o instrumento não diria o que a empresa paga.',
  proposta_ausente:
    'A versão de proposta de onde as condições vieram não está mais no alcance, então não há o que imprimir.',
};

/**
 * O que falta para o contrato poder ser apresentado.
 *
 * Com a lista vazia, o painel **não desaparece**: ele diz que está pronto.
 * Painel ausente é lido como "ninguém conferiu" — mesma escolha da tela da
 * proposta.
 */
export function PendenciasDoContrato({ visao }: { visao: VisaoContrato }) {
  const { pendencias } = visao;
  const apresentado = Boolean(visao.versao?.enviada_em);
  return (
    <Painel titulo={apresentado ? 'Conferência do instrumento' : 'Antes de apresentar'}>
      {pendencias.length === 0 ? (
        <p className="flex items-start gap-2 px-4 py-3.5 text-[0.8125rem] leading-relaxed text-ink-soft">
          <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
          <span>
            {apresentado
              ? 'As condições herdadas e os valores estavam completos quando este instrumento foi apresentado.'
              : 'As condições herdadas e os valores estão completos. Este contrato pode ser apresentado.'}
          </span>
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {pendencias.map((pendencia) => (
            <li
              key={pendencia}
              className="flex items-start gap-2 px-4 py-2.5 text-[0.8125rem] leading-relaxed text-ink-soft"
            >
              <CircleDot className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
              <span>{FRASE_DA_PENDENCIA[pendencia]}</span>
            </li>
          ))}
        </ul>
      )}
    </Painel>
  );
}

/** O aviso de quem abre a tela sem `contrato.editar`: o que falta, e por quê. */
export function SomenteLeituraContrato({ papel }: { papel: string }) {
  return (
    <section className="flex items-start gap-2 rounded-lg border border-line bg-surface-sunken/60 px-4 py-3">
      <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
      <p className="text-[0.8125rem] leading-relaxed text-muted">
        O seu perfil ({papel}) vê este contrato e não o movimenta. Para apresentá-lo ou registrar o
        aceite da empresa, peça a um administrador master a permissão de editar contratos.
      </p>
    </section>
  );
}

/**
 * O histórico de versões: original, aditivos e renovações (tarefa 4.11, seção
 * 5.4: "mantendo histórico").
 *
 * Uma versão por linha, da atual para a original, e cada linha responde quatro
 * perguntas: que versão é, o que ela mudou, se foi apresentada e se foi aceita.
 * Com uma versão só — o caso de todo contrato recém-nascido — o painel não
 * aparece: linha do tempo de um ponto não é linha do tempo, e o que ela diria
 * já está nos painéis ao lado.
 */
export function HistoricoDeVersoes({ visao }: { visao: VisaoContrato }) {
  if (visao.versoes.length < 2) return null;

  return (
    <Painel titulo="Versões do contrato">
      <ol className="divide-y divide-line">
        {visao.versoes.map((versao) => (
          <li key={versao.id} className="min-w-0 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-ink">Versão {versao.numero}</span>
              <Etiqueta tom={versao.tipo === 'ORIGINAL' ? 'neutro' : 'informacao'}>
                {eTipoVersaoContrato(versao.tipo)
                  ? ROTULO_TIPO_VERSAO_CONTRATO[versao.tipo]
                  : versao.tipo}
              </Etiqueta>
              {versao.atual ? <Etiqueta tom="sucesso">Atual</Etiqueta> : null}
            </div>
            {versao.alteracaoResumo ? (
              <p className="mt-1 break-words text-[0.8125rem] leading-relaxed text-ink-soft">
                {versao.alteracaoResumo}
              </p>
            ) : null}
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {versao.enviadaEm
                ? `Apresentada em ${dataHoraBR(versao.enviadaEm)}${
                    versao.enviadaPorNome ? ` por ${versao.enviadaPorNome}` : ''
                  }.`
                : 'Em redação: a empresa não a vê ainda.'}{' '}
              {versao.aceitoEm
                ? `Aceita em ${dataHoraBR(versao.aceitoEm)}${
                    versao.aceitoPorNome ? ` por ${versao.aceitoPorNome}` : ''
                  }.`
                : versao.exigeAceite
                  ? versao.enviadaEm
                    ? 'Aguardando o aceite da empresa.'
                    : 'Exigirá aceite da empresa.'
                  : 'Sem exigência de aceite.'}
            </p>
          </li>
        ))}
      </ol>
    </Painel>
  );
}
