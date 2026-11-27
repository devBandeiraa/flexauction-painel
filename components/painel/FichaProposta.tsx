import * as React from 'react';
import Link from 'next/link';
import { ArrowLeft, CircleCheck, CircleDot, Lock } from 'lucide-react';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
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

/** Painel de rótulo e valor. Mesma moldura das fichas de cliente e interessado. */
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

function Linhas({ linhas, vazio }: { linhas: readonly Linha[]; vazio: string }) {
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
          className="grid gap-0.5 px-4 py-2.5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-4"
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
    <div className="space-y-3">
      <Link
        href={voltarPara}
        className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-muted underline-offset-4 transition-colors hover:text-ink hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Voltar ao cadastro
      </Link>

      <div className="space-y-1.5">
        <p className="font-mono text-xs tracking-wide text-muted tabular-nums">{proposta.codigo}</p>
        {/* `break-words` no título não é enfeite: ele aceita 160 caracteres, e
            um título colado sem espaço — nome de arquivo, URL, identificador de
            sistema — fazia a **página inteira** rolar na horizontal em 1440 px.
            Medido no navegador com o pior caso (2.282 px de rolagem). */}
        <h1 className="break-words font-display text-xl font-semibold leading-tight tracking-[-0.02em] text-navy sm:text-2xl">
          {proposta.titulo}
        </h1>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Etiqueta tom={tomDoStatus(proposta.status)}>
          {ROTULO_STATUS_PROPOSTA[proposta.status]}
        </Etiqueta>
        {versao ? (
          <Etiqueta tom={versao.congelada_em ? 'neutro' : 'informacao'}>
            {versao.congelada_em ? `Versão ${versao.numero}, congelada` : `Versão ${versao.numero}, aberta`}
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
        {lead ? (
          <div className="flex items-baseline gap-1.5">
            <dt>Cadastro</dt>
            <dd>
              <Link
                href={`/admin/interessados/${lead.id}`}
                className="font-medium text-ink-soft underline-offset-4 hover:text-ink hover:underline tabular-nums"
              >
                {lead.protocolo ?? 'sem protocolo'}
              </Link>
            </dd>
          </div>
        ) : null}
        <div className="flex items-baseline gap-1.5">
          <dt>Responsável</dt>
          <dd className="text-ink-soft">{responsavel?.nome ?? 'sem responsável'}</dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt>Criada por</dt>
          <dd className="text-ink-soft">
            {autor?.nome ?? '—'} em <span className="tabular-nums">{dataBR(proposta.criado_em)}</span>
          </dd>
        </div>
      </dl>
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
      <dl className="divide-y divide-line">
        <div className="flex items-baseline justify-between gap-3 px-4 py-3">
          <dt className="text-[0.8125rem] text-muted">Pagamento único</dt>
          <dd className="text-lg font-semibold tabular-nums text-navy">
            {formatarReais(totais.unicaCentavos)}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3 px-4 py-3">
          <dt className="text-[0.8125rem] text-muted">Mensalidade</dt>
          <dd className="text-lg font-semibold tabular-nums text-navy">
            {formatarReais(totais.mensalCentavos)}
          </dd>
        </div>
      </dl>
      <p className="border-t border-line px-4 py-2.5 text-xs leading-relaxed text-muted">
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
  return (
    <Painel titulo={apresentada ? 'Conferência da versão' : 'Antes de apresentar'}>
      {pendencias.length === 0 ? (
        <p className="flex items-start gap-2 px-4 py-3.5 text-[0.8125rem] leading-relaxed text-ink-soft">
          <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
          <span>
            {apresentada
              ? 'As sete condições e os itens estavam completos quando esta versão foi apresentada.'
              : 'As sete condições e os itens estão completos. Esta versão pode ser apresentada.'}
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
    <Painel titulo="Condições comerciais">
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
    </Painel>
  );
}

/** O aviso de quem abre a tela sem `proposta.editar`: o que falta, e por quê. */
export function SomenteLeitura({ papel }: { papel: string }) {
  return (
    <section className="flex items-start gap-2 rounded-lg border border-line bg-surface-sunken/60 px-4 py-3">
      <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
      <p className="text-[0.8125rem] leading-relaxed text-muted">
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
      <ul className="divide-y divide-line">
        {visao.anteriores.map((v) => (
          <li key={v.id} className="px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="text-[0.9375rem] font-medium text-ink">Versão {v.numero}</p>
              <p className="text-[0.8125rem] tabular-nums text-ink-soft">
                {formatarReais(v.unicaCentavos)} único · {formatarReais(v.mensalCentavos)}/mês
              </p>
            </div>
            <p className="mt-0.5 text-xs text-muted">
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
    <Painel titulo="Itens de preço">
      {visao.itens.length === 0 ? (
        <p className="px-4 py-4 text-[0.8125rem] text-muted">
          Nenhum item lançado nesta versão, então ela não tem valor.
        </p>
      ) : (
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
      )}
    </Painel>
  );
}
