import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import {
  CabecalhoContrato,
  CondicoesHerdadas,
  EvidenciaDoAceite,
  HistoricoDeVersoes,
  ItensDoContrato,
  PendenciasDoContrato,
  SomenteLeituraContrato,
  VigenciaDoContrato,
} from '@/components/painel/FichaContrato';
import { CicloContrato } from '@/components/painel/CicloContrato';
import { CobrancaDoContrato } from '@/components/painel/CobrancaDoContrato';
import { FaturasDoContrato } from '@/components/painel/FaturasDoContrato';
import { CARTAO_SECOES } from '@/components/painel/estilo';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { pode } from '@/lib/auth/rbac';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { aceitantesPossiveis, visaoDoContrato } from '@/lib/contratos/visao-contrato';
import { avisoDeFormalizacaoAtual } from '@/lib/integracoes/assinatura-eletronica';
import { visaoDaCobrancaDoContrato } from '@/lib/financeiro/visao-cobranca';
import { sairDoPainel } from '../../acoes';
import {
  abrirVersaoNovaDoContrato,
  retirarVersaoApresentada,
  enviarContratoAEmpresa,
  registrarAceiteDoContrato,
  emitirFaturaDaCobranca,
  gerarCobrancaDoContrato,
  mudarEstadoDaCobranca,
  mudarEstadoDaFatura,
} from '../acoes';

export const metadata: Metadata = {
  title: 'Contrato · Painel',
  // Condições, valores e evidência de aceite: não entra em índice de busca.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * A tela do contrato (tarefa 3.14c, seções 6.4 e 5.4).
 *
 * Duas colunas no desktop: à esquerda o que o instrumento **diz** — as
 * condições herdadas da proposta aceita, os itens e os dois valores —, e à
 * direita o que se pode fazer com ele: a conferência, a formalização, a
 * vigência e a evidência do aceite.
 *
 * **Não há formulário de condição em lugar nenhum desta tela**, e é a tela
 * cumprindo "sem redigitação" (seção 6.4): o que a proposta aceita diz é o que
 * o contrato diz. Mudar condição é aditivo, com aceite novo (tarefa 4.11).
 *
 * **No celular a coluna de ações vem antes da leitura.** Quem abre esta tela
 * vindo da proposta já sabe de que contrato se trata; o que falta saber é em
 * que ponto da formalização ele está e o que fazer agora. Mesma inversão da
 * tela da proposta e das duas fichas, e pelo mesmo motivo.
 *
 * A tela abre em leitura para quem tem as três leituras sem `contrato.editar`,
 * e **cobra as três, uma a uma, com três frases** — `contrato.ler`,
 * `preco.ler` e `proposta.ler`. As duas últimas não são zelo: esta superfície
 * publica os itens e os dois totais da proposta de origem, porque o contrato
 * não guarda preço (D-209 e D-224). Com a conferência faltando, o perfil sem
 * `proposta.ler` recebia 500 em vez da frase (bloqueante 1 da revisão).
 */
export default function ContratoPage({ params }: { params: { id: string } }) {
  const caminho = `/admin/contratos/${params.id}`;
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

  // Três conferências e três frases: quem não vê contrato, quem vê contrato sem
  // ver preço e quem vê contrato sem ver proposta precisam pedir permissões
  // diferentes. Mensagem genérica manda a pessoa pedir a errada — defeito já
  // corrigido em `borda-painel.ts`, em `fluxo-cpf.ts` e na tela da proposta.
  if (!pode(ctx, 'contrato.ler')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não tem acesso a contratos">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de ver contratos. Para pedir
          acesso, fale com um administrador master.
        </Aviso>
      </MolduraPainel>
    );
  }
  if (!pode(ctx, 'preco.ler')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Esta tela mostra valores">
          O seu perfil ({moldura.usuario.papel}) vê contratos, mas não vê preços — e o instrumento
          publica os valores da proposta aceita. Para abri-lo, peça a um administrador master a
          permissão de ver preços.
        </Aviso>
      </MolduraPainel>
    );
  }

  if (!pode(ctx, 'proposta.ler')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Esta tela lê a proposta de origem">
          O seu perfil ({moldura.usuario.papel}) vê contratos, mas não vê propostas — e as
          condições e os valores deste contrato são lidos da proposta aceita que o originou. Para
          abri-lo, peça a um administrador master a permissão de ver propostas.
        </Aviso>
      </MolduraPainel>
    );
  }

  const visao = visaoDoContrato(db, ctx, params.id);
  // 404 e não mensagem própria: id inexistente, contrato excluído e id
  // inventado recebem a mesma resposta, que é o que impede descobrir quais ids
  // existem (D-104).
  if (!visao) notFound();

  // As três leituras que a formalização cobra já foram conferidas acima — o
  // documento imprime os itens e os totais da proposta de origem. Aqui falta
  // só a permissão do ato.
  const podeEditar = pode(ctx, 'contrato.editar');

  // A cobrança e as faturas vêm de uma leitura só, e ela só acontece quando o
  // perfil vê financeiro **e** preço: a leitura exige as duas chaves, e chamá-la
  // sem elas derrubava a página inteira em 500 (achado da revisão da 5.3).
  const veCobranca =
    visao.contrato.status === 'ATIVO' && pode(ctx, 'financeiro.ler') && pode(ctx, 'preco.ler');
  const cobranca = veCobranca
    ? visaoDaCobrancaDoContrato(db, ctx, visao.contrato.id, visao.contrato.organization_id)
    : null;

  // A volta é para a proposta de origem quando há uma, e para a ficha da
  // empresa quando não há: os dois são o lugar de onde se chega aqui. Nunca
  // para uma lista de contratos, que não existe até a fase 4.
  const voltarPara = visao.proposta
    ? `/admin/propostas/${visao.proposta.id}`
    : `/admin/clientes/${visao.empresa.id}`;

  return (
    <MolduraPainel {...moldura} trilha={visao.contrato.titulo}>
      <div className="flex flex-col gap-5">
        <CabecalhoContrato visao={visao} voltarPara={voltarPara} />

        {/* Duas colunas só a partir de 1280 px, como no canvas (leitura com
            600 px de piso e coluna lateral de 340): em 1024 a leitura ficava
            estreita demais para os pares rótulo–valor. */}
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          {/* `min-w-0` nas duas colunas não é enfeite: item de grid nasce com
              `min-width: auto`, e `break-words` não reduz a largura de conteúdo
              mínimo de uma palavra longa. Sem isto, uma descrição de item longa
              e sem espaço empurra a coluna e a página inteira rola na
              horizontal. Mesma medição das fichas e da tela da proposta. */}
          <div className="order-2 flex min-w-0 flex-col gap-5 xl:order-1">
            {podeEditar ? null : <SomenteLeituraContrato papel={moldura.usuario.papel} />}
            {/* As três leituras num cartão só, cada uma uma seção com a barra
                — o cartão principal do canvas. */}
            <div className={CARTAO_SECOES}>
              <CondicoesHerdadas visao={visao} />
              <ItensDoContrato visao={visao} />
              <HistoricoDeVersoes visao={visao} />
            </div>
          </div>

          {/* Pegajosa no desktop, pelo mesmo motivo da coluna da proposta: a
              leitura à esquerda passa de uma tela de altura, e o estado da
              formalização é o que a pessoa consulta enquanto lê as condições.
              No celular ela não gruda: ali a coluna vem antes do conteúdo, e
              uma barra fixa comeria metade da primeira dobra. */}
          <div className="order-1 flex min-w-0 flex-col gap-4 xl:sticky xl:top-6 xl:order-2">
            <PendenciasDoContrato visao={visao} />
            {/* A formalização vem **depois** da conferência, e a ordem é a
                leitura da coluna: o que falta, e só então o que se pode fazer.
                Com o painel de ações acima, "Apresentar" ficaria inerte sem que
                a lista do motivo estivesse à vista. */}
            <CicloContrato
              visao={visao}
              tokenCsrf={tokenCsrf}
              podeEditar={podeEditar}
              aceitantes={
                podeEditar ? aceitantesPossiveis(db, ctx, visao.contrato.organization_id) : []
              }
              avisoFormalizacao={avisoDeFormalizacaoAtual()}
              acoes={{
                enviar: enviarContratoAEmpresa,
                aceitar: registrarAceiteDoContrato,
                abrirVersao: abrirVersaoNovaDoContrato,
                retirarVersao: retirarVersaoApresentada,
              }}
            />
            <VigenciaDoContrato visao={visao} />
            {/* A cobrança vem **depois** da vigência, e só em contrato ativo:
                antes disso o cartão só poderia dizer "formalize primeiro", que
                é o que a própria coluna de formalização já está dizendo acima.
                Quem não tem `financeiro.ler` não vê o cartão — a leitura exige
                a chave, e um cartão que diz "peça permissão" ao lado de uma
                tela que a pessoa já está lendo é ruído. `preco.ler` entra na
                condição porque a leitura também a exige: sem ela, o cartão
                derrubava a página inteira em 500 (achado da revisão da 5.3). */}
            {cobranca ? (
              <CobrancaDoContrato
                visao={cobranca}
                tokenCsrf={tokenCsrf}
                podeEditar={pode(ctx, 'financeiro.editar')}
                acoes={{ criar: gerarCobrancaDoContrato, mudarEstado: mudarEstadoDaCobranca }}
              />
            ) : null}
            {/* O bloco de faturas vem **depois** do de cobrança, e só com as
                mesmas permissões: a fatura é consequência da cobrança, e lê-la
                antes de saber se há cobrança inverte a ordem das perguntas. */}
            {cobranca ? (
              <FaturasDoContrato
                contratoId={visao.contrato.id}
                assinaturaId={cobranca.assinatura?.id ?? null}
                faturas={cobranca.faturas}
                competenciaAFaturar={cobranca.competenciaAFaturar}
                impedimentoDaEmissao={cobranca.impedimentoDaEmissao}
                tokenCsrf={tokenCsrf}
                podeEditar={pode(ctx, 'financeiro.editar')}
                acoes={{ emitir: emitirFaturaDaCobranca, mudarEstado: mudarEstadoDaFatura }}
              />
            ) : null}
            <EvidenciaDoAceite visao={visao} />
          </div>
        </div>
      </div>
    </MolduraPainel>
  );
}
