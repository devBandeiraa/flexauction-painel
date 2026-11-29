import type { Metadata } from 'next';
import { MolduraCentral } from '@/components/central/MolduraCentral';
import { ContratacaoDaConta } from '@/components/central/ContratacaoDaConta';
import { navegacaoDaCentral } from '@/components/central/navegacao';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { identidadeDaCentral } from '@/lib/central/identidade';
import {
  minhaContratacao,
  podeVerPagamentos,
  ROTA_PAGAMENTOS_CENTRAL,
} from '@/lib/central/pagamentos';
import { banco } from '@/lib/db/driver';
import { sairDaCentral } from '../acoes';

export const metadata: Metadata = {
  title: 'Pagamentos e faturas',
  // Valores e condições contratuais: área autenticada, fora do índice.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Pagamentos, cartão e faturas (seção 5.5; tarefa 5.3 entrega a contratação).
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

  return (
    <MolduraCentral {...moldura}>
      <ContratacaoDaConta dados={minhaContratacao(db, ctx)} />
    </MolduraCentral>
  );
}
