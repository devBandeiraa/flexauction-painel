/**
 * Borda de servidor da política de inadimplência (seções 5.5, 6.5 e 15;
 * tarefa 5.14).
 *
 * É a costura entre o formulário do Painel e `politica-inadimplencia.ts`:
 * confere a sessão e o porteiro de mutação, traduz o `FormData` e devolve o
 * estado que a tela desenha. Nenhuma regra mora aqui — permissão, validação, o
 * recorte por empresa e a trilha são do serviço.
 */
import { atorDoContexto, origemDoContexto } from '../../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../../auth/servidor.ts';
import { banco } from '../../db/driver.ts';
import {
  entradaDaPolitica,
  type EstadoPolitica,
} from '../../dominio/financeiro-interno.ts';
import { mensagemRecusa, protegerMutacao } from '../../seguranca/requisicao.ts';
import { MENSAGEM_RECUSA_POLITICA, gravarPolitica } from './politica-inadimplencia.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e envie outra vez.';

export { entradaDaPolitica } from '../../dominio/financeiro-interno.ts';

// O estado e o seu valor inicial moram em `lib/dominio/financeiro-interno.ts`:
// o formulário é 'use client' e não pode importar este módulo (D-111).
export type { EstadoPolitica } from '../../dominio/financeiro-interno.ts';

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

export async function processarPolitica(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoPolitica> {
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const entrada = entradaDaPolitica(dados);
  const resultado = gravarPolitica(borda.db, borda.ctx, entrada, borda.escrita);

  if (!resultado.ok) {
    if (resultado.motivo === 'campos') {
      // Com erro de campo, a mensagem geral sairia repetindo o que já está
      // escrito acima do campo errado.
      return { campos: resultado.campos, tentativa };
    }
    return { erro: MENSAGEM_RECUSA_POLITICA[resultado.motivo], tentativa };
  }

  return {
    gravado: {
      organizacao: entrada.organizacao,
      alterados: resultado.alterados,
      definida: resultado.definida,
      limpada: resultado.limpada,
    },
    tentativa,
  };
}
