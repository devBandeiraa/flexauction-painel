'use client';

import * as React from 'react';
import { useFormState } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Selecao } from '@/components/ui/Selecao';
import { CAMPO_CSRF } from '@/lib/seguranca/csrf-comum';
import {
  CAMPO_SOLICITACAO,
  ESTADO_MUTACAO_MUDANCA_INICIAL,
  LIMITE_OBSERVACAO,
  ROTULO_TIPO_DO_CLIENTE,
  TIPOS_DO_CLIENTE,
  type EstadoMutacaoMudanca,
} from '@/lib/infraestrutura/solicitacoes-tipos';

export type AcaoPedido = (
  anterior: EstadoMutacaoMudanca,
  dados: FormData,
) => Promise<EstadoMutacaoMudanca>;

export type PedirExpansaoProps = {
  /** O código da opção simulada: o pedido é sempre sobre o que está na tela. */
  codigo: string;
  unidades: number;
  /** Os ambientes da empresa, para dizer qual muda. */
  ambientes: readonly { id: string; nome: string }[];
  /** `true` quando a Flex fatura e há valor; muda o que o texto promete. */
  temValor: boolean;
  tokenCsrf: string;
  acao: AcaoPedido;
};

/**
 * Pedir a expansão simulada (seção 5.6; tarefa 6.8).
 *
 * ---------------------------------------------------------------------------
 * O pedido é sobre o que está na tela, e o preço não vem daqui
 * ---------------------------------------------------------------------------
 * O formulário manda o **código da opção** e a quantidade — os mesmos que a
 * simulação acima usou — e nada de dinheiro. Quem recalcula e congela o valor é
 * o servidor, na hora de gravar. Campo de preço no formulário seria preço
 * escolhido por quem preenche, e o aceite passaria a valer sobre um número que
 * a Flex não assinou.
 *
 * O botão diz o que o clique faz, e o parágrafo diz o que ele **não** faz:
 * pedir não contrata, não autoriza execução e não gera cobrança. É a mesma
 * separação que o resto da plataforma mantém entre cadastro e contratação.
 */
export function PedirExpansao({
  codigo,
  unidades,
  ambientes,
  temValor,
  tokenCsrf,
  acao,
}: PedirExpansaoProps) {
  const [estado, enviar] = useFormState(acao, ESTADO_MUTACAO_MUDANCA_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const [envios, setEnvios] = React.useState(0);
  const router = useRouter();
  const confirmacao = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    setEnviando(false);
    if (!estado.gravado) return;
    // Campo de texto não controlado só esvazia na remontagem: sem a troca de
    // `key`, a observação do pedido anterior seguiria escrita, pronta para ir
    // junto num pedido a que ela não pertence (defeito já medido em D-183).
    setEnvios((n) => n + 1);
    router.refresh();
    confirmacao.current?.focus();
  }, [estado.gravado, estado.tentativa, router]);

  const campos = estado.campos ?? {};

  return (
    <div className="mt-4 border-t border-line pt-4">
      <h4 className="text-[0.8125rem] font-medium text-ink">Pedir esta mudança</h4>
      <p className="mt-1 max-w-[62ch] text-xs leading-relaxed text-muted">
        {temValor
          ? 'O pedido vai para a equipe da Flex Auction, que valida tecnicamente e confirma o valor. Você aceita o valor depois, nesta mesma página, e só então a execução é agendada.'
          : 'O pedido vai para a equipe da Flex Auction, que valida tecnicamente a mudança e responde com o que ela exige. Pedir não autoriza execução nem gera cobrança.'}
      </p>

      {estado.erro ? (
        <Aviso tom="erro" titulo="O pedido não foi registrado" urgente className="mt-3">
          {estado.erro}
        </Aviso>
      ) : null}

      {estado.gravado ? (
        <div ref={confirmacao} tabIndex={-1} className="mt-3 outline-none">
          <Aviso tom="sucesso" titulo="Pedido registrado">
            Ele aparece em “Pedidos de mudança”, abaixo, com a etapa em que está.
          </Aviso>
        </div>
      ) : null}

      <form action={enviar} onSubmit={() => setEnviando(true)} className="mt-3 space-y-3">
        <input type="hidden" name={CAMPO_CSRF} value={tokenCsrf} />
        <input type="hidden" name={CAMPO_SOLICITACAO.opcao} value={codigo} />
        <input type="hidden" name={CAMPO_SOLICITACAO.unidades} value={unidades} />

        <div className="grid gap-3 sm:grid-cols-2">
          <Selecao
            id="tipo-do-pedido"
            name={CAMPO_SOLICITACAO.tipo}
            rotulo="O que você quer fazer"
            defaultValue="UPGRADE"
            erro={campos[CAMPO_SOLICITACAO.tipo]}
            opcoes={TIPOS_DO_CLIENTE.map((tipo) => ({
              valor: tipo,
              rotulo: ROTULO_TIPO_DO_CLIENTE[tipo],
            }))}
          />

          {ambientes.length > 0 ? (
            <Selecao
              id="ambiente-do-pedido"
              name={CAMPO_SOLICITACAO.ambiente}
              rotulo="Ambiente"
              vazio="A Flex decide qual"
              erro={campos[CAMPO_SOLICITACAO.ambiente]}
              opcoes={ambientes.map((ambiente) => ({
                valor: ambiente.id,
                rotulo: ambiente.nome,
              }))}
            />
          ) : null}
        </div>

        <AreaTexto
          key={envios}
          id="observacao-do-pedido"
          name={CAMPO_SOLICITACAO.observacao}
          rotulo="Alguma coisa que a equipe precise saber (opcional)"
          placeholder="Por exemplo: o aumento é por causa de um leilão grande em janeiro."
          limite={LIMITE_OBSERVACAO}
          rows={3}
          erro={campos[CAMPO_SOLICITACAO.observacao]}
        />

        <Botao type="submit" variante="primario" disabled={enviando}>
          {enviando ? 'Enviando…' : 'Enviar pedido à Flex Auction'}
        </Botao>
      </form>
    </div>
  );
}
