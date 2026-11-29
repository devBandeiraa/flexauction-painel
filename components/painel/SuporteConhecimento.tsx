'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useFormState, useFormStatus } from 'react-dom';
import { BookOpen } from 'lucide-react';
import { AreaTexto } from '@/components/ui/AreaTexto';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { Selecao } from '@/components/ui/Selecao';
import {
  APOIO_TIPO_VERBETE,
  CAMPOS_VERBETE,
  ESTADO_CONTEUDO_INICIAL,
  LIMITES_CONTEUDO,
  PUBLICO_GERAL,
  ROTULO_TIPO_VERBETE,
  TIPOS_VERBETE,
  type EstadoConteudo,
} from '@/lib/suporte/conteudo-tipos';
import type {
  EmpresaParaPublico,
  PainelDeConhecimento,
  VerbeteDoPainel,
} from '@/lib/suporte/conteudo';

export type SuporteConhecimentoProps = {
  dados: PainelDeConhecimento;
  acaoGravar: (anterior: EstadoConteudo, dados: FormData) => Promise<EstadoConteudo>;
  acaoPublicar: (anterior: EstadoConteudo, dados: FormData) => Promise<EstadoConteudo>;
  tokenCsrf: string;
};

const OPCOES_TIPO = TIPOS_VERBETE.map((chave) => ({
  valor: chave,
  rotulo: `${ROTULO_TIPO_VERBETE[chave]} — ${APOIO_TIPO_VERBETE[chave]}`,
}));

function opcoesDePublico(empresas: readonly EmpresaParaPublico[]) {
  return [
    { valor: PUBLICO_GERAL, rotulo: 'Todas as empresas' },
    ...empresas.map((empresa) => ({ valor: empresa.id, rotulo: empresa.nome })),
  ];
}

function BotaoDeEnvio({ children }: { children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" tamanho="md" carregando={pending}>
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
 * O formulário do verbete, usado para criar e para editar — um só, pelo mesmo
 * motivo do comunicado.
 *
 * O endereço do vídeo fica sempre visível, com a ajuda dizendo que ele vale só
 * no tipo vídeo. Mostrar e esconder campo conforme o `select` exigiria estado de
 * cliente para uma regra que o servidor já recusa com frase — e campo que
 * aparece e desaparece é o que faz a pessoa perder o que digitou.
 */
function FormularioVerbete({
  item,
  dados,
  acaoGravar,
  tokenCsrf,
  idPrefixo,
  rotuloEnvio,
}: {
  item?: VerbeteDoPainel;
  dados: PainelDeConhecimento;
  acaoGravar: SuporteConhecimentoProps['acaoGravar'];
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
  const listaCategorias = `${idPrefixo}-categorias`;

  return (
    <form ref={formulario} action={gravar} className="space-y-5" noValidate>
      <input type="hidden" name="_csrf" value={tokenCsrf} />
      <input type="hidden" name={CAMPOS_VERBETE.id} value={item?.id ?? ''} />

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
        name={CAMPOS_VERBETE.tipo}
        rotulo="Tipo"
        vazio="Escolha o tipo"
        opcoes={OPCOES_TIPO}
        defaultValue={valor(CAMPOS_VERBETE.tipo, item?.tipo ?? '')}
        erro={campos[CAMPOS_VERBETE.tipo]}
        required
      />

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <Campo
            id={`${idPrefixo}-categoria`}
            name={CAMPOS_VERBETE.categoria}
            rotulo="Categoria"
            ajuda="Agrupa o verbete na ajuda da Central. Reaproveite uma que já existe."
            list={listaCategorias}
            maxLength={LIMITES_CONTEUDO.categoriaMax}
            defaultValue={valor(CAMPOS_VERBETE.categoria, item?.categoria ?? '')}
            erro={campos[CAMPOS_VERBETE.categoria]}
            autoComplete="off"
            required
          />
          <datalist id={listaCategorias}>
            {dados.categorias.map((categoria) => (
              <option key={categoria} value={categoria} />
            ))}
          </datalist>
        </div>

        <Campo
          id={`${idPrefixo}-ordem`}
          name={CAMPOS_VERBETE.ordem}
          type="text"
          inputMode="numeric"
          rotulo="Ordem na categoria"
          ajuda="Menor primeiro. Em branco vale zero, e aí vale o título."
          maxLength={4}
          defaultValue={valor(CAMPOS_VERBETE.ordem, item ? String(item.ordem) : '')}
          erro={campos[CAMPOS_VERBETE.ordem]}
          autoComplete="off"
        />
      </div>

      <Campo
        id={`${idPrefixo}-titulo`}
        name={CAMPOS_VERBETE.titulo}
        rotulo="Título ou pergunta"
        ajuda="Em pergunta frequente, escreva a pergunta como o cliente a faria."
        maxLength={LIMITES_CONTEUDO.tituloMax}
        defaultValue={valor(CAMPOS_VERBETE.titulo, item?.titulo ?? '')}
        erro={campos[CAMPOS_VERBETE.titulo]}
        autoComplete="off"
        required
      />

      <AreaTexto
        id={`${idPrefixo}-corpo`}
        name={CAMPOS_VERBETE.corpo}
        rotulo="Conteúdo"
        ajuda="Texto puro: a Central o mostra do jeito que você escreveu, inclusive as quebras de linha. Marcação de HTML não é interpretada."
        rows={8}
        limite={LIMITES_CONTEUDO.corpoVerbeteMax}
        maxLength={LIMITES_CONTEUDO.corpoVerbeteMax}
        defaultValue={valor(CAMPOS_VERBETE.corpo, item?.corpo ?? '')}
        erro={campos[CAMPOS_VERBETE.corpo]}
        required
      />

      <Campo
        id={`${idPrefixo}-video`}
        name={CAMPOS_VERBETE.video}
        type="url"
        rotulo="Endereço do vídeo"
        ajuda="Só no tipo vídeo, e só https://. O vídeo abre no site onde está hospedado, em outra aba."
        maxLength={LIMITES_CONTEUDO.videoMax}
        defaultValue={valor(CAMPOS_VERBETE.video, item?.videoUrl ?? '')}
        erro={campos[CAMPOS_VERBETE.video]}
        autoComplete="off"
      />

      <Selecao
        id={`${idPrefixo}-publico`}
        name={CAMPOS_VERBETE.publico}
        rotulo="Público-alvo"
        opcoes={opcoesDePublico(dados.empresas)}
        defaultValue={valor(CAMPOS_VERBETE.publico, item?.publico ?? PUBLICO_GERAL)}
        erro={campos[CAMPOS_VERBETE.publico]}
        ajuda="“Todas” é o caso normal: a base é da Flex. Uma empresa só, quando o verbete descreve o ambiente dela."
      />

      <div className="flex items-center gap-3 border-t border-line pt-5">
        <BotaoDeEnvio>{rotuloEnvio}</BotaoDeEnvio>
      </div>
    </form>
  );
}

function ControleDePublicacao({
  item,
  acaoPublicar,
  tokenCsrf,
}: {
  item: VerbeteDoPainel;
  acaoPublicar: SuporteConhecimentoProps['acaoPublicar'];
  tokenCsrf: string;
}) {
  const [estado, publicar] = useFormState(acaoPublicar, ESTADO_CONTEUDO_INICIAL);
  const router = useRouter();

  React.useEffect(() => {
    if (estado.feito) router.refresh();
  }, [estado.feito, estado.tentativa, router]);

  return (
    <div className="space-y-2">
      <form action={publicar}>
        <input type="hidden" name="_csrf" value={tokenCsrf} />
        <input type="hidden" name={CAMPOS_VERBETE.id} value={item.id} />
        <input
          type="hidden"
          name={CAMPOS_VERBETE.publicar}
          value={item.publicado ? 'nao' : 'sim'}
        />
        <BotaoNeutro>{item.publicado ? 'Recolher' : 'Publicar'}</BotaoNeutro>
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

function ItemVerbete({
  item,
  dados,
  acaoGravar,
  acaoPublicar,
  tokenCsrf,
}: {
  item: VerbeteDoPainel;
  dados: PainelDeConhecimento;
  acaoGravar: SuporteConhecimentoProps['acaoGravar'];
  acaoPublicar: SuporteConhecimentoProps['acaoPublicar'];
  tokenCsrf: string;
}) {
  return (
    <li className="py-5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Etiqueta tom={item.publicado ? 'sucesso' : 'neutro'}>
              {item.publicado ? 'Publicado' : 'Rascunho'}
            </Etiqueta>
            <Etiqueta tom="neutro">{item.tipoRotulo}</Etiqueta>
          </div>
          <h3 className="text-[0.9375rem] font-medium text-ink [overflow-wrap:anywhere]">
            {item.titulo}
          </h3>
          <p className="text-xs tabular-nums text-muted [overflow-wrap:anywhere]">
            ordem {item.ordem} · {item.publicoRotulo}
            {item.publicadoEm ? ` · publicado em ${item.publicadoEm}` : ''}
          </p>
        </div>

        {dados.podeEditar ? (
          <div className="shrink-0">
            <ControleDePublicacao item={item} acaoPublicar={acaoPublicar} tokenCsrf={tokenCsrf} />
          </div>
        ) : null}
      </div>

      <details className="mt-3">
        <summary className="inline-flex cursor-pointer items-center rounded-md px-2 py-1 text-[0.8125rem] font-medium text-muted transition-colors duration-150 hover:bg-surface-sunken hover:text-ink focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20">
          {dados.podeEditar ? 'Ver e editar o conteúdo' : 'Ver o conteúdo'}
        </summary>
        {dados.podeEditar ? (
          <div className="mt-4 rounded-lg border border-line bg-surface-sunken/40 px-4 py-5">
            <FormularioVerbete
              item={item}
              dados={dados}
              acaoGravar={acaoGravar}
              tokenCsrf={tokenCsrf}
              idPrefixo={`bcn-${item.id}`}
              rotuloEnvio="Gravar alterações"
            />
          </div>
        ) : (
          <div className="mt-3 max-w-[72ch] whitespace-pre-line text-sm leading-relaxed text-ink-soft [overflow-wrap:anywhere]">
            {item.corpo}
          </div>
        )}
      </details>
    </li>
  );
}

/**
 * Base de conhecimento e perguntas frequentes (seção 6.8; tarefa 6.14).
 *
 * Agrupada por categoria, que é como a Central a mostra: publicar um verbete
 * numa categoria nova muda a ajuda do cliente, e quem escreve precisa ver isso
 * acontecendo aqui.
 *
 * Como no comunicado, gravar e publicar são dois atos — o verbete nasce
 * rascunho, e nenhum texto pela metade aparece na Central por descuido.
 */
export function SuporteConhecimento({
  dados,
  acaoGravar,
  acaoPublicar,
  tokenCsrf,
}: SuporteConhecimentoProps) {
  const porCategoria = new Map<string, VerbeteDoPainel[]>();
  for (const item of dados.itens) {
    const lista = porCategoria.get(item.categoria);
    if (lista) lista.push(item);
    else porCategoria.set(item.categoria, [item]);
  }

  return (
    <div className="space-y-7">
      {dados.podeEditar ? (
        <details className="rounded-lg border border-line bg-surface">
          <summary className="cursor-pointer px-4 py-3.5 text-[0.9375rem] font-medium text-ink transition-colors duration-150 hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/20">
            Novo verbete
          </summary>
          <div className="border-t border-line px-4 py-5">
            <FormularioVerbete
              dados={dados}
              acaoGravar={acaoGravar}
              tokenCsrf={tokenCsrf}
              idPrefixo="bcn-novo"
              rotuloEnvio="Gravar rascunho"
            />
          </div>
        </details>
      ) : (
        <Aviso tom="informacao">
          Você vê a base em leitura. Publicar e editar dependem da permissão de responder no
          suporte.
        </Aviso>
      )}

      {dados.itens.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-strong bg-surface-sunken/60 px-6 py-10 text-center">
          <BookOpen className="mx-auto h-6 w-6 text-muted" aria-hidden="true" strokeWidth={1.5} />
          <p className="mt-3 text-[0.9375rem] font-medium text-ink">A base está vazia</p>
          <p className="mx-auto mt-1.5 max-w-[52ch] text-sm leading-relaxed text-muted">
            Cada resposta que a equipe repete num chamado é um verbete esperando para ser escrito.
            Comece pelas perguntas que mais chegam: elas somem da fila quando entram aqui.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {[...porCategoria.entries()].map(([categoria, itens]) => (
            <section key={categoria} className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">
                {categoria}
              </h2>
              <ol className="divide-y divide-line">
                {itens.map((item) => (
                  <ItemVerbete
                    key={item.id}
                    item={item}
                    dados={dados}
                    acaoGravar={acaoGravar}
                    acaoPublicar={acaoPublicar}
                    tokenCsrf={tokenCsrf}
                  />
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
