'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Botao } from '@/components/ui/Botao';
import { Aviso } from '@/components/ui/Aviso';
import { Campo } from '@/components/ui/Campo';
import { Radio } from '@/components/ui/Radio';
import { Selecao } from '@/components/ui/Selecao';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { cn } from '@/lib/utils';
import {
  CANAIS_ORIGEM,
  CLASSIFICACOES_LEAD,
  LIMITE_CAMPANHA,
  LIMITE_INDICADO_POR,
  LIMITE_MOTIVO,
  LIMITE_OBSERVACAO,
  LIMITE_UTM,
  canalOrigemRotulo,
  classificacaoRotulo,
  type ClassificacaoLead,
} from '@/lib/dominio/crm';
import { CAMPO, ESTADO_CONTROLE_INICIAL, type EstadoControleLead } from '@/lib/crm/estados';
import type { FichaInteressado } from '@/lib/crm/ficha-interessado';

export type AcaoControle = (
  anterior: EstadoControleLead,
  dados: FormData,
) => Promise<EstadoControleLead>;

export type ControlesInteressadoProps = {
  ficha: FichaInteressado;
  responsaveis: readonly { id: string; nome: string }[];
  tokenCsrf: string;
  acoes: {
    classificar: AcaoControle;
    atribuir: AcaoControle;
    registrarOrigem: AcaoControle;
  };
  /** O que o papel desta sessão pode fazer. Controle fechado diz por quê. */
  permissoes: { editar: boolean; atribuir: boolean };
};

const PONTO_CLASSIFICACAO: Record<ClassificacaoLead, string> = {
  QUENTE: 'bg-danger',
  MORNO: 'bg-warning',
  FRIO: 'bg-info',
};

/**
 * O envio de um controle: estado, bloqueio de clique repetido e releitura.
 *
 * Mesma costura de `PedidosComplementacao`: a ação devolve o estado, a tela
 * mostra, e `router.refresh()` relê o servidor quando a gravação passa. A tela
 * não recalcula o que mudou por conta própria — ela pergunta de novo.
 */
function useControle(acao: AcaoControle, tokenCsrf: string, leadId: string) {
  const [estado, setEstado] = React.useState<EstadoControleLead>(ESTADO_CONTROLE_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const roteador = useRouter();

  async function enviar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    setEnviando(true);

    const dados = new FormData(evento.currentTarget);
    dados.set('_csrf', tokenCsrf);
    dados.set(CAMPO.lead, leadId);

    try {
      const resposta = await acao(estado, dados);
      setEstado(resposta ?? { salvo: true, tentativa: Date.now() });
      setEnviando(false);
      if (!resposta || resposta.salvo) roteador.refresh();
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

  return { estado, enviando, enviar };
}

/** Moldura de um controle: título, descrição curta e corpo. */
function Controle({
  titulo,
  descricao,
  children,
}: {
  titulo: string;
  descricao: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <h2 className="text-[0.9375rem] font-semibold text-ink">{titulo}</h2>
      <p className="mt-0.5 text-xs leading-relaxed text-muted">{descricao}</p>
      <div className="mt-3.5">{children}</div>
    </section>
  );
}

/** Resposta do servidor, logo acima do botão que a provocou. */
function Resposta({
  estado,
  textoSalvo,
  textoSemMudanca,
}: {
  estado: EstadoControleLead;
  textoSalvo: string;
  textoSemMudanca: string;
}) {
  if (estado.erro) {
    return (
      <Aviso tom="erro" urgente key={estado.tentativa}>
        {estado.erro}
      </Aviso>
    );
  }
  if (estado.salvo) {
    return (
      <Aviso tom="sucesso" key={estado.tentativa}>
        {textoSalvo}
      </Aviso>
    );
  }
  if (estado.semMudanca) {
    return (
      <Aviso tom="informacao" key={estado.tentativa}>
        {textoSemMudanca}
      </Aviso>
    );
  }
  return null;
}

/** Controle fechado por falta de permissão: diz o que falta, sem campo morto. */
function Fechado({ children }: { children: React.ReactNode }) {
  return <p className="text-[0.8125rem] leading-relaxed text-muted">{children}</p>;
}

// ---------------------------------------------------------------------------
// Classificação
// ---------------------------------------------------------------------------

function ControleClassificacao({
  ficha,
  acao,
  tokenCsrf,
  pode,
}: {
  ficha: FichaInteressado;
  acao: AcaoControle;
  tokenCsrf: string;
  pode: boolean;
}) {
  const { estado, enviando, enviar } = useControle(acao, tokenCsrf, ficha.id);

  return (
    <Controle
      titulo="Classificação"
      descricao="Quanto este interessado está perto de decidir. Não move a etapa do funil."
    >
      {pode ? (
        <form onSubmit={enviar} className="space-y-3.5">
          {/* O alvo de toque do rádio é o rótulo, e o componente o entrega com
              22 px de altura — abaixo do piso de dedo. O padding entra só
              aqui, por variante, em vez de no `Radio` compartilhado, que o
              questionário do cadastro já usa com o espaçamento fechado na fase
              2. A margem negativa devolve o crescimento ao fluxo: o alvo passa
              a 42 px e a lista continua com a mesma altura na tela. */}
          <fieldset
            className="space-y-2.5 [&_label]:-my-2 [&_label]:py-2.5"
            disabled={enviando}
          >
            <legend className="sr-only">Classificação do interessado</legend>
            {CLASSIFICACOES_LEAD.map((valor) => (
              <Radio
                key={valor}
                id={`classificacao-${valor}`}
                name={CAMPO.classificacao}
                value={valor}
                defaultChecked={ficha.classificacao === valor}
              >
                <span className="inline-flex items-center gap-2">
                  <span
                    className={cn('h-2 w-2 shrink-0 rounded-full', PONTO_CLASSIFICACAO[valor])}
                    aria-hidden="true"
                  />
                  {classificacaoRotulo(valor)}
                </span>
              </Radio>
            ))}
            {/* "Ainda não sei" é resposta legítima, então é opção de verdade e
                não a ausência de escolha: sem ela, desclassificar exigiria
                recarregar a página e não teria como ser gravado. */}
            <Radio
              id="classificacao-nenhuma"
              name={CAMPO.classificacao}
              value=""
              defaultChecked={ficha.classificacao === null}
            >
              Sem classificação
            </Radio>
          </fieldset>

          {estado.campos?.[CAMPO.classificacao] ? (
            <p className="text-xs font-medium text-danger" key={estado.tentativa}>
              {estado.campos[CAMPO.classificacao]}
            </p>
          ) : null}

          <Resposta
            estado={estado}
            textoSalvo="Classificação gravada."
            textoSemMudanca="A classificação já era esta. Nada foi alterado."
          />

          <Botao type="submit" variante="neutro" carregando={enviando} rotuloCarregando="Gravando">
            Gravar classificação
          </Botao>
        </form>
      ) : (
        <Fechado>
          Classificar exige a permissão de editar interessados, que o seu perfil não tem. A
          classificação atual é {classificacaoRotulo(ficha.classificacao).toLowerCase()}.
        </Fechado>
      )}
    </Controle>
  );
}

// ---------------------------------------------------------------------------
// Responsável
// ---------------------------------------------------------------------------

function ControleResponsavel({
  ficha,
  responsaveis,
  acao,
  tokenCsrf,
  pode,
}: {
  ficha: FichaInteressado;
  responsaveis: readonly { id: string; nome: string }[];
  acao: AcaoControle;
  tokenCsrf: string;
  pode: boolean;
}) {
  const { estado, enviando, enviar } = useControle(acao, tokenCsrf, ficha.id);
  const atual = ficha.responsavel?.responsavelUserId ?? '';

  return (
    <Controle
      titulo="Responsável comercial"
      descricao="Quem responde por este cadastro. Trocar fecha o período anterior e começa outro."
    >
      {pode ? (
        <form onSubmit={enviar} className="space-y-3.5">
          <fieldset className="space-y-3.5" disabled={enviando}>
            <legend className="sr-only">Responsável comercial</legend>
            <Selecao
              id="responsavel"
              name={CAMPO.responsavel}
              rotulo="Responsável"
              defaultValue={atual}
              erro={estado.campos?.[CAMPO.responsavel] ?? null}
              opcoes={[
                { valor: '', rotulo: 'Sem responsável (volta para a fila)' },
                ...responsaveis.map((r) => ({ valor: r.id, rotulo: r.nome })),
              ]}
            />
            <AreaTexto
              id="motivo-atribuicao"
              name={CAMPO.motivo}
              rotulo="Motivo (opcional)"
              ajuda="Por que a responsabilidade mudou. Fica no histórico e na trilha."
              limite={LIMITE_MOTIVO}
              rows={2}
              erro={estado.campos?.[CAMPO.motivo] ?? null}
            />
          </fieldset>

          <Resposta
            estado={estado}
            textoSalvo="Responsável atualizado."
            textoSemMudanca="Este já era o responsável. Nada foi alterado."
          />

          <Botao type="submit" variante="neutro" carregando={enviando} rotuloCarregando="Gravando">
            Gravar responsável
          </Botao>
        </form>
      ) : (
        <Fechado>
          Atribuir exige a permissão de atribuição, que o seu perfil não tem.{' '}
          {ficha.responsavel
            ? `Hoje responde ${ficha.responsavel.responsavelNome}.`
            : 'Este cadastro está sem responsável.'}
        </Fechado>
      )}
    </Controle>
  );
}

// ---------------------------------------------------------------------------
// Origem e campanha
// ---------------------------------------------------------------------------

function ControleOrigem({
  ficha,
  acao,
  tokenCsrf,
  pode,
}: {
  ficha: FichaInteressado;
  acao: AcaoControle;
  tokenCsrf: string;
  pode: boolean;
}) {
  const { estado, enviando, enviar } = useControle(acao, tokenCsrf, ficha.id);
  const origem = ficha.origem;
  const [utmAberto, setUtmAberto] = React.useState(
    Boolean(
      origem?.utmSource ||
        origem?.utmMedium ||
        origem?.utmCampaign ||
        origem?.utmTerm ||
        origem?.utmContent,
    ),
  );

  const utms = [
    { campo: CAMPO.utmSource, rotulo: 'utm_source', valor: origem?.utmSource ?? '' },
    { campo: CAMPO.utmMedium, rotulo: 'utm_medium', valor: origem?.utmMedium ?? '' },
    { campo: CAMPO.utmCampaign, rotulo: 'utm_campaign', valor: origem?.utmCampaign ?? '' },
    { campo: CAMPO.utmTerm, rotulo: 'utm_term', valor: origem?.utmTerm ?? '' },
    { campo: CAMPO.utmContent, rotulo: 'utm_content', valor: origem?.utmContent ?? '' },
  ];

  return (
    <Controle
      titulo="Origem e campanha"
      descricao="De onde veio o interesse. Alimenta o relatório de conversão."
    >
      {pode ? (
        <form onSubmit={enviar} className="space-y-3.5">
          <fieldset className="space-y-3.5" disabled={enviando}>
            <legend className="sr-only">Origem e campanha</legend>
            <Selecao
              id="canal"
              name={CAMPO.canal}
              rotulo="Canal de aquisição"
              defaultValue={origem?.canal ?? 'NAO_INFORMADO'}
              erro={estado.campos?.[CAMPO.canal] ?? null}
              opcoes={CANAIS_ORIGEM.map((c) => ({ valor: c, rotulo: canalOrigemRotulo(c) }))}
            />
            <Campo
              id="campanha"
              name={CAMPO.campanha}
              rotulo="Campanha (opcional)"
              defaultValue={origem?.campanha ?? ''}
              maxLength={LIMITE_CAMPANHA}
              erro={estado.campos?.[CAMPO.campanha] ?? null}
            />
            <Campo
              id="indicado-por"
              name={CAMPO.indicadoPor}
              rotulo="Indicado por (opcional)"
              defaultValue={origem?.indicadoPor ?? ''}
              maxLength={LIMITE_INDICADO_POR}
              erro={estado.campos?.[CAMPO.indicadoPor] ?? null}
            />
            <AreaTexto
              id="observacao-origem"
              name={CAMPO.observacao}
              rotulo="Observação (opcional)"
              limite={LIMITE_OBSERVACAO}
              rows={2}
              defaultValue={origem?.observacao ?? ''}
              erro={estado.campos?.[CAMPO.observacao] ?? null}
            />

            {/* Os cinco UTM ficam recolhidos porque quase nunca são digitados à
                mão: no cadastro público quem os preenche é o link. Abrir já
                aberto custaria cinco campos de ruído em cima dos quatro que a
                equipe usa — e eles aparecem abertos quando têm valor. */}
            <div className="rounded-md border border-line bg-surface-sunken/50 p-3">
              <button
                type="button"
                onClick={() => setUtmAberto((v) => !v)}
                aria-expanded={utmAberto}
                aria-controls="campos-utm"
                // `py-2 -my-1.5`: o botão de texto nasce com 16 px de altura, e
                // dedo não acerta 16 px. O padding sobe o alvo para 32 px sem
                // abrir buraco no cartão.
                className="-my-1.5 py-2 text-xs font-medium text-ink-soft underline-offset-4 transition-colors hover:text-ink hover:underline"
              >
                {utmAberto ? 'Esconder parâmetros UTM' : 'Preencher parâmetros UTM'}
              </button>
              {/* Escondido por `hidden`, e não desmontado. Os campos continuam
                  no formulário nos dois estados, o que resolve as duas coisas
                  de uma vez: recolher não apaga os UTM que o cadastro público
                  gravou, e não descarta o que a pessoa acabou de digitar.
                  Trocar os campos por `<input type="hidden">` com o valor do
                  servidor fazia exatamente isso — abrir, editar, recolher,
                  salvar, e a edição sumia em silêncio. `hidden` também tira o
                  bloco da árvore de acessibilidade enquanto está fechado. */}
              <div id="campos-utm" className="mt-3 grid gap-3" hidden={!utmAberto}>
                {utms.map((u) => (
                  <Campo
                    key={u.campo}
                    id={u.campo}
                    name={u.campo}
                    rotulo={u.rotulo}
                    defaultValue={u.valor}
                    maxLength={LIMITE_UTM}
                    erro={estado.campos?.[u.campo] ?? null}
                  />
                ))}
              </div>
            </div>
          </fieldset>

          <Resposta
            estado={estado}
            textoSalvo="Origem gravada."
            textoSemMudanca="A origem já estava assim. Nada foi alterado."
          />

          <Botao type="submit" variante="neutro" carregando={enviando} rotuloCarregando="Gravando">
            Gravar origem
          </Botao>
        </form>
      ) : (
        <Fechado>
          Registrar origem exige a permissão de editar interessados, que o seu perfil não tem. A
          origem registrada é {canalOrigemRotulo(origem?.canal).toLowerCase()}.
        </Fechado>
      )}
    </Controle>
  );
}

/**
 * Os três controles comerciais da ficha.
 *
 * Três formulários independentes, e não um só com três blocos: cada um grava
 * uma coisa, tem a sua permissão e a sua resposta. Um formulário único faria o
 * erro de um campo barrar a gravação dos outros dois, e obrigaria quem só quer
 * classificar a reenviar origem e responsável junto.
 */
export function ControlesInteressado({
  ficha,
  responsaveis,
  tokenCsrf,
  acoes,
  permissoes,
}: ControlesInteressadoProps) {
  return (
    <div className="space-y-4">
      <ControleClassificacao
        ficha={ficha}
        acao={acoes.classificar}
        tokenCsrf={tokenCsrf}
        pode={permissoes.editar}
      />
      <ControleResponsavel
        ficha={ficha}
        responsaveis={responsaveis}
        acao={acoes.atribuir}
        tokenCsrf={tokenCsrf}
        pode={permissoes.atribuir}
      />
      <ControleOrigem
        ficha={ficha}
        acao={acoes.registrarOrigem}
        tokenCsrf={tokenCsrf}
        pode={permissoes.editar}
      />
    </div>
  );
}
