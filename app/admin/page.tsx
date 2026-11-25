import type { Metadata } from 'next';
import { CartaoSessao } from '@/components/autenticacao/CartaoSessao';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { sairDoPainel } from './acoes';

export const metadata: Metadata = { title: 'Painel Administrativo' };
export const dynamic = 'force-dynamic';

export default function AdminPage() {
  const { sessao, ctx } = exigirSessaoDaPagina('PAINEL', '/admin');
  const db = banco();

  const usuario = db.one<{ nome: string; email: string }>(
    'SELECT nome, email FROM users WHERE id = ?',
    [ctx.userId],
  );
  const papel = db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [ctx.papel]);

  return (
    <CartaoSessao
      area="Painel Administrativo"
      nome={usuario?.nome ?? '—'}
      email={usuario?.email ?? '—'}
      papel={papel?.nome ?? ctx.papel}
      // Usuário da Flex não pertence a tenant: o campo não existe, em vez de
      // existir vazio.
      organizacao={null}
      abertaEm={sessao.criado_em}
      expiraEm={sessao.expira_em}
      acaoSair={sairDoPainel}
      tokenCsrf={tokenCsrfDaPagina('PAINEL', sessao.id)}
      pendente="O Painel — CRM, fichas de cliente, propostas, contratos, financeiro, infraestrutura, suporte e relatórios — é construído nas fases 3 a 7. Nada aqui mostra dado de exemplo."
    />
  );
}
