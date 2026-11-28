import type { Metadata } from 'next';
import { MolduraCentral } from '@/components/central/MolduraCentral';
import { AcessoAoProduto } from '@/components/central/AcessoAoProduto';
import { navegacaoDaCentral } from '@/components/central/navegacao';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { identidadeDaCentral } from '@/lib/central/identidade';
import { meuAcessoAoProduto, ROTA_ACESSO_CENTRAL } from '@/lib/produto/acesso-produto';
import { banco } from '@/lib/db/driver';
import { sairDaCentral } from '../acoes';

export const metadata: Metadata = {
  title: 'Acesso ao sistema de leilões',
  // Área autenticada, fora do índice dos buscadores, como as outras da Central.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Acesso ao sistema de leilões (seção 5.7; tarefa 4.13).
 *
 * A página não monta consulta nenhuma e não tem desvio de permissão próprio:
 * `meuAcessoAoProduto` confere o escopo, avalia as três condições e só lê
 * endereço quando as três valem (D-250, D-252). Faltar `acesso_produto.usar`
 * não é erro a desviar aqui — é uma das três condições, e a tela a explica como
 * explica as outras duas.
 */
export default function AcessoPage() {
  const { sessao, ctx } = exigirSessaoDaPagina('CENTRAL', ROTA_ACESSO_CENTRAL);
  const db = banco();

  const identidade = identidadeDaCentral(db, ctx);

  return (
    <MolduraCentral
      empresa={identidade.empresa}
      usuario={{ nome: identidade.usuario.nome, papel: identidade.usuario.papel }}
      navegacao={navegacaoDaCentral(ctx, ROTA_ACESSO_CENTRAL, {
        temSegundoFator: identidade.temSegundoFator,
      })}
      acaoSair={sairDaCentral}
      tokenCsrf={tokenCsrfDaPagina('CENTRAL', sessao.id)}
    >
      <AcessoAoProduto dados={meuAcessoAoProduto(db, ctx)} />
    </MolduraCentral>
  );
}
