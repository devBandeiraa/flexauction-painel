'use client';

import * as React from 'react';
import { useFormState } from 'react-dom';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Search } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { Selecao } from '@/components/ui/Selecao';
import { tomDaManutencao, tomDaSeveridade, tomDoIncidente } from '@/components/painel/InfraTom';
import { tomDoEstadoMudanca } from '@/components/ui/tom-mudanca';
import { eStatusMudanca } from '@/lib/infraestrutura/solicitacoes-tipos';
import { CAMPO_CSRF } from '@/lib/seguranca/csrf-comum';
import { formatarReais } from '@/lib/dominio/dinheiro';
import { dataHoraBR, localDeBrasilia } from '@/lib/dominio/formato';
import { cn } from '@/lib/utils';
import {
  CAMPO_HISTORICO,
  DESCRICAO_ORIGEM,
  ESTADO_MUTACAO_HISTORICO_INICIAL,
  FRASE_REQUISITO_RESOLUCAO,
  LIMITE_TEXTO_LONGO,
  LIMITE_TITULO,
  ORIGENS_HISTORICO,
  ROTULO_ORIGEM,
  ROTULO_SEVERIDADE,
  SEVERIDADE_INCIDENTE,
  eStatusIncidente,
  eStatusManutencao,
  type EstadoMutacaoHistorico,
  type EventoHistorico,
  type OrigemHistorico,
} from '@/lib/infraestrutura/historico-tipos';

export type AcaoHistorico = (
  anterior: EstadoMutacaoHistorico,
  dados: FormData,
) => Promise<EstadoMutacaoHistorico>;

export type EmpresaOpcao = { id: string; rotulo: string };
export type AmbienteOpcao = { id: string; organizationId: string; nome: string };

/** O filtro, no formato que a tela desenha (espelho de `FiltroHistorico`). */
export type FiltroVisivel = {
  origem: OrigemHistorico | null;
  empresa: string;
  dias: number | null;
  abertos: boolean;
  busca: string;
};

export type InfraHistoricoProps = {
  eventos: readonly EventoHistorico[];
  porOrigem: ReadonlyArray<{ origem: OrigemHistorico; total: number }>;
  truncada: boolean;
  filtro: FiltroVisivel;
  caminho: string;
  empresas: readonly EmpresaOpcao[];
  ambientes: readonly AmbienteOpcao[];
  tokenCsrf: string;
  /** `infra.editar`. Sem ela a tela é leitura. */
  podeRegistrar: boolean;
  acoes: {
    manutencao: AcaoHistorico;
    incidente: AcaoHistorico;
    estadoManutencao: AcaoHistorico;
    estadoIncidente: AcaoHistorico;
  };
};

const DIA = new Intl.DateTimeFormat('pt-BR', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'America/Sao_Paulo',
});

const HORA = new Intl.DateTimeFormat('pt-BR', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'America/Sao_Paulo',
});

function chaveDoDia(iso: string): string {
  return DIA.format(new Date(iso));
}

/**
 * A cor do marcador de cada origem.
 *
 * Três marcadores de forma e cor distintas, e não três etiquetas iguais: numa
 * lista que mistura origens, a pessoa precisa achar "o incidente" varrendo a
 * coluna com o olho, sem ler palavra por palavra.
 */
const MARCADOR: Record<OrigemHistorico, string> = {
  ALTERACAO: 'border-info/40 bg-info-bg',
  MANUTENCAO: 'border-warning/40 bg-warning-bg',
  INCIDENTE: 'border-danger/40 bg-danger-bg',
};

const PERIODOS_VISIVEIS: Array<{ valor: string; rotulo: string }> = [
  { valor: '7', rotulo: 'Últimos 7 dias' },
  { valor: '30', rotulo: 'Últimos 30 dias' },
  { valor: '90', rotulo: 'Últimos 90 dias' },
  { valor: '365', rotulo: 'Último ano' },
  { valor: 'tudo', rotulo: 'Desde o começo' },
];

function urlCom(caminho: string, filtro: FiltroVisivel, mudanca: Partial<FiltroVisivel>): string {
  const alvo = { ...filtro, ...mudanca };
  const p = new URLSearchParams();
  if (alvo.origem) p.set('origem', alvo.origem);
  if (alvo.empresa) p.set('empresa', alvo.empresa);
  if (alvo.dias !== 90) p.set('dias', alvo.dias === null ? 'tudo' : String(alvo.dias));
  if (alvo.abertos) p.set('abertos', '1');
  if (alvo.busca) p.set('busca', alvo.busca);
  const consulta = p.toString();
  return consulta ? `${caminho}?${consulta}` : caminho;
}

/**
 * O histórico de alterações, manutenções e incidentes (seções 6.7 e 6.8;
 * tarefa 6.10).
 *
 * É uma linha do tempo e não três listas: a pergunta da operação técnica é "o
 * que aconteceu com este ambiente", e a resposta mistura a mudança pedida, a
 * janela combinada e a falha que ninguém pediu. Cada linha diz de onde veio.
 *
 * O que a tela não faz: decidir solicitação de mudança. Isso é da fila da
 * tarefa 6.8, que tem porteiro próprio (`infra.aprovar`) — aqui a alteração
 * aparece como fato, sem botão.
 */
export function InfraHistorico({
  eventos,
  porOrigem,
  truncada,
  filtro,
  caminho,
  empresas,
  ambientes,
  tokenCsrf,
  podeRegistrar,
  acoes,
}: InfraHistoricoProps) {
  const total = porOrigem.reduce((soma, item) => soma + item.total, 0);

  // Agrupa por dia preservando a ordem decrescente que o servidor já deu.
  const dias: Array<{ dia: string; itens: EventoHistorico[] }> = [];
  for (const evento of eventos) {
    const dia = chaveDoDia(evento.quando);
    const ultimo = dias[dias.length - 1];
    if (ultimo && ultimo.dia === dia) ultimo.itens.push(evento);
    else dias.push({ dia, itens: [evento] });
  }

  return (
    <div className="space-y-6">
      <Filtros
        filtro={filtro}
        caminho={caminho}
        empresas={empresas}
        porOrigem={porOrigem}
        total={total}
      />

      {podeRegistrar ? (
        <Registrar
          empresas={empresas}
          ambientes={ambientes}
          tokenCsrf={tokenCsrf}
          acoes={acoes}
        />
      ) : (
        <p className="text-xs leading-relaxed text-muted">
          O seu perfil não inclui a permissão de editar infraestrutura, então este histórico é só
          leitura para você.
        </p>
      )}

      {truncada ? (
        <Aviso tom="alerta" titulo="A lista foi cortada">
          Há mais registros do que esta tela mostra de uma vez. Reduza o período ou escolha uma
          empresa para ver o resto — nada foi apagado.
        </Aviso>
      ) : null}

      {eventos.length === 0 ? (
        <p className="rounded-lg border border-line bg-surface p-4 text-[0.8125rem] leading-relaxed text-muted sm:p-5">
          Nenhum registro neste recorte. Alterações pedidas pelos clientes entram aqui sozinhas;
          manutenções e incidentes são registrados pela equipe, nos formulários acima.
        </p>
      ) : (
        <div className="space-y-7">
          {dias.map(({ dia, itens }) => (
            <section key={dia}>
              <h2 className="text-xs font-medium uppercase tracking-[0.06em] text-muted">{dia}</h2>
              {/* A régua vive na calha, e não como barra na borda de um cartão:
                  é a linha do tempo mesmo, e os marcadores se apoiam nela. */}
              <ol className="mt-2.5 space-y-px border-l border-line pl-4 sm:pl-5">
                {itens.map((evento) => (
                  <Evento
                    key={`${evento.origem}-${evento.id}`}
                    evento={evento}
                    tokenCsrf={tokenCsrf}
                    podeRegistrar={podeRegistrar}
                    acoes={acoes}
                  />
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Filtros
// ---------------------------------------------------------------------------

function Filtros({
  filtro,
  caminho,
  empresas,
  porOrigem,
  total,
}: {
  filtro: FiltroVisivel;
  caminho: string;
  empresas: readonly EmpresaOpcao[];
  porOrigem: ReadonlyArray<{ origem: OrigemHistorico; total: number }>;
  total: number;
}) {
  const semRecorte =
    filtro.origem === null &&
    filtro.empresa === '' &&
    filtro.busca === '' &&
    !filtro.abertos &&
    filtro.dias === 90;

  return (
    <div className="space-y-3">
      <nav aria-label="Filtrar por origem">
        <ul className="flex flex-wrap gap-1.5">
          <li>
            <Aba href={urlCom(caminho, filtro, { origem: null })} ativo={filtro.origem === null}>
              Tudo <Contagem>{total}</Contagem>
            </Aba>
          </li>
          {ORIGENS_HISTORICO.map((origem) => {
            const contagem = porOrigem.find((item) => item.origem === origem)?.total ?? 0;
            return (
              <li key={origem}>
                <Aba
                  href={urlCom(caminho, filtro, { origem })}
                  ativo={filtro.origem === origem}
                  titulo={DESCRICAO_ORIGEM[origem]}
                >
                  {ROTULO_ORIGEM[origem]} <Contagem>{contagem}</Contagem>
                </Aba>
              </li>
            );
          })}
        </ul>
      </nav>

      <form method="get" action={caminho} className="flex flex-wrap items-end gap-2">
        {filtro.origem ? <input type="hidden" name="origem" value={filtro.origem} /> : null}

        <div className="min-w-0 flex-1 space-y-1 sm:max-w-xs">
          <label htmlFor="busca-historico" className="block text-xs font-medium text-muted">
            Buscar
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute inset-y-0 left-3 my-auto h-4 w-4 text-muted"
              aria-hidden="true"
            />
            <input
              id="busca-historico"
              name="busca"
              type="search"
              defaultValue={filtro.busca}
              maxLength={120}
              placeholder="Empresa, ambiente, título ou causa"
              className="h-10 w-full rounded-md border border-line-strong bg-surface pl-9 pr-3 text-[0.9375rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out placeholder:text-muted/90 hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="empresa-historico" className="block text-xs font-medium text-muted">
            Empresa
          </label>
          <select
            id="empresa-historico"
            name="empresa"
            defaultValue={filtro.empresa}
            className="h-10 max-w-[12rem] rounded-md border border-line-strong bg-surface px-2 text-[0.9375rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15"
          >
            <option value="">Toda a carteira</option>
            {empresas.map((empresa) => (
              <option key={empresa.id} value={empresa.id}>
                {empresa.rotulo}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="periodo-historico" className="block text-xs font-medium text-muted">
            Período
          </label>
          <select
            id="periodo-historico"
            name="dias"
            defaultValue={filtro.dias === null ? 'tudo' : String(filtro.dias)}
            className="h-10 rounded-md border border-line-strong bg-surface px-2 text-[0.9375rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15"
          >
            {PERIODOS_VISIVEIS.map((periodo) => (
              <option key={periodo.valor} value={periodo.valor}>
                {periodo.rotulo}
              </option>
            ))}
          </select>
        </div>

        <label className="flex h-10 items-center gap-2 text-[0.8125rem] text-ink-soft">
          <input
            type="checkbox"
            name="abertos"
            value="1"
            defaultChecked={filtro.abertos}
            className="h-4 w-4 rounded border-line-strong text-coral focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15"
          />
          Só o que não terminou
        </label>

        <Botao type="submit" tamanho="md">
          Filtrar
        </Botao>

        {semRecorte ? null : (
          <Link
            href={caminho}
            className="inline-flex h-10 items-center rounded-md px-3 text-[0.8125rem] font-medium text-muted underline-offset-4 transition-colors hover:text-ink hover:underline"
          >
            Limpar
          </Link>
        )}
      </form>
    </div>
  );
}

function Aba({
  href,
  ativo,
  titulo,
  children,
}: {
  href: string;
  ativo: boolean;
  titulo?: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      title={titulo}
      aria-current={ativo ? 'page' : undefined}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[0.8125rem] font-medium transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15',
        ativo
          ? 'border-ink/15 bg-surface text-ink'
          : 'border-transparent text-muted hover:bg-surface hover:text-ink',
      )}
    >
      {children}
    </Link>
  );
}

function Contagem({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded bg-surface-sunken px-1.5 py-0.5 text-xs tabular-nums text-muted">
      {children}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Uma linha da linha do tempo
// ---------------------------------------------------------------------------

function tomDoEstado(evento: EventoHistorico) {
  if (evento.origem === 'MANUTENCAO' && eStatusManutencao(evento.estadoChave)) {
    return tomDaManutencao(evento.estadoChave);
  }
  if (evento.origem === 'INCIDENTE' && eStatusIncidente(evento.estadoChave)) {
    return tomDoIncidente(evento.estadoChave);
  }
  if (evento.origem === 'ALTERACAO' && eStatusMudanca(evento.estadoChave)) {
    return tomDoEstadoMudanca(evento.estadoChave);
  }
  return 'neutro' as const;
}

function Evento({
  evento,
  tokenCsrf,
  podeRegistrar,
  acoes,
}: {
  evento: EventoHistorico;
  tokenCsrf: string;
  podeRegistrar: boolean;
  acoes: InfraHistoricoProps['acoes'];
}) {
  const [aberto, setAberto] = React.useState(false);
  const idFormulario = `estado-${evento.origem}-${evento.id}`;
  const podeMover = podeRegistrar && evento.proximos.length > 0;

  return (
    <li className="relative py-3.5">
      {/* O marcador fica sobre a régua, meio fora da calha. */}
      <span
        aria-hidden="true"
        className={cn(
          'absolute -left-[1.3125rem] top-[1.3125rem] h-2.5 w-2.5 rounded-full border sm:-left-[1.5625rem]',
          MARCADOR[evento.origem],
        )}
      />

      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <p className="text-xs text-muted">
            <span className="tabular-nums">{HORA.format(new Date(evento.quando))}</span>
            {' · '}
            {ROTULO_ORIGEM[evento.origem]}
            {' · '}
            {evento.rotuloQuando.toLocaleLowerCase('pt-BR')}
          </p>
          <h3 className="mt-0.5 text-[0.9375rem] font-medium text-navy">{evento.titulo}</h3>
          <p className="mt-0.5 break-words text-xs text-muted">
            {evento.empresaRotulo}
            {evento.ambienteNome ? ` · ${evento.ambienteNome}` : ' · conta inteira'}
            {evento.responsavelNome ? ` · ${evento.responsavelNome}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {evento.severidade ? (
            <Etiqueta tom={tomDaSeveridade(evento.severidade)}>
              {ROTULO_SEVERIDADE[evento.severidade]}
            </Etiqueta>
          ) : null}
          {evento.indisponibilidade ? (
            <Etiqueta tom="alerta" descricao="A janela prevê o ambiente fora do ar">
              Derruba o ambiente
            </Etiqueta>
          ) : null}
          <Etiqueta tom={tomDoEstado(evento)}>{evento.estado}</Etiqueta>
        </div>
      </div>

      {evento.detalhe ? (
        <p className="mt-2 max-w-prose whitespace-pre-line break-words text-[0.8125rem] leading-relaxed text-ink-soft">
          {evento.detalhe}
        </p>
      ) : null}

      {evento.origem === 'MANUTENCAO' ? <Janela evento={evento} /> : null}
      {evento.origem === 'INCIDENTE' ? <Historia evento={evento} /> : null}

      {podeMover ? (
        <div className="mt-2.5">
          <Botao
            type="button"
            variante="neutro"
            aria-expanded={aberto}
            aria-controls={idFormulario}
            onClick={() => setAberto(!aberto)}
          >
            {aberto ? 'Fechar' : 'Atualizar'}
          </Botao>
        </div>
      ) : null}

      {aberto ? (
        <FormularioEstado
          id={idFormulario}
          evento={evento}
          tokenCsrf={tokenCsrf}
          acao={evento.origem === 'MANUTENCAO' ? acoes.estadoManutencao : acoes.estadoIncidente}
          aoGravar={() => setAberto(false)}
        />
      ) : null}
    </li>
  );
}

/** O que foi combinado e o que de fato aconteceu, nessa ordem. */
function Janela({ evento }: { evento: EventoHistorico }) {
  return (
    // Prevista e real lado a lado, e perto: em duas colunas de largura igual o
    // "real" ia parar do outro lado da tela em 1440 px, longe do que compara.
    <dl className="mt-2 flex flex-wrap gap-x-8 gap-y-1 text-[0.8125rem]">
      <div className="flex flex-wrap gap-x-2">
        <dt className="text-muted">Prevista</dt>
        <dd className="text-ink-soft">
          {evento.inicioPrevisto ? dataHoraBR(evento.inicioPrevisto) : '—'}
          {evento.fimPrevisto ? ` até ${HORA.format(new Date(evento.fimPrevisto))}` : ''}
        </dd>
      </div>
      <div className="flex flex-wrap gap-x-2">
        <dt className="text-muted">Real</dt>
        <dd className="text-ink-soft">
          {evento.inicioReal === null
            ? 'ainda não começou'
            : `${dataHoraBR(evento.inicioReal)}${
                evento.fimReal ? ` até ${HORA.format(new Date(evento.fimReal))}` : ' (em curso)'
              }`}
        </dd>
      </div>
    </dl>
  );
}

/** A história do incidente: causa raiz, resolução, custo, e o que falta. */
function Historia({ evento }: { evento: EventoHistorico }) {
  return (
    <div className="mt-2 space-y-1.5">
      {evento.causaRaiz ? (
        <p className="max-w-prose break-words text-[0.8125rem] leading-relaxed text-ink-soft">
          <span className="text-muted">Causa raiz: </span>
          {evento.causaRaiz}
        </p>
      ) : null}
      {evento.resolucao ? (
        <p className="max-w-prose break-words text-[0.8125rem] leading-relaxed text-ink-soft">
          <span className="text-muted">Resolução: </span>
          {evento.resolucao}
        </p>
      ) : null}
      {evento.fimReal ? (
        <p className="text-[0.8125rem] text-muted">Resolvido em {dataHoraBR(evento.fimReal)}</p>
      ) : null}
      {evento.custoCentavos !== null ? (
        <p className="text-[0.8125rem] tabular-nums text-ink-soft">
          <span className="text-muted">Custo associado: </span>
          {formatarReais(evento.custoCentavos)}
        </p>
      ) : null}
      {evento.faltamParaResolver.length > 0 ? (
        <div className="pt-0.5">
          <p className="text-xs font-medium uppercase tracking-[0.04em] text-muted">
            Falta para resolver
          </p>
          <ul className="mt-1 space-y-0.5">
            {evento.faltamParaResolver.map((requisito) => (
              <li key={requisito} className="text-[0.8125rem] leading-relaxed text-ink-soft">
                {FRASE_REQUISITO_RESOLUCAO[requisito]}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Formulário de estado
// ---------------------------------------------------------------------------

function FormularioEstado({
  id,
  evento,
  tokenCsrf,
  acao,
  aoGravar,
}: {
  id: string;
  evento: EventoHistorico;
  tokenCsrf: string;
  acao: AcaoHistorico;
  aoGravar: () => void;
}) {
  const [estado, enviar] = useFormState(acao, ESTADO_MUTACAO_HISTORICO_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const [destino, setDestino] = React.useState(evento.proximos[0]?.chave ?? '');
  const router = useRouter();
  const campos = estado.campos ?? {};
  const resolvendo = evento.origem === 'INCIDENTE' && destino === 'RESOLVIDO';

  React.useEffect(() => {
    setEnviando(false);
    if (!estado.gravado) return;
    router.refresh();
    aoGravar();
  }, [estado.gravado, estado.tentativa, router, aoGravar]);

  return (
    <form
      id={id}
      action={enviar}
      onSubmit={() => setEnviando(true)}
      className="mt-2.5 space-y-3 rounded-md border border-line bg-surface-sunken p-3.5"
    >
      <input type="hidden" name={CAMPO_CSRF} value={tokenCsrf} />
      <input type="hidden" name={CAMPO_HISTORICO.evento} value={evento.id} />
      <input type="hidden" name={CAMPO_HISTORICO.organizacao} value={evento.organizationId} />

      {estado.erro ? (
        <Aviso tom="erro" titulo="A atualização não passou" urgente>
          {estado.erro}
        </Aviso>
      ) : null}

      <Selecao
        id={`${id}-destino`}
        name={CAMPO_HISTORICO.estado}
        rotulo="Novo estado"
        value={destino}
        onChange={(e) => setDestino(e.target.value)}
        opcoes={evento.proximos.map((proximo) => ({
          valor: proximo.chave,
          rotulo: proximo.rotulo,
        }))}
      />

      {resolvendo ? (
        <>
          <p className="text-[0.8125rem] leading-relaxed text-muted">
            Incidente resolvido conta a história inteira: causa raiz, impacto e resolução. O que já
            está gravado continua valendo — preencha o que falta.
          </p>
          <AreaTexto
            id={`${id}-causa`}
            name={CAMPO_HISTORICO.causaRaiz}
            rotulo="Causa raiz"
            ajuda="O que de fato provocou o incidente."
            limite={LIMITE_TEXTO_LONGO}
            rows={3}
            defaultValue={evento.causaRaiz ?? ''}
            erro={campos[CAMPO_HISTORICO.causaRaiz]}
          />
          <AreaTexto
            id={`${id}-impacto`}
            name={CAMPO_HISTORICO.impacto}
            rotulo="Impacto"
            ajuda="Quem ficou sem o quê, e por quanto tempo."
            limite={LIMITE_TEXTO_LONGO}
            rows={3}
            defaultValue={evento.impacto ?? ''}
            erro={campos[CAMPO_HISTORICO.impacto]}
          />
          <AreaTexto
            id={`${id}-resolucao`}
            name={CAMPO_HISTORICO.resolucao}
            rotulo="Resolução"
            ajuda="O que foi feito para encerrar."
            limite={LIMITE_TEXTO_LONGO}
            rows={3}
            defaultValue={evento.resolucao ?? ''}
            erro={campos[CAMPO_HISTORICO.resolucao]}
          />
          <Campo
            id={`${id}-custo`}
            name={CAMPO_HISTORICO.custo}
            rotulo="Custo associado, em reais (opcional)"
            ajuda="Só quando houver número conhecido. Em branco não apaga o que já está gravado."
            inputMode="decimal"
            placeholder="0,00"
            erro={campos[CAMPO_HISTORICO.custo]}
          />
        </>
      ) : null}

      <Botao type="submit" variante="primario" disabled={enviando}>
        {enviando ? 'Gravando…' : 'Confirmar'}
      </Botao>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Registrar manutenção e incidente
// ---------------------------------------------------------------------------

type Qual = 'MANUTENCAO' | 'INCIDENTE';

function Registrar({
  empresas,
  ambientes,
  tokenCsrf,
  acoes,
}: {
  empresas: readonly EmpresaOpcao[];
  ambientes: readonly AmbienteOpcao[];
  tokenCsrf: string;
  acoes: InfraHistoricoProps['acoes'];
}) {
  const [qual, setQual] = React.useState<Qual | null>(null);

  if (empresas.length === 0) {
    return (
      <p className="text-[0.8125rem] leading-relaxed text-muted">
        Nenhuma empresa tem infraestrutura registrada ainda, então não há onde registrar manutenção
        ou incidente. Cadastre a configuração do cliente primeiro.
      </p>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <Botao
          type="button"
          variante="neutro"
          aria-expanded={qual === 'MANUTENCAO'}
          aria-controls="registrar-manutencao"
          onClick={() => setQual(qual === 'MANUTENCAO' ? null : 'MANUTENCAO')}
        >
          Registrar manutenção
        </Botao>
        <Botao
          type="button"
          variante="neutro"
          aria-expanded={qual === 'INCIDENTE'}
          aria-controls="registrar-incidente"
          onClick={() => setQual(qual === 'INCIDENTE' ? null : 'INCIDENTE')}
        >
          Registrar incidente
        </Botao>
      </div>

      {qual === 'MANUTENCAO' ? (
        <FormularioManutencao
          id="registrar-manutencao"
          empresas={empresas}
          ambientes={ambientes}
          tokenCsrf={tokenCsrf}
          acao={acoes.manutencao}
          aoGravar={() => setQual(null)}
        />
      ) : null}

      {qual === 'INCIDENTE' ? (
        <FormularioIncidente
          id="registrar-incidente"
          empresas={empresas}
          ambientes={ambientes}
          tokenCsrf={tokenCsrf}
          acao={acoes.incidente}
          aoGravar={() => setQual(null)}
        />
      ) : null}
    </div>
  );
}

/** O seletor de ambiente só mostra os da empresa escolhida. */
function SelecaoDeAmbiente({
  id,
  empresa,
  ambientes,
  erro,
}: {
  id: string;
  empresa: string;
  ambientes: readonly AmbienteOpcao[];
  erro?: string;
}) {
  const daEmpresa = ambientes.filter((ambiente) => ambiente.organizationId === empresa);

  return (
    <Selecao
      id={id}
      name={CAMPO_HISTORICO.ambiente}
      rotulo="Ambiente"
      ajuda={
        daEmpresa.length === 0
          ? 'Esta empresa não tem ambiente cadastrado: o registro vale para a conta inteira.'
          : 'Escolha "Conta inteira" quando o registro não é de um ambiente só.'
      }
      // "Conta inteira" é opção de verdade, e não o `vazio` do componente, que
      // nasce desabilitado: o registro sem ambiente é caso legítimo, e não a
      // ausência de escolha (a mesma correção de D-B60).
      opcoes={[
        { valor: '', rotulo: 'Conta inteira' },
        ...daEmpresa.map((ambiente) => ({ valor: ambiente.id, rotulo: ambiente.nome })),
      ]}
      defaultValue=""
      erro={erro}
    />
  );
}

function useEnvio(
  estado: EstadoMutacaoHistorico,
  aoGravar: () => void,
): [boolean, React.Dispatch<React.SetStateAction<boolean>>] {
  const [enviando, setEnviando] = React.useState(false);
  const router = useRouter();

  React.useEffect(() => {
    setEnviando(false);
    if (!estado.gravado) return;
    router.refresh();
    aoGravar();
  }, [estado.gravado, estado.tentativa, router, aoGravar]);

  return [enviando, setEnviando];
}

function FormularioManutencao({
  id,
  empresas,
  ambientes,
  tokenCsrf,
  acao,
  aoGravar,
}: {
  id: string;
  empresas: readonly EmpresaOpcao[];
  ambientes: readonly AmbienteOpcao[];
  tokenCsrf: string;
  acao: AcaoHistorico;
  aoGravar: () => void;
}) {
  const [estado, enviar] = useFormState(acao, ESTADO_MUTACAO_HISTORICO_INICIAL);
  const [enviando, setEnviando] = useEnvio(estado, aoGravar);
  const [empresa, setEmpresa] = React.useState(empresas[0]?.id ?? '');
  const campos = estado.campos ?? {};

  return (
    <form
      id={id}
      action={enviar}
      onSubmit={() => setEnviando(true)}
      className="mt-3 space-y-3 rounded-lg border border-line bg-surface p-4 sm:p-5"
    >
      <input type="hidden" name={CAMPO_CSRF} value={tokenCsrf} />

      <h2 className="text-[0.9375rem] font-medium text-navy">Registrar manutenção</h2>
      <p className="max-w-prose text-[0.8125rem] leading-relaxed text-muted">
        A janela que a Flex faz por conta própria — atualização, troca de disco, reinício combinado.
        A janela de uma solicitação de mudança já nasce na fila de solicitações, amarrada ao pedido.
      </p>

      {estado.erro ? (
        <Aviso tom="erro" titulo="O registro não passou" urgente>
          {estado.erro}
        </Aviso>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <Selecao
          id={`${id}-empresa`}
          name={CAMPO_HISTORICO.organizacao}
          rotulo="Empresa"
          value={empresa}
          onChange={(e) => setEmpresa(e.target.value)}
          opcoes={empresas.map((item) => ({ valor: item.id, rotulo: item.rotulo }))}
          erro={campos[CAMPO_HISTORICO.organizacao]}
        />
        <SelecaoDeAmbiente
          id={`${id}-ambiente`}
          empresa={empresa}
          ambientes={ambientes}
          erro={campos[CAMPO_HISTORICO.ambiente]}
        />
      </div>

      <Campo
        id={`${id}-titulo`}
        name={CAMPO_HISTORICO.titulo}
        rotulo="Título"
        placeholder="Atualização do banco de dados"
        maxLength={LIMITE_TITULO}
        erro={campos[CAMPO_HISTORICO.titulo]}
      />

      <AreaTexto
        id={`${id}-descricao`}
        name={CAMPO_HISTORICO.descricao}
        rotulo="O que será feito (opcional)"
        limite={LIMITE_TEXTO_LONGO}
        rows={3}
        erro={campos[CAMPO_HISTORICO.descricao]}
      />

      <div className="grid gap-3 sm:grid-cols-2">
        <Campo
          id={`${id}-inicio`}
          name={CAMPO_HISTORICO.inicioPrevisto}
          rotulo="Começa em (hora de Brasília)"
          type="datetime-local"
          erro={campos[CAMPO_HISTORICO.inicioPrevisto]}
        />
        <Campo
          id={`${id}-fim`}
          name={CAMPO_HISTORICO.fimPrevisto}
          rotulo="Termina em"
          type="datetime-local"
          erro={campos[CAMPO_HISTORICO.fimPrevisto]}
        />
      </div>

      <label className="flex items-start gap-2 text-[0.8125rem] leading-relaxed text-ink-soft">
        <input
          type="checkbox"
          name={CAMPO_HISTORICO.indisponibilidade}
          value="1"
          className="mt-0.5 h-4 w-4 rounded border-line-strong text-coral focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15"
        />
        O ambiente fica fora do ar durante a janela
      </label>

      <Botao type="submit" variante="primario" disabled={enviando}>
        {enviando ? 'Gravando…' : 'Registrar manutenção'}
      </Botao>
    </form>
  );
}

function FormularioIncidente({
  id,
  empresas,
  ambientes,
  tokenCsrf,
  acao,
  aoGravar,
}: {
  id: string;
  empresas: readonly EmpresaOpcao[];
  ambientes: readonly AmbienteOpcao[];
  tokenCsrf: string;
  acao: AcaoHistorico;
  aoGravar: () => void;
}) {
  const [estado, enviar] = useFormState(acao, ESTADO_MUTACAO_HISTORICO_INICIAL);
  const [enviando, setEnviando] = useEnvio(estado, aoGravar);
  const [empresa, setEmpresa] = React.useState(empresas[0]?.id ?? '');
  const campos = estado.campos ?? {};

  return (
    <form
      id={id}
      action={enviar}
      onSubmit={() => setEnviando(true)}
      className="mt-3 space-y-3 rounded-lg border border-line bg-surface p-4 sm:p-5"
    >
      <input type="hidden" name={CAMPO_CSRF} value={tokenCsrf} />

      <h2 className="text-[0.9375rem] font-medium text-navy">Registrar incidente</h2>
      <p className="max-w-prose text-[0.8125rem] leading-relaxed text-muted">
        A falha que ninguém pediu. Ele nasce aberto: causa raiz, impacto e resolução entram quando se
        souber, e são o que a seção 6.8 exige para fechá-lo.
      </p>

      {estado.erro ? (
        <Aviso tom="erro" titulo="O registro não passou" urgente>
          {estado.erro}
        </Aviso>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <Selecao
          id={`${id}-empresa`}
          name={CAMPO_HISTORICO.organizacao}
          rotulo="Empresa"
          value={empresa}
          onChange={(e) => setEmpresa(e.target.value)}
          opcoes={empresas.map((item) => ({ valor: item.id, rotulo: item.rotulo }))}
          erro={campos[CAMPO_HISTORICO.organizacao]}
        />
        <SelecaoDeAmbiente
          id={`${id}-ambiente`}
          empresa={empresa}
          ambientes={ambientes}
          erro={campos[CAMPO_HISTORICO.ambiente]}
        />
      </div>

      <Campo
        id={`${id}-titulo`}
        name={CAMPO_HISTORICO.titulo}
        rotulo="Título"
        placeholder="Pregão indisponível na abertura"
        maxLength={LIMITE_TITULO}
        erro={campos[CAMPO_HISTORICO.titulo]}
      />

      <div className="grid gap-3 sm:grid-cols-2">
        <Selecao
          id={`${id}-severidade`}
          name={CAMPO_HISTORICO.severidade}
          rotulo="Severidade"
          defaultValue="MEDIA"
          opcoes={SEVERIDADE_INCIDENTE.map((nivel) => ({
            valor: nivel,
            rotulo: ROTULO_SEVERIDADE[nivel],
          }))}
          erro={campos[CAMPO_HISTORICO.severidade]}
        />
        <Campo
          id={`${id}-detectado`}
          name={CAMPO_HISTORICO.detectadoEm}
          rotulo="Detectado em (hora de Brasília)"
          type="datetime-local"
          defaultValue={localDeBrasilia(new Date().toISOString())}
          erro={campos[CAMPO_HISTORICO.detectadoEm]}
        />
      </div>

      <AreaTexto
        id={`${id}-impacto`}
        name={CAMPO_HISTORICO.impacto}
        rotulo="Impacto (opcional agora, obrigatório para resolver)"
        ajuda="Quem ficou sem o quê, e por quanto tempo."
        limite={LIMITE_TEXTO_LONGO}
        rows={3}
        erro={campos[CAMPO_HISTORICO.impacto]}
      />

      <Campo
        id={`${id}-custo`}
        name={CAMPO_HISTORICO.custo}
        rotulo="Custo associado, em reais (opcional)"
        ajuda="Só quando houver número conhecido."
        inputMode="decimal"
        placeholder="0,00"
        erro={campos[CAMPO_HISTORICO.custo]}
      />

      <Botao type="submit" variante="primario" disabled={enviando}>
        {enviando ? 'Gravando…' : 'Registrar incidente'}
      </Botao>
    </form>
  );
}
