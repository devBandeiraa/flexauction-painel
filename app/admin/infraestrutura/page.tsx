import type { Metadata } from 'next';
import { InfraInventario, OrdenarInventarioPor } from '@/components/painel/InfraInventario';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { pode } from '@/lib/auth/rbac';
import { banco } from '@/lib/db/driver';
import {
  PERMISSAO_LEITURA,
  ROTA_INVENTARIO,
  filtroDoInventario,
  inventarioDeAmbientes,
} from '@/lib/infraestrutura/inventario';
import { sairDoPainel } from '../acoes';

export const metadata: Metadata = {
  title: 'Infraestrutura · Painel',
  // Inventário técnico da operação: não entra em índice de busca.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = ROTA_INVENTARIO;

type Params = { searchParams?: Record<string, string | string[] | undefined> };

/**
 * O inventário de ambientes (seção 6.7; tarefa 6.1).
 *
 * Lista que atravessa a carteira, porque a pergunta da operação técnica não é
 * "como está o cliente X" e sim "o que está fora do ar agora, e de quem é". A
 * travessia é autorizada por `infra.ler` em sessão `FLEX`, conferida na página
 * e **de novo** dentro de `inventarioDeAmbientes` — a guarda da leitura é
 * própria, não emprestada desta tela (D-250).
 *
 * Esta tela só lê. Cadastrar ambiente, pedir upgrade e registrar manutenção são
 * as tarefas seguintes da fase, e nenhum botão aqui promete o que ainda não
 * existe (seção 14).
 */
export default function InfraestruturaPage({ searchParams }: Params) {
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

  // Mesmo tratamento das outras telas do Painel: a pessoa está autenticada, só
  // não tem esta permissão — então a tela diz o que falta em vez de levantar
  // erro ou devolver 404.
  if (!pode(ctx, PERMISSAO_LEITURA)) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não acessa o inventário de infraestrutura">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de ver os ambientes dos
          clientes. O inventário mostra domínio, IP e identificador de instância de cada empresa
          atendida, então ele fica com o time técnico e com o administrador master. Para pedir
          acesso, fale com um deles.
        </Aviso>
      </MolduraPainel>
    );
  }

  const filtro = filtroDoInventario(searchParams ?? {});
  const pagina = inventarioDeAmbientes(db, ctx, filtro);

  return (
    <MolduraPainel {...moldura}>
      <div className="mx-auto w-full max-w-[90rem] space-y-6">
        <div className="space-y-1">
          <h1 className="font-display text-xl font-semibold tracking-[-0.02em] text-navy sm:text-2xl">
            Infraestrutura
          </h1>
          <p className="max-w-prose text-sm leading-relaxed text-muted">
            Os ambientes de cada cliente: onde rodam, por qual endereço respondem, em que estado
            estão e quem responde por eles. O que aparece aqui foi registrado pela equipe — nenhum
            número desta tela é estimado.
          </p>
          <p className="text-xs text-muted">
            {pagina.total === 0
              ? 'Nenhum ambiente neste recorte'
              : `${pagina.total} ${pagina.total === 1 ? 'ambiente' : 'ambientes'} em ${pagina.empresas} ${
                  pagina.empresas === 1 ? 'empresa' : 'empresas'
                }`}
          </p>
        </div>

        <OrdenarInventarioPor filtro={filtro} caminho={CAMINHO} />
        <InfraInventario pagina={pagina} filtro={filtro} caminho={CAMINHO} />
      </div>
    </MolduraPainel>
  );
}
