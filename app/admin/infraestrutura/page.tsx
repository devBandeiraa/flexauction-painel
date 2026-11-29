import type { Metadata } from 'next';
import Link from 'next/link';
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
import { ROTA_HISTORICO } from '@/lib/infraestrutura/historico';
import { ROTA_FILA_MUDANCAS, podeDecidirMudanca } from '@/lib/infraestrutura/solicitacoes';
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
 * Esta tela só lê. A única saída dela é o atalho para a fila de solicitações de
 * mudança (tarefa 6.8), e ele aparece apenas para quem tem a permissão de
 * decidir: atalho que leva a uma recusa ensina errado o que o sistema faz.
 * Cadastrar ambiente e registrar manutenção continuam fora daqui.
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
          {/* A fila de mudanças é outra permissão (`infra.aprovar`, tarefa
              6.8): quem só lê o inventário não vê o atalho, porque ele levaria
              a uma tela de "sem permissão". */}
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1">
            {podeDecidirMudanca(ctx) ? (
              <Link
                href={ROTA_FILA_MUDANCAS}
                className="rounded text-[0.8125rem] font-medium text-coral-text underline decoration-coral/35 decoration-1 underline-offset-[3px] transition-colors duration-150 ease-out hover:decoration-coral focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15"
              >
                Solicitações de mudança
              </Link>
            ) : null}
            {/* O histórico é a mesma `infra.ler` desta tela, então o atalho
                vale para quem já está aqui (tarefa 6.10). */}
            <Link
              href={ROTA_HISTORICO}
              className="rounded text-[0.8125rem] font-medium text-coral-text underline decoration-coral/35 decoration-1 underline-offset-[3px] transition-colors duration-150 ease-out hover:decoration-coral focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-coral/15"
            >
              Histórico, manutenções e incidentes
            </Link>
          </p>
        </div>

        <OrdenarInventarioPor filtro={filtro} caminho={CAMINHO} />
        <InfraInventario pagina={pagina} filtro={filtro} caminho={CAMINHO} />
      </div>
    </MolduraPainel>
  );
}
