import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import {
  CabecalhoFichaCliente,
  PainelAtividades,
  PainelCadastro,
  PainelCadastroDeOrigem,
  PainelContatos,
  PainelDocumentos,
  PainelEndereco,
  PainelEstado,
  PainelHistoricoEstado,
  PainelObservacaoInterna,
  PainelRepresentante,
  PainelSecoesFuturas,
  PainelUsuarios,
} from '@/components/painel/FichaCliente';
import { ControleEstadoCliente } from '@/components/painel/ControleEstadoCliente';
import { CARTAO_SECOES } from '@/components/painel/estilo';
import { Aviso } from '@/components/ui/Aviso';
import { cn } from '@/lib/utils';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { pode } from '@/lib/auth/rbac';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { fichaDoCliente } from '@/lib/clientes/ficha-cliente';
import { filtroDaCarteira, urlDaCarteira } from '@/lib/clientes/carteira';
import { SolicitacoesCadastrais } from '@/components/painel/SolicitacoesCadastrais';
import { AcessoAoProdutoDoCliente } from '@/components/painel/AcessoAoProdutoDoCliente';
import { solicitacoesDaEmpresa } from '@/lib/cadastro/solicitacoes-cadastrais';
import { fichaDeAcesso } from '@/lib/produto/acesso-produto';
import { sairDoPainel } from '../../acoes';
import {
  decidirPedidoCadastral,
  mudarEstadoDoCliente,
  revelarCpfDoCliente,
  salvarAcessoDoCliente,
} from '../acoes';

export const metadata: Metadata = {
  title: 'Cliente · Painel',
  // Ficha com dado pessoal e cadastral: não entra em índice de busca.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CARTEIRA = '/admin/clientes';

/**
 * Ficha completa do cliente (tarefa 3.9b, seção 6.3).
 *
 * Duas colunas no desktop: leitura à esquerda, o estado da conta e o histórico
 * dele à direita. No celular o estado vem **antes** da leitura, porque quem abre
 * a ficha vindo da carteira já viu a empresa na linha — o que falta saber é em
 * que pé a conta está.
 *
 * O recorte da carteira viaja na URL da ficha e volta no link "Clientes": abrir
 * uma empresa e perder o recorte aplicado é perder trabalho.
 *
 * **O CPF do representante não entra no payload desta página em nenhum caso**
 * (D-169). O que ela desenha é a máscara; o número inteiro existe só na resposta
 * da Server Action `revelarCpfDoCliente`, que grava a trilha antes de devolvê-lo.
 */
export default function FichaClientePage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams?: Record<string, string | string[] | undefined>;
}) {
  const caminho = `${CARTEIRA}/${params.id}`;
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

  if (!pode(ctx, 'cliente.ler')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não tem acesso à carteira de clientes">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de ver clientes. Para pedir
          acesso, fale com um administrador master.
        </Aviso>
      </MolduraPainel>
    );
  }

  const ficha = fichaDoCliente(db, ctx, params.id);
  // 404 e não mensagem própria: id inexistente, excluído ou inventado recebem a
  // mesma resposta, que é o que impede descobrir quais ids existem.
  if (!ficha) notFound();

  const voltarPara = urlDaCarteira(filtroDaCarteira(searchParams ?? {}), CARTEIRA);

  return (
    <MolduraPainel {...moldura} trilha={ficha.razaoSocial}>
      <div className="flex flex-col gap-5">
        <CabecalhoFichaCliente ficha={ficha} voltarPara={voltarPara} />

        {/* Empresa que ainda não foi promovida só chega aqui por URL digitada
            à mão: a carteira não a lista. A ficha abre do mesmo jeito — o dado
            é verdadeiro — e diz o que ela ainda não é, em vez de fingir
            carteira ou devolver 404 para um id que existe. */}
        {ficha.promovido ? null : (
          <Aviso tom="informacao" titulo="Esta empresa ainda não é cliente">
            Ela tem cadastro, mas não foi promovida a cliente, então não aparece na carteira. O
            acompanhamento dela é o do interessado.
          </Aviso>
        )}

        {/* `min-w-0` nas duas colunas não é enfeite: item de grid nasce com
            `min-width: auto`, e `break-words` não reduz a largura de conteúdo
            mínimo de uma palavra longa. Sem isto, um e-mail de 70 caracteres
            empurra a coluna e a página inteira rola na horizontal. Mesma
            medição da ficha do interessado.

            Duas colunas só a partir de 1280 px, como no canvas e na ficha do
            interessado (leitura com 600 px de piso, estado com 340): em 1024 a
            coluna de leitura ficava com menos de 400 px. */}
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          {/* As seções de leitura num cartão só, cada uma com a barra de
              seção do canvas. */}
          <div className={cn(CARTAO_SECOES, 'order-2 min-w-0 xl:order-1')}>
            <PainelCadastro ficha={ficha} />
            {/* Logo depois do cadastro, que é o que estes pedidos alteram. */}
            <SolicitacoesCadastrais
              organizacaoId={ficha.id}
              pedidos={solicitacoesDaEmpresa(db, ctx, ficha.id)}
              tokenCsrf={tokenCsrf}
              acao={decidirPedidoCadastral}
              pode={pode(ctx, 'cliente.editar')}
            />
            <PainelEndereco ficha={ficha} />
            <PainelRepresentante
              ficha={ficha}
              tokenCsrf={tokenCsrf}
              acaoRevelarCpf={revelarCpfDoCliente}
            />
            <PainelContatos ficha={ficha} />
            <PainelUsuarios ficha={ficha} />
            <PainelDocumentos ficha={ficha} />
            <PainelCadastroDeOrigem ficha={ficha} />
            <PainelObservacaoInterna ficha={ficha} />
          </div>

          <div className="order-1 flex min-w-0 flex-col gap-4 xl:order-2">
            <PainelEstado ficha={ficha} />
            {/* O controle vem logo depois da leitura do estado: a leitura
                pergunta em que pé a conta está, o controle responde. E vem
                antes do histórico, que é consulta e não ação. */}
            <ControleEstadoCliente
              ficha={ficha}
              tokenCsrf={tokenCsrf}
              acao={mudarEstadoDoCliente}
              pode={pode(ctx, 'cliente.editar')}
            />
            <PainelHistoricoEstado ficha={ficha} />
          </div>
        </div>

        {/* Largura inteira e fora da grade, pelo mesmo motivo das atividades:
            são cinco endereços, e URL longa numa coluna de 23rem vira tira.
            Fica antes da trilha porque é controle, e a trilha é consulta. */}
        {pode(ctx, 'infra.ler') ? (
          <AcessoAoProdutoDoCliente
            ficha={fichaDeAcesso(db, ctx, ficha.id)}
            tokenCsrf={tokenCsrf}
            acao={salvarAcessoDoCliente}
            pode={pode(ctx, 'infra.editar')}
          />
        ) : null}

        {/* Largura inteira e fora da grade: o valor de uma alteração tem até
            mil caracteres, e numa coluna de 23rem isso viraria uma tira. */}
        <div className={CARTAO_SECOES}>
          <PainelAtividades ficha={ficha} />
        </div>

        <PainelSecoesFuturas ficha={ficha} />
      </div>
    </MolduraPainel>
  );
}
