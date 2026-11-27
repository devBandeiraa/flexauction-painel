'use client';

import * as React from 'react';
import { CircleCheck, CircleSlash, Clock, FileCheck2, Send } from 'lucide-react';
import { Botao } from '@/components/ui/Botao';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { dataBR, dataHoraBR } from '@/lib/dominio/formato';
import { LIMITE_MOTIVO_DECISAO } from '@/lib/dominio/proposta';
import { CAMPO_CICLO } from '@/lib/propostas/estados-proposta';
import type { VisaoProposta } from '@/lib/propostas/visao-proposta';
import { Resultado, useEnvio, type AcaoProposta } from './ConstrutorProposta';

export type AcoesDoCiclo = {
  enviar: AcaoProposta;
  decidir: AcaoProposta;
  revisar: AcaoProposta;
};

/**
 * O ciclo da proposta (tarefa 3.12, seção 6.4): enviar, registrar a resposta
 * da empresa, e abrir a versão seguinte.
 *
 * ---------------------------------------------------------------------------
 * Um painel por estado, e só as ações que o estado permite
 * ---------------------------------------------------------------------------
 * A tela não mostra os cinco botões com quatro desabilitados. Em rascunho há um
 * caminho (enviar); depois do envio há três respostas e a revisão; com a
 * proposta aceita não há ação nenhuma, e o painel diz por quê. Botão
 * desabilitado é convite seguido de recusa — a exceção é "Enviar" com pendência
 * de montagem, que fica visível e inerte porque o que falta está listado no
 * painel logo acima e a pessoa precisa ligar uma coisa à outra.
 *
 * ---------------------------------------------------------------------------
 * Nenhum modal: os desfechos definitivos confirmam no lugar
 * ---------------------------------------------------------------------------
 * Registrar recusa pede um motivo, e o motivo se escreve olhando a proposta:
 * o valor, o prazo e o escopo que a empresa recusou estão na mesma tela. Um
 * modal cobriria justamente isso. O aceite pede confirmação pelo mesmo caminho,
 * por outro motivo: ele não se reescreve e tranca a revisão. Os dois passos
 * abrem embaixo do botão, com o foco levado até eles, e `Esc` fecha sem gravar
 * — mesma escolha do resto da tela (D-216).
 *
 * ---------------------------------------------------------------------------
 * O que o painel afirma, e o que ele nunca afirma
 * ---------------------------------------------------------------------------
 * "Enviada" aqui significa registrada como apresentada, com autor e data; a
 * entrega do documento por e-mail depende de fornecedor que ainda não existe, e
 * o painel não promete ter mandado nada. "Aceita" significa que a empresa
 * respondeu sim — não que exista contrato, assinatura ou acesso ao sistema de
 * leilões, que são passos próprios (seção 2).
 */
export function CicloProposta({
  visao,
  tokenCsrf,
  podeEditar,
  acoes,
}: {
  visao: VisaoProposta;
  tokenCsrf: string;
  /** `proposta.editar` **e** `preco.ler`. Sem as duas o painel só informa. */
  podeEditar: boolean;
  acoes: AcoesDoCiclo;
}) {
  const { proposta, ciclo } = visao;
  const congelada = Boolean(ciclo?.congeladaEm);
  const enviada = Boolean(ciclo?.enviadaEm);
  const decidida = Boolean(ciclo?.decisao);
  // A validade vencida é decidida no servidor, na mesma leitura que produz as
  // pendências: o relógio do navegador não decide se uma proposta expirou.
  const validadeVencida = visao.pendencias.includes('validade_vencida');

  return (
    <Painel titulo="Ciclo da proposta">
      <div className="space-y-3 px-4 py-3.5">
        <Evidencia visao={visao} />

        {!podeEditar ? (
          <p className="text-[0.8125rem] leading-relaxed text-muted">
            O seu perfil vê o ciclo e não o movimenta. Para enviar a proposta ou registrar a
            resposta da empresa, peça a um administrador master a permissão de editar propostas.
          </p>
        ) : !enviada ? (
          <Envio visao={visao} tokenCsrf={tokenCsrf} acao={acoes.enviar} congelada={congelada} />
        ) : !decidida ? (
          <Decisao
            visao={visao}
            tokenCsrf={tokenCsrf}
            acao={acoes.decidir}
            validadeVencida={validadeVencida}
          />
        ) : null}

        {podeEditar && congelada && proposta.status !== 'ACEITA' && ciclo?.decisao !== 'ACEITA' ? (
          <Revisao visao={visao} tokenCsrf={tokenCsrf} acao={acoes.revisar} decidida={decidida} />
        ) : null}

        {podeEditar && proposta.status === 'ACEITA' ? (
          <p className="text-[0.8125rem] leading-relaxed text-muted">
            A versão aceita fica como está: mudar o que a empresa aceitou é aditivo de contrato,
            com aceite novo. Contrato, assinatura e liberação de acesso ao sistema de leilões são
            passos próprios e nenhum deles acontece nesta tela.
          </p>
        ) : null}
      </div>
    </Painel>
  );
}

/**
 * Moldura do painel, igual à dos painéis de leitura ao lado.
 *
 * Repetida aqui, e não importada de `FichaProposta.tsx`, porque lá ela é
 * interna a um arquivo de componentes de servidor — e a coluna precisa que os
 * quatro painéis tenham a mesma cabeça, senão o único que escreve parece de
 * outra tela.
 */
function Painel({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <h2 className="border-b border-line bg-surface-sunken/60 px-4 py-2.5 text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">
        {titulo}
      </h2>
      {children}
    </section>
  );
}

/**
 * O que já aconteceu com esta versão: quem apresentou, quando, até quando vale
 * e qual foi a resposta.
 *
 * É a parte do painel que não depende de permissão, e é ela que torna a ação
 * seguinte uma decisão informada em vez de um botão no escuro.
 */
function Evidencia({ visao }: { visao: VisaoProposta }) {
  const c = visao.ciclo;
  if (!c) {
    return (
      <p className="text-[0.8125rem] leading-relaxed text-muted">
        Esta proposta não tem versão. Recarregue a página.
      </p>
    );
  }

  const linhas: { icone: React.ReactNode; texto: React.ReactNode }[] = [];

  if (!c.enviadaEm) {
    linhas.push({
      icone: <Clock className="h-4 w-4 text-muted" aria-hidden="true" />,
      texto: (
        <>
          Versão {c.numero} em montagem. Nada foi apresentado à empresa ainda
          {c.validaAte ? (
            <>
              , e a validade está marcada para{' '}
              <span className="tabular-nums">{dataBR(c.validaAte)}</span>
            </>
          ) : null}
          .
        </>
      ),
    });
  } else {
    linhas.push({
      icone: <Send className="h-4 w-4 text-info" aria-hidden="true" />,
      texto: (
        <>
          Apresentada por {c.enviadaPorNome ?? 'alguém da equipe'} em{' '}
          <span className="tabular-nums">{dataHoraBR(c.enviadaEm)}</span>
          {c.validaAte ? (
            <>
              , válida até <span className="tabular-nums">{dataBR(c.validaAte)}</span>
            </>
          ) : (
            ', sem prazo de resposta'
          )}
          .
        </>
      ),
    });
  }

  // O documento da versão apresentada (tarefa 3.12b). A linha existe para que
  // a equipe saiba que a evidência foi guardada, e com qual impressão digital:
  // é o que se confere depois, se alguém perguntar qual arquivo a empresa
  // recebeu. O painel não oferece abrir: isso é rota própria, com link
  // assinado, e prometer um botão que não existe seria pior que a ausência.
  if (c.documentoGeradoEm && c.documentoSha256) {
    linhas.push({
      icone: <FileCheck2 className="h-4 w-4 text-muted" aria-hidden="true" />,
      texto: (
        <>
          Documento da versão guardado em{' '}
          <span className="tabular-nums">{dataHoraBR(c.documentoGeradoEm)}</span>, com impressão
          digital{' '}
          <span className="font-mono text-xs" title={c.documentoSha256}>
            {c.documentoSha256.slice(0, 12)}
          </span>
          .
        </>
      ),
    });
  }

  if (c.decisao) {
    const desfecho =
      c.decisao === 'ACEITA' ? 'Aceita' : c.decisao === 'RECUSADA' ? 'Recusada' : 'Expirada';
    linhas.push({
      icone:
        c.decisao === 'ACEITA' ? (
          <CircleCheck className="h-4 w-4 text-success" aria-hidden="true" />
        ) : (
          <CircleSlash
            className={`h-4 w-4 ${c.decisao === 'RECUSADA' ? 'text-danger' : 'text-warning'}`}
            aria-hidden="true"
          />
        ),
      texto: (
        <>
          {desfecho} — registrada por {c.decididaPorNome ?? 'alguém da equipe'} em{' '}
          <span className="tabular-nums">{dataHoraBR(c.decididaEm ?? '')}</span>.
          {c.decisaoMotivo ? (
            <span className="mt-1 block break-words text-muted">“{c.decisaoMotivo}”</span>
          ) : null}
        </>
      ),
    });
  }

  return (
    <ul className="space-y-2">
      {linhas.map((linha, indice) => (
        <li
          key={indice}
          className="flex items-start gap-2 text-[0.8125rem] leading-relaxed text-ink-soft"
        >
          <span className="mt-0.5 shrink-0">{linha.icone}</span>
          <span className="min-w-0">{linha.texto}</span>
        </li>
      ))}
    </ul>
  );
}

/** Um formulário de uma ação só: CSRF e id da proposta entram no `useEnvio`. */
function FormaDeAcao({
  aoEnviar,
  enviando,
  formulario,
  children,
}: {
  aoEnviar: (dados: FormData) => void;
  enviando: boolean;
  formulario: React.RefObject<HTMLFormElement>;
  children: React.ReactNode;
}) {
  return (
    <form
      ref={formulario}
      onSubmit={(evento) => {
        evento.preventDefault();
        if (enviando) return;
        aoEnviar(new FormData(evento.currentTarget));
      }}
      noValidate
      className="space-y-2.5"
    >
      {children}
    </form>
  );
}

/**
 * Enviar: congelar a versão e registrar que ela foi apresentada.
 *
 * Com pendência de montagem o botão fica inerte e a frase manda ler o painel
 * acima, que é onde está a lista. A frase não repete a lista: dois lugares com
 * as mesmas pendências e uma delas desatualizada é pior que um lugar só.
 */
function Envio({
  visao,
  tokenCsrf,
  acao,
  congelada,
}: {
  visao: VisaoProposta;
  tokenCsrf: string;
  acao: AcaoProposta;
  congelada: boolean;
}) {
  const { estado, enviando, formulario, enviar } = useEnvio(acao, tokenCsrf, visao.proposta.id);
  const impedido = visao.pendencias.length > 0;
  const idTrava = React.useId();

  // Versão congelada e nunca enviada: estado que nenhuma ação desta tela
  // produz, e que o painel não deve tentar resolver no escuro.
  if (congelada) {
    return (
      <p className="text-[0.8125rem] leading-relaxed text-muted">
        Esta versão está congelada sem registro de envio. Abra uma versão nova para continuar.
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      <FormaDeAcao
        aoEnviar={(dados) => {
          if (impedido) return;
          void enviar(dados);
        }}
        enviando={enviando}
        formulario={formulario}
      >
        {/* Inerte por `aria-disabled`, nunca por `disabled`: é a convenção
            escrita em `CatalogoDocumentos`. Com `disabled` o botão saía da
            ordem de tabulação e quem usa teclado não achava nem o controle nem
            o motivo da trava; aqui ele continua alcançável e o
            `aria-describedby` aponta a frase que diz o que falta. */}
        <Botao
          type="submit"
          carregando={enviando}
          rotuloCarregando="Registrando o envio"
          aria-disabled={impedido || undefined}
          aria-describedby={idTrava}
          className={impedido ? 'opacity-55' : undefined}
          largura="cheia"
          onClick={(evento) => {
            if (!impedido) return;
            // O gesto não grava nada e leva a frase da trava à área visível —
            // mesmo tratamento do catálogo. O servidor recusa de novo, por
            // `montagem_pendente`, para quem chegar por outro caminho.
            evento.preventDefault();
            document.getElementById(idTrava)?.scrollIntoView({ block: 'nearest' });
          }}
        >
          Enviar à empresa
        </Botao>
      </FormaDeAcao>
      <p id={idTrava} className="text-xs leading-relaxed text-muted">
        {impedido
          ? 'Antes de enviar, resolva o que o painel “Antes de apresentar” lista: congelar é definitivo.'
          : 'Congelar é definitivo: a versão passa a ser o registro do que foi apresentado, com autor e data. Enviar não contrata e não libera acesso ao sistema de leilões.'}
      </p>
      <Resultado
        estado={estado}
        gravado="Envio registrado."
        semMudanca="Nada mudou: esta versão já estava enviada."
      />
    </div>
  );
}

/**
 * A resposta da empresa: aceite, recusa ou expiração.
 *
 * Três gestos no mesmo formulário, separados pelo valor de `decisao` que cada
 * botão manda — e **os dois desfechos definitivos pedem confirmação no lugar**.
 *
 * A confirmação do aceite não é cerimônia: aceite não se reescreve, e ele é o
 * que tranca a revisão da proposta para sempre. Deixar o ato mais irreversível
 * do painel a um clique, enquanto a recusa — reversível por versão nova — pedia
 * dois, era a assimetria invertida em relação ao custo do erro. A recusa pede
 * dois passos porque precisa do motivo; o aceite, porque não tem volta.
 *
 * A expiração só aparece quando a validade já passou, porque expirar é a
 * validade ter passado — e, quando ela não passou, a frase diz o que fazer em
 * vez de esconder a ação sem explicação.
 */
function Decisao({
  visao,
  tokenCsrf,
  acao,
  validadeVencida,
}: {
  visao: VisaoProposta;
  tokenCsrf: string;
  acao: AcaoProposta;
  validadeVencida: boolean;
}) {
  const { estado, enviando, formulario, enviar } = useEnvio(acao, tokenCsrf, visao.proposta.id);
  const [gesto, setGesto] = React.useState<'nenhum' | 'aceite' | 'recusa'>('nenhum');
  const passoAceite = React.useRef<HTMLDivElement>(null);
  const gatilhoAceite = React.useRef<HTMLButtonElement>(null);
  const gatilhoRecusa = React.useRef<HTMLButtonElement>(null);
  // Qual gatilho abriu o passo: ao fechar sem gravar, o foco volta para ele.
  const gatilhoAberto = React.useRef<'aceite' | 'recusa' | null>(null);

  // O foco vai para o campo de motivo assim que ele abre: sem isto a pessoa
  // clica em "Registrar recusa", o campo aparece abaixo do botão e o foco
  // continua no botão — em 320 px o campo pode nascer fora da área visível. A
  // busca é pelo nome do campo, e não por `ref`, porque `AreaTexto` é
  // componente de função sem repasse de referência; é o mesmo caminho que
  // `useEnvio` usa para levar o foco ao campo recusado.
  // O passo de aceite não tem campo: o foco vai para o próprio contêiner, que
  // é onde está o `onKeyDown` — antes o efeito retornava cedo para tudo que
  // não era recusa, o foco caía no `<body>` quando o gatilho saía do DOM, e o
  // `Esc` prometido na documentação deste arquivo nunca chegava a ninguém.
  React.useEffect(() => {
    if (gesto === 'recusa') {
      formulario.current
        ?.querySelector<HTMLTextAreaElement>(`[name="${CAMPO_CICLO.motivo}"]`)
        ?.focus();
      return;
    }
    if (gesto === 'aceite') {
      passoAceite.current?.focus();
      return;
    }
    const aberto = gatilhoAberto.current;
    gatilhoAberto.current = null;
    if (aberto === 'aceite') gatilhoAceite.current?.focus();
    else if (aberto === 'recusa') gatilhoRecusa.current?.focus();
  }, [gesto, formulario]);

  const abrir = (qual: 'aceite' | 'recusa') => {
    gatilhoAberto.current = qual;
    setGesto(qual);
  };

  const decidir = (decisao: string, dados: FormData) => {
    // Gravou: o foco não volta ao gatilho, porque o desfecho definitivo troca
    // o que a tela oferece. Quem anuncia o resultado é o `Resultado`.
    gatilhoAberto.current = null;
    dados.set(CAMPO_CICLO.decisao, decisao);
    void enviar(dados).then((resposta) => {
      if (resposta.salvo) setGesto('nenhum');
    });
  };

  const voltar = () => setGesto('nenhum');
  // `Esc` fecha o passo aberto sem gravar. O passo abriu por um clique, e sair
  // dele precisa ser tão barato quanto entrar.
  const escFecha = (evento: React.KeyboardEvent) => {
    if (evento.key === 'Escape') voltar();
  };

  return (
    <div className="space-y-2.5">
      <FormaDeAcao
        aoEnviar={(dados) => decidir(gesto === 'recusa' ? 'RECUSADA' : 'ACEITA', dados)}
        enviando={enviando}
        formulario={formulario}
      >
        <fieldset className="space-y-2.5" disabled={enviando}>
          <legend className="sr-only">Resposta da empresa a esta versão</legend>

          {gesto === 'recusa' ? (
            <div className="animate-fade-up space-y-2.5" onKeyDown={escFecha}>
              <AreaTexto
                id="proposta-motivo-recusa"
                name={CAMPO_CICLO.motivo}
                rotulo="Por que a empresa recusou"
                rows={3}
                limite={LIMITE_MOTIVO_DECISAO}
                ajuda="Fica na versão, para a conciliação e para o relatório de perdas."
                erro={estado.campos?.[CAMPO_CICLO.motivo] ?? null}
              />
              <div className="flex flex-wrap gap-2">
                <Botao type="submit" carregando={enviando} rotuloCarregando="Registrando a recusa">
                  Registrar recusa
                </Botao>
                <Botao type="button" variante="fantasma" onClick={voltar}>
                  Cancelar
                </Botao>
              </div>
            </div>
          ) : gesto === 'aceite' ? (
            <div
              ref={passoAceite}
              tabIndex={-1}
              role="group"
              aria-label="Confirmar o aceite desta versão"
              className="animate-fade-up space-y-2.5"
              onKeyDown={escFecha}
            >
              <p className="text-[0.8125rem] leading-relaxed text-ink-soft">
                O aceite fica registrado nesta versão, com o seu nome e a data, e não se reescreve
                depois — nem por quem o registrou. A proposta aceita também não recebe versão nova:
                a partir daí, mudança é aditivo de contrato.
              </p>
              <div className="flex flex-wrap gap-2">
                <Botao type="submit" carregando={enviando} rotuloCarregando="Registrando o aceite">
                  Confirmar o aceite
                </Botao>
                <Botao type="button" variante="fantasma" onClick={voltar}>
                  Cancelar
                </Botao>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <Botao
                ref={gatilhoAceite}
                type="button"
                largura="cheia"
                onClick={() => abrir('aceite')}
              >
                Registrar aceite
              </Botao>
              <div className="flex flex-wrap gap-2">
                <Botao
                  ref={gatilhoRecusa}
                  type="button"
                  variante="neutro"
                  onClick={() => abrir('recusa')}
                >
                  Registrar recusa
                </Botao>
                {validadeVencida ? (
                  <Botao
                    type="button"
                    variante="neutro"
                    onClick={() => {
                      const dados = new FormData(formulario.current ?? undefined);
                      decidir('EXPIRADA', dados);
                    }}
                  >
                    Registrar expiração
                  </Botao>
                ) : null}
              </div>
            </div>
          )}
        </fieldset>
      </FormaDeAcao>

      <p className="text-xs leading-relaxed text-muted">
        {validadeVencida
          ? 'A validade desta proposta já passou: ela pode ser registrada como expirada. O aceite registra o “sim” da empresa e não libera acesso ao sistema de leilões.'
          : 'O aceite registra o “sim” da empresa — contrato, assinatura e liberação de acesso são passos próprios. Enquanto a validade não passar, a proposta que não vai andar se registra como recusada, com o motivo.'}
      </p>
      <Resultado
        estado={estado}
        gravado="Resposta registrada."
        semMudanca="Nada mudou nesta versão."
      />
    </div>
  );
}


/**
 * Abrir a versão seguinte, com as condições e os itens da atual.
 *
 * É o que a seção 6.4 chama de histórico de versões e condições anteriores: a
 * versão congelada fica inteira, e a negociação continua na cópia.
 */
function Revisao({
  visao,
  tokenCsrf,
  acao,
  decidida,
}: {
  visao: VisaoProposta;
  tokenCsrf: string;
  acao: AcaoProposta;
  decidida: boolean;
}) {
  const { estado, enviando, formulario, enviar } = useEnvio(acao, tokenCsrf, visao.proposta.id);
  const numero = (visao.ciclo?.numero ?? 1) + 1;

  return (
    <div className="space-y-2.5 border-t border-line pt-3">
      <FormaDeAcao aoEnviar={(dados) => void enviar(dados)} enviando={enviando} formulario={formulario}>
        <Botao
          type="submit"
          variante="neutro"
          carregando={enviando}
          rotuloCarregando="Abrindo a versão"
          largura="cheia"
        >
          Abrir versão {numero}
        </Botao>
      </FormaDeAcao>
      <p className="text-xs leading-relaxed text-muted">
        {decidida
          ? `A versão ${numero} nasce aberta, com as condições e os itens desta — sem a validade e sem a nota interna. Esta fica inteira no histórico, com a resposta da empresa.`
          : `Para mudar valor ou condição depois de apresentar, a versão ${numero} nasce aberta com uma cópia desta. A versão apresentada fica inteira no histórico.`}
      </p>
      <Resultado
        estado={estado}
        gravado={`Versão ${numero} aberta.`}
        semMudanca="Nada mudou nesta proposta."
      />
    </div>
  );
}
