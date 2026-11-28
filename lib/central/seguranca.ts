/**
 * Segundo fator da própria conta, na Central (seção 8; tarefa 4.14).
 *
 * A seção 8 manda **aplicar** MFA nos perfis administrativos da Flex e
 * **oferecer** MFA aos administradores dos clientes. Aplicar já existia
 * (`papelExigeMfa` mais `lib/auth/mfa.ts`); oferecer é este módulo.
 *
 * ---------------------------------------------------------------------------
 * As três regras que este módulo existe para garantir
 * ---------------------------------------------------------------------------
 * 1. **É sempre a própria conta.** Nenhuma função aqui recebe identificador de
 *    usuário: o alvo é `ctx.userId`, lido da sessão. Não há parâmetro para
 *    trocar no navegador, então "ativar o MFA de outra pessoa" não é um caminho
 *    que precise ser barrado — ele não existe. O isolamento entre empresas vem
 *    do mesmo fato, e os testes provam as duas coisas.
 * 2. **Guarda própria** (D-250, D-252): `exigirEscopo(ctx, 'CLIENTE')` recusa
 *    sessão da equipe Flex, cujo MFA é obrigatório e não se escolhe, e o papel
 *    é conferido contra `PAPEIS_QUE_GERENCIAM_O_PROPRIO_FATOR`. Nada é
 *    emprestado de quem chama.
 * 3. **Desativar custa uma prova.** `desativarMfa`, a primitiva, não pede
 *    código. Aqui pede, e pede o mesmo que o login aceita (aplicativo ou código
 *    de recuperação). Sem isso, uma sessão achada aberta num computador
 *    emprestado derrubaria o segundo fator da conta com um clique.
 *
 * O que **não** mora aqui: o TOTP, a cifra do segredo, o hash dos códigos de
 * recuperação e a trilha — tudo isso é de `lib/auth/mfa.ts`, que o login já
 * usa. Este módulo é a oferta ao cliente, não uma segunda implementação do
 * segundo fator.
 */
import { exigirEscopo } from '../auth/rbac.ts';
import {
  confirmarInscricaoMfa,
  desativarMfa,
  estadoMfa,
  iniciarInscricaoMfa,
  inscricaoPendente,
  temMfaConfirmado,
  verificarMfa,
  type OrigemMfa,
} from '../auth/mfa.ts';
import { qrDeTexto } from '../auth/qr.ts';
import type { Banco } from '../db/driver.ts';
import { log } from '../log.ts';
import type { Contexto } from '../tenant/contexto.ts';
import {
  PAPEIS_QUE_GERENCIAM_O_PROPRIO_FATOR,
  type MinhaSeguranca,
} from './seguranca-tipos.ts';

export type { MinhaSeguranca } from './seguranca-tipos.ts';
export { PAPEIS_QUE_GERENCIAM_O_PROPRIO_FATOR } from './seguranca-tipos.ts';

export type MotivoRecusaSeguranca =
  | 'sem_permissao'
  | 'ja_ativo'
  | 'sem_inscricao'
  | 'nao_ativo'
  | 'codigo_invalido';

export const MENSAGEM_RECUSA_SEGURANCA: Record<MotivoRecusaSeguranca, string> = {
  sem_permissao:
    'O seu perfil não administra o segundo fator desta conta. Fale com o administrador da sua empresa.',
  ja_ativo:
    'O segundo fator já está ativo nesta conta. Para trocar de aplicativo, desative e ative de novo.',
  sem_inscricao: 'A ativação não está em andamento. Comece de novo para gerar uma chave nova.',
  nao_ativo: 'O segundo fator não está ativo nesta conta.',
  codigo_invalido: 'Código não confere. Confira o aplicativo e digite o código que aparece agora.',
};

export type Recusa = { ok: false; motivo: MotivoRecusaSeguranca };

/** Ativação confirmada: os códigos de recuperação, uma única vez. */
export type Ativacao = { ok: true; codigos: string[] };

/**
 * O papel pode **começar** uma ativação?
 *
 * Só isto segue o papel. Ver e desligar um fator que já existe segue o próprio
 * fator — ver `desativarMeuSegundoFator`.
 */
function podeAtivar(ctx: Contexto): boolean {
  return PAPEIS_QUE_GERENCIAM_O_PROPRIO_FATOR.includes(ctx.papel);
}

/**
 * Estado do segundo fator da própria conta, para a tela desenhar.
 *
 * `ativo` é lido **sempre**, qualquer que seja o papel: é um fato sobre a conta
 * de quem está na sessão, e esconder um fator que existe faria a tela afirmar
 * que a entrada pede só a senha quando ela pede o código. A chave pendente,
 * essa sim, só é lida para quem pode ativar — para os outros não há o que
 * confirmar, e a chave não teria por que estar na resposta.
 */
export function minhaSeguranca(db: Banco, ctx: Contexto): MinhaSeguranca {
  exigirEscopo(ctx, 'CLIENTE');

  const ativar = podeAtivar(ctx);
  const estado = estadoMfa(db, ctx.userId);
  const pendente = ativar && !estado.confirmado ? inscricaoPendente(db, ctx.userId) : null;

  return {
    podeAtivar: ativar,
    papel: ctx.papel,
    ativo: estado.confirmado,
    // Chave confirmada não volta à tela: depois de ativo, o segredo não tem
    // mais nada a fazer num HTML. Quem perdeu o aparelho desativa e refaz.
    pendente: pendente
      ? { chave: pendente.segredoBase32, uri: pendente.uri, qr: qrDeTexto(pendente.uri) }
      : null,
    codigosRestantes: estado.codigosRecuperacaoRestantes,
  };
}

/**
 * Começa a ativação: gera a chave e guarda cifrada, sem ativar nada.
 *
 * Chamar de novo antes de confirmar troca a chave pendente — é o que a
 * primitiva faz, e é o certo: quem recomeçou o processo não deve ficar preso a
 * um QR que já fechou. Enquanto não confirma, o fator não bloqueia o login.
 */
export function iniciarMeuSegundoFator(db: Banco, ctx: Contexto): { ok: true } | Recusa {
  exigirEscopo(ctx, 'CLIENTE');
  if (!podeAtivar(ctx)) return { ok: false, motivo: 'sem_permissao' };

  if (estadoMfa(db, ctx.userId).confirmado) return { ok: false, motivo: 'ja_ativo' };

  try {
    iniciarInscricaoMfa(db, ctx.userId);
  } catch (erro) {
    // A primitiva recusa substituir fator já confirmado. Entre a leitura acima
    // e esta chamada cabe uma confirmação feita noutra aba.
    log.warn('seguranca.inscricao_recusada', { userId: ctx.userId, erro: String(erro) });
    return { ok: false, motivo: 'ja_ativo' };
  }
  return { ok: true };
}

/**
 * Confirma a ativação com um código do aplicativo e devolve os códigos de
 * recuperação — a única vez em que eles existem em texto.
 */
export function confirmarMeuSegundoFator(
  db: Banco,
  ctx: Contexto,
  codigo: string,
  origem: OrigemMfa = {},
): Ativacao | Recusa {
  exigirEscopo(ctx, 'CLIENTE');
  if (!podeAtivar(ctx)) return { ok: false, motivo: 'sem_permissao' };

  const resultado = confirmarInscricaoMfa(db, ctx.userId, codigo, new Date(), origem);
  if (!resultado.ok) {
    return {
      ok: false,
      motivo:
        resultado.motivo === 'codigo_invalido'
          ? 'codigo_invalido'
          : resultado.motivo === 'ja_confirmado'
            ? 'ja_ativo'
            : 'sem_inscricao',
    };
  }
  return { ok: true, codigos: resultado.codigosRecuperacao };
}

/**
 * Desativa o segundo fator da própria conta, mediante prova.
 *
 * A prova é `verificarMfa`, o mesmo caminho do login: aceita código do
 * aplicativo ou código de recuperação, consome o que usou e grava a verificação
 * na trilha. Só depois o fator cai, com o seu próprio evento `mfa.desativado`
 * na mesma transação da remoção.
 *
 * Duas escritas, duas transações, e isso é proposital: a verificação do código
 * é fato consumado — o passo ou o código de recuperação foram gastos — e não
 * deve ser desfeita se a remoção falhar depois. Desfazer o consumo deixaria o
 * mesmo código valendo de novo, que é o replay que o segundo fator existe para
 * impedir.
 *
 * **Não** pede o papel, ao contrário de ativar. Quem ativou o fator como
 * administrador e depois passou o bastão — `definirPerfilDoMembro` deixa trocar
 * o próprio perfil — continua entrando com o segundo fator, porque
 * `mfaExigidoNoLogin` olha o fator e não o papel. Exigir o papel aqui prendia
 * essa conta a um fator que ela não tinha como desligar, e que ninguém no
 * sistema desliga por ela. A guarda que importa é a mesma de sempre: é a conta
 * da sessão, e é preciso provar com um código.
 */
export function desativarMeuSegundoFator(
  db: Banco,
  ctx: Contexto,
  codigo: string,
  origem: OrigemMfa = {},
): { ok: true } | Recusa {
  exigirEscopo(ctx, 'CLIENTE');

  if (!temMfaConfirmado(db, ctx.userId)) return { ok: false, motivo: 'nao_ativo' };

  const prova = verificarMfa(db, ctx.userId, codigo, new Date(), origem);
  if (!prova.ok) {
    // Um motivo só para a tela: distinguir "inválido" de "já usado" ensinaria a
    // quem está tentando adivinhar qual código chegou perto.
    return {
      ok: false,
      motivo:
        prova.motivo === 'sem_inscricao' || prova.motivo === 'nao_confirmado'
          ? 'nao_ativo'
          : 'codigo_invalido',
    };
  }

  desativarMfa(db, ctx.userId, new Date(), origem, 'desativado_na_central');
  return { ok: true };
}
