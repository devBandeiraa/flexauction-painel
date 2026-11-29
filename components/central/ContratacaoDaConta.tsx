import { CalendarClock, Receipt } from 'lucide-react';
import { Etiqueta } from '@/components/ui/Etiqueta';
import type {
  Contratacao as ContratacaoDaConta,
  ItemDaContratacao,
  MinhaContratacao,
} from '@/lib/central/pagamentos';
import type { StatusAssinatura } from '@/lib/dominio/financeiro';
import type { TomEtiqueta } from '@/components/ui/Etiqueta';

export type ContratacaoDaContaProps = {
  dados: MinhaContratacao;
};

/**
 * A contratação da empresa, na Central (seção 5.5; tarefa 5.3).
 *
 * Componente de servidor: é leitura, sem formulário e sem estado. O pagamento
 * da fatura e o cartão chegam nas tarefas 5.5 e 5.7, e é ali que entra o
 * primeiro `'use client'` desta página.
 *
 * ---------------------------------------------------------------------------
 * A ordem da leitura
 * ---------------------------------------------------------------------------
 * Primeiro **o que se paga** (a mensalidade, em corpo grande), depois **quando**
 * (periodicidade, dia de vencimento, próxima competência), e só então **do que
 * ela é feita** (a composição da mensalidade e as cobranças únicas). É a ordem
 * das perguntas
 * de quem abre esta tela; começar pela tabela de itens obrigaria a somar de
 * cabeça para responder a primeira.
 *
 * O valor principal é o único número grande da tela. Dois números grandes
 * competindo é o que faz uma tela de dinheiro parecer painel de métricas — e o
 * total de cobrança única não é mensal, então destacá-lo ao lado da mensalidade
 * convidaria à soma errada.
 *
 * **Estado vazio honesto**: sem contratação, a tela diz que não há cobrança e
 * por que isso é normal, sem prometer data. É a regra de negócio aparecendo na
 * interface — cadastro não é contratação.
 */
const TOM_DO_STATUS: Record<StatusAssinatura, TomEtiqueta> = {
  PENDENTE: 'informacao',
  ATIVA: 'sucesso',
  EM_ATRASO: 'alerta',
  SUSPENSA: 'erro',
  CANCELADA: 'neutro',
  ENCERRADA: 'neutro',
};

export function ContratacaoDaConta({ dados }: ContratacaoDaContaProps) {
  const { contratacoes, totalMensal } = dados;
  const uma = contratacoes.length === 1 ? contratacoes[0] : null;

  return (
    <div className="space-y-6">
      <header className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="text-xl font-semibold tracking-[-0.011em] text-ink">
            Pagamentos e faturas
          </h1>
          {/* A etiqueta de estado só cabe no cabeçalho quando há uma cobrança:
              com duas, cada uma tem o seu estado, e um rótulo só no topo
              afirmaria o estado errado de pelo menos uma delas. */}
          {uma ? (
            <Etiqueta
              tom={TOM_DO_STATUS[uma.status]}
              descricao="Situação da sua cobrança recorrente"
            >
              {uma.statusRotulo}
            </Etiqueta>
          ) : null}
        </div>
        <p className="max-w-[62ch] text-sm leading-relaxed text-muted">
          {contratacoes.length === 0
            ? 'Aqui aparecem as condições da sua contratação e, quando houver, as suas faturas.'
            : 'Estas são as condições dos contratos que a sua empresa aceitou. Mudança de condição acontece por aditivo, com aceite novo.'}
        </p>
        {totalMensal ? (
          <p className="max-w-[62ch] text-sm leading-relaxed text-ink">
            A sua empresa tem {contratacoes.length} cobranças vigentes, somando{' '}
            <strong className="font-semibold tabular-nums">{totalMensal}</strong> por mês.
          </p>
        ) : null}
      </header>

      {contratacoes.length === 0 ? (
        <SemContratacao />
      ) : (
        contratacoes.map((contratacao) => (
          <Contratacao
            key={contratacao.assinaturaId}
            dados={contratacao}
            comCabecalhoProprio={contratacoes.length > 1}
          />
        ))
      )}
    </div>
  );
}

function SemContratacao() {
  return (
    <section className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <h2 className="text-[0.9375rem] font-semibold text-ink">Nenhuma cobrança por enquanto</h2>
      <p className="mt-1 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
        A sua empresa não tem cobrança recorrente ativa. Isso é esperado antes de um contrato
        aceito: o cadastro na plataforma não gera cobrança, e nenhuma mensalidade começa sem um
        contrato formalizado. Quando a cobrança começar, as condições e as faturas aparecem nesta
        página.
      </p>
      <p className="mt-2 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
        Se você espera encontrar uma cobrança aqui, fale com a equipe da Flex Auction pelo contato
        comercial que acompanha a sua conta.
      </p>
    </section>
  );
}

function Contratacao({
  dados,
  comCabecalhoProprio,
}: {
  dados: ContratacaoDaConta;
  /** Com mais de uma cobrança, cada bloco diz de que contrato ele é. */
  comCabecalhoProprio: boolean;
}) {
  return (
    <div className="space-y-4">
      {comCabecalhoProprio ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line pt-5">
          <h2 className="text-base font-semibold text-ink">
            Contrato{dados.numeroVersao === null ? '' : `, versão ${dados.numeroVersao}`}
          </h2>
          <Etiqueta tom={TOM_DO_STATUS[dados.status]} descricao="Situação desta cobrança">
            {dados.statusRotulo}
          </Etiqueta>
        </div>
      ) : null}
      <section className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-5">
        <h2 className="text-[0.8125rem] font-medium uppercase tracking-[0.04em] text-muted">
          Mensalidade
        </h2>
        {/* `tabular-nums` para o valor não dançar entre estados, e
            `break-words` porque valor em contrato grande passa de 15
            caracteres em 320 px. */}
        <p className="mt-1 break-words text-[1.75rem] font-semibold leading-tight tracking-[-0.02em] text-ink tabular-nums">
          {dados.mensalidade}
        </p>
        <p className="mt-1.5 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
          {dados.valorDoCiclo
            ? `Cobrança ${(dados.periodicidadeRotulo ?? '').toLowerCase()}: ${dados.valorDoCiclo} por ciclo, equivalentes a ${dados.mensalidade} por mês.`
            : 'Valor cobrado a cada mês, conforme o contrato aceito.'}
        </p>
        {dados.aindaNaoCobra ? (
          <p className="mt-3 rounded-md border border-info/25 bg-info-bg px-3 py-2 text-[0.8125rem] leading-relaxed text-info">
            A cobrança ainda não começou. Estas são as condições registradas; nenhuma fatura foi
            emitida até agora.
          </p>
        ) : null}
      </section>

      <section className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="flex items-start gap-2.5 border-b border-line px-4 py-3">
          <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
          <h2 className="text-[0.9375rem] font-semibold text-ink">Quando é cobrado</h2>
        </div>
        <dl className="divide-y divide-line">
          <Linha rotulo="Periodicidade" valor={dados.periodicidadeRotulo} />
          <Linha
            rotulo="Dia de vencimento"
            valor={dados.diaVencimento === null ? null : `Dia ${dados.diaVencimento}`}
          />
          <Linha rotulo="Início da vigência" valor={dados.inicioEm} />
          <Linha
            rotulo="Fim programado"
            valor={dados.fimEm}
            ausente="Sem data de término: a vigência segue conforme o contrato."
          />
          <Linha
            rotulo="Próxima competência a faturar"
            valor={dados.proximaCompetencia}
            ausente="Nenhuma competência em aberto."
          />
        </dl>
      </section>

      {dados.itensDaMensalidade.length > 0 ? (
        <Itens
          titulo="O que compõe a mensalidade"
          explicacao={`A soma destes itens é a mensalidade de ${dados.mensalidade}; eles não se somam a ela.`}
          itens={dados.itensDaMensalidade}
        />
      ) : null}

      {dados.itensUnicos.length > 0 ? (
        <Itens
          titulo="Cobranças únicas"
          explicacao={`Cobradas uma só vez, fora da mensalidade${
            dados.totalUnico ? `, somando ${dados.totalUnico}` : ''
          }.`}
          itens={dados.itensUnicos}
        />
      ) : null}

      <p className="flex items-start gap-2 text-xs leading-relaxed text-muted">
        <Receipt className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="max-w-[62ch]">
          As condições acima vêm da versão
          {dados.numeroVersao === null ? '' : ` ${dados.numeroVersao}`} do contrato que a sua
          empresa aceitou. O instrumento completo, com todos os valores, está em{' '}
          <a
            href="/central/contratos"
            className="font-medium text-coral-text underline decoration-line-strong underline-offset-2 hover:decoration-current"
          >
            Contratos
          </a>
          .
        </span>
      </p>
    </div>
  );
}

function Linha({
  rotulo,
  valor,
  ausente = '—',
}: {
  rotulo: string;
  valor: string | null;
  ausente?: string;
}) {
  return (
    <div className="gap-1 px-4 py-3 sm:flex sm:items-baseline sm:justify-between sm:gap-6">
      <dt className="text-[0.8125rem] text-muted">{rotulo}</dt>
      <dd
        className={
          valor
            ? 'mt-0.5 min-w-0 break-words text-sm font-medium text-ink sm:mt-0 sm:text-right'
            : 'mt-0.5 min-w-0 max-w-[42ch] break-words text-[0.8125rem] leading-relaxed text-muted sm:mt-0 sm:text-right'
        }
      >
        {valor ?? ausente}
      </dd>
    </div>
  );
}

function Itens({
  titulo,
  explicacao,
  itens,
}: {
  titulo: string;
  explicacao: string;
  itens: ItemDaContratacao[];
}) {
  return (
    <section className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="border-b border-line px-4 py-3">
        <h2 className="text-[0.9375rem] font-semibold text-ink">{titulo}</h2>
        <p className="mt-0.5 max-w-[62ch] text-xs leading-relaxed text-muted">{explicacao}</p>
      </div>
      {/* Lista e não tabela: são três a cinco linhas de duas informações, e
          tabela de duas colunas em 320 px é rolagem horizontal sem ganho. */}
      <ul className="divide-y divide-line">
        {itens.map((item, indice) => (
          <li
            key={`${item.descricao}-${indice}`}
            className="flex items-start justify-between gap-3 px-4 py-3.5"
          >
            <span className="min-w-0 flex-1">
              <span className="block break-words text-sm font-medium text-ink">
                {item.descricao}
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                {item.categoria}
                {item.quantidade > 1 ? ` · ${item.quantidade} unidades` : ''}
                {item.abate ? ' · abate da mensalidade' : ''}
              </span>
              {item.detalhe ? (
                <span className="mt-1 block max-w-[62ch] break-words text-xs leading-relaxed text-muted">
                  {item.detalhe}
                </span>
              ) : null}
            </span>
            <span className="shrink-0 text-sm font-medium text-ink tabular-nums">
              {item.abate ? `− ${item.valor}` : item.valor}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
