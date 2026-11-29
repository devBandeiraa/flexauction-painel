import * as React from 'react';
import { Building2, CloudCog, Receipt } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { formatarReais } from '@/lib/dominio/dinheiro';
import { dataBR } from '@/lib/dominio/formato';
import type { ConfiguracaoFinanceira, EmpresaComInfraestrutura } from '@/lib/infraestrutura/responsabilidade';

const classeCampo =
  'h-10 w-full appearance-none rounded-md border border-line-strong bg-surface px-3 text-[0.9375rem] text-ink transition-[border-color,box-shadow] duration-150 ease-out hover:border-ink/25 focus:border-coral focus:outline-none focus:ring-4 focus:ring-coral/15';

/**
 * Seletor de empresa.
 *
 * `method="get"`, como os outros recortes do Painel: a empresa vive na URL, o
 * que faz a tela ser compartilhável e funcionar sem JavaScript.
 */
function SeletorDeEmpresa({
  empresa,
  empresas,
  caminho,
}: {
  empresa: string;
  empresas: readonly EmpresaComInfraestrutura[];
  caminho: string;
}) {
  return (
    <form method="get" action={caminho} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
      <div className="space-y-1">
        <label htmlFor="resp-empresa" className="block text-xs font-medium text-muted">
          Infraestrutura de
        </label>
        <select id="resp-empresa" name="empresa" defaultValue={empresa} className={classeCampo}>
          {empresas.map((item) => (
            <option key={item.id} value={item.id}>
              {item.rotulo} — {item.rotuloModelo}
            </option>
          ))}
        </select>
      </div>
      <div className="flex items-end">
        <button
          type="submit"
          className="h-10 w-full shrink-0 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors duration-150 hover:border-ink/25 hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/25 sm:w-auto"
        >
          Abrir
        </button>
      </div>
    </form>
  );
}

/** Uma informação da configuração: provedor, vigência, responsável. */
function Dado({ termo, valor }: { termo: string; valor: string }) {
  return (
    <div className="px-4 py-3">
      <dt className="text-xs text-muted">{termo}</dt>
      <dd className="mt-0.5 text-[0.9375rem] text-ink">{valor}</dd>
    </div>
  );
}

/**
 * Os itens contratados, com valor só quando a Flex fatura.
 *
 * Duas tabelas diferentes seriam duas verdades para manter. É uma, e a coluna
 * de valor **não existe** no modelo do provedor: esconder valor com `display:
 * none` deixaria o número no HTML, que é o mesmo que mostrá-lo a quem olha a
 * página.
 */
function Itens({ configuracao }: { configuracao: ConfiguracaoFinanceira }) {
  const { apresentacao } = configuracao;
  const comValor = apresentacao.exibeCobrancaDaFlex;

  if (apresentacao.itens.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-line-strong bg-surface-sunken px-4 py-6 text-center text-[0.8125rem] text-muted">
        Nenhum recurso contratado registrado nesta configuração. Os itens aparecem aqui quando a
        equipe técnica registra CPU, memória, armazenamento e tráfego de cada ambiente.
      </p>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-line-strong bg-surface">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
          <caption className="sr-only">
            Recursos contratados{comValor ? ', com o valor mensal cobrado pela Flex' : ''}
          </caption>
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              <th scope="col" className="px-4 py-2.5 font-medium">
                Item
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Ambiente
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Contratado
              </th>
              {comValor ? (
                <th scope="col" className="px-4 py-2.5 text-right font-medium">
                  Valor mensal
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {apresentacao.itens.map((item) => (
              <tr key={item.id}>
                <td className="px-4 py-2.5 text-ink">{item.rotulo}</td>
                <td className="px-4 py-2.5 text-ink-soft">{item.ambiente}</td>
                <td className="px-4 py-2.5 text-ink-soft tabular-nums">
                  {item.quantidadeContratada} {item.unidade}
                </td>
                {comValor ? (
                  <td className="px-4 py-2.5 text-right tabular-nums text-ink">
                    {item.custoMensalCentavos === null ? (
                      <span className="text-muted">sem valor informado</span>
                    ) : (
                      formatarReais(item.custoMensalCentavos)
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
          {comValor ? (
            <tfoot>
              <tr className="border-t border-line-strong bg-surface-sunken">
                <td className="px-4 py-2.5 text-[0.8125rem] font-medium text-navy" colSpan={3}>
                  {apresentacao.totalParcial
                    ? `Soma dos itens com valor informado (faltam ${
                        apresentacao.itensSemValor + apresentacao.itensOmitidos
                      })`
                    : 'Total mensal cobrado pela Flex'}
                </td>
                <td className="px-4 py-2.5 text-right font-medium tabular-nums text-navy">
                  {/* Total nulo é ausência de valor informado, não zero. */}
                  {apresentacao.totalMensalCentavos === null ? (
                    <span className="font-normal text-muted">sem valor informado</span>
                  ) : (
                    formatarReais(apresentacao.totalMensalCentavos)
                  )}
                </td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
    </div>
  );
}

/**
 * Responsabilidade financeira da infraestrutura (tarefa 6.2, seções 5.6 e 6.7).
 *
 * A tela tem uma afirmação central — de quem é a conta da nuvem — e tudo o mais
 * decorre dela: no modelo do provedor não há valor da Flex em nenhum lugar, nem
 * total, nem coluna, nem "a partir de"; no modelo da Flex cada item aparece com
 * o seu valor e o total diz quando está incompleto.
 *
 * Por isso a ordem é: quem paga, o que isso significa para o cliente, o que
 * acontece num pedido de upgrade, e só então os itens. É a ordem da conversa
 * que a equipe comercial tem com o cliente.
 */
export function InfraResponsabilidade({
  configuracao,
  empresas,
  empresa,
  caminho,
  formulario,
}: {
  configuracao: ConfiguracaoFinanceira | null;
  empresas: readonly EmpresaComInfraestrutura[];
  empresa: string;
  caminho: string;
  /** O formulário de edição, quando o perfil pode editar. */
  formulario?: React.ReactNode;
}) {
  if (empresas.length === 0) {
    return (
      <Aviso tom="informacao" titulo="Nenhuma empresa tem configuração de infraestrutura">
        O modelo de cobrança é decidido sobre uma configuração vigente. Cadastre a infraestrutura de
        um cliente no inventário e volte aqui para dizer quem paga o provedor.
      </Aviso>
    );
  }

  return (
    <div className="space-y-6">
      <SeletorDeEmpresa empresa={empresa} empresas={empresas} caminho={caminho} />

      {configuracao === null ? (
        <Aviso tom="alerta" titulo="Essa empresa não tem configuração vigente">
          A configuração pode ter sido encerrada. Escolha outra empresa no seletor acima.
        </Aviso>
      ) : (
        <>
          {/* A empresa vem antes do modelo: a primeira pergunta de quem abre a
              tela é "de quem estou falando", e só então "quem paga". */}
          <section aria-labelledby="resp-empresa-titulo" className="space-y-1">
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 shrink-0 text-ink-soft" aria-hidden="true" />
              <h2
                id="resp-empresa-titulo"
                className="text-sm font-medium text-navy [overflow-wrap:anywhere]"
              >
                {configuracao.razaoSocial}
              </h2>
            </div>
            <p className="text-xs text-muted">
              {configuracao.cnpjFormatado ? `${configuracao.cnpjFormatado} · ` : ''}
              {configuracao.ambientes}{' '}
              {configuracao.ambientes === 1 ? 'ambiente' : 'ambientes'} nesta configuração
            </p>
          </section>

          <section aria-labelledby="resp-modelo-titulo" className="space-y-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h2 id="resp-modelo-titulo" className="text-sm font-medium text-navy">
                {configuracao.apresentacao.titulo}
              </h2>
              <Etiqueta tom={configuracao.apresentacao.exibeCobrancaDaFlex ? 'informacao' : 'neutro'}>
                {configuracao.rotuloModelo}
              </Etiqueta>
            </div>

            <p className="max-w-prose text-sm leading-relaxed text-ink-soft">
              {configuracao.apresentacao.explicacao}
            </p>

            <div className="flex items-start gap-2.5 rounded-lg border border-line bg-surface-sunken px-4 py-3">
              <CloudCog className="mt-0.5 h-4 w-4 shrink-0 text-ink-soft" aria-hidden="true" />
              <p className="max-w-prose text-[0.8125rem] leading-relaxed text-ink-soft">
                {configuracao.apresentacao.explicacaoUpgrade}
              </p>
            </div>

            <dl className="grid grid-cols-1 divide-y divide-line overflow-hidden rounded-lg border border-line-strong bg-surface sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              <Dado termo="Provedor" valor={configuracao.provedor} />
              <Dado termo="Vigente desde" valor={dataBR(configuracao.vigenciaInicio)} />
              <Dado
                termo="Responsável técnico"
                valor={configuracao.responsavelNome ?? 'não registrado'}
              />
            </dl>
          </section>

          <section aria-labelledby="resp-itens-titulo" className="space-y-3">
            <div className="flex items-center gap-2">
              <Receipt className="h-4 w-4 text-ink-soft" aria-hidden="true" />
              <h2 id="resp-itens-titulo" className="text-sm font-medium text-navy">
                Recursos contratados
              </h2>
            </div>
            {configuracao.apresentacao.exibeCobrancaDaFlex ? null : (
              <p className="max-w-prose text-[0.8125rem] leading-relaxed text-muted">
                Os itens aparecem sem valor de propósito: quem fatura esta infraestrutura é o
                provedor, e a Flex não tem esse número.
              </p>
            )}
            {configuracao.itensOmitidos > 0 ? (
              <Aviso tom="alerta" titulo="A lista está cortada">
                Esta configuração tem {configuracao.itens.length + configuracao.itensOmitidos}{' '}
                recursos, e a tela mostra os {configuracao.itens.length} primeiros. Por isso a soma
                abaixo é parcial: ela não é o total da fatura.
              </Aviso>
            ) : null}
            <Itens configuracao={configuracao} />
          </section>

          {formulario}
        </>
      )}
    </div>
  );
}
