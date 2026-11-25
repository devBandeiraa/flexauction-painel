import type { Metadata } from 'next';
import { CartaoSessao } from '@/components/autenticacao/CartaoSessao';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { sairDaCentral } from './acoes';

export const metadata: Metadata = { title: 'Central do Cliente' };
export const dynamic = 'force-dynamic';

export default function CentralPage() {
  const { sessao, ctx } = exigirSessaoDaPagina('CENTRAL', '/central');
  const db = banco();

  // Toda consulta da Central filtra por `ctx.organizationId`, que vem da sessão
  // — nunca da URL (seção 2). Aqui o filtro é a própria cláusula do WHERE.
  const usuario = db.one<{ nome: string; email: string }>(
    'SELECT nome, email FROM users WHERE id = ?',
    [ctx.userId],
  );
  const organizacao = db.one<{ razao_social: string; nome_fantasia: string | null }>(
    'SELECT razao_social, nome_fantasia FROM organizations WHERE id = ?',
    [ctx.organizationId ?? ''],
  );
  const papel = db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [ctx.papel]);

  return (
    <CartaoSessao
      area="Central do Cliente"
      nome={usuario?.nome ?? '—'}
      email={usuario?.email ?? '—'}
      papel={papel?.nome ?? ctx.papel}
      organizacao={organizacao?.nome_fantasia ?? organizacao?.razao_social ?? null}
      abertaEm={sessao.criado_em}
      expiraEm={sessao.expira_em}
      acaoSair={sairDaCentral}
      tokenCsrf={tokenCsrfDaPagina('CENTRAL')}
      pendente="O painel da Central — cadastro, documentos, contratos, faturas, infraestrutura e chamados — é construído nas fases 4 a 6. Nada aqui mostra dado de exemplo."
    />
  );
}
