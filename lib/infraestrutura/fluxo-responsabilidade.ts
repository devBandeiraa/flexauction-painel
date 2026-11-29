/**
 * Borda de servidor da responsabilidade financeira (seções 5.6 e 6.7;
 * tarefa 6.2).
 *
 * Costura entre o formulário do Painel e `responsabilidade.ts`: confere a
 * sessão e o porteiro de mutação, traduz o `FormData` e devolve o estado que a
 * tela desenha. Nenhuma regra mora aqui — permissão, validação, o recorte por
 * empresa, a ordem das escritas e a trilha são do serviço.
 */
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { banco } from '../db/driver.ts';
import { mensagemRecusa, protegerMutacao } from '../seguranca/requisicao.ts';
import {
  MENSAGEM_RECUSA_RESPONSABILIDADE,
  entradaDaResponsabilidade,
  gravarResponsabilidade,
} from './responsabilidade.ts';
import type { EstadoResponsabilidade } from './responsabilidade-tipos.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e envie outra vez.';

// O estado mora no módulo puro: o formulário é `'use client'` e não pode
// importar esta borda (D-111).
export type { EstadoResponsabilidade } from './responsabilidade-tipos.ts';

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

export async function processarResponsabilidade(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoResponsabilidade> {
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const entrada = entradaDaResponsabilidade(dados);
  const resultado = gravarResponsabilidade(borda.db, borda.ctx, entrada, borda.escrita);

  if (!resultado.ok) {
    if (resultado.motivo === 'campos') {
      // Com erro de campo a mensagem geral repetiria o que já está escrito
      // acima do campo errado.
      return { campos: resultado.campos, tentativa };
    }
    return { erro: MENSAGEM_RECUSA_RESPONSABILIDADE[resultado.motivo], tentativa };
  }

  return {
    gravado: {
      organizacao: entrada.organizacao,
      modelo: resultado.modelo,
      alterados: resultado.alterados,
      valoresApagados: resultado.valoresApagados,
    },
    tentativa,
  };
}
