'use client';

import Link from 'next/link';
import { useFormState, useFormStatus } from 'react-dom';
import { MailCheck } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import {
  ESTADO_RECUPERACAO_INICIAL,
  type EstadoRecuperacao,
} from '@/lib/auth/estados';

export type FormularioRecuperacaoProps = {
  acao: (anterior: EstadoRecuperacao, dados: FormData) => Promise<EstadoRecuperacao>;
  tokenCsrf: string;
  rotaLogin: string;
};

/**
 * Pedido de redefinição de senha.
 *
 * A confirmação não diz "enviamos para o seu e-mail" como se a conta existisse:
 * diz o que de fato aconteceu — se houver conta com aquele endereço, o link vai
 * para lá. A diferença parece sutil e é a única redação que não transforma esta
 * tela em consulta de quem é cliente.
 */
export function FormularioRecuperacao({
  acao,
  tokenCsrf,
  rotaLogin,
}: FormularioRecuperacaoProps) {
  const [estado, enviar] = useFormState(acao, ESTADO_RECUPERACAO_INICIAL);

  if (estado.concluido) {
    return (
      <div className="space-y-5 painel:space-y-4">
        <Aviso tom="sucesso" titulo="Solicitação registrada">
          Se existir uma conta com o endereço informado, o link de redefinição chega por e-mail
          em alguns minutos. O link vale uma única vez e expira.
        </Aviso>
        <p className="text-sm leading-relaxed text-muted painel:text-[13px] painel:leading-[18px] painel:text-fx-text-2">
          Não chegou? Confira a caixa de spam e o endereço digitado. Há um limite de pedidos por
          hora para o mesmo endereço.
        </p>
        <Link
          href={rotaLogin}
          className="inline-block text-sm font-medium text-coral-text underline-offset-4 transition-colors hover:underline painel:inline-flex painel:min-h-9 painel:items-center painel:text-[13px] painel:text-fx-brand-magenta painel:underline-offset-2 painel:hover:text-fx-brand-magenta-strong"
        >
          Voltar para a entrada
        </Link>
      </div>
    );
  }

  return (
    <form action={enviar} className="space-y-5 painel:space-y-4" noValidate>
      <input type="hidden" name="_csrf" value={tokenCsrf} />

      {estado.erro ? (
        <Aviso key={estado.tentativa ?? 'erro'} tom="erro" urgente>
          {estado.erro}
        </Aviso>
      ) : null}

      <Campo
        id="email"
        name="email"
        rotulo="E-mail da conta"
        type="email"
        inputMode="email"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="go"
        required
        defaultValue={estado.email ?? ''}
        erro={estado.campos?.email}
        placeholder="nome@suaempresa.com.br"
      />

      <BotaoEnviar />

      <Link
        href={rotaLogin}
        className="inline-block text-sm text-muted underline-offset-4 transition-colors hover:text-ink hover:underline painel:inline-flex painel:min-h-9 painel:items-center painel:text-[13px] painel:font-medium painel:text-fx-text-2 painel:underline-offset-2 painel:hover:text-fx-text-1"
      >
        Voltar para a entrada
      </Link>
    </form>
  );
}

function BotaoEnviar() {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      tamanho="lg"
      largura="cheia"
      carregando={pending}
      rotuloCarregando="Registrando a solicitação"
    >
      <MailCheck className="h-4 w-4" aria-hidden="true" />
      Enviar link de redefinição
    </Botao>
  );
}
