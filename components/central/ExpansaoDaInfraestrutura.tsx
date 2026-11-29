import { ArrowRight } from 'lucide-react';
import { Aviso } from '@/components/ui/Aviso';
import { Botao } from '@/components/ui/Botao';
import { Campo } from '@/components/ui/Campo';
import { Selecao } from '@/components/ui/Selecao';
import { Etiqueta } from '@/components/ui/Etiqueta';
import { formatarReais } from '@/lib/dominio/dinheiro';
import {
  ANCORA_EXPANSAO,
  CAMPO_SIMULACAO,
  type ExpansaoDaEmpresa,
} from '@/lib/central/expansao';
import { entregaDaOpcao, type OpcaoDeUpgrade } from '@/lib/infraestrutura/catalogo-tipos';
import { ROTA_INFRA_CENTRAL } from '@/lib/central/infraestrutura';
import { PedirExpansao, type AcaoPedido } from '@/components/central/PedirExpansao';

/**
 * Expandir a infraestrutura, na Central (seção 5.6; tarefa 6.7).
 *
 * Componente de servidor, e o formulário é um `<form method="get">` nativo: a
 * escolha vira URL, o servidor calcula e a página volta com o resultado. Sem
 * `'use client'`, sem estado, sem preço de catálogo no navegador — a conta é do
 * servidor por construção, e a tela continua funcionando com o JavaScript
 * desligado. O endereço com a simulação também pode ser copiado para quem
 * decide junto, que é o que acontece de verdade quando alguém pede mais CPU.
 *
 * ---------------------------------------------------------------------------
 * A ordem da seção
 * ---------------------------------------------------------------------------
 * Primeiro **como o pedido corre neste modelo** (solicitação técnica ou
 * proposta da Flex), porque é o que diz se os números abaixo são cobrança da
 * Flex ou orientação para a conta do provedor. Então o simulador, que é a razão
 * de a pessoa estar aqui. Então o catálogo inteiro, como lista de leitura — e
 * cada linha leva para a sua própria simulação.
 *
 * O resultado nunca aparece como aprovação: a frase "estimativa" vem junto do
 * número, e o aceite vem depois, sobre o pedido gravado (tarefa 6.8). Quem não pode cobrar não mostra valor
 * nenhum: no modelo do provedor a simulação devolve `SEM_COBRANCA_DA_FLEX` e
 * esta tela não tem como inventar um preço.
 */
export type ExpansaoDaInfraestruturaProps = {
  dados: ExpansaoDaEmpresa;
  /**
   * O que a tarefa 6.8 acrescenta: pedir a mudança simulada. `null` quando o
   * perfil não tem `infra.solicitar` — e então a seção continua sendo vitrine e
   * calculadora, sem botão que levaria a uma recusa.
   */
  pedido?: {
    ambientes: readonly { id: string; nome: string }[];
    tokenCsrf: string;
    acao: AcaoPedido;
  } | null;
};

export function ExpansaoDaInfraestrutura({ dados, pedido }: ExpansaoDaInfraestruturaProps) {
  const { simulacao } = dados;
  // A opção escolhida sobrevive à recusa de quantidade: quem errou o número
  // não perde a escolha do que queria (achado da revisão da 6.7).
  const selecionada = simulacao?.opcao.codigo ?? dados.codigoEscolhido ?? '';
  const unidadesSelecionadas = simulacao?.unidades ?? 1;
  // O teto do campo é o da opção escolhida, não o maior do catálogo: deixar
  // 200 valendo para uma opção de teto 16 faz o navegador aceitar o que o
  // servidor recusa.
  const opcaoSelecionada = dados.opcoes.find((opcao) => opcao.codigo === selecionada) ?? null;
  const tetoDoFormulario =
    opcaoSelecionada?.quantidadeMaxima ??
    dados.opcoes.reduce((maior, opcao) => Math.max(maior, opcao.quantidadeMaxima), 1);

  return (
    <section
      id={ANCORA_EXPANSAO}
      className="rounded-lg border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-5"
    >
      <h2 className="text-[0.9375rem] font-semibold text-ink">Expandir a infraestrutura</h2>
      <p className="mt-1 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
        {dados.explicacao}
      </p>

      {/* A recusa fica fora do ramo do catálogo: catálogo vazio também recusa,
          e a frase não pode ficar invisível (achado da revisão da 6.7). */}
      {dados.recusa ? (
        <Aviso tom="alerta" titulo="Não deu para simular" urgente className="mt-4">
          {dados.recusa}
        </Aviso>
      ) : null}

      {dados.opcoes.length === 0 ? (
        <p className="mt-4 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
          Não há opção de expansão publicada no momento. Fale com a equipe da Flex Auction pelo
          contato que acompanha a sua conta e descreva o que precisa.
        </p>
      ) : (
        <>
          <form
            method="get"
            action={`${ROTA_INFRA_CENTRAL}#${ANCORA_EXPANSAO}`}
            className="mt-5 border-t border-line pt-4"
          >
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7.5rem_auto] sm:items-end">
              <Selecao
                id="opcao-de-upgrade"
                name={CAMPO_SIMULACAO.opcao}
                rotulo="O que você quer acrescentar"
                defaultValue={selecionada}
                vazio="Escolha uma opção"
                opcoes={dados.opcoes.map((opcao) => ({
                  valor: opcao.codigo,
                  rotulo: `${opcao.nome} — ${entregaDaOpcao(opcao)} por unidade`,
                }))}
              />

              <Campo
                id="unidades-de-upgrade"
                name={CAMPO_SIMULACAO.unidades}
                rotulo="Unidades"
                type="number"
                inputMode="numeric"
                min={1}
                max={tetoDoFormulario}
                step={1}
                defaultValue={unidadesSelecionadas}
                className="tabular-nums"
              />

              <Botao type="submit" variante="neutro" tamanho="lg">
                Simular
              </Botao>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              A simulação é uma estimativa calculada agora, com a mudança valendo a partir de{' '}
              {dados.efetivacaoBR}. Simular não envia pedido nem gera cobrança.
            </p>
          </form>

          {simulacao ? <Resultado dados={dados} pedido={pedido ?? null} /> : null}

          <div className="mt-6 border-t border-line pt-4">
            <h3 className="text-[0.8125rem] font-medium uppercase tracking-[0.04em] text-muted">
              Opções disponíveis
            </h3>
            <ul className="mt-2 divide-y divide-line">
              {dados.opcoes.map((opcao) => (
                <LinhaDoCatalogo
                  key={opcao.codigo}
                  opcao={opcao}
                  exibeValor={dados.modelo === 'FATURADO_FLEX'}
                  selecionada={opcao.codigo === selecionada}
                />
              ))}
            </ul>
          </div>
        </>
      )}
    </section>
  );
}

function LinhaDoCatalogo({
  opcao,
  exibeValor,
  selecionada,
}: {
  opcao: OpcaoDeUpgrade;
  /** No modelo do provedor não há preço da Flex a dizer (tarefa 6.2). */
  exibeValor: boolean;
  selecionada: boolean;
}) {
  return (
    <li className="py-3.5 first:pt-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h4 className="text-[0.9375rem] font-medium text-ink">{opcao.nome}</h4>
        {exibeValor ? (
          <p className="text-[0.8125rem] tabular-nums text-ink-soft">
            {opcao.precoMensalCentavos === null
              ? 'Preço sob consulta'
              : `${formatarReais(opcao.precoMensalCentavos)} por mês, a cada ${entregaDaOpcao(opcao)}`}
          </p>
        ) : null}
      </div>
      <p className="mt-1 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
        {opcao.descricao}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Etiqueta>{entregaDaOpcao(opcao)} por unidade</Etiqueta>
        {opcao.riscoIndisponibilidade ? (
          <Etiqueta tom="alerta" descricao="Exige janela de manutenção">
            Pede parada programada
          </Etiqueta>
        ) : null}
        {exibeValor && opcao.precoUnicoCentavos !== null && opcao.precoUnicoCentavos > 0 ? (
          <Etiqueta>{formatarReais(opcao.precoUnicoCentavos)} de execução, uma vez</Etiqueta>
        ) : null}
        {selecionada ? null : (
          <a
            href={`${ROTA_INFRA_CENTRAL}?${CAMPO_SIMULACAO.opcao}=${encodeURIComponent(opcao.codigo)}&${CAMPO_SIMULACAO.unidades}=1#${ANCORA_EXPANSAO}`}
            className="inline-flex items-center gap-1 rounded text-[0.8125rem] font-medium text-coral-text underline decoration-coral/35 decoration-1 underline-offset-[3px] transition-colors duration-150 ease-out hover:decoration-coral focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15"
          >
            Simular esta
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        )}
      </div>
      {opcao.observacaoTecnica ? (
        <p className="mt-2 max-w-[62ch] text-xs leading-relaxed text-muted">
          {opcao.observacaoTecnica}
        </p>
      ) : null}
    </li>
  );
}

function Resultado({
  dados,
  pedido,
}: {
  dados: ExpansaoDaEmpresa;
  pedido: ExpansaoDaInfraestruturaProps['pedido'];
}) {
  const simulacao = dados.simulacao;
  if (!simulacao) return null;

  const cabecalho = (
    <h3 className="text-[0.9375rem] font-semibold text-ink">
      {simulacao.opcao.nome}: {entregaDaOpcao(simulacao.opcao, simulacao.unidades)}
    </h3>
  );

  // O formulário de pedido fica dentro do resultado, nos três caminhos: pedir
  // uma expansão sem ter visto o que ela custa (ou que ela não custa) é
  // exatamente o que a seção 5.6 chama de "confirmação de preço".
  const formulario = pedido ? (
    <PedirExpansao
      codigo={simulacao.opcao.codigo}
      unidades={simulacao.unidades}
      ambientes={pedido.ambientes}
      temValor={simulacao.tipo === 'CALCULADA'}
      tokenCsrf={pedido.tokenCsrf}
      acao={pedido.acao}
    />
  ) : null;

  if (simulacao.tipo === 'SEM_COBRANCA_DA_FLEX') {
    return (
      <div className="mt-4 rounded-md border border-line bg-surface-sunken p-4">
        {cabecalho}
        <p className="mt-1 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
          Nesta configuração, a infraestrutura é contratada pela sua empresa direto com o provedor,
          então não há valor da Flex a simular. A Flex dimensiona a mudança, diz o que precisa ser
          alterado e acompanha a execução; a contratação é aprovada por você na conta do provedor,
          onde o preço é o dele.
        </p>
        {simulacao.opcao.observacaoTecnica ? (
          <p className="mt-2 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
            {simulacao.opcao.observacaoTecnica}
          </p>
        ) : null}
        {formulario}
      </div>
    );
  }

  if (simulacao.tipo === 'SOB_CONSULTA') {
    return (
      <div className="mt-4 rounded-md border border-line bg-surface-sunken p-4">
        {cabecalho}
        <p className="mt-1 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
          O preço desta opção ainda não está publicado, então não há número a mostrar aqui — e um
          valor inventado seria pior que nenhum. Ao pedir a expansão, a equipe comercial da Flex
          responde com o preço e a eventual cobrança proporcional, e nada é cobrado antes do seu
          aceite.
        </p>
        {simulacao.opcao.observacaoTecnica ? (
          <p className="mt-2 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
            {simulacao.opcao.observacaoTecnica}
          </p>
        ) : null}
        {formulario}
      </div>
    );
  }

  const linhas: Array<{ rotulo: string; valor: string; detalhe?: string }> = [
    {
      rotulo: 'Acréscimo na mensalidade',
      valor: `${formatarReais(simulacao.acrescimoMensalCentavos)} por mês`,
      detalhe:
        simulacao.unidades > 1
          ? `${simulacao.unidades} unidades de ${entregaDaOpcao(simulacao.opcao)}`
          : undefined,
    },
  ];

  if (simulacao.mensalidadeAtualCentavos !== null && simulacao.mensalidadeNovaCentavos !== null) {
    linhas.push({
      rotulo: 'Mensalidade depois da mudança',
      valor: `${formatarReais(simulacao.mensalidadeNovaCentavos)} por mês`,
      detalhe: `Hoje a sua mensalidade é ${formatarReais(simulacao.mensalidadeAtualCentavos)}`,
    });
  }

  if (simulacao.proporcional !== null) {
    linhas.push({
      rotulo: `Proporcional de ${dados.competenciaProporcional}`,
      valor: formatarReais(simulacao.proporcional.centavos),
      detalhe: `${simulacao.proporcional.diasCobrados} de ${simulacao.proporcional.diasDoMes} dias, a partir de ${dados.efetivacaoBR}`,
    });
  } else if (simulacao.motivoSemProporcional === 'SEM_CICLO') {
    linhas.push({
      rotulo: 'Proporcional do mês',
      valor: 'A confirmar',
      detalhe:
        'A sua assinatura não está em cobrança agora, então não há mês em curso a ratear. O valor entra na primeira fatura depois da mudança.',
    });
  } else if (simulacao.motivoSemProporcional === 'CICLO_NAO_MENSAL') {
    linhas.push({
      rotulo: 'Proporcional do ciclo',
      valor: 'A confirmar',
      detalhe:
        'A sua cobrança não é mensal, então o rateio depende de quanto falta do ciclo em curso. A Flex confirma o valor exato na resposta ao pedido.',
    });
  }

  if (simulacao.custoUnicoCentavos !== null && simulacao.custoUnicoCentavos > 0) {
    linhas.push({
      rotulo: 'Execução, uma única vez',
      valor: formatarReais(simulacao.custoUnicoCentavos),
      detalhe: 'Cobrado junto da primeira fatura depois da execução',
    });
  }

  linhas.push({
    rotulo: 'Primeira fatura com o valor cheio',
    valor: dados.primeiraFaturaCheia ?? '—',
  });

  return (
    <div className="mt-4 rounded-md border border-line bg-surface-sunken p-4">
      {cabecalho}
      <p className="mt-1 max-w-[62ch] text-[0.8125rem] leading-relaxed text-muted">
        Estimativa calculada pelos preços de tabela de hoje. Não é pedido e não é cobrança: a Flex
        confirma o valor na resposta, e nada entra na sua fatura antes do seu aceite.
      </p>

      <dl className="mt-4 divide-y divide-line border-t border-line">
        {linhas.map((linha) => (
          <div
            key={linha.rotulo}
            className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 py-2.5"
          >
            <dt className="text-[0.8125rem] text-muted">{linha.rotulo}</dt>
            <dd className="order-last w-full text-xs leading-relaxed text-muted empty:hidden sm:order-none sm:w-auto sm:max-w-[34ch] sm:text-right">
              {linha.detalhe ?? ''}
            </dd>
            <dd className="text-[0.9375rem] font-semibold tabular-nums text-ink">{linha.valor}</dd>
          </div>
        ))}
      </dl>

      {simulacao.opcao.riscoIndisponibilidade ? (
        <Aviso tom="alerta" titulo="Esta mudança pede parada programada" className="mt-4">
          A execução derruba o ambiente por alguns minutos, então ela só acontece em janela de
          manutenção combinada com você e com política de backup confirmada antes. Nada é executado
          sem a sua aprovação.
        </Aviso>
      ) : null}

      {simulacao.opcao.observacaoTecnica ? (
        <p className="mt-3 max-w-[62ch] text-xs leading-relaxed text-muted">
          {simulacao.opcao.observacaoTecnica}
        </p>
      ) : null}
      {formulario}
    </div>
  );
}
