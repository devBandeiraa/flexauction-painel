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
    <section aria-labelledby="resp-form-titulo" className="space-y-4">
      <div className="space-y-1">
        <h2 id="resp-form-titulo" className="text-sm font-medium text-navy">
          Alterar quem paga a infraestrutura
        </h2>
        <p className="max-w-prose text-[0.8125rem] leading-relaxed text-muted">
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
        <div ref={confirmacao} tabIndex={-1} className="outline-none">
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

      <form action={enviar} className="space-y-5 rounded-lg border border-line-strong bg-surface p-4 sm:p-5">
        <input type="hidden" name={CAMPO_RESPONSABILIDADE.csrf} value={tokenCsrf} />
        <input type="hidden" name={CAMPO_RESPONSABILIDADE.empresa} value={empresa} />

        <fieldset className="space-y-3">
          <legend className="text-[0.8125rem] font-medium text-ink-soft">
            Quem contrata e paga o provedor
          </legend>

          {(['CLIENTE_DIRETO', 'FATURADO_FLEX'] as const).map((opcao) => (
            <div
              key={opcao}
              className="rounded-md border border-line bg-surface-sunken px-3.5 py-3 transition-colors duration-150 has-[:checked]:border-coral/40 has-[:checked]:bg-coral/[0.06]"
            >
              <Radio
                id={`resp-${opcao}`}
                name={CAMPO_RESPONSABILIDADE.modelo}
                value={opcao}
                checked={escolhido === opcao}
                onChange={() => setEscolhido(opcao)}
              >
                <span className="block font-medium text-ink">
                  {ROTULO_RESPONSABILIDADE_FORM[opcao]}
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-muted">
                  {EXPLICACAO_RESPONSABILIDADE[opcao]}
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-muted">
                  {EXPLICACAO_UPGRADE[opcao]}
                </span>
              </Radio>
            </div>
          ))}

          {campos[CAMPO_RESPONSABILIDADE.modelo] ? (
            <p role="alert" className="text-xs text-danger">
              {campos[CAMPO_RESPONSABILIDADE.modelo]}
            </p>
          ) : null}
        </fieldset>

        {escolhido === 'FATURADO_FLEX' ? (
          itens.length === 0 ? (
            <p className="text-[0.8125rem] leading-relaxed text-muted">
              Não há recurso contratado para precificar. Registre CPU, memória e armazenamento dos
              ambientes no inventário, e os valores aparecem aqui.
            </p>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1">
                <h3 className="text-[0.8125rem] font-medium text-ink-soft">
                  Valor mensal de cada item
                </h3>
                <p className="max-w-prose text-xs leading-relaxed text-muted">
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

              <p className="text-[0.8125rem] text-ink-soft" aria-live="polite">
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

        <div className="flex flex-wrap items-center gap-3">
          <Enviar />
          <p className="text-xs text-muted">
            O cliente vê a mudança na Central assim que ela é gravada.
          </p>
        </div>
      </form>
    </section>
  );
}
