import { redirect } from 'next/navigation';
import { exigirSessaoDaPagina } from '@/lib/auth/servidor';
import { ROTA_EMPRESA } from '@/lib/cadastro/passos';

export const dynamic = 'force-dynamic';

/**
 * Porta do cadastro, não uma tela: leva a pessoa ao passo em que ela está.
 *
 * Enquanto só o passo da empresa tem tela, o destino é sempre ele — por isso o
 * redirecionamento é direto, sem consultar o cadastro para decidir algo que não
 * tem alternativa. Quando documentos, questionário e envio entrarem (tarefas
 * 2.11, 2.13 e 2.14), a decisão passa por `passoAtual(conclusoesDoLead(lead))`,
 * que já existe em `lib/cadastro/passos.ts`, e muda só aqui.
 *
 * A sessão é exigida antes de qualquer coisa: sem ela o middleware já teria
 * barrado, e esta chamada é a confirmação no servidor.
 */
export default function CadastroCentralPage() {
  exigirSessaoDaPagina('CENTRAL', '/central/cadastro');
  redirect(ROTA_EMPRESA);
}
