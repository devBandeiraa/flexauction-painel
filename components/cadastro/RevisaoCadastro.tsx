import { Check, Minus } from 'lucide-react';
import { Etiqueta, type TomEtiqueta } from '@/components/ui/Etiqueta';
import {
  GruposEmLeitura,
  LinhaDeDado,
  TituloDeBloco,
} from '@/components/cadastro/DadosEmLeitura';
import type { DocumentoRevisado, VisaoRevisao } from '@/lib/cadastro/visao-revisao';
import type { StatusDocumento } from '@/lib/dominio/documentos';

const TOM_DOCUMENTO: Record<StatusDocumento, TomEtiqueta> = {
  AUSENTE: 'neutro',
  PENDENTE: 'informacao',
  APROVADO: 'sucesso',
  RECUSADO: 'erro',
  REENVIAR: 'alerta',
};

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
      <GruposEmLeitura grupos={visao.grupos} rotas={visao.podeCorrigir} />

      <section>
        <TituloDeBloco
          titulo="Documentos"
          rota={visao.podeCorrigir && visao.documentos.length > 0 ? visao.rotaDocumentos : undefined}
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
        <TituloDeBloco
          titulo="Questionário de dimensionamento"
          rota={visao.podeCorrigir ? visao.rotaQuestionario : undefined}
          acao="Responder"
        />
        {visao.questionario.length === 0 ? (
          <p className="mt-2 border-y border-line py-3 text-[0.9375rem] leading-relaxed text-muted">
            Nenhuma pergunta respondida ainda.
          </p>
        ) : (
          <dl className="mt-2 divide-y divide-line border-y border-line">
            {visao.questionario.map((resposta) => (
              <LinhaDeDado key={resposta.chave} rotulo={resposta.rotulo} valor={resposta.resumo} />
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
