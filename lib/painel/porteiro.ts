/**
 * Porteiro das mutações do Painel: sessão, par cookie/campo de CSRF e a
 * identidade que a trilha vai gravar.
 *
 * `lib/crm/borda-painel.ts` já fazia isso — e mais: permissão de lead e o lead
 * confirmado. A tela do catálogo de documentos (tarefa 3.7b) precisa da
 * primeira metade e **não** da segunda: configurar a exigência é ato sobre a
 * plataforma inteira, sem organização nem lead no caminho.
 *
 * Copiar as vinte linhas de CSRF para o segundo lugar é o erro que o próprio
 * `borda-painel.ts` documenta ("três lugares conferindo CSRF é um lugar que
 * amanhã deixa de conferir"). Então a metade comum saiu para cá, e a borda do
 * lead passou a construir sobre ela. O teste que prova a recusa de CSRF vale
 * agora para as duas famílias.
 *
 * O que **não** mora aqui é a permissão: cada família pede a sua e diz o que
 * falta com a sua frase. Mensagem genérica de "sem permissão" mandaria a pessoa
 * pedir ao administrador a permissão errada — defeito real já corrigido uma vez
 * em `borda-painel.ts`.
 */
import { banco, type Banco } from '../db/driver.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { protegerMutacao, mensagemRecusa } from '../seguranca/requisicao.ts';
import { atorDoContexto, origemDoContexto, type Ator, type Origem } from '../auditoria.ts';
import type { Contexto } from '../tenant/contexto.ts';

export const MENSAGEM_SESSAO_PAINEL =
  'Sua sessão do Painel expirou. Entre de novo em outra aba e repita a ação.';

export type PorteiroDoPainel =
  | {
      ok: true;
      db: Banco;
      ctx: Contexto;
      sessaoId: string;
      contexto: { ator: Ator; origem: Origem };
    }
  | { ok: false; erro: string };

/** Abre a mutação do Painel: sessão viva e requisição legítima, ou o motivo. */
export function abrirPorteiroDoPainel(dados: FormData): PorteiroDoPainel {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();

  const leitura = sessaoDaArea('PAINEL');
  if (!leitura.ok) return { ok: false, erro: MENSAGEM_SESSAO_PAINEL };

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
  if (!protecao.ok) return { ok: false, erro: mensagemRecusa(protecao) };

  return {
    ok: true,
    db,
    ctx: leitura.ctx,
    sessaoId: leitura.sessao.id,
    contexto: {
      ator: atorDoContexto(db, leitura.ctx),
      origem: origemDoContexto(leitura.ctx, { ip: protecao.ip, userAgent }),
    },
  };
}
