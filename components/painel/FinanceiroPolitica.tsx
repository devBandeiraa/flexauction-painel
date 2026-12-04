import * as React from 'react';
import { CalendarClock } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { dataHoraBR } from '@/lib/dominio/formato';
import {
  ALVO_PADRAO_FLEX,
  ROTULO_ACAO_INADIMPLENCIA,
  ROTULO_ORIGEM_POLITICA,
  ROTULO_REATIVACAO,
  faixasDaPolitica,
  politicaEstaDefinida,
  type AcaoInadimplencia,
} from '@/lib/dominio/financeiro-interno';
import {
  ACAO_POLITICA,
  type ItemDoHistorico,
  type PoliticaVigente,
} from '@/lib/financeiro/interno/politica-inadimplencia';
import { cn } from '@/lib/utils';
import {
  CARTAO,
  CONTROLE,
  NOTA,
  ROTULO,
  SECAO,
  SECAO_CABECALHO,
  SECAO_TITULO,
  TEXTO_APOIO,
  TIPO,
  TRILHA_DETALHE,
  TRILHA_ITEM,
  TRILHA_PONTO,
} from './estilo';

export type OpcaoDeAlvo = { id: string; rotulo: string };

/**
 * Seletor do alvo: o padrão da Flex ou uma empresa da carteira.
 *
 * `method="get"` como os outros recortes do financeiro: o alvo vive na URL, o
 * que faz a tela ser compartilhável e funcionar sem JavaScript.
 */
function SeletorDeAlvo({
  alvo,
  clientes,
  caminho,
}: {
  alvo: string;
  clientes: readonly OpcaoDeAlvo[];
  caminho: string;
}) {
  return (
    <form method="get" action={caminho} className={cn(CARTAO, 'px-5 py-4 sm:px-6')}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
        <div className="space-y-1.5">
          <label htmlFor="pol-alvo" className={ROTULO}>
            Política de
          </label>
          <select
            id="pol-alvo"
            name="cliente"
            defaultValue={alvo}
            className={cn(CONTROLE, 'px-2.5')}
          >
            <option value={ALVO_PADRAO_FLEX}>Padrão da Flex (vale para quem não tem a sua)</option>
            {clientes.map((cliente) => (
              <option key={cliente.id} value={cliente.id}>
                {cliente.rotulo}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-end">
          <button
            type="submit"
            className={cn(classesBotao({ variante: 'neutro', tamanho: 'md' }), 'w-full sm:w-auto')}
          >
            Abrir
          </button>
        </div>
      </div>
    </form>
  );
}

const TOM_ACAO: Record<AcaoInadimplencia, TomEtiqueta> = {
  NENHUMA: 'neutro',
  AVISAR: 'informacao',
  SUSPENDER: 'alerta',
  CANCELAR: 'erro',
};

/** Rótulo de cada número da política: overline, como o rótulo de KPI. */
const NUMERO_ROTULO = TIPO.overline;
/** O número em si: 20/28 bold, um degrau abaixo do valor de KPI. */
const NUMERO_VALOR = 'mt-1 text-[20px] font-bold leading-7 tabular-nums text-fx-text-1';

/**
 * A política que está valendo para o alvo escolhido, com a régua em dias.
 *
 * O estado honesto é o centro desta tela: sem política definida ela não desenha
 * régua nem número nenhum, e diz com todas as palavras que **nada é suspenso**.
 * Inventar uma régua a partir de campo nulo seria afirmar na tela uma regra que
 * o sistema não tem.
 */
function Vigente({
  vigente,
  nomeDoAlvo,
  ePadrao,
}: {
  vigente: PoliticaVigente;
  nomeDoAlvo: string;
  ePadrao: boolean;
}) {
  const politica = vigente.politica;

  if (!politicaEstaDefinida(politica)) {
    return (
      <section aria-labelledby="vigente-titulo" className={cn(CARTAO, SECAO, 'p-5 sm:p-6')}>
        <div className={SECAO_CABECALHO}>
          <h2 id="vigente-titulo" className={SECAO_TITULO}>
            Política vigente
          </h2>
        </div>
        <Aviso tom="alerta" titulo="Política não definida — nenhuma suspensão acontece">
          {ePadrao
            ? 'Não há padrão da Flex gravado. Enquanto não houver, empresa nenhuma é suspensa nem cancelada por atraso, mesmo com fatura vencida há meses.'
            : `${nomeDoAlvo} não tem política própria e não há padrão da Flex gravado. Nenhuma fatura vencida desta empresa leva a suspensão ou cancelamento.`}{' '}
          A tolerância, o prazo de cancelamento e a forma de reativação são decisão da Flex, não da
          plataforma: preencha os três campos abaixo para a régua passar a existir.
        </Aviso>
      </section>
    );
  }

  const faixas = faixasDaPolitica(politica);

  return (
    <section aria-labelledby="vigente-titulo" className={cn(CARTAO, SECAO, 'p-5 sm:p-6')}>
      <div className={SECAO_CABECALHO}>
        <h2 id="vigente-titulo" className={SECAO_TITULO}>
          Política vigente
        </h2>
        <Etiqueta tom={vigente.origem === 'ORGANIZACAO' ? 'informacao' : 'neutro'}>
          {ROTULO_ORIGEM_POLITICA[vigente.origem]}
        </Etiqueta>
      </div>

      {/* Herdou o padrão: a tela diz de quem é a régua que está valendo, porque
          alterar a própria empresa e alterar o padrão são ações diferentes. */}
      {vigente.origem === 'PADRAO_FLEX' && !ePadrao ? (
        <Aviso tom="informacao" titulo="Esta empresa segue o padrão da Flex">
          {nomeDoAlvo} não tem política própria. Gravar os campos abaixo cria uma só para ela, sem
          mexer no padrão das outras.
        </Aviso>
      ) : null}

      <dl className="grid grid-cols-1 divide-y divide-fx-border overflow-hidden rounded-fx-md border border-fx-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-3.5">
          <dt className={NUMERO_ROTULO}>Tolerância</dt>
          <dd className={NUMERO_VALOR}>
            {politica.diasTolerancia} {politica.diasTolerancia === 1 ? 'dia' : 'dias'}
          </dd>
        </div>
        <div className="px-4 py-3.5">
          <dt className={NUMERO_ROTULO}>Cancelamento a partir de</dt>
          <dd className={NUMERO_VALOR}>
            {politica.diasAteCancelamento}{' '}
            {politica.diasAteCancelamento === 1 ? 'dia' : 'dias'}
          </dd>
        </div>
        <div className="px-4 py-3.5">
          <dt className={NUMERO_ROTULO}>Reativação</dt>
          <dd className="mt-1 text-[14px] font-semibold leading-5 text-fx-text-1">
            {ROTULO_REATIVACAO[politica.reativacao]}
          </dd>
        </div>
      </dl>

      <div className="overflow-hidden rounded-fx-md border border-fx-border">
        <div className="flex items-center gap-2 border-b border-fx-border bg-fx-bg px-4 py-2.5">
          <CalendarClock className="h-4 w-4 text-fx-text-2" aria-hidden="true" />
          <h3 className="text-[13px] font-semibold leading-[18px] text-fx-text-1">
            O que vale em cada dia de atraso
          </h3>
        </div>
        <ol className="divide-y divide-fx-border">
          {faixas.map((faixa) => (
            <li key={faixa.acao} className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:gap-4">
              {/* Coluna empilhada, e não em linha: com a etiqueta e os dias
                  lado a lado, "Suspender o acesso" cabia e "Avisar a empresa"
                  quebrava, e as três faixas ficavam desalinhadas entre si. */}
              <div className="flex shrink-0 flex-col items-start gap-1 sm:w-48">
                <Etiqueta tom={TOM_ACAO[faixa.acao]}>
                  {ROTULO_ACAO_INADIMPLENCIA[faixa.acao]}
                </Etiqueta>
                <span className="text-[12px] font-medium leading-4 tabular-nums text-fx-text-1">
                  {faixa.dias}
                </span>
              </div>
              <p className={TEXTO_APOIO}>{faixa.frase}</p>
            </li>
          ))}
        </ol>
      </div>

      <p className={NOTA}>
        Definida por {politica.definidaPorNome ?? 'usuário removido'} em{' '}
        <span className="tabular-nums">{dataHoraBR(politica.definidaEm)}</span>. Os dias contam
        corridos, do vencimento da fatura.
      </p>
    </section>
  );
}

const FRASE_DA_ACAO: Record<string, string> = {
  [ACAO_POLITICA.definida]: 'definiu a política',
  [ACAO_POLITICA.alterada]: 'alterou a política',
  [ACAO_POLITICA.limpada]: 'desligou a política',
};

function valorNaTrilha(valor: string | null): string {
  if (valor === null || valor === '' || valor === 'null') return 'vazio';
  return valor;
}

/**
 * Quem mudou o quê, quando, de que valor para que valor.
 *
 * Só as linhas **de campo** entram na lista: o evento de resumo da mesma
 * gravação existe na trilha e seria uma linha sem conteúdo aqui, repetindo o
 * cabeçalho de quem mudou. Ele volta a importar na auditoria da seção 6.10.
 *
 * No desenho da trilha do canvas (ponto, o que mudou, quando e quem), como o
 * histórico de estado na ficha do cliente. Continua `ul`: a régua acima é a
 * única `ol` da tela.
 */
function Historico({ itens }: { itens: readonly ItemDoHistorico[] }) {
  const porCampo = itens.filter((item) => item.campo !== null);

  return (
    <section aria-labelledby="historico-titulo" className={cn(CARTAO, SECAO, 'p-5 sm:p-6')}>
      <div className={SECAO_CABECALHO}>
        <h2 id="historico-titulo" className={SECAO_TITULO}>
          Histórico de alterações
        </h2>
      </div>

      {porCampo.length === 0 ? (
        <p
          className={cn(
            'rounded-fx-md border border-dashed border-fx-border-strong bg-fx-bg px-4 py-6 text-center',
            TEXTO_APOIO,
          )}
        >
          Esta política nunca foi alterada por aqui.
        </p>
      ) : (
        <ul className="-mb-3">
          {porCampo.map((item) => (
            <li key={item.id} className={TRILHA_ITEM}>
              <span className={TRILHA_PONTO} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <p className="text-[13px] leading-[18px] text-fx-text-1">
                    <span className="font-semibold">{item.rotuloDoCampo}</span>:{' '}
                    <span className="tabular-nums">{valorNaTrilha(item.de)}</span> →{' '}
                    <span className="font-semibold tabular-nums">{valorNaTrilha(item.para)}</span>
                  </p>
                  <span className={cn('tabular-nums', TIPO.legenda)}>
                    {dataHoraBR(item.quando)}
                  </span>
                </div>
                <p className={cn('mt-0.5', TRILHA_DETALHE)}>
                  {item.autor ?? 'Autor removido'} {FRASE_DA_ACAO[item.acao] ?? 'mudou a política'}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Política de suspensão por inadimplência (tarefa 5.14, seções 5.5, 6.5 e 15).
 *
 * A tela tem uma ordem e ela é a da pergunta que a equipe faz: de quem é a
 * política, o que ela diz hoje, o que vale em cada dia de atraso, e quem a
 * mudou. O formulário entra entre a régua e o histórico, e vem da página — só
 * quem tem `financeiro.editar` o recebe.
 */
export function Politica({
  vigente,
  historico,
  clientes,
  alvo,
  nomeDoAlvo,
  caminho,
  formulario,
}: {
  vigente: PoliticaVigente;
  historico: readonly ItemDoHistorico[];
  clientes: readonly OpcaoDeAlvo[];
  alvo: string;
  nomeDoAlvo: string;
  caminho: string;
  /** O formulário, ou `null` para quem só lê. */
  formulario?: React.ReactNode;
}) {
  const ePadrao = alvo === ALVO_PADRAO_FLEX;

  return (
    <div className="flex flex-col gap-5">
      <SeletorDeAlvo alvo={alvo} clientes={clientes} caminho={caminho} />
      <Vigente vigente={vigente} nomeDoAlvo={nomeDoAlvo} ePadrao={ePadrao} />
      {formulario ?? (
        <p className={NOTA}>
          Alterar a política exige a permissão de editar o financeiro. O seu perfil só lê.
        </p>
      )}
      <Historico itens={historico} />
    </div>
  );
}
