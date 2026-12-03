'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Aviso } from '@/components/ui/Aviso';
import { Radio } from '@/components/ui/Radio';
import {
  ALVO_PADRAO_FLEX,
  CAMPO_POLITICA,
  EXPLICACAO_REATIVACAO,
  MAXIMO_DIAS_ATE_CANCELAMENTO,
  MAXIMO_DIAS_TOLERANCIA,
  ESTADO_POLITICA_INICIAL,
  MODOS_REATIVACAO,
  ROTULO_REATIVACAO,
  type EstadoPolitica,
  type Politica,
} from '@/lib/dominio/financeiro-interno';
import { cn } from '@/lib/utils';
import { CARTAO, NOTA, SECAO_APOIO, SECAO_CABECALHO, SECAO_TITULO } from './estilo';

export type AcaoPolitica = (
  anterior: EstadoPolitica,
  dados: FormData,
) => Promise<EstadoPolitica>;

function Enviar({ vazia }: { vazia: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" carregando={pending} rotuloCarregando="Gravando a política">
      {vazia ? 'Definir política' : 'Gravar alteração'}
    </Botao>
  );
}

/**
 * Desligar a política.
 *
 * É um botão, e não "apague os três campos": rádio marcado não se desmarca por
 * teclado nem por mouse, então o estado de três campos vazios
 * deixava de ser alcançável depois da primeira gravação — a tela prometia o que
 * não entregava (achado da revisão da 5.14). Ele só aparece quando há política
 * para desligar.
 */
function Desligar() {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      name={CAMPO_POLITICA.desligar}
      value="1"
      variante="neutro"
      disabled={pending}
    >
      Desligar a política
    </Botao>
  );
}

/**
 * Formulário da política de inadimplência (tarefa 5.14, seções 5.5, 6.5 e 15).
 *
 * ---------------------------------------------------------------------------
 * Três campos, e nenhum valor sugerido
 * ---------------------------------------------------------------------------
 * Os campos nascem com o que **está gravado**, e vazios quando nada está. Não
 * há placeholder com número, nem valor "recomendado": a política é decisão
 * humana pendente (seção 15), e um número pré-preenchido seria a implementação
 * decidindo por omissão o dia em que um cliente perde o acesso.
 *
 * ---------------------------------------------------------------------------
 * Esvaziar é uma ação, e ela diz o que faz
 * ---------------------------------------------------------------------------
 * Apagar os três campos desliga a política, e o rodapé do formulário diz isso
 * com a palavra que importa: nada passa a ser suspenso. É o caminho de volta
 * para quem definiu a política por engano, e ele fica à vista em vez de
 * escondido num botão de perigo.
 *
 * A reativação é rádio e não `select`: são duas opções, as duas precisam ser
 * lidas inteiras para a escolha fazer sentido, e um `select` fechado esconde
 * justamente a diferença entre elas.
 */
export function PoliticaFormulario({
  alvo,
  nomeDoAlvo,
  politica,
  acao,
  tokenCsrf,
}: {
  /** Id da empresa, ou `PADRAO_FLEX`. */
  alvo: string;
  nomeDoAlvo: string;
  /** A política própria do alvo, mesmo incompleta. É o que este formulário edita. */
  politica: Politica | null;
  acao: AcaoPolitica;
  tokenCsrf: string;
}) {
  // `useFormState`, e não `useActionState`: o projeto está em React 18, onde o
  // segundo nome ainda não existe (achado da tarefa 5.10).
  const [estado, enviar] = useFormState(acao, ESTADO_POLITICA_INICIAL);
  const router = useRouter();
  const confirmacao = React.useRef<HTMLDivElement>(null);

  // Gravado: a política vigente, a régua e o histórico recarregam, e o foco vai
  // para a confirmação — quem usa teclado precisa ouvir o que foi gravado.
  React.useEffect(() => {
    if (!estado.gravado) return;
    router.refresh();
    confirmacao.current?.focus();
  }, [estado.gravado, router]);

  const campos = estado.campos ?? {};
  const vazia =
    politica === null ||
    (politica.diasTolerancia === null &&
      politica.diasAteCancelamento === null &&
      politica.reativacao === null);

  // O formulário é remontado quando o alvo muda: sem a chave, os campos
  // guardariam os dias da empresa anterior sobre a política da nova.
  return (
    <section
      key={alvo}
      id="formulario"
      aria-labelledby="formulario-titulo"
      className={cn(CARTAO, 'scroll-mt-4 p-5 sm:p-6')}
    >
      {/* O título leva o nome da empresa, que pode ocupar duas linhas: com
          `flex-1` ele fica ao lado da barra em vez de cair para baixo dela, e a
          barra acompanha a primeira linha (22 px de altura, barra de 18). */}
      <div className={cn(SECAO_CABECALHO, 'flex-nowrap items-start before:mt-0.5')}>
        <h2
          id="formulario-titulo"
          className={cn(SECAO_TITULO, 'min-w-0 flex-1 [overflow-wrap:anywhere]')}
        >
          {vazia ? 'Definir a política' : 'Alterar a política'} de {nomeDoAlvo}
        </h2>
      </div>
      <p className={cn('mt-1.5 max-w-[72ch]', SECAO_APOIO)}>
        Quem grava responde pela política: o seu nome, a data, o valor anterior e o novo ficam na
        trilha de auditoria.
      </p>

      <div className="mt-4 space-y-4">
        {estado.gravado ? (
          <div ref={confirmacao} tabIndex={-1} className="focus-visible:outline-none">
            <Aviso
              tom={estado.gravado.limpada ? 'alerta' : 'sucesso'}
              titulo={estado.gravado.limpada ? 'Política desligada' : 'Política gravada'}
            >
              {estado.gravado.limpada
                ? `${nomeDoAlvo} ficou sem política: nenhuma fatura em atraso leva a suspensão ou cancelamento até alguém definir os prazos de novo.`
                : `A política de ${nomeDoAlvo} está valendo com os prazos acima.`}
            </Aviso>
          </div>
        ) : null}

        {estado.erro ? (
          <Aviso tom="erro" titulo="A política não foi gravada" urgente>
            {estado.erro}
          </Aviso>
        ) : null}

        <form action={enviar} className="space-y-4" noValidate>
          <input type="hidden" name="_csrf" value={tokenCsrf} />
          <input type="hidden" name={CAMPO_POLITICA.alvo} value={alvo} />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Campo
              id="pol-tolerancia"
              name={CAMPO_POLITICA.diasTolerancia}
              rotulo="Dias de tolerância"
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              defaultValue={politica?.diasTolerancia ?? ''}
              ajuda={`Dias corridos depois do vencimento antes de a suspensão ser devida. Zero significa suspender no dia seguinte. No máximo ${MAXIMO_DIAS_TOLERANCIA}.`}
              erro={campos[CAMPO_POLITICA.diasTolerancia]}
            />
            <Campo
              id="pol-cancelamento"
              name={CAMPO_POLITICA.diasAteCancelamento}
              rotulo="Dias até o cancelamento"
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              defaultValue={politica?.diasAteCancelamento ?? ''}
              ajuda={`Contados do mesmo vencimento, não da suspensão. Precisa ser igual ou maior que a tolerância. No máximo ${MAXIMO_DIAS_ATE_CANCELAMENTO}.`}
              erro={campos[CAMPO_POLITICA.diasAteCancelamento]}
            />
          </div>

          <fieldset>
            <legend className="text-[12px] font-medium leading-4 text-fx-text-1">
              Quando a empresa quita o atraso
            </legend>
            {/* O recuo negativo com o respiro no rótulo dá ao rádio de uma linha
                o alvo de 36 px sem afastar as opções, como no estado do cliente. */}
            <div className="mt-2.5 space-y-2.5 [&_label]:-my-1.5 [&_label]:py-2">
              {MODOS_REATIVACAO.map((modo) => (
                <Radio
                  key={modo}
                  id={`pol-reativacao-${modo.toLowerCase()}`}
                  name={CAMPO_POLITICA.reativacao}
                  value={modo}
                  defaultChecked={politica?.reativacao === modo}
                >
                  <span className="font-medium text-fx-text-1">{ROTULO_REATIVACAO[modo]}</span>
                  <span className={cn('mt-0.5 block', NOTA)}>{EXPLICACAO_REATIVACAO[modo]}</span>
                </Radio>
              ))}
            </div>
            {campos[CAMPO_POLITICA.reativacao] ? (
              <p
                role="alert"
                className="mt-2 text-[12px] font-medium leading-4 text-fx-danger-strong"
              >
                {campos[CAMPO_POLITICA.reativacao]}
              </p>
            ) : null}
          </fieldset>

          <div className="flex flex-wrap items-center gap-3 border-t border-fx-border pt-4">
            <Enviar vazia={vazia} />
            {/* Só há o que desligar quando há política gravada. */}
            {vazia ? null : <Desligar />}
            <p className={cn('w-full sm:w-auto sm:flex-1', NOTA)}>
              {vazia
                ? 'Enquanto estes campos estiverem vazios, nada é suspenso nem cancelado por atraso.'
                : alvo === ALVO_PADRAO_FLEX
                  ? 'Desligar apaga os três prazos: nenhuma empresa sem política própria passa a ser suspensa.'
                  : 'Desligar apaga os três prazos: esta empresa volta a seguir o padrão da Flex, se houver.'}
            </p>
          </div>
        </form>
      </div>
    </section>
  );
}
