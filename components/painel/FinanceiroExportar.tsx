import { Download } from 'lucide-react';
import {
  DESCRICAO_FONTE,
  FORMATOS,
  urlDeExportacao,
  type Fonte,
  type Formato,
} from '@/lib/financeiro/interno/exportacao';

/**
 * Controle de exportação do financeiro interno (tarefa 5.13, seção 6.5).
 *
 * Componente de **servidor**, como o resto do financeiro: cada formato é um
 * link de verdade (`<a download>`) para a rota, com o recorte da tela na
 * query. Nada aqui precisa de JavaScript — e um `<button>` com `fetch` tiraria
 * o "abrir em nova aba", o "salvar como" e o menu de contexto que a pessoa já
 * sabe usar.
 *
 * O cartão **não é renderizado** para quem não tem `relatorio.exportar`: a
 * página decide, e a rota recusa de novo. Oferecer o controle desabilitado
 * seria anunciar uma porta que não abre.
 *
 * O texto de cada linha diz o que vem dentro do arquivo, porque "Exportar" sem
 * mais nada obriga a pessoa a baixar os quatro para descobrir.
 */
export type ExportarProps = {
  /** As fontes oferecidas nesta tela, na ordem. */
  fontes: readonly Fonte[];
  /** Os parâmetros da URL da tela: é o recorte que vai para o arquivo. */
  parametros: Record<string, string | string[] | undefined>;
  /** O recorte está vazio? O arquivo sai só com cabeçalho, e isso se diz. */
  vazio?: boolean;
};

const ROTULO_FORMATO: Record<Formato, string> = { csv: 'CSV', xlsx: 'XLSX' };

export function Exportar({ fontes, parametros, vazio = false }: ExportarProps) {
  return (
    <section
      className="rounded-lg border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
      aria-labelledby="fin-exportar"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-3">
        <h2 id="fin-exportar" className="flex items-center gap-2 text-sm font-medium text-navy">
          <Download className="h-4 w-4 text-muted" aria-hidden="true" />
          Exportar
        </h2>
        <p className="text-xs text-muted">
          {vazio
            ? 'O recorte não tem nenhuma fatura: o arquivo sai só com o cabeçalho.'
            : 'O arquivo sai com o recorte aplicado acima.'}
        </p>
      </div>

      <ul className="divide-y divide-line">
        {fontes.map((fonte) => {
          const { rotulo, detalhe } = DESCRICAO_FONTE[fonte];
          return (
            <li
              key={fonte}
              className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
            >
              <div className="min-w-0">
                <p className="text-[0.9375rem] font-medium text-ink">{rotulo}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">{detalhe}</p>
              </div>
              <div className="flex shrink-0 gap-2">
                {FORMATOS.map((formato) => (
                  <a
                    key={formato}
                    href={urlDeExportacao(fonte, formato, parametros)}
                    download
                    aria-label={`Baixar ${rotulo.toLowerCase()} em ${ROTULO_FORMATO[formato]}`}
                    className="inline-flex h-9 items-center rounded-md border border-line-strong bg-surface px-3 text-[0.8125rem] font-medium tabular-nums text-ink shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors duration-150 hover:border-ink/25 hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/25"
                  >
                    {ROTULO_FORMATO[formato]}
                  </a>
                ))}
              </div>
            </li>
          );
        })}
      </ul>

      <p className="border-t border-line px-4 py-2.5 text-xs leading-relaxed text-muted">
        Toda exportação fica registrada na auditoria, com quem levou, o quê e com que recorte. O
        CSV sai em UTF-8 com separador ponto e vírgula, que é o que o Excel em português espera.
      </p>
    </section>
  );
}
