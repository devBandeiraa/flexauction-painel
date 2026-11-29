import Link from 'next/link';
import { LifeBuoy } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { classesBotao } from '@/components/ui/Botao';
import type { ChamadoResumido, MeusChamados } from '@/lib/suporte/chamados';
import type { StatusTicket } from '@/lib/suporte/estados';

export type SuporteChamadosProps = {
  dados: MeusChamados;
};

/**
 * Tom de cada estado.
 *
 * `AGUARDANDO_CLIENTE` é alerta porque é a vez da empresa: é o único estado em
 * que alguém **daqui** precisa fazer algo. `ABERTO` e `FECHADO` são os dois
 * neutros, e a diferença entre eles — um começou, o outro acabou — está no
 * rótulo, não na cor; pintar "aberto" de amarelo diria que há pendência do
 * cliente quando a bola está com a Flex.
 */
const TOM_STATUS: Record<StatusTicket, TomEtiqueta> = {
  ABERTO: 'neutro',
  EM_ATENDIMENTO: 'informacao',
  AGUARDANDO_CLIENTE: 'alerta',
  RESOLVIDO: 'sucesso',
  FECHADO: 'neutro',
};

/** A linha que diz, em uma frase, em que pé o chamado está. */
function situacao(chamado: ChamadoResumido): string {
  if (chamado.aguardaCliente) {
    return 'A nossa equipe respondeu e espera você. Abra o chamado para responder.';
  }
  if (chamado.status === 'RESOLVIDO') {
    return `Resolvido. Se o problema voltar, responda aqui mesmo e ele reabre.`;
  }
  if (chamado.status === 'FECHADO') {
    return 'Fechado. Para falar deste assunto outra vez, abra um chamado novo.';
  }
  if (chamado.responsavel) {
    return `${chamado.responsavel} está atendendo. Aberto em ${chamado.abertoEm}.`;
  }
  return `Recebido em ${chamado.abertoEm}. A nossa equipe vai assumir o atendimento.`;
}

/**
 * Os chamados da empresa (seção 5.8, segundo item; tarefa 6.11).
 *
 * Uma lista, não um painel de cartões: a pergunta que traz alguém aqui é "o que
 * aconteceu com o meu chamado, e preciso responder algo?", e as duas respostas
 * cabem numa linha por protocolo. O que espera a empresa sobe para o aviso do
 * topo, porque a lista cresce com o tempo e a resposta pendente não pode
 * depender de a pessoa percorrê-la até achar a etiqueta amarela. É o mesmo
 * desenho de "Contratos", e de propósito: duas listas da Central que respondem
 * à mesma pergunta não têm por que se parecer diferente.
 */
export function SuporteChamados({ dados }: SuporteChamadosProps) {
  const esperando = dados.chamados.filter((chamado) => chamado.aguardaCliente);

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div>
          <h1 className="font-display text-xl font-semibold tracking-[-0.015em] text-navy">
            Chamados
          </h1>
          <p className="mt-2 max-w-[58ch] text-sm leading-relaxed text-muted">
            O que a sua empresa pediu ao suporte da Flex Auction, com o protocolo, o estado e quem
            está atendendo. Você acompanha a conversa, responde e anexa evidência no próprio
            chamado.
          </p>
        </div>

        {dados.podeAbrir ? (
          <Link
            href="/central/suporte/novo"
            className={classesBotao({ tamanho: 'lg' })}
          >
            Abrir chamado
          </Link>
        ) : null}
      </div>

      {dados.podeAbrir ? null : (
        <Aviso tom="informacao" titulo="Você acompanha, mas não abre chamado">
          O seu perfil vê os chamados da empresa e não pode abrir nem responder. Quem fala com o
          suporte é o administrador, o financeiro ou o técnico da sua empresa.
        </Aviso>
      )}

      {esperando.length > 0 ? (
        <Aviso
          tom="alerta"
          titulo={
            esperando.length === 1
              ? 'Um chamado aguarda a sua resposta'
              : `${esperando.length} chamados aguardam a sua resposta`
          }
        >
          {/* A frase anterior dizia "o relógio do prazo também [fica parado]".
              Era verdade enquanto não havia relógio nenhum; com o SLA da
              tarefa 6.13, o prazo corre da abertura, sem pausa (D-B42), e a
              frase passou a afirmar à empresa o contrário do que o Painel
              mostra à equipe. Agora ela diz o que é verdade: sem a resposta, o
              atendimento não anda. */}
          <p>Enquanto a sua resposta não chega, o atendimento deste chamado não anda.</p>
          <ul className="mt-2 space-y-1">
            {esperando.map((chamado) => (
              <li key={chamado.id}>
                <Link
                  href={`/central/suporte/${chamado.id}`}
                  className="font-medium underline decoration-warning/40 underline-offset-2 hover:decoration-warning"
                >
                  {chamado.codigo} — {chamado.assunto}
                </Link>
              </li>
            ))}
          </ul>
        </Aviso>
      ) : null}

      {dados.chamados.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-strong bg-surface-sunken/60 px-6 py-10 text-center">
          <LifeBuoy className="mx-auto h-6 w-6 text-muted" aria-hidden="true" strokeWidth={1.5} />
          <p className="mt-3 text-[0.9375rem] font-medium text-ink">Nenhum chamado por aqui</p>
          <p className="mx-auto mt-1.5 max-w-[46ch] text-sm leading-relaxed text-muted">
            {dados.podeAbrir
              ? 'Quando algo não funcionar como devia, ou faltar uma informação, abra um chamado: ele fica registrado aqui com tudo o que foi dito.'
              : 'Quando alguém da sua empresa abrir um chamado no suporte da Flex, ele aparece nesta lista.'}
          </p>
          {dados.podeAbrir ? (
            <Link
              href="/central/suporte/novo"
              className={`${classesBotao({ variante: 'neutro', tamanho: 'md' })} mt-5`}
            >
              Abrir o primeiro chamado
            </Link>
          ) : null}
        </div>
      ) : (
        <ol className="divide-y divide-line">
          {dados.chamados.map((chamado) => (
            <li key={chamado.id} className="py-4 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2">
                <div className="min-w-0">
                  <h2 className="text-[0.9375rem] font-medium text-ink">
                    <Link
                      href={`/central/suporte/${chamado.id}`}
                      className="rounded-sm underline decoration-line-strong underline-offset-[3px] transition-colors hover:text-coral-text hover:decoration-coral/50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20"
                    >
                      <span className="font-mono text-sm tabular-nums">{chamado.codigo}</span>{' '}
                      <span className="break-words">— {chamado.assunto}</span>
                    </Link>
                  </h2>
                  <p className="mt-1 max-w-[62ch] text-sm leading-relaxed text-ink-soft">
                    {situacao(chamado)}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {chamado.categoriaRotulo}
                    {chamado.prioridadeRotulo
                      ? ` · prioridade ${chamado.prioridadeRotulo.toLowerCase()}`
                      : ' · prioridade a definir pela Flex'}
                    {chamado.mensagens > 0
                      ? ` · ${chamado.mensagens} ${chamado.mensagens === 1 ? 'mensagem' : 'mensagens'}`
                      : ''}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-3">
                  <Etiqueta tom={TOM_STATUS[chamado.status]}>{chamado.statusRotulo}</Etiqueta>
                  <Link
                    href={`/central/suporte/${chamado.id}`}
                    className={classesBotao({ variante: 'neutro', tamanho: 'md' })}
                  >
                    {chamado.aguardaCliente ? 'Responder' : 'Abrir'}
                  </Link>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
