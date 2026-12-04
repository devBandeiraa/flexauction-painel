import * as React from 'react';
import Link from 'next/link';
import { ArrowLeft, CircleCheck, CircleDot, Lock } from 'lucide-react';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { classesBotao } from '@/components/ui/Botao';
import { cn } from '@/lib/utils';
import { dataBR, dataHoraBR } from '@/lib/dominio/formato';
import { formatarReais } from '@/lib/dominio/dinheiro';
import {
  ROTULO_CATEGORIA_ITEM,
  ROTULO_INDICE_REAJUSTE,
  ROTULO_PERIODICIDADE,
  ROTULO_RECORRENCIA_ITEM,
  ROTULO_STATUS_PROPOSTA,
  type IndiceReajuste,
  type PeriodicidadePagamento,
  type StatusProposta,
} from '@/lib/dominio/proposta';
import type { PendenciaDeMontagem, VisaoProposta } from '@/lib/propostas/visao-proposta';
import {
  CAIXA,
  CALLOUT,
  CALLOUT_ALERTA,
  CALLOUT_INFO,
  CARTAO_LATERAL,
  CARTAO_LATERAL_TITULO,
  CARTAO_SECOES,
  KV_CHAVE,
  KV_LINHA,
  KV_LISTA,
  KV_VALOR,
  LINHA_LISTA,
  LINHA_VALOR,
  LINK_PEQUENO,
  NOTA,
  PAGINA_APOIO,
  SECAO,
  SECAO_CABECALHO,
  SECAO_TITULO,
  TEXTO_APOIO,
  TIPO,
} from './estilo';

/**
 * Os painéis de leitura da tela do construtor de proposta (tarefa 3.11b).
 *
 * Componentes de **servidor**: eles só desenham o que a visão trouxe. Tudo o
 * que escreve mora em `ConstrutorProposta.tsx`, que é `'use client'`. A
 * separação não é estética — a visão alcança o banco, e um componente de
 * cliente que a importasse quebraria o build (D-111).
 */

/** Mesmo mapa de tom em toda superfície: uma proposta não muda de cor ao abrir. */
function tomDoStatus(status: StatusProposta): TomEtiqueta {
  if (status === 'ACEITA') return 'sucesso';
  if (status === 'RECUSADA') return 'erro';
  if (status === 'EXPIRADA') return 'alerta';
  if (status === 'ENVIADA') return 'informacao';
  return 'neutro';
}

/**
 * Cartão da coluna lateral (`.card` de 18 px do canvas): título 14/600 e o
 * conteúdo logo abaixo. Mesma cabeça do painel do ciclo, em `CicloProposta`.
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
 * Cartão da coluna da montagem, com a seção do canvas (`.sec-h`) por cabeça:
 * é o mesmo desenho dos formulários de `ConstrutorProposta`, para a leitura e a
 * edição das condições não parecerem telas diferentes.
 */
function PainelPrincipal({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className={CARTAO_SECOES}>
      <div className={SECAO}>
        <div className={SECAO_CABECALHO}>
          <h2 className={SECAO_TITULO}>{titulo}</h2>
        </div>
        {children}
      </div>
    </section>
  );
}

type Linha = { rotulo: string; valor: React.ReactNode };

function Linhas({ linhas, vazio }: { linhas: readonly Linha[]; vazio: string }) {
  const visiveis = linhas.filter(
    (l) => l.valor !== null && l.valor !== undefined && l.valor !== '',
  );
  if (visiveis.length === 0) {
    return <p className={TEXTO_APOIO}>{vazio}</p>;
  }
  return (
    <dl className={KV_LISTA}>
      {visiveis.map((linha) => (
        <div key={linha.rotulo} className={cn(KV_LINHA, 'sm:grid-cols-[12rem_minmax(0,1fr)]')}>
          <dt className={KV_CHAVE}>{linha.rotulo}</dt>
          <dd className={cn(KV_VALOR, 'break-words')}>{linha.valor}</dd>
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------------------
// Cabeçalho
// ---------------------------------------------------------------------------

/**
 * Quem é esta proposta: o número que a equipe cita por telefone, o título, o
 * estado, e os links para a empresa e para o cadastro de origem.
 *
 * O número vem **antes** do título e em `tabular-nums`: é por ele que a
 * proposta é citada ("a PROP-2026-0007"), e dois números de larguras
 * diferentes empilhados na lista seriam ilegíveis.
 */
export function CabecalhoProposta({
  visao,
  voltarPara,
}: {
  visao: VisaoProposta;
  voltarPara: string;
}) {
  const { proposta, versao, empresa, lead, responsavel, autor } = visao;
  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
      <Link
        href={voltarPara}
        className={cn(classesBotao({ variante: 'neutro', tamanho: 'md' }), 'shrink-0')}
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Voltar ao cadastro
      </Link>

      <div className="min-w-0 flex-1 basis-[240px]">
        <p className="font-mono text-[12px] leading-4 tabular-nums text-fx-text-2">
          {proposta.codigo}
        </p>
        {/* `break-words` no título não é enfeite: ele aceita 160 caracteres, e
            um título colado sem espaço — nome de arquivo, URL, identificador de
            sistema — fazia a **página inteira** rolar na horizontal em 1440 px.
            Medido no navegador com o pior caso (2.282 px de rolagem). */}
        <h1 className={cn(TIPO.h1, 'mt-1 break-words')}>{proposta.titulo}</h1>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Etiqueta tom={tomDoStatus(proposta.status)}>
            {ROTULO_STATUS_PROPOSTA[proposta.status]}
          </Etiqueta>
          {versao ? (
            <Etiqueta tom={versao.congelada_em ? 'neutro' : 'informacao'}>
              {versao.congelada_em ? `Versão ${versao.numero}, congelada` : `Versão ${versao.numero}, aberta`}
            </Etiqueta>
          ) : null}
        </div>

        {/* Os dois links ganham alvo de 36 px pelo `after`, preso ao `div` do
            par (`relative`) e não ao link: o `dd` da empresa trunca, e um
            `after` preso ao link seria recortado por ele. O respiro vertical
            entre linhas (10 px) é o que o alvo estendido ocupa. */}
        <dl className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-2.5 text-[12px] leading-4 text-fx-text-2">
          <div className="relative flex min-w-0 items-baseline gap-1.5">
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
          {lead ? (
            <div className="relative flex items-baseline gap-1.5">
              <dt>Cadastro</dt>
              <dd>
                <Link
                  href={`/admin/interessados/${lead.id}`}
                  className={cn(
                    LINK_PEQUENO,
                    'tabular-nums after:absolute after:inset-x-0 after:-inset-y-[11px]',
                  )}
                >
                  {lead.protocolo ?? 'sem protocolo'}
                </Link>
              </dd>
            </div>
          ) : null}
          <div className="flex items-baseline gap-1.5">
            <dt>Responsável</dt>
            <dd className="font-medium text-fx-text-1">{responsavel?.nome ?? 'sem responsável'}</dd>
          </div>
          <div className="flex items-baseline gap-1.5">
            <dt>Criada por</dt>
            <dd className="font-medium text-fx-text-1">
              {autor?.nome ?? '—'} em <span className="tabular-nums">{dataBR(proposta.criado_em)}</span>
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Os dois totais
// ---------------------------------------------------------------------------

/**
 * Os dois totais da versão, e são dois porque a cobrança é de dois tipos.
 *
 * Não existe um terceiro número somando os dois, e a ausência é deliberada:
 * ele não apareceria em nenhuma fatura. Quem precisa do "valor do contrato"
 * precisa de prazo × mensalidade + único, que é conta de contrato (3.14) e não
 * de proposta.
 *
 * `tabular-nums` nos dois: sem isto os dígitos mudam de largura entre uma
 * releitura e outra, e dois valores empilhados deixam de alinhar na vírgula.
 */
export function TotaisDaProposta({ visao }: { visao: VisaoProposta }) {
  const { totais } = visao;
  return (
    <Painel titulo="Totais da versão">
      {/* Linhas do canvas (borda em cima, rótulo em text-2, valor em 700). Os
          dois totais em 15 px, um degrau acima do texto: são o número que a
          pessoa está tentando acertar enquanto lança item. */}
      <dl>
        <div className={LINHA_VALOR}>
          <dt className={TEXTO_APOIO}>Pagamento único</dt>
          <dd className="text-[15px] font-bold leading-[22px] tabular-nums text-fx-text-1">
            {formatarReais(totais.unicaCentavos)}
          </dd>
        </div>
        <div className={LINHA_VALOR}>
          <dt className={TEXTO_APOIO}>Mensalidade</dt>
          <dd className="text-[15px] font-bold leading-[22px] tabular-nums text-fx-text-1">
            {formatarReais(totais.mensalCentavos)}
          </dd>
        </div>
      </dl>
      <p className={cn(NOTA, 'border-t border-fx-border pt-2.5')}>
        {totais.itens === 0
          ? 'Nenhum item lançado ainda.'
          : `${totais.itens} ${totais.itens === 1 ? 'item' : 'itens'} nesta versão. Os totais são somados a cada leitura, nunca gravados: o que a lista diz é o que a proposta vale.`}
      </p>
    </Painel>
  );
}

// ---------------------------------------------------------------------------
// Pendências de montagem
// ---------------------------------------------------------------------------

/**
 * O que falta para esta versão poder ser apresentada.
 *
 * Não é validação de entrada: montar é incremental, e quem lança o desconto
 * antes do item deixa o total negativo por um instante. A conferência fica na
 * saída, e esta é a saída — é a lista que o congelamento (3.12) vai recusar.
 *
 * Com a lista vazia, o painel **não desaparece**: ele diz que está pronta.
 * Painel ausente é lido como "ninguém conferiu".
 */
const FRASE_DA_PENDENCIA: Record<PendenciaDeMontagem, string> = {
  sem_item: 'Nenhum item de preço lançado: a proposta não tem valor.',
  total_unico_negativo:
    'O desconto de implantação passou do que foi cobrado: o pagamento único ficou negativo.',
  total_mensal_negativo:
    'O desconto de mensalidade passou do que foi cobrado: a mensalidade ficou negativa.',
  sem_escopo: 'O escopo não foi escrito: é o que a empresa lê como "o que está incluído".',
  sem_prazo: 'O prazo da contratação não foi definido.',
  sem_vencimento: 'O dia do vencimento não foi definido.',
  validade_vencida: 'A validade da proposta já passou: estenda a data antes de apresentá-la.',
  fidelidade_maior_que_prazo: 'A fidelidade passa do prazo contratado.',
};

export function PendenciasDaProposta({ visao }: { visao: VisaoProposta }) {
  const { pendencias } = visao;
  // Depois do envio o painel fala no passado. Dizer "pode ser apresentada" de
  // uma versão que já foi é afirmar o que não é verdade — e a frase existe
  // justamente para responder "dá para enviar?".
  const apresentada = Boolean(visao.ciclo?.enviadaEm);
  const titulo = apresentada ? 'Conferência da versão' : 'Antes de apresentar';
  // O callout do canvas ("Antes de apresentar"): azul com o visto quando está
  // completa, laranja com a lista quando falta algo. Título e frases são os
  // mesmos de antes; muda só a moldura.
  return pendencias.length === 0 ? (
    <section className={cn(CALLOUT, CALLOUT_INFO)}>
      <CircleCheck className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <h2 className="font-semibold">{titulo}</h2>
        <p className="mt-0.5">
          {apresentada
            ? 'As sete condições e os itens estavam completos quando esta versão foi apresentada.'
            : 'As sete condições e os itens estão completos. Esta versão pode ser apresentada.'}
        </p>
      </div>
    </section>
  ) : (
    <section className={cn(CALLOUT, CALLOUT_ALERTA, 'flex-col gap-2')}>
      <h2 className="font-semibold">{titulo}</h2>
      <ul className="space-y-1.5">
        {pendencias.map((pendencia) => (
          <li key={pendencia} className="flex items-start gap-2">
            <CircleDot className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{FRASE_DA_PENDENCIA[pendencia]}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Condições gravadas, em leitura
// ---------------------------------------------------------------------------

/**
 * As condições como estão gravadas hoje.
 *
 * Existe ao lado do formulário que as edita, e não no lugar dele, por um
 * motivo medido em telas parecidas: formulário mostra o que **vai** ser
 * gravado, e depois de uma recusa o que está no campo não é o que está no
 * banco. Esta leitura é a resposta a "o que a proposta diz agora".
 *
 * Só aparece para quem não pode editar — para quem pode, o formulário já
 * mostra os valores e um segundo lugar com os mesmos números viraria a dúvida
 * de qual dos dois é o atual.
 */
export function CondicoesEmLeitura({ visao }: { visao: VisaoProposta }) {
  const v = visao.versao;
  if (!v) return null;
  const periodicidade = v.pagamento_periodicidade as PeriodicidadePagamento;
  const indice = v.reajuste_indice as IndiceReajuste;
  return (
    <PainelPrincipal titulo="Condições comerciais">
      <Linhas
        vazio="Nenhuma condição definida ainda."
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
          { rotulo: 'Validade', valor: v.valida_ate ? dataBR(v.valida_ate) : null },
          { rotulo: 'Condições de pagamento', valor: v.pagamento_condicoes },
          { rotulo: 'Escopo', valor: v.escopo },
          { rotulo: 'Observações', valor: v.observacoes },
        ]}
      />
    </PainelPrincipal>
  );
}

/** O aviso de quem abre a tela sem `proposta.editar`: o que falta, e por quê. */
export function SomenteLeitura({ papel }: { papel: string }) {
  return (
    <section className={cn(CAIXA, 'flex items-start gap-2.5 px-4 py-3')}>
      <Lock className="mt-px h-4 w-4 shrink-0 text-fx-text-2" aria-hidden="true" />
      <p className={TEXTO_APOIO}>
        O seu perfil ({papel}) vê esta proposta e não a edita. Para montar condição e item, peça a
        um administrador master a permissão de editar propostas.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Versões anteriores
// ---------------------------------------------------------------------------

/**
 * O histórico de versões que a seção 6.4 pede.
 *
 * Cada linha traz os dois totais daquela versão, e eles vêm do banco somados
 * pela mesma expressão da leitura — "condições anteriores" sem os valores
 * anteriores seria metade do histórico.
 *
 * O painel inteiro só aparece quando há versão anterior: proposta na versão 1,
 * que é a maioria, não tem histórico a mostrar e um painel vazio só ocuparia a
 * primeira dobra.
 */
export function VersoesAnteriores({ visao }: { visao: VisaoProposta }) {
  if (visao.anteriores.length === 0) return null;
  return (
    <Painel titulo="Versões anteriores">
      <ul>
        {visao.anteriores.map((v) => (
          <li key={v.id} className={cn(LINHA_LISTA, 'py-2.5')}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="text-[13px] font-semibold leading-[18px] text-fx-text-1">
                Versão {v.numero}
              </p>
              <p className="text-[12px] leading-4 tabular-nums text-fx-text-1">
                {formatarReais(v.unicaCentavos)} único · {formatarReais(v.mensalCentavos)}/mês
              </p>
            </div>
            <p className={cn(TIPO.legenda, 'mt-1')}>
              {v.itens} {v.itens === 1 ? 'item' : 'itens'}
              {v.enviadaEm ? ` · enviada em ${dataHoraBR(v.enviadaEm)}` : ''}
              {v.congeladaEm ? ` · congelada em ${dataHoraBR(v.congeladaEm)}` : ' · nunca congelada'}
              {v.decisao ? ` · ${v.decisao.toLowerCase()}` : ''}
            </p>
          </li>
        ))}
      </ul>
    </Painel>
  );
}

// ---------------------------------------------------------------------------
// Itens, em leitura
// ---------------------------------------------------------------------------

/**
 * A lista de itens quando ela não é editável: perfil sem `proposta.editar`, ou
 * versão já congelada.
 *
 * Ela **tem** de existir nos dois casos. Sem ela, quem abre a proposta para
 * conferir o valor (o financeiro é o caso óbvio) veria os dois totais sem as
 * linhas que os produzem — um número sem origem, que ninguém consegue checar.
 * E a versão congelada ficaria com o histórico de condições e sem o de preços,
 * que é metade do que a seção 6.4 pede guardar.
 *
 * O desconto aparece em verde e com o sinal, nunca convertido: "-R$ 1.200,00"
 * é o que o contrato diz, e esconder o sinal faria a linha somar na direção
 * errada aos olhos de quem confere.
 */
export function ItensEmLeitura({ visao }: { visao: VisaoProposta }) {
  return (
    <PainelPrincipal titulo="Itens de preço">
      {visao.itens.length === 0 ? (
        <p className={TEXTO_APOIO}>Nenhum item lançado nesta versão, então ela não tem valor.</p>
      ) : (
        <ul className="border-b border-fx-border">
          {visao.itens.map((item) => (
            <li
              key={item.id}
              className={cn(LINHA_LISTA, 'flex flex-wrap items-start justify-between gap-x-4 gap-y-1')}
            >
              <div className="min-w-0 flex-1">
                <p className="break-words text-[13px] font-semibold leading-[18px] text-fx-text-1">
                  {item.descricao}
                </p>
                <p className={cn(TIPO.legenda, 'mt-0.5')}>
                  {ROTULO_CATEGORIA_ITEM[item.categoria]} ·{' '}
                  {ROTULO_RECORRENCIA_ITEM[item.recorrencia]} ·{' '}
                  <span className="tabular-nums">
                    {item.quantidade} × {formatarReais(item.valorUnitarioCentavos)}
                  </span>
                </p>
                {item.detalhe ? (
                  <p className={cn(NOTA, 'mt-1 break-words text-fx-text-1')}>{item.detalhe}</p>
                ) : null}
              </div>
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
      )}
    </PainelPrincipal>
  );
}
