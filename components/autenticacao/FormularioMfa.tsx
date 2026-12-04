'use client';

import type * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { ShieldCheck } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { ESTADO_MFA_INICIAL, type EstadoMfa } from '@/lib/auth/estados';

export type FormularioMfaProps = {
  acao: (anterior: EstadoMfa, dados: FormData) => Promise<EstadoMfa>;
  tokenCsrf: string;
  rotulo: string;
  ajuda: string;
  textoBotao: string;
  /** Aceita código de recuperação além do código do aplicativo. */
  aceitaRecuperacao?: boolean;
  /**
   * Conteúdo acima do campo — na inscrição, o cartão da chave. Entra como
   * propriedade, e não ao lado do formulário na página, para **sumir junto**
   * quando a inscrição é confirmada: chave de MFA confirmada não fica exposta
   * na tela sem motivo.
   */
  preambulo?: React.ReactNode;
};

/**
 * Entrada do segundo fator, usada na inscrição e na verificação.
 *
 * O campo é `inputMode="numeric"` com `autoComplete="one-time-code"`: no celular
 * abre o teclado numérico e o sistema oferece o código copiado. Não há máscara
 * de seis caixinhas — ela quebra o colar e atrapalha leitor de tela, e um campo
 * bem rotulado resolve igual.
 */
export function FormularioMfa({
  acao,
  tokenCsrf,
  rotulo,
  ajuda,
  textoBotao,
  aceitaRecuperacao = false,
  preambulo,
}: FormularioMfaProps) {
  const [estado, enviar] = useFormState(acao, ESTADO_MFA_INICIAL);

  if (estado.codigosRecuperacao) {
    return (
      <div className="space-y-4">
        <Aviso tom="sucesso" titulo="Segundo fator ativo">
          Guarde os códigos de recuperação abaixo em lugar seguro. Eles aparecem uma única vez e
          cada um serve para uma entrada, caso você perca o aplicativo.
        </Aviso>
        <ul className="grid grid-cols-2 gap-2 rounded-md border border-line bg-surface-sunken p-3 painel:rounded-fx-md painel:border-fx-border painel:bg-fx-bg">
          {estado.codigosRecuperacao.map((codigo) => (
            <li
              key={codigo}
              className="rounded-sm bg-surface px-2 py-1.5 font-mono text-[0.8125rem] tabular-nums tracking-tight text-ink painel:rounded-fx-sm painel:bg-fx-surface painel:text-fx-text-1"
            >
              {codigo}
            </li>
          ))}
        </ul>
        <Botao
          type="button"
          variante="neutro"
          largura="cheia"
          onClick={() => window.location.reload()}
        >
          Já guardei, continuar
        </Botao>
      </div>
    );
  }

  return (
    <form action={enviar} className="space-y-5 painel:space-y-4" noValidate>
      <input type="hidden" name="_csrf" value={tokenCsrf} />

      {preambulo}

      {estado.erro ? (
        <Aviso key={estado.tentativa ?? 'erro'} tom="erro" urgente>
          {estado.erro}
        </Aviso>
      ) : null}

      <Campo
        id="codigo"
        name="codigo"
        rotulo={rotulo}
        ajuda={ajuda}
        inputMode={aceitaRecuperacao ? 'text' : 'numeric'}
        autoComplete="one-time-code"
        autoCapitalize="characters"
        spellCheck={false}
        enterKeyHint="go"
        required
        maxLength={aceitaRecuperacao ? 11 : 6}
        placeholder={aceitaRecuperacao ? '000000 ou ABCDE-12345' : '000000'}
        className="font-mono tracking-[0.2em]"
      />

      <BotaoConfirmar texto={textoBotao} />
    </form>
  );
}

function BotaoConfirmar({ texto }: { texto: string }) {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      tamanho="lg"
      largura="cheia"
      carregando={pending}
      rotuloCarregando="Verificando o código"
    >
      <ShieldCheck className="h-4 w-4" aria-hidden="true" />
      {texto}
    </Botao>
  );
}
