/**
 * Borda de servidor do histórico de infraestrutura (seções 6.7 e 6.8; tarefa
 * 6.10).
 *
 * Costura entre os formulários do Painel e `historico.ts`: confere a sessão da
 * área certa e o porteiro de mutação, traduz o `FormData` e devolve o estado
 * que a tela desenha. Nenhuma regra mora aqui — permissão, recorte por empresa,
 * transições, requisitos da resolução e trilha são do serviço.
 *
 * Quatro bordas e não um `switch` com a ação vinda do formulário: as quatro são
 * da mesma área (`PAINEL`) e do mesmo porteiro, mas escrevem em tabelas
 * diferentes, e um despacho por campo de requisição é o caminho curto para
 * gravar na tabela errada.
 */
import { atorDoContexto, origemDoContexto } from '../auditoria.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { banco } from '../db/driver.ts';
import { mensagemRecusa, protegerMutacao } from '../seguranca/requisicao.ts';
import {
  entradaDaManutencao,
  entradaDoEstado,
  entradaDoIncidente,
  moverIncidente,
  moverManutencao,
  registrarIncidente,
  registrarManutencao,
  type ResultadoHistorico,
} from './historico.ts';
import type { EstadoMutacaoHistorico } from './historico-tipos.ts';

export type { EstadoMutacaoHistorico } from './historico-tipos.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e envie outra vez.';

const FRASE_MOTIVO: Record<string, string> = {
  empresa: 'Escolha a empresa deste registro.',
  ambiente: 'O ambiente escolhido não é desta empresa.',
  inexistente: 'Este registro não existe mais.',
  campos: 'Revise os campos marcados.',
};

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

function responder(
  resultado: ResultadoHistorico,
  rotulo: string,
  tentativa: number,
): EstadoMutacaoHistorico {
  if (resultado.ok) return { gravado: { id: resultado.id, rotulo }, tentativa };

  const erro = resultado.frase ?? FRASE_MOTIVO[resultado.motivo] ?? 'Não deu para gravar.';
  // Recusa de campo vai nos dois lugares: o campo mostra a frase curta e o
  // aviso geral explica, como na fila de mudanças.
  return resultado.campos ? { erro, campos: resultado.campos, tentativa } : { erro, tentativa };
}

/** A Flex registra uma janela de manutenção. */
export async function processarManutencao(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoMutacaoHistorico> {
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = registrarManutencao(
    borda.db,
    borda.ctx,
    entradaDaManutencao(dados),
    borda.escrita,
  );
  return responder(resultado, 'Manutenção registrada', tentativa);
}

/** A Flex move a janela: começou, terminou, foi cancelada. */
export async function processarEstadoDaManutencao(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoMutacaoHistorico> {
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = moverManutencao(borda.db, borda.ctx, entradaDoEstado(dados), borda.escrita);
  return responder(resultado, 'Janela atualizada', tentativa);
}

/** A Flex registra um incidente. */
export async function processarIncidente(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoMutacaoHistorico> {
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = registrarIncidente(
    borda.db,
    borda.ctx,
    entradaDoIncidente(dados),
    borda.escrita,
  );
  return responder(resultado, 'Incidente registrado', tentativa);
}

/** A Flex anda com o incidente, e o fecha com causa raiz, impacto e resolução. */
export async function processarEstadoDoIncidente(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoMutacaoHistorico> {
  const borda = abrirBorda(dados);
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = moverIncidente(borda.db, borda.ctx, entradaDoEstado(dados), borda.escrita);
  return responder(resultado, 'Incidente atualizado', tentativa);
}
