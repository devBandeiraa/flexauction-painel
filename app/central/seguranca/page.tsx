import type { Metadata } from 'next';
import { MolduraCentral } from '@/components/central/MolduraCentral';
import { SegundoFatorDaConta } from '@/components/central/SegundoFatorDaConta';
import { navegacaoDaCentral } from '@/components/central/navegacao';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { identidadeDaCentral } from '@/lib/central/identidade';
import { minhaSeguranca } from '@/lib/central/seguranca';
import { ROTA_SEGURANCA_CENTRAL } from '@/lib/central/seguranca-tipos';
import { banco } from '@/lib/db/driver';
import {
  confirmarSegundoFatorDaConta,
  desativarSegundoFatorDaConta,
  iniciarSegundoFatorDaConta,
  sairDaCentral,
} from '../acoes';

export const metadata: Metadata = {
  title: 'Segundo fator de autenticação',
  // Área autenticada, fora do índice dos buscadores, como as outras da Central.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Segurança da conta: o segundo fator (seção 8; tarefa 4.14).
 *
 * A página não monta consulta nenhuma e não tem desvio de permissão próprio:
 * `minhaSeguranca` confere o escopo e o papel (D-250, D-252). Papel que não
 * administra o fator **não** é desviado para outra rota — a tela explica qual
 * perfil administra, porque quem chegou aqui por um link antigo merece a
 * resposta, não um 404.
 */
export default function SegurancaPage() {
  const { sessao, ctx } = exigirSessaoDaPagina('CENTRAL', ROTA_SEGURANCA_CENTRAL);
  const db = banco();

  const identidade = identidadeDaCentral(db, ctx);

  return (
    <MolduraCentral
      empresa={identidade.empresa}
      usuario={{ nome: identidade.usuario.nome, papel: identidade.usuario.papel }}
      navegacao={navegacaoDaCentral(ctx, ROTA_SEGURANCA_CENTRAL)}
      acaoSair={sairDaCentral}
      tokenCsrf={tokenCsrfDaPagina('CENTRAL', sessao.id)}
    >
      <SegundoFatorDaConta
        dados={minhaSeguranca(db, ctx)}
        tokenCsrf={tokenCsrfDaPagina('CENTRAL', sessao.id)}
        acaoIniciar={iniciarSegundoFatorDaConta}
        acaoConfirmar={confirmarSegundoFatorDaConta}
        acaoDesativar={desativarSegundoFatorDaConta}
      />
    </MolduraCentral>
  );
}
