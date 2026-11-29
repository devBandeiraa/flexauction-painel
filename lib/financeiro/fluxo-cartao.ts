/**
 * Borda de servidor do meio de pagamento, na Central (seção 5.5; tarefa 5.5).
 *
 * É a costura entre o formulário e `cartoes.ts`: confere a sessão e o porteiro
 * de mutação, traduz o `FormData` e devolve o estado que a tela desenha.
 * Nenhuma regra mora aqui — permissão, limite de cartões, promoção do principal,
 * isolamento e trilha são do serviço.
 *
 * A sessão é a única fonte da empresa. O formulário carrega o id do cartão, e
 * isso é seguro porque o serviço lê esse id pelo repositório de tenant: id de
 * cartão de outra empresa simplesmente não é encontrado.
 *
 * **O token de checkout nunca é devolvido ao formulário.** `devolver` repassa o
 * apelido e a escolha do principal; o token é de uso único e o gateway o
 * descarta na primeira troca — redesenhar a tela com ele no `value` deixaria
 * credencial de cobrança no HTML sem nenhum ganho.
 */
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { banco } from '../db/driver.ts';
import { mensagemRecusa, protegerMutacao } from '../seguranca/requisicao.ts';
import {
  definirCartaoPrincipal,
  MENSAGEM_RECUSA_CARTAO,
  registrarCartao,
  removerCartao,
  type EntradaCartao,
} from './cartoes.ts';
import { CAMPO_CARTAO, type EstadoCartao } from './cartoes-tipos.ts';

export type { EstadoCartao } from './cartoes-tipos.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e tente outra vez.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

export function entradaDoCartao(dados: FormData): EntradaCartao {
  return {
    tokenDeCheckout: texto(dados, CAMPO_CARTAO.tokenDeCheckout),
    apelido: texto(dados, CAMPO_CARTAO.apelido),
    principal: texto(dados, CAMPO_CARTAO.principal) === '1',
  };
}

/** O que a tela redesenha quando a resposta é recusa. Sem o token. */
function devolver(dados: FormData): Record<string, string> {
  return {
    [CAMPO_CARTAO.apelido]: texto(dados, CAMPO_CARTAO.apelido),
    [CAMPO_CARTAO.principal]: texto(dados, CAMPO_CARTAO.principal),
  };
}

/** Sessão da Central mais a proteção de mutação, na ordem das outras bordas. */
function abrirBorda(dados: FormData) {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();

  const leitura = sessaoDaArea('CENTRAL');
  if (!leitura.ok) return { ok: false as const, erro: MENSAGEM_SESSAO };

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: 'CENTRAL',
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

export async function processarCartao(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoCartao> {
  const valores = devolver(dados);
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, valores, tentativa };

  const resultado = await registrarCartao(
    borda.db,
    borda.ctx,
    entradaDoCartao(dados),
    borda.escrita,
  );

  if (!resultado.ok) {
    const campos = resultado.erros ?? {};
    const temCampo = Object.keys(campos).length > 0;
    return {
      // Com erro de campo, a mensagem geral repetiria o que o campo já diz —
      // menos no caso de dado sensível, em que a frase explica **por que** a
      // plataforma não aceita aquilo, e isso não cabe sob um campo.
      erro:
        !temCampo || resultado.motivo === 'dado_sensivel'
          ? MENSAGEM_RECUSA_CARTAO[resultado.motivo]
          : undefined,
      campos: temCampo ? campos : undefined,
      valores,
      tentativa,
    };
  }

  return { registrado: resultado.ultimosDigitos, tentativa };
}

export async function processarTrocaDePrincipal(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoCartao> {
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = definirCartaoPrincipal(
    borda.db,
    borda.ctx,
    texto(dados, CAMPO_CARTAO.cartaoId),
    borda.escrita,
  );
  if (!resultado.ok) return { erro: MENSAGEM_RECUSA_CARTAO[resultado.motivo], tentativa };

  return { tornadoPrincipal: resultado.ultimosDigitos, tentativa };
}

export async function processarRemocaoDeCartao(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoCartao> {
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = removerCartao(
    borda.db,
    borda.ctx,
    texto(dados, CAMPO_CARTAO.cartaoId),
    borda.escrita,
  );
  if (!resultado.ok) return { erro: MENSAGEM_RECUSA_CARTAO[resultado.motivo], tentativa };

  return { removido: resultado.ultimosDigitos, tentativa };
}
