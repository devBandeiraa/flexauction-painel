import Link from 'next/link';
import { ArrowRight, TriangleAlert } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { formatarReais } from '@/lib/dominio/dinheiro';
import type { BlocoExecutivo } from '@/lib/metricas/carteira';
import type { ContasEmAberto, ReceitaExecutiva } from '@/lib/metricas/receita';
import { mesBR, porcentagem } from './formato-executivo';

/**
 * Visão executiva — receita (seção 6.1; tarefa 7.2).
 *
 * Componente de **servidor**, como a seção de carteira: não há nada a
 * interagir, e receita de todos os clientes é o dado mais concentrado do
 * sistema — não atravessa a fronteira para o navegador sem motivo.
 *
 * ---------------------------------------------------------------------------
 * O que a tela se recusa a fazer
 * ---------------------------------------------------------------------------
 * 1. **Não soma previsão com realizado.** As duas colunas da previsão ficam
 *    lado a lado, cada uma rotulada, e não há total que as una — é a mesma
 *    disciplina do módulo e dos relatórios financeiros.
 * 2. **Não chama faturado de recebido.** A composição por tipo é o que foi
 *    *cobrado*; o que entrou aparece ao lado, com a palavra certa.
 * 3. **Não desenha zero onde falta dado.** Sem fatura nenhuma, a tela diz que
 *    não há e aponta onde a primeira nasce. Sem permissão financeira, diz o
 *    motivo. Nenhum valor desta tela é de exemplo.
 *
 * ---------------------------------------------------------------------------
 * Por que a faixa e as tabelas, e não cartões
 * ---------------------------------------------------------------------------
 * A pergunta da reunião não é "quanto é o MRR" isolado, é "quanto entra por
 * mês, quanto falta entrar e quanto está preso". Faixa única para os números de
 * relance e tabelas para a composição, no mesmo vocabulário que a equipe já lê
 * em Financeiro — grade de cartões separaria em caixas números que são leituras
 * do mesmo dinheiro.
 */

const CARTAO = 'rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]';
const CARTAO_TABELA = `min-w-0 overflow-hidden ${CARTAO}`;
const CABECALHO_CARTAO =
  'flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-3';
const TITULO_SECAO = 'text-sm font-medium text-navy';
const NOTA = 'mt-0.5 text-xs text-muted';
const TH = 'px-3 py-2 text-left font-medium text-muted';
const TH_NUM = 'px-3 py-2 text-right font-medium text-muted';
const TD = 'px-3 py-2.5 text-ink-soft';
const TD_NUM = 'whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-ink-soft';
const TD_NUM_FORTE = 'whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-navy';
const LINK =
  'font-medium text-ink-soft underline decoration-line-strong decoration-1 underline-offset-2 transition-colors duration-150 hover:text-navy hover:decoration-coral';

/** Valor em centavos; zero vira travessão quando zero significa "não houve". */
function reais(centavos: number, zeroComoTraco = false): string {
  if (zeroComoTraco && centavos === 0) return '—';
  return formatarReais(centavos);
}

function plural(n: number, um: string, muitos: string): string {
  return n === 1 ? um : muitos;
}

export type DashboardReceitaProps = {
  receita: BlocoExecutivo<ReceitaExecutiva>;
};

export function DashboardReceita({ receita }: DashboardReceitaProps) {
  if (!receita.disponivel) {
    return (
      <section aria-labelledby="exec-receita" className="space-y-3">
        <TituloDaSecao />
        <Aviso tom="informacao" titulo="Você não tem acesso aos números de receita">
          <p>{receita.motivo}</p>
        </Aviso>
      </section>
    );
  }

  const { valor } = receita;

  return (
    <section aria-labelledby="exec-receita" className="space-y-5">
      <TituloDaSecao />

      <Recorrente valor={valor} />

      {valor.faturada.carteiraInteiraVazia ? (
        <SemFatura />
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <Composicao valor={valor} />
          <Contas contas={valor.contas} />
        </div>
      )}

      <Prevista valor={valor} />

      {valor.faturada.truncada || valor.contas.truncada ? (
        <Aviso tom="alerta" titulo="Os totais estão incompletos">
          <p>
            O recorte bateu no teto de faturas que o sistema agrega de uma vez, então os valores
            acima somam só parte da carteira. Para os números fechados, use os{' '}
            <Link href="/admin/financeiro/relatorios" className={LINK}>
              relatórios financeiros
            </Link>{' '}
            com um período menor.
          </p>
        </Aviso>
      ) : null}
    </section>
  );
}

function TituloDaSecao() {
  return (
    <div className="space-y-1">
      <h2
        id="exec-receita"
        className="font-display text-lg font-semibold tracking-[-0.02em] text-navy"
      >
        Receita
      </h2>
      <p className="max-w-[70ch] text-sm text-muted">
        O que a carteira cobra por mês, o que foi faturado no último ano, o que está em aberto e o
        que deve entrar. Cada número é soma de fatura, pagamento ou contrato registrado.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Receita recorrente
// ---------------------------------------------------------------------------

function Recorrente({ valor }: { valor: ReceitaExecutiva }) {
  const { recorrente, faturada, contas } = valor;

  const itens: Array<{
    rotulo: string;
    valor: string;
    detalhe: string;
    destaque?: boolean;
    alarme?: boolean;
  }> = [
    {
      rotulo: 'MRR',
      valor: recorrente.assinaturas === 0 ? '—' : reais(recorrente.mrrCentavos),
      detalhe:
        recorrente.assinaturas === 0
          ? 'Nenhuma assinatura cobrando hoje'
          : `${recorrente.assinaturas} ${plural(
              recorrente.assinaturas,
              'assinatura que cobra',
              'assinaturas que cobram',
            )}`,
      destaque: true,
    },
    {
      rotulo: 'ARR',
      valor: recorrente.assinaturas === 0 ? '—' : reais(recorrente.arrCentavos),
      detalhe: recorrente.assinaturas === 0 ? 'Sem base recorrente' : 'MRR × 12, sem crescimento',
    },
    {
      rotulo: 'Faturado no mês',
      valor: reais(faturada.mesFaturadoCentavos, true),
      detalhe:
        faturada.mesFaturadoCentavos === 0
          ? `Nenhuma fatura na competência ${mesBR(faturada.ate)}`
          : `${reais(faturada.mesRecebidoCentavos)} já recebidos dessas faturas`,
    },
    {
      rotulo: 'Vencido',
      valor: reais(contas.vencidoCentavos, true),
      detalhe:
        contas.vencidoCentavos === 0
          ? 'Nenhuma fatura atrasada hoje'
          : `${porcentagem(contas.taxaInadimplencia)} do que está em aberto`,
      alarme: contas.vencidoCentavos > 0,
    },
  ];

  return (
    <div className={CARTAO}>
      <dl className="grid grid-cols-1 divide-y divide-line sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4">
        {itens.map((item, indice) => (
          <div
            key={item.rotulo}
            className={[
              'min-w-0 px-4 py-3.5',
              indice % 2 === 1 ? 'sm:border-l sm:border-line' : '',
              indice >= 2 ? 'sm:border-t sm:border-line lg:border-t-0' : '',
              indice > 0 ? 'lg:border-l lg:border-line' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <dt className="text-xs font-medium uppercase tracking-wide text-muted">
              {item.rotulo}
            </dt>
            <dd
              className={[
                'mt-1 break-words font-display tabular-nums tracking-[-0.02em]',
                item.destaque ? 'text-2xl font-semibold' : 'text-xl font-medium',
                item.alarme ? 'text-danger' : 'text-navy',
              ].join(' ')}
            >
              {item.valor}
            </dd>
            <p className={NOTA}>{item.detalhe}</p>
          </div>
        ))}
      </dl>
      <p className="border-t border-line px-4 py-2 text-xs text-muted">
        O MRR é a soma das mensalidades contratadas em toda assinatura ativa ou em atraso,
        promovida a cliente ou não — a mensalidade que o contrato diz, não o que entrou no caixa.
        Por isso ele não acompanha o ticket médio da carteira, que conta só cliente promovido. O
        que entrou está em{' '}
        <Link href="/admin/financeiro" className={LINK}>
          Contas a receber
        </Link>
        .
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Composição da receita faturada
// ---------------------------------------------------------------------------

function Composicao({ valor }: { valor: ReceitaExecutiva }) {
  const { faturada } = valor;
  const linhas = faturada.porTipo.filter((l) => l.faturadoCentavos !== 0);
  const total = faturada.faturadoCentavos;

  return (
    <section className={CARTAO_TABELA} aria-labelledby="exec-receita-composicao">
      <div className={CABECALHO_CARTAO}>
        <div className="min-w-0">
          <h3 id="exec-receita-composicao" className={TITULO_SECAO}>
            Faturado por tipo de receita
          </h3>
          <p className={NOTA}>
            Doze meses de competência, de {mesBR(faturada.de)} a {mesBR(faturada.ate)}. É o que foi
            cobrado; o recebido está no pé da tabela.
          </p>
        </div>
        <p className="shrink-0 text-xs tabular-nums text-muted">
          {faturada.faturas} {plural(faturada.faturas, 'fatura', 'faturas')}
        </p>
      </div>

      {faturada.faturas === 0 ? (
        <p className="px-4 py-4 text-sm text-muted">
          Nenhuma fatura com competência entre {mesBR(faturada.de)} e {mesBR(faturada.ate)}. Há
          faturas na carteira fora dessa faixa — os{' '}
          <Link href="/admin/financeiro/relatorios" className={LINK}>
            relatórios financeiros
          </Link>{' '}
          abrem qualquer período.
        </p>
      ) : (
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full min-w-[24rem] border-collapse text-sm">
            <caption className="sr-only">
              Valor faturado em cada tipo de receita nos últimos doze meses, com a participação de
              cada tipo no total.
            </caption>
            <thead className="border-b border-line bg-surface-sunken text-xs">
              <tr>
                <th scope="col" className={TH}>
                  Tipo
                </th>
                <th scope="col" className={TH_NUM}>
                  Faturado
                </th>
                <th scope="col" className={TH_NUM}>
                  Participação
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {linhas.map((linha) => (
                <tr key={linha.tipo}>
                  <th scope="row" className={`${TD} text-left font-medium text-ink`}>
                    {linha.rotulo}
                  </th>
                  <td className={TD_NUM_FORTE}>{reais(linha.faturadoCentavos)}</td>
                  <td className={TD_NUM}>
                    {total === 0 ? '—' : porcentagem(linha.faturadoCentavos / total)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-line bg-surface-sunken">
              <tr>
                <th scope="row" className={`${TH} text-ink`}>
                  Total faturado
                </th>
                <td className={TD_NUM_FORTE}>{reais(total)}</td>
                <td className={TD_NUM}>{total === 0 ? '—' : '100,0%'}</td>
              </tr>
              <tr>
                <th scope="row" className={`${TH} text-ink`}>
                  Recebido desse total
                </th>
                <td className={TD_NUM}>{reais(faturada.recebidoCentavos, true)}</td>
                <td className={TD_NUM}>
                  {total === 0 ? '—' : porcentagem(faturada.recebidoCentavos / total)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Contas a receber e inadimplência
// ---------------------------------------------------------------------------

function Contas({ contas }: { contas: ContasEmAberto }) {
  return (
    <section className={CARTAO_TABELA} aria-labelledby="exec-receita-contas">
      <div className={CABECALHO_CARTAO}>
        <div className="min-w-0">
          <h3 id="exec-receita-contas" className={TITULO_SECAO}>
            Contas a receber e inadimplência
          </h3>
          <p className={NOTA}>
            Saldo de toda a carteira, sem recorte de mês: fatura antiga não paga continua sendo
            dinheiro a entrar hoje.
          </p>
        </div>
      </div>

      <dl className="grid grid-cols-1 divide-y divide-line border-b border-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="min-w-0 px-4 py-3">
          <dt className="text-xs font-medium uppercase tracking-wide text-muted">Em aberto</dt>
          <dd className="mt-1 break-words font-display text-xl font-medium tabular-nums tracking-[-0.02em] text-navy">
            {reais(contas.emAbertoCentavos, true)}
          </dd>
        </div>
        <div className="min-w-0 px-4 py-3">
          <dt className="text-xs font-medium uppercase tracking-wide text-muted">Vencido</dt>
          <dd
            className={`mt-1 break-words font-display text-xl font-medium tabular-nums tracking-[-0.02em] ${
              contas.vencidoCentavos > 0 ? 'text-danger' : 'text-navy'
            }`}
          >
            {reais(contas.vencidoCentavos, true)}
          </dd>
          <p className={NOTA}>
            {contas.faturasVencidas} {plural(contas.faturasVencidas, 'fatura', 'faturas')}
          </p>
        </div>
        <div className="min-w-0 px-4 py-3">
          <dt className="text-xs font-medium uppercase tracking-wide text-muted">
            Taxa de inadimplência
          </dt>
          <dd className="mt-1 break-words font-display text-xl font-medium tabular-nums tracking-[-0.02em] text-navy">
            {porcentagem(contas.taxaInadimplencia)}
          </dd>
          <p className={NOTA}>
            {contas.taxaInadimplencia === null
              ? 'Nada em aberto para comparar'
              : 'Vencido sobre o que está em aberto'}
          </p>
        </div>
      </dl>

      {contas.semInadimplencia ? (
        <p className="px-4 py-4 text-sm text-muted">
          Nenhuma fatura atrasada hoje. Esta linha conta o que a plataforma registrou: pagamento
          que entrou fora dela aparece aqui quando alguém o lançar.
        </p>
      ) : (
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full min-w-[26rem] border-collapse text-sm">
            <caption className="sr-only">
              Clientes com fatura vencida, do maior saldo para o menor, com o maior atraso de cada
              um.
            </caption>
            <thead className="border-b border-line bg-surface-sunken text-xs">
              <tr>
                <th scope="col" className={TH}>
                  Cliente
                </th>
                <th scope="col" className={TH_NUM}>
                  Vencido
                </th>
                <th scope="col" className={TH_NUM}>
                  Atraso
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {contas.maioresDevedores.map((d) => (
                <tr key={d.organizationId}>
                  <th scope="row" className={`${TD} max-w-[18rem] text-left font-normal`}>
                    <Link href={`/admin/clientes/${d.organizationId}`} className={LINK}>
                      {d.cliente}
                    </Link>
                    <span className="mt-0.5 block text-xs text-muted">
                      {d.faturas} {plural(d.faturas, 'fatura', 'faturas')} · {d.rotuloFaixaMaisVelha}
                    </span>
                  </th>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-danger">
                    {reais(d.saldoCentavos)}
                  </td>
                  <td className={TD_NUM}>
                    {d.maiorAtrasoDias} {plural(d.maiorAtrasoDias, 'dia', 'dias')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-line px-4 py-2 text-xs text-muted">
            {contas.clientesInadimplentes > contas.maioresDevedores.length
              ? `${contas.clientesInadimplentes} clientes com atraso; os ${contas.maioresDevedores.length} maiores estão acima. `
              : `${contas.clientesInadimplentes} ${plural(
                  contas.clientesInadimplentes,
                  'cliente com atraso',
                  'clientes com atraso',
                )}. `}
            <Link href="/admin/financeiro/relatorios" className={LINK}>
              Ver a inadimplência por faixa de atraso
            </Link>
          </p>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Receita prevista
// ---------------------------------------------------------------------------

function Prevista({ valor }: { valor: ReceitaExecutiva }) {
  const { prevista } = valor;

  return (
    <section className={CARTAO_TABELA} aria-labelledby="exec-receita-prevista">
      <div className={CABECALHO_CARTAO}>
        <div className="min-w-0">
          <h3 id="exec-receita-prevista" className={TITULO_SECAO}>
            Receita prevista
          </h3>
          <p className={NOTA}>
            Horizonte de {mesBR(prevista.de)} a {mesBR(prevista.ate)}. As duas colunas não se
            somam, e de propósito.
          </p>
        </div>
      </div>

      {prevista.semPrevisao ? (
        <p className="px-4 py-4 text-sm text-muted">
          Nada a vencer no horizonte e nenhum ciclo de assinatura a projetar. Isso acontece
          quando não há assinatura cobrando, e também quando as que cobram não têm ciclo dentro
          do horizonte — vigência terminada, por exemplo.
        </p>
      ) : (
        <dl className="grid grid-cols-1 divide-y divide-line sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          <div className="min-w-0 px-4 py-3.5">
            <dt className="text-xs font-medium uppercase tracking-wide text-muted">
              Faturado a vencer
            </dt>
            <dd className="mt-1 break-words font-display text-xl font-medium tabular-nums tracking-[-0.02em] text-navy">
              {reais(prevista.aVencerCentavos, true)}
            </dd>
            <p className={NOTA}>
              Fatura que já existe, está em aberto e ainda não venceu. Dinheiro cobrado.
            </p>
          </div>
          <div className="min-w-0 px-4 py-3.5">
            <dt className="text-xs font-medium uppercase tracking-wide text-muted">Projeção</dt>
            <dd className="mt-1 break-words font-display text-xl font-medium tabular-nums tracking-[-0.02em] text-ink-soft">
              {reais(prevista.projetadoCentavos, true)}
            </dd>
            <p className={NOTA}>
              Ciclo de assinatura que ainda não virou fatura, em{' '}
              {prevista.assinaturas === 0
                ? 'nenhuma assinatura'
                : `${prevista.assinaturas} ${plural(
                    prevista.assinaturas,
                    'assinatura',
                    'assinaturas',
                  )}`}
              . Não foi cobrado de ninguém.
            </p>
          </div>
        </dl>
      )}

      <div className="space-y-2 border-t border-line px-4 py-3">
        <p className="flex items-start gap-2 text-xs text-muted">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{prevista.regra}</span>
        </p>
        {prevista.ciclosAtrasados > 0 ? (
          <p className="text-xs text-danger">
            {prevista.ciclosAtrasados}{' '}
            {plural(
              prevista.ciclosAtrasados,
              'ciclo de assinatura já passou da competência e não virou fatura',
              'ciclos de assinatura já passaram da competência e não viraram fatura',
            )}
            . Eles ficam fora da previsão e são faturamento atrasado, não receita a prever.
          </p>
        ) : null}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Sem fatura nenhuma
// ---------------------------------------------------------------------------

function SemFatura() {
  return (
    <Aviso tom="informacao" titulo="Nenhuma fatura apresentada na carteira">
      <p>
        Por isso não há faturado, recebido nem conta a receber: estes números somam fatura
        apresentada, e não existe nenhuma — fatura cancelada ou ainda em rascunho não entra. Nada
        aqui é dado de exemplo. A primeira nasce do ciclo da assinatura de um contrato ativo, ou
        de uma cobrança avulsa.
      </p>
      <p className="mt-2">
        <Link
          href="/admin/financeiro"
          className="group inline-flex items-center gap-1.5 font-medium text-navy underline decoration-line-strong decoration-1 underline-offset-2 transition-colors duration-150 hover:decoration-coral"
        >
          Abrir contas a receber
          <ArrowRight
            className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Link>
      </p>
    </Aviso>
  );
}
