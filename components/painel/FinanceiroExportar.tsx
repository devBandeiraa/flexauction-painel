import { Download } from 'lucide-react';
import { classesBotao } from '@/components/ui/Botao';
import { cn } from '@/lib/utils';
import {
  CARTAO,
  CARTAO_CABECALHO,
  CARTAO_RODAPE,
  CARTAO_TITULO,
  NOTA,
  TIPO,
} from './estilo';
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
    <section className={CARTAO} aria-labelledby="fin-exportar">
      <div className={CARTAO_CABECALHO}>
        <h2 id="fin-exportar" className={cn(CARTAO_TITULO, 'flex items-center gap-2')}>
          <Download className="h-4 w-4 text-fx-text-2" aria-hidden="true" />
          Exportar
        </h2>
        <p className={TIPO.legenda}>
          {vazio
            ? 'O recorte não tem nenhuma fatura: o arquivo sai só com o cabeçalho.'
            : 'O arquivo sai com o recorte aplicado acima.'}
        </p>
      </div>

      <ul className="divide-y divide-fx-border">
        {fontes.map((fonte) => {
          const { rotulo, detalhe } = DESCRICAO_FONTE[fonte];
          return (
            <li
              key={fonte}
              className="flex flex-col gap-2.5 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
            >
              <div className="min-w-0">
                <p className="text-[14px] font-semibold leading-5 text-fx-text-1">{rotulo}</p>
                <p className={cn('mt-0.5', NOTA)}>{detalhe}</p>
              </div>
              <div className="flex shrink-0 gap-2">
                {FORMATOS.map((formato) => (
                  <a
                    key={formato}
                    href={urlDeExportacao(fonte, formato, parametros)}
                    download
                    aria-label={`Baixar ${rotulo.toLowerCase()} em ${ROTULO_FORMATO[formato]}`}
                    className={cn(
                      classesBotao({ variante: 'neutro', tamanho: 'md' }),
                      'tabular-nums',
                    )}
                  >
                    {ROTULO_FORMATO[formato]}
                  </a>
                ))}
              </div>
            </li>
          );
        })}
      </ul>

      <p className={cn(CARTAO_RODAPE, 'leading-[18px]')}>
        Toda exportação fica registrada na auditoria, com quem levou, o quê e com que recorte. O
        CSV sai em UTF-8 com separador ponto e vírgula, que é o que o Excel em português espera.
      </p>
    </section>
  );
}
