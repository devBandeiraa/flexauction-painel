'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Caixa } from '@/components/ui/Caixa';
import { Campo } from '@/components/ui/Campo';
import { Radio } from '@/components/ui/Radio';
import { centavosParaReais, reaisParaCentavos } from '@/lib/dominio/dinheiro';
import {
  CAMPO_RESPONSABILIDADE,
  ESTADO_RESPONSABILIDADE_INICIAL,
  EXPLICACAO_RESPONSABILIDADE,
  EXPLICACAO_UPGRADE,
  ROTULO_RESPONSABILIDADE_FORM,
  campoDeCusto,
  type EstadoResponsabilidade,
  type ItemContratado,
  type ResponsabilidadeFinanceira,
} from '@/lib/infraestrutura/responsabilidade-tipos';
import { cn } from '@/lib/utils';
import { CARTAO, NOTA, SECAO_APOIO, SECAO_TITULO, TEXTO, TEXTO_APOIO } from './estilo';

/**
 * Cabeçalho de seção do canvas (`.sec-h`) com o apoio embaixo do título: a
 * barra de seção ocupa as duas linhas da primeira coluna, e título e apoio
 * ficam alinhados na segunda. `SECAO_CABECALHO` é de uma linha só; aqui o
 * apoio já mora dentro do bloco do cabeçalho.
 */
const CABECALHO_COM_APOIO =
  'grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-1 before:row-span-2 before:mt-0.5 before:h-[18px] before:w-1 before:rounded-fx-pill before:bg-fx-gradient-v';

export type AcaoResponsabilidade = (
  anterior: EstadoResponsabilidade,
  dados: FormData,
) => Promise<EstadoResponsabilidade>;

function Enviar() {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" carregando={pending} rotuloCarregando="Gravando o modelo">
      Gravar
    </Botao>
  );
}

/** Soma do que está digitado agora, para a pessoa ver o total antes de gravar. */
function totalDigitado(valores: Record<string, string>): { total: number; invalido: boolean } {
  let total = 0;
  let invalido = false;
  for (const bruto of Object.values(valores)) {
    const valor = reaisParaCentavos(bruto);
    if (valor === 'invalido') invalido = true;
    else if (valor !== null) total += valor;
  }
  return { total, invalido };
}

/**
 * Quem paga a infraestrutura, e por quanto (tarefa 6.2, seções 5.6 e 6.7).
 *
 * ---------------------------------------------------------------------------
 * Os dois modelos são lidos inteiros antes da escolha
 * ---------------------------------------------------------------------------
 * São rádios, e não um `select`: a diferença entre eles não está no nome, está
 * na consequência — num deles a Central não mostra valor nenhum da Flex, no
 * outro ela discrimina item por item. Um seletor fechado esconderia justamente
 * isso. Cada opção carrega a frase que o cliente vai ler na Central, porque é
 * ela que a pessoa está escolhendo aqui.
 *
 * ---------------------------------------------------------------------------
 * Os campos de valor só existem no modelo em que o valor existe
 * ---------------------------------------------------------------------------
 * Escolhido "cliente paga o provedor", os campos de valor saem do formulário —
 * não ficam desabilitados. Campo desabilitado com número dentro convida a
 * alguém a ligar o outro modelo só para ver o número, e o servidor apagaria o
 * valor de qualquer forma. A tela diz o que vai acontecer com os valores já
 * gravados, e a confirmação de apagar aparece só quando há valor para apagar.
 *
 * O campo é `type="text"` com `inputMode="decimal"` (D-158): `type="number"`
 * limpa em silêncio o que o navegador não entende, e o valor desapareceria sem
 * a pessoa saber por quê.
 */
export function InfraResponsabilidadeFormulario({
  empresa,
  modelo,
  itens,
  acao,
  tokenCsrf,
}: {
  empresa: string;
  modelo: ResponsabilidadeFinanceira;
  itens: readonly ItemContratado[];
  acao: AcaoResponsabilidade;
  tokenCsrf: string;
}) {
  // `useFormState`, e não `useActionState`: o projeto está em React 18, onde o
  // segundo nome ainda não existe (achado da tarefa 5.10).
  const [estado, enviar] = useFormState(acao, ESTADO_RESPONSABILIDADE_INICIAL);
  const router = useRouter();
  const confirmacao = React.useRef<HTMLDivElement>(null);

  const [escolhido, setEscolhido] = React.useState<ResponsabilidadeFinanceira>(modelo);
  const [valores, setValores] = React.useState<Record<string, string>>(() =>
    Object.fromEntries(
      itens.map((item) => [
        item.id,
        item.custoMensalCentavos === null ? '' : centavosParaReais(item.custoMensalCentavos),
      ]),
    ),
  );

  // Gravado: a apresentação, os itens e o total recarregam, e o foco vai para a
  // confirmação — quem usa teclado precisa ouvir o que foi gravado.
  React.useEffect(() => {
    if (!estado.gravado) return;
    router.refresh();
    confirmacao.current?.focus();
  }, [estado.gravado, router]);

  const campos = estado.campos ?? {};
  const valoresGravados = itens.filter((item) => item.custoMensalCentavos !== null).length;
  const vaiApagar = escolhido === 'CLIENTE_DIRETO' && valoresGravados > 0;
  const { total, invalido } = totalDigitado(valores);

  return (
    <section
      aria-labelledby="resp-form-titulo"
      className={cn(CARTAO, 'flex flex-col gap-4 p-5 sm:p-6')}
    >
      <div className={CABECALHO_COM_APOIO}>
        <h2 id="resp-form-titulo" className={SECAO_TITULO}>
          Alterar quem paga a infraestrutura
        </h2>
        <p className={cn('max-w-prose', SECAO_APOIO)}>
          A escolha muda o que o cliente vê na Central. Toda alteração fica na trilha de auditoria
          com autor, data, valor anterior e valor novo.
        </p>
      </div>

      {estado.erro ? (
        <Aviso tom="erro" titulo="A gravação não passou">
          {estado.erro}
        </Aviso>
      ) : null}

      {estado.gravado ? (
        <div ref={confirmacao} tabIndex={-1} className="focus-visible:outline-none">
          <Aviso tom="sucesso" titulo="Gravado">
            {ROTULO_RESPONSABILIDADE_FORM[estado.gravado.modelo]}
            {estado.gravado.valoresApagados > 0
              ? ` · ${estado.gravado.valoresApagados} ${
                  estado.gravado.valoresApagados === 1 ? 'valor' : 'valores'
                } da Flex ${estado.gravado.valoresApagados === 1 ? 'foi apagado' : 'foram apagados'}`
              : ''}
          </Aviso>
        </div>
      ) : null}

      <form action={enviar} className="space-y-5">
        <input type="hidden" name={CAMPO_RESPONSABILIDADE.csrf} value={tokenCsrf} />
        <input type="hidden" name={CAMPO_RESPONSABILIDADE.empresa} value={empresa} />

        <fieldset className="space-y-2.5">
          <legend className="mb-2.5 text-[13px] font-semibold leading-[18px] text-fx-text-1">
            Quem contrata e paga o provedor
          </legend>

          {/* Opção marcada em magenta, como a escolha em pílula do Painel: a
              borda e o fundo suave dizem qual modelo vale, além do rádio. */}
          {(['CLIENTE_DIRETO', 'FATURADO_FLEX'] as const).map((opcao) => (
            <div
              key={opcao}
              className="rounded-fx-md border border-fx-border bg-fx-bg px-3.5 py-3 transition-colors duration-150 has-[:checked]:border-fx-brand-magenta has-[:checked]:bg-fx-brand-magenta-soft"
            >
              <Radio
                id={`resp-${opcao}`}
                name={CAMPO_RESPONSABILIDADE.modelo}
                value={opcao}
                checked={escolhido === opcao}
                onChange={() => setEscolhido(opcao)}
              >
                <span className="block font-semibold text-fx-text-1">
                  {ROTULO_RESPONSABILIDADE_FORM[opcao]}
                </span>
                <span className={cn('mt-1 block', NOTA)}>
                  {EXPLICACAO_RESPONSABILIDADE[opcao]}
                </span>
                <span className={cn('mt-1 block', NOTA)}>
                  {EXPLICACAO_UPGRADE[opcao]}
                </span>
              </Radio>
            </div>
          ))}

          {campos[CAMPO_RESPONSABILIDADE.modelo] ? (
            <p role="alert" className="text-[12px] font-medium leading-4 text-fx-danger-strong">
              {campos[CAMPO_RESPONSABILIDADE.modelo]}
            </p>
          ) : null}
        </fieldset>

        {escolhido === 'FATURADO_FLEX' ? (
          itens.length === 0 ? (
            <p className={TEXTO_APOIO}>
              Não há recurso contratado para precificar. Registre CPU, memória e armazenamento dos
              ambientes no inventário, e os valores aparecem aqui.
            </p>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1">
                <h3 className="text-[13px] font-semibold leading-[18px] text-fx-text-1">
                  Valor mensal de cada item
                </h3>
                <p className={cn('max-w-prose', NOTA)}>
                  Em reais. Deixe vazio o item cujo valor ainda não foi acordado: o total soma o que
                  está informado e diz que está incompleto, em vez de contar o item como zero.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {itens.map((item) => (
                  <Campo
                    key={item.id}
                    id={`custo-${item.id}`}
                    name={campoDeCusto(item.id)}
                    rotulo={`${item.rotulo} — R$`}
                    ajuda={`${item.ambiente} · ${item.quantidadeContratada} ${item.unidade}`}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0,00"
                    value={valores[item.id] ?? ''}
                    onChange={(evento) =>
                      setValores((atual) => ({ ...atual, [item.id]: evento.target.value }))
                    }
                    erro={campos[campoDeCusto(item.id)] ?? null}
                  />
                ))}
              </div>

              <p className={cn('font-medium tabular-nums', TEXTO)} aria-live="polite">
                {invalido
                  ? 'Há valor em formato que não dá para somar: confira os campos.'
                  : `Soma do que está digitado: R$ ${centavosParaReais(total)}`}
              </p>
            </div>
          )
        ) : null}

        {vaiApagar ? (
          <Aviso tom="alerta" titulo="Isto apaga os valores cobrados pela Flex">
            <p>
              {valoresGravados === 1
                ? 'Há 1 item com valor da Flex gravado.'
                : `Há ${valoresGravados} itens com valor da Flex gravados.`}{' '}
              Nesse modelo a conta é do provedor, então esses valores deixam de existir. A trilha de
              auditoria guarda cada valor apagado, com autor e data.
            </p>
            <div className="mt-3">
              <Caixa
                id="resp-confirmar"
                name={CAMPO_RESPONSABILIDADE.confirmarLimpeza}
                value="1"
                required
              >
                Entendi: apagar os valores da Flex desta infraestrutura
              </Caixa>
            </div>
          </Aviso>
        ) : null}

        <div className="flex flex-wrap items-center gap-3 border-t border-fx-border pt-4">
          <Enviar />
          <p className={NOTA}>
            O cliente vê a mudança na Central assim que ela é gravada.
          </p>
        </div>
      </form>
    </section>
  );
}
