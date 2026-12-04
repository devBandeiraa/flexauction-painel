'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { Selecao } from '@/components/ui/Selecao';
import type { TomEtiqueta } from '@/components/ui/Etiqueta';
import {
  CAMPO_FATURA,
  ESTADO_COBRANCA_INICIAL,
  type EstadoCobranca,
  type FaturaNaTela,
} from '@/lib/financeiro/cobranca-tipos';
import type { StatusFatura } from '@/lib/dominio/financeiro';
import { cn } from '@/lib/utils';
import { CARTAO_LATERAL, CARTAO_LATERAL_TITULO, LINK, NOTA, TEXTO_APOIO } from './estilo';

export type AcaoFatura = (anterior: EstadoCobranca, dados: FormData) => Promise<EstadoCobranca>;

const TOM_DO_STATUS: Record<StatusFatura, TomEtiqueta> = {
  RASCUNHO: 'neutro',
  ABERTA: 'informacao',
  EM_PROCESSAMENTO: 'informacao',
  PAGA: 'sucesso',
  VENCIDA: 'erro',
  ESTORNADA: 'alerta',
  CANCELADA: 'neutro',
};

/** Os destinos que exigem motivo, e que por isso abrem o campo. */
const EXIGEM_MOTIVO: readonly string[] = ['CANCELADA', 'ESTORNADA'];

/**
 * As faturas da cobrança, na tela do contrato (seções 5.5 e 7; tarefa 5.4).
 *
 * ---------------------------------------------------------------------------
 * Um ato por vez, e o número antes do clique
 * ---------------------------------------------------------------------------
 * Emitir fatura cria dívida de uma empresa. Então o cartão diz **qual
 * competência** vai ser cobrada e **quanto** ela soma antes de oferecer o
 * botão, e quando não é possível emitir ele mostra a frase do impedimento no
 * lugar do botão — botão desabilitado sem explicação faz a pessoa clicar de
 * novo esperando que funcione.
 *
 * A mudança de estado é por fatura, e o seletor de cada linha só oferece os
 * destinos que o mapa da seção 7 permite a partir do estado dela, menos "paga":
 * paga é consequência de pagamento registrado, e oferecer a opção seria
 * convidar a apagar dívida por digitação. O campo de motivo aparece só nos
 * destinos que o exigem — cancelamento e estorno.
 *
 * Uma fatura aberta por vez no formulário: a linha clicada abre o seu seletor e
 * fecha o das outras. Vinte formulários abertos ao mesmo tempo é a tela que
 * produz transição na fatura errada.
 */
export function FaturasDoContrato({
  contratoId,
  assinaturaId,
  faturas,
  competenciaAFaturar,
  impedimentoDaEmissao,
  tokenCsrf,
  podeEditar,
  acoes,
}: {
  contratoId: string;
  /** Nulo quando o contrato ainda não tem cobrança: sem ela não há fatura. */
  assinaturaId: string | null;
  faturas: FaturaNaTela[];
  competenciaAFaturar: string | null;
  impedimentoDaEmissao: string | null;
  tokenCsrf: string;
  /** `financeiro.editar`. Sem ela o bloco fica em leitura e diz o que falta. */
  podeEditar: boolean;
  acoes: { emitir: AcaoFatura; mudarEstado: AcaoFatura };
}) {
  const [estado, setEstado] = React.useState<EstadoCobranca>(ESTADO_COBRANCA_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const [emFoco, setEmFoco] = React.useState<string | null>(null);
  const [destino, setDestino] = React.useState('');
  const roteador = useRouter();

  // Depois de gravar, o estado da fatura mudou e o destino escolhido já não
  // existe no mapa novo: deixá-lo selecionado ofereceria transição recusada.
  const assinaturaDosDados = faturas.map((fatura) => fatura.status).join('|');
  React.useEffect(() => {
    setDestino('');
    setEmFoco(null);
  }, [assinaturaDosDados]);

  async function enviar(evento: React.FormEvent<HTMLFormElement>, acao: AcaoFatura) {
    evento.preventDefault();
    if (enviando) return;
    setEnviando(true);

    const dados = new FormData(evento.currentTarget);
    dados.set('_csrf', tokenCsrf);
    dados.set(CAMPO_FATURA.contrato, contratoId);
    if (assinaturaId) dados.set(CAMPO_FATURA.assinatura, assinaturaId);

    try {
      const resposta = await acao(estado, dados);
      setEstado(resposta ?? { salvo: true, tentativa: Date.now() });
      setEnviando(false);
      // Relê também na recusa: recusa aqui costuma ser tela velha.
      roteador.refresh();
    } catch {
      setEstado({
        erro:
          'A resposta não chegou: a conexão falhou no caminho, ou o servidor recusou a gravação. ' +
          'Recarregue a página para ver em que pé a fatura está antes de tentar de novo.',
        tentativa: Date.now(),
      });
      setEnviando(false);
    }
  }

  if (!assinaturaId) return null;

  return (
    <section className={CARTAO_LATERAL}>
      <div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h2 className={CARTAO_LATERAL_TITULO}>Faturas</h2>
          <span className="text-[12px] leading-4 tabular-nums text-fx-text-2">
            {faturas.length === 0
              ? 'nenhuma emitida'
              : `${faturas.length} ${faturas.length === 1 ? 'emitida' : 'emitidas'}`}
          </span>
        </div>

        <p className={cn('mt-0.5 max-w-[46ch]', NOTA)}>
          Cada fatura cobra a competência do ciclo, com as linhas do contrato aceito. A empresa vê a
          fatura na Central assim que ela é emitida.
        </p>
      </div>

      {estado.erro ? (
        <div>
          <Aviso tom="erro" urgente>
            {estado.erro}
          </Aviso>
        </div>
      ) : null}
      {estado.salvo ? (
        <div>
          <Aviso tom="sucesso" urgente>
            {estado.observacao ?? 'Pronto: a fatura foi atualizada.'}
          </Aviso>
        </div>
      ) : null}

      {faturas.length === 0 ? (
        <p className={cn('max-w-[46ch] border-t border-fx-border pt-3', TEXTO_APOIO)}>
          Nenhuma fatura emitida nesta cobrança.
        </p>
      ) : (
        <ul className="divide-y divide-fx-border border-t border-fx-border">
          {faturas.map((fatura) => (
            <li key={fatura.id} className="py-3">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <span className="text-[13px] font-semibold leading-[18px] tabular-nums text-fx-text-1">
                  {fatura.competencia}
                </span>
                <Etiqueta tom={TOM_DO_STATUS[fatura.status]} descricao="Situação desta fatura">
                  {fatura.statusRotulo}
                </Etiqueta>
                <span className="ml-auto shrink-0 text-[13px] font-bold leading-[18px] tabular-nums text-fx-text-1">
                  {fatura.valor}
                </span>
              </div>
              <p className={cn('mt-1', NOTA)}>
                Vence em {fatura.vencimentoEm}
                {fatura.valorPago ? ` · ${fatura.valorPago} recebidos` : ''} ·{' '}
                <span className="break-all">{fatura.numero}</span>
              </p>
              {fatura.observacao ? (
                <p className={cn('mt-1 max-w-[46ch] break-words', NOTA)}>
                  {fatura.observacao}
                </p>
              ) : null}

              {podeEditar && fatura.destinos.length > 0 ? (
                emFoco === fatura.id ? (
                  <form
                    className="mt-2.5 space-y-2.5"
                    onSubmit={(evento) => void enviar(evento, acoes.mudarEstado)}
                  >
                    <input type="hidden" name={CAMPO_FATURA.fatura} value={fatura.id} />
                    <Selecao
                      id={`fatura-status-${fatura.id}`}
                      name={CAMPO_FATURA.status}
                      rotulo="Mudar o estado para"
                      opcoes={fatura.destinos.map((opcao) => ({
                        valor: opcao.valor,
                        rotulo: opcao.rotulo,
                      }))}
                      vazio="Escolha…"
                      value={destino}
                      onChange={(evento) => setDestino(evento.target.value)}
                      required
                    />
                    {EXIGEM_MOTIVO.includes(destino) ? (
                      <Campo
                        id={`fatura-motivo-${fatura.id}`}
                        name={CAMPO_FATURA.motivo}
                        rotulo={destino === 'ESTORNADA' ? 'Motivo do estorno' : 'Motivo do cancelamento'}
                        required
                        erro={estado.campos?.[CAMPO_FATURA.motivo] ?? null}
                        ajuda="Fica na fatura e na trilha, e é o que explica a decisão depois."
                      />
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                      <Botao type="submit" variante="navy" disabled={enviando}>
                        {enviando ? 'Gravando…' : 'Mudar o estado'}
                      </Botao>
                      <Botao
                        type="button"
                        variante="neutro"
                        onClick={() => {
                          setEmFoco(null);
                          setDestino('');
                        }}
                      >
                        Cancelar
                      </Botao>
                    </div>
                  </form>
                ) : (
                  <button
                    type="button"
                    className={cn(LINK, 'inline-flex min-h-9 items-center text-[12px] leading-4')}
                    onClick={() => {
                      setEmFoco(fatura.id);
                      setDestino('');
                    }}
                  >
                    Mudar o estado desta fatura
                  </button>
                )
              ) : null}

              {fatura.itens.length > 0 ? (
                <ul className="mt-2 space-y-0.5">
                  {fatura.itens.map((item, indice) => (
                    <li
                      key={`${fatura.id}-${indice}`}
                      className="flex items-baseline justify-between gap-3 text-[12px] leading-[18px]"
                    >
                      <span className="min-w-0 flex-1 break-words text-fx-text-2">
                        {item.descricao}
                        {item.quantidade > 1 ? ` · ${item.quantidade}×` : ''}
                      </span>
                      <span className="shrink-0 tabular-nums text-fx-text-1">
                        {item.abate ? `− ${item.valor}` : item.valor}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {!podeEditar ? (
        <p className={cn('border-t border-fx-border pt-3', NOTA)}>
          O seu perfil vê as faturas e não as altera. Para emitir ou mudar o estado de uma fatura,
          peça a um administrador master a permissão de editar o financeiro.
        </p>
      ) : impedimentoDaEmissao ? (
        <p className={cn('max-w-[46ch] border-t border-fx-border pt-3', NOTA)}>
          {impedimentoDaEmissao}
        </p>
      ) : competenciaAFaturar ? (
        <form
          className="border-t border-fx-border pt-3"
          onSubmit={(evento) => void enviar(evento, acoes.emitir)}
        >
          <p className={cn('mb-2 max-w-[46ch]', NOTA)}>
            A próxima emissão cobra a competência{' '}
            <strong className="font-semibold tabular-nums text-fx-text-1">
              {competenciaAFaturar}
            </strong>
            .
          </p>
          <Botao type="submit" largura="cheia" disabled={enviando}>
            {enviando ? 'Emitindo…' : `Emitir a fatura de ${competenciaAFaturar}`}
          </Botao>
        </form>
      ) : null}
    </section>
  );
}
