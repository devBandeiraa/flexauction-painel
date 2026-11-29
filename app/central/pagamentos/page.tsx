import type { Metadata } from 'next';
import { MolduraCentral } from '@/components/central/MolduraCentral';
import { CartoesDaConta } from '@/components/central/CartoesDaConta';
import { ContratacaoDaConta } from '@/components/central/ContratacaoDaConta';
import { FaturasDaConta } from '@/components/central/FaturasDaConta';
import { navegacaoDaCentral } from '@/components/central/navegacao';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { identidadeDaCentral } from '@/lib/central/identidade';
import {
  minhaContratacao,
  podeVerPagamentos,
  ROTA_PAGAMENTOS_CENTRAL,
} from '@/lib/central/pagamentos';
import { minhasFaturas } from '@/lib/central/faturas';
import { minhasCobrancas } from '@/lib/central/cobrancas';
import { meusCartoes } from '@/lib/financeiro/cartoes';
import { banco } from '@/lib/db/driver';
import { sairDaCentral } from '../acoes';
import {
  cadastrarCartaoDaEmpresa,
  pagarFaturaDaEmpresa,
  removerCartaoDaEmpresa,
  tornarCartaoPrincipal,
} from './acoes';

export const metadata: Metadata = {
  title: 'Pagamentos e faturas',
  // Valores e condições contratuais: área autenticada, fora do índice.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Pagamentos, cartão e faturas (seção 5.5; a 5.3 entrega a contratação e a 5.4,
 * as faturas emitidas).
 *
 * A conferência de permissão tem desvio próprio **antes** da leitura porque
 * `minhaContratacao` lança sem `financeiro.ler`, e lançar aqui viraria 500 para
 * um perfil legítimo — o técnico da empresa vê o cadastro e não vê valores. A
 * frase nomeia a permissão que falta e quem a concede, como nas irmãs.
 */
export default function PagamentosPage() {
  const { sessao, ctx } = exigirSessaoDaPagina('CENTRAL', ROTA_PAGAMENTOS_CENTRAL);
  const db = banco();

  const identidade = identidadeDaCentral(db, ctx);
  const moldura = {
    empresa: identidade.empresa,
    usuario: { nome: identidade.usuario.nome, papel: identidade.usuario.papel },
    navegacao: navegacaoDaCentral(ctx, ROTA_PAGAMENTOS_CENTRAL, {
      temSegundoFator: identidade.temSegundoFator,
    }),
    acaoSair: sairDaCentral,
    tokenCsrf: tokenCsrfDaPagina('CENTRAL', sessao.id),
  };

  if (!podeVerPagamentos(ctx)) {
    return (
      <MolduraCentral {...moldura}>
        <Aviso tom="informacao" titulo="Esta página mostra valores">
          O seu perfil ({identidade.usuario.papel}) não inclui acesso ao financeiro da empresa.
          Quem administra a conta na Central pode ajustar isso.
        </Aviso>
      </MolduraCentral>
    );
  }

  const contratacao = minhaContratacao(db, ctx);
  const meios = meusCartoes(db, ctx);

  return (
    <MolduraCentral {...moldura}>
      <div className="space-y-6">
        <ContratacaoDaConta dados={contratacao} />
        <CartoesDaConta
          dados={meios}
          tokenCsrf={moldura.tokenCsrf}
          acaoCadastrar={cadastrarCartaoDaEmpresa}
          acaoPrincipal={tornarCartaoPrincipal}
          acaoRemover={removerCartaoDaEmpresa}
        />
        <FaturasDaConta
          faturas={minhasFaturas(db, ctx)}
          temContratacao={contratacao.contratacoes.length > 0}
          cobrancas={minhasCobrancas(db, ctx)}
          gatewayAtivo={meios.gatewayAtivo}
          cartaoQueCobra={meios.cartoes[0]?.mascara ?? null}
          tokenCsrf={moldura.tokenCsrf}
          acaoPagar={pagarFaturaDaEmpresa}
        />
      </div>
    </MolduraCentral>
  );
}
