'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useFormState, useFormStatus } from 'react-dom';
import { ChevronRight, Megaphone, Plus } from 'lucide-react';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { Selecao } from '@/components/ui/Selecao';
import {
  APOIO_TIPO_COMUNICADO,
  CAMPOS_COMUNICADO,
  ESTADO_CONTEUDO_INICIAL,
  LIMITES_CONTEUDO,
  PUBLICO_GERAL,
  ROTULO_TIPO_COMUNICADO,
  TIPOS_COMUNICADO,
  type EstadoConteudo,
  type SituacaoComunicado,
} from '@/lib/suporte/conteudo-tipos';
import type { ComunicadoDoPainel, EmpresaParaPublico, PainelDeComunicados } from '@/lib/suporte/conteudo';
import { cn } from '@/lib/utils';
import { CAIXA, CARTAO, TEXTO, TIPO, VAZIO, VAZIO_TITULO } from './estilo';

/**
 * O `summary` que abre o formulário de criação é a linha de título do cartão,
 * no desenho de "Acrescentar um tipo de documento": o "+" gira ao abrir.
 */
const RESUMO_NOVO =
  'flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-fx-lg px-5 py-3.5 text-[13px] font-semibold leading-[18px] text-fx-text-1 transition-colors duration-150 ease-out hover:bg-fx-surface-hover group-open:rounded-b-none sm:px-6';
/** O `summary` de "Editar…" de cada item: botão fantasma de 36 px. */
const RESUMO_EDITAR =
  'inline-flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-fx-md px-2.5 text-[13px] font-medium text-fx-text-2 transition-colors duration-150 ease-out hover:bg-fx-bg hover:text-fx-text-1';

export type SuporteComunicadosProps = {
  dados: PainelDeComunicados;
  acaoGravar: (anterior: EstadoConteudo, dados: FormData) => Promise<EstadoConteudo>;
  acaoPublicar: (anterior: EstadoConteudo, dados: FormData) => Promise<EstadoConteudo>;
  tokenCsrf: string;
};

const TOM_SITUACAO: Record<SituacaoComunicado, TomEtiqueta> = {
  RASCUNHO: 'neutro',
  PROGRAMADO: 'informacao',
  ATIVO: 'sucesso',
  ENCERRADO: 'neutro',
};

const OPCOES_TIPO = TIPOS_COMUNICADO.map((chave) => ({
  valor: chave,
  rotulo: `${ROTULO_TIPO_COMUNICADO[chave]} — ${APOIO_TIPO_COMUNICADO[chave]}`,
}));

function opcoesDePublico(empresas: readonly EmpresaParaPublico[]) {
  return [
    { valor: PUBLICO_GERAL, rotulo: 'Todas as empresas' },
    ...empresas.map((empresa) => ({ valor: empresa.id, rotulo: empresa.nome })),
  ];
}

// `navy` nos formulários de edição: abertos junto com o de criação, a tela
// teria dois primários. O primário fica com o envio do formulário novo.
function BotaoDeEnvio({
  children,
  variante = 'primario',
}: {
  children: React.ReactNode;
  variante?: 'primario' | 'navy';
}) {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" variante={variante} tamanho="md" carregando={pending}>
      {children}
    </Botao>
  );
}

function BotaoNeutro({ children }: { children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" variante="neutro" tamanho="md" carregando={pending}>
      {children}
    </Botao>
  );
}

/**
 * O formulário do comunicado, usado para criar e para editar.
 *
 * Um formulário e não dois: os campos são os mesmos, e a segunda cópia é onde
 * amanhã falta a validação que a primeira ganhou. O que muda é o campo oculto
 * de id — vazio cria, preenchido edita — e isso o servidor decide, não a tela.
 */
function FormularioComunicado({
  item,
  empresas,
  acaoGravar,
  tokenCsrf,
  idPrefixo,
  rotuloEnvio,
}: {
  item?: ComunicadoDoPainel;
  empresas: readonly EmpresaParaPublico[];
  acaoGravar: (anterior: EstadoConteudo, dados: FormData) => Promise<EstadoConteudo>;
  tokenCsrf: string;
  idPrefixo: string;
  rotuloEnvio: string;
}) {
  const [estado, gravar] = useFormState(acaoGravar, ESTADO_CONTEUDO_INICIAL);
  const router = useRouter();
  const formulario = React.useRef<HTMLFormElement>(null);

  React.useEffect(() => {
    if (estado.feito) router.refresh();
  }, [estado.feito, estado.tentativa, router]);

  React.useEffect(() => {
    if (!estado.tentativa || !estado.campos) return;
    formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [estado.tentativa, estado.campos]);

  const campos = estado.campos ?? {};
  const valor = (nome: string, padrao: string) => estado.valores?.[nome] ?? padrao;

  return (
    <form ref={formulario} action={gravar} className="space-y-5" noValidate>
      <input type="hidden" name="_csrf" value={tokenCsrf} />
      <input type="hidden" name={CAMPOS_COMUNICADO.id} value={item?.id ?? ''} />

      {estado.erro ? (
        <Aviso tom="erro" urgente titulo="Não foi possível gravar">
          <p>{estado.erro}</p>
        </Aviso>
      ) : null}
      {estado.feito ? (
        <Aviso tom="sucesso" urgente>
          <p>{estado.feito}</p>
        </Aviso>
      ) : null}

      <Selecao
        id={`${idPrefixo}-tipo`}
        name={CAMPOS_COMUNICADO.tipo}
        rotulo="Tipo"
        vazio="Escolha o tipo"
        opcoes={OPCOES_TIPO}
        defaultValue={valor(CAMPOS_COMUNICADO.tipo, item?.tipo ?? '')}
        erro={campos[CAMPOS_COMUNICADO.tipo]}
        required
      />

      <Campo
        id={`${idPrefixo}-titulo`}
        name={CAMPOS_COMUNICADO.titulo}
        rotulo="Título"
        ajuda="A linha que o cliente lê primeiro. Diga o que acontece e quando."
        maxLength={LIMITES_CONTEUDO.tituloMax}
        defaultValue={valor(CAMPOS_COMUNICADO.titulo, item?.titulo ?? '')}
        erro={campos[CAMPOS_COMUNICADO.titulo]}
        autoComplete="off"
        required
      />

      <AreaTexto
        id={`${idPrefixo}-corpo`}
        name={CAMPOS_COMUNICADO.corpo}
        rotulo="Comunicado"
        ajuda="Texto puro, do jeito que o cliente vai ler. O que muda para ele, por quanto tempo, e o que ele deve fazer."
        rows={6}
        limite={LIMITES_CONTEUDO.corpoComunicadoMax}
        maxLength={LIMITES_CONTEUDO.corpoComunicadoMax}
        defaultValue={valor(CAMPOS_COMUNICADO.corpo, item?.corpo ?? '')}
        erro={campos[CAMPOS_COMUNICADO.corpo]}
        required
      />

      <div className="grid gap-5 sm:grid-cols-2">
        <Campo
          id={`${idPrefixo}-inicio`}
          name={CAMPOS_COMUNICADO.inicio}
          type="date"
          rotulo="Vigência: início"
          ajuda="Antes desse dia ele fica como programado."
          defaultValue={valor(CAMPOS_COMUNICADO.inicio, item?.inicio ?? '')}
          erro={campos[CAMPOS_COMUNICADO.inicio]}
          required
        />
        <Campo
          id={`${idPrefixo}-fim`}
          name={CAMPOS_COMUNICADO.fim}
          type="date"
          rotulo="Vigência: fim (opcional)"
          ajuda="Em branco, o comunicado fica no ar até alguém recolher."
          defaultValue={valor(CAMPOS_COMUNICADO.fim, item?.fim ?? '')}
          erro={campos[CAMPOS_COMUNICADO.fim]}
        />
      </div>

      <Selecao
        id={`${idPrefixo}-publico`}
        name={CAMPOS_COMUNICADO.publico}
        rotulo="Público-alvo"
        opcoes={opcoesDePublico(empresas)}
        defaultValue={valor(CAMPOS_COMUNICADO.publico, item?.publico ?? PUBLICO_GERAL)}
        erro={campos[CAMPOS_COMUNICADO.publico]}
        ajuda="Uma empresa só, quando o aviso é do ambiente dela. “Todas” é o caso normal."
      />

      <div className="flex items-center gap-3 border-t border-fx-border pt-5">
        <BotaoDeEnvio variante={item ? 'navy' : 'primario'}>{rotuloEnvio}</BotaoDeEnvio>
      </div>
    </form>
  );
}

/** Publicar e recolher. Ato separado do de gravar, com trilha própria. */
function ControleDePublicacao({
  item,
  acaoPublicar,
  tokenCsrf,
}: {
  item: ComunicadoDoPainel;
  acaoPublicar: (anterior: EstadoConteudo, dados: FormData) => Promise<EstadoConteudo>;
  tokenCsrf: string;
}) {
  const [estado, publicar] = useFormState(acaoPublicar, ESTADO_CONTEUDO_INICIAL);
  const router = useRouter();
  const publicado = item.situacao !== 'RASCUNHO';

  React.useEffect(() => {
    if (estado.feito) router.refresh();
  }, [estado.feito, estado.tentativa, router]);

  return (
    <div className="space-y-2">
      <form action={publicar}>
        <input type="hidden" name="_csrf" value={tokenCsrf} />
        <input type="hidden" name={CAMPOS_COMUNICADO.id} value={item.id} />
        <input type="hidden" name={CAMPOS_COMUNICADO.publicar} value={publicado ? 'nao' : 'sim'} />
        <BotaoNeutro>{publicado ? 'Recolher' : 'Publicar'}</BotaoNeutro>
      </form>
      {estado.erro ? (
        <Aviso tom="erro" urgente>
          <p>{estado.erro}</p>
        </Aviso>
      ) : null}
      {estado.feito ? (
        <Aviso tom="sucesso" urgente>
          <p>{estado.feito}</p>
        </Aviso>
      ) : null}
    </div>
  );
}

function ItemComunicado({
  item,
  dados,
  acaoGravar,
  acaoPublicar,
  tokenCsrf,
}: {
  item: ComunicadoDoPainel;
  dados: PainelDeComunicados;
  acaoGravar: SuporteComunicadosProps['acaoGravar'];
  acaoPublicar: SuporteComunicadosProps['acaoPublicar'];
  tokenCsrf: string;
}) {
  return (
    <li className="px-5 py-5 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-[20rem] space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Etiqueta tom={TOM_SITUACAO[item.situacao]}>{item.situacaoRotulo}</Etiqueta>
            <Etiqueta tom="neutro">{item.tipoRotulo}</Etiqueta>
          </div>
          <h2 className="text-[15px] font-semibold leading-[22px] text-fx-text-1 [overflow-wrap:anywhere]">
            {item.titulo}
          </h2>
          {/*
            Resumo, e não o texto inteiro: a lista é para escolher qual
            comunicado abrir. Um aviso de três mil caracteres aqui empurraria
            os outros cinco para fora da tela. O texto completo está a um
            clique, no formulário de edição logo abaixo.
          */}
          <p className={cn('max-w-[72ch] [overflow-wrap:anywhere]', TEXTO)}>{item.resumo}</p>
          <p className={cn('tabular-nums [overflow-wrap:anywhere]', TIPO.legenda)}>
            {item.periodo} · {item.publicoRotulo}
            {item.publicadoEm ? ` · publicado em ${item.publicadoEm}` : ''}
          </p>
        </div>

        {dados.podeEditar ? (
          <div className="shrink-0">
            <ControleDePublicacao
              item={item}
              acaoPublicar={acaoPublicar}
              tokenCsrf={tokenCsrf}
            />
          </div>
        ) : null}
      </div>

      {dados.podeEditar ? (
        <details className="group mt-3">
          <summary className={cn(RESUMO_EDITAR, '-ml-2.5')}>
            <ChevronRight
              className="h-4 w-4 shrink-0 transition-transform duration-150 ease-out group-open:rotate-90"
              aria-hidden="true"
            />
            Editar este comunicado
          </summary>
          <div className={cn('mt-3 px-4 py-5 sm:px-5', CAIXA)}>
            <FormularioComunicado
              item={item}
              empresas={dados.empresas}
              acaoGravar={acaoGravar}
              tokenCsrf={tokenCsrf}
              idPrefixo={`cmn-${item.id}`}
              rotuloEnvio="Gravar alterações"
            />
          </div>
        </details>
      ) : null}
    </li>
  );
}

/**
 * Comunicados de manutenção, indisponibilidade e atualização (seção 6.8;
 * tarefa 6.14).
 *
 * Gravar e publicar são dois atos, e a tela os mostra assim: o comunicado nasce
 * rascunho, e publicar é um botão separado, com confirmação própria e linha
 * própria na trilha. Um único "salvar e publicar" é como um aviso pela metade
 * chega a todos os clientes de uma vez.
 *
 * O formulário de criação e os de edição ficam dentro de `<details>` — inline e
 * não em diálogo. A lista é o contexto: quem escreve um comunicado novo quer
 * ver o que já está no ar enquanto escreve.
 */
export function SuporteComunicados({
  dados,
  acaoGravar,
  acaoPublicar,
  tokenCsrf,
}: SuporteComunicadosProps) {
  return (
    <div className="flex flex-col gap-5">
      {dados.podeEditar ? (
        <details className={cn(CARTAO, 'group')}>
          <summary className={RESUMO_NOVO}>
            <Plus
              className="h-4 w-4 shrink-0 text-fx-brand-magenta transition-transform duration-150 ease-out group-open:rotate-45"
              aria-hidden="true"
            />
            Novo comunicado
          </summary>
          <div className="border-t border-fx-border px-5 py-5 sm:px-6">
            <FormularioComunicado
              empresas={dados.empresas}
              acaoGravar={acaoGravar}
              tokenCsrf={tokenCsrf}
              idPrefixo="cmn-novo"
              rotuloEnvio="Gravar rascunho"
            />
          </div>
        </details>
      ) : (
        <Aviso tom="informacao">
          Você vê os comunicados em leitura. Publicar e editar dependem da permissão de responder
          no suporte.
        </Aviso>
      )}

      {dados.itens.length === 0 ? (
        <div className={cn(CARTAO, VAZIO)}>
          <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-fx-pill bg-fx-bg text-fx-text-2">
            <Megaphone className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className={VAZIO_TITULO}>Nenhum comunicado ainda</p>
          <p className="max-w-[52ch]">
            Comunicado é o que a Central mostra à empresa antes de uma janela de manutenção, durante
            uma indisponibilidade e quando sai uma versão. Grave como rascunho, revise o texto, e
            publique quando a data estiver fechada.
          </p>
        </div>
      ) : (
        <ol className={cn(CARTAO, 'divide-y divide-fx-border')}>
          {dados.itens.map((item) => (
            <ItemComunicado
              key={item.id}
              item={item}
              dados={dados}
              acaoGravar={acaoGravar}
              acaoPublicar={acaoPublicar}
              tokenCsrf={tokenCsrf}
            />
          ))}
        </ol>
      )}
    </div>
  );
}
