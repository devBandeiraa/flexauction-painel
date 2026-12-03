import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { MolduraPainel } from '@/components/painel/MolduraPainel';
import { Politica } from '@/components/painel/FinanceiroPolitica';
import { PoliticaFormulario } from '@/components/painel/FinanceiroPoliticaFormulario';
import { PAGINA_APOIO, TIPO } from '@/components/painel/estilo';
import { Aviso } from '@/components/ui/Aviso';
import { classesBotao } from '@/components/ui/Botao';
import { cn } from '@/lib/utils';
import { exigirSessaoDaPagina, tokenCsrfDaPagina } from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { pode } from '@/lib/auth/rbac';
import { navegacaoDoPainel } from '@/components/painel/navegacao';
import { ALVO_PADRAO_FLEX, politicaEstaDefinida } from '@/lib/dominio/financeiro-interno';
import {
  ROTA_CONTAS_A_RECEBER,
  clientesFaturaveis,
} from '@/lib/financeiro/interno/contas-a-receber';
import {
  ROTA_POLITICA,
  historicoDaPolitica,
  politicaPadraoDaFlex,
  politicaVigente,
  type PoliticaVigente,
} from '@/lib/financeiro/interno/politica-inadimplencia';
import { sairDoPainel } from '../../acoes';
import { gravarPoliticaInadimplencia } from '../acoes';

export const metadata: Metadata = {
  title: 'Política de inadimplência · Painel',
  // Carteira de clientes e régua de corte de acesso: não entra em índice.
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CAMINHO = ROTA_POLITICA;

/** Primeiro valor de um parâmetro de busca. */
function um(valor: string | string[] | undefined): string {
  if (Array.isArray(valor)) return valor[0] ?? '';
  return valor ?? '';
}

/**
 * Política de suspensão por inadimplência (tarefa 5.14, seções 5.5, 6.5 e 15).
 *
 * O alvo vem de `?cliente=`: sem ele, ou com `PADRAO_FLEX`, a tela abre o
 * padrão da Flex — que é o que vale para quem não tem política própria, e por
 * isso é o começo natural da conversa.
 *
 * Id que não está na carteira **não** vira consulta: a tela volta ao padrão com
 * um aviso. Deixar passar seria transformar o parâmetro em sonda de existência
 * de empresa.
 */
export default function PoliticaPage({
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
  if (!pode(ctx, 'financeiro.ler')) {
    return (
      <MolduraPainel {...moldura}>
        <Aviso tom="informacao" titulo="Você não tem acesso ao financeiro">
          O seu perfil ({moldura.usuario.papel}) não inclui a permissão de ver a política de
          inadimplência. Para pedir acesso, fale com um administrador master.
        </Aviso>
      </MolduraPainel>
    );
  }

  const podeEditar = pode(ctx, 'financeiro.editar');
  const clientes = clientesFaturaveis(db, ctx);

  const pedido = um(searchParams?.cliente).trim();
  const escolhido = clientes.find((c) => c.id === pedido) ?? null;
  const alvoInvalido = pedido !== '' && pedido !== ALVO_PADRAO_FLEX && escolhido === null;
  const alvo = escolhido?.id ?? ALVO_PADRAO_FLEX;
  const ePadrao = alvo === ALVO_PADRAO_FLEX;
  const nomeDoAlvo = escolhido?.rotulo ?? 'todas as empresas sem política própria';

  // O padrão da Flex não é dado de empresa, e por isso tem leitura própria: a
  // vigência com herança só existe quando há empresa escolhida.
  const padrao = politicaPadraoDaFlex(db, ctx);
  const vigente: PoliticaVigente = ePadrao
    ? {
        // Uma só função responde "está em vigor" (`politicaEstaDefinida`):
        // repetir a condição aqui daria duas respostas à mesma pergunta.
        origem: politicaEstaDefinida(padrao) ? 'PADRAO_FLEX' : 'NENHUMA',
        politica: padrao,
        propria: padrao,
        padrao,
      }
    : politicaVigente(db, ctx, alvo);

  const historico = historicoDaPolitica(db, ctx, ePadrao ? null : alvo);
  // O formulário edita a política **do alvo**, não a que está valendo: empresa
  // que herda o padrão abre o formulário vazio, porque gravar ali cria a dela.
  const paraEditar = ePadrao ? padrao : vigente.propria;

  return (
    <MolduraPainel {...moldura}>
      {/* Coluna de leitura alinhada à esquerda, como Documentos exigidos: em
          largura inteira, os três números e a régua ficavam soltos em 1440. */}
      <div className="flex w-full max-w-4xl flex-col gap-5">
        {/* Voltar ao lado do título, como na ficha do cliente. */}
        <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
          <Link
            href={ROTA_CONTAS_A_RECEBER}
            className={cn(classesBotao({ variante: 'neutro', tamanho: 'md' }), 'shrink-0')}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Contas a receber
          </Link>
          <div className="min-w-0 flex-1 basis-[240px]">
            <h1 className={TIPO.h1}>Política de inadimplência</h1>
            <p className={cn(PAGINA_APOIO, 'max-w-prose')}>
              Quantos dias de atraso a empresa tem antes de a suspensão e o cancelamento serem
              devidos, e como ela volta ao quitar. A plataforma não executa nada disso sozinha:
              suspender e cancelar continuam sendo decisão registrada na ficha do cliente.
            </p>
          </div>
        </div>

        {alvoInvalido ? (
          <Aviso tom="alerta" titulo="A empresa do link não está na carteira">
            Ela pode ter sido encerrada, ou ainda não ser cliente. Abaixo está o padrão da Flex;
            escolha outra empresa no seletor.
          </Aviso>
        ) : null}

        <Politica
          vigente={vigente}
          historico={historico}
          clientes={clientes}
          alvo={alvo}
          nomeDoAlvo={nomeDoAlvo}
          caminho={CAMINHO}
          formulario={
            podeEditar ? (
              <PoliticaFormulario
                alvo={alvo}
                nomeDoAlvo={ePadrao ? 'padrão da Flex' : nomeDoAlvo}
                politica={paraEditar}
                acao={gravarPoliticaInadimplencia}
                tokenCsrf={moldura.tokenCsrf}
              />
            ) : undefined
          }
        />
      </div>
    </MolduraPainel>
  );
}
