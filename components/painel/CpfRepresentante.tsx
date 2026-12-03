'use client';

import * as React from 'react';
import { Eye, Lock } from 'lucide-react';
import { Botao } from '@/components/ui/Botao';
import { Aviso } from '@/components/ui/Aviso';
import { CAMPO_CPF, ESTADO_CPF_INICIAL, type EstadoCpf } from '@/lib/clientes/estados-cpf';
import { NOTA } from './estilo';

export type AcaoCpf = (anterior: EstadoCpf, dados: FormData) => Promise<EstadoCpf>;

export type CpfRepresentanteProps = {
  organizacaoId: string;
  /** O que a página desenha. Nunca o número inteiro (D-169). */
  cpfMascarado: string | null;
  /** Soma as duas permissões e a existência do número (D-175). */
  revelavel: boolean;
  /** A empresa veio de cadastro que este perfil não abre. */
  cadastroRestrito: boolean;
  /** Há cadastro de origem por trás desta empresa, visível ou não. */
  temCadastro: boolean;
  tokenCsrf: string;
  acao: AcaoCpf;
};

/**
 * O CPF do representante: mascarado por padrão, inteiro só sob pedido.
 *
 * ---------------------------------------------------------------------------
 * Por que isto é um componente de cliente, e o único da ficha
 * ---------------------------------------------------------------------------
 * O número **não está na página**. Ele não vem no payload, não vem em atributo
 * escondido e não vem em comentário do HTML (D-169): quem abrir o código-fonte
 * da ficha encontra `123.***.***-45` e nada mais. O número inteiro existe só na
 * resposta de uma ação de servidor, que grava a trilha da leitura **antes** de
 * devolvê-lo.
 *
 * A consequência é que a revelação precisa de estado no navegador — daí
 * `'use client'`. E ela **não** chama `router.refresh()`: releitura apagaria a
 * resposta, e a trilha teria registrado uma leitura que a pessoa não viu.
 *
 * Revelar de novo chama a ação de novo, de propósito. Guardar o número e
 * reexibi-lo sem passar pelo servidor economizaria uma requisição e perderia a
 * segunda linha de trilha — e "quantas vezes este CPF foi aberto" é a pergunta
 * que a auditoria faz.
 *
 * ---------------------------------------------------------------------------
 * Três estados, três frases diferentes
 * ---------------------------------------------------------------------------
 *  1. **há número e o perfil o abre**: máscara + botão de revelar;
 *  2. **há número e o perfil não o abre**: máscara + a razão, sem botão —
 *     botão que a ação recusaria é promessa quebrada;
 *  3. **não há número**: e aí a frase depende de por quê, e são três motivos
 *     diferentes — o cadastro existe e o perfil não o abre, o cadastro existe e
 *     não informou o CPF, ou não há cadastro nenhum. Dizer "não informou o CPF"
 *     nos outros dois é afirmar um fato falso sobre a empresa.
 */
export function CpfRepresentante({
  organizacaoId,
  cpfMascarado,
  revelavel,
  cadastroRestrito,
  temCadastro,
  tokenCsrf,
  acao,
}: CpfRepresentanteProps) {
  const [estado, setEstado] = React.useState<EstadoCpf>(ESTADO_CPF_INICIAL);
  const [enviando, setEnviando] = React.useState(false);

  async function pedir() {
    if (enviando) return;
    setEnviando(true);

    // `FormData` montado à mão, e **não** um `<form>` com campos escondidos.
    // Um formulário sem `action` submete GET para a própria URL quando o
    // JavaScript não roda — e levaria o token de CSRF para a barra de
    // endereços, para o histórico do navegador, para o `Referer` e para o log
    // de acesso. Este controle só tem dois valores, os dois conhecidos aqui.
    const dados = new FormData();
    dados.set('_csrf', tokenCsrf);
    dados.set(CAMPO_CPF.organizacao, organizacaoId);

    try {
      // `ESTADO_CPF_INICIAL` e **não** `estado`: numa Server Action chamada do
      // cliente, todos os argumentos são serializados no corpo do POST — e
      // depois da primeira revelação `estado.cpf` carrega o número. O segundo
      // clique devolveria o CPF ao servidor sem nenhuma necessidade (a ação
      // nomeia o parâmetro `_anterior` e nunca o usa), contra o invariante
      // que este módulo inteiro sustenta. Achado na revisão independente.
      const resposta = await acao(ESTADO_CPF_INICIAL, dados);
      setEstado(resposta ?? { erro: 'O servidor não respondeu nada.', tentativa: Date.now() });
    } catch {
      setEstado({
        erro:
          'A requisição não chegou ao servidor: a conexão falhou no caminho. Confira a internet e ' +
          'tente de novo — nada foi registrado.',
        tentativa: Date.now(),
      });
    }
    setEnviando(false);
  }

  if (!cpfMascarado) {
    return (
      // Dentro do valor da linha (500 em text-1): a frase sai no tom fraco,
      // porque diz por que não há número, e não é o número.
      <span className="font-normal text-fx-text-2">
        {cadastroRestrito
          ? 'Registrado no cadastro de origem, que o seu perfil não abre.'
          : temCadastro
            ? 'O cadastro de origem não informou o CPF.'
            : 'Esta empresa não tem cadastro de origem, então não há CPF de representante registrado.'}
      </span>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="tabular-nums text-fx-text-1" aria-live="polite">
          {estado.cpf ?? cpfMascarado}
        </span>

        {revelavel ? (
          /* O rótulo muda depois da primeira revelação: "Revelar" num número
             já visível manda clicar para ver o que já se vê. */
          <Botao
            type="button"
            variante="neutro"
            tamanho="md"
            onClick={pedir}
            carregando={enviando}
            rotuloCarregando="Registrando a leitura"
          >
            <Eye className="h-4 w-4" aria-hidden="true" />
            {estado.cpf ? 'Revelar de novo' : 'Revelar CPF'}
          </Botao>
        ) : (
          <span
            className="inline-flex items-center gap-1.5 text-[12px] font-normal leading-4 text-fx-text-2"
            title="Ver o número inteiro depende da permissão de documento sensível"
          >
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            Número inteiro restrito ao seu perfil
          </span>
        )}
      </div>

      {revelavel && !estado.cpf && !estado.erro ? (
        <p className={`font-normal ${NOTA}`}>
          Abrir o número inteiro fica registrado na trilha de auditoria, com o seu nome e a data.
        </p>
      ) : null}

      {estado.cpf ? (
        <p className={`font-normal ${NOTA}`}>
          Leitura registrada na trilha. O número desaparece quando esta página for recarregada.
        </p>
      ) : null}

      {estado.erro ? (
        // `key` pela tentativa: duas recusas iguais seguidas remontam o aviso,
        // e é a remontagem que faz o leitor de tela anunciar a segunda.
        <Aviso key={estado.tentativa} tom="erro" urgente>
          {estado.erro}
        </Aviso>
      ) : null}
    </div>
  );
}
