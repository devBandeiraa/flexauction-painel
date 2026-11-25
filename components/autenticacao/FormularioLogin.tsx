'use client';

import Link from 'next/link';
import { useFormState, useFormStatus } from 'react-dom';
import { ArrowRight } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { ESTADO_LOGIN_INICIAL, type EstadoLogin } from '@/lib/auth/estados';

export type FormularioLoginProps = {
  /** Server Action da área. Recebe o estado anterior e o formulário. */
  acao: (anterior: EstadoLogin, dados: FormData) => Promise<EstadoLogin>;
  /** Token de CSRF que o cookie da área já carrega. */
  tokenCsrf: string;
  /** Caminho a abrir depois de entrar, quando a pessoa foi barrada em alguma rota. */
  destino?: string;
  /** Rota de recuperação de senha da área. */
  rotaRecuperacao: string;
  /** E-mail sugerido (ex.: vindo de um convite). */
  emailInicial?: string;
  /** Exemplo no campo de e-mail. Cada área tem o seu domínio típico. */
  exemploEmail?: string;
};

/**
 * Formulário de entrada.
 *
 * Funciona sem JavaScript: é um `<form>` que posta para uma Server Action, com
 * o campo de CSRF embutido. Com JavaScript, `useFormState` troca o recarregar
 * por uma resposta no lugar e `useFormStatus` dá o estado de envio ao botão.
 *
 * O erro aparece **acima** dos campos e é anunciado na hora. A chave muda a
 * cada tentativa de propósito: duas falhas iguais seguidas precisam ser
 * anunciadas duas vezes, senão a segunda passa em silêncio para quem usa leitor
 * de tela.
 */
export function FormularioLogin({
  acao,
  tokenCsrf,
  destino,
  rotaRecuperacao,
  emailInicial,
  exemploEmail = 'nome@suaempresa.com.br',
}: FormularioLoginProps) {
  const [estado, enviar] = useFormState(acao, ESTADO_LOGIN_INICIAL);

  return (
    <form action={enviar} className="space-y-5" noValidate>
      <input type="hidden" name="_csrf" value={tokenCsrf} />
      {destino ? <input type="hidden" name="destino" value={destino} /> : null}

      {estado.erro ? (
        <Aviso key={estado.tentativa ?? 'erro'} tom="erro" urgente>
          {estado.erro}
        </Aviso>
      ) : null}

      <Campo
        id="email"
        name="email"
        rotulo="E-mail"
        type="email"
        inputMode="email"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="next"
        required
        defaultValue={estado.email ?? emailInicial ?? ''}
        erro={estado.campos?.email}
        placeholder={exemploEmail}
      />

      <Campo
        id="senha"
        name="senha"
        rotulo="Senha"
        type="password"
        autoComplete="current-password"
        enterKeyHint="go"
        required
        revelavel
        erro={estado.campos?.senha}
        acessorio={
          <Link
            href={rotaRecuperacao}
            className="text-[0.8125rem] font-medium text-coral-text underline-offset-4 transition-colors hover:underline"
          >
            Esqueci minha senha
          </Link>
        }
      />

      <BotaoEntrar />
    </form>
  );
}

/**
 * Separado porque `useFormStatus` só lê o envio do formulário que está **acima**
 * dele na árvore: no mesmo componente do `<form>`, o estado nunca chegaria.
 */
function BotaoEntrar() {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      tamanho="lg"
      largura="cheia"
      carregando={pending}
      rotuloCarregando="Verificando suas credenciais"
      className="mt-1"
    >
      Entrar
      <ArrowRight className="h-4 w-4" aria-hidden="true" />
    </Botao>
  );
}
