'use client';

import Link from 'next/link';
import { useFormState, useFormStatus } from 'react-dom';
import { KeyRound, LogIn } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao, classesBotao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { CabecalhoTarefa } from '@/components/autenticacao/CabecalhoTarefa';
import {
  CAMPO_ACEITE,
  ESTADO_ACEITE_INICIAL,
  LIMITE_CONVITE,
  type EstadoAceite,
} from '@/lib/central/usuarios-tipos';

export type FormularioDeAceiteProps = {
  acao: (anterior: EstadoAceite, dados: FormData) => Promise<EstadoAceite>;
  tokenCsrf: string;
  /** Token do link. Vai em campo oculto, nunca na URL do envio. */
  token: string;
  /** Endereço do convite, que também vira o login da conta. */
  email: string;
  /** Nome que quem convidou escreveu. A pessoa pode corrigi-lo. */
  nomeSugerido: string;
  empresa: string;
  rotuloPerfil: string;
  apoioDoPerfil: string;
  /** Regras de senha, na mesma redação que o servidor valida. */
  regras: readonly string[];
  rotaLogin: string;
  /** Frase de saída quando o link deixa de valer. Vem do servidor. */
  saidaLinkInvalido: string;
};

function BotaoCriar() {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      tamanho="lg"
      largura="cheia"
      carregando={pending}
      rotuloCarregando="Criando a sua conta"
    >
      <KeyRound className="h-4 w-4" aria-hidden="true" />
      Criar a minha conta
    </Botao>
  );
}

/**
 * Aceite do convite: a pessoa confirma quem é e escolhe a senha dela
 * (seção 5.3; tarefa 4.8).
 *
 * Três estados e nenhum a mais: formulário, link que deixou de valer no meio do
 * caminho (expirou, foi cancelado, foi usado noutra aba) e conclusão. O
 * terceiro não volta para o formulário — a conta já existe, e reenviar não
 * teria o que fazer.
 *
 * O e-mail é mostrado **inteiro**, ao contrário da tela de senha nova: ali o
 * endereço mascarado serve para a pessoa reconhecer uma conta que já é dela;
 * aqui ele é o login que ela vai passar a usar, e esconder metade dele faria a
 * pessoa criar uma conta sem saber com qual endereço entra depois.
 */
export function FormularioDeAceite({
  acao,
  tokenCsrf,
  token,
  email,
  nomeSugerido,
  empresa,
  rotuloPerfil,
  apoioDoPerfil,
  regras,
  rotaLogin,
  saidaLinkInvalido,
}: FormularioDeAceiteProps) {
  const [estado, enviar] = useFormState(acao, ESTADO_ACEITE_INICIAL);
  const problemas =
    estado.problemas && estado.problemas.length > 0 ? estado.problemas.join(' ') : null;

  if (estado.concluido) {
    return (
      <div className="space-y-7">
        <CabecalhoTarefa titulo="Conta criada" />
        <div className="space-y-5">
          <Aviso tom="sucesso" urgente>
            Sua conta na Central do Cliente já existe. Entre com {email} e a senha que você acabou
            de escolher.
          </Aviso>
          <Link href={rotaLogin} className={classesBotao({ tamanho: 'lg', largura: 'cheia' })}>
            <LogIn className="h-4 w-4" aria-hidden="true" />
            Entrar na Central
          </Link>
        </div>
      </div>
    );
  }

  if (estado.linkInvalido) {
    return (
      <div className="space-y-7">
        <CabecalhoTarefa
          titulo="Este convite não vale mais"
          apoio={[estado.erro, saidaLinkInvalido].filter(Boolean).join(' ')}
        />
        <Link
          href={rotaLogin}
          className={classesBotao({ variante: 'neutro', tamanho: 'lg', largura: 'cheia' })}
        >
          Ir para a entrada da Central
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-7">
      <CabecalhoTarefa
        titulo="Criar o seu acesso"
        apoio={`${empresa} liberou um acesso para você na Central do Cliente da FlexAuction.`}
      />

      <dl className="space-y-2.5 border-y border-line py-4 text-sm">
        <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
          <dt className="shrink-0 text-[0.8125rem] font-medium text-ink-soft sm:w-24">Entrada</dt>
          <dd className="break-all text-ink">{email}</dd>
        </div>
        <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
          <dt className="shrink-0 text-[0.8125rem] font-medium text-ink-soft sm:w-24">Perfil</dt>
          <dd className="text-ink">
            {rotuloPerfil}
            <span className="block max-w-[52ch] text-[0.8125rem] leading-relaxed text-muted">
              {apoioDoPerfil}
            </span>
          </dd>
        </div>
      </dl>

      <form action={enviar} className="space-y-5" noValidate>
        <input type="hidden" name="_csrf" value={tokenCsrf} />
        <input type="hidden" name={CAMPO_ACEITE.token} value={token} />

        {/*
          Campo de identificação fora da vista, e não decorativo: sem ele o
          gerenciador de senhas não sabe sob qual conta guardar a senha, e o
          próprio navegador avisa no console. `sr-only` em vez de `hidden`
          porque campo escondido de verdade é ignorado por parte deles.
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
          id="aceite-nome"
          name={CAMPO_ACEITE.nome}
          rotulo="Seu nome"
          ajuda="É como você vai aparecer para a sua empresa e para a equipe Flex."
          autoComplete="name"
          maxLength={LIMITE_CONVITE.nome}
          required
          defaultValue={estado.valores?.[CAMPO_ACEITE.nome] ?? nomeSugerido}
          erro={estado.campos?.[CAMPO_ACEITE.nome]}
        />

        <Campo
          id="aceite-senha"
          name={CAMPO_ACEITE.senha}
          rotulo="Senha"
          type="password"
          autoComplete="new-password"
          autoCapitalize="none"
          spellCheck={false}
          required
          revelavel
          // Quando o servidor diz quais regras faltaram, são elas que viram a
          // mensagem do campo — e não um "não atende à política" acima de uma
          // lista que já diz o mesmo.
          erro={problemas ?? estado.campos?.[CAMPO_ACEITE.senha]}
          aria-describedby="regras-senha-convite"
        />

        <ul id="regras-senha-convite" className="space-y-1.5 text-xs text-muted">
          {regras.map((regra) => (
            <li key={regra} className="flex gap-2">
              <span
                aria-hidden="true"
                className="mt-[0.4375rem] h-1 w-1 shrink-0 rounded-full bg-line-strong"
              />
              {regra}
            </li>
          ))}
        </ul>

        <Campo
          id="aceite-confirmacao"
          name={CAMPO_ACEITE.confirmacao}
          rotulo="Repita a senha"
          type="password"
          autoComplete="new-password"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="done"
          required
          revelavel
          erro={estado.campos?.[CAMPO_ACEITE.confirmacao]}
        />

        <BotaoCriar />
      </form>
    </div>
  );
}
