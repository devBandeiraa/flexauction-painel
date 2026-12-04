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
  CAMPO_COBRANCA,
  ESTADO_COBRANCA_INICIAL,
  type EstadoCobranca,
  type VisaoDaCobranca,
} from '@/lib/financeiro/cobranca-tipos';
import type { StatusAssinatura } from '@/lib/dominio/financeiro';
import { cn } from '@/lib/utils';
import {
  CARTAO_LATERAL,
  CARTAO_LATERAL_TITULO,
  LINHA_VALOR,
  NOTA,
  TEXTO_APOIO,
} from './estilo';

export type AcaoCobranca = (anterior: EstadoCobranca, dados: FormData) => Promise<EstadoCobranca>;


const TOM_DO_STATUS: Record<StatusAssinatura, TomEtiqueta> = {
  PENDENTE: 'informacao',
  ATIVA: 'sucesso',
  EM_ATRASO: 'alerta',
  SUSPENSA: 'erro',
  CANCELADA: 'neutro',
  ENCERRADA: 'neutro',
};

/**
 * A cobrança do contrato, na coluna de ações da tela do contrato
 * (seções 5.5 e 7; tarefa 5.3).
 *
 * ---------------------------------------------------------------------------
 * Por que o cartão mostra as condições antes de existir cobrança
 * ---------------------------------------------------------------------------
 * Gerar a cobrança é um ato irreversível na prática: a partir dele a empresa
 * tem uma assinatura, e desfazer é cancelar com motivo na trilha. Então o
 * cartão mostra **o que será cobrado** — mensalidade, ritmo, dia — antes do
 * botão. Confirmar sem ver o número é o desenho que produz cobrança errada.
 *
 * O botão nunca cria cobrança ativa: a assinatura nasce pendente, e o texto
 * diz isso antes do clique, não depois. "Ativar" é o segundo gesto, no seletor
 * de estado — e ele só oferece os destinos que o mapa da seção 7 permite a
 * partir do estado atual, porque menu com opção que o servidor recusa ensina
 * errado o que o sistema faz.
 *
 * O motivo aparece **só** quando o destino escolhido é o cancelamento, que é o
 * único que o exige. Campo obrigatório que fica cinza em todos os outros
 * destinos é o que faz a pessoa preencher no automático.
 */
export function CobrancaDoContrato({
  visao,
  tokenCsrf,
  podeEditar,
  acoes,
}: {
  visao: VisaoDaCobranca;
  tokenCsrf: string;
  /** `financeiro.editar`. Sem ela o cartão fica em leitura e diz o que falta. */
  podeEditar: boolean;
  acoes: { criar: AcaoCobranca; mudarEstado: AcaoCobranca };
}) {
  const [estado, setEstado] = React.useState<EstadoCobranca>(ESTADO_COBRANCA_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const [destino, setDestino] = React.useState('');
  const roteador = useRouter();

  // A releitura manda no seletor: depois de gravar, o destino escolhido já não
  // existe no mapa do estado novo, e deixá-lo selecionado ofereceria uma
  // transição que o servidor recusaria.
  React.useEffect(() => {
    setDestino('');
  }, [visao.assinatura?.status]);

  async function enviar(evento: React.FormEvent<HTMLFormElement>, acao: AcaoCobranca) {
    evento.preventDefault();
    if (enviando) return;
    setEnviando(true);

    const dados = new FormData(evento.currentTarget);
    dados.set('_csrf', tokenCsrf);
    dados.set(CAMPO_COBRANCA.contrato, visao.contratoId);

    try {
      const resposta = await acao(estado, dados);
      setEstado(resposta ?? { salvo: true, tentativa: Date.now() });
      setEnviando(false);
      // Relê também na recusa: recusa aqui costuma ser tela velha.
      roteador.refresh();
    } catch {
      setEstado({
        erro:
          'A requisição não chegou ao servidor: a conexão falhou no caminho. Confira a internet e ' +
          'tente de novo — nada foi gravado.',
        tentativa: Date.now(),
      });
      setEnviando(false);
    }
  }

  const assinatura = visao.assinatura;

  return (
    <section className={CARTAO_LATERAL}>
      <div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h2 className={CARTAO_LATERAL_TITULO}>Cobrança</h2>
          {assinatura ? (
            <Etiqueta
              tom={TOM_DO_STATUS[assinatura.status]}
              descricao="Estado da cobrança recorrente deste contrato"
            >
              {assinatura.statusRotulo}
            </Etiqueta>
          ) : (
            <Etiqueta tom="neutro" descricao="Este contrato ainda não gera cobrança">
              Sem cobrança
            </Etiqueta>
          )}
        </div>

        <p className={cn('mt-0.5 max-w-[46ch]', NOTA)}>
          As condições vêm da versão aceita, sem redigitação. Cada ato entra na trilha de auditoria,
          com autor, data, valor anterior e valor novo.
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
            {estado.observacao ?? 'Pronto: a cobrança foi atualizada.'}
          </Aviso>
        </div>
      ) : null}

      {assinatura ? (
        <dl className="text-[13px] leading-[18px]">
          <Linha rotulo="Mensalidade" valor={assinatura.mensalidade} />
          <Linha
            rotulo="Ritmo"
            valor={`${assinatura.periodicidadeRotulo}, dia ${assinatura.diaVencimento}`}
          />
          <Linha
            rotulo="Vigência"
            valor={
              assinatura.fimEm
                ? `${assinatura.inicioEm} a ${assinatura.fimEm}`
                : `desde ${assinatura.inicioEm}`
            }
          />
          <Linha
            rotulo="Próxima competência"
            valor={assinatura.proximaCompetencia ?? 'nenhuma em aberto'}
          />
        </dl>
      ) : visao.condicoes ? (
        <div>
          <dl className="text-[13px] leading-[18px]">
            <Linha rotulo="Mensalidade a cobrar" valor={visao.condicoes.mensalidade} />
            <Linha
              rotulo="Ritmo"
              valor={`${visao.condicoes.periodicidadeRotulo}, dia ${visao.condicoes.diaVencimento}`}
            />
            <Linha
              rotulo="Itens que compõem a mensalidade"
              valor={`${visao.condicoes.quantidadeItensMensais}`}
            />
            {visao.condicoes.totalUnico ? (
              <Linha
                rotulo="Cobranças únicas"
                valor={`${visao.condicoes.quantidadeItensUnicos} · ${visao.condicoes.totalUnico}`}
              />
            ) : null}
          </dl>
          <p className={cn('mt-2', NOTA)}>
            A cobrança nasce <strong className="font-semibold text-fx-text-1">pendente</strong>: nenhuma
            fatura é emitida até alguém ativá-la aqui.
          </p>
        </div>
      ) : (
        <p className={cn('max-w-[46ch] border-t border-fx-border pt-3', TEXTO_APOIO)}>
          {visao.impedimento ??
            'Ainda não é possível derivar as condições de cobrança deste contrato.'}
        </p>
      )}

      {!podeEditar ? (
        <p className={NOTA}>
          O seu perfil vê a cobrança e não a altera. Para gerar ou mudar o estado dela, peça a um
          administrador master a permissão de editar o financeiro.
        </p>
      ) : assinatura ? (
        <form
          className="space-y-3 border-t border-fx-border pt-3"
          onSubmit={(evento) => void enviar(evento, acoes.mudarEstado)}
        >
          <input type="hidden" name={CAMPO_COBRANCA.assinatura} value={assinatura.id} />
          <Selecao
            id="cobranca-status"
            name={CAMPO_COBRANCA.status}
            rotulo="Mudar o estado para"
            opcoes={visao.destinos.map((opcao) => ({
              valor: opcao.valor,
              rotulo: opcao.rotulo,
            }))}
            vazio="Escolha…"
            value={destino}
            onChange={(evento) => setDestino(evento.target.value)}
            required
            ajuda={
              visao.destinos.length === 0
                ? 'Este estado é final: não há transição possível a partir dele.'
                : undefined
            }
            disabled={visao.destinos.length === 0}
          />

          {destino === 'CANCELADA' ? (
            <Campo
              id="cobranca-motivo"
              name={CAMPO_COBRANCA.motivo}
              rotulo="Motivo do cancelamento"
              required
              erro={estado.campos?.[CAMPO_COBRANCA.motivo] ?? null}
              ajuda="Fica na trilha e é o que explica a decisão depois."
            />
          ) : null}

          {/* `navy`: no contrato ativo, o primário é a emissão da fatura. */}
          <Botao
            type="submit"
            variante="navy"
            largura="cheia"
            disabled={enviando || visao.destinos.length === 0}
          >
            {enviando ? 'Gravando…' : 'Mudar o estado'}
          </Botao>
        </form>
      ) : visao.condicoes ? (
        <form
          className="border-t border-fx-border pt-3"
          onSubmit={(evento) => void enviar(evento, acoes.criar)}
        >
          <Botao type="submit" largura="cheia" disabled={enviando}>
            {enviando ? 'Gerando…' : 'Gerar cobrança deste contrato'}
          </Botao>
        </form>
      ) : null}
    </section>
  );
}

function Linha({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className={LINHA_VALOR}>
      <dt className="text-fx-text-2">{rotulo}</dt>
      <dd className="min-w-0 break-words text-right font-bold tabular-nums text-fx-text-1">
        {valor}
      </dd>
    </div>
  );
}
