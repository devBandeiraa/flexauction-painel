/**
 * Fluxo do segundo fator, do lado do servidor, **igual nas duas áreas**.
 *
 * Existia só no Painel e isso abriu um beco sem saída: `autenticar` manda para
 * `ROTA_MFA[area]` sempre que o papel exige segundo fator, e
 * `papelExigeMfa` falha fechado — papel que não está no catálogo exige MFA. Um
 * vínculo de cliente apontando para um papel ainda não catalogado criava sessão
 * com `mfa_exigido = 1` e mandava a pessoa para uma rota que não existia: 404,
 * sessão aberta, acesso zero e nenhuma explicação. A seção 8 ainda manda
 * *oferecer* MFA ao administrador do cliente (tarefa 4.15), então a tela da
 * Central precisaria existir de qualquer forma.
 *
 * As ações de cada área são casca: elas só dizem qual área é a sua.
 */
import { banco, type Banco } from '../db/driver.ts';
import { enviarEmail } from '../integracoes/email/index.ts';
import { protegerMutacao } from '../seguranca/requisicao.ts';
import { confirmarInscricaoMfa, iniciarInscricaoMfa, verificarMfa } from './mfa.ts';
import { marcarMfaVerificado } from './sessao.ts';
import { cabecalhosAtuais, requisicaoAtual, sessaoAguardandoMfa } from './servidor.ts';
import type { EstadoMfa } from './estados.ts';
import type { Area } from './rotas.ts';
import { log } from '../log.ts';

export type { EstadoMfa } from './estados.ts';

/** Mensagem única de código recusado: não distingue inválido de reutilizado. */
export const CODIGO_RECUSADO =
  'Código não confere. Confira o aplicativo e digite o código que aparece agora.';

type Porteiro = { sessaoId: string; userId: string } | { erro: string };

function porteiro(
  area: Area,
  dados: FormData,
  acao: 'mfa.verificar' | 'api.mutacao',
): Porteiro {
  const db = banco();
  const sessao = sessaoAguardandoMfa(area);
  const { ip } = requisicaoAtual();

  const protecao = protegerMutacao(
    db,
    { method: 'POST', headers: cabecalhosAtuais() },
    { area, acao, sessaoId: sessao.id, identidade: sessao.user_id, enderecoDireto: ip },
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

function codigo(dados: FormData): string {
  const valor = dados.get('codigo');
  return typeof valor === 'string' ? valor : '';
}

/** Começa a inscrição. Nunca lança: a tela recarregada mostra o estado certo. */
export function iniciarInscricao(area: Area, dados: FormData): void {
  const guarda = porteiro(area, dados, 'api.mutacao');
  if ('erro' in guarda) return;
  try {
    iniciarInscricaoMfa(banco(), guarda.userId);
  } catch (erro) {
    // Acontece quando o MFA já foi confirmado noutra aba, ou quando o usuário
    // sumiu no meio do caminho. Derrubar a requisição com 500 não ajudaria.
    log.warn('mfa.inscricao.recusada', { userId: guarda.userId, erro: String(erro) });
  }
}

/**
 * Avisa o dono da conta que um segundo fator foi ativado.
 *
 * Mitigação parcial e deliberada de um limite conhecido: hoje a **primeira**
 * inscrição é autenticada só pela senha, então quem tiver a senha consegue
 * cadastrar o próprio autenticador e manter a conta. O aviso não impede isso —
 * dá à pessoa a chance de perceber. A trava de verdade (inscrição autorizada
 * por convite ou por outro administrador) é decisão de política, e está nas
 * "Pendências humanas" do progresso.
 */
export function avisarInscricao(db: Banco, userId: string): void {
  const usuario = db.one<{ email: string; nome: string }>(
    'SELECT email, nome FROM users WHERE id = ?',
    [userId],
  );
  if (!usuario) return;

  void enviarEmail({
    para: { email: usuario.email, nome: usuario.nome },
    assunto: 'Segundo fator ativado na sua conta FlexAuction',
    texto:
      `Olá, ${usuario.nome}.\n\n` +
      'Um aplicativo autenticador acabou de ser vinculado à sua conta na ' +
      'plataforma da FlexAuction. A partir de agora ele é pedido a cada entrada.\n\n' +
      'Se foi você, não precisa fazer nada.\n\n' +
      'Se NÃO foi você, alguém pode estar com a sua senha: troque a senha ' +
      'imediatamente e avise a equipe FlexAuction.\n',
    etiqueta: 'mfa.inscricao',
  }).catch((erro: unknown) => {
    // O aviso é melhor-esforço: falha de e-mail não pode desfazer uma
    // inscrição que já foi confirmada com código válido.
    log.error('mfa.aviso_inscricao_falhou', { userId, erro: String(erro) });
  });
}

/** Confirma a inscrição e devolve os códigos de recuperação uma única vez. */
export function confirmarInscricao(area: Area, dados: FormData): EstadoMfa {
  const guarda = porteiro(area, dados, 'mfa.verificar');
  if ('erro' in guarda) return { erro: guarda.erro, tentativa: Date.now() };

  const resultado = confirmarInscricaoMfa(banco(), guarda.userId, codigo(dados));
  if (!resultado.ok) {
    return {
      erro:
        resultado.motivo === 'codigo_invalido'
          ? CODIGO_RECUSADO
          : resultado.motivo === 'ja_confirmado'
            ? 'O segundo fator já está confirmado nesta conta. Se você não guardou os ' +
              'códigos de recuperação, gere códigos novos nas configurações.'
            : 'Inscrição não encontrada. Recomece a inscrição do segundo fator.',
      tentativa: Date.now(),
    };
  }
  avisarInscricao(banco(), guarda.userId);
  return { codigosRecuperacao: resultado.codigosRecuperacao };
}

export type ResultadoVerificacao = { ok: true } | { ok: false; estado: EstadoMfa };

/**
 * Verifica o segundo fator e libera a sessão. Até `marcarMfaVerificado`,
 * `lerSessao` recusa a sessão com `mfa_pendente` — nenhuma tela da área abre.
 */
export function verificarSegundoFator(area: Area, dados: FormData): ResultadoVerificacao {
  const guarda = porteiro(area, dados, 'mfa.verificar');
  if ('erro' in guarda) return { ok: false, estado: { erro: guarda.erro, tentativa: Date.now() } };

  const db = banco();
  const resultado = verificarMfa(db, guarda.userId, codigo(dados));
  if (!resultado.ok) {
    return {
      ok: false,
      estado: {
        erro:
          resultado.motivo === 'sem_inscricao' || resultado.motivo === 'nao_confirmado'
            ? 'Seu segundo fator ainda não está ativo. Faça a inscrição para continuar.'
            : CODIGO_RECUSADO,
        tentativa: Date.now(),
      },
    };
  }

  // O evento "mfa.verificado" já foi gravado dentro de verificarMfa; repetir
  // aqui só encheria a trilha com duas linhas do mesmo fato.
  marcarMfaVerificado(db, guarda.sessaoId);
  return { ok: true };
}
