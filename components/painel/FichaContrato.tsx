import * as React from 'react';
import Link from 'next/link';
import { ArrowLeft, CircleCheck, CircleDot, Lock } from 'lucide-react';
import { classesBotao } from '@/components/ui/Botao';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { cn } from '@/lib/utils';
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
import {
  CAIXA,
  CALLOUT,
  CALLOUT_ALERTA,
  CALLOUT_INFO,
  CARTAO_LATERAL,
  CARTAO_LATERAL_TITULO,
  KV_CHAVE,
  KV_LINHA,
  KV_LISTA,
  KV_VALOR,
  LINHA_LISTA,
  LINHA_VALOR,
  LINK_PEQUENO,
  NOTA,
  SECAO,
  SECAO_CABECALHO,
  SECAO_TITULO,
  TEXTO,
  TEXTO_APOIO,
  TIPO,
} from './estilo';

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

/**
 * Cartão da coluna lateral (vigência, evidência, conferência): o `.card` de
 * 18 px do canvas, com título 14/600. Mesma moldura da tela da proposta.
 */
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
    <section className={CARTAO_LATERAL}>
      <h2 className={CARTAO_LATERAL_TITULO}>{titulo}</h2>
      {children}
      {rodape ? <div className="border-t border-fx-border pt-3">{rodape}</div> : null}
    </section>
  );
}

/**
 * Seção da coluna de leitura (condições, itens, versões): o `.sec` do canvas,
 * com a barra de seção. O cartão que as reúne é da página — as três seções
 * moram num cartão só, como no canvas.
 */
function Secao({
  titulo,
  children,
  rodape,
}: {
  titulo: string;
  children: React.ReactNode;
  rodape?: React.ReactNode;
}) {
  return (
    <section className={SECAO}>
      <div className={SECAO_CABECALHO}>
        <h2 className={SECAO_TITULO}>{titulo}</h2>
      </div>
      {children}
      {rodape ? <div className="border-t border-fx-border pt-3">{rodape}</div> : null}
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
   * Os cartões da coluna lateral têm 340 px de largura, e a grade de duas
   * colunas reserva 160 px para o rótulo: o valor ficava com menos da metade,
   * e um nome com sobrenome composto ou um e-mail quebravam em quatro linhas
   * picadas. Medido na captura do contrato ativo, em 1440 px.
   */
  empilhado?: boolean;
}) {
  const visiveis = linhas.filter(
    (l) => l.valor !== null && l.valor !== undefined && l.valor !== '',
  );
  if (visiveis.length === 0) {
    return <p className={TEXTO_APOIO}>{vazio}</p>;
  }
  if (empilhado) {
    // Empilhado é a coluna lateral: linhas com borda em cima, como os totais
    // do canvas, e o rótulo em 12 acima do valor.
    return (
      <dl>
        {visiveis.map((linha) => (
          <div key={linha.rotulo} className="grid gap-0.5 border-t border-fx-border py-2">
            <dt className="text-[12px] leading-4 text-fx-text-2">{linha.rotulo}</dt>
            <dd className={cn(KV_VALOR, 'text-[13px] leading-[18px]')}>{linha.valor}</dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <dl className={KV_LISTA}>
      {visiveis.map((linha) => (
        <div key={linha.rotulo} className={KV_LINHA}>
          <dt className={KV_CHAVE}>{linha.rotulo}</dt>
          <dd className={KV_VALOR}>{linha.valor}</dd>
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
    // O "voltar" do canvas fica ao lado do título; aqui ele leva o rótulo
    // escrito, porque é o texto que a tela já tinha.
    <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
      <Link
        href={voltarPara}
        className={cn(classesBotao({ variante: 'neutro', tamanho: 'md' }), 'shrink-0')}
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        {/* O destino tem dois ramos (proposta de origem ou ficha da empresa):
            um rótulo fixo mentia o segundo. */}
        {proposta ? 'Voltar à proposta' : 'Voltar à empresa'}
      </Link>

      <div className="min-w-0 flex-1 basis-[240px]">
        <p className="font-mono text-[12px] leading-4 tabular-nums text-fx-text-2">
          {contrato.codigo}
        </p>
        {/* Quebra em qualquer ponto pela mesma medição da proposta: 160
            caracteres colados sem espaço faziam a página inteira rolar na
            horizontal em 1440 px. */}
        <h1 className={cn(TIPO.h1, 'mt-1 [overflow-wrap:anywhere]')}>{contrato.titulo}</h1>

        <div className="mt-3 flex flex-wrap items-center gap-2">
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

        {/* Os dois links da faixa têm alvo de 36 px pelo `after`, preso ao par
            rótulo–valor (`relative` no div, não no link): o `dd` trunca, e um
            `after` medido pelo link seria cortado pelo `overflow` dele. O
            espaço entre linhas é o da extensão, para um alvo não cobrir o
            vizinho de baixo quando a faixa quebra. */}
        <dl className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-3 text-[12px] leading-4 text-fx-text-2">
          <div className="relative flex min-w-0 max-w-full items-baseline gap-1.5">
            <dt>Empresa</dt>
            <dd className="min-w-0 truncate">
              {/* `title` com a truncagem, como na carteira e na ficha do
                  interessado: em 320 px a contraparte do instrumento fica
                  ilegível e não há outro lugar que mostre o nome inteiro. */}
              <Link
                href={`/admin/clientes/${empresa.id}`}
                className={cn(LINK_PEQUENO, 'after:absolute after:inset-x-0 after:-inset-y-[11px]')}
                title={empresa.nome}
              >
                {empresa.nome}
              </Link>
            </dd>
          </div>
          {proposta ? (
            <div className="relative flex items-baseline gap-1.5">
              <dt>Proposta</dt>
              <dd>
                <Link
                  href={`/admin/propostas/${proposta.id}`}
                  className={cn(
                    LINK_PEQUENO,
                    'tabular-nums after:absolute after:inset-x-0 after:-inset-y-[11px]',
                  )}
                >
                  {proposta.codigo}
                </Link>
              </dd>
            </div>
          ) : null}
          <div className="flex items-baseline gap-1.5">
            <dt>Responsável</dt>
            <dd className="font-medium text-fx-text-1">{responsavel?.nome ?? 'sem responsável'}</dd>
          </div>
          <div className="flex items-baseline gap-1.5">
            <dt>Criado por</dt>
            <dd className="font-medium text-fx-text-1">
              {autor?.nome ?? '—'} em{' '}
              <span className="tabular-nums">{dataBR(contrato.criado_em)}</span>
            </dd>
          </div>
        </dl>
      </div>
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
      <Secao titulo="Condições do contrato">
        <p className={TEXTO_APOIO}>Este contrato não tem versão. Recarregue a página.</p>
      </Secao>
    );
  }
  const periodicidade = v.pagamento_periodicidade as PeriodicidadePagamento;
  const indice = v.reajuste_indice as IndiceReajuste;
  return (
    <Secao
      titulo="Condições do contrato"
      rodape={
        <p className={NOTA}>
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
    </Secao>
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
    <Secao
      titulo="Itens e valores"
      rodape={
        <p className={NOTA}>
          Os valores são os da versão de proposta aceita, lidos dela a cada abertura — o contrato
          não guarda preço em lugar nenhum, e é isso que impede as duas partes de divergirem.
        </p>
      }
    >
      {visao.itens.length === 0 ? (
        <p className={TEXTO_APOIO}>
          A versão de proposta de origem está sem item nenhum, então não há valor a publicar.
        </p>
      ) : (
        <div>
          {/* Linhas do canvas ("Itens de preço"): borda em cima, descrição
              13/600 e a linha de apoio em 12; os totais seguem no mesmo
              ritmo, como a conta que fecha a lista. */}
          <ul>
            {visao.itens.map((item) => (
              <li
                key={item.id}
                className={cn(LINHA_LISTA, 'flex flex-wrap items-start justify-between gap-x-4 gap-y-1')}
              >
                <div className="min-w-0 flex-1">
                  <p className="break-words text-[13px] font-semibold leading-[18px] text-fx-text-1">
                    {item.descricao}
                  </p>
                  <p className="mt-0.5 text-[12px] leading-4 text-fx-text-2">
                    {ROTULO_CATEGORIA_ITEM[item.categoria]} ·{' '}
                    {ROTULO_RECORRENCIA_ITEM[item.recorrencia]} ·{' '}
                    <span className="tabular-nums">
                      {item.quantidade} × {formatarReais(item.valorUnitarioCentavos)}
                    </span>
                  </p>
                  {item.detalhe ? (
                    <p className={cn('mt-1 break-words', NOTA)}>{item.detalhe}</p>
                  ) : null}
                </div>
                {/* Desconto em verde e com o sinal, nunca convertido: é o que o
                    contrato diz, e esconder o sinal faria a linha somar na
                    direção errada aos olhos de quem confere. */}
                <p
                  className={cn(
                    'shrink-0 text-[13px] font-bold leading-[18px] tabular-nums',
                    item.totalCentavos < 0 ? 'text-fx-ok-strong' : 'text-fx-text-1',
                  )}
                >
                  {formatarReais(item.totalCentavos)}
                </p>
              </li>
            ))}
          </ul>
          <dl>
            <div className={LINHA_VALOR}>
              <dt className={TEXTO_APOIO}>Pagamento único</dt>
              <dd className="text-[15px] font-bold leading-[22px] tabular-nums text-fx-text-1">
                {formatarReais(visao.totais.unicaCentavos)}
              </dd>
            </div>
            <div className={LINHA_VALOR}>
              <dt className={TEXTO_APOIO}>Mensalidade</dt>
              <dd className="text-[15px] font-bold leading-[22px] tabular-nums text-fx-text-1">
                {formatarReais(visao.totais.mensalCentavos)}
              </dd>
            </div>
          </dl>
        </div>
      )}
    </Secao>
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
                    <span className="mt-1 block font-normal text-fx-text-2">
                      “{contrato.rescisao_motivo}”
                    </span>
                  ) : null}
                </>
              ) : null,
            },
          ]}
        />
      ) : (
        <p className={TEXTO_APOIO}>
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
                <span className="mt-0.5 block break-all text-[12px] font-normal leading-4 text-fx-text-2">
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
              <span className="font-mono text-[12px]" title={aceite.documentoSha256}>
                {aceite.documentoSha256.slice(0, 16)}…
              </span>
            ),
          },
          {
            rotulo: 'O que foi confirmado',
            valor: <span className="font-normal text-fx-text-2">{aceite.declaracao}</span>,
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
  const titulo = apresentado ? 'Conferência do instrumento' : 'Antes de apresentar';
  // O callout do canvas ("Antes de apresentar"): azul com o visto quando está
  // pronto, laranja com a lista quando falta algo. O título continua `h2`,
  // como nos cartões vizinhos — muda o desenho, não a estrutura.
  if (pendencias.length === 0) {
    return (
      <section className={cn(CALLOUT, CALLOUT_INFO)}>
        <CircleCheck className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <h2 className="font-semibold">{titulo}</h2>
          <p className="mt-0.5">
            {apresentado
              ? 'As condições herdadas e os valores estavam completos quando este instrumento foi apresentado.'
              : 'As condições herdadas e os valores estão completos. Este contrato pode ser apresentado.'}
          </p>
        </div>
      </section>
    );
  }
  return (
    <section className={cn(CALLOUT, CALLOUT_ALERTA, 'flex-col gap-2')}>
      <h2 className="font-semibold">{titulo}</h2>
      <ul className="space-y-1.5">
        {pendencias.map((pendencia) => (
          <li key={pendencia} className="flex items-start gap-2">
            <CircleDot className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0">{FRASE_DA_PENDENCIA[pendencia]}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** O aviso de quem abre a tela sem `contrato.editar`: o que falta, e por quê. */
export function SomenteLeituraContrato({ papel }: { papel: string }) {
  return (
    <section className={cn(CAIXA, 'flex items-start gap-2.5 px-4 py-3')}>
      <Lock className="mt-px h-4 w-4 shrink-0 text-fx-text-2" aria-hidden="true" />
      <p className={TEXTO_APOIO}>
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
    <Secao titulo="Versões do contrato">
      <ol>
        {visao.versoes.map((versao) => (
          <li key={versao.id} className={cn(LINHA_LISTA, 'min-w-0')}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] font-semibold leading-[18px] text-fx-text-1">
                Versão {versao.numero}
              </span>
              <Etiqueta tom={versao.tipo === 'ORIGINAL' ? 'neutro' : 'informacao'}>
                {eTipoVersaoContrato(versao.tipo)
                  ? ROTULO_TIPO_VERSAO_CONTRATO[versao.tipo]
                  : versao.tipo}
              </Etiqueta>
              {versao.atual ? <Etiqueta tom="sucesso">Atual</Etiqueta> : null}
            </div>
            {versao.alteracaoResumo ? (
              <p className={cn('mt-1 break-words', TEXTO)}>{versao.alteracaoResumo}</p>
            ) : null}
            <p className={cn('mt-1', NOTA)}>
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
    </Secao>
  );
}
