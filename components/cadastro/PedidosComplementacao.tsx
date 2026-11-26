'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Check, Paperclip, PenLine } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Botao, classesBotao } from '@/components/ui/Botao';
import { cn } from '@/lib/utils';
import { ESTADO_RESPOSTA_INICIAL, type EstadoResposta } from '@/lib/cadastro/estados';
import type { ComplementacaoVisivel } from '@/lib/cadastro/complementacao';
import { LIMITE_RESPOSTA, type StatusPendencia } from '@/lib/dominio/pendencias';

export type AcaoResposta = (anterior: EstadoResposta, dados: FormData) => Promise<EstadoResposta>;

export type PedidosComplementacaoProps = {
  pedidos: readonly ComplementacaoVisivel[];
  acao: AcaoResposta;
  tokenCsrf: string;
  /** Nome dos campos que a borda do servidor lê. */
  campos: { pendencia: string; mensagem: string };
};

const TOM_STATUS: Record<StatusPendencia, TomEtiqueta> = {
  ABERTA: 'alerta',
  RESPONDIDA: 'informacao',
  RESOLVIDA: 'sucesso',
  CANCELADA: 'neutro',
};

/**
 * Um pedido da lista.
 *
 * O cabeçalho da linha é o que foi pedido, não o estado: quem abre a página
 * depois do e-mail quer ler "Contrato social" antes de "aguardando você". O
 * estado vem logo abaixo, na linha de metadados, como etiqueta — o mesmo
 * componente que o resto da plataforma usa para dizer em que pé está uma linha.
 */
function Pedido({
  pedido,
  acao,
  tokenCsrf,
  campos,
}: {
  pedido: ComplementacaoVisivel;
  acao: AcaoResposta;
  tokenCsrf: string;
  campos: { pendencia: string; mensagem: string };
}) {
  const [estado, setEstado] = React.useState<EstadoResposta>(ESTADO_RESPOSTA_INICIAL);
  const [aberto, setAberto] = React.useState(false);
  const [enviando, setEnviando] = React.useState(false);
  const roteador = useRouter();
  const idForm = `resposta-${pedido.id}`;

  const Icone = pedido.tipo === 'DOCUMENTO' ? Paperclip : PenLine;

  async function responder(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    setEnviando(true);

    const dados = new FormData(evento.currentTarget);
    dados.set('_csrf', tokenCsrf);
    dados.set(campos.pendencia, pedido.id);

    try {
      const resposta = await acao(estado, dados);
      setEstado(resposta ?? { respondido: true, tentativa: Date.now() });
      setEnviando(false);
      // A linha muda de estado no servidor; a tela relê em vez de adivinhar.
      if (!resposta || resposta.respondido) roteador.refresh();
    } catch {
      setEstado({
        pendenciaId: pedido.id,
        erro:
          'Não foi possível registrar a resposta: a conexão falhou antes de chegar ao servidor. ' +
          'Confira a internet e tente de novo.',
        tentativa: Date.now(),
      });
      setEnviando(false);
    }
  }

  return (
    <li className="px-4 py-4 sm:px-5 sm:py-5">
      <div className="flex items-start gap-3">
        <span
          className={cn(
            'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border',
            pedido.aguardaVoce
              ? 'border-warning/25 bg-warning-bg text-warning'
              : 'border-line bg-surface-sunken text-muted',
          )}
        >
          <Icone className="h-4 w-4" aria-hidden="true" />
        </span>

        <div className="min-w-0 flex-1 space-y-2">
          {/* O título fica sozinho na linha, e o estado desce para a linha de
              metadados. Com os dois lado a lado, o nome longo de um tipo de
              documento empurrava a etiqueta para baixo e o nome curto não — a
              lista perdia o alinhamento de uma linha para a outra. */}
          <h3 className="text-[0.9375rem] font-semibold leading-snug text-navy">
            {/* `break-words` porque o nome do tipo de documento é texto do
                catálogo e pode ser longo numa coluna de 320 px. */}
            <span className="break-words">{pedido.documentoPedido ?? pedido.rotuloTipo}</span>
          </h3>

          <p className="max-w-[62ch] whitespace-pre-line break-words text-[0.875rem] leading-relaxed text-ink-soft">
            {pedido.descricao}
          </p>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted">
            <Etiqueta tom={TOM_STATUS[pedido.status]} descricao={pedido.descricaoStatus}>
              {pedido.rotuloStatus}
            </Etiqueta>
            <span>Pedido em {pedido.pedidoEm}</span>
            {pedido.prazoEm ? (
              <span className={pedido.prazoVencido ? 'font-medium text-warning' : undefined}>
                {pedido.prazoVencido ? 'Prazo venceu em' : 'Prazo até'} {pedido.prazoEm}
              </span>
            ) : null}
            {pedido.respondidoEm ? <span>Respondido em {pedido.respondidoEm}</span> : null}
            {pedido.resolvidoEm ? <span>Resolvido em {pedido.resolvidoEm}</span> : null}
          </div>

          {estado.erro && estado.pendenciaId === pedido.id ? (
            <Aviso key={`erro-${estado.tentativa}`} tom="alerta" urgente>
              {estado.erro}
            </Aviso>
          ) : null}

          {pedido.aguardaVoce ? (
            <div className="space-y-3 pt-0.5">
              <div className="flex flex-wrap items-center gap-2">
                {pedido.rota && pedido.rotuloRota ? (
                  <Link
                    href={pedido.rota}
                    className={classesBotao({ variante: 'neutro', tamanho: 'md' })}
                  >
                    {pedido.rotuloRota}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                ) : null}
                <Botao
                  type="button"
                  variante="fantasma"
                  onClick={() => {
                    setAberto((estava) => !estava);
                    // O foco vai para o campo que acabou de aparecer: quem
                    // abriu por teclado não precisa tabular de volta.
                    if (!aberto) {
                      requestAnimationFrame(() =>
                        document.getElementById(`${idForm}-mensagem`)?.focus(),
                      );
                    }
                  }}
                  aria-expanded={aberto}
                  aria-controls={idForm}
                >
                  {/* 'Fechar', e não 'Cancelar': ao lado de um pedido da
                      equipe, 'cancelar' se lê como cancelar o pedido. Este
                      botão só fecha o campo de resposta. */}
                  {aberto ? 'Fechar' : 'Já atendi este pedido'}
                </Botao>
              </div>

              {aberto ? (
                <form
                  id={idForm}
                  onSubmit={responder}
                  noValidate
                  className="animate-fade-up space-y-3 rounded-md border border-line bg-surface-sunken p-3.5"
                >
                  <input type="hidden" name="_csrf" value={tokenCsrf} />
                  <input type="hidden" name={campos.pendencia} value={pedido.id} />
                  <AreaTexto
                    id={`${idForm}-mensagem`}
                    name={campos.mensagem}
                    rotulo="Quer dizer alguma coisa à nossa equipe? (opcional)"
                    ajuda={
                      pedido.tipo === 'DOCUMENTO'
                        ? 'Anexe o arquivo pelo botão acima e, se ajudar, explique aqui o que foi enviado.'
                        : 'Conte onde a informação foi preenchida ou escreva a resposta aqui mesmo.'
                    }
                    limite={LIMITE_RESPOSTA}
                    rows={3}
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    <Botao
                      type="submit"
                      carregando={enviando}
                      rotuloCarregando="Registrando a resposta"
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      Avisar que atendi
                    </Botao>
                    <p className="max-w-[40ch] text-xs leading-relaxed text-muted">
                      O pedido sai da sua lista de tarefas e vai para conferência da nossa equipe.
                    </p>
                  </div>
                </form>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/**
 * Os pedidos de complementação que a equipe abriu (seção 4.6, último item).
 *
 * Três decisões de desenho:
 *
 *  * **lista dividida, não um cartão por item.** Os pedidos são do mesmo tipo e
 *    variam só em texto e estado; cartões iguais em grade transformariam uma
 *    lista de tarefas em mosaico, e dentro do cartão da página seriam cartão
 *    aninhado;
 *  * **o que espera a pessoa vem primeiro, e o já resolvido continua visível.**
 *    Esconder o que foi resolvido faz quem anexou o arquivo ontem achar que o
 *    pedido se perdeu — o custo disso é uma ligação para a equipe;
 *  * **responder é um ato explícito, não um efeito colateral do upload.** A
 *    pessoa pode ter anexado o arquivo errado; quem diz "atendi" é ela, e a
 *    equipe confere. Por isso o botão abre um campo opcional em vez de mandar
 *    direto: é a chance de explicar o que foi feito.
 */
export function PedidosComplementacao({
  pedidos,
  acao,
  tokenCsrf,
  campos,
}: PedidosComplementacaoProps) {
  if (pedidos.length === 0) return null;

  const aguardando = pedidos.filter((pedido) => pedido.aguardaVoce).length;

  return (
    <section aria-labelledby="titulo-pedidos" className="space-y-3">
      <div className="space-y-1">
        <h2
          id="titulo-pedidos"
          className="font-display text-base font-semibold tracking-[-0.01em] text-navy"
        >
          {aguardando > 0 ? 'A nossa equipe precisa de você' : 'Pedidos da análise'}
        </h2>
        <p className="max-w-[58ch] text-[0.8125rem] leading-relaxed text-muted">
          {aguardando === 0
            ? 'Nada pendente com você agora. O histórico dos pedidos fica aqui.'
            : aguardando === 1
              ? 'Há um pedido esperando por você. A análise continua assim que ele for atendido.'
              : `Há ${aguardando} pedidos esperando por você. A análise continua assim que forem atendidos.`}
        </p>
      </div>

      <ul
        className={cn(
          'divide-y divide-line overflow-hidden rounded-lg border bg-surface',
          aguardando > 0
            ? 'border-warning/30 shadow-[0_1px_3px_rgba(16,24,40,0.05)]'
            : 'border-line',
        )}
      >
        {pedidos.map((pedido) => (
          <Pedido
            key={pedido.id}
            pedido={pedido}
            acao={acao}
            tokenCsrf={tokenCsrf}
            campos={campos}
          />
        ))}
      </ul>
    </section>
  );
}
