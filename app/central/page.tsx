import type { Metadata } from 'next';
import { CartaoSessao } from '@/components/autenticacao/CartaoSessao';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { repositorio } from '@/lib/db/repositorio';
import { orgIdObrigatorio } from '@/lib/tenant/contexto';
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
  // Pelo repositório, e não por `db.one` direto: é ele que recusa consulta a
  // tabela multiempresa sem filtro de organização. A consulta direta daria o
  // mesmo valor hoje e sairia do alcance da guarda — e da próxima edição.
  const organizacao = repositorio(db, ctx).um<{
    razao_social: string;
    nome_fantasia: string | null;
  }>('organizations', orgIdObrigatorio(ctx));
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
      tokenCsrf={tokenCsrfDaPagina('CENTRAL', sessao.id)}
      pendente="O painel da Central — cadastro, documentos, contratos, faturas, infraestrutura e chamados — é construído nas fases 4 a 6. Nada aqui mostra dado de exemplo."
    />
  );
}
