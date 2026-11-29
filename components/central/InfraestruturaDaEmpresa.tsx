import { CalendarClock, Gauge, Server } from 'lucide-react';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { Aviso } from '@/components/ui/Aviso';
import { tomDoEstadoAmbiente } from '@/components/painel/InfraTom';
import { formatarReais } from '@/lib/dominio/dinheiro';
import { cn } from '@/lib/utils';
import type { ResumoDeConsumo, ResumoDeLimites } from '@/lib/infraestrutura/consumo-tipos';
import type {
  AmbienteNaCentral,
  MinhaInfraestrutura,
  RecursoNaCentral,
} from '@/lib/central/infraestrutura';

/**
 * A infraestrutura contratada, na Central (seção 5.6; tarefa 6.4).
 *
 * Componente de servidor: é leitura, sem formulário e sem estado. Solicitar
 * upgrade é a tarefa 6.8, e é ali que entra o primeiro `'use client'` desta
 * página.
 *
 * ---------------------------------------------------------------------------
 * A ordem da leitura
 * ---------------------------------------------------------------------------
 * Primeiro **de quem é a conta** — a frase do modelo de responsabilidade, que
 * muda o significado de tudo o que vem depois —, então **o que está contratado**
 * (provedor, desde quando, quantos ambientes) e só então **cada ambiente** com
 * os seus recursos. Quem abre esta tela quer saber se a nuvem é cobrança da Flex
 * ou do provedor antes de olhar número nenhum; inverter a ordem faria a pessoa
 * ler valores sem saber de quem eles são.
 *
 * O total mensal é o único número grande da tela, e ele só existe no modelo em
 * que a Flex fatura. No outro, `apresentacaoFinanceira` não entrega valor
 * nenhum, e esta tela não tem como inventar um: é a regra da seção 5.6 chegando
 * à interface pela mesma porta que o servidor usa.
 *
 * **Estado vazio honesto**: sem configuração, a tela diz que ainda não há
 * ambiente registrado e o que isso quer dizer, sem prometer data.
 */
export type InfraestruturaDaEmpresaProps = {
  dados: MinhaInfraestrutura | null;
};

export function InfraestruturaDaEmpresa({ dados }: InfraestruturaDaEmpresaProps) {
  return (
    <div className="space-y-6">
      <header className="space-y-1.5">
        <h1 className="text-xl font-semibold tracking-[-0.011em] text-ink">Infraestrutura</h1>
        <p className="max-w-[62ch] text-sm leading-relaxed text-muted">
          {dados === null
            ? 'Aqui aparecem os ambientes da sua empresa e o que está contratado em cada um.'
            : 'Esta é a configuração que vale hoje: onde os seus ambientes rodam e quais recursos estão contratados em cada um.'}
        </p>
      </header>

      {dados === null ? <SemConfiguracao /> : <Configuracao dados={dados} />}
    </div>
  );
}

function SemConfiguracao() {
  return (
    <section className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-5">
      <h2 className="text-[0.9375rem] font-semibold text-ink">
        Nenhum ambiente registrado por enquanto
      </h2>
      <p className="mt-1 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
        A sua empresa ainda não tem infraestrutura registrada aqui. Isso é esperado antes da
        implantação: os ambientes aparecem nesta página quando a equipe da Flex os provisiona, com
        o provedor, a vigência e os recursos contratados.
      </p>
      <p className="mt-2 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
        Se você espera encontrar um ambiente aqui, fale com a equipe da Flex Auction pelo contato
        que acompanha a sua conta.
      </p>
    </section>
  );
}

function Configuracao({ dados }: { dados: MinhaInfraestrutura }) {
  const { apresentacao } = dados;
  // Sem recurso registrado não há soma a mostrar: "R$ 0,00" ao lado da frase
  // "na sua fatura" afirmaria que a infraestrutura da empresa não custa nada,
  // que é a mentira sobre dinheiro que a tarefa 6.2 existe para impedir.
  const total =
    apresentacao.totalMensalCentavos === null || apresentacao.itens.length === 0
      ? null
      : formatarReais(apresentacao.totalMensalCentavos);
  // Vale tanto para configuração sem recurso quanto para configuração em que
  // nenhum recurso tem valor informado: nos dois casos não há soma, e mostrar
  // "R$ 0,00" diria que a infraestrutura não custa nada.
  const semValorAindaASomar =
    apresentacao.exibeCobrancaDaFlex && apresentacao.totalMensalCentavos === null;

  return (
    <div className="space-y-6">
      <section className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-5">
        <h2 className="text-[0.9375rem] font-semibold text-ink">{apresentacao.titulo}</h2>
        <p className="mt-1 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
          {apresentacao.explicacao}
        </p>

        {total === null ? null : (
          <p className="mt-4">
            <span className="block text-[0.8125rem] text-muted">
              {apresentacao.totalParcial
                ? 'Soma dos itens com valor informado, por mês'
                : 'Infraestrutura na sua fatura, por mês'}
            </span>
            <strong className="block text-2xl font-semibold tabular-nums tracking-[-0.015em] text-ink">
              {total}
            </strong>
          </p>
        )}

        {semValorAindaASomar ? (
          <p className="mt-4 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
            {apresentacao.itens.length === 0
              ? 'Nenhum recurso foi registrado nesta configuração ainda, então não há valor a somar aqui. A sua fatura é o valor que vale.'
              : 'Nenhum recurso desta configuração tem valor informado ainda, então não há soma a mostrar aqui. A sua fatura é o valor que vale.'}
          </p>
        ) : null}

        {apresentacao.totalParcial && !semValorAindaASomar ? (
          <p className="mt-2 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
            {apresentacao.itensSemValor > 0
              ? `${apresentacao.itensSemValor === 1 ? 'Um recurso ainda não tem' : `${apresentacao.itensSemValor} recursos ainda não têm`} valor informado, então esta soma é menor que a cobrança do mês. A sua fatura é o valor que vale.`
              : 'Esta página mostra parte dos recursos, então a soma é menor que a cobrança do mês. A sua fatura é o valor que vale.'}
          </p>
        ) : null}

        <dl className="mt-5 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
          <Dado rotulo="Provedor" valor={dados.provedor} />
          <Dado rotulo="Em vigor desde" valor={dados.vigenciaDesde} />
          {/* A contagem é a de verdade, somando os que o teto cortou: dizer
              "2 ambientes" logo acima de um aviso de que há mais seria a tela
              se contradizendo. */}
          <Dado rotulo="Ambientes" valor={contagemDeAmbientes(dados)} />
          {dados.responsavelNome ? (
            <Dado rotulo="Responsável na Flex" valor={dados.responsavelNome} />
          ) : null}
        </dl>

        <p className="mt-4 max-w-[62ch] border-t border-line pt-4 text-[0.8125rem] leading-relaxed text-muted">
          {apresentacao.explicacaoUpgrade}
        </p>
      </section>

      {dados.ambientesOmitidos > 0 ? (
        <Aviso tom="informacao" titulo="Esta página mostra parte dos ambientes">
          A sua empresa tem {dados.ambientesOmitidos}{' '}
          {dados.ambientesOmitidos === 1 ? 'ambiente' : 'ambientes'} além dos listados aqui. Peça a
          lista completa à equipe da Flex pelo contato que acompanha a sua conta.
        </Aviso>
      ) : null}

      {dados.ambientes.length === 0 ? (
        <section className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-5">
          <h2 className="text-[0.9375rem] font-semibold text-ink">Nenhum ambiente nesta configuração</h2>
          <p className="mt-1 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
            A configuração existe, mas nenhum ambiente foi provisionado nela ainda. Os ambientes
            aparecem aqui conforme a equipe da Flex os cria.
          </p>
        </section>
      ) : (
        <div className="space-y-4">
          <h2 className="text-[0.8125rem] font-medium uppercase tracking-[0.04em] text-muted">
            Ambientes
          </h2>
          {dados.ambientes.map((ambiente) => (
            <Ambiente
              key={ambiente.id}
              dados={ambiente}
              exibeValor={apresentacao.exibeCobrancaDaFlex}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function contagemDeAmbientes(dados: MinhaInfraestrutura): string {
  const total = dados.ambientes.length + dados.ambientesOmitidos;
  return total === 1 ? '1 ambiente' : `${total} ambientes`;
}

function Dado({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div>
      <dt className="text-[0.8125rem] text-muted">{rotulo}</dt>
      <dd className="mt-0.5 break-words text-[0.9375rem] font-medium text-ink">{valor}</dd>
    </div>
  );
}

function Ambiente({
  dados,
  exibeValor,
}: {
  dados: AmbienteNaCentral;
  /** No modelo do provedor não há coluna de valor nenhuma a desenhar. */
  exibeValor: boolean;
}) {
  const metadados: Array<{ rotulo: string; valor: string }> = [];
  if (dados.provedor) metadados.push({ rotulo: 'Provedor', valor: dados.provedor });
  if (dados.regiao) metadados.push({ rotulo: 'Região', valor: dados.regiao });
  if (dados.versaoSistema) metadados.push({ rotulo: 'Versão', valor: dados.versaoSistema });
  if (dados.atualizadoSistemaEm) {
    metadados.push({ rotulo: 'Atualizado em', valor: dados.atualizadoSistemaEm });
  }

  return (
    <section className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h3 className="flex min-w-0 items-start gap-2 text-[0.9375rem] font-semibold text-ink">
          <Server className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
          <span className="break-words">{dados.nome}</span>
        </h3>
        {/* O tipo só entra quando acrescenta algo: "Produção · Produção" é a
            tela se repetindo, e é a mesma regra que o inventário do Painel usa
            para compor o nome do ambiente. */}
        {dados.rotuloTipo.toLocaleLowerCase('pt-BR') !==
        dados.nome.trim().toLocaleLowerCase('pt-BR') ? (
          <span className="text-[0.8125rem] text-muted">{dados.rotuloTipo}</span>
        ) : null}
        <Etiqueta tom={tomDoEstadoAmbiente(dados.status)} descricao={dados.descricaoStatus}>
          {dados.rotuloStatus}
        </Etiqueta>
      </div>

      {metadados.length > 0 ? (
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          {metadados.map((item) => (
            <Dado key={item.rotulo} rotulo={item.rotulo} valor={item.valor} />
          ))}
        </dl>
      ) : null}

      {dados.janelaManutencao ? (
        <p className="mt-4 flex max-w-[62ch] items-start gap-2 text-[0.8125rem] leading-relaxed text-muted">
          <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            <span className="font-medium text-ink">Janela de manutenção combinada:</span>{' '}
            {dados.janelaManutencao}
          </span>
        </p>
      ) : null}

      <div className="mt-5 border-t border-line pt-4">
        <h4 className="text-[0.8125rem] font-medium uppercase tracking-[0.04em] text-muted">
          Recursos, limites e consumo
        </h4>
        {dados.recursos.length === 0 ? (
          <p className="mt-2 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
            Nenhum recurso detalhado neste ambiente. Quando a equipe da Flex registrar CPU,
            memória, armazenamento e tráfego contratados, eles aparecem aqui.
          </p>
        ) : (
          <>
            <FraseDeLimites resumo={dados.resumoLimites} />
            <FraseDeConsumo resumo={dados.resumoConsumo} />
            <ul className="mt-3">
              {dados.recursos.map((recurso) => (
                <Recurso key={recurso.id} dados={recurso} exibeValor={exibeValor} />
              ))}
            </ul>
          </>
        )}
        {dados.recursosOmitidos > 0 ? (
          <p className="mt-2 text-[0.8125rem] leading-relaxed text-muted">
            Há {dados.recursosOmitidos}{' '}
            {dados.recursosOmitidos === 1 ? 'outro recurso' : 'outros recursos'} neste ambiente
            fora desta lista.
          </p>
        ) : null}
      </div>
    </section>
  );
}

/**
 * O que dizer da comparação entre contratado e provisionado, em uma frase
 * (tarefa 6.6). Nomeia o que está fora; "tudo conforme" ganha uma linha curta,
 * porque num ambiente em ordem a ausência de frase se lê como ausência de
 * conferência.
 */
function FraseDeLimites({ resumo }: { resumo: ResumoDeLimites }) {
  if (resumo.tipo === 'sem_recursos') return null;

  if (resumo.tipo === 'sem_provisionado') {
    return (
      <p className="mt-2 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
        A quantidade provisionada ainda não foi registrada neste ambiente, então não há comparação
        com o contrato a mostrar. Os limites abaixo são os contratados.
      </p>
    );
  }

  if (resumo.tipo === 'conforme') {
    return (
      <p className="mt-2 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
        O que está provisionado neste ambiente corresponde ao que está contratado.
      </p>
    );
  }

  const partes: string[] = [];
  if (resumo.abaixo > 0) {
    partes.push(
      resumo.abaixo === 1
        ? '1 recurso está provisionado abaixo do contratado'
        : `${resumo.abaixo} recursos estão provisionados abaixo do contratado`,
    );
  }
  if (resumo.acima > 0) {
    partes.push(resumo.acima === 1 ? '1 está acima' : `${resumo.acima} estão acima`);
  }
  if (resumo.semProvisionado > 0) {
    partes.push(
      resumo.semProvisionado === 1
        ? '1 ainda não teve o provisionado registrado'
        : `${resumo.semProvisionado} ainda não tiveram o provisionado registrado`,
    );
  }

  return (
    <p className="mt-2 max-w-[62ch] text-[0.8125rem] leading-relaxed text-ink-soft">
      {partes.join('; ')}
      {resumo.abaixo > 0 ? '. Vale conferir com a equipe da Flex antes de pedir expansão.' : '.'}
    </p>
  );
}

/**
 * O que dizer do consumo medido, em uma frase (tarefa 6.5).
 *
 * **Sem telemetria confiável a tela diz isso com essas palavras**, e não deixa
 * um espaço vazio onde um número deveria estar: a seção 5.6 só autoriza exibir
 * consumo "quando houver telemetria confiável", e o cliente tem direito de
 * saber que ninguém está medindo — é diferente de estar medindo e dar zero.
 */
function FraseDeConsumo({ resumo }: { resumo: ResumoDeConsumo }) {
  if (resumo.tipo === 'sem_recursos') return null;

  if (resumo.tipo === 'sem_telemetria') {
    return (
      <p className="mt-2 flex max-w-[62ch] items-start gap-2 text-[0.8125rem] leading-relaxed text-muted">
        <Gauge className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          Ainda não há medição de consumo confiável para este ambiente, então esta página não
          mostra uso. Os números abaixo são limites, não consumo.
        </span>
      </p>
    );
  }

  if (resumo.tipo === 'parcial') {
    return (
      <p className="mt-2 flex max-w-[62ch] items-start gap-2 text-[0.8125rem] leading-relaxed text-muted">
        <Gauge className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          O consumo é medido em {resumo.medidos} de {resumo.total} recursos deste ambiente. Onde
          não há medição, o uso fica em branco em vez de aparecer como zero.
        </span>
      </p>
    );
  }

  return (
    <p className="mt-2 flex max-w-[62ch] items-start gap-2 text-[0.8125rem] leading-relaxed text-muted">
      <Gauge className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>O consumo abaixo é a medição mais recente de cada recurso.</span>
    </p>
  );
}

/**
 * Uma linha de recurso: o que está contratado, o que está de pé e quanto disso
 * está em uso.
 *
 * Empilha em celular e abre em colunas a partir de `sm`, sem tabela: os
 * rótulos acompanham cada número em toda largura, o que mantém a linha legível
 * em 320 px sem rolagem horizontal e sem cabeçalho que se perde ao rolar.
 *
 * A barra de uso é a medição em escala, não enfeite: ela só existe quando há
 * percentual, e o número ao lado é a informação — quem não vê a barra lê o
 * mesmo dado.
 */
function Recurso({ dados, exibeValor }: { dados: RecursoNaCentral; exibeValor: boolean }) {
  const atencao = dados.comparacao === 'ABAIXO' || dados.uso?.excede === true;

  return (
    <li className="border-t border-line/70 py-3 first:border-t-0 first:pt-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="min-w-0 break-words text-[0.875rem] font-medium text-ink">
          {dados.rotulo}
        </span>
        {dados.comparacao === 'ABAIXO' || dados.comparacao === 'ACIMA' ? (
          <Etiqueta
            tom={dados.comparacao === 'ABAIXO' ? 'alerta' : 'informacao'}
            descricao={dados.descricaoComparacao}
          >
            {dados.rotuloComparacao}
          </Etiqueta>
        ) : null}
        {dados.uso?.excede ? (
          <Etiqueta tom="erro" descricao="O consumo medido passou do limite em vigor.">
            Consumo acima do limite
          </Etiqueta>
        ) : null}
      </div>

      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        <Medida rotulo="Contratado" valor={dados.quantidade} />
        <Medida rotulo="Provisionado" valor={dados.provisionado} ausente="não informado" />
        <Medida
          rotulo="Em uso"
          valor={dados.uso ? dados.uso.valor : null}
          ausente="sem medição"
          destaque={atencao}
        />
        {exibeValor ? (
          <Medida rotulo="Por mês" valor={dados.custoMensal} ausente="valor não informado" />
        ) : null}
      </dl>

      {dados.uso && dados.uso.percentual !== null ? (
        <div className="mt-3">
          {/* Largura limitada de propósito: uma barra de ponta a ponta do card
              se lê como régua divisória entre os recursos, não como medida
              daquele recurso. */}
          <div
            className="h-1.5 w-full max-w-[18rem] overflow-hidden rounded-full bg-surface-sunken"
            aria-hidden="true"
          >
            <div
              className={cn(
                'h-full rounded-full',
                dados.uso.excede
                  ? 'bg-danger'
                  : dados.uso.percentual >= 85
                    ? 'bg-warning'
                    : 'bg-ink-soft',
              )}
              style={{ width: `${Math.min(100, Math.max(2, dados.uso.percentual))}%` }}
            />
          </div>
          <p className="mt-1 text-[0.75rem] leading-relaxed text-muted">
            {dados.uso.percentual}% do{' '}
            {dados.uso.base === 'PROVISIONADO' ? 'provisionado' : 'contratado'}, medido em{' '}
            {dados.uso.medidoEm}
          </p>
        </div>
      ) : null}
    </li>
  );
}

/** Um número com o seu rótulo. Ausência tem palavra, nunca traço solto. */
function Medida({
  rotulo,
  valor,
  ausente,
  destaque,
}: {
  rotulo: string;
  valor: string | null;
  ausente?: string;
  destaque?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.75rem] text-muted">{rotulo}</dt>
      <dd
        className={cn(
          'mt-0.5 break-words text-[0.875rem] tabular-nums',
          valor === null ? 'text-muted' : destaque ? 'font-medium text-ink' : 'text-ink-soft',
        )}
      >
        {valor ?? ausente ?? 'não informado'}
      </dd>
    </div>
  );
}
