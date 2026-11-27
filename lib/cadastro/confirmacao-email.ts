/**
 * Prova de posse do e-mail do representante (seção 4.2).
 *
 * O cadastro abre antes da confirmação: pedir para a pessoa sair, abrir o
 * e-mail e voltar antes de digitar qualquer coisa perde o interessado.
 *
 * E o envio **também** não exige endereço confirmado, por decisão (D-067):
 * `pendenciasDoEnvio` cobra dados da empresa, documentos obrigatórios e
 * perguntas obrigatórias, e nada mais. A confirmação existe pela entrega: o
 * acompanhamento, o protocolo e a cobrança futura dependem de a Flex alcançar
 * essa caixa, e é por isso que o aviso com o protocolo sai logo no envio. Quem
 * for transformar isso em barreira comece por D-067, que diz o que foi pesado.
 *
 * Desenho do token, igual ao da redefinição de senha e pelos mesmos motivos:
 *
 *  * 32 bytes aleatórios, e o banco guarda só o sha256 (seção 8);
 *  * uso único, com expiração;
 *  * emitir um invalida os anteriores — um link válido por vez;
 *  * vinculado ao **endereço**, não só ao usuário: corrigido o e-mail, o token
 *    antigo morre, senão o dono do endereço antigo confirmaria o novo;
 *  * limite de reenvio por janela, contra uso da plataforma como disparador de
 *    e-mail para terceiros.
 *
 * O token nunca aparece em log, em resposta de função ou em auditoria: sai
 * daqui só dentro do corpo do e-mail.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Banco } from '../db/driver.ts';
import { novoId } from '../dominio/id.ts';
import { config } from '../config/ambiente.ts';
import { enviarEmail } from '../integracoes/email/index.ts';
import {
  ATOR_SISTEMA,
  ORIGEM_SISTEMA,
  registrarAlteracao,
  registrarEvento,
  type Ator,
  type Origem,
} from '../auditoria.ts';

/** Validade do link de confirmação. Mais folgada que a de senha: o risco é menor. */
export const VALIDADE_MINUTOS = 60 * 24;
/** Quantos e-mails de confirmação por usuário em uma hora. */
export const MAX_ENVIOS_POR_HORA = 3;

export const ACAO_CONFIRMACAO = {
  enviada: 'cadastro.email.confirmacao_enviada',
  limite: 'cadastro.email.confirmacao_limitada',
  confirmado: 'cadastro.email.confirmado',
  falha: 'cadastro.email.confirmacao_falhou',
  trocado: 'cadastro.email.trocado',
} as const;

export function gerarTokenConfirmacao(): string {
  return randomBytes(32).toString('base64url');
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export type MotivoNaoEnviado =
  | 'enviado'
  | 'usuario_desconhecido'
  | 'ja_confirmado'
  | 'usuario_inativo'
  | 'limite_por_hora';

/**
 * Resultado do pedido de envio. `enviado` e `motivo` servem a teste e log; a
 * tela mostra sempre a mesma frase, porque esta função também é chamada do
 * botão "reenviar", e distinguir os casos na resposta diria a um visitante
 * qualquer se um endereço tem conta.
 */
export type ResultadoEnvio = {
  readonly aceito: true;
  readonly enviado: boolean;
  readonly motivo: MotivoNaoEnviado;
};

export type EntradaEnvio = {
  userId: string;
  origem: Origem;
};

export async function enviarConfirmacaoEmail(
  db: Banco,
  entrada: EntradaEnvio,
  agora: Date = new Date(),
): Promise<ResultadoEnvio> {
  const usuario = db.one<{
    id: string;
    nome: string;
    email: string;
    escopo: string;
    ativo: number;
    bloqueado_em: string | null;
    email_confirmado_em: string | null;
  }>(
    `SELECT id, nome, email, escopo, ativo, bloqueado_em, email_confirmado_em
       FROM users WHERE id = ? AND excluido_em IS NULL`,
    [entrada.userId],
  );

  if (!usuario) return { aceito: true, enviado: false, motivo: 'usuario_desconhecido' };
  if (usuario.email_confirmado_em !== null) {
    return { aceito: true, enviado: false, motivo: 'ja_confirmado' };
  }
  if (usuario.ativo !== 1 || usuario.bloqueado_em !== null) {
    return { aceito: true, enviado: false, motivo: 'usuario_inativo' };
  }

  const ator = {
    tipo: 'USUARIO' as const,
    userId: usuario.id,
    email: usuario.email,
    nome: usuario.nome,
  };
  const organizationId = organizacaoDoUsuario(db, usuario.id);

  const umaHoraAtras = new Date(agora.getTime() - 60 * 60_000).toISOString();
  // A contagem **não** decide aqui: ela é relida dentro da transação, abaixo
  // (D-212, D-264). Esta leitura só evita gerar token quando já estourou.
  const recentes = db.one<{ total: number }>(
    'SELECT COUNT(*) AS total FROM email_confirmation_tokens WHERE user_id = ? AND criado_em >= ?',
    [usuario.id, umaHoraAtras],
  );
  if ((recentes?.total ?? 0) >= MAX_ENVIOS_POR_HORA) {
    registrarEvento(
      db,
      {
        ator,
        origem: entrada.origem,
        organizationId,
        acao: ACAO_CONFIRMACAO.limite,
        entidade: 'users',
        entidadeId: usuario.id,
        detalhe: { limite: MAX_ENVIOS_POR_HORA, janela: '1h' },
      },
      agora,
    );
    return { aceito: true, enviado: false, motivo: 'limite_por_hora' };
  }

  const token = gerarTokenConfirmacao();
  const id = novoId('tnt');
  const expiraEm = new Date(agora.getTime() + VALIDADE_MINUTOS * 60_000);

  // As duas escritas e a trilha entram juntas (seção 8). Auditar fora da
  // transação deixava a brecha que o próprio comentário abaixo quer fechar:
  // token válido no banco e nenhum registro de quem o pediu.
  const dentroDoLimite = db.transacao(() => {
    // `LEITURA_DENTRO_DA_TRANSACAO` (D-212, D-264): a contagem da janela de uma
    // hora decide se o token é criado. Lida fora, dois pedidos simultâneos no
    // último lugar da janela criavam os dois e passavam do limite — que existe
    // contra enxurrada de e-mail no endereço de outra pessoa.
    const agoraRecentes = db.one<{ total: number }>(
      'SELECT COUNT(*) AS total FROM email_confirmation_tokens WHERE user_id = ? AND criado_em >= ?',
      [usuario.id, umaHoraAtras],
    );
    if ((agoraRecentes?.total ?? 0) >= MAX_ENVIOS_POR_HORA) return false;

    db.run(
      `UPDATE email_confirmation_tokens SET invalidado_em = ?
        WHERE user_id = ? AND usado_em IS NULL AND invalidado_em IS NULL`,
      [agora.toISOString(), usuario.id],
    );

    db.run(
      `INSERT INTO email_confirmation_tokens
         (id, token_hash, user_id, email, ip_solicitante, criado_em, expira_em)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        hashToken(token),
        usuario.id,
        usuario.email,
        entrada.origem.ip ?? null,
        agora.toISOString(),
        expiraEm.toISOString(),
      ],
    );

    // Auditoria antes do envio, pelo mesmo motivo do reset de senha: o token já
    // existe no banco, e processo que morre no meio do `await` do provedor não
    // pode deixar token válido sem registro de quem o pediu.
    registrarEvento(
      db,
      {
        ator,
        origem: entrada.origem,
        organizationId,
        acao: ACAO_CONFIRMACAO.enviada,
        entidade: 'users',
        entidadeId: usuario.id,
        detalhe: { tokenId: id, expiraEm: expiraEm.toISOString() },
      },
      agora,
    );
    return true;
  });

  if (!dentroDoLimite) {
    registrarEvento(
      db,
      {
        ator,
        origem: entrada.origem,
        organizationId,
        acao: ACAO_CONFIRMACAO.limite,
        entidade: 'users',
        entidadeId: usuario.id,
        detalhe: { limite: MAX_ENVIOS_POR_HORA, janela: '1h' },
      },
      agora,
    );
    return { aceito: true, enviado: false, motivo: 'limite_por_hora' };
  }

  const url = `${config.appUrl}/cadastro/confirmar?token=${encodeURIComponent(token)}`;
  await enviarEmail({
    para: { email: usuario.email, nome: usuario.nome },
    assunto: 'Confirme seu e-mail — FlexAuction',
    etiqueta: 'cadastro.confirmacao',
    chaveIdempotencia: `cadastro.confirmacao:${id}`,
    texto: [
      `Olá, ${usuario.nome}.`,
      '',
      'Você começou um cadastro na Plataforma de Gestão da FlexAuction.',
      `Para confirmar que este endereço é seu, acesse: ${url}`,
      '',
      `O link vale por ${Math.round(VALIDADE_MINUTOS / 60)} horas e só pode ser usado uma vez.`,
      'Confirmar o e-mail não contrata nada: seu cadastro continua sendo uma solicitação de',
      'avaliação, que a nossa equipe comercial analisa antes de qualquer proposta.',
      '',
      'Se não foi você, ignore esta mensagem.',
    ].join('\n'),
  });

  return { aceito: true, enviado: true, motivo: 'enviado' };
}

export type MotivoTokenInvalido =
  | 'desconhecido'
  | 'expirado'
  | 'usado'
  | 'invalidado'
  | 'email_mudou'
  | 'usuario_inativo';

export type ResultadoConfirmacao =
  | { ok: true; userId: string; email: string; jaEstavaConfirmado: boolean }
  | { ok: false; motivo: MotivoTokenInvalido };

/** Mensagens de tela. Nenhuma revela se o endereço tem conta. */
export const MENSAGEM_TOKEN: Record<MotivoTokenInvalido, string> = {
  desconhecido: 'Este link de confirmação não é válido. Peça um novo e-mail de confirmação.',
  expirado: 'Este link expirou. Peça um novo e-mail de confirmação.',
  usado: 'Este link já foi usado. Se o seu e-mail ainda não está confirmado, peça um novo.',
  invalidado: 'Este link foi substituído por um mais novo. Use o último e-mail que recebeu.',
  email_mudou:
    'O e-mail da conta mudou depois que este link foi enviado. Peça a confirmação do endereço atual.',
  usuario_inativo: 'Esta conta não está ativa. Fale com a nossa equipe pelo contato do site.',
};

/**
 * Consome o token e marca o e-mail como confirmado.
 *
 * Idempotente no caminho feliz: quem clica duas vezes no mesmo link vê a
 * segunda tentativa recusada como `usado`, mas o e-mail continua confirmado. A
 * tela trata `usado` com e-mail já confirmado como sucesso, e é por isso que
 * `jaEstavaConfirmado` existe.
 */
export function confirmarEmail(
  db: Banco,
  token: string,
  origem: Origem,
  agora: Date = new Date(),
): ResultadoConfirmacao {
  const linha = db.one<{
    id: string;
    user_id: string;
    email: string;
    expira_em: string;
    usado_em: string | null;
    invalidado_em: string | null;
  }>(
    `SELECT id, user_id, email, expira_em, usado_em, invalidado_em
       FROM email_confirmation_tokens WHERE token_hash = ?`,
    [hashToken(token ?? '')],
  );

  const recusar = (motivo: MotivoTokenInvalido, userId?: string): ResultadoConfirmacao => {
    registrarEvento(
      db,
      {
        ator: userId
          ? { tipo: 'USUARIO', userId }
          : { tipo: 'ANONIMO' },
        origem,
        organizationId: userId ? organizacaoDoUsuario(db, userId) : null,
        acao: ACAO_CONFIRMACAO.falha,
        entidade: 'email_confirmation_tokens',
        entidadeId: linha?.id ?? null,
        // O token não entra na trilha: motivo, sim.
        detalhe: { motivo },
      },
      agora,
    );
    return { ok: false, motivo };
  };

  if (!linha) return recusar('desconhecido');
  if (linha.usado_em !== null) return recusar('usado', linha.user_id);
  if (linha.invalidado_em !== null) return recusar('invalidado', linha.user_id);
  if (linha.expira_em <= agora.toISOString()) return recusar('expirado', linha.user_id);

  const usuario = db.one<{
    nome: string;
    email: string;
    ativo: number;
    bloqueado_em: string | null;
    email_confirmado_em: string | null;
  }>(
    'SELECT nome, email, ativo, bloqueado_em, email_confirmado_em FROM users WHERE id = ? AND excluido_em IS NULL',
    [linha.user_id],
  );
  if (!usuario) return recusar('desconhecido', linha.user_id);
  if (usuario.ativo !== 1 || usuario.bloqueado_em !== null) {
    return recusar('usuario_inativo', linha.user_id);
  }
  if (usuario.email !== linha.email) return recusar('email_mudou', linha.user_id);

  const iso = agora.toISOString();

  // A confirmação e a trilha que a descreve são atômicas (seção 8): e-mail
  // marcado como confirmado sem evento ficaria sem autor, data e par de valores.
  //
  // `LEITURA_DENTRO_DA_TRANSACAO` (D-212, D-264): `usado_em IS NULL` e
  // `email_confirmado_em` foram lidos fora, e decidem esta escrita. Dois
  // cliques simultâneos no mesmo link gastavam o token duas vezes e gravavam
  // dois eventos de confirmação — o segundo com `valor_anterior` nulo sobre um
  // e-mail que já estava confirmado, isto é, uma trilha que descreve um estado
  // que não existiu. O consumo vem primeiro e condicionado.
  const confirmado = db.transacao<
    { ok: false; motivo: MotivoTokenInvalido } | { ok: true; jaEstavaConfirmado: boolean }
  >(() => {
    // O estado da conta também decide esta escrita, e não só o token: a equipe
    // que bloqueia uma conta na janela entre a leitura e o `BEGIN` veria o
    // e-mail confirmado mesmo assim, enquanto fora da janela a mesma conta é
    // recusada com `usuario_inativo`. A releitura vem **antes** do consumo:
    // conta recusada não gasta o link.
    const antes = db.one<{
      email_confirmado_em: string | null;
      ativo: number;
      bloqueado_em: string | null;
    }>(
      'SELECT email_confirmado_em, ativo, bloqueado_em FROM users WHERE id = ? AND excluido_em IS NULL',
      [linha.user_id],
    );
    if (!antes) return { ok: false, motivo: 'desconhecido' as const };
    if (antes.ativo !== 1 || antes.bloqueado_em !== null) {
      return { ok: false, motivo: 'usuario_inativo' as const };
    }

    const consumido = db.run(
      `UPDATE email_confirmation_tokens SET usado_em = ?
        WHERE id = ? AND usado_em IS NULL AND invalidado_em IS NULL`,
      [iso, linha.id],
    ).alteradas;
    if (consumido !== 1) return { ok: false, motivo: 'usado' as const };

    const jaEstavaConfirmado = antes.email_confirmado_em != null;
    if (!jaEstavaConfirmado) {
      db.run('UPDATE users SET email_confirmado_em = ?, atualizado_em = ? WHERE id = ?', [
        iso,
        iso,
        linha.user_id,
      ]);
    }

    registrarEvento(
      db,
      {
        ator: { tipo: 'USUARIO', userId: linha.user_id, email: usuario.email, nome: usuario.nome },
        origem,
        organizationId: organizacaoDoUsuario(db, linha.user_id),
        acao: ACAO_CONFIRMACAO.confirmado,
        entidade: 'users',
        entidadeId: linha.user_id,
        campo: 'email_confirmado_em',
        valorAnterior: antes.email_confirmado_em,
        valorNovo: jaEstavaConfirmado ? antes.email_confirmado_em : iso,
      },
      agora,
    );
    return { ok: true, jaEstavaConfirmado };
  });

  // Perdeu a corrida (token gasto, ou conta que a equipe acabou de desativar):
  // nada foi escrito nesta chamada.
  if (!confirmado.ok) return recusar(confirmado.motivo, linha.user_id);

  return {
    ok: true,
    userId: linha.user_id,
    email: usuario.email,
    jaEstavaConfirmado: confirmado.jaEstavaConfirmado,
  };
}

/** O e-mail do usuário está confirmado? É a pré-condição do envio do cadastro. */
export function emailConfirmado(db: Banco, userId: string): boolean {
  const u = db.one<{ email_confirmado_em: string | null }>(
    'SELECT email_confirmado_em FROM users WHERE id = ? AND excluido_em IS NULL',
    [userId],
  );
  return u?.email_confirmado_em != null;
}

/**
 * Trocar o e-mail da conta derruba a confirmação e os tokens pendentes: o
 * endereço novo precisa provar posse por conta própria.
 *
 * `contexto` é opcional porque nenhum chamador de produção existe ainda — a
 * troca é só uma rotina interna até a tela de perfil entrar. Quem chamar de uma
 * superfície com sessão passa o ator e a origem de lá; sem isso a trilha fica
 * com `ATOR_SISTEMA`/`ORIGEM_SISTEMA`, que é honesto e não inventa autor.
 */
export function registrarTrocaDeEmail(
  db: Banco,
  userId: string,
  emailNovo: string,
  agora: Date = new Date(),
  contexto?: { ator?: Ator; origem?: Origem },
): void {
  const iso = agora.toISOString();
  const normalizado = emailNovo.trim().toLowerCase();
  // Alteração e trilha numa transação só (seção 8): o endereço anterior e a
  // data de confirmação derrubada só sobrevivem no evento, e falha entre
  // gravar e auditar deixaria a troca sem autor, data e par de valores.
  db.transacao(() => {
    const antes = db.one<{ email: string; email_confirmado_em: string | null }>(
      'SELECT email, email_confirmado_em FROM users WHERE id = ?',
      [userId],
    );
    // Usuário inexistente não altera nada, e a trilha é append-only: gravar o
    // evento aqui deixaria para sempre uma troca de e-mail que nunca houve.
    if (!antes) return;

    db.run(
      `UPDATE email_confirmation_tokens SET invalidado_em = ?
        WHERE user_id = ? AND usado_em IS NULL AND invalidado_em IS NULL`,
      [iso, userId],
    );
    db.run(
      'UPDATE users SET email = ?, email_confirmado_em = NULL, atualizado_em = ? WHERE id = ?',
      [normalizado, iso, userId],
    );

    registrarAlteracao(
      db,
      {
        ator: contexto?.ator ?? ATOR_SISTEMA,
        origem: contexto?.origem ?? ORIGEM_SISTEMA,
        organizationId: organizacaoDoUsuario(db, userId),
        acao: ACAO_CONFIRMACAO.trocado,
        entidade: 'users',
        entidadeId: userId,
        antes: { email: antes.email, email_confirmado_em: antes.email_confirmado_em },
        depois: { email: normalizado, email_confirmado_em: null },
        // O endereço novo ainda não provou posse: a trilha diz que a
        // confirmação caiu junto, que é o motivo de os tokens morrerem.
        detalhe: { tokensInvalidados: true },
      },
      agora,
    );
  });
}

/** Organização do vínculo ativo, para que o evento fique no tenant certo. */
function organizacaoDoUsuario(db: Banco, userId: string): string | null {
  const vinculo = db.one<{ organization_id: string | null }>(
    `SELECT organization_id FROM memberships
      WHERE user_id = ? AND revogado_em IS NULL
      ORDER BY principal DESC LIMIT 1`,
    [userId],
  );
  return vinculo?.organization_id ?? null;
}
