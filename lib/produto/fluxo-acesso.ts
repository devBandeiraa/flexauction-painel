/**
 * Borda de servidor do acesso ao produto, no Painel (seção 5.7; tarefa 4.13).
 *
 * É a costura entre o formulário da ficha do cliente e `acesso-produto.ts`:
 * confere a sessão e o porteiro de mutação, traduz o `FormData` e devolve o
 * estado que a tela desenha. Nenhuma regra mora aqui — permissão, validação
 * das URLs, a regra de não liberar sem endereço, o recorte por empresa e a
 * trilha são do serviço.
 *
 * A empresa **vem do formulário**, ao contrário das bordas da Central: esta é
 * a tela da Flex, que atende muitas empresas, e o serviço confere que a
 * organização existe e que a sessão é de escopo `PAINEL` com `infra.editar`.
 * Sessão de cliente que mandasse este `FormData` é recusada por escopo antes
 * de qualquer leitura.
 */
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { banco } from '../db/driver.ts';
import { mensagemRecusa, protegerMutacao } from '../seguranca/requisicao.ts';
import {
  MENSAGEM_RECUSA_ACESSO,
  salvarAcessoAoProduto,
  type EntradaAcesso,
} from './acesso-produto.ts';
import {
  CAMPO_ACESSO_PRODUTO,
  DESTINOS_DO_PRODUTO,
  type ChaveDestino,
  type EstadoAcessoProduto,
} from './acesso-tipos.ts';

export type { EstadoAcessoProduto } from './acesso-tipos.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e salve outra vez.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

export function entradaDoAcesso(dados: FormData): EntradaAcesso {
  const urls = {} as Record<ChaveDestino, string>;
  for (const destino of DESTINOS_DO_PRODUTO) {
    urls[destino.chave] = texto(dados, CAMPO_ACESSO_PRODUTO[destino.campo]);
  }
  return {
    organizacaoId: texto(dados, CAMPO_ACESSO_PRODUTO.organizacao),
    liberacao: texto(dados, CAMPO_ACESSO_PRODUTO.liberacao),
    urls,
  };
}

/** Sessão do Painel mais a proteção de mutação, na ordem das outras bordas. */
function abrirBorda(dados: FormData) {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();

  const leitura = sessaoDaArea('PAINEL');
  if (!leitura.ok) return { ok: false as const, erro: MENSAGEM_SESSAO };

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: 'PAINEL',
      acao: 'api.mutacao',
      identidade: leitura.ctx.userId,
      sessaoId: leitura.sessao.id,
      enderecoDireto: ip,
    },
    dados,
  );
  if (!protecao.ok) return { ok: false as const, erro: mensagemRecusa(protecao) };

  return {
    ok: true as const,
    db,
    ctx: leitura.ctx,
    escrita: {
      ator: atorDoContexto(db, leitura.ctx),
      origem: origemDoContexto(leitura.ctx, { ip: protecao.ip, userAgent }),
    },
  };
}

export async function processarAcessoAoProduto(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoAcessoProduto> {
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = salvarAcessoAoProduto(
    borda.db,
    borda.ctx,
    entradaDoAcesso(dados),
    borda.escrita,
  );

  if (!resultado.ok) {
    const campos = resultado.erros ?? {};
    const temCampo = Object.keys(campos).length > 0;
    return {
      // Com erro de campo, a mensagem geral sairia repetindo o óbvio acima do
      // campo que já diz o que está errado.
      //
      // `detalhe` vence a frase do mapa quando existe: a recusa por implantação
      // pendente (tarefa 6.15) nomeia o item obrigatório que falta, e
      // "a implantação ainda não autoriza" sem dizer qual item mandaria a
      // pessoa procurar às cegas na outra tela.
      erro: temCampo
        ? undefined
        : (resultado.detalhe ?? MENSAGEM_RECUSA_ACESSO[resultado.motivo]),
      campos: temCampo ? campos : undefined,
      tentativa,
    };
  }

  return {
    salvo: true,
    alterados: resultado.alterados,
    liberou: resultado.liberou,
    bloqueou: resultado.bloqueou,
    tentativa,
  };
}
