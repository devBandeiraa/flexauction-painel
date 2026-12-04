import Link from 'next/link';
import { ArrowRight, TriangleAlert } from 'lucide-react';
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
import {
  CARTAO,
  CARTAO_CABECALHO,
  CARTAO_RODAPE,
  CARTAO_SUBTITULO,
  CARTAO_TABELA,
  CARTAO_TITULO,
  CARTAO_VAZIO,
  LINK,
  LINK_BOTAO_SM,
  TABELA,
  TD,
  TD_NUM,
  TD_NUM_FORTE,
  TD_SECUNDARIO,
  TH,
  TH_NUM,
  THEAD,
  TIPO,
  TR,
} from './estilo';
import { GradeDeIndicadores, Indicador } from './Indicador';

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
 * O desenho segue as seções de carteira e receita: cartões de KPI para o
 * relance e tabelas em cartão para a composição, no mesmo vocabulário das telas
 * de Contratos, Suporte e Infraestrutura — para onde cada bloco aponta.
 */

function plural(n: number, um: string, muitos: string): string {
  return n === 1 ? um : muitos;
}

function numero(n: number): string {
  return n.toLocaleString('pt-BR');
}

/** Número do relance. O que pede ação hoje, quando não é zero, vai para o tom de perigo. */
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
  return <Indicador rotulo={rotulo} valor={valor} detalhe={nota} alerta={atencao && valor !== '0'} />;
}

/** "Ver …" no cabeçalho do cartão, com cara de botão secundário pequeno. */
function LinkDoCartao({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className={LINK_BOTAO_SM}>
      {children}
      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
    </Link>
  );
}

export type DashboardOperacaoProps = {
  operacao: VisaoOperacional;
};

export function DashboardOperacao({ operacao }: DashboardOperacaoProps) {
  return (
    <section aria-labelledby="exec-operacao" className="space-y-5">
      <div className="space-y-1">
        <h2 id="exec-operacao" className={TIPO.h2}>
          Operação
        </h2>
        <p className={`max-w-[70ch] ${TIPO.corpo}`}>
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
    <div className="space-y-5">
      <GradeDeIndicadores>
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
      </GradeDeIndicadores>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <section className={CARTAO_TABELA} aria-labelledby="exec-op-faixas">
          <div className={CARTAO_CABECALHO}>
            <h3 id="exec-op-faixas" className={CARTAO_TITULO}>
              Quando vence
            </h3>
          </div>
          <table className={TABELA}>
            <caption className="sr-only">
              Contratos ativos por faixa de dias até o fim da vigência
            </caption>
            <thead className={THEAD}>
              <tr>
                <th scope="col" className={TH}>
                  Faixa
                </th>
                <th scope="col" className={TH_NUM}>
                  Contratos
                </th>
              </tr>
            </thead>
            <tbody>
              {c.faixas.map((faixa) => (
                <tr key={faixa.chave} className={TR}>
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
          <p className={CARTAO_RODAPE}>
            Fim de vigência contado a partir de hoje. Contrato sem data de fim não entra em faixa
            nenhuma.
          </p>
        </section>

        <section className={CARTAO_TABELA} aria-labelledby="exec-op-proximos">
          <div className={CARTAO_CABECALHO}>
            <h3 id="exec-op-proximos" className={CARTAO_TITULO}>
              Os primeiros a vencer
            </h3>
            <LinkDoCartao href="/admin/contratos">Ver contratos</LinkDoCartao>
          </div>
          {c.proximos.length === 0 ? (
            <p className={CARTAO_VAZIO}>
              Nenhum contrato ativo vence nos próximos {JANELA_VENCIMENTO_DIAS} dias.
            </p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className={`${TABELA} min-w-[34rem]`}>
                  <caption className="sr-only">
                    Contratos ativos ordenados pelo fim da vigência
                  </caption>
                  <thead className={THEAD}>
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
                  <tbody>
                    {c.proximos.map((contrato) => (
                      <tr key={contrato.contratoId} className={TR}>
                        {/* Alvo de 36 px: o `after` vai de 6 px acima da célula
                            até o fim do código, e para antes do título. */}
                        <th scope="row" className={`${TD} relative py-2.5 text-left font-normal`}>
                          <Link
                            href={`/admin/contratos/${contrato.contratoId}`}
                            className={`${LINK} after:absolute after:inset-x-0 after:-top-1.5 after:h-9`}
                          >
                            {contrato.codigo}
                          </Link>
                          <span className={`${TD_SECUNDARIO} max-w-[22ch] truncate`}>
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
                <p className={CARTAO_RODAPE}>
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
    <div className="space-y-5">
      <GradeDeIndicadores>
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
      </GradeDeIndicadores>

      {t.abertos === 0 ? (
        <div className={CARTAO}>
          <p className={CARTAO_VAZIO}>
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
    <div className="space-y-5">
      <GradeDeIndicadores>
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
      </GradeDeIndicadores>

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
        <div className={CARTAO_CABECALHO}>
          <div className="min-w-0">
            <h3 id="exec-op-versoes" className={CARTAO_TITULO}>
              Atualizações pendentes
            </h3>
            <p className={CARTAO_SUBTITULO}>
              {i.ultimaVersaoPublicada === null
                ? 'Nenhuma versão publicada ainda: não há com o que comparar o parque.'
                : `Comparado com a última versão publicada, ${i.ultimaVersaoPublicada}.`}
            </p>
          </div>
          <LinkDoCartao href="/admin/releases">Ver versões</LinkDoCartao>
        </div>

        {i.ultimaVersaoPublicada === null ? (
          <p className={CARTAO_VAZIO}>
            O número de ambientes atrasados nasce quando a primeira versão é publicada em Versões.
          </p>
        ) : i.ambientesDesatualizados === 0 ? (
          <p className={CARTAO_VAZIO}>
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
              <table className={`${TABELA} min-w-[30rem]`}>
                <caption className="sr-only">
                  Ambientes cuja versão instalada não é a última publicada
                </caption>
                <thead className={THEAD}>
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
                <tbody>
                  {i.desatualizados.map((ambiente) => (
                    <tr key={ambiente.environmentId} className={TR}>
                      <th scope="row" className={`${TD} text-left font-normal`}>
                        <span className="block max-w-[24ch] truncate">{ambiente.nome}</span>
                      </th>
                      {/* Alvo de 36 px: o `after` ocupa a célula menos 10 px
                          em cima e embaixo, e é medido a partir dela porque o
                          `truncate` do link cortaria o pseudo-elemento. */}
                      <td className={`${TD} relative`}>
                        <Link
                          href={`/admin/clientes/${ambiente.organizationId}/infraestrutura`}
                          className={`${LINK} block max-w-[24ch] truncate after:absolute after:inset-x-0 after:inset-y-2.5`}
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
            <p className={CARTAO_RODAPE}>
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
      <div className={CARTAO_CABECALHO}>
        <h3 id={id} className={CARTAO_TITULO}>
          {titulo}
        </h3>
        {link ? <LinkDoCartao href={link.href}>{link.texto}</LinkDoCartao> : null}
      </div>
      <table className={TABELA}>
        <caption className="sr-only">{titulo}</caption>
        <thead className={THEAD}>
          <tr>
            <th scope="col" className={TH}>
              {colunaRotulo}
            </th>
            <th scope="col" className={TH_NUM}>
              {colunaNumero}
            </th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((linha) => (
            <tr key={linha.chave} className={TR}>
              <th scope="row" className={`${TD} text-left font-normal`}>
                <span className="flex items-center gap-1.5">
                  {linha.destaque ? (
                    <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-fx-danger" />
                  ) : null}
                  <span className="min-w-0 break-words">{linha.rotulo}</span>
                </span>
              </th>
              <td className={linha.valor > 0 ? TD_NUM_FORTE : TD_NUM}>{numero(linha.valor)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rodape ? <p className={CARTAO_RODAPE}>{rodape}</p> : null}
    </section>
  );
}
