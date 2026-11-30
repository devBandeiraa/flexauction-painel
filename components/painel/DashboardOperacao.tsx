import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { dataBR } from '@/lib/dominio/formato';
import type { BlocoExecutivo } from '@/lib/metricas/carteira';
import type {
  ChamadosDaOperacao,
  ContratosDaOperacao,
  InfraDaOperacao,
  VisaoOperacional,
} from '@/lib/metricas/operacional';
import { JANELA_VENCIMENTO_DIAS } from '@/lib/metricas/operacional';

/**
 * Visão executiva — operação (seção 6.1; tarefa 7.3).
 *
 * Componente de **servidor**, como as duas seções anteriores: não há nada a
 * interagir aqui, e esta é a leitura cruzada de contratos, suporte e
 * infraestrutura de todos os clientes.
 *
 * ---------------------------------------------------------------------------
 * O que a tela se recusa a fazer
 * ---------------------------------------------------------------------------
 * 1. **Não inventa semáforo.** "Verde/amarelo/vermelho" exigiria uma meta que
 *    ninguém definiu. O destaque fica no número que pede ação hoje (SLA
 *    estourado, ambiente indisponível) e nada mais é pintado.
 * 2. **Não mistura falta de dado com atraso.** Ambiente sem versão reportada
 *    aparece separado do desatualizado; chamado sem prioridade aparece separado
 *    do que tem SLA.
 * 3. **Não soma o que não se soma.** Contrato a vencer, chamado aberto e
 *    ambiente indisponível são unidades diferentes: cada bloco tem o seu
 *    próprio total e não há "total da operação".
 * 4. **Não desenha zero onde falta permissão.** Cada bloco diz o motivo de não
 *    ter conteúdo, com a palavra da permissão que falta.
 *
 * O desenho segue as seções de carteira e receita: faixa de números para o
 * relance e tabelas em cartão para a composição, no mesmo vocabulário das telas
 * de Contratos, Suporte e Infraestrutura — para onde cada bloco aponta.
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
const RODAPE = 'border-t border-line px-4 py-2.5 text-xs text-muted';

function plural(n: number, um: string, muitos: string): string {
  return n === 1 ? um : muitos;
}

function numero(n: number): string {
  return n.toLocaleString('pt-BR');
}

/** Número do relance. Zero fica cinza; o que pede ação hoje fica em coral. */
function Numero({
  rotulo,
  valor,
  nota,
  atencao = false,
}: {
  rotulo: string;
  valor: string;
  nota?: string;
  atencao?: boolean;
}) {
  const alerta = atencao && valor !== '0';
  return (
    <div className="min-w-0 px-4 py-3">
      <dt className="text-xs font-medium uppercase tracking-[0.06em] text-muted">{rotulo}</dt>
      <dd
        className={`mt-1 font-display text-[1.375rem] font-semibold tabular-nums tracking-[-0.02em] ${
          alerta ? 'text-coral' : 'text-navy'
        }`}
      >
        {valor}
      </dd>
      {nota ? <p className="mt-0.5 text-xs text-muted">{nota}</p> : null}
    </div>
  );
}

function FaixaDeNumeros({ children }: { children: React.ReactNode }) {
  return (
    <dl
      className={`grid grid-cols-1 divide-y divide-line sm:grid-cols-2 sm:divide-x lg:grid-cols-4 ${CARTAO}`}
    >
      {children}
    </dl>
  );
}

export type DashboardOperacaoProps = {
  operacao: VisaoOperacional;
};

export function DashboardOperacao({ operacao }: DashboardOperacaoProps) {
  return (
    <section aria-labelledby="exec-operacao" className="space-y-5">
      <div className="space-y-1">
        <h2
          id="exec-operacao"
          className="font-display text-lg font-semibold tracking-[-0.02em] text-navy"
        >
          Operação
        </h2>
        <p className="max-w-[70ch] text-sm text-muted">
          O que vence, o que está em aberto e o que está fora do ar agora. Cada número é contagem de
          contrato, chamado, incidente, ambiente ou atualização registrado — e cada bloco pede a
          mesma permissão da área de onde o dado vem.
        </p>
      </div>

      <Contratos bloco={operacao.contratos} />
      <Chamados bloco={operacao.chamados} />
      <Infra bloco={operacao.infra} />
    </section>
  );
}

/** Bloco sem permissão: o motivo, com o nome da área que o guarda. */
function SemPermissao({ titulo, motivo }: { titulo: string; motivo: string }) {
  return (
    <Aviso tom="informacao" titulo={titulo}>
      <p>{motivo}</p>
    </Aviso>
  );
}

// ---------------------------------------------------------------------------
// Contratos
// ---------------------------------------------------------------------------

function Contratos({ bloco }: { bloco: BlocoExecutivo<ContratosDaOperacao> }) {
  if (!bloco.disponivel) {
    return (
      <SemPermissao titulo="Você não tem acesso aos contratos a vencer" motivo={bloco.motivo} />
    );
  }

  const c = bloco.valor;

  return (
    <div className="space-y-3">
      <FaixaDeNumeros>
        <Numero
          rotulo="Contratos ativos"
          valor={numero(c.ativos)}
          nota={
            c.semFimDeVigencia > 0
              ? `${numero(c.semFimDeVigencia)} sem data de fim`
              : 'todos com vigência registrada'
          }
        />
        <Numero
          rotulo={`A vencer em ${JANELA_VENCIMENTO_DIAS} dias`}
          valor={numero(c.aVencer)}
          nota={`${numero(c.faixas[0]?.contratos ?? 0)} nos próximos 30 dias`}
          atencao
        />
        <Numero
          rotulo="Vencidos ainda ativos"
          valor={numero(c.vencidosAindaAtivos)}
          nota="vigência terminou e o contrato segue ativo"
          atencao
        />
        <Numero
          rotulo="Renovações no mês"
          valor={numero(c.renovacoesNoMes)}
          nota={`${numero(c.renovacoesNoAno)} em 12 meses, em ${numero(c.contratosRenovados)} ${plural(
            c.contratosRenovados,
            'contrato',
            'contratos',
          )}`}
        />
      </FaixaDeNumeros>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <section className={CARTAO_TABELA} aria-labelledby="exec-op-faixas">
          <div className={CABECALHO_CARTAO}>
            <h3 id="exec-op-faixas" className={TITULO_SECAO}>
              Quando vence
            </h3>
          </div>
          <table className="w-full text-sm">
            <caption className="sr-only">
              Contratos ativos por faixa de dias até o fim da vigência
            </caption>
            <thead className="border-b border-line bg-cloud/60 text-xs">
              <tr>
                <th scope="col" className={TH}>
                  Faixa
                </th>
                <th scope="col" className={TH_NUM}>
                  Contratos
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {c.faixas.map((faixa) => (
                <tr key={faixa.chave}>
                  <th scope="row" className={`${TD} text-left font-normal`}>
                    {faixa.rotulo}
                  </th>
                  <td className={faixa.contratos > 0 ? TD_NUM_FORTE : TD_NUM}>
                    {numero(faixa.contratos)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={RODAPE}>
            Fim de vigência contado a partir de hoje. Contrato sem data de fim não entra em faixa
            nenhuma.
          </p>
        </section>

        <section className={CARTAO_TABELA} aria-labelledby="exec-op-proximos">
          <div className={CABECALHO_CARTAO}>
            <h3 id="exec-op-proximos" className={TITULO_SECAO}>
              Os primeiros a vencer
            </h3>
            <Link href="/admin/contratos" className={LINK}>
              Ver contratos
            </Link>
          </div>
          {c.proximos.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted">
              Nenhum contrato ativo vence nos próximos {JANELA_VENCIMENTO_DIAS} dias.
            </p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[34rem] text-sm">
                  <caption className="sr-only">
                    Contratos ativos ordenados pelo fim da vigência
                  </caption>
                  <thead className="border-b border-line bg-cloud/60 text-xs">
                    <tr>
                      <th scope="col" className={TH}>
                        Contrato
                      </th>
                      <th scope="col" className={TH}>
                        Cliente
                      </th>
                      <th scope="col" className={TH_NUM}>
                        Vence em
                      </th>
                      <th scope="col" className={TH_NUM}>
                        Dias
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {c.proximos.map((contrato) => (
                      <tr key={contrato.contratoId}>
                        <th scope="row" className={`${TD} text-left font-normal`}>
                          <Link href={`/admin/contratos/${contrato.contratoId}`} className={LINK}>
                            {contrato.codigo}
                          </Link>
                          <span className="block max-w-[22ch] truncate text-xs text-muted">
                            {contrato.titulo}
                          </span>
                        </th>
                        <td className={TD}>
                          <span className="block max-w-[24ch] truncate">{contrato.empresa}</span>
                        </td>
                        <td className={TD_NUM}>{dataBR(contrato.fimEm)}</td>
                        <td
                          className={
                            contrato.diasRestantes !== null && contrato.diasRestantes <= 30
                              ? TD_NUM_FORTE
                              : TD_NUM
                          }
                        >
                          {contrato.diasRestantes === null
                            ? '—'
                            : contrato.diasRestantes < 0
                              ? `${numero(Math.abs(contrato.diasRestantes))} em atraso`
                              : numero(contrato.diasRestantes)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {c.proximosOcultos > 0 ? (
                <p className={RODAPE}>
                  Mais {numero(c.proximosOcultos)} {plural(c.proximosOcultos, 'contrato', 'contratos')}{' '}
                  {plural(c.proximosOcultos, 'vence', 'vencem')} na janela, além dos listados.
                </p>
              ) : null}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chamados
// ---------------------------------------------------------------------------

function Chamados({ bloco }: { bloco: BlocoExecutivo<ChamadosDaOperacao> }) {
  if (!bloco.disponivel) {
    return <SemPermissao titulo="Você não tem acesso aos números de suporte" motivo={bloco.motivo} />;
  }

  const t = bloco.valor;

  return (
    <div className="space-y-3">
      <FaixaDeNumeros>
        <Numero
          rotulo="Chamados abertos"
          valor={numero(t.abertos)}
          nota={
            t.diasDoMaisAntigo === null
              ? 'a fila está vazia'
              : `o mais antigo abriu há ${numero(t.diasDoMaisAntigo)} ${plural(
                  t.diasDoMaisAntigo,
                  'dia',
                  'dias',
                )}`
          }
        />
        <Numero
          rotulo="SLA estourado"
          valor={numero(t.slaEstourado)}
          nota={`${numero(t.slaProximo)} ${plural(t.slaProximo, 'perto do prazo', 'perto do prazo')}`}
          atencao
        />
        <Numero
          rotulo="Sem primeira resposta"
          valor={numero(t.semPrimeiraResposta)}
          nota={`${numero(t.semResponsavel)} sem responsável`}
          atencao
        />
        <Numero
          rotulo="Encerrados no mês"
          valor={numero(t.encerradosNoMes)}
          nota={
            t.slaSemDefinicao > 0
              ? `${numero(t.slaSemDefinicao)} aberto${t.slaSemDefinicao === 1 ? '' : 's'} sem SLA definido`
              : 'todos os abertos têm SLA definido'
          }
        />
      </FaixaDeNumeros>

      {t.abertos === 0 ? (
        <div className={CARTAO}>
          <p className="px-4 py-6 text-sm text-muted">
            Nenhum chamado em aberto. Os números voltam a existir quando um cliente abre o próximo —
            a fila fica em{' '}
            <Link href="/admin/suporte" className={LINK}>
              Suporte
            </Link>
            .
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <TabelaContagem
            id="exec-op-chamados-status"
            titulo="Abertos por situação"
            colunaRotulo="Situação"
            colunaNumero="Chamados"
            linhas={t.porStatus.map((l) => ({
              chave: l.status,
              rotulo: l.rotulo,
              valor: l.chamados,
            }))}
            link={{ href: '/admin/suporte', texto: 'Ver a fila' }}
          />
          <TabelaContagem
            id="exec-op-chamados-prioridade"
            titulo="Abertos por prioridade"
            colunaRotulo="Prioridade"
            colunaNumero="Chamados"
            linhas={t.porPrioridade.map((l) => ({
              chave: l.prioridade ?? 'SEM_CLASSIFICACAO',
              rotulo: l.rotulo,
              valor: l.chamados,
              destaque: l.prioridade === null,
            }))}
            rodape={
              t.semClassificacao > 0
                ? `${numero(t.semClassificacao)} ${plural(
                    t.semClassificacao,
                    'chamado espera',
                    'chamados esperam',
                  )} classificação: sem prioridade, não há prazo de SLA a cobrar.`
                : undefined
            }
          />
        </div>
      )}

      {t.truncada ? (
        <Aviso tom="alerta" titulo="As contagens de chamados estão incompletas">
          <p>
            A fila passou do teto de chamados que o sistema agrega de uma vez, então os números acima
            cobrem só parte dela. Para o total fechado, use os filtros em{' '}
            <Link href="/admin/suporte" className={LINK}>
              Suporte
            </Link>
            .
          </p>
        </Aviso>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Infraestrutura
// ---------------------------------------------------------------------------

function Infra({ bloco }: { bloco: BlocoExecutivo<InfraDaOperacao> }) {
  if (!bloco.disponivel) {
    return (
      <SemPermissao titulo="Você não tem acesso aos números de infraestrutura" motivo={bloco.motivo} />
    );
  }

  const i = bloco.valor;
  const criticos = i.incidentesPorSeveridade
    .filter((l) => l.severidade === 'ALTA' || l.severidade === 'CRITICA')
    .reduce((soma, l) => soma + l.incidentes, 0);

  return (
    <div className="space-y-3">
      <FaixaDeNumeros>
        <Numero
          rotulo="Ambientes indisponíveis"
          valor={numero(i.ambientesIndisponiveis)}
          nota={`de ${numero(i.ambientes)} ${plural(i.ambientes, 'ambiente registrado', 'ambientes registrados')}`}
          atencao
        />
        <Numero
          rotulo="Incidentes abertos"
          valor={numero(i.incidentesAbertos)}
          nota={`${numero(criticos)} de severidade alta ou crítica`}
          atencao
        />
        <Numero
          rotulo="Ambientes com serviço em falha"
          valor={numero(i.ambientesComFalha)}
          nota={`${numero(i.ambientesComAlerta)} em alerta, ${numero(i.ambientesSemTelemetria)} sem telemetria`}
          atencao
        />
        <Numero
          rotulo="Atualizações em aberto"
          valor={numero(i.atualizacoesEmAberto)}
          nota={
            i.atualizacoesComFalha > 0
              ? `${numero(i.atualizacoesComFalha)} ${plural(
                  i.atualizacoesComFalha,
                  'falhou',
                  'falharam',
                )} nos últimos 30 dias`
              : 'nenhuma falha nos últimos 30 dias'
          }
        />
      </FaixaDeNumeros>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <TabelaContagem
          id="exec-op-ambientes"
          titulo="Parque por estado"
          colunaRotulo="Estado"
          colunaNumero="Ambientes"
          linhas={i.ambientesPorEstado.map((l) => ({
            chave: l.estado,
            rotulo: l.rotulo,
            valor: l.ambientes,
            destaque: l.estado === 'INDISPONIVEL' && l.ambientes > 0,
          }))}
          link={{ href: '/admin/infraestrutura', texto: 'Ver inventário' }}
          rodape={
            i.manutencoesComParada > 0
              ? `${numero(i.manutencoesComParada)} ${plural(
                  i.manutencoesComParada,
                  'manutenção prevista com parada',
                  'manutenções previstas com parada',
                )}.`
              : 'Nenhuma manutenção prevista com parada.'
          }
        />

        <TabelaContagem
          id="exec-op-incidentes"
          titulo="Incidentes abertos por severidade"
          colunaRotulo="Severidade"
          colunaNumero="Incidentes"
          linhas={i.incidentesPorSeveridade.map((l) => ({
            chave: l.severidade,
            rotulo: l.rotulo,
            valor: l.incidentes,
            destaque: (l.severidade === 'ALTA' || l.severidade === 'CRITICA') && l.incidentes > 0,
          }))}
          link={{ href: '/admin/infraestrutura/historico', texto: 'Ver histórico' }}
          rodape={`${numero(i.incidentesResolvidosNoMes)} ${plural(
            i.incidentesResolvidosNoMes,
            'incidente resolvido',
            'incidentes resolvidos',
          )} no mês.`}
        />
      </div>

      <section className={CARTAO_TABELA} aria-labelledby="exec-op-versoes">
        <div className={CABECALHO_CARTAO}>
          <div>
            <h3 id="exec-op-versoes" className={TITULO_SECAO}>
              Atualizações pendentes
            </h3>
            <p className={NOTA}>
              {i.ultimaVersaoPublicada === null
                ? 'Nenhuma versão publicada ainda: não há com o que comparar o parque.'
                : `Comparado com a última versão publicada, ${i.ultimaVersaoPublicada}.`}
            </p>
          </div>
          <Link href="/admin/releases" className={LINK}>
            Ver versões
          </Link>
        </div>

        {i.ultimaVersaoPublicada === null ? (
          <p className="px-4 py-6 text-sm text-muted">
            O número de ambientes atrasados nasce quando a primeira versão é publicada em Versões.
          </p>
        ) : i.ambientesDesatualizados === 0 ? (
          <p className="px-4 py-6 text-sm text-muted">
            Todo ambiente que reportou versão está em {i.ultimaVersaoPublicada}.
            {i.ambientesSemVersao > 0
              ? ` ${numero(i.ambientesSemVersao)} ${plural(
                  i.ambientesSemVersao,
                  'ambiente ainda não reportou',
                  'ambientes ainda não reportaram',
                )} versão nenhuma.`
              : ''}
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[30rem] text-sm">
                <caption className="sr-only">
                  Ambientes cuja versão instalada não é a última publicada
                </caption>
                <thead className="border-b border-line bg-cloud/60 text-xs">
                  <tr>
                    <th scope="col" className={TH}>
                      Ambiente
                    </th>
                    <th scope="col" className={TH}>
                      Cliente
                    </th>
                    <th scope="col" className={TH_NUM}>
                      Versão instalada
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {i.desatualizados.map((ambiente) => (
                    <tr key={ambiente.environmentId}>
                      <th scope="row" className={`${TD} text-left font-normal`}>
                        <span className="block max-w-[24ch] truncate">{ambiente.nome}</span>
                      </th>
                      <td className={TD}>
                        <Link
                          href={`/admin/clientes/${ambiente.organizationId}/infraestrutura`}
                          className={`${LINK} block max-w-[24ch] truncate`}
                        >
                          {ambiente.empresa}
                        </Link>
                      </td>
                      <td className={TD_NUM}>{ambiente.versao ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className={RODAPE}>
              {numero(i.ambientesDesatualizados)}{' '}
              {plural(i.ambientesDesatualizados, 'ambiente atrasado', 'ambientes atrasados')}
              {i.desatualizadosOcultos > 0
                ? `, ${numero(i.desatualizadosOcultos)} além dos listados`
                : ''}
              .
              {i.ambientesSemVersao > 0
                ? ` ${numero(i.ambientesSemVersao)} ${plural(
                    i.ambientesSemVersao,
                    'ambiente sem versão reportada não entra nesta conta',
                    'ambientes sem versão reportada não entram nesta conta',
                  )}.`
                : ''}
            </p>
          </>
        )}
      </section>

      {i.truncada ? (
        <Aviso tom="alerta" titulo="As contagens do parque estão incompletas">
          <p>
            O parque passou do teto de ambientes que o sistema agrega de uma vez, então os números de
            ambiente acima cobrem só parte dele. Para o total fechado, use os filtros em{' '}
            <Link href="/admin/infraestrutura" className={LINK}>
              Infraestrutura
            </Link>
            .
          </p>
        </Aviso>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tabela de contagem, a forma que os três blocos repetem
// ---------------------------------------------------------------------------

type LinhaContagem = {
  chave: string;
  rotulo: string;
  valor: number;
  destaque?: boolean;
};

function TabelaContagem({
  id,
  titulo,
  colunaRotulo,
  colunaNumero,
  linhas,
  link,
  rodape,
}: {
  id: string;
  titulo: string;
  colunaRotulo: string;
  colunaNumero: string;
  linhas: LinhaContagem[];
  link?: { href: string; texto: string };
  rodape?: string;
}) {
  return (
    <section className={CARTAO_TABELA} aria-labelledby={id}>
      <div className={CABECALHO_CARTAO}>
        <h3 id={id} className={TITULO_SECAO}>
          {titulo}
        </h3>
        {link ? (
          <Link href={link.href} className={LINK}>
            {link.texto}
          </Link>
        ) : null}
      </div>
      <table className="w-full text-sm">
        <caption className="sr-only">{titulo}</caption>
        <thead className="border-b border-line bg-cloud/60 text-xs">
          <tr>
            <th scope="col" className={TH}>
              {colunaRotulo}
            </th>
            <th scope="col" className={TH_NUM}>
              {colunaNumero}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {linhas.map((linha) => (
            <tr key={linha.chave}>
              <th scope="row" className={`${TD} text-left font-normal`}>
                <span className="flex items-center gap-1.5">
                  {linha.destaque ? (
                    <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-coral" />
                  ) : null}
                  <span className="min-w-0 break-words">{linha.rotulo}</span>
                </span>
              </th>
              <td className={linha.valor > 0 ? TD_NUM_FORTE : TD_NUM}>{numero(linha.valor)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rodape ? <p className={RODAPE}>{rodape}</p> : null}
    </section>
  );
}
