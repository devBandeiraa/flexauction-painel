'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import {
  ChevronDown,
  Lock,
  Plus,
  Power,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Caixa } from '@/components/ui/Caixa';
import { Campo } from '@/components/ui/Campo';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { Selecao } from '@/components/ui/Selecao';
import { cn } from '@/lib/utils';
import {
  AJUDA_OBRIGATORIEDADE,
  ROTULO_OBRIGATORIEDADE,
  type Obrigatoriedade,
} from '@/lib/dominio/documentos';
import {
  CAIXA_MARCADA,
  CAMPO_CATALOGO,
  ESTADO_CATALOGO_INICIAL,
  type EstadoCatalogo,
} from '@/lib/documentos/estados-catalogo';
// Só tipo: `visao-catalogo` alcança o banco por dois níveis de import, e import
// por valor arrastaria `node:path` para o pacote do navegador (D-111).
import type { TipoNoCatalogo, VisaoCatalogo } from '@/lib/documentos/visao-catalogo';

export type AcaoCatalogo = (
  anterior: EstadoCatalogo,
  dados: FormData,
) => Promise<EstadoCatalogo>;

export type CatalogoDocumentosProps = {
  visao: VisaoCatalogo;
  tokenCsrf: string;
  acoes: {
    criar: AcaoCatalogo;
    editar: AcaoCatalogo;
    alternarAtivacao: AcaoCatalogo;
  };
};

/** Tom da etiqueta de exigência: obrigatório pesa mais que opcional. */
const TOM_EXIGENCIA: Record<Obrigatoriedade, 'informacao' | 'alerta' | 'neutro'> = {
  OBRIGATORIO: 'alerta',
  CONDICIONAL: 'informacao',
  OPCIONAL: 'neutro',
};

/**
 * O envio de um formulário: estado, bloqueio de clique repetido e releitura.
 *
 * Um `useAcao` por formulário — um por tipo na lista, mais o da criação — para
 * o aviso de um nunca aparecer embaixo do outro. Mesma costura de
 * `DocumentosInteressado` e `ControlesInteressado`.
 */
function useAcao(
  acao: AcaoCatalogo,
  tokenCsrf: string,
  /**
   * Última chance de recusar ou ajustar antes de enviar. Devolver um estado
   * cancela o envio e é ele que a tela mostra.
   */
  antesDeEnviar?: (dados: FormData) => EstadoCatalogo | null,
) {
  const [estado, setEstado] = React.useState<EstadoCatalogo>(ESTADO_CATALOGO_INICIAL);
  const [enviando, setEnviando] = React.useState(false);
  const roteador = useRouter();

  async function enviar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return null;

    const dados = new FormData(evento.currentTarget);
    dados.set('_csrf', tokenCsrf);

    const barrado = antesDeEnviar?.(dados);
    if (barrado) {
      setEstado(barrado);
      return null;
    }

    setEnviando(true);

    try {
      const resposta = await acao(estado, dados);
      setEstado(resposta ?? { salvo: true, tentativa: Date.now() });
      setEnviando(false);
      // Relê sempre, inclusive na recusa: a recusa mais comum aqui é a tela
      // desatualizada contra o banco (o primeiro arquivo de um tipo chegou
      // depois de a página ter sido desenhada), e sem a releitura a mensagem
      // fala de um estado que a tela continua não mostrando.
      roteador.refresh();
      return resposta ?? null;
    } catch {
      setEstado({
        erro:
          'A requisição não chegou ao servidor: a conexão falhou no caminho. Confira a internet ' +
          'e tente de novo — nada foi gravado.',
        tentativa: Date.now(),
      });
      setEnviando(false);
      return null;
    }
  }

  return { estado, enviando, enviar, limpar: () => setEstado(ESTADO_CATALOGO_INICIAL) };
}

/** Resposta do servidor, logo acima do botão que a provocou. */
function Resposta({ estado, salvo }: { estado: EstadoCatalogo; salvo: string }) {
  if (estado.erro) {
    return (
      <Aviso tom="erro" urgente key={estado.tentativa}>
        {estado.erro}
      </Aviso>
    );
  }
  if (estado.salvo) {
    // Texto vazio significa que outra parte da tela anuncia este sucesso.
    if (salvo === '') return null;
    return (
      <Aviso tom="sucesso" key={estado.tentativa}>
        {salvo}
      </Aviso>
    );
  }
  if (estado.semMudanca) {
    return (
      <Aviso tom="informacao" key={estado.tentativa}>
        A requisição passou e nada mudou: estes já eram os valores gravados.
      </Aviso>
    );
  }
  return null;
}

/** Linha de metadado: rótulo e valor, separados por ponto médio. */
function Meta({ itens }: { itens: Array<string | null> }) {
  const visiveis = itens.filter((i): i is string => Boolean(i));
  if (visiveis.length === 0) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
      {visiveis.map((item, indice) => (
        <React.Fragment key={item}>
          {indice > 0 ? (
            <span aria-hidden="true" className="text-line-strong">
              ·
            </span>
          ) : null}
          <span className="min-w-0 break-words">{item}</span>
        </React.Fragment>
      ))}
    </p>
  );
}

/** O que já depende do tipo, em contagens. É o que explica cada trava. */
function usoEmPalavras(tipo: TipoNoCatalogo): string[] {
  const { uso } = tipo;
  if (uso.dossies === 0) return ['Nenhum arquivo enviado neste tipo'];
  const frases = [
    uso.dossies === 1 ? '1 arquivo enviado' : `${uso.dossies} arquivos enviados`,
  ];
  if (uso.dossiesAguardando > 0) {
    frases.push(
      uso.dossiesAguardando === 1
        ? '1 esperando decisão'
        : `${uso.dossiesAguardando} esperando decisão`,
    );
  }
  if (uso.pendenciasVivas > 0) {
    frases.push(
      uso.pendenciasVivas === 1
        ? '1 pedido aberto com interessado'
        : `${uso.pendenciasVivas} pedidos abertos com interessados`,
    );
  }
  if (uso.organizacoesComVarios > 0) {
    frases.push(
      uso.organizacoesComVarios === 1
        ? '1 empresa com mais de um arquivo'
        : `${uso.organizacoesComVarios} empresas com mais de um arquivo`,
    );
  }
  return frases;
}

/**
 * O formulário do tipo: o mesmo para criar e para editar.
 *
 * Um formulário e não dois porque os campos são os mesmos e as regras também; o
 * que muda é a chave (digitada na criação, imutável depois) e o verbo do botão.
 * Dois formulários quase iguais é como um campo novo entra em um e falta no
 * outro.
 *
 * Inline, nunca em janela modal: configurar exigência é decisão que se toma
 * olhando o resto da lista — quantos tipos já são obrigatórios, o que o
 * interessado já recebe. Uma janela que cobre a lista esconde justamente o
 * contexto da decisão.
 */
function FormularioTipo({
  visao,
  tipo,
  tokenCsrf,
  acao,
  idBase,
}: {
  visao: VisaoCatalogo;
  /** Nulo na criação. */
  tipo: TipoNoCatalogo | null;
  tokenCsrf: string;
  acao: AcaoCatalogo;
  idBase: string;
}) {
  const { limites } = visao;
  const formulario = React.useRef<HTMLFormElement>(null);

  /** O teto como a tela o desenhou. Serve para saber se alguém mexeu nele. */
  const tamanhoDesenhado = tipo?.tamanhoMaximoMiB == null ? '' : String(tipo.tamanhoMaximoMiB);

  const { estado, enviando, enviar } = useAcao(acao, tokenCsrf, (dados) => {
    // 1. Tamanho intocado não viaja: MB tem duas casas e byte não, e reenviar
    //    o valor arredondado gravaria um teto diferente do que está lá.
    if (tipo && String(dados.get(CAMPO_CATALOGO.tamanho) ?? '') === tamanhoDesenhado) {
      dados.delete(CAMPO_CATALOGO.tamanho);
    }

    // 2. A declassificação não sai sem a confirmação. O `required` da caixa é
    //    inerte num formulário `noValidate`: sem esta conferência, a tela
    //    pedia a confirmação e mandava assim mesmo, deixando o servidor
    //    recusar — que é justamente o que pedir antes existe para evitar.
    const confirmacaoPedida = formulario.current?.querySelector<HTMLInputElement>(
      `input[name="${CAMPO_CATALOGO.confirmarDeclassificacao}"]`,
    );
    if (confirmacaoPedida && !confirmacaoPedida.checked) {
      confirmacaoPedida.focus();
      return {
        campos: {
          [CAMPO_CATALOGO.confirmarDeclassificacao]:
            'Confirme a liberação dos arquivos já guardados para tirar a marca de restrito.',
        },
        pedeConfirmacao: true,
        tentativa: Date.now(),
      };
    }

    return null;
  });
  const campos = estado.campos ?? {};

  /**
   * O primeiro campo recusado recebe o foco.
   *
   * Este formulário tem onze campos e o botão fica embaixo: a recusa do
   * identificador chegava a 318 px acima da área visível, e quem clicava via a
   * página parada, como se nada tivesse acontecido. Medido no navegador.
   */
  React.useEffect(() => {
    if (!estado.tentativa || !estado.campos) return;
    const alvo = formulario.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"], [data-invalido="sim"]',
    );
    if (!alvo) return;
    const quieto = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    alvo.scrollIntoView({ block: 'center', behavior: quieto ? 'auto' : 'smooth' });
    alvo.focus({ preventScroll: true });
  }, [estado.tentativa, estado.campos]);

  const [obrigatoriedade, setObrigatoriedade] = React.useState<Obrigatoriedade>(
    tipo?.obrigatoriedade ?? 'OBRIGATORIO',
  );
  const [sensivel, setSensivel] = React.useState(tipo?.sensivel ?? false);

  // Tirar a marca de restrito libera, de uma vez, todo arquivo já guardado
  // daquele tipo em todas as empresas: quem só tem permissão de ler documento
  // comum passa a abri-los. Com arquivo guardado, a tela pede a confirmação
  // **antes** de enviar, em vez de deixar o servidor recusar e explicar depois.
  const declassificando = Boolean(tipo?.sensivel) && !sensivel;
  const pedeConfirmacao =
    (declassificando && Boolean(tipo?.exigeConfirmacaoDeclassificacao)) ||
    Boolean(estado.pedeConfirmacao);

  const travaMultiplos = tipo?.travaMultiplos ?? null;

  return (
    <form ref={formulario} onSubmit={enviar} noValidate className="space-y-5">
      <input type="hidden" name="_csrf" value={tokenCsrf} />
      {tipo ? <input type="hidden" name={CAMPO_CATALOGO.tipo} value={tipo.id} /> : null}

      <div className="grid gap-4 sm:grid-cols-2">
        {tipo ? (
          <div className="space-y-1.5">
            <label
              htmlFor={`${idBase}-chave`}
              className="block text-[0.8125rem] font-medium text-ink-soft"
            >
              Identificador
            </label>
            {/* A ajuda dos dois campos lado a lado tem comprimento parecido de
                propósito: com uma de duas linhas e outra de uma, as caixas
                deixam de se alinhar e a linha inteira parece montada. */}
            <p id={`${idBase}-chave-ajuda`} className="text-xs text-muted">
              Não muda: é a referência dos pedidos já enviados.
            </p>
            <div className="relative">
              <input
                id={`${idBase}-chave`}
                name={CAMPO_CATALOGO.chave}
                defaultValue={tipo.chave}
                readOnly
                aria-describedby={`${idBase}-chave-ajuda`}
                className="h-11 w-full rounded-md border border-line bg-surface-sunken pl-9 pr-3 font-mono text-[0.8125rem] text-ink-soft"
              />
              <Lock
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-3 my-auto h-4 w-4 text-muted"
              />
            </div>
          </div>
        ) : (
          <Campo
            id={`${idBase}-chave`}
            name={CAMPO_CATALOGO.chave}
            rotulo="Identificador"
            ajuda="Maiúsculas, números e sublinhado. Não muda depois de criado."
            maxLength={limites.chave.maximo}
            minLength={limites.chave.minimo}
            erro={campos[CAMPO_CATALOGO.chave]}
            className="font-mono text-[0.8125rem]"
            placeholder="BALANCO_PATRIMONIAL"
            autoCapitalize="characters"
            spellCheck={false}
            required
          />
        )}

        <Campo
          id={`${idBase}-nome`}
          name={CAMPO_CATALOGO.nome}
          rotulo="Nome"
          ajuda="É o que o interessado lê na lista de documentos."
          defaultValue={tipo?.nome ?? ''}
          maxLength={limites.nome.maximo}
          minLength={limites.nome.minimo}
          erro={campos[CAMPO_CATALOGO.nome]}
          required
        />
      </div>

      <AreaTexto
        id={`${idBase}-descricao`}
        name={CAMPO_CATALOGO.descricao}
        rotulo="Descrição (opcional)"
        ajuda="Instrução de preenchimento, se houver. Também aparece para o interessado."
        limite={limites.descricao.maximo}
        maxLength={limites.descricao.maximo}
        defaultValue={tipo?.descricao ?? ''}
        erro={campos[CAMPO_CATALOGO.descricao]}
        rows={2}
      />

      <fieldset>
        <legend className="text-[0.8125rem] font-medium text-ink">Exigência</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {visao.obrigatoriedades.map((valor) => {
            const marcada = obrigatoriedade === valor;
            return (
              <label
                key={valor}
                className={cn(
                  'inline-flex min-h-[2.5rem] cursor-pointer items-center gap-2 rounded-md border px-3 py-2',
                  'text-[0.8125rem] font-medium transition-[background-color,border-color,color] duration-150 ease-out',
                  'focus-within:ring-4 focus-within:ring-coral/20',
                  marcada
                    ? 'border-coral-deep bg-coral-deep text-white'
                    : 'border-line-strong bg-surface text-ink-soft hover:border-ink/25 hover:bg-surface-sunken',
                )}
              >
                <input
                  type="radio"
                  name={CAMPO_CATALOGO.obrigatoriedade}
                  value={valor}
                  checked={marcada}
                  onChange={() => setObrigatoriedade(valor)}
                  className="sr-only"
                  // `aria-invalid` não vale em `role="radio"`; o que o grupo
                  // precisa é apontar a mensagem e ter um alvo para o foco.
                  data-invalido={
                    marcada && campos[CAMPO_CATALOGO.obrigatoriedade] ? 'sim' : undefined
                  }
                  aria-describedby={
                    campos[CAMPO_CATALOGO.obrigatoriedade]
                      ? `${idBase}-obrigatoriedade-erro`
                      : undefined
                  }
                />
                {ROTULO_OBRIGATORIEDADE[valor]}
              </label>
            );
          })}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          {AJUDA_OBRIGATORIEDADE[obrigatoriedade]}
        </p>
        {campos[CAMPO_CATALOGO.obrigatoriedade] ? (
          <p id={`${idBase}-obrigatoriedade-erro`} className="mt-2 text-xs font-medium text-danger">
            {campos[CAMPO_CATALOGO.obrigatoriedade]}
          </p>
        ) : null}
      </fieldset>

      {/* A condição só existe em tipo condicional: campo de "quando se aplica"
          pendurado em exigência que vale sempre é campo que mente na tela do
          interessado — e o servidor apaga o valor de qualquer jeito. */}
      {obrigatoriedade === 'CONDICIONAL' ? (
        <AreaTexto
          id={`${idBase}-condicao`}
          name={CAMPO_CATALOGO.condicao}
          rotulo="Quando é exigido"
          ajuda={`O interessado lê esta frase para saber se o documento se aplica a ele. Pelo menos ${limites.condicao.minimo} caracteres.`}
          limite={limites.condicao.maximo}
          maxLength={limites.condicao.maximo}
          defaultValue={tipo?.condicao ?? ''}
          erro={campos[CAMPO_CATALOGO.condicao]}
          rows={2}
          required
        />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Selecao
          id={`${idBase}-escopo`}
          name={CAMPO_CATALOGO.escopo}
          rotulo="De quem é o documento"
          ajuda="O cadastro separa os dois grupos na tela do interessado."
          defaultValue={tipo?.escopo ?? 'EMPRESA'}
          opcoes={[
            { valor: 'EMPRESA', rotulo: 'Da empresa' },
            { valor: 'REPRESENTANTE', rotulo: 'Do representante' },
          ]}
          erro={campos[CAMPO_CATALOGO.escopo]}
        />

        <Campo
          id={`${idBase}-ordem`}
          name={CAMPO_CATALOGO.ordem}
          rotulo="Ordem na lista"
          ajuda={`De ${limites.ordem.minimo} a ${limites.ordem.maximo}. Menor vem primeiro, para a equipe e para o interessado.`}
          type="number"
          inputMode="numeric"
          min={limites.ordem.minimo}
          max={limites.ordem.maximo}
          step={1}
          defaultValue={tipo ? tipo.ordem : visao.ordemSugerida}
          erro={campos[CAMPO_CATALOGO.ordem]}
          required
        />
      </div>

      <fieldset>
        <legend className="text-[0.8125rem] font-medium text-ink">Formatos aceitos</legend>
        <p className="mt-1 text-xs text-muted">
          Só entra formato cujo conteúdo a plataforma sabe conferir por assinatura de arquivo.
        </p>
        <div className="mt-2.5 flex flex-wrap gap-x-6 gap-y-2.5">
          {visao.formatosDisponiveis.map((formato, indice) => (
            <Caixa
              key={formato.mime}
              id={`${idBase}-formato-${formato.mime.replace(/\W/g, '-')}`}
              name={CAMPO_CATALOGO.formatos}
              value={formato.mime}
              defaultChecked={(tipo ? tipo.formatos : visao.formatosPadrao).includes(formato.mime)}
              // A recusa é do grupo, mas precisa de um elemento que a carregue:
              // sem `aria-invalid` a mensagem não é lida nem alcançada pelo
              // foco, e era justamente o erro mais fácil de produzir aqui —
              // desmarcar todos os formatos. Achado na revisão independente.
              aria-invalid={indice === 0 && campos[CAMPO_CATALOGO.formatos] ? true : undefined}
              aria-describedby={
                campos[CAMPO_CATALOGO.formatos] ? `${idBase}-formatos-erro` : undefined
              }
            >
              {formato.rotulo}
            </Caixa>
          ))}
        </div>
        {campos[CAMPO_CATALOGO.formatos] ? (
          <p id={`${idBase}-formatos-erro`} className="mt-2 text-xs font-medium text-danger">
            {campos[CAMPO_CATALOGO.formatos]}
          </p>
        ) : null}
      </fieldset>

      {/* Os dois campos opcionais do tipo, um por linha e não em duas colunas:
          a ajuda de cada um tem três linhas de texto, e lado a lado elas
          deixavam os dois campos em alturas diferentes. */}
      <Campo
        id={`${idBase}-tamanho`}
        name={CAMPO_CATALOGO.tamanho}
        rotulo="Tamanho máximo deste tipo, em MB (opcional)"
        ajuda={`Em branco vale o limite da plataforma, ${visao.rotuloTetoGlobal}, que também é o teto daqui. Aceita vírgula: 2,5.`}
        // Campo de **texto**, como todo campo numérico do projeto: em
        // `type="number"` o navegador apaga o que ele mesmo não sabe ler, e
        // campo vazio aqui significa "sem teto próprio" — a vírgula recusada
        // viraria aumento silencioso do limite.
        type="text"
        inputMode="decimal"
        defaultValue={tamanhoDesenhado}
        erro={campos[CAMPO_CATALOGO.tamanho]}
        className="sm:max-w-[16rem]"
      />

      {/* Prazo de validade: é o que faz a automação `documento.validade`
          avisar a empresa antes de o documento vencer. Em branco o documento
          não vence, que é o padrão de todo tipo já existente — por isso a
          ajuda diz o que o branco significa, e não só "opcional". Texto e não
          `type="number"`: campo vazio aqui **apaga** o prazo gravado, e o
          navegador esvazia o que ele mesmo não sabe ler. */}
      <Campo
        id={`${idBase}-validade`}
        name={CAMPO_CATALOGO.validade}
        rotulo="Prazo de validade deste tipo, em meses (opcional)"
        ajuda={`Em branco o documento não vence. ${visao.avisoDaValidade} Vale também para o que já foi aprovado: documento aprovado há mais tempo que o prazo entra como vencido. De ${limites.validadeMeses.minimo} a ${limites.validadeMeses.maximo} meses.`}
        type="text"
        inputMode="numeric"
        defaultValue={tipo?.validadeMeses == null ? '' : String(tipo.validadeMeses)}
        erro={campos[CAMPO_CATALOGO.validade]}
        className="sm:max-w-[16rem]"
      />

      <div className="space-y-3 border-t border-line pt-4">
        <Caixa
          id={`${idBase}-sensivel`}
          name={CAMPO_CATALOGO.sensivel}
          value={CAIXA_MARCADA}
          checked={sensivel}
          onChange={(evento) => setSensivel(evento.currentTarget.checked)}
          erro={campos[CAMPO_CATALOGO.sensivel]}
        >
          <span className="font-medium text-ink">Documento restrito</span>
          <span className="block text-muted">
            Abrir o arquivo exige a permissão de ler documento sensível. Vale para contrato social,
            procuração, documento pessoal e balanço.
          </span>
        </Caixa>

        {pedeConfirmacao ? (
          <div className="space-y-2.5 rounded-md bg-warning-bg px-3.5 py-3">
            <p className="flex items-start gap-2.5 text-[0.8125rem] text-warning">
              <ShieldAlert className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {tipo && tipo.uso.dossies > 0
                  ? `Este tipo já tem ${tipo.uso.dossies === 1 ? '1 arquivo guardado' : `${tipo.uso.dossies} arquivos guardados`} como restritos, de todas as empresas. Tirar a marca libera todos eles na hora para quem só tem permissão de ler documento comum.`
                  : 'Este tipo já tem arquivo guardado como restrito. Tirar a marca libera o arquivo na hora para quem só tem permissão de ler documento comum.'}
              </span>
            </p>
            <Caixa
              id={`${idBase}-confirmar`}
              name={CAMPO_CATALOGO.confirmarDeclassificacao}
              value={CAIXA_MARCADA}
              erro={campos[CAMPO_CATALOGO.confirmarDeclassificacao]}
            >
              Confirmo que os arquivos já guardados deixam de ser restritos.
            </Caixa>
          </div>
        ) : null}

        {travaMultiplos ? (
          <>
            {/* O campo continua viajando com o valor atual: uma caixa
                desabilitada não é enviada pelo navegador, e o servidor leria
                "desligar vários arquivos" — exatamente o que esta trava
                impede. */}
            <input type="hidden" name={CAMPO_CATALOGO.multiplos} value={CAIXA_MARCADA} />
            <div className="flex items-start gap-3 rounded-md bg-surface-sunken px-3.5 py-3">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
              <div className="space-y-1.5">
                <p className="text-[0.8125rem] leading-relaxed text-ink-soft">
                  <span className="font-medium text-ink">
                    Aceita mais de um arquivo por empresa.
                  </span>{' '}
                  {travaMultiplos}
                </p>
                {/* A trava pode ter nascido entre o desenho da tela e o envio:
                    sem isto, a caixa virava cadeado e a recusa da gravação
                    sumia junto com ela. Achado na revisão independente. */}
                {campos[CAMPO_CATALOGO.multiplos] ? (
                  <p className="text-xs font-medium text-danger">
                    {campos[CAMPO_CATALOGO.multiplos]}
                  </p>
                ) : null}
              </div>
            </div>
          </>
        ) : (
          <Caixa
            id={`${idBase}-multiplos`}
            name={CAMPO_CATALOGO.multiplos}
            value={CAIXA_MARCADA}
            defaultChecked={tipo?.multiplos ?? false}
            erro={campos[CAMPO_CATALOGO.multiplos]}
          >
            <span className="font-medium text-ink">Aceita mais de um arquivo por empresa</span>
            <span className="block text-muted">
              Para exigência que se repete: procuração de dois representantes, certidão por
              município.
            </span>
          </Caixa>
        )}
      </div>

      <Resposta
        estado={estado}
        salvo={tipo ? 'Alterações gravadas.' : 'Tipo acrescentado ao catálogo.'}
      />

      <Botao
        type="submit"
        carregando={enviando}
        rotuloCarregando={tipo ? 'Gravando as alterações' : 'Acrescentando o tipo'}
      >
        {tipo ? 'Gravar alterações' : 'Acrescentar ao catálogo'}
      </Botao>
    </form>
  );
}
/**
 * Uma linha do catálogo: o que está configurado, o uso e o que fazer com ela.
 *
 * Os dois controles — editar e desativar — ficam **lado a lado, sempre no mesmo
 * lugar**, e o que varia (a trava, o aviso da gravação, o formulário aberto)
 * desce para a linha de baixo, em largura inteira. Na primeira versão o
 * formulário era um `<details>` dentro da mesma linha flex, e o botão de
 * desativar mudava de lugar conforme houvesse trava ou não: o mesmo controle em
 * dois lugares, dependendo do estado. Achado na verificação no navegador.
 *
 * Por isso a abertura do formulário é um botão com `aria-expanded` em vez de um
 * `<details>`: é o mesmo gesto de divulgação, sem obrigar o painel aberto a
 * morar dentro do elemento que serve de botão.
 */
function LinhaDoCatalogo({
  tipo,
  visao,
  tokenCsrf,
  acoes,
  destacado,
  aoAlternar,
  aoEditar,
}: {
  tipo: TipoNoCatalogo;
  visao: VisaoCatalogo;
  tokenCsrf: string;
  acoes: CatalogoDocumentosProps['acoes'];
  destacado: boolean;
  /** Avisa o topo da tela que esta linha mudou de bloco. */
  aoAlternar: (tipoId: string, ficouAtivo: boolean) => void;
  /** Avisa o topo que houve edição: o anúncio anterior deixa de valer. */
  aoEditar: () => void;
}) {
  const [editando, setEditando] = React.useState(false);
  const [confirmando, setConfirmando] = React.useState(false);
  const travado = tipo.ativo && tipo.travaDesativar !== null;
  const idPainel = `editar-painel-${tipo.id}`;
  const idTrava = `trava-${tipo.id}`;

  /**
   * Desativar move a linha de bloco, e a linha que muda de `<ul>` é
   * desmontada: o aviso de "Tipo desativado" morria junto, e quem clicava via
   * a linha sumir sem explicação. Então a confirmação da ativação sobe para o
   * topo da tela, que não é remontado. Aqui embaixo ficam só a recusa e o
   * "nada mudou", que não movem nada.
   */
  const ativacao = useAcao(async (anterior, dados) => {
    const resposta = await acoes.alternarAtivacao(anterior, dados);
    if (resposta?.salvo) aoAlternar(tipo.id, !tipo.ativo);
    return resposta;
  }, tokenCsrf);

  /** A edição se anuncia aqui mesmo, e apaga o anúncio da ação anterior. */
  const editar: AcaoCatalogo = async (anterior, dados) => {
    const resposta = await acoes.editar(anterior, dados);
    if (resposta?.salvo) aoEditar();
    return resposta;
  };

  return (
    <li
      className={cn(
        'space-y-3 px-4 py-4 sm:px-5',
        destacado && 'bg-success-bg/40',
        !tipo.ativo && 'bg-surface-sunken/50',
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 break-words text-[0.9375rem] font-semibold text-navy">
              {tipo.nome}
            </h3>
            <span className="shrink-0 font-mono text-[0.6875rem] uppercase tracking-wide text-muted">
              {tipo.chave}
            </span>
          </div>
          {tipo.descricao ? (
            <p className="min-w-0 max-w-prose break-words text-[0.8125rem] leading-relaxed text-ink-soft">
              {tipo.descricao}
            </p>
          ) : null}
          {tipo.condicao ? (
            <p className="min-w-0 max-w-prose break-words text-[0.8125rem] leading-relaxed text-ink-soft">
              <span className="font-medium text-ink">Exigido quando: </span>
              {tipo.condicao}
            </p>
          ) : null}
        </div>

        {/* Sem `shrink-0`: as cinco etiquetas somam ~457 px contra 256 px
            úteis, e "Restrito" e "Vários arquivos" — que mudam a regra do
            documento — eram as primeiras a sair pelo corte do `<ul>`. */}
        <div className="flex flex-wrap items-center gap-1.5">
          {tipo.ativo ? null : <Etiqueta tom="neutro">Desativado</Etiqueta>}
          <Etiqueta tom={TOM_EXIGENCIA[tipo.obrigatoriedade]}>
            {tipo.rotuloObrigatoriedade}
          </Etiqueta>
          <Etiqueta tom="neutro">{tipo.rotuloEscopo}</Etiqueta>
          {tipo.sensivel ? <Etiqueta tom="erro">Restrito</Etiqueta> : null}
          {tipo.multiplos ? <Etiqueta tom="neutro">Vários arquivos</Etiqueta> : null}
        </div>
      </div>

      <Meta
        itens={[
          `Posição ${tipo.ordem}`,
          tipo.rotuloFormatos,
          `Até ${tipo.rotuloTamanho}`,
          tipo.rotuloValidade,
          ...usoEmPalavras(tipo),
          tipo.atualizadoPor
            ? `Configurado por ${tipo.atualizadoPor} em ${tipo.atualizadoEm}`
            : `Última alteração em ${tipo.atualizadoEm}`,
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Botao
          type="button"
          variante="neutro"
          aria-expanded={editando}
          aria-controls={idPainel}
          onClick={() => setEditando((aberto) => !aberto)}
        >
          <SlidersHorizontal className="h-4 w-4 shrink-0" aria-hidden="true" />
          Editar
          <ChevronDown
            className={cn(
              'h-3.5 w-3.5 shrink-0 transition-transform duration-150 ease-out',
              editando && 'rotate-180',
            )}
            aria-hidden="true"
          />
        </Botao>

        {/* Desativar pede confirmação em dois passos. Não é cerimônia: o tipo
            desaparece ao mesmo tempo da tela do Painel e da Central, e quem
            clica por engano só descobre pela falta. */}
        <form onSubmit={ativacao.enviar} noValidate className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="_csrf" value={tokenCsrf} />
          <input type="hidden" name={CAMPO_CATALOGO.tipo} value={tipo.id} />
          <input
            type="hidden"
            name={CAMPO_CATALOGO.ativo}
            value={tipo.ativo ? '0' : CAIXA_MARCADA}
          />

          {!tipo.ativo ? (
            <Botao
              type="submit"
              variante="neutro"
              carregando={ativacao.enviando}
              rotuloCarregando="Reativando"
            >
              <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
              Reativar
            </Botao>
          ) : confirmando ? (
            <>
              <Botao
                type="submit"
                variante="neutro"
                carregando={ativacao.enviando}
                rotuloCarregando="Desativando"
              >
                Confirmar a desativação
              </Botao>
              <Botao type="button" variante="fantasma" onClick={() => setConfirmando(false)}>
                Manter ativo
              </Botao>
            </>
          ) : (
            // Inerte por `aria-disabled`, nunca por `disabled`: é a convenção
            // escrita em `FormularioEnvio` — o botão continua alcançável pelo
            // teclado e aponta, pelo `aria-describedby`, a frase que diz o que
            // trava. Com `disabled`, a trava virava um botão morto e um
            // parágrafo solto, sem relação entre os dois.
            <Botao
              type="button"
              variante="neutro"
              aria-disabled={travado || undefined}
              aria-describedby={travado ? idTrava : undefined}
              className={cn(travado && 'opacity-55')}
              onClick={() => {
                if (travado) {
                  document.getElementById(idTrava)?.scrollIntoView({ block: 'nearest' });
                  return;
                }
                setConfirmando(true);
              }}
            >
              <Power className="h-4 w-4 shrink-0" aria-hidden="true" />
              Desativar
            </Botao>
          )}
        </form>
      </div>

      {travado ? (
        <p id={idTrava} className="text-xs leading-relaxed text-warning">
          {tipo.travaDesativar}
        </p>
      ) : null}

      {tipo.ativo && confirmando ? (
        <p className="text-xs leading-relaxed text-muted">
          Desativado, o tipo sai da lista do interessado e da tela de análise. Os arquivos já
          enviados continuam guardados, com o histórico.
        </p>
      ) : null}

      {/* Sem `salvo`: quem anuncia a mudança de bloco é o aviso do topo. */}
      <Resposta estado={ativacao.estado} salvo="" />

      {editando ? (
        <div id={idPainel} className="rounded-md bg-surface-sunken/60 p-4">
          <FormularioTipo
            visao={visao}
            tipo={tipo}
            tokenCsrf={tokenCsrf}
            acao={editar}
            idBase={`editar-${tipo.id}`}
          />
        </div>
      ) : null}
    </li>
  );
}

/** Um bloco da lista: os ativos e, separados, os desativados. */
function Bloco({
  titulo,
  explicacao,
  tipos,
  visao,
  tokenCsrf,
  acoes,
  destaque,
  aoAlternar,
  aoEditar,
}: {
  titulo: string;
  explicacao: string;
  tipos: TipoNoCatalogo[];
  visao: VisaoCatalogo;
  tokenCsrf: string;
  acoes: CatalogoDocumentosProps['acoes'];
  destaque: string | null;
  aoAlternar: (tipoId: string, ficouAtivo: boolean) => void;
  aoEditar: () => void;
}) {
  if (tipos.length === 0) return null;
  return (
    <section className="space-y-2.5">
      <div className="space-y-0.5">
        <h2 className="font-display text-[0.9375rem] font-semibold tracking-[-0.01em] text-navy">
          {titulo}
        </h2>
        <p className="text-xs text-muted">{explicacao}</p>
      </div>
      <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
        {tipos.map((tipo) => (
          <LinhaDoCatalogo
            key={tipo.id}
            tipo={tipo}
            visao={visao}
            tokenCsrf={tokenCsrf}
            acoes={acoes}
            destacado={destaque === tipo.id}
            aoAlternar={aoAlternar}
            aoEditar={aoEditar}
          />
        ))}
      </ul>
    </section>
  );
}

/**
 * A configuração do catálogo de documentos exigidos (tarefa 3.7b, seção 4.4).
 *
 * A lista desenha a ordem que o interessado vê, e os desativados ficam embaixo,
 * separados: são o que a plataforma já cobrou um dia e não cobra mais — apagar
 * tipo não existe, porque documento já enviado precisa continuar sabendo a que
 * exigência respondeu.
 */
export function CatalogoDocumentos({ visao, tokenCsrf, acoes }: CatalogoDocumentosProps) {
  const ativos = visao.tipos.filter((t) => t.ativo);
  const inativos = visao.tipos.filter((t) => !t.ativo);
  /**
   * O que acabou de acontecer, anunciado **fora** das partes que se
   * desmontam.
   *
   * Duas gravações desta tela matam o próprio aviso se ele morar onde nasceu:
   * criar fecha o formulário que o continha, e desativar move a linha para
   * outro bloco. Nos dois casos a pessoa via a tela mudar sem uma palavra —
   * mesmo defeito da tela de análise (D-141). O texto é montado depois da
   * releitura, com o nome e a posição que o servidor devolveu.
   */
  const [marca, setMarca] = React.useState<{
    id: string;
    acao: 'criado' | 'desativado' | 'reativado';
  } | null>(null);
  const criacao = React.useRef<HTMLDetailsElement>(null);

  const criar: AcaoCatalogo = async (anterior, dados) => {
    const resposta = await acoes.criar(anterior, dados);
    if (resposta?.criado) {
      setMarca({ id: resposta.criado, acao: 'criado' });
      // Fecha o formulário cheio: a linha nova, marcada na lista, é a
      // confirmação visual de onde o tipo caiu na ordem.
      if (criacao.current) criacao.current.open = false;
    }
    return resposta;
  };

  const aoAlternar = React.useCallback((tipoId: string, ficouAtivo: boolean) => {
    setMarca({ id: tipoId, acao: ficouAtivo ? 'reativado' : 'desativado' });
  }, []);

  /**
   * Gravação de edição apaga o anúncio e o realce.
   *
   * Cada linha anuncia a própria edição, ali onde ela aconteceu. Sem isto, o
   * aviso de "entrou no catálogo" e o realce verde da linha ficavam na tela
   * para sempre, descrevendo uma ação que já não é a última.
   */
  const aoEditar = React.useCallback(() => setMarca(null), []);

  /**
   * O texto é **congelado** na primeira vez que a linha é encontrada depois da
   * ação.
   *
   * Derivando da visão a cada render, renomear o tipo logo depois mudava o
   * texto do anúncio: a `key` do aviso mudava junto, o `role="alert"` era
   * remontado e o leitor de tela reanunciava "entrou no catálogo" para uma
   * edição que não criou nada. Achado na revisão independente.
   */
  const congelado = React.useRef<{ de: unknown; texto: string } | null>(null);
  if (!marca) {
    congelado.current = null;
  } else if (congelado.current?.de !== marca) {
    const marcado = visao.tipos.find((t) => t.id === marca.id);
    if (marcado) {
      congelado.current = {
        de: marca,
        texto: {
          criado: `“${marcado.nome}” entrou no catálogo, na posição ${marcado.ordem}. Ele já aparece para quem estiver preenchendo o cadastro.`,
          desativado: `“${marcado.nome}” foi desativado e não é mais pedido a ninguém. Ele está na lista de baixo, e os arquivos já enviados continuam guardados.`,
          reativado: `“${marcado.nome}” voltou a ser pedido no cadastro, na posição ${marcado.ordem}.`,
        }[marca.acao],
      };
    }
  }
  const anuncio = congelado.current?.texto ?? null;

  return (
    <div className="space-y-6">
      <details ref={criacao} className="group rounded-lg border border-line bg-surface">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3.5 text-[0.8125rem] font-medium text-ink transition-colors duration-150 ease-out hover:bg-surface-sunken/60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20 sm:px-5">
          <Plus
            className="h-4 w-4 shrink-0 text-muted transition-transform duration-150 ease-out group-open:rotate-45"
            aria-hidden="true"
          />
          Acrescentar um tipo de documento
        </summary>
        <div className="border-t border-line px-4 py-4 sm:px-5">
          {/* A `key` muda a cada tipo criado, o que remonta o formulário
              limpo. Sem ela, reabrir "Acrescentar" mostrava o tipo anterior
              inteiro — inclusive "Documento restrito" marcado, e o próximo
              tipo nascia restrito por herança de tela. Achado na revisão
              independente. */}
          <FormularioTipo
            key={marca?.acao === 'criado' ? marca.id : 'novo'}
            visao={visao}
            tipo={null}
            tokenCsrf={tokenCsrf}
            acao={criar}
            idBase="criar"
          />
        </div>
      </details>

      {anuncio ? (
        <Aviso tom="sucesso" urgente key={anuncio}>
          {anuncio}
        </Aviso>
      ) : null}

      {visao.tipos.length === 0 ? (
        <Aviso tom="alerta" titulo="O catálogo está vazio">
          Nenhum tipo de documento está configurado, então o cadastro não pede documento nenhum e a
          análise documental não tem o que conferir. Acrescente ao menos os itens que a Flex exige
          de toda empresa.
        </Aviso>
      ) : (
        <>
          {/* Desativar o último tipo ativo é alcançável pelo botão da linha, e
              o bloco "Em vigor" simplesmente desaparecia: a tela precisa dizer
              que o cadastro deixou de pedir documento algum. */}
          {ativos.length === 0 ? (
            <Aviso tom="alerta" titulo="Nenhum tipo está em vigor">
              Todos os tipos foram desativados, então o cadastro não pede documento nenhum e a
              análise documental não tem o que conferir. Reative ao menos os itens que a Flex exige
              de toda empresa.
            </Aviso>
          ) : null}
          <Bloco
            titulo="Em vigor"
            explicacao="Nesta ordem, é o que o interessado vê no cadastro e o que a análise documental cobra."
            tipos={ativos}
            visao={visao}
            tokenCsrf={tokenCsrf}
            acoes={acoes}
            destaque={marca?.id ?? null}
            aoAlternar={aoAlternar}
            aoEditar={aoEditar}
          />
          <Bloco
            titulo="Desativados"
            explicacao="Não são mais pedidos a ninguém. Os arquivos já enviados continuam guardados, com o histórico."
            tipos={inativos}
            visao={visao}
            tokenCsrf={tokenCsrf}
            acoes={acoes}
            destaque={marca?.id ?? null}
            aoAlternar={aoAlternar}
            aoEditar={aoEditar}
          />
        </>
      )}
    </div>
  );
}
