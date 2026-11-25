'use client';

import * as React from 'react';
import Link from 'next/link';
import { useFormState, useFormStatus } from 'react-dom';
import { ArrowRight } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Caixa } from '@/components/ui/Caixa';
import { Campo } from '@/components/ui/Campo';
import { Selecao } from '@/components/ui/Selecao';
import { ESTADO_CONTA_INICIAL, type EstadoConta } from '@/lib/cadastro/estados';

export type FormularioContaProps = {
  acao: (anterior: EstadoConta, dados: FormData) => Promise<EstadoConta>;
  tokenCsrf: string;
  /** Cargos do catálogo do servidor, já rotulados. */
  cargos: readonly { valor: string; rotulo: string }[];
  /** Versão do aviso de privacidade exibida nesta renderização. */
  versaoAviso: string;
  /** Regras de senha, escritas pelo servidor. */
  regraSenha: string;
};

/**
 * Primeiro passo do cadastro: quem está pedindo, por qual empresa.
 *
 * Funciona sem JavaScript — é um `<form>` que posta para uma Server Action, com
 * o campo de CSRF embutido. Com JavaScript, `useFormState` traz a resposta no
 * lugar e `useFormStatus` dá o estado de envio ao botão.
 *
 * Depois de uma resposta com erro, o foco vai para o primeiro campo recusado.
 * Sem isso, num formulário deste tamanho a pessoa rola a tela procurando o que
 * o servidor não aceitou — e quem usa leitor de tela ouve só o aviso do topo.
 */
export function FormularioConta({
  acao,
  tokenCsrf,
  cargos,
  versaoAviso,
  regraSenha,
}: FormularioContaProps) {
  const [estado, enviar] = useFormState(acao, ESTADO_CONTA_INICIAL);
  const formulario = React.useRef<HTMLFormElement>(null);
  const [cargo, setCargo] = React.useState(estado.valores?.cargo ?? '');

  React.useEffect(() => {
    if (!estado.tentativa) return;
    const primeiro = formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    primeiro?.focus();
  }, [estado.tentativa]);

  const campos = estado.campos ?? {};
  const valores = estado.valores ?? {};

  return (
    <form ref={formulario} action={enviar} className="space-y-6" noValidate>
      <input type="hidden" name="_csrf" value={tokenCsrf} />
      <input type="hidden" name="versaoAviso" value={versaoAviso} />

      {estado.erro ? (
        <Aviso key={estado.tentativa ?? 'erro'} tom="erro" urgente>
          {estado.erro}
        </Aviso>
      ) : null}

      <div className="space-y-5">
        <Campo
          id="nome"
          name="nome"
          rotulo="Seu nome completo"
          autoComplete="name"
          enterKeyHint="next"
          required
          defaultValue={valores.nome ?? ''}
          erro={campos.nome}
        />

        <Campo
          id="email"
          name="email"
          rotulo="E-mail corporativo"
          ajuda="Enviamos a confirmação e o acompanhamento do cadastro para este endereço."
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="next"
          required
          defaultValue={valores.email ?? ''}
          erro={campos.email}
          placeholder="nome@suaempresa.com.br"
        />

        <div className="grid gap-5 sm:grid-cols-2">
          <Campo
            id="telefone"
            name="telefone"
            rotulo="Telefone ou WhatsApp"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            enterKeyHint="next"
            required
            defaultValue={valores.telefone ?? ''}
            erro={campos.telefone}
            placeholder="(41) 99999-8888"
          />

          <Selecao
            id="cargo"
            name="cargo"
            rotulo="Sua função na empresa"
            vazio="Escolha uma função"
            opcoes={cargos}
            required
            defaultValue={valores.cargo ?? ''}
            onChange={(evento) => setCargo(evento.target.value)}
            erro={campos.cargo}
          />
        </div>

        {cargo === 'OUTRO' ? (
          <Campo
            id="cargoOutro"
            name="cargoOutro"
            rotulo="Descreva sua função"
            required
            defaultValue={valores.cargoOutro ?? ''}
            erro={campos.cargoOutro}
          />
        ) : null}

        <Campo
          id="senha"
          name="senha"
          rotulo="Crie uma senha"
          ajuda={regraSenha}
          type="password"
          autoComplete="new-password"
          enterKeyHint="next"
          required
          revelavel
          erro={campos.senha}
        />
      </div>

      <div className="space-y-5 border-t border-line pt-6">
        <p className="text-sm text-ink-soft">
          Agora a empresa que você representa. O resto do cadastro vem no passo seguinte.
        </p>

        <Campo
          id="razaoSocial"
          name="razaoSocial"
          rotulo="Razão social"
          autoComplete="organization"
          enterKeyHint="next"
          required
          defaultValue={valores.razaoSocial ?? ''}
          erro={campos.razaoSocial}
        />

        <Campo
          id="cnpj"
          name="cnpj"
          rotulo="CNPJ"
          ajuda="Confira antes de continuar: o CNPJ identifica a conta da sua empresa e não pode ser trocado depois."
          inputMode="numeric"
          enterKeyHint="done"
          required
          defaultValue={valores.cnpj ?? ''}
          erro={campos.cnpj}
          placeholder="00.000.000/0000-00"
        />
      </div>

      <div className="space-y-5 border-t border-line pt-6">
        <Caixa id="aceitouAviso" name="aceitouAviso" value="1" erro={campos.aceitouAviso}>
          Li o{' '}
          <Link
            href="/legal/aviso-cadastro"
            target="_blank"
            className="font-medium text-coral-text underline underline-offset-2"
          >
            aviso de privacidade do cadastro
          </Link>{' '}
          e concordo com o tratamento dos meus dados para a análise desta solicitação.
        </Caixa>

        <BotaoCriar />
      </div>
    </form>
  );
}

/**
 * Separado porque `useFormStatus` só lê o envio do formulário que está **acima**
 * dele na árvore.
 */
function BotaoCriar() {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      tamanho="lg"
      largura="cheia"
      carregando={pending}
      rotuloCarregando="Criando sua conta"
    >
      Criar conta e continuar
      <ArrowRight className="h-4 w-4" aria-hidden="true" />
    </Botao>
  );
}
