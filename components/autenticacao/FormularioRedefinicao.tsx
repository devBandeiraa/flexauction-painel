'use client';

import Link from 'next/link';
import { useFormState, useFormStatus } from 'react-dom';
import { KeyRound, LogIn, MailCheck } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao, classesBotao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import {
  ESTADO_REDEFINICAO_INICIAL,
  type EstadoRedefinicao,
} from '@/lib/auth/estados';

export type FormularioRedefinicaoProps = {
  acao: (anterior: EstadoRedefinicao, dados: FormData) => Promise<EstadoRedefinicao>;
  tokenCsrf: string;
  /** Token do link. Vai em campo oculto, nunca na URL do envio. */
  token: string;
  /** Endereço da conta, para o gerenciador de senhas. Não aparece na tela. */
  email: string;
  /** Endereço mascarado da conta, para a pessoa confirmar que é a dela. */
  emailMascarado: string;
  /** Regras de senha, na mesma redação que o servidor valida. */
  regras: readonly string[];
  rotaLogin: string;
  rotaRecuperar: string;
  /** Frase de saída quando o link deixa de valer. Vem do servidor, fonte única. */
  saidaLinkInvalido: string;
};

/**
 * Escolha da senha nova a partir do link do e-mail.
 *
 * Três estados e nenhum a mais: formulário, link que deixou de valer no meio do
 * caminho (expirou, foi usado noutra aba, foi substituído por um pedido novo) e
 * conclusão. O terceiro não volta para o formulário — a senha já é outra, e
 * repetir o envio não teria o que fazer.
 *
 * As duas senhas ficam no mesmo formulário porque errar a digitação da única
 * senha que vai valer é o jeito mais comum de perder o acesso que se acabou de
 * recuperar. A conferência é do servidor; o campo de confirmação é cortesia.
 */
export function FormularioRedefinicao({
  acao,
  tokenCsrf,
  token,
  email,
  emailMascarado,
  regras,
  rotaLogin,
  rotaRecuperar,
  saidaLinkInvalido,
}: FormularioRedefinicaoProps) {
  const [estado, enviar] = useFormState(acao, ESTADO_REDEFINICAO_INICIAL);
  const problemas =
    estado.problemas && estado.problemas.length > 0 ? estado.problemas.join(' ') : null;

  if (estado.concluido) {
    return (
      <div className="space-y-7 painel:space-y-4">
        <CabecalhoTarefa titulo="Senha alterada" />
        <div className="space-y-5 painel:space-y-3">
          <Aviso tom="sucesso" urgente>
            Sua senha nova já está valendo. As sessões que estavam abertas nesta conta foram
            encerradas — inclusive em outros aparelhos.
          </Aviso>
          <Link href={rotaLogin} className={classesBotao({ tamanho: 'lg', largura: 'cheia' })}>
            <LogIn className="h-4 w-4" aria-hidden="true" />
            Entrar com a senha nova
          </Link>
        </div>
      </div>
    );
  }

  if (estado.linkInvalido) {
    return (
      <div className="space-y-7 painel:space-y-4">
        <CabecalhoTarefa
          titulo="Este link não vale mais"
          apoio={[estado.erro, saidaLinkInvalido].filter(Boolean).join(' ')}
        />
        <div className="space-y-5 painel:space-y-3">
          <Link
            href={rotaRecuperar}
            className={classesBotao({ variante: 'neutro', tamanho: 'lg', largura: 'cheia' })}
          >
            <MailCheck className="h-4 w-4" aria-hidden="true" />
            Pedir um link novo
          </Link>
          <Link
            href={rotaLogin}
            className="inline-block text-sm text-muted underline-offset-4 transition-colors hover:text-ink hover:underline painel:inline-flex painel:min-h-9 painel:items-center painel:text-[13px] painel:font-medium painel:text-fx-text-2 painel:underline-offset-2 painel:hover:text-fx-text-1"
          >
            Voltar para a entrada
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-7 painel:space-y-4">
      <CabecalhoTarefa
        titulo="Criar uma senha nova"
        apoio={`Conta de ${emailMascarado}. Escolha uma senha que você não use em nenhum outro serviço.`}
      />

      <form action={enviar} className="space-y-5 painel:space-y-4" noValidate>
        <input type="hidden" name="_csrf" value={tokenCsrf} />
        <input type="hidden" name="token" value={token} />

        {/*
          Campo de identificação fora da vista, e não decorativo: sem ele o
          gerenciador de senhas não sabe sob qual conta guardar a senha nova e
          o próprio navegador avisa no console. Fica como `sr-only` em vez de
          `hidden` porque campo escondido de verdade é ignorado por parte dos
          gerenciadores. O endereço aparece inteiro aqui e mascarado na tela:
          quem abriu o link já tem acesso à caixa de e-mail da conta.
        */}
        <input
          type="email"
          name="conta"
          autoComplete="username"
          value={email}
          readOnly
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
        />

        {estado.erro ? (
          <Aviso key={estado.tentativa ?? 'erro'} tom="erro" urgente>
            {estado.erro}
          </Aviso>
        ) : null}

        <Campo
          id="senha"
          name="senha"
          rotulo="Senha nova"
          type="password"
          autoComplete="new-password"
          autoCapitalize="none"
          spellCheck={false}
          required
          revelavel
          // Quando o servidor diz exatamente quais regras faltaram, são elas que
          // viram a mensagem do campo. Repetir "não atende à política" acima de
          // uma caixa com a lista e de outra lista fixa seria dizer três vezes a
          // mesma coisa, e nenhuma delas no lugar onde a pessoa está olhando.
          erro={problemas ?? estado.campos?.senha}
          aria-describedby="regras-senha"
        />

        <ul
          id="regras-senha"
          className="space-y-1.5 text-xs text-muted painel:space-y-1 painel:text-[12px] painel:leading-[18px] painel:text-fx-text-2"
        >
          {regras.map((regra) => (
            <li key={regra} className="flex gap-2">
              <span
                aria-hidden="true"
                className="mt-[0.4375rem] h-1 w-1 shrink-0 rounded-full bg-line-strong painel:rounded-fx-pill painel:bg-fx-border-strong"
              />
              {regra}
            </li>
          ))}
        </ul>

        <Campo
          id="confirmacao"
          name="confirmacao"
          rotulo="Repita a senha nova"
          type="password"
          autoComplete="new-password"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="done"
          required
          revelavel
          erro={estado.campos?.confirmacao}
        />

        <BotaoSalvar />

        <Link
          href={rotaLogin}
          className="inline-block text-sm text-muted underline-offset-4 transition-colors hover:text-ink hover:underline painel:inline-flex painel:min-h-9 painel:items-center painel:text-[13px] painel:font-medium painel:text-fx-text-2 painel:underline-offset-2 painel:hover:text-fx-text-1"
        >
          Voltar para a entrada
        </Link>
      </form>
    </div>
  );
}

function BotaoSalvar() {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      tamanho="lg"
      largura="cheia"
      carregando={pending}
      rotuloCarregando="Salvando a senha nova"
    >
      <KeyRound className="h-4 w-4" aria-hidden="true" />
      Salvar senha nova
    </Botao>
  );
}
