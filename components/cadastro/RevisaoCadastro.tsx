import * as React from 'react';
import Link from 'next/link';
import { Check, Minus, PencilLine } from 'lucide-react';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import { cn } from '@/lib/utils';
import type { DocumentoRevisado, VisaoRevisao } from '@/lib/cadastro/visao-revisao';
import type { StatusDocumento } from '@/lib/dominio/documentos';

const TOM_DOCUMENTO: Record<StatusDocumento, TomEtiqueta> = {
  AUSENTE: 'neutro',
  PENDENTE: 'informacao',
  APROVADO: 'sucesso',
  RECUSADO: 'erro',
  REENVIAR: 'alerta',
};

/**
 * Título de um bloco da revisão, com o caminho de volta ao passo que o corrige.
 *
 * O link fica no cabeçalho de cada bloco, e não um botão só no fim da página:
 * quem vê o erro em "Endereço" quer corrigir o endereço, e procurar o controle
 * depois de rolar sete blocos é o que faz a pessoa enviar errado.
 */
function TituloBloco({
  titulo,
  rota,
  acao = 'Corrigir',
  children,
}: {
  titulo: string;
  rota?: string;
  acao?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 className="font-display text-base font-semibold tracking-[-0.01em] text-navy">
        {titulo}
      </h2>
      {rota ? (
        <Link
          href={rota}
          className="inline-flex items-center gap-1.5 rounded-sm text-[0.8125rem] font-medium text-coral-text underline-offset-4 transition-colors hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15"
        >
          <PencilLine className="h-3.5 w-3.5" aria-hidden="true" />
          {acao}
          <span className="sr-only"> {titulo.toLowerCase()}</span>
        </Link>
      ) : null}
      {children}
    </div>
  );
}

/** `dt`/`dd` do bloco: rótulo acima no celular, duas colunas a partir de `sm`. */
function Linha({ rotulo, valor }: { rotulo: string; valor: string | null }) {
  return (
    <div className="py-3 sm:grid sm:grid-cols-[13rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-[0.8125rem] leading-relaxed text-muted">{rotulo}</dt>
      <dd
        className={cn(
          'mt-0.5 text-[0.9375rem] leading-relaxed sm:mt-0',
          // Quebra no meio da palavra só onde precisa: e-mail comprido e URL
          // sem espaço são o que estoura a coluna em 320px.
          valor ? 'break-words text-ink' : 'text-muted',
        )}
      >
        {valor ?? 'Não informado'}
      </dd>
    </div>
  );
}

function LinhaDocumento({ documento }: { documento: DocumentoRevisado }) {
  const obrigatorio = documento.obrigatoriedade === 'OBRIGATORIO';

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-3">
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-2 text-[0.9375rem] leading-relaxed text-ink">
          <span className="break-words">{documento.nome}</span>
          {obrigatorio ? null : (
            <span className="text-xs text-muted">
              {documento.obrigatoriedade === 'CONDICIONAL' ? 'Se aplicável' : 'Opcional'}
            </span>
          )}
        </p>
      </div>
      <Etiqueta tom={documento.faltaAnexar ? 'alerta' : TOM_DOCUMENTO[documento.status]}>
        {documento.status === 'AUSENTE' && !obrigatorio ? 'Não enviado' : documento.rotulo}
      </Etiqueta>
    </div>
  );
}

/**
 * O resumo do cadastro para revisão antes do envio (seção 4.6, primeiro item).
 *
 * É leitura, não formulário: nenhum campo editável aqui. O que a tela oferece é
 * conferir e voltar — e cada bloco diz para onde voltar. O botão de enviar mora
 * em `FormularioEnvio`, que é a única parte cliente desta tela.
 *
 * Campo em branco aparece com "Não informado" em cinza, em vez de desaparecer:
 * um rótulo ausente é indistinguível de um campo esquecido, e a revisão existe
 * justamente para pegar o esquecimento.
 */
export function RevisaoCadastro({ visao }: { visao: VisaoRevisao }) {
  const faltandoObrigatorio = visao.documentos.filter(
    (documento) => documento.faltaAnexar,
  ).length;

  return (
    <div className="space-y-8">
      {visao.grupos.map((grupo) => (
        <section key={grupo.chave}>
          <TituloBloco titulo={grupo.titulo} rota={visao.cadastroEnviado ? undefined : grupo.rota} />
          <dl className="mt-2 divide-y divide-line border-y border-line">
            {grupo.itens.map((item) => (
              <Linha key={item.rotulo} rotulo={item.rotulo} valor={item.valor} />
            ))}
          </dl>
        </section>
      ))}

      <section>
        <TituloBloco
          titulo="Documentos"
          rota={visao.cadastroEnviado || visao.documentos.length === 0 ? undefined : visao.rotaDocumentos}
          acao="Anexar"
        />
        {visao.documentos.length === 0 ? (
          <p className="mt-2 border-y border-line py-3 text-[0.9375rem] leading-relaxed text-muted">
            Nenhum tipo de documento está configurado agora. Se a nossa equipe precisar de algum
            documento, ela pede depois do envio.
          </p>
        ) : (
          <>
            <div className="mt-2 divide-y divide-line border-y border-line">
              {visao.documentos.map((documento) => (
                <LinhaDocumento key={documento.chave} documento={documento} />
              ))}
            </div>
            <p className="mt-2.5 flex items-start gap-1.5 text-xs leading-relaxed text-muted">
              {faltandoObrigatorio === 0 ? (
                <>
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                  Todos os documentos obrigatórios estão anexados. A análise de cada um acontece
                  depois do envio.
                </>
              ) : (
                <>
                  <Minus className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {faltandoObrigatorio === 1
                    ? 'Falta anexar um documento obrigatório.'
                    : `Faltam anexar ${faltandoObrigatorio} documentos obrigatórios.`}
                </>
              )}
            </p>
          </>
        )}
      </section>

      <section>
        <TituloBloco
          titulo="Questionário de dimensionamento"
          rota={visao.cadastroEnviado ? undefined : visao.rotaQuestionario}
          acao="Responder"
        />
        {visao.questionario.length === 0 ? (
          <p className="mt-2 border-y border-line py-3 text-[0.9375rem] leading-relaxed text-muted">
            Nenhuma pergunta respondida ainda.
          </p>
        ) : (
          <dl className="mt-2 divide-y divide-line border-y border-line">
            {visao.questionario.map((resposta) => (
              <Linha key={resposta.chave} rotulo={resposta.rotulo} valor={resposta.resumo} />
            ))}
          </dl>
        )}
        {visao.questionarioFaltando > 0 ? (
          <p className="mt-2.5 flex items-start gap-1.5 text-xs leading-relaxed text-muted">
            <Minus className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {visao.questionarioFaltando === 1
              ? 'Falta uma pergunta obrigatória.'
              : `Faltam ${visao.questionarioFaltando} perguntas obrigatórias.`}
          </p>
        ) : null}
      </section>
    </div>
  );
}
