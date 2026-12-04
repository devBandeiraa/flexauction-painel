import * as React from 'react';
import { Building2, CloudCog, Receipt } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { formatarReais } from '@/lib/dominio/dinheiro';
import { dataBR } from '@/lib/dominio/formato';
import type { ConfiguracaoFinanceira, EmpresaComInfraestrutura } from '@/lib/infraestrutura/responsabilidade';
import { cn } from '@/lib/utils';
import {
  CAIXA,
  CALLOUT,
  CALLOUT_NEUTRO,
  CARTAO,
  CONTROLE,
  ROTULO,
  SECAO_CABECALHO,
  SECAO_TITULO,
  TABELA,
  TD,
  TD_NUM,
  TD_NUM_FORTE,
  TEXTO,
  TEXTO_APOIO,
  TFOOT,
  TH,
  TH_NUM,
  THEAD,
  TIPO,
  TR,
  TR_PE,
} from './estilo';

const classeCampo = cn(CONTROLE, 'px-2.5');

/** Seção da tela em cartão, com a barra de seção do canvas no cabeçalho. */
const SECAO_EM_CARTAO = cn(CARTAO, 'flex flex-col gap-3.5 p-5 sm:p-6');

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
    <form
      method="get"
      action={caminho}
      className={cn(CARTAO, 'grid grid-cols-1 gap-3 px-4 py-3.5 sm:grid-cols-[minmax(0,1fr)_auto]')}
    >
      <div className="min-w-0 space-y-1.5">
        <label htmlFor="resp-empresa" className={ROTULO}>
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
        <Botao type="submit" tamanho="md" variante="neutro" className="w-full shrink-0 sm:w-auto">
          Abrir
        </Botao>
      </div>
    </form>
  );
}

/** Uma informação da configuração: provedor, vigência, responsável. */
function Dado({ termo, valor }: { termo: string; valor: string }) {
  return (
    <div className="px-3.5 py-3">
      <dt className={TIPO.overline}>{termo}</dt>
      <dd className="mt-1 text-[14px] font-semibold leading-5 text-fx-text-1 [overflow-wrap:anywhere]">
        {valor}
      </dd>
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
      <p className={cn(CAIXA, 'border-dashed border-fx-border-strong px-4 py-6 text-center', TEXTO_APOIO)}>
        Nenhum recurso contratado registrado nesta configuração. Os itens aparecem aqui quando a
        equipe técnica registra CPU, memória, armazenamento e tráfego de cada ambiente.
      </p>
    );
  }

  return (
    <div className={cn(CAIXA, 'overflow-hidden bg-fx-surface')}>
      <div className="overflow-x-auto">
        <table className={cn(TABELA, 'min-w-[34rem]')}>
          <caption className="sr-only">
            Recursos contratados{comValor ? ', com o valor mensal cobrado pela Flex' : ''}
          </caption>
          <thead className={THEAD}>
            <tr>
              <th scope="col" className={TH}>
                Item
              </th>
              <th scope="col" className={TH}>
                Ambiente
              </th>
              <th scope="col" className={TH}>
                Contratado
              </th>
              {comValor ? (
                <th scope="col" className={TH_NUM}>
                  Valor mensal
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {apresentacao.itens.map((item) => (
              <tr key={item.id} className={cn(TR, 'h-12')}>
                <td className={cn(TD, 'font-medium')}>{item.rotulo}</td>
                <td className={cn(TD, 'text-fx-text-2')}>{item.ambiente}</td>
                <td className={cn(TD, 'tabular-nums text-fx-text-2')}>
                  {item.quantidadeContratada} {item.unidade}
                </td>
                {comValor ? (
                  <td className={cn(TD_NUM, 'text-fx-text-1')}>
                    {item.custoMensalCentavos === null ? (
                      <span className="text-fx-text-2">sem valor informado</span>
                    ) : (
                      formatarReais(item.custoMensalCentavos)
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
          {comValor ? (
            <tfoot className={TFOOT}>
              <tr className={cn(TR_PE, 'h-12')}>
                <td className={cn(TD, 'font-semibold')} colSpan={3}>
                  {apresentacao.totalParcial
                    ? `Soma dos itens com valor informado (faltam ${
                        apresentacao.itensSemValor + apresentacao.itensOmitidos
                      })`
                    : 'Total mensal cobrado pela Flex'}
                </td>
                <td className={TD_NUM_FORTE}>
                  {/* Total nulo é ausência de valor informado, não zero. */}
                  {apresentacao.totalMensalCentavos === null ? (
                    <span className="font-normal text-fx-text-2">sem valor informado</span>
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
    <div className="flex flex-col gap-5">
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
            <div className="flex items-start gap-2">
              <Building2 className="mt-1 h-4 w-4 shrink-0 text-fx-text-2" aria-hidden="true" />
              <h2
                id="resp-empresa-titulo"
                className="text-[16px] font-semibold leading-6 text-fx-text-1 [overflow-wrap:anywhere]"
              >
                {configuracao.razaoSocial}
              </h2>
            </div>
            <p className={cn('tabular-nums', TIPO.legenda)}>
              {configuracao.cnpjFormatado ? `${configuracao.cnpjFormatado} · ` : ''}
              {configuracao.ambientes}{' '}
              {configuracao.ambientes === 1 ? 'ambiente' : 'ambientes'} nesta configuração
            </p>
          </section>

          <section aria-labelledby="resp-modelo-titulo" className={SECAO_EM_CARTAO}>
            <div className={SECAO_CABECALHO}>
              {/* No celular o título fica ao lado da barra (base de 12rem) e a
                  etiqueta desce: sem isso o título longo descia sozinho e a
                  barra ficava solta em cima; espremido ao lado da etiqueta, em
                  320 px a palavra mais longa não cabia. */}
              <h2
                id="resp-modelo-titulo"
                className={cn(SECAO_TITULO, 'min-w-0 flex-1 basis-48 sm:flex-initial sm:basis-auto')}
              >
                {configuracao.apresentacao.titulo}
              </h2>
              <Etiqueta tom={configuracao.apresentacao.exibeCobrancaDaFlex ? 'informacao' : 'neutro'}>
                {configuracao.rotuloModelo}
              </Etiqueta>
            </div>

            <p className={cn('max-w-prose', TEXTO)}>
              {configuracao.apresentacao.explicacao}
            </p>

            <div className={cn(CALLOUT, CALLOUT_NEUTRO)}>
              <CloudCog className="mt-px h-4 w-4 shrink-0 text-fx-text-2" aria-hidden="true" />
              <p className="max-w-prose">
                {configuracao.apresentacao.explicacaoUpgrade}
              </p>
            </div>

            <dl className={cn(CAIXA, 'grid grid-cols-1 divide-y divide-fx-border overflow-hidden sm:grid-cols-3 sm:divide-x sm:divide-y-0')}>
              <Dado termo="Provedor" valor={configuracao.provedor} />
              <Dado termo="Vigente desde" valor={dataBR(configuracao.vigenciaInicio)} />
              <Dado
                termo="Responsável técnico"
                valor={configuracao.responsavelNome ?? 'não registrado'}
              />
            </dl>
          </section>

          <section aria-labelledby="resp-itens-titulo" className={SECAO_EM_CARTAO}>
            <div className={SECAO_CABECALHO}>
              <Receipt className="h-4 w-4 shrink-0 text-fx-text-2" aria-hidden="true" />
              <h2 id="resp-itens-titulo" className={SECAO_TITULO}>
                Recursos contratados
              </h2>
            </div>
            {configuracao.apresentacao.exibeCobrancaDaFlex ? null : (
              <p className={cn('max-w-prose', TEXTO_APOIO)}>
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
