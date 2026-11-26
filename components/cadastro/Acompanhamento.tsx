import * as React from 'react';
import Link from 'next/link';
import { FileText, ListChecks, Paperclip } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { Protocolo } from './Protocolo';
import type { VisaoAcompanhamento } from '@/lib/cadastro/visao-revisao';
import type { StatusLead } from '@/lib/dominio/lead-status';

const TOM_STATUS: Record<StatusLead, TomEtiqueta> = {
  RASCUNHO: 'neutro',
  ENVIADO: 'informacao',
  EM_ANALISE: 'informacao',
  AGUARDANDO_DOCUMENTOS: 'alerta',
  QUALIFICADO: 'informacao',
  REUNIAO: 'informacao',
  PROPOSTA: 'informacao',
  NEGOCIACAO: 'informacao',
  GANHO: 'sucesso',
  PERDIDO: 'erro',
  ARQUIVADO: 'neutro',
};

export type AcompanhamentoProps = {
  visao: VisaoAcompanhamento;
  /** Para onde levam os links de leitura do que foi enviado. */
  rotas: { revisao: string; documentos: string; questionario: string };
  /**
   * Os pedidos de complementação da equipe, já na visão pública (seção 4.6).
   * A lista desenha a si mesma e devolve `null` quando está vazia.
   */
  pedidos?: React.ReactNode;
  /** `true` quando algum pedido espera uma ação da pessoa. */
  temPedidoAberto?: boolean;
};

function Atalho({
  href,
  Icone,
  children,
}: {
  href: string;
  Icone: typeof FileText;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-2.5 rounded-md border border-line bg-surface px-3.5 py-3 text-[0.8125rem] font-medium text-ink-soft transition-[border-color,color,box-shadow] duration-150 ease-out hover:border-ink/20 hover:text-ink hover:shadow-[0_1px_3px_rgba(16,24,40,0.06)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15"
    >
      <Icone className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
      {children}
    </Link>
  );
}

/**
 * A situação do cadastro para o interessado (seção 4.6, terceiro item).
 *
 * É a mesma tela que confirma o envio e que acompanha o andamento depois, e não
 * duas: no instante em que o cadastro sai, o que a pessoa precisa é do
 * protocolo e da situação — exatamente o que ela volta para ver na semana
 * seguinte. Uma tela de "pronto!" separada seria vista uma vez e viraria dívida.
 *
 * O protocolo é o maior elemento da página porque é o único dado que a pessoa
 * vai precisar repetir fora dela. Não há barra de progresso: o andamento real
 * tem desvios (pedido de documento volta para análise), e uma barra que anda só
 * para frente mentiria sobre isso. O que existe é o status de hoje, em texto,
 * com o que acontece a seguir.
 */
export function Acompanhamento({
  visao,
  rotas,
  pedidos,
  temPedidoAberto,
}: AcompanhamentoProps) {
  return (
    <div className="space-y-7">
      <header className="space-y-2">
        <h1 className="font-display text-xl font-semibold tracking-[-0.015em] text-navy sm:text-2xl">
          {visao.titulo}
        </h1>
        <p className="max-w-[58ch] text-sm leading-relaxed text-muted">
          {visao.razaoSocial} · CNPJ {visao.cnpj}
        </p>
      </header>

      {/* Quando há pedido esperando, ele vem antes do protocolo: a pessoa abriu
          esta página por causa do e-mail "precisamos de mais uma coisa", e a
          tarefa dela é atender o pedido. O protocolo é dado de referência, que
          ela consulta raramente — e continua logo abaixo. */}
      {temPedidoAberto ? pedidos : null}

      <section className="rounded-lg border border-line bg-surface p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)] sm:p-6">
        {visao.protocolo ? (
          <>
            <h2 className="text-xs font-medium uppercase tracking-[0.08em] text-muted">
              Protocolo
            </h2>
            <div className="mt-2.5">
              <Protocolo numero={visao.protocolo} />
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-muted">
              Guarde este número: é por ele que a nossa equipe acha o seu cadastro.
              {visao.enviadoEm ? ` Enviado em ${visao.enviadoEm}.` : ''}
            </p>
          </>
        ) : (
          // Cadastro fora de rascunho e sem protocolo não deveria existir, e
          // mesmo assim a tela não finge um número: ela diz como achar o
          // cadastro sem ele.
          <p className="text-sm leading-relaxed text-ink-soft">
            Este cadastro não tem número de protocolo. Nossa equipe localiza pelo CNPJ da empresa.
          </p>
        )}

        <hr className="my-5 border-line" />

        <h2 className="text-xs font-medium uppercase tracking-[0.08em] text-muted">Situação</h2>
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <Etiqueta tom={TOM_STATUS[visao.status]} descricao={visao.descricaoStatus}>
            {visao.statusPublico}
          </Etiqueta>
          <p className="text-[0.9375rem] leading-relaxed text-ink">{visao.descricaoStatus}</p>
        </div>
        <p className="mt-2.5 max-w-[62ch] text-[0.8125rem] leading-relaxed text-ink-soft">
          {visao.proximoPasso}
        </p>
      </section>

      {/* Já respondido ou já encerrado, a lista desce para depois da situação:
          vira histórico, e histórico não disputa espaço com o que está em
          andamento. */}
      {temPedidoAberto ? null : pedidos}

      {/* O aviso só aparece quando o status diz "aguardando" e a lista de
          pedidos está vazia — pendência registrada fora da Central, por
          exemplo. Com a lista preenchida ele seria a mesma notícia duas vezes,
          e a lista diz o que falta; o aviso só dizia que algo falta. */}
      {visao.aguardaResposta && !pedidos ? (
        <Aviso tom="alerta" titulo="Há uma pendência com você">
          Enviamos por e-mail o que falta. Você pode anexar o documento pela página de{' '}
          <Link href={rotas.documentos}>documentos do cadastro</Link>.
        </Aviso>
      ) : null}

      {/* Depois da decisão comercial o cadastro sai de "aberto", e os passos
          dele passam a responder com o estado vazio. Então o atalho sai junto:
          link que leva a "nenhum cadastro em aberto" é pior que link nenhum. */}
      {visao.encerrado ? null : (
      <section>
        <h2 className="font-display text-base font-semibold tracking-[-0.01em] text-navy">
          O que você enviou
        </h2>
        <p className="mt-1 max-w-[58ch] text-[0.8125rem] leading-relaxed text-muted">
          Tudo fica em leitura enquanto a análise corre. Para corrigir algum dado, fale com a nossa
          equipe pelo contato do site.
        </p>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
          <Atalho href={rotas.revisao} Icone={FileText}>
            Dados da empresa
          </Atalho>
          <Atalho href={rotas.documentos} Icone={Paperclip}>
            Documentos
          </Atalho>
          <Atalho href={rotas.questionario} Icone={ListChecks}>
            Questionário
          </Atalho>
        </div>
      </section>
      )}
    </div>
  );
}
