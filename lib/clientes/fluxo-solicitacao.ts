/**
 * Borda de servidor da decisão sobre pedido de alteração cadastral, no Painel
 * (seção 5.2 do lado da Flex; tarefa 4.4).
 *
 * Só costura e tradução, como `fluxo-cliente.ts`: a permissão, o pendente
 * único, a aplicação do valor, a trilha e o isolamento são de
 * `cadastro/solicitacoes-cadastrais.ts`.
 *
 * As duas conferências de permissão viram frase em vez de exceção, e são duas
 * porque quem não abre a carteira e quem a abre sem poder editar precisam
 * pedir permissões diferentes — mesmo defeito já corrigido em `fluxo-cpf.ts`.
 */
import { pode } from '../auth/rbac.ts';
import { abrirPorteiroDoPainel } from '../painel/porteiro.ts';
import {
  decidirSolicitacao,
  MENSAGEM_RECUSA_DECISAO,
} from '../cadastro/solicitacoes-cadastrais.ts';
import { MENSAGEM_SEM_ACESSO_A_CLIENTES } from './fluxo-cpf.ts';
import { MENSAGEM_SEM_PERMISSAO_EDITAR_CLIENTE } from './fluxo-cliente.ts';
import { CAMPO_DECISAO_CADASTRAL, type EstadoDecisaoCadastral } from './estados-cliente.ts';

export type { EstadoDecisaoCadastral } from './estados-cliente.ts';

const MENSAGEM_PEDIDO_SEM_IDENTIFICACAO =
  'Não entendemos qual pedido você decidiu. Recarregue a ficha.';

const MENSAGEM_EMPRESA_SEM_IDENTIFICACAO =
  'Não entendemos de que empresa era o pedido. Recarregue a ficha.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor.trim() : '';
}

export async function processarDecisaoCadastral(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoDecisaoCadastral> {
  const porteiro = abrirPorteiroDoPainel(dados);
  if (!porteiro.ok) return { erro: porteiro.erro, tentativa };

  const { db, ctx, contexto } = porteiro;

  if (!pode(ctx, 'cliente.ler')) return { erro: MENSAGEM_SEM_ACESSO_A_CLIENTES, tentativa };
  if (!pode(ctx, 'cliente.editar')) {
    return { erro: MENSAGEM_SEM_PERMISSAO_EDITAR_CLIENTE, tentativa };
  }

  const organizacao = texto(dados, CAMPO_DECISAO_CADASTRAL.organizacao);
  if (organizacao === '') return { erro: MENSAGEM_EMPRESA_SEM_IDENTIFICACAO, tentativa };

  const pedido = texto(dados, CAMPO_DECISAO_CADASTRAL.pedido);
  if (pedido === '') return { erro: MENSAGEM_PEDIDO_SEM_IDENTIFICACAO, tentativa };

  // Qualquer valor diferente de `aprovar` é recusa, e não "nenhuma decisão":
  // o caminho que altera a ficha é o que precisa ser dito explicitamente.
  const aprovar = texto(dados, CAMPO_DECISAO_CADASTRAL.decisao) === 'aprovar';

  const resultado = decidirSolicitacao(
    db,
    ctx,
    {
      id: pedido,
      aprovar,
      motivo: texto(dados, CAMPO_DECISAO_CADASTRAL.motivo),
      organizacao,
    },
    contexto,
  );

  if (!resultado.ok) {
    const mensagem = resultado.campo ?? MENSAGEM_RECUSA_DECISAO[resultado.motivo];
    if (resultado.motivo === 'motivo_invalido') {
      return { pedido, campos: { [CAMPO_DECISAO_CADASTRAL.motivo]: mensagem }, tentativa };
    }
    return { pedido, erro: mensagem, tentativa };
  }

  return {
    pedido,
    decidido: resultado.rotulo,
    aprovado: resultado.aprovada,
    alterou: resultado.alterou,
    tentativa,
  };
}
