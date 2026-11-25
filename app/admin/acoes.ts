'use server';

import { redirect } from 'next/navigation';
import { processarLogin, type EstadoLogin } from '@/lib/auth/fluxo-login';
import {
  processarRecuperacao,
  type EstadoRecuperacao,
} from '@/lib/auth/fluxo-recuperacao';
import { encerrarSessao } from '@/lib/auth/login';
import {
  confirmarInscricaoMfa,
  iniciarInscricaoMfa,
  verificarMfa,
} from '@/lib/auth/mfa';
import type { EstadoMfa } from '@/lib/auth/estados';
import { marcarMfaVerificado } from '@/lib/auth/sessao';
import {
  cabecalhosAtuais,
  limparCookieSessao,
  limparCsrf,
  requisicaoAtual,
  sessaoAguardandoMfa,
  sessaoDaArea,
} from '@/lib/auth/servidor';
import { banco } from '@/lib/db/driver';
import { protegerMutacao } from '@/lib/seguranca/requisicao';

const AREA = 'PAINEL' as const;

export async function entrarNoPainel(
  _anterior: EstadoLogin,
  dados: FormData,
): Promise<EstadoLogin> {
  const resultado = processarLogin(AREA, dados);
  if (resultado.tipo === 'ok') redirect(resultado.destino);
  return resultado.estado;
}

export async function sairDoPainel(dados: FormData): Promise<void> {
  const db = banco();
  const leitura = sessaoDaArea(AREA);
  // A sessão com MFA pendente também precisa poder sair: quem desistiu no meio
  // do segundo fator não deve ficar com sessão aberta pendurada — e `sessaoDaArea`
  // devolve a sessão justamente nesse caso.
  const sessao = leitura.sessao;
  const { ip } = requisicaoAtual();

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: AREA,
      acao: 'api.mutacao',
      sessaoId: sessao?.id ?? null,
      identidade: sessao?.user_id ?? null,
      enderecoDireto: ip,
    },
    dados,
  );

  if (!protecao.ok) redirect('/admin');

  if (sessao) encerrarSessao(db, sessao);
  limparCookieSessao(AREA);
  limparCsrf(AREA);
  redirect('/admin/login?saiu=1');
}

/** Mensagem única de código recusado: não distingue inválido de reutilizado. */
const CODIGO_RECUSADO =
  'Código não confere. Confira o aplicativo e digite o código que aparece agora.';

function porteiroMfa(
  dados: FormData,
  acao: 'mfa.verificar' | 'api.mutacao',
): { sessaoId: string; userId: string } | { erro: string } {
  const db = banco();
  const sessao = sessaoAguardandoMfa(AREA);
  const { ip } = requisicaoAtual();

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    {
      area: AREA,
      acao,
      sessaoId: sessao.id,
      identidade: sessao.user_id,
      enderecoDireto: ip,
    },
    dados,
  );
  if (!protecao.ok) {
    return {
      erro:
        protecao.motivo === 'limite_excedido'
          ? 'Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente novamente.'
          : 'Não foi possível concluir a operação. Recarregue a página e tente novamente.',
    };
  }
  return { sessaoId: sessao.id, userId: sessao.user_id };
}

/** Começa a inscrição do segundo fator. Só grava por POST, nunca em render. */
export async function iniciarMfa(dados: FormData): Promise<void> {
  const porteiro = porteiroMfa(dados, 'api.mutacao');
  if ('erro' in porteiro) redirect('/admin/mfa');
  iniciarInscricaoMfa(banco(), porteiro.userId);
  redirect('/admin/mfa');
}

/** Confirma a inscrição e devolve os códigos de recuperação uma única vez. */
export async function confirmarMfa(
  _anterior: EstadoMfa,
  dados: FormData,
): Promise<EstadoMfa> {
  const porteiro = porteiroMfa(dados, 'mfa.verificar');
  if ('erro' in porteiro) return { erro: porteiro.erro, tentativa: Date.now() };

  const codigo = String(dados.get('codigo') ?? '');
  const resultado = confirmarInscricaoMfa(banco(), porteiro.userId, codigo);
  if (!resultado.ok) {
    return {
      erro:
        resultado.motivo === 'codigo_invalido'
          ? CODIGO_RECUSADO
          : 'Inscrição não encontrada. Recomece a inscrição do segundo fator.',
      tentativa: Date.now(),
    };
  }
  return { codigosRecuperacao: resultado.codigosRecuperacao };
}

/**
 * Verifica o segundo fator e libera a sessão.
 *
 * Até esta marcação, `lerSessao` recusa a sessão com `mfa_pendente` — ou seja,
 * nenhuma página do Painel abre antes daqui.
 */
export async function verificarMfaDaSessao(
  _anterior: EstadoMfa,
  dados: FormData,
): Promise<EstadoMfa> {
  const porteiro = porteiroMfa(dados, 'mfa.verificar');
  if ('erro' in porteiro) return { erro: porteiro.erro, tentativa: Date.now() };

  const db = banco();
  const codigo = String(dados.get('codigo') ?? '');
  const resultado = verificarMfa(db, porteiro.userId, codigo);
  if (!resultado.ok) {
    return {
      erro:
        resultado.motivo === 'sem_inscricao' || resultado.motivo === 'nao_confirmado'
          ? 'Seu segundo fator ainda não está ativo. Faça a inscrição para continuar.'
          : CODIGO_RECUSADO,
      tentativa: Date.now(),
    };
  }

  // O evento "mfa.verificado" já foi gravado dentro de verificarMfa; repetir
  // aqui só encheria a trilha com duas linhas do mesmo fato.
  marcarMfaVerificado(db, porteiro.sessaoId);
  redirect('/admin');
}

/** Pede o link de redefinição de senha do Painel. Resposta sempre igual. */
export async function recuperarSenhaDoPainel(
  _anterior: EstadoRecuperacao,
  dados: FormData,
): Promise<EstadoRecuperacao> {
  return processarRecuperacao(AREA, dados);
}
