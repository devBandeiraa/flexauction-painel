import type { Metadata } from 'next';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { ResumoDoFunil, VisaoFunil } from '@/components/painel/VisaoFunil';
import { PAGINA_APOIO, PAGINA_CABECALHO, TIPO } from '@/components/painel/estilo';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { pode } from '@/lib/auth/rbac';
import { funilDoCrm } from '@/lib/crm/funil';
import { sairDoPainel } from '../acoes';

export const metadata: Metadata = {
  title: 'Funil comercial · Painel',
  // Visão agregada da carteira: não entra em índice de busca.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = '/admin/funil';

/**
 * O funil comercial por etapa (tarefa 3.5b, seção 6.2, item 7).
 *
 * Tela de leitura: nada aqui grava. Mover de etapa é na ficha do interessado,
 * onde estão o motivo de perda e o histórico que explicam o movimento — um
 * controle de arrastar entre colunas gravaria uma decisão comercial sem lugar
 * para dizer por quê.
 *
 * Cada etapa leva à fila já filtrada, que é onde o trabalho acontece.
 */
export default function FunilPage() {
  const { sessao, ctx } = exigirSessaoDaPagina('PAINEL', CAMINHO);
  const db = banco();

  const usuario = db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [ctx.userId]);
  const papel = db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [ctx.papel]);
  const moldura = {
    usuario: { nome: usuario?.nome ?? '—', papel: papel?.nome ?? ctx.papel },
    navegacao: navegacaoDoPainel(ctx, CAMINHO),
    acaoSair: sairDoPainel,
    tokenCsrf: tokenCsrfDaPagina('PAINEL', sessao.id),
  };

  // Mesmo tratamento da fila e da ficha: sem `lead.ler` a tela diz o que falta,
  // porque a pessoa está autenticada — só não tem esta permissão.
  if (!pode(ctx, 'lead.ler')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não tem acesso ao funil">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de ver o CRM. Quem cuida
          disso é o Comercial. Para pedir acesso, fale com um administrador master.
        </Aviso>
      </MolduraPainel>
    );
  }

  const funil = funilDoCrm(db, ctx);

  return (
    <MolduraPainel {...moldura}>
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <div className={PAGINA_CABECALHO}>
            <div className="min-w-0 flex-1 basis-[240px]">
              <h1 className={TIPO.h1}>Funil comercial</h1>
              <p className={PAGINA_APOIO}>
                Onde está cada cadastro enviado, na ordem do funil. Clique em uma etapa para abrir a
                fila dela.
              </p>
            </div>
          </div>
          <ResumoDoFunil funil={funil} />
        </div>

        <VisaoFunil funil={funil} fila="/admin/interessados" />
      </div>
    </MolduraPainel>
  );
}
