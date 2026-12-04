import type { Metadata } from 'next';
import Link from 'next/link';
import { InfraHistorico } from '@/components/painel/InfraHistorico';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { PAGINA_APOIO, PAGINA_CABECALHO, TIPO } from '@/components/painel/estilo';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { cn } from '@/lib/utils';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { pode } from '@/lib/auth/rbac';
import { banco } from '@/lib/db/driver';
import {
  PERMISSAO_LEITURA_HISTORICO,
  ROTA_HISTORICO,
  ambientesParaRegistro,
  empresasComInfraestrutura,
  filtroDoHistorico,
  linhaDoTempo,
  podeRegistrarHistorico,
} from '@/lib/infraestrutura/historico';
import { ROTA_INVENTARIO } from '@/lib/infraestrutura/inventario';
import { sairDoPainel } from '../../acoes';
import {
  moverIncidenteDeInfra,
  moverManutencaoDeInfra,
  registrarIncidenteDeInfra,
  registrarManutencaoDeInfra,
} from './acoes';

export const metadata: Metadata = {
  title: 'Histórico de infraestrutura · Painel',
  // Histórico técnico da operação, com nome de cliente: fora de índice.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = ROTA_HISTORICO;

type Params = { searchParams?: Record<string, string | string[] | undefined> };

/**
 * O histórico de alterações, manutenções e incidentes (seções 6.7 e 6.8;
 * tarefa 6.10).
 *
 * Travessia de carteira autorizada por `infra.ler` em sessão `FLEX`, conferida
 * aqui e **de novo** dentro de cada função do serviço — a guarda da leitura é
 * própria, não emprestada desta tela (D-250).
 *
 * Registrar manutenção e incidente é `infra.editar`: quem só lê recebe a mesma
 * linha do tempo, sem formulário e sem botão de atualizar, porque oferecer o
 * controle que o servidor vai recusar ensina errado o que o sistema faz.
 */
export default function HistoricoDeInfraestruturaPage({ searchParams }: Params) {
  const { sessao, ctx } = exigirSessaoDaPagina('PAINEL', CAMINHO);
  const db = banco();

  const usuario = db.one<{ nome: string }>('SELECT nome FROM users WHERE id = ?', [ctx.userId]);
  const papel = db.one<{ nome: string }>('SELECT nome FROM roles WHERE chave = ?', [ctx.papel]);
  const moldura = {
    usuario: { nome: usuario?.nome ?? '—', papel: papel?.nome ?? ctx.papel },
    navegacao: navegacaoDoPainel(ctx, ROTA_INVENTARIO),
    acaoSair: sairDoPainel,
    tokenCsrf: tokenCsrfDaPagina('PAINEL', sessao.id),
    // Último passo da trilha: o mesmo texto do título da página.
    trilha: 'Histórico de infraestrutura',
  };

  // Escopo **e** permissão, na mesma ordem do porteiro do serviço: `infra.ler`
  // é de área `AMBAS`, e perguntar só pela permissão deixaria um escopo
  // inesperado virar exceção dentro de `linhaDoTempo` em vez deste aviso.
  if (ctx.escopo !== 'FLEX' || !pode(ctx, PERMISSAO_LEITURA_HISTORICO)) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não acessa o histórico de infraestrutura">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de ver os ambientes dos
          clientes. O histórico conta o que aconteceu em cada empresa atendida — incidentes,
          janelas de manutenção e mudanças —, então ele fica com o time técnico e com o
          administrador master. Para pedir acesso, fale com um deles.
        </Aviso>
      </MolduraPainel>
    );
  }

  const filtro = filtroDoHistorico(searchParams ?? {});
  const pagina = linhaDoTempo(db, ctx, filtro);
  const empresas = empresasComInfraestrutura(db, ctx);
  const ambientes = ambientesParaRegistro(db, ctx);

  return (
    <MolduraPainel {...moldura}>
      {/* Linha do tempo é leitura corrida: a coluna fica em 5xl, alinhada à
          esquerda como as outras telas do Painel, e não centrada. */}
      <div className="flex w-full max-w-5xl flex-col gap-5">
        <div className={PAGINA_CABECALHO}>
          <div className="min-w-0 flex-1 basis-[320px]">
            <h1 className={TIPO.h1}>Histórico de infraestrutura</h1>
            <p className={cn(PAGINA_APOIO, 'max-w-prose')}>
              O que aconteceu nos ambientes dos clientes: as mudanças pedidas, as janelas de
              manutenção e os incidentes, com causa raiz, impacto e resolução. Tudo o que aparece
              aqui foi registrado por alguém — nenhuma linha desta tela é inferida.
            </p>
            <p className={cn('mt-1.5 tabular-nums', TIPO.legenda)}>
              {pagina.eventos.length === 0
                ? 'Nenhum registro neste recorte'
                : `${pagina.eventos.length} ${
                    pagina.eventos.length === 1 ? 'registro' : 'registros'
                  } em ${pagina.empresas} ${pagina.empresas === 1 ? 'empresa' : 'empresas'}`}
            </p>
          </div>
          <p className="flex flex-wrap items-center gap-2">
            <Link
              href={ROTA_INVENTARIO}
              className={classesBotao({ variante: 'neutro', tamanho: 'md' })}
            >
              Inventário de ambientes
            </Link>
          </p>
        </div>

        <InfraHistorico
          eventos={pagina.eventos}
          porOrigem={pagina.porOrigem}
          truncada={pagina.truncada}
          filtro={filtro}
          caminho={CAMINHO}
          empresas={empresas}
          ambientes={ambientes}
          tokenCsrf={moldura.tokenCsrf}
          podeRegistrar={podeRegistrarHistorico(ctx)}
          acoes={{
            manutencao: registrarManutencaoDeInfra,
            incidente: registrarIncidenteDeInfra,
            estadoManutencao: moverManutencaoDeInfra,
            estadoIncidente: moverIncidenteDeInfra,
          }}
        />
      </div>
    </MolduraPainel>
  );
}
