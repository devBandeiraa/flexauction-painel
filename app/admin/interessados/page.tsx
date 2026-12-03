import type { Metadata } from 'next';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { FiltrosInteressados } from '@/components/painel/FiltrosInteressados';
import { ListaInteressados, OrdenarPor } from '@/components/painel/ListaInteressados';
import {
  CARTAO_TABELA,
  PAGINA_APOIO,
  PAGINA_CABECALHO,
  TIPO,
} from '@/components/painel/estilo';
import { Aviso } from '@/components/ui/Aviso';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { pode } from '@/lib/auth/rbac';
import {
  contagemPorRecorte,
  filtroDaUrl,
  listarInteressados,
  responsaveisPossiveis,
} from '@/lib/crm/interessados';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { sairDoPainel } from '../acoes';

export const metadata: Metadata = { title: 'Interessados · Painel' };
export const dynamic = 'force-dynamic';

const CAMINHO = '/admin/interessados';

export default function InteressadosPage({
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

  // Sem `lead.ler` a tela diz o que falta, em vez de levantar erro ou mandar a
  // pessoa de volta ao login: ela está autenticada, só não tem esta permissão.
  if (!pode(ctx, 'lead.ler')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não tem acesso aos interessados">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de ver o CRM. Quem cuida
          disso é o Comercial. Para pedir acesso, fale com um administrador master.
        </Aviso>
      </MolduraPainel>
    );
  }

  const filtro = filtroDaUrl(searchParams ?? {});
  const pagina = listarInteressados(db, ctx, filtro);
  const contagem = contagemPorRecorte(db, ctx, filtro);
  const responsaveis = responsaveisPossiveis(db, ctx);

  return (
    <MolduraPainel {...moldura}>
      <div className="flex flex-col gap-5">
        <div className={PAGINA_CABECALHO}>
          <div className="min-w-0">
            <h1 className={TIPO.h1}>Interessados</h1>
            <p className={PAGINA_APOIO}>
              Cadastros recebidos pela landing page e empresas em acompanhamento comercial.
            </p>
          </div>
        </div>

        {/* Um cartão só, como no canvas: recortes, filtros, ordenação e a
            tabela são a mesma fila vista por partes. */}
        <div className={CARTAO_TABELA}>
          <FiltrosInteressados
            filtro={filtro}
            contagem={contagem}
            responsaveis={responsaveis}
            caminho={CAMINHO}
          />

          <OrdenarPor filtro={filtro} caminho={CAMINHO} />

          <ListaInteressados pagina={pagina} filtro={filtro} caminho={CAMINHO} />
        </div>
      </div>
    </MolduraPainel>
  );
}
