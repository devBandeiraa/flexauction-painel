'use client';

import * as React from 'react';
import Link from 'next/link';
import { useFormState, useFormStatus } from 'react-dom';
import { Paperclip } from 'lucide-react';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Aviso } from '@/components/ui/Aviso';
import { Botao, classesBotao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Radio } from '@/components/ui/Radio';
import { Selecao } from '@/components/ui/Selecao';
import {
  CAMPOS_CHAMADO,
  ESTADO_ABERTURA_INICIAL,
  MAX_ANEXOS_POR_ENVIO,
  type EstadoAbertura,
} from '@/lib/suporte/chamado-tipos';
import {
  APOIO_PRIORIDADE,
  CATEGORIAS_TICKET,
  LIMITES,
  PRIORIDADES_TICKET,
  ROTULO_CATEGORIA,
  ROTULO_PRIORIDADE,
} from '@/lib/suporte/estados';

export type SuporteAberturaProps = {
  acaoAbrir: (anterior: EstadoAbertura, dados: FormData) => Promise<EstadoAbertura>;
  tokenCsrf: string;
  /** Formatos que o servidor aceita, em texto para a pessoa. */
  formatosAceitos: string;
  /** Teto de tamanho por arquivo, já legível. */
  tamanhoMaximo: string;
};

const OPCOES_CATEGORIA = CATEGORIAS_TICKET.map((chave) => ({
  valor: chave,
  rotulo: ROTULO_CATEGORIA[chave].titulo,
}));

function BotaoEnviar() {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" tamanho="lg" carregando={pending}>
      Abrir chamado
    </Botao>
  );
}

/**
 * Abertura de chamado (seção 5.8, primeiro item; tarefa 6.11).
 *
 * Uma página inteira, e não um diálogo sobre a lista: descrever um problema é
 * tarefa de escrever, não de confirmar — e a pessoa precisa de espaço, de poder
 * reler o que digitou e de voltar à lista sem perder o texto. Modal como
 * primeira ideia é o reflexo que esta tela recusa.
 *
 * A ordem dos campos é a ordem da conversa: do que se trata, o que aconteceu,
 * o quanto urge, e a evidência. A urgência vem **depois** da descrição de
 * propósito: quem acabou de escrever o problema escolhe o degrau com mais
 * honestidade do que quem ainda não o formulou.
 *
 * A urgência é `radio` e não `select`: são quatro opções, cada uma com uma
 * frase que diz o que ela significa, e `select` esconderia justamente a frase
 * que evita todo chamado nascer crítico.
 */
export function SuporteAbertura({
  acaoAbrir,
  tokenCsrf,
  formatosAceitos,
  tamanhoMaximo,
}: SuporteAberturaProps) {
  const [estado, abrir] = useFormState(acaoAbrir, ESTADO_ABERTURA_INICIAL);
  const formulario = React.useRef<HTMLFormElement>(null);

  const temRecusa = Boolean(estado.erro) || Boolean(estado.campos);

  React.useEffect(() => {
    if (!estado.tentativa || !temRecusa) return;
    const invalido = formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    invalido?.focus();
  }, [estado.tentativa, temRecusa]);

  const campos = estado.campos ?? {};
  const valor = (nome: string) => estado.valores?.[nome] ?? '';

  // Chamado aberto: a tela deixa de ser formulário e passa a ser recibo. Manter
  // os campos preenchidos ao lado de "recebemos" convida a mandar o mesmo
  // chamado de novo, e protocolo repetido é o que mais atrasa uma fila.
  if (estado.aberto) {
    return (
      <div className="space-y-6">
        <Aviso tom="sucesso" urgente titulo={`Chamado ${estado.aberto.codigo} aberto`}>
          <p>
            Recebemos o seu chamado. A nossa equipe assume o atendimento e responde no próprio
            chamado — você acompanha tudo por lá, e recebe aviso por e-mail a cada resposta.
          </p>
        </Aviso>
        <div className="flex flex-wrap gap-3">
          <Link
            href={`/central/suporte/${estado.aberto.id}`}
            className={classesBotao({ tamanho: 'lg' })}
          >
            Ver o chamado
          </Link>
          <Link
            href="/central/suporte"
            className={classesBotao({ variante: 'neutro', tamanho: 'lg' })}
          >
            Voltar para a lista
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form ref={formulario} action={abrir} className="space-y-7" noValidate>
      <input type="hidden" name="_csrf" value={tokenCsrf} />

      {estado.erro ? (
        <Aviso tom="erro" urgente titulo="Não foi possível abrir o chamado">
          <p>{estado.erro}</p>
        </Aviso>
      ) : null}

      <Selecao
        id="chamado-categoria"
        name={CAMPOS_CHAMADO.categoria}
        rotulo="Do que se trata"
        vazio="Escolha a categoria"
        opcoes={OPCOES_CATEGORIA}
        defaultValue={valor(CAMPOS_CHAMADO.categoria)}
        erro={campos[CAMPOS_CHAMADO.categoria]}
        ajuda="A categoria decide qual equipe da Flex recebe o chamado primeiro."
        required
      />

      <Campo
        id="chamado-assunto"
        name={CAMPOS_CHAMADO.assunto}
        rotulo="Assunto"
        ajuda="Uma linha que resuma o caso. É o que aparece na lista e na nossa fila."
        maxLength={LIMITES.assuntoMax}
        defaultValue={valor(CAMPOS_CHAMADO.assunto)}
        erro={campos[CAMPOS_CHAMADO.assunto]}
        autoComplete="off"
        required
      />

      <AreaTexto
        id="chamado-descricao"
        name={CAMPOS_CHAMADO.descricao}
        rotulo="O que aconteceu"
        ajuda="Conte o que você esperava, o que aconteceu e, se der, em que tela e a que hora. Quanto mais específico, menos vai e volta."
        rows={7}
        limite={LIMITES.descricaoMax}
        maxLength={LIMITES.descricaoMax}
        defaultValue={valor(CAMPOS_CHAMADO.descricao)}
        erro={campos[CAMPOS_CHAMADO.descricao]}
        required
      />

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-ink">Qual é a urgência</legend>
        <p className="max-w-[58ch] text-sm leading-relaxed text-muted">
          A sua escolha fica registrada. A classificação final é da nossa equipe, que pode ajustar
          o nível depois de ler o caso — e o seu pedido continua visível no chamado.
        </p>

        {campos[CAMPOS_CHAMADO.prioridade] ? (
          <p
            id="chamado-prioridade-erro"
            className="text-sm font-medium text-danger"
            role="alert"
          >
            {campos[CAMPOS_CHAMADO.prioridade]}
          </p>
        ) : null}

        <div className="space-y-3 pt-1">
          {PRIORIDADES_TICKET.map((nivel) => (
            <Radio
              key={nivel}
              id={`chamado-prioridade-${nivel.toLowerCase()}`}
              name={CAMPOS_CHAMADO.prioridade}
              value={nivel}
              defaultChecked={valor(CAMPOS_CHAMADO.prioridade) === nivel}
              aria-invalid={campos[CAMPOS_CHAMADO.prioridade] ? true : undefined}
              aria-describedby={
                campos[CAMPOS_CHAMADO.prioridade] ? 'chamado-prioridade-erro' : undefined
              }
            >
              <span className="text-[0.9375rem] font-medium text-ink">
                {ROTULO_PRIORIDADE[nivel]}
              </span>
              <span className="mt-0.5 block text-sm leading-relaxed text-muted">
                {APOIO_PRIORIDADE[nivel]}
              </span>
            </Radio>
          ))}
        </div>
      </fieldset>

      <div className="space-y-2">
        <label
          htmlFor="chamado-anexos"
          className="flex items-center gap-2 text-sm font-medium text-ink"
        >
          <Paperclip className="h-4 w-4 text-muted" aria-hidden="true" strokeWidth={1.75} />
          Anexos (opcional)
        </label>
        <p id="chamado-anexos-ajuda" className="max-w-[58ch] text-sm leading-relaxed text-muted">
          Print da tela ou arquivo que mostre o problema. Até {MAX_ANEXOS_POR_ENVIO} arquivos,{' '}
          {formatosAceitos}, {tamanhoMaximo} cada. Os arquivos ficam em área privada e só a sua
          empresa e a nossa equipe os abrem.
        </p>
        <input
          id="chamado-anexos"
          name={CAMPOS_CHAMADO.arquivos}
          type="file"
          multiple
          accept="application/pdf,image/jpeg,image/png"
          aria-describedby="chamado-anexos-ajuda"
          className="block w-full cursor-pointer rounded-lg border border-line-strong bg-surface text-sm text-ink-soft transition-colors file:mr-4 file:cursor-pointer file:border-0 file:border-r file:border-line file:bg-surface-sunken file:px-4 file:py-2.5 file:text-sm file:font-medium file:text-navy hover:border-ink/30 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20"
        />
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-6">
        <BotaoEnviar />
        <Link
          href="/central/suporte"
          className={classesBotao({ variante: 'fantasma', tamanho: 'lg' })}
        >
          Cancelar
        </Link>
      </div>
    </form>
  );
}
