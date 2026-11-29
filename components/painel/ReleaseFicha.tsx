'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { Selecao } from '@/components/ui/Selecao';
import {
  APOIO_ESTADO_DEPLOY,
  APOIO_TIPO_RELEASE,
  ESTADO_QUE_EXIGE_CAUSA,
  LIMITES_RELEASE,
  ROTULO_ESTADO_DEPLOY,
  ROTULO_TIPO_NOTA,
  ROTULO_TIPO_RELEASE,
  TIPOS_NOTA,
  TIPOS_RELEASE,
} from '@/lib/releases/estados';
import {
  notasPorTipo,
  type AtualizacaoDeAmbiente,
  type FichaDeRelease,
  type NotaDeRelease,
  CAMPOS_DE_DATA_HORA,
  CAMPOS_RELEASE,
  ESTADO_NAO_ESCOLHIDO,
  ESTADO_RELEASE_TELA_INICIAL,
  SEM_AMBIENTE,
  type EstadoReleaseTela,
} from '@/lib/releases/releases-tipos';
import { tomDoEstadoDeploy, tomDoTipoNota, tomDoTipoRelease } from './ReleaseTom';

export type AcaoRelease = (
  anterior: EstadoReleaseTela,
  dados: FormData,
) => Promise<EstadoReleaseTela>;

export type AcoesDaFichaDeRelease = {
  release: AcaoRelease;
  nota: AcaoRelease;
  removerNota: AcaoRelease;
  agendar: AcaoRelease;
  estado: AcaoRelease;
};

/**
 * A ficha de uma versão (tarefa 6.16, seção 6.9).
 *
 * ---------------------------------------------------------------------------
 * Por que um estado de formulário por ação, e não um só
 * ---------------------------------------------------------------------------
 * São cinco mutações, e cada uma tem o seu `useFormState`. Um estado único
 * faria a confirmação de "nota acrescentada" aparecer colada ao formulário de
 * agendamento, longe do que a pessoa acabou de fazer — e, pior, a recusa de um
 * formulário apareceria dentro do outro. A mensagem fica onde a ação foi.
 *
 * ---------------------------------------------------------------------------
 * O movimento é só o que indica estado
 * ---------------------------------------------------------------------------
 * Nada entra animado. O que se move é o que responde a uma ação: a abertura de
 * um formulário de edição e o realce de linha sob o cursor.
 * `prefers-reduced-motion` já está respeitado globalmente em `app/globals.css`.
 */
function Enviar({
  children,
  rotuloCarregando,
  variante = 'primario',
}: {
  children: React.ReactNode;
  rotuloCarregando: string;
  variante?: 'primario' | 'neutro' | 'fantasma';
}) {
  const { pending } = useFormStatus();
  return (
    <Botao
      type="submit"
      variante={variante}
      carregando={pending}
      rotuloCarregando={rotuloCarregando}
    >
      {children}
    </Botao>
  );
}

/** Confirmação e recusa de um formulário, no lugar em que a ação aconteceu. */
function Resposta({ estado }: { estado: EstadoReleaseTela }) {
  if (estado.erro) {
    return (
      <Aviso tom="erro" titulo="A gravação não passou">
        {estado.erro}
      </Aviso>
    );
  }
  if (estado.feito) {
    return <Aviso tom="sucesso">{estado.feito}</Aviso>;
  }
  return null;
}

/**
 * Recarrega a ficha quando uma gravação passa.
 *
 * A ficha inteira depende de cada gravação: concluir uma atualização muda a
 * cobertura do topo, e publicar a versão muda o aviso de rascunho. Redesenhar
 * só o pedaço tocado deixaria o resto da tela afirmando o que já não é verdade.
 */
function useRecarregarQuandoGravar(estado: EstadoReleaseTela): void {
  const router = useRouter();
  React.useEffect(() => {
    if (estado.feito) router.refresh();
  }, [estado.feito, estado.tentativa, router]);
}

/**
 * `datetime-local` → ISO com fuso, feito no navegador.
 *
 * Mesma costura de `HistoricoInteressado`: o campo entrega `2026-12-01T02:00`
 * sem fuso, e quem interpretaria isso seria o `new Date` do **servidor**, no
 * fuso dele. A conversão acontece aqui, que é o único lugar que sabe em que
 * fuso a pessoa está.
 */
function converterDatas(dados: FormData): FormData {
  for (const nome of CAMPOS_DE_DATA_HORA) {
    const valor = dados.get(nome);
    if (typeof valor !== 'string' || valor === '') continue;
    const data = new Date(valor);
    if (!Number.isNaN(data.getTime())) dados.set(nome, data.toISOString());
  }
  return dados;
}

/** Envio que converte as datas antes de chamar a ação de servidor. */
function useAcaoComDatas(acao: AcaoRelease): AcaoRelease {
  return React.useCallback(
    (anterior: EstadoReleaseTela, dados: FormData) => acao(anterior, converterDatas(dados)),
    [acao],
  );
}

// ---------------------------------------------------------------------------
// Identificação da versão
// ---------------------------------------------------------------------------

/**
 * Os dados da versão, e o botão que a publica.
 *
 * Publicar é preencher a data, e é por isso que não há um botão "Publicar"
 * separado do formulário: um botão à parte sugeriria que "publicada" é um
 * estado independente da data, e aí a tela poderia dizer "publicada em —".
 * O que a tela faz é explicar isso no apoio do campo.
 */
function Identificacao({
  ficha,
  acao,
  tokenCsrf,
}: {
  ficha: FichaDeRelease;
  acao: AcaoRelease;
  tokenCsrf: string;
}) {
  const [aberto, setAberto] = React.useState(false);
  const [estado, enviar] = useFormState(acao, ESTADO_RELEASE_TELA_INICIAL);
  useRecarregarQuandoGravar(estado);

  React.useEffect(() => {
    if (estado.feito) setAberto(false);
  }, [estado.feito, estado.tentativa]);

  return (
    <section aria-labelledby="rel-dados-titulo" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 id="rel-dados-titulo" className="text-[0.9375rem] font-medium text-ink">
          A versão
        </h2>
        {ficha.podeEditar && !aberto ? (
          <Botao variante="neutro" onClick={() => setAberto(true)}>
            <Pencil aria-hidden className="size-3.5" />
            Editar e publicar
          </Botao>
        ) : null}
      </div>

      <Resposta estado={estado} />

      {aberto ? (
        <form
          action={enviar}
          className="space-y-4 rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-5"
        >
          <input type="hidden" name={CAMPOS_RELEASE.csrf} value={tokenCsrf} />
          <input type="hidden" name={CAMPOS_RELEASE.release} value={ficha.id} />

          <div className="grid gap-4 sm:grid-cols-2">
            <Campo
              id="rel-edit-versao"
              name={CAMPOS_RELEASE.versao}
              rotulo="Número da versão"
              maxLength={LIMITES_RELEASE.versaoMax}
              defaultValue={estado.valores?.[CAMPOS_RELEASE.versao] ?? ficha.versao}
              erro={estado.campos?.[CAMPOS_RELEASE.versao]}
              autoComplete="off"
              required
            />
            <Selecao
              id="rel-edit-tipo"
              name={CAMPOS_RELEASE.tipo}
              rotulo="Tamanho da mudança"
              opcoes={TIPOS_RELEASE.map((tipo) => ({
                valor: tipo,
                rotulo: `${ROTULO_TIPO_RELEASE[tipo]} — ${APOIO_TIPO_RELEASE[tipo]}`,
              }))}
              defaultValue={estado.valores?.[CAMPOS_RELEASE.tipo] ?? ficha.tipo}
              erro={estado.campos?.[CAMPOS_RELEASE.tipo]}
              required
            />
          </div>

          <Campo
            id="rel-edit-publicado"
            name={CAMPOS_RELEASE.publicadoEm}
            type="date"
            rotulo="Publicada em"
            ajuda="Preencher a data publica a versão. Apagá-la devolve a versão a rascunho."
            defaultValue={
              estado.valores?.[CAMPOS_RELEASE.publicadoEm] ?? ficha.publicadoEmIso ?? ''
            }
            erro={estado.campos?.[CAMPOS_RELEASE.publicadoEm]}
          />

          <AreaTexto
            id="rel-edit-resumo"
            name={CAMPOS_RELEASE.resumo}
            rotulo="Resumo"
            rows={2}
            limite={LIMITES_RELEASE.resumoMax}
            maxLength={LIMITES_RELEASE.resumoMax}
            defaultValue={estado.valores?.[CAMPOS_RELEASE.resumo] ?? ficha.resumo ?? ''}
            erro={estado.campos?.[CAMPOS_RELEASE.resumo]}
          />

          <AreaTexto
            id="rel-edit-rollback"
            name={CAMPOS_RELEASE.rollback}
            rotulo="Estratégia de rollback"
            ajuda="Como voltar atrás se a atualização falhar."
            rows={3}
            limite={LIMITES_RELEASE.rollbackMax}
            maxLength={LIMITES_RELEASE.rollbackMax}
            defaultValue={
              estado.valores?.[CAMPOS_RELEASE.rollback] ?? ficha.estrategiaRollback ?? ''
            }
            erro={estado.campos?.[CAMPOS_RELEASE.rollback]}
          />

          <div className="flex flex-wrap items-center gap-2">
            <Enviar rotuloCarregando="Gravando a versão">Gravar versão</Enviar>
            <Botao variante="fantasma" type="button" onClick={() => setAberto(false)}>
              Cancelar
            </Botao>
          </div>
        </form>
      ) : (
        <dl className="grid gap-x-6 gap-y-3 rounded-lg border border-line bg-surface p-4 text-sm shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:grid-cols-2 sm:p-5">
          <div className="space-y-0.5">
            <dt className="text-xs uppercase tracking-wide text-muted">Tamanho da mudança</dt>
            <dd>
              <Etiqueta tom={tomDoTipoRelease(ficha.tipo)}>
                {ROTULO_TIPO_RELEASE[ficha.tipo]}
              </Etiqueta>
            </dd>
          </div>
          <div className="space-y-0.5">
            <dt className="text-xs uppercase tracking-wide text-muted">Publicação</dt>
            <dd className="tabular-nums text-ink-soft">
              {ficha.publicadoEm ?? <span className="text-muted">Rascunho, ainda não publicada</span>}
            </dd>
          </div>
          <div className="space-y-0.5 sm:col-span-2">
            <dt className="text-xs uppercase tracking-wide text-muted">Resumo</dt>
            <dd className="leading-relaxed text-ink-soft [overflow-wrap:anywhere]">
              {ficha.resumo ?? <span className="text-muted">Sem resumo</span>}
            </dd>
          </div>
          <div className="space-y-0.5 sm:col-span-2">
            <dt className="text-xs uppercase tracking-wide text-muted">Estratégia de rollback</dt>
            <dd className="whitespace-pre-line leading-relaxed text-ink-soft [overflow-wrap:anywhere]">
              {ficha.estrategiaRollback ?? (
                <span className="text-muted">
                  Nenhuma escrita. Enquanto ela faltar, quem precisar reverter uma atualização desta
                  versão vai decidir o procedimento na hora.
                </span>
              )}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Notas de versão
// ---------------------------------------------------------------------------

/** O formulário de uma nota: acrescenta quando `nota` é nula, edita quando não. */
function FormularioDeNota({
  releaseId,
  nota,
  acao,
  tokenCsrf,
  aoFechar,
}: {
  releaseId: string;
  nota: NotaDeRelease | null;
  acao: AcaoRelease;
  tokenCsrf: string;
  aoFechar: () => void;
}) {
  const [estado, enviar] = useFormState(acao, ESTADO_RELEASE_TELA_INICIAL);
  useRecarregarQuandoGravar(estado);

  React.useEffect(() => {
    if (estado.feito) aoFechar();
    // `aoFechar` fora das dependências de propósito: ela vem nova a cada
    // render do pai, e incluí-la refecharia o formulário a cada digitação.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estado.feito, estado.tentativa]);

  const sufixo = nota ? nota.id : 'nova';

  return (
    <form
      action={enviar}
      className="space-y-4 rounded-lg border border-line bg-surface-sunken/40 p-4 sm:p-5"
    >
      <input type="hidden" name={CAMPOS_RELEASE.csrf} value={tokenCsrf} />
      <input type="hidden" name={CAMPOS_RELEASE.release} value={releaseId} />
      {nota ? <input type="hidden" name={CAMPOS_RELEASE.nota} value={nota.id} /> : null}

      <Resposta estado={estado} />

      <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        <Selecao
          id={`rel-nota-tipo-${sufixo}`}
          name={CAMPOS_RELEASE.tipoNota}
          rotulo="Tipo"
          opcoes={TIPOS_NOTA.map((tipo) => ({ valor: tipo, rotulo: ROTULO_TIPO_NOTA[tipo] }))}
          // Sem `vazio`, por D-B60: a opção vazia é pulada pelo navegador e o
          // seletor mandaria a primeira de verdade sem ninguém escolher.
          defaultValue={estado.valores?.[CAMPOS_RELEASE.tipoNota] ?? nota?.tipo ?? 'FUNCIONALIDADE'}
          erro={estado.campos?.[CAMPOS_RELEASE.tipoNota]}
          required
        />
        <Campo
          autoFocus
          id={`rel-nota-titulo-${sufixo}`}
          name={CAMPOS_RELEASE.tituloNota}
          rotulo="O que mudou"
          ajuda="Uma frase, do ponto de vista de quem usa o sistema."
          maxLength={LIMITES_RELEASE.tituloNotaMax}
          defaultValue={estado.valores?.[CAMPOS_RELEASE.tituloNota] ?? nota?.titulo ?? ''}
          erro={estado.campos?.[CAMPOS_RELEASE.tituloNota]}
          autoComplete="off"
          required
        />
      </div>

      <AreaTexto
        id={`rel-nota-detalhe-${sufixo}`}
        name={CAMPOS_RELEASE.detalheNota}
        rotulo="Detalhe"
        ajuda="Opcional. Onde a mudança aparece, o que ela exige, o que a equipe precisa avisar."
        rows={3}
        limite={LIMITES_RELEASE.detalheNotaMax}
        maxLength={LIMITES_RELEASE.detalheNotaMax}
        defaultValue={estado.valores?.[CAMPOS_RELEASE.detalheNota] ?? nota?.detalhe ?? ''}
        erro={estado.campos?.[CAMPOS_RELEASE.detalheNota]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Enviar rotuloCarregando="Gravando a nota">{nota ? 'Gravar nota' : 'Acrescentar nota'}</Enviar>
        <Botao variante="fantasma" type="button" onClick={aoFechar}>
          Cancelar
        </Botao>
      </div>
    </form>
  );
}

/** O botão que retira uma nota, com a própria resposta ao lado. */
function RemoverNota({
  releaseId,
  nota,
  acao,
  tokenCsrf,
}: {
  releaseId: string;
  nota: NotaDeRelease;
  acao: AcaoRelease;
  tokenCsrf: string;
}) {
  const [estado, enviar] = useFormState(acao, ESTADO_RELEASE_TELA_INICIAL);
  useRecarregarQuandoGravar(estado);

  return (
    <form action={enviar}>
      <input type="hidden" name={CAMPOS_RELEASE.csrf} value={tokenCsrf} />
      <input type="hidden" name={CAMPOS_RELEASE.release} value={releaseId} />
      <input type="hidden" name={CAMPOS_RELEASE.nota} value={nota.id} />
      <Enviar variante="fantasma" rotuloCarregando="Retirando">
        <Trash2 aria-hidden className="size-3.5" />
        <span className="sr-only sm:not-sr-only">Retirar</span>
      </Enviar>
      {estado.erro ? (
        <p className="mt-1 text-xs text-danger" role="alert">
          {estado.erro}
        </p>
      ) : null}
    </form>
  );
}

/**
 * A nota de versão, agrupada por tipo.
 *
 * Grupos com título, e não uma tabela: a nota de versão se lê, não se compara —
 * o que o leitor procura é "o que é novo", e o agrupamento responde isso sem
 * ele varrer uma coluna de tipo. Tipo sem nota nenhuma não aparece: cabeçalho
 * vazio é ruído que afirma que a seção existe.
 */
function Notas({
  ficha,
  acoes,
  tokenCsrf,
}: {
  ficha: FichaDeRelease;
  acoes: AcoesDaFichaDeRelease;
  tokenCsrf: string;
}) {
  const [editando, setEditando] = React.useState<string | null>(null);
  const [acrescentando, setAcrescentando] = React.useState(false);
  const grupos = notasPorTipo(ficha.notas);

  return (
    <section aria-labelledby="rel-notas-titulo" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 id="rel-notas-titulo" className="text-[0.9375rem] font-medium text-ink">
            Notas de versão
          </h2>
          <p className="max-w-prose text-sm leading-relaxed text-muted">
            O que esta versão entrega, do ponto de vista de quem usa o sistema: funcionalidade,
            melhoria e correção.
          </p>
        </div>
        {ficha.podeEditar && !acrescentando ? (
          <Botao variante="neutro" onClick={() => setAcrescentando(true)}>
            <Plus aria-hidden className="size-3.5" />
            Acrescentar nota
          </Botao>
        ) : null}
      </div>

      {acrescentando ? (
        <FormularioDeNota
          releaseId={ficha.id}
          nota={null}
          acao={acoes.nota}
          tokenCsrf={tokenCsrf}
          aoFechar={() => setAcrescentando(false)}
        />
      ) : null}

      {ficha.notas.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-strong bg-surface-sunken/40 px-4 py-8 text-center">
          <p className="text-[0.9375rem] font-medium text-ink">Nenhuma nota escrita</p>
          <p className="mx-auto mt-1 max-w-prose text-sm leading-relaxed text-muted">
            Sem nota, quem for atualizar o ambiente de um cliente não tem o que dizer a ele sobre o
            que muda.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {grupos.map((grupo) => (
            <div key={grupo.tipo} className="space-y-2">
              <h3 className="flex items-center gap-2 text-xs uppercase tracking-wide text-muted">
                <Etiqueta tom={tomDoTipoNota(grupo.tipo)}>{ROTULO_TIPO_NOTA[grupo.tipo]}</Etiqueta>
                <span className="tabular-nums">{grupo.notas.length}</span>
              </h3>
              <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
                {grupo.notas.map((nota) =>
                  editando === nota.id ? (
                    <li key={nota.id} className="p-3 sm:p-4">
                      <FormularioDeNota
                        releaseId={ficha.id}
                        nota={nota}
                        acao={acoes.nota}
                        tokenCsrf={tokenCsrf}
                        aoFechar={() => setEditando(null)}
                      />
                    </li>
                  ) : (
                    <li
                      key={nota.id}
                      className="flex items-start justify-between gap-3 px-3 py-3 transition-colors duration-150 hover:bg-surface-sunken/50 sm:px-4"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm font-medium text-ink [overflow-wrap:anywhere]">
                          {nota.titulo}
                        </p>
                        {nota.detalhe ? (
                          <p className="whitespace-pre-line text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">
                            {nota.detalhe}
                          </p>
                        ) : null}
                      </div>
                      {ficha.podeEditar ? (
                        <div className="flex shrink-0 items-center gap-1">
                          <Botao
                            variante="fantasma"
                            onClick={() => setEditando(nota.id)}
                          >
                            <Pencil aria-hidden className="size-3.5" />
                            <span className="sr-only sm:not-sr-only">Editar</span>
                          </Botao>
                          <RemoverNota
                            releaseId={ficha.id}
                            nota={nota}
                            acao={acoes.removerNota}
                            tokenCsrf={tokenCsrf}
                          />
                        </div>
                      ) : null}
                    </li>
                  ),
                )}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Cobertura: quais clientes e ambientes receberam a versão
// ---------------------------------------------------------------------------

/** O formulário que agenda a atualização de um ambiente. */
function Agendar({
  ficha,
  acao,
  tokenCsrf,
  aoFechar,
}: {
  ficha: FichaDeRelease;
  acao: AcaoRelease;
  tokenCsrf: string;
  aoFechar: () => void;
}) {
  const comDatas = useAcaoComDatas(acao);
  const [estado, enviar] = useFormState(comDatas, ESTADO_RELEASE_TELA_INICIAL);
  useRecarregarQuandoGravar(estado);

  const [empresaId, setEmpresaId] = React.useState(
    estado.valores?.[CAMPOS_RELEASE.empresa] ?? ficha.empresas[0]?.id ?? '',
  );

  React.useEffect(() => {
    if (estado.feito) aoFechar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estado.feito, estado.tentativa]);

  const empresa = ficha.empresas.find((e) => e.id === empresaId) ?? null;

  if (ficha.empresas.length === 0) {
    return (
      <Aviso tom="informacao" titulo="Nenhum cliente para atualizar">
        A versão vai para empresas que já deixaram de ser prospect. Assim que um interessado for
        ganho e promovido a cliente, ele aparece aqui.
      </Aviso>
    );
  }

  return (
    <form
      action={enviar}
      className="space-y-4 rounded-lg border border-line bg-surface-sunken/40 p-4 sm:p-5"
    >
      <input type="hidden" name={CAMPOS_RELEASE.csrf} value={tokenCsrf} />
      <input type="hidden" name={CAMPOS_RELEASE.release} value={ficha.id} />

      <Resposta estado={estado} />

      <div className="grid gap-4 sm:grid-cols-2">
        <Selecao
          id="rel-ag-empresa"
          name={CAMPOS_RELEASE.empresa}
          rotulo="Cliente"
          opcoes={ficha.empresas.map((e) => ({ valor: e.id, rotulo: e.razaoSocial }))}
          value={empresaId}
          onChange={(evento) => setEmpresaId(evento.target.value)}
          erro={estado.campos?.[CAMPOS_RELEASE.empresa]}
          required
        />
        <Selecao
          key={empresaId}
          id="rel-ag-ambiente"
          name={CAMPOS_RELEASE.ambiente}
          rotulo="Ambiente"
          ajuda={
            empresa && empresa.ambientes.length === 0
              ? 'Este cliente não tem ambiente cadastrado. O registro fica na empresa.'
              : 'Escolha o ambiente que recebe a versão.'
          }
          opcoes={[
            { valor: SEM_AMBIENTE, rotulo: 'Sem ambiente definido' },
            ...(empresa?.ambientes ?? []).map((a) => ({
              valor: a.id,
              rotulo: `${a.nome} (${a.tipo.toLowerCase()})`,
            })),
          ]}
          defaultValue={estado.valores?.[CAMPOS_RELEASE.ambiente] ?? SEM_AMBIENTE}
          erro={estado.campos?.[CAMPOS_RELEASE.ambiente]}
        />
      </div>

      <Campo
        id="rel-ag-quando"
        name={CAMPOS_RELEASE.agendadoPara}
        type="datetime-local"
        rotulo="Janela combinada"
        ajuda="Data e hora em que a equipe vai atualizar. Tem de ser no futuro."
        defaultValue={estado.valores?.[CAMPOS_RELEASE.agendadoPara] ?? ''}
        erro={estado.campos?.[CAMPOS_RELEASE.agendadoPara]}
        required
      />

      <AreaTexto
        id="rel-ag-observacao"
        name={CAMPOS_RELEASE.observacao}
        rotulo="Observação"
        ajuda="Opcional. O que a equipe combinou com o cliente sobre esta janela."
        rows={2}
        limite={LIMITES_RELEASE.observacaoMax}
        maxLength={LIMITES_RELEASE.observacaoMax}
        defaultValue={estado.valores?.[CAMPOS_RELEASE.observacao] ?? ''}
        erro={estado.campos?.[CAMPOS_RELEASE.observacao]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Enviar rotuloCarregando="Agendando">Agendar atualização</Enviar>
        <Botao variante="fantasma" type="button" onClick={aoFechar}>
          Cancelar
        </Botao>
      </div>
    </form>
  );
}

/**
 * O avanço de estado de uma atualização.
 *
 * O seletor oferece **só** os destinos válidos, que vêm do servidor
 * (`proximos`) e não de uma segunda cópia das transições aqui: duas versões da
 * mesma regra é a receita para a tela oferecer o que a gravação recusa. Estado
 * sem saída nenhuma não ganha formulário — ele ganha a frase que diz por quê.
 */
function AvancarAtualizacao({
  releaseId,
  atualizacao,
  acao,
  tokenCsrf,
}: {
  releaseId: string;
  atualizacao: AtualizacaoDeAmbiente;
  acao: AcaoRelease;
  tokenCsrf: string;
}) {
  const [estado, enviar] = useFormState(acao, ESTADO_RELEASE_TELA_INICIAL);
  useRecarregarQuandoGravar(estado);
  const [destino, setDestino] = React.useState<string>(ESTADO_NAO_ESCOLHIDO);

  if (atualizacao.proximos.length === 0) {
    return (
      <p className="text-xs leading-relaxed text-muted">
        Revertido é o fim desta linha. Subir a mesma versão de novo é uma atualização nova, com
        janela própria.
      </p>
    );
  }

  return (
    <form action={enviar} className="space-y-3">
      <input type="hidden" name={CAMPOS_RELEASE.csrf} value={tokenCsrf} />
      <input type="hidden" name={CAMPOS_RELEASE.release} value={releaseId} />
      <input type="hidden" name={CAMPOS_RELEASE.atualizacao} value={atualizacao.id} />

      <Resposta estado={estado} />

      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <Selecao
          id={`rel-dep-estado-${atualizacao.id}`}
          name={CAMPOS_RELEASE.estado}
          rotulo="Novo estado"
          opcoes={atualizacao.proximos.map((e) => ({
            valor: e,
            rotulo: `${ROTULO_ESTADO_DEPLOY[e]} — ${APOIO_ESTADO_DEPLOY[e]}`,
          }))}
          // Com `vazio` aqui a opção desabilitada seria pulada pelo navegador
          // (D-B60), então o estado nasce escolhido na primeira opção e o
          // controle de verdade é o botão, que a pessoa precisa apertar.
          value={destino === ESTADO_NAO_ESCOLHIDO ? atualizacao.proximos[0] : destino}
          onChange={(evento) => setDestino(evento.target.value)}
          erro={estado.campos?.[CAMPOS_RELEASE.estado]}
          required
        />
        <Enviar variante="neutro" rotuloCarregando="Gravando">
          Gravar estado
        </Enviar>
      </div>

      {/* A causa só aparece quando o destino é falha: campo de causa sempre
          visível sugeriria que toda mudança de estado pede justificativa, e a
          pessoa aprenderia a ignorá-lo. */}
      {(destino === ESTADO_NAO_ESCOLHIDO ? atualizacao.proximos[0] : destino) ===
      ESTADO_QUE_EXIGE_CAUSA ? (
        <AreaTexto
          id={`rel-dep-causa-${atualizacao.id}`}
          name={CAMPOS_RELEASE.causa}
          rotulo="Causa da falha"
          ajuda="O que impediu a atualização. É o que alguém vai ler ao investigar depois."
          rows={2}
          limite={LIMITES_RELEASE.causaMax}
          maxLength={LIMITES_RELEASE.causaMax}
          defaultValue={estado.valores?.[CAMPOS_RELEASE.causa] ?? ''}
          erro={estado.campos?.[CAMPOS_RELEASE.causa]}
          required
        />
      ) : null}
    </form>
  );
}

/** Uma linha da cobertura: o cliente, o ambiente, o estado e as datas. */
function LinhaDaCobertura({
  releaseId,
  atualizacao,
  podeEditar,
  acao,
  tokenCsrf,
}: {
  releaseId: string;
  atualizacao: AtualizacaoDeAmbiente;
  podeEditar: boolean;
  acao: AcaoRelease;
  tokenCsrf: string;
}) {
  return (
    <li className="space-y-3 px-3 py-3 sm:px-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium text-ink [overflow-wrap:anywhere]">
            {atualizacao.razaoSocial}
          </p>
          <p className="text-xs text-muted [overflow-wrap:anywhere]">
            {atualizacao.ambienteNome ?? 'Sem ambiente definido'}
          </p>
        </div>
        <Etiqueta tom={tomDoEstadoDeploy(atualizacao.estado)}>
          {ROTULO_ESTADO_DEPLOY[atualizacao.estado]}
        </Etiqueta>
      </div>

      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <div className="flex items-center gap-1">
          <dt>Janela</dt>
          <dd className="tabular-nums text-ink-soft">{atualizacao.agendadoPara}</dd>
        </div>
        {atualizacao.iniciadoEm ? (
          <div className="flex items-center gap-1">
            <dt>Início</dt>
            <dd className="tabular-nums text-ink-soft">{atualizacao.iniciadoEm}</dd>
          </div>
        ) : null}
        {atualizacao.concluidoEm ? (
          <div className="flex items-center gap-1">
            <dt>Fim</dt>
            <dd className="tabular-nums text-ink-soft">{atualizacao.concluidoEm}</dd>
          </div>
        ) : null}
        {atualizacao.revertidoEm ? (
          <div className="flex items-center gap-1">
            <dt>Revertido</dt>
            <dd className="tabular-nums text-ink-soft">{atualizacao.revertidoEm}</dd>
          </div>
        ) : null}
      </dl>

      {atualizacao.causaFalha ? (
        <div className="space-y-0.5 rounded-md border border-danger/25 bg-danger-bg px-3 py-2">
          <p className="text-xs uppercase tracking-wide text-danger">
            Causa da falha{atualizacao.falhouEm ? ` · ${atualizacao.falhouEm}` : ''}
          </p>
          <p className="whitespace-pre-line text-xs leading-relaxed text-danger [overflow-wrap:anywhere]">
            {atualizacao.causaFalha}
          </p>
        </div>
      ) : null}

      {atualizacao.observacao ? (
        <p className="whitespace-pre-line text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">
          {atualizacao.observacao}
        </p>
      ) : null}

      {podeEditar ? (
        <AvancarAtualizacao
          releaseId={releaseId}
          atualizacao={atualizacao}
          acao={acao}
          tokenCsrf={tokenCsrf}
        />
      ) : null}
    </li>
  );
}

/**
 * Onde a versão chegou.
 *
 * Lista e não tabela, inclusive no desktop: cada linha carrega estado, três
 * datas, uma causa de falha que pode ter parágrafos e um formulário de avanço —
 * conteúdo que uma célula de tabela comprime até ficar ilegível. A comparação
 * entre clientes acontece pela etiqueta de estado, que é o que se varre.
 */
function Cobertura({
  ficha,
  acoes,
  tokenCsrf,
}: {
  ficha: FichaDeRelease;
  acoes: AcoesDaFichaDeRelease;
  tokenCsrf: string;
}) {
  const [agendando, setAgendando] = React.useState(false);

  return (
    <section aria-labelledby="rel-cobertura-titulo" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 id="rel-cobertura-titulo" className="text-[0.9375rem] font-medium text-ink">
            Quem recebeu esta versão
          </h2>
          <p className="max-w-prose text-sm leading-relaxed text-muted">
            O registro do que a equipe fez em cada ambiente. Nada aqui executa a atualização: quem
            muda o ambiente é a operação, e esta tela guarda a janela, o resultado e a causa de uma
            falha.
          </p>
          <p className="text-xs tabular-nums text-muted">
            {ficha.cobertura.concluidos === 0
              ? 'Nenhum ambiente nesta versão'
              : `${ficha.cobertura.clientes} ${
                  ficha.cobertura.clientes === 1 ? 'cliente' : 'clientes'
                } · ${ficha.cobertura.concluidos} ${
                  ficha.cobertura.concluidos === 1 ? 'ambiente' : 'ambientes'
                }`}
            {ficha.cobertura.emAberto > 0 ? ` · ${ficha.cobertura.emAberto} em aberto` : ''}
            {ficha.cobertura.falhas > 0 ? ` · ${ficha.cobertura.falhas} com falha` : ''}
            {ficha.cobertura.revertidos > 0
              ? ` · ${ficha.cobertura.revertidos} ${
                  ficha.cobertura.revertidos === 1 ? 'revertido' : 'revertidos'
                }`
              : ''}
          </p>
        </div>
        {ficha.podeEditar && !agendando ? (
          <Botao variante="neutro" onClick={() => setAgendando(true)}>
            <Plus aria-hidden className="size-3.5" />
            Agendar atualização
          </Botao>
        ) : null}
      </div>

      {agendando ? (
        <Agendar
          ficha={ficha}
          acao={acoes.agendar}
          tokenCsrf={tokenCsrf}
          aoFechar={() => setAgendando(false)}
        />
      ) : null}

      {ficha.atualizacoes.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-strong bg-surface-sunken/40 px-4 py-8 text-center">
          <p className="text-[0.9375rem] font-medium text-ink">Nenhuma atualização registrada</p>
          <p className="mx-auto mt-1 max-w-prose text-sm leading-relaxed text-muted">
            {ficha.rascunho
              ? 'Esta versão ainda é rascunho. Publique-a quando as notas estiverem escritas e agende a primeira janela.'
              : 'Agende a janela combinada com o primeiro cliente e registre o resultado quando a atualização acontecer.'}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          {ficha.atualizacoes.map((atualizacao) => (
            <LinhaDaCobertura
              key={atualizacao.id}
              releaseId={ficha.id}
              atualizacao={atualizacao}
              podeEditar={ficha.podeEditar}
              acao={acoes.estado}
              tokenCsrf={tokenCsrf}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export function ReleaseFicha({
  ficha,
  acoes,
  tokenCsrf,
}: {
  ficha: FichaDeRelease;
  acoes: AcoesDaFichaDeRelease;
  tokenCsrf: string;
}) {
  return (
    <div className="space-y-8">
      {ficha.rascunho ? (
        <Aviso tom="informacao" titulo="Esta versão é um rascunho">
          Ela não foi publicada: escreva as notas, confira a estratégia de rollback e preencha a
          data de publicação quando a versão estiver pronta. O agendamento já funciona, porque a
          equipe às vezes combina a janela antes de fechar a nota de versão.
        </Aviso>
      ) : null}

      <Identificacao ficha={ficha} acao={acoes.release} tokenCsrf={tokenCsrf} />
      <Notas ficha={ficha} acoes={acoes} tokenCsrf={tokenCsrf} />
      <Cobertura ficha={ficha} acoes={acoes} tokenCsrf={tokenCsrf} />
    </div>
  );
}
