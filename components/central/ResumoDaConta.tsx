import * as React from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import type { ResumoDaCentral } from '@/lib/central/resumo';

export type ResumoDaContaProps = {
  resumo: ResumoDaCentral;
};

/**
 * Tela inicial da Central: o resumo da conta da seção 5.1.
 *
 * ---------------------------------------------------------------------------
 * Por que esta tela não é uma grade de cartões
 * ---------------------------------------------------------------------------
 * A seção 5.1 lista sete blocos, e o reflexo seria sete cartões iguais — seis
 * deles vazios, porque faturamento, implantação, acesso ao produto e chamados
 * nascem nas fases 5 e 6. Seis caixas vazias de tamanho igual dizem "o sistema
 * está quebrado"; a verdade é "esta parte ainda não existe", e as duas leituras
 * precisam ser distinguíveis de relance.
 *
 * Então a página é uma ordem de leitura, do que exige ação para o que é só
 * informação:
 *
 *  1. **a situação da conta** como manchete, porque é a pergunta que traz a
 *     pessoa aqui, e o motivo escrito quando a conta está suspensa ou
 *     encerrada — é o único lugar onde a empresa lê esse motivo;
 *  2. **o que exige ação** logo abaixo, em aviso, com o caminho para resolver
 *     quando ele existe;
 *  3. **o cadastro**, que é a área construída, com a situação da análise;
 *  4. **o que ainda não existe**, no fim, em uma lista discreta de rótulo e
 *     frase, sem número, sem gráfico e sem caixa de tamanho de conteúdo real.
 *
 * Nenhuma linha desta tela mostra dado de exemplo, e nenhum texto promete
 * acesso ao sistema de leilões: ele depende de contrato formalizado e de
 * provisionamento concluído (seção 2 e seção 5.7).
 */
export function ResumoDaConta({ resumo }: ResumoDaContaProps) {
  const { conta, cadastro, acoes, indisponiveis } = resumo;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <header className="space-y-2.5">
        <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl">
          {/* O rótulo do estado é a manchete da página — é a resposta à
              pergunta que trouxe a pessoa. O prefixo existe só para quem ouve
              a tela, que precisa saber do que o título fala. */}
          <span className="sr-only">Situação da conta: </span>
          {conta.rotulo}
        </h1>
        <p className="max-w-prose text-[0.9375rem] text-muted">{conta.descricao}</p>
        {/* Sem etiqueta de estado aqui: ela repetiria, em letra pequena, a
            palavra que já é a manchete. O estado é o título; esta linha é só
            desde quando ele vale. A cor que a etiqueta carregaria está no
            aviso logo abaixo, quando há o que avisar. */}
        <p className="text-[0.8125rem] text-muted">Neste estado desde {conta.desde}.</p>
      </header>

      {conta.motivo ? (
        <Aviso
          tom={conta.status === 'ENCERRADO' ? 'erro' : 'alerta'}
          titulo="O que a Flex Auction registrou"
        >
          <p className="whitespace-pre-line break-words">{conta.motivo}</p>
        </Aviso>
      ) : null}

      {acoes.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">
            Precisa da sua atenção
          </h2>
          {acoes.map((acao) => (
            <Aviso key={acao.chave} tom="alerta" titulo={acao.titulo}>
              <p className="break-words">{acao.descricao}</p>
              {/* O rótulo vem com a ação: um texto fixo aqui mentiria o
                  destino na primeira ação que não for a do cadastro. */}
              {acao.href && acao.rotuloHref ? (
                <p className="mt-1.5">
                  <Link href={acao.href}>{acao.rotuloHref}</Link>
                </p>
              ) : null}
            </Aviso>
          ))}
        </section>
      ) : null}

      {cadastro ? (
        <section className="space-y-3">
          <h2 className="text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">
            Cadastro
          </h2>
          <div className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="space-y-1.5 p-4 sm:p-5">
              <p className="font-medium text-ink">{cadastro.titulo}</p>
              <p className="max-w-prose break-words text-sm text-muted">{cadastro.proximoPasso}</p>
              {cadastro.protocolo ? (
                <p className="text-sm text-muted">
                  Protocolo{' '}
                  <span className="font-medium tabular-nums text-ink">{cadastro.protocolo}</span>
                </p>
              ) : null}
            </div>
            {/* O link acompanha o bloco: quem recebe o bloco tem `cadastro.ler`,
                que é a mesma chave que a tela do cadastro confere (D-278). */}
            <Link
              href="/central/cadastro"
              className="group flex items-center justify-between gap-4 border-t border-line px-4 py-3 text-sm font-medium text-ink transition-colors duration-150 hover:bg-surface-sunken sm:px-5"
            >
              Dados da empresa, documentos e questionário
              <ArrowRight
                className="h-4 w-4 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-ink"
                aria-hidden="true"
              />
            </Link>
          </div>
        </section>
      ) : null}

      {indisponiveis.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">
            Ainda não disponível nesta área
          </h2>
          {/* Lista, e não cartão: o que não tem dado não ocupa o espaço de quem
              tem. Cada item diz o que é e o que falta, e nada aqui vira link
              para rota que não existe. */}
          <dl className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {indisponiveis.map((bloco) => (
              <div
                key={bloco.chave}
                className="grid gap-1 px-4 py-3 sm:grid-cols-[13rem_minmax(0,1fr)] sm:gap-4"
              >
                <dt className="text-[0.8125rem] font-medium text-ink">{bloco.titulo}</dt>
                <dd className="max-w-prose break-words text-[0.8125rem] text-muted">
                  {bloco.motivo}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
    </div>
  );
}
