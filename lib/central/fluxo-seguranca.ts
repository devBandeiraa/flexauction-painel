/**
 * Borda de servidor da segurança da conta, na Central (seção 8; tarefa 4.14).
 *
 * É a costura entre o formulário e `seguranca.ts`: confere a sessão e o
 * porteiro de mutação, traduz o `FormData` e devolve o estado que a tela
 * desenha. Nenhuma regra mora aqui — permissão, a prova para desativar e a
 * trilha são do serviço.
 *
 * A conta **nunca** vem do formulário. Não há campo de usuário em nenhuma das
 * três ações: o alvo é `ctx.userId`. É o que impede, por construção, mexer no
 * segundo fator de outra pessoa.
 *
 * Nenhuma das funções registra o código digitado em log, nem o devolve à tela:
 * código de segundo fator e código de recuperação são credencial de uso único.
 */
import { origemDoContexto } from '../auditoria.ts';
import { avisarInscricao } from '../auth/fluxo-mfa.ts';
import type { OrigemMfa } from '../auth/mfa.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoDaArea } from '../auth/servidor.ts';
import { banco } from '../db/driver.ts';
import { mensagemRecusa, protegerMutacao } from '../seguranca/requisicao.ts';
import {
  confirmarMeuSegundoFator,
  desativarMeuSegundoFator,
  iniciarMeuSegundoFator,
  MENSAGEM_RECUSA_SEGURANCA,
} from './seguranca.ts';
import { CAMPO_SEGURANCA, type EstadoSeguranca } from './seguranca-tipos.ts';

export type { EstadoSeguranca } from './seguranca-tipos.ts';

const MENSAGEM_SESSAO = 'Sua sessão expirou. Entre de novo e tente outra vez.';

function codigo(dados: FormData): string {
  const valor = dados.get(CAMPO_SEGURANCA.codigo);
  return typeof valor === 'string' ? valor : '';
}

/**
 * Sessão da Central mais a proteção de mutação, na ordem das outras bordas.
 *
 * `acao` muda conforme o pedido carregue código ou não, e isso não é detalhe:
 * `mfa.verificar` tem cota apertada (oito por identidade em dez minutos) e é a
 * **mesma** cota do segundo fator do login. Pôr "começar a ativação" nela fazia
 * apertar o botão algumas vezes trancar a entrada da pessoa. Quem adivinha
 * código é barrado; quem gera chave nova, não.
 */
function abrirBorda(dados: FormData, acao: 'mfa.verificar' | 'api.mutacao') {
  const db = banco();
  const { ip, userAgent } = requisicaoAtual();

  const leitura = sessaoDaArea('CENTRAL');
  if (!leitura.ok) return { ok: false as const, erro: MENSAGEM_SESSAO };

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: 'CENTRAL',
      acao,
      identidade: leitura.ctx.userId,
      sessaoId: leitura.sessao.id,
      enderecoDireto: ip,
    },
    dados,
  );
  if (!protecao.ok) return { ok: false as const, erro: mensagemRecusa(protecao) };

  const origemDaTrilha = origemDoContexto(leitura.ctx, { ip: protecao.ip, userAgent });

  return {
    ok: true as const,
    db,
    ctx: leitura.ctx,
    origem: {
      ip: origemDaTrilha.ip,
      userAgent: origemDaTrilha.userAgent,
      sessaoId: origemDaTrilha.sessaoId,
      organizationId: leitura.ctx.organizationId,
    } satisfies OrigemMfa,
  };
}

/** Começa a ativação. Em sucesso, a tela recarregada mostra a chave e o QR. */
export async function processarInicioDoSegundoFator(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoSeguranca> {
  const borda = abrirBorda(dados, 'api.mutacao');
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = iniciarMeuSegundoFator(borda.db, borda.ctx);
  if (!resultado.ok) return { erro: MENSAGEM_RECUSA_SEGURANCA[resultado.motivo], tentativa };
  return { iniciado: true, tentativa };
}

/** Confirma a ativação e devolve os códigos de recuperação uma única vez. */
export async function processarConfirmacaoDoSegundoFator(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoSeguranca> {
  const borda = abrirBorda(dados, 'mfa.verificar');
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = confirmarMeuSegundoFator(borda.db, borda.ctx, codigo(dados), borda.origem);
  if (!resultado.ok) return { erro: MENSAGEM_RECUSA_SEGURANCA[resultado.motivo], tentativa };

  // O mesmo aviso que o caminho do login manda, e pelo mesmo motivo: a
  // ativação é autenticada só pela sessão, então quem tiver a senha consegue
  // vincular o próprio autenticador. O aviso não impede — dá à pessoa a chance
  // de perceber. Melhor-esforço: falha de e-mail não desfaz ativação
  // confirmada com código válido.
  avisarInscricao(borda.db, borda.ctx.userId);

  return { codigos: resultado.codigos };
}

/** Desativa o segundo fator, mediante código do aplicativo ou de recuperação. */
export async function processarDesativacaoDoSegundoFator(
  dados: FormData,
  tentativa = Date.now(),
): Promise<EstadoSeguranca> {
  const borda = abrirBorda(dados, 'mfa.verificar');
  if (!borda.ok) return { erro: borda.erro, tentativa };

  const resultado = desativarMeuSegundoFator(borda.db, borda.ctx, codigo(dados), borda.origem);
  if (!resultado.ok) return { erro: MENSAGEM_RECUSA_SEGURANCA[resultado.motivo], tentativa };
  return { desativado: true, tentativa };
}
