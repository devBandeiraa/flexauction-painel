'use client';

import * as React from 'react';
import Link from 'next/link';
import { useFormState, useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Plus, Trash2 } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao, classesBotao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Selecao } from '@/components/ui/Selecao';
import { formatarReais, reaisParaCentavos } from '@/lib/dominio/dinheiro';
import { ROTULO_TIPO_RECEITA, TIPOS_RECEITA } from '@/lib/dominio/financeiro';
import {
  CAMPO_AVULSA,
  ESTADO_AVULSA_INICIAL,
  ITENS_MAXIMOS_AVULSA,
  LIMITE_DESCRICAO_ITEM_AVULSA,
  campoDoItem,
  type EstadoAvulsa,
} from '@/lib/financeiro/interno/contas-tipos';
import { cn } from '@/lib/utils';
import {
  CAIXA,
  CARTAO,
  CARTAO_META,
  NOTA,
  SECAO_CABECALHO,
  SECAO_TITULO,
  TIPO,
} from './estilo';

/**
 * Link dentro de um `Aviso`: na cor do aviso e sublinhado. O `after` leva o
 * alvo a 36 px sem mudar a altura da linha do texto.
 */
const LINK_NO_AVISO =
  'relative font-medium underline underline-offset-2 after:absolute after:inset-x-0 after:-inset-y-[11px]';

export type AcaoAvulsa = (anterior: EstadoAvulsa, dados: FormData) => Promise<EstadoAvulsa>;

export type ClienteFaturavel = { id: string; rotulo: string; cnpjFormatado: string | null };

type LinhaItem = {
  /** Chave estável: remover a linha do meio não pode renomear as de baixo. */
  chave: number;
  descricao: string;
  tipo: string;
  quantidade: string;
  valor: string;
};

function linhaVazia(chave: number): LinhaItem {
  return { chave, descricao: '', tipo: '', quantidade: '1', valor: '' };
}

/**
 * Cobrança avulsa pela Flex (tarefa 5.10, seção 6.5).
 *
 * ---------------------------------------------------------------------------
 * Página, e não modal
 * ---------------------------------------------------------------------------
 * Emitir uma cobrança é montar itens, conferir o total e escolher competência
 * e vencimento — trabalho de ida e volta entre as linhas e a soma. Um modal
 * esconderia a lista de contas a receber que é justamente o contexto da
 * decisão, e não há nada aqui que precise de foco protegido.
 *
 * ---------------------------------------------------------------------------
 * O total é calculado na tela, mas quem manda é o servidor
 * ---------------------------------------------------------------------------
 * A soma aparece enquanto a pessoa digita porque conferir o valor antes de
 * emitir é metade do trabalho. Ela é calculada pelo **mesmo** conversor do
 * servidor (`reaisParaCentavos`) e em centavos inteiros, nunca em ponto
 * flutuante — e o total que a fatura grava é o que o servidor recalcular, não
 * o que a tela mostrou: valor vindo do navegador não decide dinheiro.
 *
 * ---------------------------------------------------------------------------
 * Fatura emitida não se edita
 * ---------------------------------------------------------------------------
 * O esquema congela itens e total depois da abertura, e a tela diz isso antes
 * de emitir, não depois. Corrigir é cancelar e emitir outra.
 */
export function CobrancaAvulsa({
  clientes,
  acao,
  tokenCsrf,
  competenciaSugerida,
  vencimentoSugerido,
  caminhoDeVolta,
}: {
  clientes: readonly ClienteFaturavel[];
  acao: AcaoAvulsa;
  tokenCsrf: string;
  competenciaSugerida: string;
  vencimentoSugerido: string;
  caminhoDeVolta: string;
}) {
  const router = useRouter();
  // `useFormState`, e não `useActionState`: o projeto está em React 18, onde o
  // segundo nome ainda não existe — e importá-lo derrubava a tela inteira para
  // o limite de erro do Next (achado na verificação de navegador desta tarefa).
  const [estado, enviar] = useFormState(acao, ESTADO_AVULSA_INICIAL);
  const [itens, setItens] = React.useState<LinhaItem[]>([linhaVazia(0)]);
  const proximaChave = React.useRef(1);
  const resumo = React.useRef<HTMLDivElement>(null);

  // Emitida: a lista de contas a receber precisa recarregar para a fatura nova
  // aparecer, e o foco vai para a confirmação — quem usa teclado precisa ouvir
  // o número da fatura, não procurá-lo.
  React.useEffect(() => {
    if (!estado.criada) return;
    setItens([linhaVazia(proximaChave.current++)]);
    router.refresh();
    resumo.current?.focus();
  }, [estado.criada, router]);

  const totalCentavos = itens.reduce((soma, item) => {
    const centavos = reaisParaCentavos(item.valor);
    if (typeof centavos !== 'number') return soma;
    const quantidade = Number(item.quantidade.trim());
    if (!Number.isInteger(quantidade) || quantidade < 1) return soma;
    return soma + quantidade * centavos;
  }, 0);

  const atualizar = (chave: number, campo: keyof Omit<LinhaItem, 'chave'>, valor: string) => {
    setItens((atuais) =>
      atuais.map((item) => (item.chave === chave ? { ...item, [campo]: valor } : item)),
    );
  };

  const opcoesTipo = TIPOS_RECEITA.map((tipo) => ({
    valor: tipo,
    rotulo: ROTULO_TIPO_RECEITA[tipo],
  }));

  if (clientes.length === 0) {
    return (
      <Aviso tom="informacao" titulo="Nenhum cliente pode receber cobrança ainda">
        A cobrança avulsa só vai para empresa já promovida a cliente: cadastro enviado não é
        contratação. Promova a empresa na carteira e volte aqui.{' '}
        <Link href="/admin/clientes" className={LINK_NO_AVISO}>
          Ver a carteira
        </Link>
      </Aviso>
    );
  }

  return (
    <form action={enviar} className="flex flex-col gap-5">
      <input type="hidden" name="_csrf" value={tokenCsrf} />
      <input type="hidden" name={CAMPO_AVULSA.itens} value={itens.length} />

      {estado.criada ? (
        <div ref={resumo} tabIndex={-1} className="focus:outline-none">
          <Aviso tom="sucesso" titulo={`Fatura ${estado.criada.numero} emitida`}>
            {formatarReais(estado.criada.totalCentavos)} em aberto, já visível nas contas a receber
            e na Central do cliente. Itens e total de fatura emitida não mudam: para corrigir,
            cancele e emita outra.{' '}
            <Link href={caminhoDeVolta} className={LINK_NO_AVISO}>
              Voltar às contas a receber
            </Link>
          </Aviso>
        </div>
      ) : null}

      {estado.erro ? (
        <Aviso tom="erro" titulo="A cobrança não foi emitida" urgente>
          {estado.erro}
        </Aviso>
      ) : null}

      <section className={cn(CARTAO, 'p-5 sm:p-6')}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Selecao
              id="avulsa-cliente"
              rotulo="Cliente"
              name={CAMPO_AVULSA.organizacao}
              vazio="Escolha o cliente"
              opcoes={clientes.map((c) => ({
                valor: c.id,
                rotulo: c.cnpjFormatado ? `${c.rotulo} · ${c.cnpjFormatado}` : c.rotulo,
              }))}
              defaultValue=""
              erro={estado.campos?.organizacao}
              required
            />
          </div>

          <Campo
            id="avulsa-competencia"
            rotulo="Competência"
            name={CAMPO_AVULSA.competencia}
            type="month"
            defaultValue={competenciaSugerida}
            ajuda="O mês a que a receita pertence, independente do dia do vencimento."
            erro={estado.campos?.competencia}
            required
          />

          <Campo
            id="avulsa-vencimento"
            rotulo="Vencimento"
            name={CAMPO_AVULSA.vencimento}
            type="date"
            defaultValue={vencimentoSugerido}
            ajuda="Não pode ser anterior a hoje: fatura que nasce vencida já chega em atraso ao cliente."
            erro={estado.campos?.vencimento}
            required
          />
        </div>
      </section>

      <section className={cn(CARTAO, 'flex flex-col gap-4 p-5 sm:p-6')}>
        {/* Barra de seção do canvas; a contagem fica à direita da mesma linha. */}
        <div className={SECAO_CABECALHO}>
          <h2 className={SECAO_TITULO}>O que está sendo cobrado</h2>
          <p className={cn(CARTAO_META, 'ml-auto')}>
            {itens.length} de {ITENS_MAXIMOS_AVULSA} itens
          </p>
        </div>

        {estado.campos?.itens ? (
          <p className="text-[13px] font-medium leading-[18px] text-fx-danger-strong">
            {estado.campos.itens}
          </p>
        ) : null}

        <ul className="space-y-3">
          {itens.map((item, indice) => (
            <li key={item.chave} className={cn(CAIXA, 'space-y-3 p-4')}>
              <div className="flex min-h-8 items-center justify-between gap-3">
                <h3 className={TIPO.overline}>Item {indice + 1}</h3>
                {/* Remover só existe quando há de onde remover: com um item só,
                    o botão não levaria a lugar nenhum. */}
                {itens.length > 1 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setItens((atuais) => atuais.filter((linha) => linha.chave !== item.chave))
                    }
                    // Botão fantasma pequeno (32 px, alvo de 36 pelo `after`
                    // do tamanho `sm`); o perigo aparece só no hover.
                    className={cn(
                      classesBotao({ variante: 'fantasma', tamanho: 'sm' }),
                      // `painel:` para vencer o hover da variante, que tem
                      // o seletor do Painel na frente.
                      '-mr-2 gap-1.5 painel:hover:text-fx-danger-strong',
                    )}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Remover o item {indice + 1}
                  </button>
                ) : null}
              </div>

              <Campo
                id={`avulsa-descricao-${item.chave}`}
                rotulo="Descrição"
                name={campoDoItem('descricao', indice)}
                value={item.descricao}
                onChange={(e) => atualizar(item.chave, 'descricao', e.target.value)}
                maxLength={LIMITE_DESCRICAO_ITEM_AVULSA}
                placeholder="Treinamento extra da equipe de pregão"
                erro={estado.campos?.[`item_descricao_${indice}`]}
              />

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_6rem_minmax(0,10rem)]">
                <Selecao
                  id={`avulsa-tipo-${item.chave}`}
                  rotulo="Tipo de receita"
                  name={campoDoItem('tipo', indice)}
                  vazio="Escolha o tipo"
                  opcoes={opcoesTipo}
                  value={item.tipo}
                  onChange={(e) => atualizar(item.chave, 'tipo', e.target.value)}
                  erro={estado.campos?.[`item_tipo_${indice}`]}
                />

                <Campo
                  id={`avulsa-quantidade-${item.chave}`}
                  rotulo="Qtd."
                  name={campoDoItem('quantidade', indice)}
                  inputMode="numeric"
                  value={item.quantidade}
                  onChange={(e) => atualizar(item.chave, 'quantidade', e.target.value)}
                  maxLength={4}
                  className="tabular-nums"
                  erro={estado.campos?.[`item_quantidade_${indice}`]}
                />

                <Campo
                  id={`avulsa-valor-${item.chave}`}
                  rotulo="Valor unitário"
                  name={campoDoItem('valor', indice)}
                  inputMode="decimal"
                  value={item.valor}
                  onChange={(e) => atualizar(item.chave, 'valor', e.target.value)}
                  placeholder="1.250,00"
                  className="tabular-nums"
                  erro={estado.campos?.[`item_valor_${indice}`]}
                />
              </div>
            </li>
          ))}
        </ul>

        {itens.length < ITENS_MAXIMOS_AVULSA ? (
          <Botao
            type="button"
            variante="neutro"
            onClick={() => setItens((atuais) => [...atuais, linhaVazia(proximaChave.current++)])}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Acrescentar item
          </Botao>
        ) : (
          <p className={NOTA}>Limite de {ITENS_MAXIMOS_AVULSA} itens por cobrança alcançado.</p>
        )}
      </section>

      {/* O total no desenho do KPI (overline, 26/700, legenda), sem a barra de
          cima: é a conferência do formulário, não um indicador da carteira. */}
      <div
        className={cn(
          CARTAO,
          'flex flex-wrap items-center justify-between gap-x-6 gap-y-4 px-5 py-4 sm:px-6',
        )}
      >
        <div className="min-w-0">
          <p className={TIPO.overline}>Total a cobrar</p>
          <p className={cn('mt-1 tabular-nums text-fx-text-1', TIPO.kpi)} aria-live="polite">
            {formatarReais(totalCentavos)}
          </p>
          <p className={cn('mt-1', TIPO.legenda)}>
            Conferido de novo no servidor ao emitir. Itens e total de fatura emitida não mudam.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={caminhoDeVolta}
            className={classesBotao({ variante: 'fantasma', tamanho: 'md' })}
          >
            Cancelar
          </Link>
          <BotaoEmitir />
        </div>
      </div>
    </form>
  );
}

/**
 * Separado porque `useFormStatus` só lê o envio do formulário que está **acima**
 * dele na árvore: no mesmo componente do `<form>`, o estado nunca chegaria.
 */
function BotaoEmitir() {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      carregando={pending}
      rotuloCarregando="Emitindo a cobrança"
    >
      Emitir cobrança
    </Botao>
  );
}
