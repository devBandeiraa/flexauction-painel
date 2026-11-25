import { redirect } from 'next/navigation';
import { banco } from '@/lib/db/driver';
import { exigirSessaoDaPagina } from '@/lib/auth/servidor';
import { cadastroAberto } from '@/lib/cadastro/dados-empresa';
import { visaoDosDocumentos } from '@/lib/cadastro/visao-documentos';
import { conclusoesDoLead, passoAtual, PASSOS, ROTA_EMPRESA } from '@/lib/cadastro/passos';

export const dynamic = 'force-dynamic';

/**
 * Porta do cadastro, não uma tela: leva a pessoa ao passo em que ela está.
 *
 * O passo sai de `passoAtual`, que é o primeiro passo não concluído **com
 * tela** — então a porta nunca deposita ninguém num endereço que ainda não
 * existe. Quando o questionário e a revisão entrarem (tarefas 2.20 e 2.14b),
 * eles passam a ser destino sem mudar nada aqui.
 *
 * A conclusão dos documentos vem da visão deles, porque é consulta ao banco e
 * `passos.ts` é propositalmente sem banco.
 *
 * A sessão é exigida antes de qualquer coisa: sem ela o middleware já teria
 * barrado, e esta chamada é a confirmação no servidor.
 */
export default function CadastroCentralPage() {
  const { ctx } = exigirSessaoDaPagina('CENTRAL', '/central/cadastro');
  const db = banco();

  const lead = cadastroAberto(db, ctx);
  const conclusoes = conclusoesDoLead(
    lead,
    lead ? { documentos: visaoDosDocumentos(db, ctx).obrigatoriosFaltando === 0 } : {},
  );

  const atual = passoAtual(conclusoes);
  redirect(PASSOS.find((passo) => passo.chave === atual)?.rota ?? ROTA_EMPRESA);
}
