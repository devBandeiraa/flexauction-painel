'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { CreditCard, Lock } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Etiqueta } from '@/components/ui/Etiqueta';
import type { TomEtiqueta } from '@/components/ui/Etiqueta';
import {
  CAMPO_CARTAO,
  ESTADO_CARTAO_INICIAL,
  LIMITE_APELIDO,
  type EstadoCartao,
} from '@/lib/financeiro/cartoes-tipos';
import type { CartaoDaConta, MeiosDePagamento } from '@/lib/financeiro/cartoes';

export type CartoesDaContaProps = {
  dados: MeiosDePagamento;
  tokenCsrf: string;
  acaoCadastrar: (anterior: EstadoCartao, dados: FormData) => Promise<EstadoCartao>;
  acaoPrincipal: (anterior: EstadoCartao, dados: FormData) => Promise<EstadoCartao>;
  acaoRemover: (anterior: EstadoCartao, dados: FormData) => Promise<EstadoCartao>;
};

/**
 * Meio de pagamento da empresa, na Central (seção 5.5; tarefa 5.5).
 *
 * ---------------------------------------------------------------------------
 * O que esta tela nunca pede
 * ---------------------------------------------------------------------------
 * Não há campo para número de cartão, validade digitada ou código de segurança,
 * e não há `autocomplete="cc-number"` em lugar nenhum. O cartão é digitado no
 * checkout do **gateway**, e o que chega ao servidor da Flex é um código de uso
 * único. A tela diz isso em uma linha, onde a pessoa procuraria pelos campos que
 * não existem: formulário que esconde a razão da própria forma parece quebrado.
 *
 * ---------------------------------------------------------------------------
 * Por que a lista tem dois papéis e não uma contagem
 * ---------------------------------------------------------------------------
 * A seção 5.5 pede principal e alternativo. A etiqueta de cada linha diz qual
 * **cobra primeiro**, não "principal": a palavra do sistema não é a palavra de
 * quem lê, e o que a pessoa quer saber é de onde o dinheiro sai no dia 10.
 *
 * Trocar o principal é um botão por linha, e remover pede confirmação na própria
 * linha, sem modal — é a mesma gramática de `UsuariosDaEmpresa`, e remover
 * cartão não é ação que mereça interromper a página.
 *
 * ---------------------------------------------------------------------------
 * Os três estados que não são a lista
 * ---------------------------------------------------------------------------
 * **Sem permissão**: o perfil lê valores mas não administra o meio de pagamento.
 * A tela diz isso e quem resolve, e nenhum botão desligado aparece.
 *
 * **Sem gateway contratado**: a Flex ainda não escolheu o fornecedor (seção 9).
 * O formulário não existe nesse caso — abrir um que não leva a cobrança nenhuma
 * ensinaria a pessoa a desconfiar da tela.
 *
 * **Vagas esgotadas**: dois cartões cadastrados. Em vez de um terceiro
 * formulário recusado no envio, a frase diz que é preciso remover um.
 */
function tomDoCartao(cartao: CartaoDaConta): TomEtiqueta {
  if (cartao.vencido) return 'erro';
  if (cartao.aVencer) return 'alerta';
  return cartao.principal ? 'sucesso' : 'neutro';
}

function BotaoDaLinha({
  children,
  rotuloCarregando,
  variante = 'neutro',
  ...resto
}: React.ComponentProps<typeof Botao>) {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      variante={variante}
      carregando={pending}
      rotuloCarregando={rotuloCarregando}
      className="h-9 px-3 text-[0.8125rem]"
      {...resto}
    >
      {children}
    </Botao>
  );
}

/** Confirmação na própria linha: remover cartão é o que deixa a conta sem meio. */
function BotaoRemover({ mascara }: { mascara: string }) {
  const [confirmando, setConfirmando] = React.useState(false);
  const { pending } = useFormStatus();

  if (!confirmando) {
    return (
      <Botao
        type="button"
        variante="fantasma"
        onClick={() => setConfirmando(true)}
        className="h-9 px-3 text-[0.8125rem]"
      >
        Remover
      </Botao>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Botao
        type="submit"
        variante="primario"
        carregando={pending}
        rotuloCarregando={`Removendo o cartão ${mascara}`}
        className="h-9 px-3 text-[0.8125rem]"
      >
        Confirmar remoção
      </Botao>
      <Botao
        type="button"
        variante="fantasma"
        onClick={() => setConfirmando(false)}
        className="h-9 px-3 text-[0.8125rem]"
      >
        Cancelar
      </Botao>
    </span>
  );
}

/** O aviso de uma ação. `key` pelo instante: duas recusas iguais reaparecem. */
function AvisoDaAcao({ estado }: { estado: EstadoCartao }) {
  if (estado.erro) {
    return (
      <Aviso key={estado.tentativa} tom="erro" urgente>
        {estado.erro}
      </Aviso>
    );
  }
  const sucesso = estado.registrado
    ? `Cartão ···· ${estado.registrado} cadastrado.`
    : estado.tornadoPrincipal
      ? `O cartão ···· ${estado.tornadoPrincipal} passou a cobrar primeiro.`
      : estado.removido
        ? `Cartão ···· ${estado.removido} removido.`
        : null;
  if (!sucesso) return null;
  return (
    <Aviso key={estado.tentativa} tom="sucesso" urgente>
      {sucesso}
    </Aviso>
  );
}

export function CartoesDaConta({
  dados,
  tokenCsrf,
  acaoCadastrar,
  acaoPrincipal,
  acaoRemover,
}: CartoesDaContaProps) {
  const [cadastro, enviarCadastro] = useFormState(acaoCadastrar, ESTADO_CARTAO_INICIAL);
  const [principal, enviarPrincipal] = useFormState(acaoPrincipal, ESTADO_CARTAO_INICIAL);
  const [remocao, enviarRemocao] = useFormState(acaoRemover, ESTADO_CARTAO_INICIAL);

  const { cartoes, podeGerenciar, gatewayAtivo, gatewaySimulado, vagas, limite } = dados;
  const mostraFormulario = podeGerenciar && gatewayAtivo && vagas > 0;
  const campos = cadastro.campos ?? {};

  return (
    <section className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="border-b border-line px-4 py-3">
        <h2 className="text-[0.9375rem] font-semibold text-ink">Meio de pagamento</h2>
        <p className="mt-0.5 max-w-[62ch] text-xs leading-relaxed text-muted">
          {cartoes.length === 0
            ? `Um cartão para cobrar primeiro e, se quiser, um alternativo — até ${limite}.`
            : 'O primeiro da lista é o que cobra. O outro entra se o primeiro falhar.'}
        </p>
      </div>

      {cartoes.length === 0 ? (
        <p className="max-w-[62ch] px-4 py-4 text-[0.8125rem] leading-relaxed text-muted">
          Nenhum cartão cadastrado. Enquanto não houver, a cobrança da sua contratação é combinada
          com a equipe da Flex Auction.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {cartoes.map((cartao) => (
            <li key={cartao.id} className="px-4 py-4">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
                <h3 className="flex items-baseline gap-2 text-sm font-semibold text-ink">
                  <CreditCard
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 self-start text-muted"
                    aria-hidden="true"
                  />
                  <span className="tabular-nums">{cartao.mascara}</span>
                </h3>
                <Etiqueta
                  tom={tomDoCartao(cartao)}
                  descricao="Situação deste cartão na cobrança"
                >
                  {cartao.vencido
                    ? 'Validade vencida'
                    : cartao.principal
                      ? 'Cobra primeiro'
                      : 'Alternativo'}
                </Etiqueta>
                {cartao.aVencer && !cartao.vencido ? (
                  <Etiqueta tom="alerta" descricao="A validade termina em menos de dois meses">
                    Vence em breve
                  </Etiqueta>
                ) : null}
              </div>

              <p className="mt-1 text-xs leading-relaxed text-muted">
                {cartao.apelido ? (
                  <span className="break-words font-medium text-ink-soft">{cartao.apelido}</span>
                ) : null}
                {cartao.apelido ? ' · ' : ''}
                {cartao.validade ? `Validade ${cartao.validade} · ` : ''}
                Cadastrado em {cartao.registradoEm}
              </p>

              {cartao.vencido ? (
                <p className="mt-1.5 max-w-[62ch] text-xs leading-relaxed text-danger">
                  Este cartão não cobra mais. Cadastre o substituto para a próxima fatura não
                  falhar.
                </p>
              ) : null}

              {podeGerenciar ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {!cartao.principal ? (
                    <form action={enviarPrincipal}>
                      <input type="hidden" name="_csrf" value={tokenCsrf} />
                      <input type="hidden" name={CAMPO_CARTAO.cartaoId} value={cartao.id} />
                      <BotaoDaLinha
                        rotuloCarregando={`Passando a cobrar no cartão ${cartao.mascara}`}
                        disabled={cartao.vencido}
                      >
                        Cobrar neste primeiro
                      </BotaoDaLinha>
                    </form>
                  ) : null}
                  <form action={enviarRemocao}>
                    <input type="hidden" name="_csrf" value={tokenCsrf} />
                    <input type="hidden" name={CAMPO_CARTAO.cartaoId} value={cartao.id} />
                    <BotaoRemover mascara={cartao.mascara} />
                  </form>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-3 border-t border-line px-4 py-4">
        <AvisoDaAcao estado={principal} />
        <AvisoDaAcao estado={remocao} />
        {!mostraFormulario ? <AvisoDaAcao estado={cadastro} /> : null}

        {!podeGerenciar ? (
          <p className="max-w-[62ch] text-xs leading-relaxed text-muted">
            O seu perfil acompanha a cobrança, mas não administra o meio de pagamento. Quem
            administra a conta na Central pode designar um responsável financeiro.
          </p>
        ) : !gatewayAtivo ? (
          <p className="max-w-[62ch] text-xs leading-relaxed text-muted">
            O cadastro de cartão ainda não está disponível: a contratação do gateway de pagamento
            da Flex Auction está em andamento. Até lá, a cobrança da sua contratação é combinada
            com a nossa equipe.
          </p>
        ) : vagas === 0 ? (
          <p className="max-w-[62ch] text-xs leading-relaxed text-muted">
            Os {limite} cartões da empresa estão cadastrados. Remova um acima para cadastrar outro.
          </p>
        ) : (
          <form action={enviarCadastro} className="space-y-3">
            <input type="hidden" name="_csrf" value={tokenCsrf} />

            <div>
              <h3 className="text-[0.8125rem] font-semibold text-ink">
                {cartoes.length === 0 ? 'Cadastrar cartão' : 'Cadastrar o cartão alternativo'}
              </h3>
              <p className="mt-0.5 flex items-start gap-2 max-w-[62ch] text-xs leading-relaxed text-muted">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  O número do cartão é digitado no ambiente do gateway de pagamento e não passa
                  pela Flex Auction. Guardamos só a bandeira, os quatro últimos dígitos e um código
                  de cobrança.
                </span>
              </p>
            </div>

            {gatewaySimulado ? (
              <Campo
                id="cartao-token"
                name={CAMPO_CARTAO.tokenDeCheckout}
                rotulo="Código de uso único do checkout"
                ajuda="Ambiente de desenvolvimento: em produção este campo não existe — quem o preenche é o checkout do gateway, sem passar pela tela."
                erro={campos[CAMPO_CARTAO.tokenDeCheckout]}
                autoComplete="off"
                inputMode="text"
                maxLength={200}
                required
                key={`token-${cadastro.tentativa ?? 0}`}
              />
            ) : (
              /* Com fornecedor contratado, o checkout dele é montado aqui pelo
                 adaptador e preenche este campo sem a tela pedir nada. */
              <div
                id="checkout-do-gateway"
                data-checkout-gateway="pendente"
                className="rounded-md border border-dashed border-line-strong px-3 py-2 text-xs leading-relaxed text-muted"
              >
                O checkout do gateway é carregado aqui.
                <input type="hidden" name={CAMPO_CARTAO.tokenDeCheckout} value="" />
              </div>
            )}

            <Campo
              id="cartao-apelido"
              name={CAMPO_CARTAO.apelido}
              rotulo="Apelido do cartão (opcional)"
              ajuda='Para reconhecer qual é, como "Cartão corporativo".'
              erro={campos[CAMPO_CARTAO.apelido]}
              autoComplete="off"
              maxLength={LIMITE_APELIDO}
              defaultValue={cadastro.valores?.[CAMPO_CARTAO.apelido] ?? ''}
              key={`apelido-${cadastro.tentativa ?? 0}`}
            />

            {cartoes.length > 0 ? (
              <label className="flex items-start gap-2 text-[0.8125rem] leading-relaxed text-ink-soft">
                <input
                  type="checkbox"
                  name={CAMPO_CARTAO.principal}
                  value="1"
                  defaultChecked={cadastro.valores?.[CAMPO_CARTAO.principal] === '1'}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-line-strong text-coral-deep focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                />
                <span>Passar a cobrar neste cartão primeiro</span>
              </label>
            ) : (
              /* Primeiro cartão da empresa cobra, e dizer isso evita a pergunta
                 "e agora, qual deles paga?" depois de cadastrar. */
              <>
                <input type="hidden" name={CAMPO_CARTAO.principal} value="1" />
                <p className="max-w-[62ch] text-xs leading-relaxed text-muted">
                  Sendo o primeiro cartão da empresa, é nele que a cobrança passa.
                </p>
              </>
            )}

            <AvisoDaAcao estado={cadastro} />

            <BotaoEnviar />
          </form>
        )}
      </div>
    </section>
  );
}

function BotaoEnviar() {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" carregando={pending} rotuloCarregando="Cadastrando o cartão">
      Cadastrar cartão
    </Botao>
  );
}
