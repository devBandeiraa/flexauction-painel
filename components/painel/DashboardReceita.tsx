import Link from 'next/link';
import { ArrowRight, TriangleAlert } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { formatarReais } from '@/lib/dominio/dinheiro';
import type { BlocoExecutivo } from '@/lib/metricas/carteira';
import type { ContasEmAberto, ReceitaExecutiva } from '@/lib/metricas/receita';
import { mesBR, porcentagem } from './formato-executivo';
import {
  CARTAO_CABECALHO,
  CARTAO_META,
  CARTAO_SUBTITULO,
  CARTAO_TABELA,
  CARTAO_TITULO,
  CARTAO_VAZIO,
  CARTAO_RODAPE,
  LINK,
  TABELA,
  TD,
  TD_NUM,
  TD_NUM_FORTE,
  TD_NUM_PERIGO,
  TD_SECUNDARIO,
  TFOOT,
  TH,
  TH_NUM,
  THEAD,
  TIPO,
  TR,
  TR_PE,
} from './estilo';
import { GradeDeIndicadores, Indicador } from './Indicador';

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
 * Números de relance e tabelas
 * ---------------------------------------------------------------------------
 * A pergunta da reunião não é "quanto é o MRR" isolado, é "quanto entra por
 * mês, quanto falta entrar e quanto está preso". Os quatro números de relance
 * ficam em cartões de KPI, e a composição em tabelas, no mesmo vocabulário que
 * a equipe já lê em Financeiro.
 */

/**
 * Rótulo, valor e nota de um número dentro de um cartão (não é KPI solto).
 *
 * Entre 1280 e 1439 o cartão de contas tem 476 px para três números, e
 * "R$ 17.358,00" em 20 px quebrava entre o símbolo e o valor. Nessa faixa o
 * número desce a 18 px e o recuo a 16 px; acima dela volta ao desenho.
 */
const NUMERO_INTERNO = 'min-w-0 px-5 py-4 xl:px-4 min-[1440px]:px-5';
const NUMERO_INTERNO_VALOR =
  'mt-1 break-words text-[20px] font-semibold leading-7 tabular-nums xl:text-[18px] min-[1440px]:text-[20px]';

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
      <h2 id="exec-receita" className={TIPO.h2}>
        Receita
      </h2>
      <p className={`max-w-[70ch] ${TIPO.corpo}`}>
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
    <div className="space-y-3">
      <GradeDeIndicadores>
        {itens.map((item) => (
          <Indicador
            key={item.rotulo}
            rotulo={item.rotulo}
            valor={item.valor}
            detalhe={item.detalhe}
            alerta={item.alarme}
          />
        ))}
      </GradeDeIndicadores>
      <p className={TIPO.legenda}>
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
      <div className={CARTAO_CABECALHO}>
        <div className="min-w-0">
          <h3 id="exec-receita-composicao" className={CARTAO_TITULO}>
            Faturado por tipo de receita
          </h3>
          <p className={CARTAO_SUBTITULO}>
            Doze meses de competência, de {mesBR(faturada.de)} a {mesBR(faturada.ate)}. É o que foi
            cobrado; o recebido está no pé da tabela.
          </p>
        </div>
        <p className={CARTAO_META}>
          {faturada.faturas} {plural(faturada.faturas, 'fatura', 'faturas')}
        </p>
      </div>

      {faturada.faturas === 0 ? (
        <p className={CARTAO_VAZIO}>
          Nenhuma fatura com competência entre {mesBR(faturada.de)} e {mesBR(faturada.ate)}. Há
          faturas na carteira fora dessa faixa — os{' '}
          <Link href="/admin/financeiro/relatorios" className={LINK}>
            relatórios financeiros
          </Link>{' '}
          abrem qualquer período.
        </p>
      ) : (
        <div className="min-w-0 overflow-x-auto">
          <table className={`${TABELA} min-w-[24rem]`}>
            <caption className="sr-only">
              Valor faturado em cada tipo de receita nos últimos doze meses, com a participação de
              cada tipo no total.
            </caption>
            <thead className={THEAD}>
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
            <tbody>
              {linhas.map((linha) => (
                <tr key={linha.tipo} className={TR}>
                  <th scope="row" className={`${TD} text-left font-medium`}>
                    {linha.rotulo}
                  </th>
                  <td className={TD_NUM_FORTE}>{reais(linha.faturadoCentavos)}</td>
                  <td className={TD_NUM}>
                    {total === 0 ? '—' : porcentagem(linha.faturadoCentavos / total)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className={TFOOT}>
              <tr className={TR_PE}>
                <th scope="row" className={`${TH} text-fx-text-1`}>
                  Total faturado
                </th>
                <td className={TD_NUM_FORTE}>{reais(total)}</td>
                <td className={TD_NUM}>{total === 0 ? '—' : '100,0%'}</td>
              </tr>
              <tr className={`${TR_PE} border-t border-fx-border`}>
                <th scope="row" className={`${TH} text-fx-text-1`}>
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
      <div className={CARTAO_CABECALHO}>
        <div className="min-w-0">
          <h3 id="exec-receita-contas" className={CARTAO_TITULO}>
            Contas a receber e inadimplência
          </h3>
          <p className={CARTAO_SUBTITULO}>
            Saldo de toda a carteira, sem recorte de mês: fatura antiga não paga continua sendo
            dinheiro a entrar hoje.
          </p>
        </div>
      </div>

      <dl className="grid grid-cols-1 divide-y divide-fx-border border-b border-fx-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className={NUMERO_INTERNO}>
          <dt className={TIPO.overline}>Em aberto</dt>
          <dd className={`${NUMERO_INTERNO_VALOR} text-fx-text-1`}>
            {reais(contas.emAbertoCentavos, true)}
          </dd>
        </div>
        <div className={NUMERO_INTERNO}>
          <dt className={TIPO.overline}>Vencido</dt>
          <dd
            className={`${NUMERO_INTERNO_VALOR} ${
              contas.vencidoCentavos > 0 ? 'text-fx-danger-strong' : 'text-fx-text-1'
            }`}
          >
            {reais(contas.vencidoCentavos, true)}
          </dd>
          <p className={`mt-0.5 ${TIPO.legenda}`}>
            {contas.faturasVencidas} {plural(contas.faturasVencidas, 'fatura', 'faturas')}
          </p>
        </div>
        <div className={NUMERO_INTERNO}>
          <dt className={TIPO.overline}>Taxa de inadimplência</dt>
          <dd className={`${NUMERO_INTERNO_VALOR} text-fx-text-1`}>
            {porcentagem(contas.taxaInadimplencia)}
          </dd>
          <p className={`mt-0.5 ${TIPO.legenda}`}>
            {contas.taxaInadimplencia === null
              ? 'Nada em aberto para comparar'
              : 'Vencido sobre o que está em aberto'}
          </p>
        </div>
      </dl>

      {contas.semInadimplencia ? (
        <p className={CARTAO_VAZIO}>
          Nenhuma fatura atrasada hoje. Esta linha conta o que a plataforma registrou: pagamento
          que entrou fora dela aparece aqui quando alguém o lançar.
        </p>
      ) : (
        <div className="min-w-0 overflow-x-auto">
          <table className={`${TABELA} min-w-[26rem]`}>
            <caption className="sr-only">
              Clientes com fatura vencida, do maior saldo para o menor, com o maior atraso de cada
              um.
            </caption>
            <thead className={THEAD}>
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
            <tbody>
              {contas.maioresDevedores.map((d) => (
                <tr key={d.organizationId} className={TR}>
                  {/* Alvo de 36 px: o `after` vai de 6 px acima da célula até o
                      fim do nome, e para antes da linha das faturas. */}
                  <th
                    scope="row"
                    className={`${TD} relative max-w-[18rem] py-2.5 text-left font-normal`}
                  >
                    <Link
                      href={`/admin/clientes/${d.organizationId}`}
                      className={`${LINK} after:absolute after:inset-x-0 after:-top-1.5 after:h-9`}
                    >
                      {d.cliente}
                    </Link>
                    <span className={TD_SECUNDARIO}>
                      {d.faturas} {plural(d.faturas, 'fatura', 'faturas')} · {d.rotuloFaixaMaisVelha}
                    </span>
                  </th>
                  <td className={TD_NUM_PERIGO}>{reais(d.saldoCentavos)}</td>
                  <td className={TD_NUM}>
                    {d.maiorAtrasoDias} {plural(d.maiorAtrasoDias, 'dia', 'dias')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={CARTAO_RODAPE}>
            {contas.clientesInadimplentes > contas.maioresDevedores.length
              ? `${contas.clientesInadimplentes} clientes com atraso; os ${contas.maioresDevedores.length} maiores estão acima. `
              : `${contas.clientesInadimplentes} ${plural(
                  contas.clientesInadimplentes,
                  'cliente com atraso',
                  'clientes com atraso',
                )}. `}
            {/* Não quebra, e o `after` estende o alvo a 36 px pelo respiro do
                rodapé (12 px em cima e embaixo). */}
            <Link
              href="/admin/financeiro/relatorios"
              className={`${LINK} relative whitespace-nowrap after:absolute after:inset-x-0 after:-inset-y-[11px]`}
            >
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
      <div className={CARTAO_CABECALHO}>
        <div className="min-w-0">
          <h3 id="exec-receita-prevista" className={CARTAO_TITULO}>
            Receita prevista
          </h3>
          <p className={CARTAO_SUBTITULO}>
            Horizonte de {mesBR(prevista.de)} a {mesBR(prevista.ate)}. As duas colunas não se
            somam, e de propósito.
          </p>
        </div>
      </div>

      {prevista.semPrevisao ? (
        <p className={CARTAO_VAZIO}>
          Nada a vencer no horizonte e nenhum ciclo de assinatura a projetar. Isso acontece
          quando não há assinatura cobrando, e também quando as que cobram não têm ciclo dentro
          do horizonte — vigência terminada, por exemplo.
        </p>
      ) : (
        <dl className="grid grid-cols-1 divide-y divide-fx-border sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          <div className={NUMERO_INTERNO}>
            <dt className={TIPO.overline}>Faturado a vencer</dt>
            <dd className={`${NUMERO_INTERNO_VALOR} text-fx-text-1`}>
              {reais(prevista.aVencerCentavos, true)}
            </dd>
            <p className={`mt-0.5 ${TIPO.legenda}`}>
              Fatura que já existe, está em aberto e ainda não venceu. Dinheiro cobrado.
            </p>
          </div>
          <div className={NUMERO_INTERNO}>
            <dt className={TIPO.overline}>Projeção</dt>
            <dd className={`${NUMERO_INTERNO_VALOR} text-fx-text-2`}>
              {reais(prevista.projetadoCentavos, true)}
            </dd>
            <p className={`mt-0.5 ${TIPO.legenda}`}>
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

      <div className="space-y-2 border-t border-fx-border px-5 py-3">
        <p className={`flex items-start gap-2 ${TIPO.legenda}`}>
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{prevista.regra}</span>
        </p>
        {prevista.ciclosAtrasados > 0 ? (
          <p className="text-[12px] leading-4 text-fx-danger-strong">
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
        <Link href="/admin/financeiro" className={`group inline-flex items-center gap-1.5 ${LINK}`}>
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
