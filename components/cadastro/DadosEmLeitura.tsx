import * as React from 'react';
import Link from 'next/link';
import { PencilLine } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { GrupoRevisao } from '@/lib/cadastro/visao-revisao';
import type { ResumoBloco } from '@/lib/cadastro/visao-questionario';

/**
 * Os dados do cadastro em leitura: `dt`/`dd`, sem campo editável.
 *
 * Nasceu dentro de `RevisaoCadastro` e saiu para cá quando os passos da
 * empresa e do questionário passaram a mostrar o que está gravado para quem
 * só lê (perfil sem `cadastro.editar`, e cadastro já enviado). Mesmo desenho
 * nos três lugares de propósito: quem confere o cadastro na revisão reconhece
 * a mesma lista no passo, e manter duas leituras diferentes do mesmo dado é
 * como as telas começam a se contradizer.
 */

/** Título de um bloco, com o caminho opcional de volta ao passo que o corrige. */
export function TituloDeBloco({
  titulo,
  rota,
  acao = 'Corrigir',
  children,
}: {
  titulo: string;
  rota?: string;
  acao?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 className="font-display text-base font-semibold tracking-[-0.01em] text-navy">
        {titulo}
      </h2>
      {rota ? (
        <Link
          href={rota}
          className="inline-flex items-center gap-1.5 rounded-sm text-[0.8125rem] font-medium text-coral-text underline-offset-4 transition-colors hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15"
        >
          <PencilLine className="h-3.5 w-3.5" aria-hidden="true" />
          {acao}
          <span className="sr-only"> {titulo.toLowerCase()}</span>
        </Link>
      ) : null}
      {children}
    </div>
  );
}

/** `dt`/`dd` do bloco: rótulo acima no celular, duas colunas a partir de `sm`. */
export function LinhaDeDado({ rotulo, valor }: { rotulo: string; valor: string | null }) {
  // String vazia é ausência: `cpfMascarado` devolve '' para dado fora de
  // formato, e `valor ?? ...` sozinho deixaria a célula em branco — que a
  // pessoa lê como "a tela quebrou", não como "não informado".
  const texto = valor === null || valor === '' ? null : valor;
  return (
    <div className="py-3 sm:grid sm:grid-cols-[13rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-[0.8125rem] leading-relaxed text-muted">{rotulo}</dt>
      <dd
        className={cn(
          'mt-0.5 text-[0.9375rem] leading-relaxed sm:mt-0',
          // Quebra no meio da palavra só onde precisa: e-mail comprido e URL
          // sem espaço são o que estoura a coluna em 320px.
          texto ? 'break-words text-ink' : 'text-muted',
        )}
      >
        {texto ?? 'Não informado'}
      </dd>
    </div>
  );
}

/**
 * Os grupos de dados cadastrais em leitura.
 *
 * `rotas` liga o link "Corrigir" de cada bloco; sem ele a lista é só leitura —
 * é o caso de quem não pode editar, para quem um link de correção seria um
 * convite a uma recusa.
 */
export function GruposEmLeitura({
  grupos,
  rotas = false,
}: {
  grupos: readonly GrupoRevisao[];
  rotas?: boolean;
}) {
  return (
    <div className="space-y-8">
      {grupos.map((grupo) => (
        <section key={grupo.chave}>
          <TituloDeBloco titulo={grupo.titulo} rota={rotas ? grupo.rota : undefined} />
          <dl className="mt-2 divide-y divide-line border-y border-line">
            {grupo.itens.map((item) => (
              <LinhaDeDado key={item.rotulo} rotulo={item.rotulo} valor={item.valor} />
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

/**
 * As respostas do questionário em leitura, as quatro partes de uma vez.
 *
 * Uma parte por vez é desenho de formulário: sem campos para preencher, trocar
 * de parte não teria para que servir, e a pessoa que quer conferir o que a
 * empresa respondeu teria de passear por quatro telas.
 */
export function RespostasEmLeitura({ blocos }: { blocos: readonly ResumoBloco[] }) {
  const respondidas = blocos.reduce((soma, bloco) => soma + bloco.respondidas, 0);

  if (respondidas === 0) {
    return (
      <p className="border-y border-line py-3 text-[0.9375rem] leading-relaxed text-muted">
        Nenhuma pergunta respondida ainda. Quando o administrador da sua empresa responder, as
        respostas aparecem aqui.
      </p>
    );
  }

  return (
    <div className="space-y-8">
      {blocos.map((bloco) => (
        <section key={bloco.chave}>
          <TituloDeBloco titulo={bloco.rotulo}>
            <p className="text-[0.8125rem] text-muted">
              {bloco.respondidas} de {bloco.total} respondidas
            </p>
          </TituloDeBloco>
          <dl className="mt-2 divide-y divide-line border-y border-line">
            {bloco.perguntas.map((item) => (
              <LinhaDeDado
                key={item.pergunta.chave}
                rotulo={item.pergunta.rotulo}
                valor={item.resumo}
              />
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
