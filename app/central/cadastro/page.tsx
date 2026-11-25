import { redirect } from 'next/navigation';
import { banco } from '@/lib/db/driver';
import { exigirSessaoDaPagina } from '@/lib/auth/servidor';
import { cadastroAberto } from '@/lib/cadastro/dados-empresa';
import { visaoDosDocumentos } from '@/lib/cadastro/visao-documentos';
import { questionarioDoCadastroCompleto } from '@/lib/cadastro/visao-questionario';
import { conclusoesDoLead, passoAtual, PASSOS, ROTA_EMPRESA } from '@/lib/cadastro/passos';

export const dynamic = 'force-dynamic';

/**
 * Porta do cadastro, não uma tela: leva a pessoa ao passo em que ela está.
 *
 * O passo sai de `passoAtual`, que é o primeiro passo não concluído **com
 * tela** — então a porta nunca deposita ninguém num endereço que ainda não
 * existe. Quando a tela de revisão entrar (tarefa 2.14b), ela passa a ser
 * destino sem mudar nada aqui.
 *
 * A conclusão dos documentos e a do questionário vêm das visões deles, porque
 * são consulta ao banco e `passos.ts` é propositalmente sem banco.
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
    lead
      ? {
          documentos: visaoDosDocumentos(db, ctx).obrigatoriosFaltando === 0,
          questionario: questionarioDoCadastroCompleto(db, ctx),
        }
      : {},
  );

  const atual = passoAtual(conclusoes);
  redirect(PASSOS.find((passo) => passo.chave === atual)?.rota ?? ROTA_EMPRESA);
}
