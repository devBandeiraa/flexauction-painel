/**
 * Borda de servidor da tela de notificações (seção 6.10; tarefa 7.7).
 *
 * É a costura entre o formulário e os serviços: confere a sessão e o porteiro
 * de mutação, lê as partes do `FormData` e devolve o estado que a tela
 * redesenha. Nenhuma regra mora aqui — destinatário, recorte por empresa,
 * opt-out de tipo essencial e trilha são de `notificacoes.ts` e
 * `preferencias.ts`.
 *
 * A área vem do argumento (quem chama é a ação de `/admin` ou a de `/central`),
 * nunca do formulário: com ela no corpo da requisição, bastaria trocar o campo
 * para pedir a sessão da outra porta.
 */
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { banco } from '../db/driver.ts';
import { mensagemRecusa, protegerMutacao } from '../seguranca/requisicao.ts';
import type { AreaNotificacao } from './catalogo.ts';
import {
  marcarComoLida,
  marcarTodasComoLidas,
  SemCaixaDeEntradaError,
} from './notificacoes.ts';
import { salvarPreferencias, type EscolhaDeCanal } from './preferencias.ts';
import {
  CAMPOS_NOTIFICACAO,
  type EstadoLeitura,
  type EstadoPreferencias,
} from './tela-tipos.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e tente outra vez.';
const MENSAGEM_SEM_CAIXA = 'Esta sessão não tem caixa de notificações.';

function texto(dados: FormData, nome: string): string {
  const valor = dados.get(nome);
  return typeof valor === 'string' ? valor : '';
}

/** Sessão da área mais a proteção de mutação, na ordem das outras bordas. */
function abrirBorda(area: AreaNotificacao, dados: FormData) {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();

  const leitura = sessaoDaArea(area);
  if (!leitura.ok) return { ok: false as const, erro: MENSAGEM_SESSAO };

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area,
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

/**
 * Marca uma notificação como lida.
 *
 * Linha que não é desta sessão devolve o mesmo "não encontrada" de linha
 * inexistente: dizer "sem permissão" ensinaria que o id existe.
 */
export async function processarLeitura(
  area: AreaNotificacao,
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoLeitura> {
  const borda = abrirBorda(area, dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const id = texto(dados, CAMPOS_NOTIFICACAO.notificacao).trim();
  if (!id) return { erro: 'Nenhuma notificação informada.', tentativa };

  try {
    const marcou = marcarComoLida(borda.db, borda.ctx, id);
    return marcou
      ? { marcado: true, quantas: 1, tentativa }
      : { erro: 'Notificação não encontrada.', tentativa };
  } catch (erro) {
    if (erro instanceof SemCaixaDeEntradaError) return { erro: MENSAGEM_SEM_CAIXA, tentativa };
    throw erro;
  }
}

/** Marca como lidas todas as não lidas desta sessão. */
export async function processarLeituraDeTodas(
  area: AreaNotificacao,
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoLeitura> {
  const borda = abrirBorda(area, dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  try {
    const quantas = marcarTodasComoLidas(borda.db, borda.ctx);
    return { marcado: true, quantas, tentativa };
  } catch (erro) {
    if (erro instanceof SemCaixaDeEntradaError) return { erro: MENSAGEM_SEM_CAIXA, tentativa };
    throw erro;
  }
}

/**
 * Grava as preferências.
 *
 * O formulário manda duas listas: `presentes`, com todo par `tipo:canal` que a
 * tela desenhou, e `ligados`, com os que ficaram marcados. Sem a primeira, uma
 * caixa desmarcada seria indistinguível de um campo ausente — e desmarcar é
 * justamente a escolha que esta tela existe para registrar.
 */
export async function processarPreferencias(
  area: AreaNotificacao,
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoPreferencias> {
  const borda = abrirBorda(area, dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const ligados = new Set(
    dados
      .getAll(CAMPOS_NOTIFICACAO.ligados)
      .filter((v): v is string => typeof v === 'string'),
  );

  const escolhas: EscolhaDeCanal[] = [];
  for (const bruto of dados.getAll(CAMPOS_NOTIFICACAO.presentes)) {
    if (typeof bruto !== 'string') continue;
    const separador = bruto.lastIndexOf(':');
    if (separador <= 0) continue;
    escolhas.push({
      tipo: bruto.slice(0, separador),
      canal: bruto.slice(separador + 1),
      ativo: ligados.has(bruto),
    });
  }

  if (escolhas.length === 0) {
    return { erro: 'O formulário chegou sem nenhuma escolha.', tentativa };
  }

  try {
    const resultado = salvarPreferencias(borda.db, borda.ctx, escolhas, borda.escrita);
    return {
      gravado: true,
      alteradas: resultado.alteradas,
      ignoradas: resultado.ignoradas,
      tentativa,
    };
  } catch (erro) {
    if (erro instanceof SemCaixaDeEntradaError) return { erro: MENSAGEM_SEM_CAIXA, tentativa };
    throw erro;
  }
}
