import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import {
  CabecalhoProposta,
  CondicoesEmLeitura,
  ItensEmLeitura,
  PendenciasDaProposta,
  SomenteLeitura,
  TotaisDaProposta,
  VersoesAnteriores,
} from '@/components/painel/FichaProposta';
import { ConstrutorProposta } from '@/components/painel/ConstrutorProposta';
import { CicloProposta } from '@/components/painel/CicloProposta';
import { ConversaoEmContrato } from '@/components/painel/CicloContrato';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { pode } from '@/lib/auth/rbac';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { visaoDaProposta } from '@/lib/propostas/visao-proposta';
import { contratoDaProposta } from '@/lib/contratos/conversao';
import { responsaveisPossiveis } from '@/lib/crm/interessados';
import { sairDoPainel } from '../../acoes';
import {
  abrirVersaoNovaDaProposta,
  enviarPropostaAEmpresa,
  gravarCondicoesDaProposta,
  gravarIdentidadeDaProposta,
  gravarItemDaProposta,
  registrarRespostaDaProposta,
  removerItemDaProposta,
  converterPropostaAceitaEmContrato,
} from '../acoes';

export const metadata: Metadata = {
  title: 'Proposta · Painel',
  // Valores, escopo e nota interna: não entra em índice de busca.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * O construtor de proposta (tarefa 3.11b, seção 6.4).
 *
 * Duas colunas a partir de 1280 px, como no canvas (montagem com piso de
 * 600 px e coluna lateral de 340): a montagem à esquerda — identidade, as
 * sete condições e os itens —, e à direita o que a montagem produz: os dois
 * totais e o que ainda falta para apresentar.
 *
 * **No celular o resumo vem antes da montagem.** Quem abre a tela vindo da
 * ficha já sabe de que proposta se trata; o que falta saber é quanto ela está
 * valendo e o que ainda impede apresentá-la. Mesma inversão da ficha do
 * cliente, e pelo mesmo motivo.
 *
 * A tela abre em leitura para quem tem `proposta.ler` sem `proposta.editar` ou
 * sem `preco.ler`, e diz qual das duas falta — toda linha desta superfície
 * carrega valor, e `preco.ler` é exigida em cada função de `montagem.ts`
 * (D-209). Quem não tem nem `proposta.ler` não chega ao conteúdo.
 */
export default function PropostaPage({ params }: { params: { id: string } }) {
  const caminho = `/admin/propostas/${params.id}`;
  const { sessao, ctx } = exigirSessaoDaPagina('PAINEL', caminho);
  const db = banco();

  const usuario = db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [ctx.userId]);
  const papel = db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [ctx.papel]);
  const tokenCsrf = tokenCsrfDaPagina('PAINEL', sessao.id);
  const moldura = {
    usuario: { nome: usuario?.nome ?? '—', papel: papel?.nome ?? ctx.papel },
    navegacao: navegacaoDoPainel(ctx, caminho),
    acaoSair: sairDoPainel,
    tokenCsrf,
  };

  // Duas conferências e duas frases: quem não vê proposta e quem vê proposta
  // sem ver preço precisam pedir permissões diferentes. Mensagem genérica
  // manda a pessoa pedir a errada — defeito já corrigido em `borda-painel.ts`
  // e em `fluxo-cpf.ts`.
  if (!pode(ctx, 'proposta.ler')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não tem acesso a propostas">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de ver propostas. Para pedir
          acesso, fale com um administrador master.
        </Aviso>
      </MolduraPainel>
    );
  }
  if (!pode(ctx, 'preco.ler')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Esta tela mostra preços">
          O seu perfil ({moldura.usuario.papel}) vê propostas, mas não vê preços — e toda linha
          desta tela carrega valor. Para abri-la, peça a um administrador master a permissão de ver
          preços.
        </Aviso>
      </MolduraPainel>
    );
  }

  const visao = visaoDaProposta(db, ctx, params.id);
  // 404 e não mensagem própria: id inexistente, proposta excluída e id
  // inventado recebem a mesma resposta, que é o que impede descobrir quais
  // ids existem (D-104).
  if (!visao) notFound();

  const podeEditar = pode(ctx, 'proposta.editar');
  // O painel do contrato depende de `contrato.ler`; converter depende também de
  // `contrato.editar`. A leitura do contrato que já existe passa por
  // `contratoDaProposta`, que é a mesma pergunta que a conversão faz dentro da
  // transação — duas consultas com a mesma pergunta divergiriam.
  const podeLerContrato = pode(ctx, 'contrato.ler');
  const podeConverter = podeLerContrato && pode(ctx, 'contrato.editar');
  const contrato = podeLerContrato
    ? contratoDaProposta(db, ctx, visao.proposta.id, visao.empresa.id)
    : null;
  // A volta é para o cadastro de origem quando há um, e para a ficha da
  // empresa quando a proposta é de renovação: os dois são o lugar de onde se
  // chega aqui. Nunca para uma lista de propostas, que não existe até a 3.12.
  const voltarPara = visao.lead
    ? `/admin/interessados/${visao.lead.id}`
    : `/admin/clientes/${visao.empresa.id}`;

  return (
    <MolduraPainel {...moldura} trilha={visao.proposta.titulo}>
      <div className="flex flex-col gap-5">
        <CabecalhoProposta visao={visao} voltarPara={voltarPara} />

        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          {/* `min-w-0` nas duas colunas não é enfeite: item de grid nasce com
              `min-width: auto`, e `break-words` não reduz a largura de conteúdo
              mínimo de uma palavra longa. Sem isto, uma descrição de item de 70
              caracteres sem espaço empurra a coluna e a página inteira rola na
              horizontal. Mesma medição das duas fichas. */}
          <div className="order-2 flex min-w-0 flex-col gap-5 xl:order-1">
            {podeEditar ? null : <SomenteLeitura papel={moldura.usuario.papel} />}
            <ConstrutorProposta
              visao={visao}
              tokenCsrf={tokenCsrf}
              podeEditar={podeEditar}
              responsaveis={podeEditar ? responsaveisPossiveis(db, ctx, 'proposta.editar') : []}
              acoes={{
                identidade: gravarIdentidadeDaProposta,
                condicoes: gravarCondicoesDaProposta,
                item: gravarItemDaProposta,
                remover: removerItemDaProposta,
              }}
            />
            {/* A leitura das condições só aparece quando o formulário que as
                edita não está na tela: dois lugares com os mesmos números
                viraria a dúvida de qual dos dois é o atual. */}
            {podeEditar && !visao.versao?.congelada_em ? null : (
              <>
                <CondicoesEmLeitura visao={visao} />
                <ItensEmLeitura visao={visao} />
              </>
            )}
          </div>

          {/* Pegajosa no desktop, e é o ajuste que mais muda o uso da tela:
              a coluna da montagem passa de três mil pixels, e os dois totais
              — que são justamente o que a pessoa está tentando acertar
              enquanto lança item — saíam da tela no segundo item. No celular
              ela não gruda: ali a coluna vem antes do conteúdo, e uma barra
              fixa comeria metade da primeira dobra. */}
          <div className="order-1 flex min-w-0 flex-col gap-4 xl:sticky xl:top-6 xl:order-2">
            <TotaisDaProposta visao={visao} />
            <PendenciasDaProposta visao={visao} />
            {/* O ciclo vem **depois** das pendências, e a ordem é a leitura da
                coluna: quanto a proposta vale, o que ainda falta, e só então o
                que se pode fazer. Com o painel de ações acima das pendências,
                "Enviar à empresa" ficaria inerte sem que a lista do motivo
                estivesse à vista. */}
            <CicloProposta
              visao={visao}
              tokenCsrf={tokenCsrf}
              podeEditar={podeEditar}
              acoes={{
                enviar: enviarPropostaAEmpresa,
                decidir: registrarRespostaDaProposta,
                revisar: abrirVersaoNovaDaProposta,
              }}
            />
            {/* O contrato vem depois do ciclo, e a ordem é a do trabalho: a
                resposta da empresa primeiro, o instrumento que nasce dela
                depois. Quem não pode ler contrato não vê o painel — oferecer
                um caminho que o servidor recusa é convite seguido de recusa. */}
            {podeLerContrato ? (
              <ConversaoEmContrato
                propostaId={visao.proposta.id}
                propostaAceita={visao.proposta.status === 'ACEITA'}
                contrato={contrato}
                responsaveis={podeConverter ? responsaveisPossiveis(db, ctx, 'contrato.editar') : []}
                tokenCsrf={tokenCsrf}
                podeConverter={podeConverter}
                acao={converterPropostaAceitaEmContrato}
              />
            ) : null}
            <VersoesAnteriores visao={visao} />
          </div>
        </div>
      </div>
    </MolduraPainel>
  );
}
