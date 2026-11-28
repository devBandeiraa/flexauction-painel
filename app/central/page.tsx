import type { Metadata } from 'next';
import { MolduraCentral } from '@/components/central/MolduraCentral';
import { ResumoDaConta } from '@/components/central/ResumoDaConta';
import { navegacaoDaCentral } from '@/components/central/navegacao';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { identidadeDaCentral } from '@/lib/central/identidade';
import { resumoDaCentral } from '@/lib/central/resumo';
import { banco } from '@/lib/db/driver';
import { sairDaCentral } from './acoes';

export const metadata: Metadata = {
  title: 'Central do Cliente',
  // Área autenticada: fora do índice dos buscadores, como as telas do cadastro.
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

/**
 * Raiz da Central do Cliente: o resumo da conta da seção 5.1.
 *
 * A página não monta consulta nenhuma. Ela pede duas leituras, cada uma com
 * guarda própria e recorte de empresa por dentro (D-250, D-252):
 * `identidadeDaCentral` para o cabeçalho e `resumoDaCentral` para o conteúdo.
 * O desenho — e a decisão de não fingir dado para o que ainda não existe — está
 * em `ResumoDaConta`.
 */
export default function CentralPage() {
  const { sessao, ctx } = exigirSessaoDaPagina('CENTRAL', '/central');
  const db = banco();

  const { empresa, usuario, temSegundoFator } = identidadeDaCentral(db, ctx);
  const resumo = resumoDaCentral(db, ctx);

  return (
    <MolduraCentral
      empresa={empresa}
      usuario={{ nome: usuario.nome, papel: usuario.papel }}
      navegacao={navegacaoDaCentral(ctx, '/central', {
        temSegundoFator,
      })}
      acaoSair={sairDaCentral}
      tokenCsrf={tokenCsrfDaPagina('CENTRAL', sessao.id)}
    >
      <ResumoDaConta resumo={resumo} />
    </MolduraCentral>
  );
}
