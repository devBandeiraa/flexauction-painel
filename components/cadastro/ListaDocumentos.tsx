'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Check, Download, ExternalLink, FileText, Plus, ShieldAlert, Upload } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { cn } from '@/lib/utils';
import {
  ESTADO_DOCUMENTOS_INICIAL,
  MENSAGEM_ENVIO_SEM_RESPOSTA,
  type EstadoDocumentos,
} from '@/lib/cadastro/estados';
import type {
  DossieNaTela,
  GrupoDocumento,
  VersaoNaTela,
} from '@/lib/cadastro/visao-documentos';
import type { StatusDocumento } from '@/lib/dominio/documentos';

export type AcaoDocumento = (
  anterior: EstadoDocumentos,
  dados: FormData,
) => Promise<EstadoDocumentos>;

export type ListaDocumentosProps = {
  acao: AcaoDocumento;
  tokenCsrf: string;
  grupos: readonly GrupoDocumento[];
  /** Endereço da rota que emite o link assinado e entrega o arquivo. */
  rotaArquivo: string;
  /**
   * Tem `documento.enviar`? Sem a permissão, a lista fica em leitura: os
   * arquivos já enviados continuam visíveis (quem lê o dossiê os vê), e o
   * campo de arquivo sai da tela. `enviarDocumento` recusaria de qualquer
   * forma e registraria a recusa na trilha — mostrar o campo seria convidar a
   * pessoa a escolher um arquivo de 15 MB para ouvir "não" no fim (D-278).
   */
  podeEnviar: boolean;
};

const TOM_POR_STATUS: Record<StatusDocumento, TomEtiqueta> = {
  AUSENTE: 'neutro',
  PENDENTE: 'informacao',
  APROVADO: 'sucesso',
  RECUSADO: 'erro',
  REENVIAR: 'alerta',
};

const EXIGENCIA: Record<GrupoDocumento['obrigatoriedade'], string> = {
  OBRIGATORIO: 'Obrigatório',
  CONDICIONAL: 'Quando aplicável',
  OPCIONAL: 'Opcional',
};

/** Endereço que abre (ou baixa) uma versão pela rota de link assinado. */
function enderecoDoArquivo(
  rotaArquivo: string,
  documentoId: string,
  acao: 'abrir' | 'baixar',
  versaoId?: string,
): string {
  const parametros = new URLSearchParams({ documento: documentoId, acao });
  if (versaoId) parametros.set('versao', versaoId);
  // `rotaArquivo` pode já trazer parâmetro — é como a pasta da empresa diz à
  // rota para qual lista voltar (`?volta=`, tarefa 4.7). Juntar sempre com `?`
  // produziria dois, e o segundo viraria parte do valor do primeiro.
  const juncao = rotaArquivo.includes('?') ? '&' : '?';
  return `${rotaArquivo}${juncao}${parametros.toString()}`;
}

function LinkDeArquivo({
  href,
  children,
  Icone,
  baixar,
}: {
  href: string;
  children: React.ReactNode;
  Icone: typeof ExternalLink;
  baixar?: boolean;
}) {
  return (
    // `<a>` comum, e não `<Link>`: o destino é um arquivo servido pela rota,
    // não uma rota do roteador do Next — pré-carregar não faz sentido e abrir
    // numa aba nova é o comportamento que se espera de um documento.
    <a
      href={href}
      target={baixar ? undefined : '_blank'}
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 rounded-sm text-xs font-medium text-coral-text underline-offset-4 transition-colors hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15"
    >
      <Icone className="h-3.5 w-3.5" aria-hidden="true" />
      {children}
    </a>
  );
}

/** Uma versão no histórico: número, quando, quem, estado e o motivo, se houver. */
function LinhaVersao({
  versao,
  rotaArquivo,
  documentoId,
}: {
  versao: VersaoNaTela;
  rotaArquivo: string;
  documentoId: string;
}) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 gap-y-1 py-2 text-xs text-muted">
      <span className="font-medium tabular-nums text-ink-soft">v{versao.numero}</span>
      <span className="min-w-0 break-all">{versao.nome}</span>
      <span aria-hidden="true">·</span>
      <span className="tabular-nums">{versao.enviadoEm}</span>
      <span aria-hidden="true">·</span>
      <span>{versao.rotuloStatus}</span>
      {versao.abrivel ? (
        <LinkDeArquivo
          href={enderecoDoArquivo(rotaArquivo, documentoId, 'abrir', versao.id)}
          Icone={ExternalLink}
        >
          Abrir
        </LinkDeArquivo>
      ) : null}
      {versao.motivo ? (
        <p className="w-full text-xs leading-relaxed text-muted">Motivo: {versao.motivo}</p>
      ) : null}
    </li>
  );
}

/** O arquivo que vale agora, com o que fazer com ele. */
function ArquivoAtual({
  dossie,
  rotaArquivo,
  mostrarEstado,
}: {
  dossie: DossieNaTela;
  rotaArquivo: string;
  mostrarEstado: boolean;
}) {
  const atual = dossie.atual;
  const anteriores = dossie.versoes.filter((versao) => !versao.atual);

  return (
    <div className="mt-4 rounded-md border border-line bg-surface-sunken px-3.5 py-3">
      {dossie.titulo ? (
        <p className="mb-2 break-words text-[0.8125rem] font-medium text-ink">{dossie.titulo}</p>
      ) : null}

      {atual ? (
        <>
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="flex min-w-0 items-start gap-2.5">
              <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
              <div className="min-w-0">
                <p className="break-all text-[0.8125rem] font-medium text-ink">{atual.nome}</p>
                <p className="mt-0.5 text-xs text-muted">
                  <span className="tabular-nums">{atual.tamanho}</span>
                  {' · versão '}
                  <span className="tabular-nums">{atual.numero}</span>
                  {' · enviado em '}
                  <span className="tabular-nums">{atual.enviadoEm}</span>
                  {' por '}
                  {atual.enviadoPor}
                </p>
              </div>
            </div>
            {mostrarEstado ? (
              <Etiqueta tom={TOM_POR_STATUS[dossie.status]} descricao={dossie.descricaoStatus}>
                {dossie.rotuloStatus}
              </Etiqueta>
            ) : null}
          </div>

          {atual.abrivel ? (
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
              <LinkDeArquivo
                href={enderecoDoArquivo(rotaArquivo, dossie.id, 'abrir')}
                Icone={ExternalLink}
              >
                Abrir
              </LinkDeArquivo>
              <LinkDeArquivo
                href={enderecoDoArquivo(rotaArquivo, dossie.id, 'baixar')}
                Icone={Download}
                baixar
              >
                Baixar
              </LinkDeArquivo>
            </div>
          ) : (
            <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-muted">
              <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                O arquivo está em verificação de segurança e fica disponível quando a varredura
                terminar.
              </span>
            </p>
          )}

          {/* Nota de uma linha, e não um bloco tingido: o fato é secundário e
              aparece em todo arquivo quando não há antivírus configurado. Seis
              blocos azuis iguais empilhados afogariam a recusa que importa. */}
          {atual.varreduraIncerta ? (
            <p className="mt-2.5 flex items-start gap-1.5 text-xs leading-relaxed text-muted">
              <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                Varredura antivírus inconclusiva. O arquivo continua no cadastro, e a equipe Flex vê
                este aviso junto com ele.
              </span>
            </p>
          ) : null}

          {atual.motivo ? (
            <Aviso
              tom={dossie.status === 'RECUSADO' ? 'erro' : 'alerta'}
              titulo={dossie.rotuloStatus}
              className="mt-3"
            >
              {atual.motivo}
            </Aviso>
          ) : null}
        </>
      ) : (
        // Dossiê sem versão atual não deveria existir; se existir, a tela diz o
        // que sabe em vez de desenhar uma linha vazia.
        <p className="text-[0.8125rem] text-muted">
          Este documento foi registrado, mas nenhum arquivo está ativo nele. Envie o arquivo outra
          vez.
        </p>
      )}

      {anteriores.length > 0 ? (
        <details className="mt-3 border-t border-line pt-2.5">
          <summary className="cursor-pointer list-none text-xs font-medium text-ink-soft transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
            <span className="underline decoration-line-strong underline-offset-4">
              Histórico de versões ({dossie.versoes.length})
            </span>
          </summary>
          <ol className="mt-1 divide-y divide-line">
            {dossie.versoes.map((versao) => (
              <LinhaVersao
                key={versao.id}
                versao={versao}
                rotaArquivo={rotaArquivo}
                documentoId={dossie.id}
              />
            ))}
          </ol>
        </details>
      ) : null}
    </div>
  );
}

/**
 * Faixa de envio em andamento.
 *
 * A barra é **indeterminada**, e isso é escolha: a Server Action recebe o
 * arquivo inteiro antes de responder, então o servidor não tem como informar
 * porcentagem. Inventar uma seria pior que não ter nenhuma — e o nome do
 * arquivo com "Enviando" é o que a pessoa precisa saber. Em
 * `prefers-reduced-motion` a barra sai de cena e o texto fica sozinho, porque
 * barra parada parece envio travado.
 */
function EnvioEmAndamento({ nome, enviando }: { nome: string | null; enviando: boolean }) {
  // A região vive no DOM desde a primeira pintura, e só o conteúdo entra e sai:
  // região inserida já com o texto dentro não é anunciada por leitor de tela.
  // É o padrão de `components/painel/CpfRepresentante.tsx`.
  return (
    <div aria-live="polite">
      {enviando ? (
        <div className="mt-3">
          <p className="text-xs font-medium text-ink-soft">
            Enviando {nome ?? 'o arquivo'}…
          </p>
          <div
            className="mt-1.5 h-0.5 w-full overflow-hidden rounded-full bg-line motion-reduce:hidden"
            aria-hidden="true"
          >
            <div className="h-full w-1/3 rounded-full bg-coral-deep animate-desliza" />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function BotaoEnviar({
  rotulo,
  habilitado,
  enviando,
}: {
  rotulo: string;
  habilitado: boolean;
  enviando: boolean;
}) {
  return (
    <Botao
      type="submit"
      variante="neutro"
      carregando={enviando}
      rotuloCarregando="Enviando o arquivo"
      disabled={!habilitado}
    >
      <Upload className="h-4 w-4" aria-hidden="true" />
      {rotulo}
    </Botao>
  );
}

/** Um tipo do catálogo: o que ele é, o que já foi enviado nele e o envio novo. */
function LinhaDocumento({
  grupo,
  acao,
  tokenCsrf,
  rotaArquivo,
  podeEnviar,
}: {
  grupo: GrupoDocumento;
  acao: AcaoDocumento;
  tokenCsrf: string;
  rotaArquivo: string;
  podeEnviar: boolean;
}) {
  const [estado, setEstado] = React.useState<EstadoDocumentos>(ESTADO_DOCUMENTOS_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const formulario = React.useRef<HTMLFormElement>(null);
  const roteador = useRouter();
  const [escolhido, setEscolhido] = React.useState<string | null>(null);
  const [erroLocal, setErroLocal] = React.useState<string | null>(null);

  // Já enviado e sem pendência: o campo de arquivo começa recolhido. Numa lista
  // de seis tipos, seis campos de arquivo abertos escondem o que importa, que é
  // o que ainda falta.
  const temArquivo = grupo.dossies.some((dossie) => dossie.atual !== null);
  const pedeAcao = grupo.dossies.some((dossie) => dossie.exigeAcao);
  const [aberto, setAberto] = React.useState(!temArquivo || pedeAcao);

  /**
   * Envia o arquivo chamando a Server Action **à mão**, e não por
   * `action={...}` com `useFormState`.
   *
   * O motivo é um defeito observado no navegador: quando a requisição da ação
   * falha no transporte (conexão caindo no meio de um arquivo de 15 MB, por
   * exemplo), a promessa da ação é rejeitada, o estado do formulário nunca
   * muda e a linha fica **sem aviso nenhum** — a pessoa clica, a barra
   * desaparece e nada acontece. Com a chamada explícita, a falha tem um
   * `catch` e vira texto na tela.
   *
   * Depois do envio aceito: limpa o campo e pede ao servidor a lista nova.
   * `router.refresh()` em vez de `revalidatePath` na ação: a página é
   * `force-dynamic` e não tem cache a invalidar — o que falta é só a tela
   * buscar de novo o que o servidor já sabe.
   */
  async function aoEnviar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;

    const dados = new FormData(evento.currentTarget);
    setEnviando(true);
    try {
      const resposta = await acao(ESTADO_DOCUMENTOS_INICIAL, dados);
      setEstado(resposta);
      if (resposta.enviado) {
        formulario.current?.reset();
        setEscolhido(null);
        setErroLocal(null);
        roteador.refresh();
      }
    } catch {
      // Falha de transporte: o servidor não viu a requisição, então não há
      // resposta de ação para desenhar. O texto mora em `estados.ts`, junto
      // com a medição que achou a causa.
      setEstado({ chaveTipo: grupo.chave, erro: MENSAGEM_ENVIO_SEM_RESPOSTA });
    } finally {
      setEnviando(false);
    }
  }

  const idArquivo = `arquivo-${grupo.chave}`;
  const idTitulo = `titulo-${grupo.chave}`;

  const rotuloBotao = grupo.multiplos
    ? 'Adicionar documento'
    : temArquivo
      ? 'Enviar nova versão'
      : 'Enviar documento';

  function aoEscolher(evento: React.ChangeEvent<HTMLInputElement>) {
    const arquivo = evento.target.files?.[0] ?? null;
    setEscolhido(arquivo ? arquivo.name : null);
    // Conferência de tamanho no navegador: evita subir 40 MB para receber a
    // recusa depois. O servidor confere de novo — esta é conveniência, não
    // validação.
    setErroLocal(
      arquivo && arquivo.size > grupo.tetoBytes
        ? `Este arquivo passa do limite de ${grupo.tetoLegivel}. Escolha outro.`
        : null,
    );
  }

  return (
    <li className="py-6 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-[0.9375rem] font-semibold leading-snug text-navy">{grupo.nome}</h3>
          <p className="mt-1 text-xs text-muted">
            {EXIGENCIA[grupo.obrigatoriedade]}
            {grupo.multiplos ? ' · aceita mais de um arquivo' : ''}
          </p>
        </div>
        <Etiqueta
          tom={TOM_POR_STATUS[grupo.status]}
          descricao={grupo.dossies[0]?.descricaoStatus}
        >
          {grupo.dossies.length > 1
            ? `${grupo.dossies.length} documentos`
            : grupo.dossies[0]?.rotuloStatus ?? 'Não enviado'}
        </Etiqueta>
      </div>

      {grupo.descricao ? (
        <p className="mt-2 max-w-[62ch] text-[0.8125rem] leading-relaxed text-ink-soft">
          {grupo.descricao}
        </p>
      ) : null}
      {grupo.condicao ? (
        <p className="mt-1.5 max-w-[62ch] text-xs leading-relaxed text-muted">{grupo.condicao}</p>
      ) : null}

      {grupo.dossies.map((dossie) => (
        <ArquivoAtual
          key={dossie.id}
          dossie={dossie}
          rotaArquivo={rotaArquivo}
          mostrarEstado={grupo.dossies.length > 1}
        />
      ))}

      {aberto && podeEnviar ? (
        <form ref={formulario} onSubmit={aoEnviar} className="mt-4 space-y-3">
          <input type="hidden" name="_csrf" value={tokenCsrf} />
          <input type="hidden" name="chaveTipo" value={grupo.chave} />
          {/* Qual dossiê esta versão substitui. Vai só no caso em que a tela
              mostra um e a pessoa clicou em "Enviar nova versão": em tipo de
              vários arquivos o formulário é de adicionar, e quem distingue é o
              nome. O servidor confere o id contra a empresa e o tipo — ele não
              é aceito de palavra — e sem ele a substituição de um documento de
              cadastro anterior nasceria como um segundo dossiê do mesmo tipo. */}
          {!grupo.multiplos && grupo.dossies.length === 1 ? (
            <input type="hidden" name="documentoId" value={grupo.dossies[0]!.id} />
          ) : null}

          {grupo.multiplos ? (
            <div className="max-w-sm">
              <Campo
                id={idTitulo}
                name="titulo"
                rotulo="Nome deste documento"
                ajuda="Como a equipe vai identificá-lo na lista."
                defaultValue={estado.titulo ?? ''}
                maxLength={120}
                erro={estado.erroTitulo}
              />
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor={idArquivo} className="sr-only">
              Arquivo de {grupo.nome}
            </label>
            <input
              id={idArquivo}
              name="arquivo"
              type="file"
              accept={grupo.extensoes}
              onChange={aoEscolher}
              aria-describedby={`${idArquivo}-limites`}
              className={cn(
                'block w-full max-w-sm cursor-pointer rounded-md border bg-surface text-[0.8125rem] text-ink-soft',
                'transition-colors file:mr-3 file:cursor-pointer file:border-0 file:border-r file:border-line',
                'file:bg-surface-sunken file:px-3 file:py-2.5 file:text-[0.8125rem] file:font-medium file:text-ink',
                'focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15',
                erroLocal ? 'border-danger' : 'border-line-strong hover:border-ink/25',
              )}
            />
            <BotaoEnviar
              rotulo={rotuloBotao}
              habilitado={escolhido !== null && !erroLocal}
              enviando={enviando}
            />
          </div>

          <p id={`${idArquivo}-limites`} className="text-xs text-muted">
            {grupo.formatos} até <span className="tabular-nums">{grupo.tetoLegivel}</span>.
          </p>

          <EnvioEmAndamento nome={escolhido} enviando={enviando} />

          {erroLocal ? (
            <Aviso tom="erro" urgente>
              {erroLocal}
            </Aviso>
          ) : null}
          {estado.erro ? (
            <Aviso tom="erro" urgente>
              {estado.erro}
            </Aviso>
          ) : null}
          {/* Confirmação discreta: a linha do arquivo logo acima já mostra o
              nome, o tamanho e a versão nova. Um bloco verde repetiria o que
              está à vista e competiria com a recusa de outra linha. */}
          {estado.enviado ? (
            <p className="flex items-start gap-1.5 text-xs font-medium text-success" role="status">
              <Check className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {estado.enviado.nome} recebido como versão {estado.enviado.numero}. A equipe Flex
                confere na análise.
              </span>
            </p>
          ) : null}
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setAberto(true)}
          className="mt-4 inline-flex items-center gap-1.5 rounded-sm text-xs font-medium text-coral-text underline-offset-4 transition-colors hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15"
        >
          {grupo.multiplos ? (
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {rotuloBotao}
        </button>
      )}
    </li>
  );
}

/**
 * Os documentos do cadastro (seção 4.4).
 *
 * A lista é o **catálogo** que a Flex exige, não a pasta de arquivos enviados:
 * tipo sem arquivo aparece como "Não enviado", que é justamente o que a pessoa
 * precisa ver. Cada tipo é uma linha separada por fio, e não um cartão — seis
 * cartões iguais empilhados escondem a diferença entre o que falta e o que já
 * está resolvido.
 *
 * Cada linha tem o seu próprio estado de formulário, então o erro de um arquivo
 * fica na linha daquele arquivo. Um estado único para a tela inteira faria o
 * erro do contrato social aparecer embaixo do cartão CNPJ.
 */
export function ListaDocumentos({
  acao,
  tokenCsrf,
  grupos,
  rotaArquivo,
  podeEnviar,
}: ListaDocumentosProps) {
  if (grupos.length === 0) {
    return (
      <Aviso tom="informacao" titulo="Nenhum documento solicitado">
        A equipe Flex ainda não configurou a lista de documentos deste cadastro. Você pode seguir
        para os próximos passos; se algum documento for necessário, nós pedimos por aqui.
      </Aviso>
    );
  }

  return (
    <ul className="divide-y divide-line border-y border-line py-6">
      {grupos.map((grupo) => (
        <LinhaDocumento
          key={grupo.chave}
          grupo={grupo}
          acao={acao}
          tokenCsrf={tokenCsrf}
          rotaArquivo={rotaArquivo}
          podeEnviar={podeEnviar}
        />
      ))}
    </ul>
  );
}
