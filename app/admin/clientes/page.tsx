import type { Metadata } from 'next';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import {
  FiltrosCarteira,
  ListaClientes,
  OrdenarCarteiraPor,
} from '@/components/painel/ListaClientes';
import { CARTAO_TABELA, PAGINA_APOIO, PAGINA_CABECALHO, TIPO } from '@/components/painel/estilo';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { pode } from '@/lib/auth/rbac';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { carteiraDeClientes, filtroDaCarteira } from '@/lib/clientes/carteira';
import { sairDoPainel } from '../acoes';

export const metadata: Metadata = {
  title: 'Clientes · Painel',
  // Carteira com razão social e CNPJ de cliente: não entra em índice de busca.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = '/admin/clientes';

/**
 * A carteira de clientes (tarefa 3.9b, seção 6.3).
 *
 * Quem entra aqui é empresa **promovida** (`cliente_desde` preenchido). Empresa
 * que só preencheu o cadastro é interessado e vive em `/admin/interessados` —
 * misturar as duas faria a carteira contar como cliente quem nunca fechou nada,
 * e "quantos clientes temos" é número que vai para o painel executivo da fase 7.
 *
 * Por isso a carteira pode estar vazia com o banco cheio de cadastros, e esse
 * vazio é verdadeiro: a tela diz isso com palavras e aponta a fila.
 */
export default function ClientesPage({
  searchParams,
}: {
  searchParams?: Record<string, string | string[] | undefined>;
}) {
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

  // Mesmo tratamento das outras telas do Painel: sem a permissão a tela diz o
  // que falta, porque a pessoa está autenticada — só não tem esta permissão.
  if (!pode(ctx, 'cliente.ler')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não tem acesso à carteira de clientes">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de ver clientes. Para pedir
          acesso, fale com um administrador master.
        </Aviso>
      </MolduraPainel>
    );
  }

  const filtro = filtroDaCarteira(searchParams ?? {});
  const pagina = carteiraDeClientes(db, ctx, filtro);

  return (
    <MolduraPainel {...moldura}>
      <div className="flex flex-col gap-5">
        <div className={PAGINA_CABECALHO}>
          <div className="min-w-0">
            <h1 className={TIPO.h1}>Clientes</h1>
            <p className={PAGINA_APOIO}>
              Empresas que já foram promovidas a cliente, com o estado de cada conta.
            </p>
          </div>
        </div>

        {/* Um cartão só, como a fila de interessados: estados, busca,
            ordenação e a tabela são a mesma carteira vista por partes. */}
        <div className={CARTAO_TABELA}>
          <FiltrosCarteira pagina={pagina} filtro={filtro} caminho={CAMINHO} />

          <OrdenarCarteiraPor filtro={filtro} caminho={CAMINHO} />

          <ListaClientes pagina={pagina} filtro={filtro} caminho={CAMINHO} />
        </div>
      </div>
    </MolduraPainel>
  );
}
